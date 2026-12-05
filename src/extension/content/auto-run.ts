import {
  PERMISSION_MODES,
  getEffectivePermissionMode,
  modeToLegacyFlags,
} from "../shared/config.ts";
import {
  AUTO_RUN_RECHECK_MS,
  AUTO_RUN_SETTLE_MS,
  BOTTOM_SCROLL_THRESHOLD_PX,
  CODE_BLOCK_SELECTOR,
  UNATTACHED_CODE_BLOCK_SELECTOR,
  isAutoModeActive,
  state,
} from "./state.ts";
import { PLATFORM_LABEL, getAssistantMessages, isPlatformStreaming } from "./platforms.ts";
import { classifyCommandTier } from "./permissions.ts";
import {
  detectLang,
  extractCodeText,
  getCodeBlockHost,
  getCodeElement,
  isManualInstructionBlock,
} from "./code-detect.ts";
import { getConversationTurnElements, optimizeLongConversationDom } from "./pruning.ts";
import { refreshConversationContextStats, setAutoStatus, updatePillUI } from "./ui-pill.ts";
import { attachToPre, executeBlock } from "./runner.ts";

function findConversationScrollContainer(): Element | null {
  const messages = getAssistantMessages();
  const anchor =
    messages[messages.length - 1] ||
    document.querySelector('[data-thread-find-target="conversation"], main, [role="main"]');
  let cur = anchor?.parentElement || null;
  while (cur && cur !== document.body && cur !== document.documentElement) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") &&
      cur.scrollHeight > cur.clientHeight + 40
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return document.scrollingElement || document.documentElement;
}

function isConversationNearBottom(): boolean {
  const scroller = findConversationScrollContainer();
  if (!scroller) return true;
  const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  return distanceFromBottom <= BOTTOM_SCROLL_THRESHOLD_PX;
}

function isMessageViewportNearBottom(message: HTMLElement): boolean {
  if (!message || typeof message.getBoundingClientRect !== "function") return true;
  const rect = message.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
  // A historical message scrolled into view sits near the top/middle while conversation bottom is far below
  return rect.bottom >= 0 && rect.top <= viewportHeight + 120 && isConversationNearBottom();
}

function getMessageSnapshot(message: HTMLElement): string {
  const clone = message.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll(".cls-bar, .cls-output, #cls-floating-pill, .cls-output-wrapper")
    .forEach((el) => el.remove());
  return clone.textContent || "";
}

function hashTextFnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function getStableAssistantDomId(message: HTMLElement): string {
  if (!message) return "";
  const msgIdEl = message.matches?.("[data-message-id]")
    ? message
    : message.querySelector?.("[data-message-id]") || message.closest?.("[data-message-id]");
  const msgId = msgIdEl?.getAttribute("data-message-id");
  if (msgId) return `msgid:${msgId}`;

  const turnEl = message.closest?.(
    'article[data-testid^="conversation-turn-"], [data-turn-id], [data-turn-key], [data-chatgpt-search-unit-key]'
  );
  const turnId = turnEl?.getAttribute("data-turn-id");
  if (turnId) return `turnid:${turnId}`;
  const turnKey = turnEl?.getAttribute("data-turn-key");
  if (turnKey) return `turnkey:${turnKey}`;
  const searchKey = turnEl?.getAttribute("data-chatgpt-search-unit-key");
  if (searchKey) return `searchkey:${searchKey}`;
  const testId = turnEl?.getAttribute("data-testid");
  if (testId) return `testid:${testId}`;

  const normalized = getMessageSnapshot(message).replace(/\s+/g, " ").trim().slice(0, 400);
  return normalized ? `snap:${normalized.length}:${hashTextFnv1a(normalized)}` : "";
}

