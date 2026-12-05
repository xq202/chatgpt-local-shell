import { DEFAULT_CONFIG, type ExtensionConfig } from "../shared/config.ts";
import { isAutoModeActive, state } from "./state.ts";
import { getSessionId, isPlatformStreaming } from "./platforms.ts";
import {
  checkHealth,
  createFloatingPill,
  refreshConversationContextStats,
  updatePillUI,
} from "./ui-pill.ts";
import {
  handleConversationRouteChange,
  rememberExistingAssistantMessages,
  scanAndMaybeAutoRun,
} from "./auto-run.ts";
import { recordConversationScroll } from "./pruning.ts";

async function loadConfig(): Promise<void> {
  const stored = (await chrome.storage.local.get(DEFAULT_CONFIG)) as ExtensionConfig;
  state.config = { ...DEFAULT_CONFIG, ...stored };
  updatePillUI();
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;

  const wasAnyAutoEnabled = isAutoModeActive();
  for (const [key, value] of Object.entries(changes)) {
    (state.config as unknown as Record<string, unknown>)[key] = value.newValue;
  }

  if (changes.cwd && changes.cwd.oldValue !== changes.cwd.newValue) {
    state.pendingSessionReset = true;
  }

  const isAnyAutoEnabled = isAutoModeActive();
  if (!wasAnyAutoEnabled && isAnyAutoEnabled) {
    state.consecutiveAutoRuns = 0;
    if (state.autoRunTimer !== null) clearTimeout(state.autoRunTimer);
    state.autoRunTimer = null;
    rememberExistingAssistantMessages({ includeStreamingLatest: true });
  } else if (wasAnyAutoEnabled && !isAnyAutoEnabled) {
    if (state.autoRunTimer !== null) clearTimeout(state.autoRunTimer);
    state.autoRunTimer = null;
    state.pendingAutoMessages.clear();
  }

  updatePillUI();
  if (isAnyAutoEnabled && changes.token) scanAndMaybeAutoRun(false);
});

async function init(): Promise<void> {
  await loadConfig();
  createFloatingPill();
  refreshConversationContextStats();
  scanAndMaybeAutoRun(true);
  checkHealth();
  setInterval(checkHealth, 8000);

  const getRouteSignature = () => `${location.pathname}${location.search}|${getSessionId()}`;
  let lastPathname = location.pathname;
  state.lastTrackedPathname = lastPathname;
  state.lastTrackedRouteKey = getRouteSignature();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const isExtensionOwnNode = (node: Node | null) => {
    const el = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement;
    return Boolean(
      el?.closest?.(
        "#cls-floating-pill, .cls-bar, .cls-output-wrapper, .cls-root-popover, .cls-pruned-placeholder"
      )
    );
  };

  const onUserScroll = () => {
    recordConversationScroll(() => refreshConversationContextStats());
  };
  const recordUserInteraction = (e: KeyboardEvent | PointerEvent) => {
    if (e.type === "keydown") {
      const ke = e as KeyboardEvent;
      if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(ke.key)) {
        onUserScroll();
        return;
      }
      if (ke.key === "Enter" && !ke.shiftKey) {
        const target = ke.target as Element | null;
        if (target?.matches?.('#prompt-textarea, textarea, [contenteditable="true"]')) {
          state.lastUserPromptAt = Date.now();
        }
      }
      return;
    }
    if (e.type === "pointerdown") {
      const target = e.target as Element | null;
      const sendBtn = target?.closest?.(
        'button[data-testid="send-button"], button[aria-label*="Send" i], button[aria-label*="Gửi" i], button[title*="Send" i], button#chat-send-btn'
      );
      if (sendBtn) {
        state.lastUserPromptAt = Date.now();
      } else if (!target?.closest?.("#cls-floating-pill, .cls-bar, form")) {
        onUserScroll();
      }
    }
  };
  window.addEventListener("scroll", onUserScroll, { passive: true, capture: true });
  window.addEventListener("wheel", onUserScroll, { passive: true, capture: true });
  window.addEventListener("touchmove", onUserScroll, { passive: true, capture: true });
  document.addEventListener("keydown", recordUserInteraction, { passive: true, capture: true });
  document.addEventListener("pointerdown", recordUserInteraction, { passive: true, capture: true });
  window.addEventListener("popstate", () => {
    const routeKey = getRouteSignature();
    if (location.pathname !== lastPathname || routeKey !== state.lastTrackedRouteKey) {
      lastPathname = location.pathname;
      state.lastTrackedRouteKey = routeKey;
      handleConversationRouteChange(location.pathname);
    }
  });

  const observer = new MutationObserver((mutations) => {
    const routeKey = getRouteSignature();
    const pathChanged =
      location.pathname !== lastPathname || routeKey !== state.lastTrackedRouteKey;
    if (!pathChanged && mutations.every((m) => isExtensionOwnNode(m.target))) {
      return;
    }
    if (pathChanged || location.pathname !== state.lastTrackedPathname) {
      lastPathname = location.pathname;
      state.lastTrackedRouteKey = routeKey;
      handleConversationRouteChange(location.pathname);
    }
    if (timer !== null) clearTimeout(timer);
    const debounceMs = isPlatformStreaming() ? 800 : 350;
    timer = setTimeout(() => {
      refreshConversationContextStats();
      scanAndMaybeAutoRun(false);
    }, debounceMs);
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-busy", "disabled", "data-testid", "data-turn-id", "data-message-id"],
  });
}

init();
