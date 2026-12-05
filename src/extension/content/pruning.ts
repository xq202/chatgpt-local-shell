import { state } from "./state.ts";
import {
  getPlatformConversationCharNodes,
  getPlatformTurnElements,
  isPlatformStreaming,
} from "./platforms.ts";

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

export function restorePrunedTurn(turnEl: HTMLElement): void {
  const savedFrag = state.prunedTurnFragments.get(turnEl);
  if (!savedFrag) return;
  state.prunedTurnFragments.delete(turnEl);
  turnEl.dataset.clsUserPinned = "1";
  delete turnEl.dataset.clsPruned;
  delete turnEl.dataset.clsPrunedChars;
  turnEl.replaceChildren(savedFrag);
  turnEl.classList.remove("cls-offscreen-turn");
}

export function pruneOldTurn(turnEl: HTMLElement, turnIndex: number): void {
  if (turnEl.dataset.clsPruned === "1" || turnEl.dataset.clsUserPinned === "1") return;
  const rawText = (turnEl.textContent || "").trim();
  const charCount = rawText.length;
  if (charCount < 120) return;

  const preview = rawText.replace(/\s+/g, " ").slice(0, 72);
  const frag = document.createDocumentFragment();
  while (turnEl.firstChild) {
    frag.appendChild(turnEl.firstChild);
  }
  state.prunedTurnFragments.set(turnEl, frag);
  turnEl.dataset.clsPruned = "1";
  turnEl.dataset.clsPrunedChars = String(charCount);

  const bar = document.createElement("div");
  bar.className = "cls-pruned-placeholder";

  const label = document.createElement("span");
  label.className = "cls-pruned-placeholder-label";
  label.textContent = `📦 Turn #${turnIndex + 1} đã thu gọn giảm tải (~${charCount.toLocaleString()} ký tự): ${preview}${rawText.length > 72 ? "…" : ""}`;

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

export function optimizeLongConversationDom(): void {
  const turns = getConversationTurnElements();
  const streaming = isPlatformStreaming();
  const virtualizationKey = `${turns.length}:${streaming ? 1 : 0}`;

  if (virtualizationKey !== state.lastVirtualizationKey) {
    state.lastVirtualizationKey = virtualizationKey;
    const keepFullTail = 4;
    const keepOffscreenTail = 8;
    const offscreenCutoff = Math.max(0, turns.length - keepFullTail);
    const pruneCutoff = Math.max(0, turns.length - keepOffscreenTail);

    for (let i = 0; i < turns.length; i++) {
      const turnEl = turns[i];
      if (i < pruneCutoff && !streaming) {
        turnEl.classList.add("cls-offscreen-turn");
        pruneOldTurn(turnEl, i);
      } else if (i < offscreenCutoff) {
        turnEl.classList.add("cls-offscreen-turn");
      } else {
        turnEl.classList.remove("cls-offscreen-turn");
      }
    }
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
  const nodes = getPlatformConversationCharNodes();

  if (!nodes.length) {
    const mainRoot = document.querySelector("main") || document.querySelector('[role="main"]');
    if (mainRoot) {
      return (mainRoot.textContent || "").trim().length;
    }
    return 0;
  }

  let total = 0;
  let prevTop: HTMLElement | null = null;
  for (const node of nodes) {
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
