import { DEFAULT_CONFIG, type ExtensionConfig } from "../shared/config.ts";
import { isAutoModeActive, state } from "./state.ts";
import { isPlatformStreaming } from "./platforms.ts";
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

  let lastPathname = location.pathname;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const isExtensionOwnNode = (node: Node | null) => {
    const el = node?.nodeType === Node.ELEMENT_NODE ? (node as Element) : node?.parentElement;
    return Boolean(
      el?.closest?.(
        "#cls-floating-pill, .cls-bar, .cls-output-wrapper, .cls-root-popover, .cls-pruned-placeholder"
      )
    );
  };

  const recordUserScroll = () => {
    state.lastUserScrollAt = Date.now();
  };
  const recordUserInteraction = (e: KeyboardEvent | PointerEvent) => {
    if (e.type === "keydown") {
      const ke = e as KeyboardEvent;
      if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(ke.key)) {
        state.lastUserScrollAt = Date.now();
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
        state.lastUserScrollAt = Date.now();
      }
    }
  };
  window.addEventListener("wheel", recordUserScroll, { passive: true, capture: true });
  window.addEventListener("touchmove", recordUserScroll, { passive: true, capture: true });
  document.addEventListener("keydown", recordUserInteraction, { passive: true, capture: true });
  document.addEventListener("pointerdown", recordUserInteraction, { passive: true, capture: true });

  const observer = new MutationObserver((mutations) => {
    const pathChanged = location.pathname !== lastPathname;
    if (!pathChanged && mutations.every((m) => isExtensionOwnNode(m.target))) {
      return;
    }
    if (pathChanged || location.pathname !== state.lastTrackedPathname) {
      lastPathname = location.pathname;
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
  });
}

init();
