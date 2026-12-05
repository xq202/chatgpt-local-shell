import { PRUNE_SCROLL_IDLE_MS, PRUNE_VIEWPORT_MARGIN_PX, state } from "./state.ts";
import {
  getPlatformConversationCharNodes,
  getPlatformTurnElements,
  isPlatformStreaming,
} from "./platforms.ts";
import {
  findConversationScrollContainer,
  hashTextFnv1a,
  isConversationNearBottom,
} from "./dom-utils.ts";

export function getConversationTurnElements(): HTMLElement[] {
  const raw = getPlatformTurnElements();
  const filtered = raw.filter((el) => !el.closest("#cls-floating-pill, .cls-root-popover"));
  const topLevel: HTMLElement[] = [];
  let prev: HTMLElement | null = null;
  for (const el of filtered) {
    if (prev && prev.contains(el)) continue;
    prev = el;
    topLevel.push(el);
  }
  return topLevel;
}

function getTurnNodeUid(turnEl: HTMLElement): number {
  let uid = state.turnNodeUids.get(turnEl);
  if (!uid) {
    uid = state.nextTurnNodeUid++;
    state.turnNodeUids.set(turnEl, uid);
  }
  return uid;
}

const SEMANTIC_ID_ATTRS = [
  ["data-turn-id", "tid"],
  ["data-turn-key", "tkey"],
  ["data-chatgpt-search-unit-key", "sukey"],
  ["data-message-id", "mid"],
] as const;

export function extractSemanticTurnId(turnEl: HTMLElement): string {
  if (turnEl.dataset.clsPruned === "1" && turnEl.dataset.clsTurnId) {
    return turnEl.dataset.clsTurnId;
  }

  for (const [attr, prefix] of SEMANTIC_ID_ATTRS) {
    const val =
      turnEl.getAttribute(attr) ||
      turnEl.querySelector?.(`[${attr}]`)?.getAttribute(attr);
    if (val) {
      return `${prefix}:${val}`;
    }
  }

  if (turnEl.dataset.clsTurnId && turnEl.dataset.clsPruned === "1") {
    return turnEl.dataset.clsTurnId;
  }

  const normalized = (turnEl.textContent || "").replace(/\s+/g, " ").trim();
  const len = normalized.length;
  const head = normalized.slice(0, 240);
  const tail = normalized.slice(-240);
  const testId = turnEl.getAttribute("data-testid") || "";
  const digest = hashTextFnv1a(`${testId}|${len}|${head}|${tail}`);
  return `hash:${len}:${digest}`;
}

export function getTurnIdentity(turnEl: HTMLElement): string {
  return `${getTurnNodeUid(turnEl)}:${extractSemanticTurnId(turnEl)}`;
}

export function buildVirtualizationSignature(
  turns: HTMLElement[],
  streaming: boolean,
  pruneGateOpen: boolean
): string {
  return `${streaming ? 1 : 0}|${pruneGateOpen ? 1 : 0}|${turns.map(getTurnIdentity).join(",")}`;
}

export function resetPruningState(): void {
  state.lastVirtualizationKey = "";
  state.wasPlatformStreaming = false;
  state.lastScrollTop = null;
  state.readingHistoryMode = false;
  if (state.pruneScrollTimer !== null) {
    clearTimeout(state.pruneScrollTimer);
    state.pruneScrollTimer = null;
  }
  if (state.pruneStreamingTimer !== null) {
    clearTimeout(state.pruneStreamingTimer);
    state.pruneStreamingTimer = null;
  }
  state.prunedTurnFragments = new WeakMap();
}

export function recordConversationScroll(onIdleRecheck?: () => void): void {
  state.lastUserScrollAt = Date.now();
  const scroller = findConversationScrollContainer();
  if (scroller) {
    if (state.lastScrollTop !== null && scroller.scrollTop < state.lastScrollTop - 8) {
      state.readingHistoryMode = true;
    }
    if (isConversationNearBottom()) {
      state.readingHistoryMode = false;
    }
    state.lastScrollTop = scroller.scrollTop;
  }

  if (state.pruneScrollTimer !== null) {
    clearTimeout(state.pruneScrollTimer);
  }
  state.pruneScrollTimer = setTimeout(() => {
    state.pruneScrollTimer = null;
    if (isConversationNearBottom()) {
      state.readingHistoryMode = false;
    }
    optimizeLongConversationDom({ ignoreScrollCooldown: true });
    onIdleRecheck?.();
  }, PRUNE_SCROLL_IDLE_MS);
}