function isTopScrollVirtualizationMount(messages: HTMLElement[]): boolean {
  const currentKeys = messages.map(getStableAssistantDomId).filter(Boolean);
  const prevKeys = state.prevRenderedAssistantKeys;
  state.prevRenderedAssistantKeys = currentKeys;

  if (!prevKeys.length || !currentKeys.length) return false;
  const currentSet = new Set(currentKeys);
  const prevLast = prevKeys[prevKeys.length - 1];
  const currentLast = currentKeys[currentKeys.length - 1];

  // If the previously bottom-most assistant turn was unmounted from the DOM while new turns appeared above,
  // ChatGPT's virtualized list is rendering older history as the user scrolls upward.
  if (prevLast && !currentSet.has(prevLast) && currentLast !== prevLast) {
    return true;
  }

  // Also detect upward prepend: previous first item shifted down because older turns mounted at index 0
  const prevFirst = prevKeys[0];
  const prevFirstNewIdx = currentKeys.indexOf(prevFirst);
  if (prevFirstNewIdx > 0 && currentLast === prevLast) {
    return true;
  }

  return false;
}

function isHistoricalScrollMount(message: HTMLElement | null = null): boolean {
  if (message && state.liveObservedAssistantMessages.has(message)) {
    return false;
  }
  const streaming = isPlatformStreaming();
  if (streaming) {
    state.lastStreamingSeenAt = Date.now();
    return false;
  }
  const now = Date.now();
  const recentlyStreamed = now - state.lastStreamingSeenAt < 4000;
  const recentlyPrompted = now - state.lastUserPromptAt < 12000;
  if (recentlyStreamed || recentlyPrompted) {
    return false;
  }

  // Without an active/recent stream or user prompt, any mount while scrolled away from bottom is historical
  if (!isConversationNearBottom()) return true;
  if (now - state.lastUserScrollAt < 1200) return true;
  if (message && !isMessageViewportNearBottom(message)) return true;
  return false;
}

function collectRawShellExecCodes(message: HTMLElement): string[] {
  if (!message) return [];
  const candidates = [
    ...(message.matches?.(CODE_BLOCK_SELECTOR) ? [message] : []),
    ...message.querySelectorAll<HTMLElement>(CODE_BLOCK_SELECTOR),
  ];
  const codes: string[] = [];
  for (const el of candidates) {
    if (
      el.classList.contains("cls-output") ||
      el.closest(
        ".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper, .thinking-chain-container, .ds-think-content, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']"
      )
    ) {
      continue;
    }
    const codeEl = getCodeElement(el);
    if (!codeEl) continue;
    const codeText = extractCodeText(el, codeEl).trim();
    if (!codeText || isManualInstructionBlock(codeText)) continue;
    if (detectLang(el, codeEl) === "shell-exec") {
      codes.push(codeText);
    }
  }
  return codes;
}

function extractTurnNumber(message: HTMLElement): number {
  if (!message) return -1;
  const turnArticle = message.closest(
    'article[data-testid^="conversation-turn-"], [data-testid^="conversation-turn-"], [data-turn-key]'
  );
  const testId = turnArticle?.getAttribute("data-testid") || "";
  const m = testId.match(/conversation-turn-(\d+)/);
  if (m) return Number(m[1]);
  const turnKey = turnArticle?.getAttribute("data-turn-key") || "";
  const mk = turnKey.match(/(?:^|[:_-])(\d+)$/);
  if (mk) return Number(mk[1]);
  return -1;
}

function getAssistantTrackingKeys(message: HTMLElement): string[] {
  const keys: string[] = [];
  if (!message) return keys;

  const msgIdEl = message.matches?.("[data-message-id]")
    ? message
    : message.querySelector?.("[data-message-id]") || message.closest?.("[data-message-id]");
  const msgId = msgIdEl?.getAttribute("data-message-id");
  if (msgId) keys.push(`msgid:${msgId}`);

  const turnEl = message.closest?.(
    'article[data-testid^="conversation-turn-"], [data-turn-id], [data-turn-key], [data-chatgpt-search-unit-key]'
  );
  const turnId = turnEl?.getAttribute("data-turn-id");
  if (turnId) keys.push(`turnid:${turnId}`);
  const turnKey = turnEl?.getAttribute("data-turn-key");
  if (turnKey) keys.push(`turnkey:${turnKey}`);
  const searchKey = turnEl?.getAttribute("data-chatgpt-search-unit-key");
  if (searchKey) keys.push(`searchkey:${searchKey}`);

  const turnNum = extractTurnNumber(message);
  if (turnNum >= 0) keys.push(`turnnum:${turnNum}`);

  if (!keys.length) {
    // zai/ptero & other platforms without stable DOM identity (msgid/turn attrs):
    // fall back to a content-snapshot hash so key-based dedupe still works after DOM remounts
    const normalized = getMessageSnapshot(message).replace(/\s+/g, " ").trim().slice(0, 400);
    if (normalized) keys.push(`snap:${normalized.length}:${hashTextFnv1a(normalized)}`);
  }

  return keys;
}

