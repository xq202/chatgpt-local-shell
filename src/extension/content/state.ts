import {
  DEFAULT_CONFIG,
  getEffectivePermissionMode,
  type ExtensionConfig,
} from "../shared/config.ts";

export interface CheckpointTurn {
  executionId: string;
  files: string[];
  timestamp: string;
}

export interface CheckpointState {
  turnCount: number;
  fileCount: number;
  latestTurn: CheckpointTurn | null;
}

export const AUTO_RUN_SETTLE_MS = 650;
export const AUTO_RUN_RECHECK_MS = 350;
export const BOTTOM_SCROLL_THRESHOLD_PX = 220;
export const PRUNE_VIEWPORT_MARGIN_PX = 300;
export const PRUNE_SCROLL_IDLE_MS = 450;

export const CODE_BLOCK_SELECTOR =
  '[data-code-block-source="true"], .scriptor-component-code-block, .scriptor-codeblock-virtualized, .app-code[data-code-view], pre:not(.cls-output), .cm-editor, .monaco-editor';

export const UNATTACHED_CODE_BLOCK_SELECTOR =
  '[data-code-block-source="true"]:not([data-cls-attached="1"]), .scriptor-component-code-block:not([data-cls-attached="1"]), .scriptor-codeblock-virtualized:not([data-cls-attached="1"]), .app-code[data-code-view]:not([data-cls-attached="1"]), pre:not(.cls-output):not([data-cls-attached="1"]), .cm-editor:not([data-cls-attached="1"]), .monaco-editor:not([data-cls-attached="1"])';

export const state = {
  config: { ...DEFAULT_CONFIG } as ExtensionConfig,
  isOnline: false,
  serverAllowedRoot: "",
  pillDot: null as HTMLSpanElement | null,
  rootDirBtn: null as HTMLButtonElement | null,
  rootPopoverEl: null as HTMLDivElement | null,
  modeSelectEl: null as HTMLSelectElement | null,
  stepBudgetBtn: null as HTMLButtonElement | null,
  stopAllBtn: null as HTMLButtonElement | null,
  undoBtn: null as HTMLButtonElement | null,
  handoverBtn: null as HTMLButtonElement | null,
  handoverPopoverEl: null as HTMLDivElement | null,
  ctxStatsEl: null as HTMLSpanElement | null,
  autoStatusEl: null as HTMLSpanElement | null,
  consecutiveAutoRuns: 0,
  lastAutoStatus: "",
  pendingSessionReset: false,
  checkpointState: { turnCount: 0, fileCount: 0, latestTurn: null } as CheckpointState,
  sentResultTimestamps: new Map<string, number>(),
  activeAborts: new Map<string, AbortController>(),
  knownAssistantMessages: new WeakSet<HTMLElement>(),
  liveObservedAssistantMessages: new WeakSet<HTMLElement>(),
  processedAssistantKeys: new Set<string>(),
  processedCommandKeys: new Set<string>(),
  prevRenderedAssistantKeys: [] as string[],
  highestSeenTurnNumber: -1,
  lastTrackedPathname: typeof location !== "undefined" ? location.pathname : "/",
  lastTrackedRouteKey: "",
  navigationSuppressUntil: 0,
  lastUserScrollAt: 0,
  lastStreamingSeenAt: 0,
  lastUserPromptAt: 0,
  pendingAutoMessages: new Set<HTMLElement>(),
  autoRunTimer: null as ReturnType<typeof setTimeout> | null,
  autoRunProcessing: false,
  lastVirtualizationKey: "",
  wasPlatformStreaming: false,
  lastScrollTop: null as number | null,
  readingHistoryMode: false,
  pruneScrollTimer: null as ReturnType<typeof setTimeout> | null,
  pruneStreamingTimer: null as ReturnType<typeof setTimeout> | null,
  turnNodeUids: new WeakMap<HTMLElement, number>(),
  nextTurnNodeUid: 1,
  prunedTurnFragments: new WeakMap<HTMLElement, DocumentFragment>(),
  lastLocalActivityChars: 0,
  lastContextRefreshAt: 0,
};

export function isAutoModeActive(): boolean {
  return getEffectivePermissionMode(state.config) !== "off";
}

export function isElementVisible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  const style = getComputedStyle(element);
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    style.visibility !== "hidden" &&
    style.display !== "none"
  );
}