export function isTurnProtectedFromPruning(turnEl: HTMLElement): boolean {
  if (turnEl.dataset.clsPruned === "1" || turnEl.dataset.clsUserPinned === "1") {
    return true;
  }
  if (
    turnEl.dataset.clsExecuting === "1" ||
    Boolean(turnEl.querySelector?.('[data-cls-executing="1"]'))
  ) {
    return true;
  }
  if (
    typeof document !== "undefined" &&
    document.activeElement &&
    document.activeElement !== document.body &&
    turnEl.contains(document.activeElement)
  ) {
    return true;
  }

  const sel = typeof window !== "undefined" ? window.getSelection?.() : null;
  if (sel && !sel.isCollapsed) {
    const anchorInTurn = sel.anchorNode ? turnEl.contains(sel.anchorNode) : false;
    const focusInTurn = sel.focusNode ? turnEl.contains(sel.focusNode) : false;
    if (anchorInTurn || focusInTurn) {
      return true;
    }
  }

  try {
    if (turnEl.matches?.(":hover")) {
      return true;
    }
  } catch {}

  if (typeof turnEl.getBoundingClientRect === "function") {
    const rect = turnEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return true;
    }
    // Only prune turns safely above the viewport so reading/scrolling history is never disrupted
    if (rect.bottom >= -PRUNE_VIEWPORT_MARGIN_PX) {
      return true;
    }
  }

  return false;
}

function measureTurnChars(turnEl: HTMLElement): number {
  const charNodes = getPlatformConversationCharNodes().filter(
    (node) => turnEl === node || turnEl.contains(node)
  );
  if (!charNodes.length) {
    return (turnEl.textContent || "").length;
  }

  let total = 0;
  let prevTop: HTMLElement | null = null;
  for (const node of charNodes) {
    if (prevTop && prevTop.contains(node)) continue;
    prevTop = node;
    total += (node.textContent || "").length;
  }
  return total;
}

export function restorePrunedTurn(turnEl: HTMLElement): void {
  if (turnEl.dataset.clsPruned !== "1") return;
  const savedFrag = state.prunedTurnFragments.get(turnEl);
  state.prunedTurnFragments.delete(turnEl);
  turnEl.dataset.clsUserPinned = "1";
  delete turnEl.dataset.clsPruned;
  delete turnEl.dataset.clsPrunedChars;

  if (!savedFrag) return;

  turnEl.replaceChildren(savedFrag);
  turnEl.classList.remove("cls-offscreen-turn");

  if (!turnEl.dataset.clsAutoProcessed) {
    turnEl.dataset.clsAutoProcessed = "done";
  }
  for (const msg of turnEl.querySelectorAll<HTMLElement>(
    '[data-message-author-role="assistant"], model-response, .ds-message, .chat-markdown, .chat-msg.assistant'
  )) {
    if (!msg.dataset.clsAutoProcessed) {
      msg.dataset.clsAutoProcessed = "done";
    }
  }
  for (const pre of turnEl.querySelectorAll<HTMLElement>("[data-cls-attached='1']")) {
    if (!pre.dataset.clsAutoRan) {
      pre.dataset.clsAutoRan = "1";
    }
  }
}

export function pruneOldTurn(turnEl: HTMLElement, turnIndex: number): void {
  if (isTurnProtectedFromPruning(turnEl)) return;
  const rawText = (turnEl.textContent || "").trim();
  const charCount = rawText.length;
  if (charCount < 120) return;

  const measuredChars = measureTurnChars(turnEl) || charCount;
  turnEl.dataset.clsTurnId = extractSemanticTurnId(turnEl);

  const preview = rawText.replace(/\s+/g, " ").slice(0, 72);
  const frag = document.createDocumentFragment();
  while (turnEl.firstChild) {
    frag.appendChild(turnEl.firstChild);
  }
  state.prunedTurnFragments.set(turnEl, frag);
  turnEl.dataset.clsPruned = "1";
  turnEl.dataset.clsPrunedChars = String(measuredChars);

  const bar = document.createElement("div");
  bar.className = "cls-pruned-placeholder";

  const label = document.createElement("span");
  label.className = "cls-pruned-placeholder-label";
  label.textContent = `📦 Turn #${turnIndex + 1} đã thu gọn giảm tải (~${measuredChars.toLocaleString()} ký tự): ${preview}${rawText.length > 72 ? "…" : ""}`;

  const restoreBtn = document.createElement("button");
  restoreBtn.type = "button";
  restoreBtn.className = "cls-pruned-restore-btn";
  restoreBtn.textContent = "Mở lại";
  restoreBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    restorePrunedTurn(turnEl);
  });

  bar.appendChild(label);
  bar.appendChild(restoreBtn);
  turnEl.appendChild(bar);
}