function getCommandTrackingKey(message: HTMLElement, rawCode: string): string {
  const trimmed = String(rawCode || "").trim();
  if (!trimmed) return "";
  // Scope command dedupe strictly to a unique turn/message identity so repeated commands (e.g. `ls -la`) in new turns still run
  const identityKeys = getAssistantTrackingKeys(message);
  if (!identityKeys.length) return "";
  return `cmd:${location.pathname}:${identityKeys[0]}:${trimmed.length}:${hashTextFnv1a(trimmed)}`;
}

function markAssistantProcessed(message: HTMLElement): void {
  if (!message) return;
  state.knownAssistantMessages.add(message);
  state.liveObservedAssistantMessages.delete(message);
  const turnNum = extractTurnNumber(message);
  if (turnNum > state.highestSeenTurnNumber) {
    state.highestSeenTurnNumber = turnNum;
  }
  for (const key of getAssistantTrackingKeys(message)) {
    state.processedAssistantKeys.add(key);
  }
  for (const rawCode of collectRawShellExecCodes(message)) {
    const cmdKey = getCommandTrackingKey(message, rawCode);
    if (cmdKey) state.processedCommandKeys.add(cmdKey);
  }
}

function isAssistantAlreadyProcessed(message: HTMLElement): boolean {
  if (!message) return false;
  if (state.liveObservedAssistantMessages.has(message)) {
    return false;
  }
  const turnNum = extractTurnNumber(message);
  if (turnNum >= 0 && turnNum < state.highestSeenTurnNumber) {
    return true;
  }
  const keys = getAssistantTrackingKeys(message);
  if (keys.some((key) => state.processedAssistantKeys.has(key))) {
    return true;
  }
  const rawCodes = collectRawShellExecCodes(message);
  if (rawCodes.length > 0) {
    const allBlocksSeen = rawCodes.every((rawCode) => {
      const cmdKey = getCommandTrackingKey(message, rawCode);
      return Boolean(cmdKey) && state.processedCommandKeys.has(cmdKey);
    });
    if (allBlocksSeen) return true;
  }
  return false;
}

function getShellExecBlocks(message: HTMLElement): HTMLElement[] {
  const attached = [
    ...(message.matches?.("[data-cls-attached='1']") ? [message] : []),
    ...message.querySelectorAll<HTMLElement>("[data-cls-attached='1']"),
  ];

  return attached.filter((el) => {
    if (
      el.classList.contains("cls-output") ||
      el.closest(
        ".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper, .thinking-chain-container, .ds-think-content, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']"
      )
    ) {
      return false;
    }
    const codeEl = getCodeElement(el);
    if (!codeEl) return false;
    const codeText = extractCodeText(el, codeEl);
    if (isManualInstructionBlock(codeText)) return false;

    const lang = detectLang(el, codeEl);
    return lang === "shell-exec";
  });
}

export function rememberExistingAssistantMessages({
  includeStreamingLatest = false,
}: { includeStreamingLatest?: boolean } = {}): void {
  const messages = getAssistantMessages();
  state.prevRenderedAssistantKeys = messages.map(getStableAssistantDomId).filter(Boolean);
  const latest = messages[messages.length - 1];
  const shouldTrackStreaming =
    includeStreamingLatest && Boolean(latest) && isPlatformStreaming();

  state.pendingAutoMessages.clear();

  for (const message of messages) {
    if (shouldTrackStreaming && message === latest) {
      state.knownAssistantMessages.add(message);
      state.liveObservedAssistantMessages.add(message);
      state.pendingAutoMessages.add(message);
    } else {
      markAssistantProcessed(message);
    }
  }

  if (shouldTrackStreaming) {
    scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
  }
}

