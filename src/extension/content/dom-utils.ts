import { BOTTOM_SCROLL_THRESHOLD_PX } from "./state.ts";
import { getAssistantMessages } from "./platforms.ts";

export function hashTextFnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export function findConversationScrollContainer(): Element | null {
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

export function isConversationNearBottom(thresholdPx = BOTTOM_SCROLL_THRESHOLD_PX): boolean {
  const scroller = findConversationScrollContainer();
  if (!scroller) return true;
  const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  return distanceFromBottom <= thresholdPx;
}