export function optimizeLongConversationDom(options?: { ignoreScrollCooldown?: boolean }): void {
  const turns = getConversationTurnElements();
  const streaming = isPlatformStreaming();

  if (streaming) {
    state.wasPlatformStreaming = true;
    if (state.pruneStreamingTimer === null) {
      state.pruneStreamingTimer = setTimeout(() => {
        state.pruneStreamingTimer = null;
        optimizeLongConversationDom();
      }, 600);
    }
  } else if (state.wasPlatformStreaming) {
    state.wasPlatformStreaming = false;
    if (state.pruneStreamingTimer !== null) {
      clearTimeout(state.pruneStreamingTimer);
      state.pruneStreamingTimer = null;
    }
  }

  const recentlyScrolled =
    !options?.ignoreScrollCooldown &&
    state.lastUserScrollAt > 0 &&
    Date.now() - state.lastUserScrollAt < PRUNE_SCROLL_IDLE_MS;
  const pruneGateOpen =
    !streaming && !state.readingHistoryMode && !recentlyScrolled && isConversationNearBottom();

  const keepFullTail = 4;
  const keepOffscreenTail = 8;
  const offscreenCutoff = Math.max(0, turns.length - keepFullTail);
  const pruneCutoff = Math.max(0, turns.length - keepOffscreenTail);

  const signature = buildVirtualizationSignature(turns, streaming, pruneGateOpen);
  const hasPrunablePending =
    pruneGateOpen &&
    turns
      .slice(0, pruneCutoff)
      .some((el) => !isTurnProtectedFromPruning(el) && (el.textContent || "").trim().length >= 120);

  if (signature !== state.lastVirtualizationKey || hasPrunablePending) {
    for (let i = 0; i < turns.length; i++) {
      const turnEl = turns[i];
      if (i < pruneCutoff) {
        if (pruneGateOpen) {
          if (!isTurnProtectedFromPruning(turnEl)) {
            turnEl.classList.add("cls-offscreen-turn");
            pruneOldTurn(turnEl, i);
          } else if (turnEl.dataset.clsUserPinned === "1") {
            turnEl.classList.remove("cls-offscreen-turn");
          }
        } else if (turnEl.dataset.clsUserPinned !== "1") {
          turnEl.classList.add("cls-offscreen-turn");
        }
      } else if (i < offscreenCutoff) {
        if (turnEl.dataset.clsUserPinned !== "1") {
          turnEl.classList.add("cls-offscreen-turn");
        }
      } else {
        turnEl.classList.remove("cls-offscreen-turn");
      }
    }
    state.lastVirtualizationKey = buildVirtualizationSignature(turns, streaming, pruneGateOpen);
  }

  const outputs = [...document.querySelectorAll<HTMLElement>(".cls-output-wrapper")];
  if (outputs.length > 2) {
    for (let i = 0; i < outputs.length - 2; i++) {
      const wrapper = outputs[i];
      if (wrapper.dataset.clsAutoCollapsed === "1") continue;
      wrapper.dataset.clsAutoCollapsed = "1";
      const pre = wrapper.querySelector(".cls-output");
      const toggleBtn = wrapper.querySelector(".cls-output-tools .cls-tool-btn:last-child");
      if (pre && !pre.classList.contains("collapsed")) {
        pre.classList.add("collapsed");
        if (toggleBtn && (toggleBtn.textContent === "Thu gọn" || toggleBtn.textContent === "Collapse")) {
          toggleBtn.textContent = "Mở rộng";
        }
      }
    }
  }
}

export function getConversationChars(): number {
  const charNodes = getPlatformConversationCharNodes();
  const prunedNodes = [
    ...document.querySelectorAll<HTMLElement>('[data-cls-pruned="1"][data-cls-pruned-chars]'),
  ];
  const combined = [...new Set([...charNodes, ...prunedNodes])];

  if (!combined.length) {
    const mainRoot = document.querySelector("main") || document.querySelector('[role="main"]');
    if (mainRoot) {
      return (mainRoot.textContent || "").trim().length;
    }
    return 0;
  }

  combined.sort((a, b) => {
    if (a === b) return 0;
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });

  let total = 0;
  let prevTop: HTMLElement | null = null;
  for (const node of combined) {
    if (prevTop && prevTop.contains(node)) continue;
    prevTop = node;
    const prunedHost =
      node.dataset?.clsPruned === "1"
        ? node
        : node.closest<HTMLElement>('[data-cls-pruned="1"]');
    if (prunedHost && prunedHost.dataset?.clsPrunedChars) {
      total += Number(prunedHost.dataset.clsPrunedChars) || 0;
      continue;
    }
    total += (node.textContent || "").length;
  }
  return total;
}