export function handleConversationRouteChange(nextPathname: string): void {
  state.lastTrackedPathname = nextPathname;
  state.lastVirtualizationKey = "";
  state.lastLocalActivityChars = 0;
  state.consecutiveAutoRuns = 0;
  state.knownAssistantMessages = new WeakSet();
  state.liveObservedAssistantMessages = new WeakSet();
  state.processedAssistantKeys = new Set();
  state.processedCommandKeys = new Set();
  state.prevRenderedAssistantKeys = [];
  state.highestSeenTurnNumber = -1;
  state.lastUserPromptAt = 0;
  state.pendingAutoMessages.clear();
  if (state.autoRunTimer !== null) clearTimeout(state.autoRunTimer);
  state.autoRunTimer = null;
  state.navigationSuppressUntil = Date.now() + 1500;
  rememberExistingAssistantMessages({ includeStreamingLatest: isPlatformStreaming() });
  refreshConversationContextStats(0, true);
}

export function collectLatestAssistantMessage(): void {
  if (!isAutoModeActive()) return;

  if (location.pathname !== state.lastTrackedPathname) {
    handleConversationRouteChange(location.pathname);
    return;
  }

  if (Date.now() < state.navigationSuppressUntil) {
    rememberExistingAssistantMessages({ includeStreamingLatest: isPlatformStreaming() });
    return;
  }

  const messages = getAssistantMessages();
  const isScrollVirtualization = isTopScrollVirtualizationMount(messages);
  const latest = messages[messages.length - 1];
  if (!latest) {
    setAutoStatus("No assistant", "Không tìm thấy message assistant.");
    return;
  }

  // Mark any earlier assistant messages in DOM as historical so virtualized mounts never trigger
  for (let i = 0; i < messages.length - 1; i++) {
    if (!state.knownAssistantMessages.has(messages[i])) {
      markAssistantProcessed(messages[i]);
    }
  }

  if (
    isScrollVirtualization &&
    !state.liveObservedAssistantMessages.has(latest) &&
    !isPlatformStreaming()
  ) {
    for (const msg of messages) {
      markAssistantProcessed(msg);
      if (!msg.dataset.clsAutoProcessed) {
        msg.dataset.clsAutoProcessed = "done";
      }
    }
    state.pendingAutoMessages.clear();
    return;
  }

  if (isAssistantAlreadyProcessed(latest)) {
    markAssistantProcessed(latest);
    if (!latest.dataset.clsAutoProcessed) {
      latest.dataset.clsAutoProcessed = "done";
    }
    return;
  }

  if (!state.knownAssistantMessages.has(latest)) {
    if (isHistoricalScrollMount(latest)) {
      markAssistantProcessed(latest);
      latest.dataset.clsAutoProcessed = "done";
      return;
    }
    state.knownAssistantMessages.add(latest);
    state.liveObservedAssistantMessages.add(latest);
    const turnNum = extractTurnNumber(latest);
    if (turnNum > state.highestSeenTurnNumber) state.highestSeenTurnNumber = turnNum;
    state.pendingAutoMessages.clear();
    state.pendingAutoMessages.add(latest);
    setAutoStatus("New reply", "Đã nhận diện phản hồi assistant mới.");
    return;
  }

  const msgState = latest.dataset.clsAutoProcessed;
  if (msgState === "done" || msgState === "multiple") {
    markAssistantProcessed(latest);
    return;
  }

  const blocks = getShellExecBlocks(latest);
  if (!blocks.length) return;

  if (msgState === "no-shell" || (msgState === "needs-token" && state.config.token)) {
    delete latest.dataset.clsAutoProcessed;
    for (const block of blocks) {
      if (block.dataset.clsAutoRunState === "needs-token" && state.config.token) {
        delete block.dataset.clsAutoRunState;
      }
    }
  }

  if (latest.dataset.clsAutoProcessed !== "done") {
    state.pendingAutoMessages.add(latest);
  }
}

export function scheduleAutoRunCheck(delay = AUTO_RUN_SETTLE_MS): void {
  if (!isAutoModeActive() || state.pendingAutoMessages.size === 0) return;

  if (state.autoRunTimer !== null) clearTimeout(state.autoRunTimer);
  state.autoRunTimer = setTimeout(() => {
    state.autoRunTimer = null;
    processPendingAutoRun();
  }, delay);
}

export async function processPendingAutoRun(): Promise<void> {
  if (!isAutoModeActive()) {
    state.pendingAutoMessages.clear();
    setAutoStatus("Disabled", "Auto-run đang tắt.");
    return;
  }
  if (state.autoRunProcessing) {
    scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
    return;
  }
  if (isPlatformStreaming()) {
    setAutoStatus("Waiting", `Đang chờ ${PLATFORM_LABEL} hoàn tất phản hồi.`);
    scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
    return;
  }

  const candidates = [...state.pendingAutoMessages].filter((message) => message.isConnected);
  state.pendingAutoMessages.clear();

  const messages = getAssistantMessages();
  const latest = messages[messages.length - 1];
  const message = candidates[candidates.length - 1];

  if (!message || message !== latest) {
    setAutoStatus("No new reply", "Không có message mới phù hợp để chạy.");
    return;
  }
  if (isHistoricalScrollMount(message)) {
    markAssistantProcessed(message);
    message.dataset.clsAutoProcessed = "done";
    setAutoStatus("Ready", "Bỏ qua tin nhắn lịch sử khi cuộn.");
    return;
  }
  if (isAssistantAlreadyProcessed(message)) {
    markAssistantProcessed(message);
    message.dataset.clsAutoProcessed = "done";
    setAutoStatus("Ready", "Tin nhắn đã được xử lý trước đó.");
    return;
  }
  if (["done", "multiple"].includes(message.dataset.clsAutoProcessed || "")) {
    markAssistantProcessed(message);
    return;
  }

  state.autoRunProcessing = true;
  try {
    const nodes = message.querySelectorAll<HTMLElement>(CODE_BLOCK_SELECTOR);
    for (const node of nodes) attachToPre(node, false);

    const snapshot = getMessageSnapshot(message);
    if (message.dataset.clsAutoStableSnapshot !== snapshot) {
      message.dataset.clsAutoStableSnapshot = snapshot;
      state.pendingAutoMessages.add(message);
      scheduleAutoRunCheck(AUTO_RUN_SETTLE_MS);
      return;
    }

    const shellBlocks = getShellExecBlocks(message);

    if (shellBlocks.length === 0) {
      const retries = Number(message.dataset.clsAutoNoShellRetries || 0);
      if (retries < 2) {
        message.dataset.clsAutoNoShellRetries = String(retries + 1);
        state.pendingAutoMessages.add(message);
        scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
        return;
      }
      message.dataset.clsAutoProcessed = "no-shell";
      setAutoStatus("No shell block", "Không nhận diện được block shell-exec.");
      return;
    }
    delete message.dataset.clsAutoNoShellRetries;

    if (shellBlocks.length > 1) {
      message.dataset.clsAutoProcessed = "multiple";
      markAssistantProcessed(message);
      setAutoStatus("Multiple blocks", "Có nhiều block shell-exec; bỏ qua auto-run.");
      return;
    }

    const preEl = shellBlocks[0];
    const codeEl = getCodeElement(preEl);
    const hostEl = getCodeBlockHost(preEl) || preEl;
    const barBtn =
      hostEl.previousElementSibling?.querySelector<HTMLButtonElement>(".cls-run-btn") ||
      preEl.previousElementSibling?.querySelector<HTMLButtonElement>(".cls-run-btn") ||
      hostEl.parentElement?.querySelector<HTMLButtonElement>(":scope > .cls-bar .cls-run-btn") ||
      preEl.parentElement?.querySelector<HTMLButtonElement>(":scope > .cls-bar .cls-run-btn");

    if (!codeEl || !(codeEl.textContent || "").trim() || !barBtn || barBtn.disabled) {
      state.pendingAutoMessages.add(message);
      scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
      return;
    }

    const blockState = preEl.dataset.clsAutoRunState;
    if (["manual", "done", "running"].includes(blockState || "")) {
      message.dataset.clsAutoProcessed = "done";
      markAssistantProcessed(message);
      return;
    }

    const cmdText = extractCodeText(preEl, codeEl).trim();
    const tier = classifyCommandTier(cmdText);
    const mode = getEffectivePermissionMode(state.config);

    const cmdKey = getCommandTrackingKey(message, cmdText);
    if (
      !state.liveObservedAssistantMessages.has(message) &&
      cmdKey &&
      state.processedCommandKeys.has(cmdKey)
    ) {
      preEl.dataset.clsAutoRunState = "done";
      message.dataset.clsAutoProcessed = "done";
      markAssistantProcessed(message);
      setAutoStatus("Ready", "Lệnh trong lượt này đã được xử lý trước đó.");
      return;
    }

    const allowedByMode =
      mode === "full-auto" ||
      (mode === "auto-edit" && (tier === "read-only" || tier === "auto-edit")) ||
      (mode === "read-only" && tier === "read-only");

    if (!allowedByMode) {
      message.dataset.clsAutoProcessed = "done";
      markAssistantProcessed(message);
      const neededMode = tier === "auto-edit" ? "Auto-Edit" : "Full-Auto";
      setAutoStatus(
        "Approval needed",
        `Chế độ hiện tại (${mode}) yêu cầu bấm Run thủ công cho lệnh ${tier} (hoặc chuyển sang ${neededMode}).`
      );
      return;
    }

    const maxRuns = Math.min(Math.max(Number(state.config.maxAutoRuns) || 10, 1), 50);
    if (state.consecutiveAutoRuns >= maxRuns) {
      await chrome.storage.local.set(modeToLegacyFlags("off"));
      setAutoStatus("Limit reached", `Đã đạt giới hạn ${maxRuns} lượt Auto liên tiếp.`);
      return;
    }

    if (!state.config.token) {
      setAutoStatus("No token", "Chưa cấu hình Bearer Token.");
      preEl.dataset.clsAutoRunState = "needs-token";
      message.dataset.clsAutoProcessed = "needs-token";
      return;
    }

    message.dataset.clsAutoProcessed = "done";
    markAssistantProcessed(message);
    state.consecutiveAutoRuns += 1;
    updatePillUI();
    const modeLabel = PERMISSION_MODES.find((m) => m.value === mode)?.short || mode;
    setAutoStatus("Running", `${modeLabel} bước ${state.consecutiveAutoRuns}/${maxRuns}.`);
    await executeBlock(preEl, codeEl, barBtn, "auto");
  } finally {
    state.autoRunProcessing = false;
    if (state.pendingAutoMessages.size) scheduleAutoRunCheck();
  }
}

export function scanAndMaybeAutoRun(isInitialScan = false): void {
  const selector = isInitialScan ? CODE_BLOCK_SELECTOR : UNATTACHED_CODE_BLOCK_SELECTOR;

  let scanRoots: Array<ParentNode> = [document];
  if (!isInitialScan) {
    const turns = getConversationTurnElements();
    if (turns.length > 2) {
      scanRoots = turns.slice(-2);
    }
  }

  for (const root of scanRoots) {
    const pres = root.querySelectorAll<HTMLElement>(selector);
    for (const preEl of pres) {
      if (
        preEl.classList.contains("cls-output") ||
        preEl.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")
      ) {
        continue;
      }
      attachToPre(preEl, isInitialScan);
    }
  }

  optimizeLongConversationDom();

  if (isInitialScan) {
    rememberExistingAssistantMessages();
    const mode = getEffectivePermissionMode(state.config);
    const readyLabel = mode === "off" ? "Manual" : "Ready";
    setAutoStatus(readyLabel, "Sẵn sàng nhận diện lệnh.");
    return;
  }

  if (!isAutoModeActive()) {
    setAutoStatus("Disabled", "Bật Auto-run hoặc Read-only Auto trong popup/pill.");
    return;
  }

  collectLatestAssistantMessage();
  if (state.pendingAutoMessages.size) scheduleAutoRunCheck();
}
