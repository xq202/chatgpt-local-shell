import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { PRUNE_SCROLL_IDLE_MS, state } from "../src/extension/content/state.ts";
import { handleConversationRouteChange } from "../src/extension/content/auto-run.ts";
import {
  extractSemanticTurnId,
  getConversationChars,
  optimizeLongConversationDom,
  recordConversationScroll,
  resetPruningState,
  restorePrunedTurn,
} from "../src/extension/content/pruning.ts";

interface MockScrollerMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

const GLOBAL_KEYS = [
  "window",
  "document",
  "location",
  "Node",
  "HTMLElement",
  "Element",
  "DocumentFragment",
  "getComputedStyle",
] as const;

let activeWin: Window | null = null;
const savedGlobals = new Map<string, { existed: boolean; value: unknown }>();

function setupDom(url = "https://chatgpt.com/c/conv-prune-1"): {
  win: Window;
  doc: Document;
  scroller: HTMLElement;
  metrics: MockScrollerMetrics;
  container: HTMLElement;
} {
  if (activeWin) {
    activeWin.close();
    activeWin = null;
  }

  for (const key of GLOBAL_KEYS) {
    if (!savedGlobals.has(key)) {
      savedGlobals.set(key, {
        existed: key in globalThis,
        value: (globalThis as Record<string, unknown>)[key],
      });
    }
  }

  const win = new Window({ url, width: 1280, height: 800 });
  activeWin = win;

  const globals = globalThis as Record<string, unknown>;
  globals.window = win;
  globals.document = win.document;
  globals.location = win.location;
  globals.Node = win.Node;
  globals.HTMLElement = win.HTMLElement;
  globals.Element = win.Element;
  globals.DocumentFragment = win.DocumentFragment;
  globals.getComputedStyle = win.getComputedStyle.bind(win);

  const metrics: MockScrollerMetrics = {
    scrollTop: 3200,
    scrollHeight: 4000,
    clientHeight: 800,
  };

  const doc = win.document as unknown as Document;
  const scroller = doc.createElement("main");
  scroller.style.overflowY = "auto";
  Object.defineProperty(scroller, "scrollHeight", {
    configurable: true,
    get: () => metrics.scrollHeight,
  });
  Object.defineProperty(scroller, "clientHeight", {
    configurable: true,
    get: () => metrics.clientHeight,
  });
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => metrics.scrollTop,
    set: (v: number) => {
      metrics.scrollTop = v;
    },
  });

  const container = doc.createElement("div");
  container.setAttribute("data-thread-find-target", "conversation");
  scroller.appendChild(container);
  doc.body.appendChild(scroller);

  resetPruningState();
  state.lastUserScrollAt = 0;

  return { win, doc, scroller, metrics, container };
}

afterEach(() => {
  resetPruningState();
  state.lastUserScrollAt = 0;
  if (activeWin) {
    activeWin.close();
    activeWin = null;
  }
  const globals = globalThis as Record<string, unknown>;
  for (const [key, saved] of savedGlobals.entries()) {
    if (saved.existed) {
      globals[key] = saved.value;
    } else {
      delete globals[key];
    }
  }
  savedGlobals.clear();
});

function setRect(el: HTMLElement, top: number, bottom: number, width = 720): void {
  el.getBoundingClientRect = () =>
    ({
      top,
      bottom,
      left: 0,
      right: width,
      width,
      height: Math.max(0, bottom - top),
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function createChatGptTurn(
  doc: Document,
  index: number,
  options?: {
    turnId?: string | null;
    role?: "user" | "assistant";
    text?: string;
    includeShellBlock?: boolean;
    top?: number;
    bottom?: number;
  }
): HTMLElement {
  const article = doc.createElement("article");
  article.setAttribute("data-testid", `conversation-turn-${index + 1}`);
  if (options?.turnId !== null) {
    article.setAttribute("data-turn-id", options?.turnId || `turn-id-${index}`);
  }

  const msg = doc.createElement("div");
  msg.setAttribute("data-message-author-role", options?.role || (index % 2 === 0 ? "user" : "assistant"));
  const p = doc.createElement("p");
  p.textContent =
    options?.text ||
    `Turn #${index} conversation content `.repeat(5) + `unique-marker-${index}`;
  msg.appendChild(p);

  if (options?.includeShellBlock) {
    const pre = doc.createElement("pre");
    pre.setAttribute("data-cls-attached", "1");
    const code = doc.createElement("code");
    code.className = "language-shell-exec";
    code.textContent = "ls -la";
    pre.appendChild(code);
    msg.appendChild(pre);
  }

  article.appendChild(msg);

  const top = options?.top ?? (index - 8) * 300;
  const bottom = options?.bottom ?? top + 240;
  setRect(article, top, bottom);
  return article;
}

function createGeminiTurn(doc: Document, index: number, top: number, bottom: number): HTMLElement {
  const wrapper = doc.createElement("div");
  wrapper.className = "conversation-container";
  wrapper.setAttribute("data-turn-id", `gem-turn-${index}`);

  const uq = doc.createElement("user-query");
  uq.textContent = `Gemini prompt #${index}: ` + "x".repeat(80);
  const mr = doc.createElement("model-response");
  mr.textContent = `Gemini reply #${index}: ` + "y".repeat(120);

  wrapper.append(uq, mr);
  setRect(wrapper, top, bottom);
  return wrapper;
}

describe("Extension DOM Pruning (src/extension/content/pruning.ts)", () => {
  test("1. Nhận diện DOM: thay thế node lịch sử giữ nguyên tổng 12 turn vẫn kích hoạt pruning", () => {
    const { doc, container } = setupDom();
    const turns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(doc, i, { top, bottom: top + 240 });
    });
    container.append(...turns);

    optimizeLongConversationDom();

    expect(turns.slice(0, 4).every((el) => el.dataset.clsPruned === "1")).toBe(true);
    expect(turns.slice(4, 8).every((el) => !el.dataset.clsPruned && el.classList.contains("cls-offscreen-turn"))).toBe(true);
    expect(turns.slice(8, 12).every((el) => !el.dataset.clsPruned && !el.classList.contains("cls-offscreen-turn"))).toBe(true);

    // Replace turns 1, 2, 3 with 3 new DOM nodes while keeping total turns = 12
    const replacements = [101, 102, 103].map((id, idx) => {
      const top = -1700 + idx * 300;
      return createChatGptTurn(doc, idx + 1, {
        turnId: `hist-${id}`,
        top,
        bottom: top + 240,
      });
    });
    turns[1].replaceWith(replacements[0]);
    turns[2].replaceWith(replacements[1]);
    turns[3].replaceWith(replacements[2]);

    optimizeLongConversationDom();

    expect(replacements.every((el) => el.dataset.clsPruned === "1")).toBe(true);
    expect(replacements.every((el) => Boolean(el.querySelector(".cls-pruned-placeholder")))).toBe(true);

    // Fallback content-hash identity (no data-turn-id) preserves clsTurnId once pruned
    const { doc: docNoId, container: cNoId } = setupDom();
    const noIdTurns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(docNoId, i, { turnId: null, top, bottom: top + 240 });
    });
    cNoId.append(...noIdTurns);
    const idBeforePrune = extractSemanticTurnId(noIdTurns[0]);
    optimizeLongConversationDom();
    expect(noIdTurns[0].dataset.clsPruned).toBe("1");
    expect(extractSemanticTurnId(noIdTurns[0])).toBe(idBeforePrune);
  });

  test("2. Streaming: tạm hoãn pruning khi đang stream và tự chạy lại sau khi AI kết thúc", async () => {
    const { doc, container } = setupDom();
    const turns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(doc, i, { top, bottom: top + 240 });
    });
    container.append(...turns);

    const stopBtn = doc.createElement("button");
    stopBtn.setAttribute("data-testid", "stop-button");
    setRect(stopBtn, 720, 750, 32);
    doc.body.appendChild(stopBtn);

    optimizeLongConversationDom();
    expect(turns.slice(0, 4).every((el) => el.dataset.clsPruned !== "1")).toBe(true);

    // Simulate streaming end solely via stop button removal without another manual call
    stopBtn.remove();
    await new Promise((r) => setTimeout(r, 680));

    expect(turns.slice(0, 4).every((el) => el.dataset.clsPruned === "1")).toBe(true);
  });

  test("3. Lịch sử: tạm dừng pruning khi người dùng cuộn lên và tải thêm turn ở đầu hội thoại", async () => {
    const { doc, metrics, container } = setupDom();
    const turns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(doc, i, { top, bottom: top + 240 });
    });
    container.append(...turns);

    optimizeLongConversationDom();
    expect(turns.slice(0, 4).every((el) => el.dataset.clsPruned === "1")).toBe(true);

    // First record bottom position, then scroll upward to read history
    recordConversationScroll();
    metrics.scrollTop = 300;
    recordConversationScroll();

    // Prepend 4 older history turns above viewport while reading history
    const prepended = [-4, -3, -2, -1].map((idx) =>
      createChatGptTurn(doc, idx + 100, {
        turnId: `prepended-${idx}`,
        top: -2600 + (idx + 4) * 280,
        bottom: -2360 + (idx + 4) * 280,
      })
    );
    container.prepend(...prepended);
    optimizeLongConversationDom();

    expect(state.readingHistoryMode).toBe(true);
    expect(prepended.every((el) => el.dataset.clsPruned !== "1")).toBe(true);

    // Scroll back to bottom and wait past scroll idle window
    metrics.scrollTop = 3200;
    recordConversationScroll();
    await new Promise((r) => setTimeout(r, PRUNE_SCROLL_IDLE_MS + 80));

    expect(state.readingHistoryMode).toBe(false);
    expect(prepended.every((el) => el.dataset.clsPruned === "1")).toBe(true);
  });

  test("4. Bảo vệ nội dung: không thu gọn turn đang hiển thị hoặc đang tương tác", () => {
    const { doc, container } = setupDom();
    const turns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(doc, i, { top, bottom: top + 240 });
    });

    // Turn 0 is inside viewport
    setRect(turns[0], 100, 320);

    // Turn 1 is offscreen but contains focused activeElement
    const focusInput = doc.createElement("input");
    turns[1].appendChild(focusInput);

    // Turn 2 is offscreen but has an actively executing command block
    const runningPre = doc.createElement("pre");
    runningPre.dataset.clsExecuting = "1";
    turns[2].appendChild(runningPre);

    container.append(...turns);
    focusInput.focus();

    optimizeLongConversationDom();

    expect(turns[0].dataset.clsPruned).toBeUndefined();
    expect(turns[1].dataset.clsPruned).toBeUndefined();
    expect(turns[2].dataset.clsPruned).toBeUndefined();
    expect(turns[3].dataset.clsPruned).toBe("1");
    expect(turns.slice(8, 12).every((el) => !el.classList.contains("cls-offscreen-turn"))).toBe(true);
  });

  test("5. Restore: bấm nút Mở lại phục hồi đầy đủ nội dung DOM gốc", () => {
    const { doc, container } = setupDom();
    const turns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(doc, i, {
        role: i === 0 ? "user" : undefined,
        top,
        bottom: top + 240,
      });
    });
    if (turns[0].firstElementChild) {
      const pre = doc.createElement("pre");
      const code = doc.createElement("code");
      code.className = "language-shell-exec";
      code.textContent = "ls -la";
      pre.appendChild(code);
      turns[0].firstElementChild.appendChild(pre);
    }
    container.append(...turns);
    const originalHtml = turns[0].innerHTML;

    optimizeLongConversationDom();
    const restoreBtn = turns[0].querySelector<HTMLButtonElement>(".cls-pruned-restore-btn");
    expect(restoreBtn).not.toBeNull();

    restoreBtn!.click();

    expect(turns[0].querySelector(".cls-pruned-placeholder")).toBeNull();
    expect(turns[0].dataset.clsPruned).toBeUndefined();
    expect(turns[0].dataset.clsUserPinned).toBe("1");
    expect(turns[0].classList.contains("cls-offscreen-turn")).toBe(false);
    expect(turns[0].innerHTML).toBe(originalHtml);
    expect(turns[0].querySelector("code.language-shell-exec")?.textContent).toBe("ls -la");
  });

  test("6. Không lặp: restore nhiều lần không nhân đôi, không thu gọn lại hoặc tự chạy lại lệnh cũ", () => {
    const { doc, container } = setupDom();
    const turns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(doc, i, {
        role: i === 0 ? "assistant" : undefined,
        top,
        bottom: top + 240,
        includeShellBlock: i === 0,
      });
    });
    container.append(...turns);
    const originalChildCount = turns[0].childElementCount;
    const originalText = turns[0].textContent;

    optimizeLongConversationDom();
    turns[0].querySelector<HTMLButtonElement>(".cls-pruned-restore-btn")!.click();

    // Repeated restore calls should be idempotent no-ops
    restorePrunedTurn(turns[0]);
    restorePrunedTurn(turns[0]);
    expect(turns[0].childElementCount).toBe(originalChildCount);
    expect(turns[0].textContent).toBe(originalText);

    // Restored history assistant turns/blocks must stay guarded against auto-run
    const restoredMsg = turns[0].querySelector<HTMLElement>('[data-message-author-role="assistant"]');
    const restoredPre = turns[0].querySelector<HTMLElement>("[data-cls-attached='1']");
    expect(restoredMsg?.dataset.clsAutoProcessed).toBe("done");
    expect(restoredPre?.dataset.clsAutoRan).toBe("1");

    // Appending more turns should prune turns 4..6 but keep user-pinned turns[0] intact
    const extraTurns = [12, 13, 14].map((i) =>
      createChatGptTurn(doc, i, { top: 200 + (i - 12) * 150, bottom: 340 + (i - 12) * 150 })
    );
    container.append(...extraTurns);
    setRect(turns[4], -900, -660);
    setRect(turns[5], -650, -410);
    setRect(turns[6], -620, -380);

    optimizeLongConversationDom();

    expect(turns[0].dataset.clsPruned).toBeUndefined();
    expect(turns[0].dataset.clsUserPinned).toBe("1");
    expect(turns[4].dataset.clsPruned).toBe("1");
    expect(turns[5].dataset.clsPruned).toBe("1");
    expect(turns[6].dataset.clsPruned).toBe("1");
  });

  test("7. Context accounting: getConversationChars giữ chính xác tổng ký tự trên cả ChatGPT và Gemini", () => {
    // 7a. ChatGPT structure (article wrapper around [data-message-author-role])
    const cg = setupDom("https://chatgpt.com/c/ctx-chatgpt");
    const cgTurns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(cg.doc, i, { top, bottom: top + 240 });
    });
    cg.container.append(...cgTurns);

    const cgBefore = getConversationChars();
    optimizeLongConversationDom();
    expect(cgTurns.slice(0, 4).every((el) => el.dataset.clsPruned === "1")).toBe(true);
    const cgDuring = getConversationChars();
    cgTurns[0].querySelector<HTMLButtonElement>(".cls-pruned-restore-btn")!.click();
    cgTurns[1].querySelector<HTMLButtonElement>(".cls-pruned-restore-btn")!.click();
    const cgAfter = getConversationChars();

    expect(cgBefore).toBeGreaterThan(0);
    expect(cgDuring).toBe(cgBefore);
    expect(cgAfter).toBe(cgBefore);

    // 7b. Gemini structure (.conversation-container around user-query & model-response)
    const gm = setupDom("https://gemini.google.com/app/ctx-gemini");
    const gmTurns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createGeminiTurn(gm.doc, i, top, top + 240);
    });
    gm.container.append(...gmTurns);

    const gmBefore = getConversationChars();
    optimizeLongConversationDom();
    expect(gmTurns.slice(0, 4).every((el) => el.dataset.clsPruned === "1")).toBe(true);
    const gmDuring = getConversationChars();
    gmTurns[0].querySelector<HTMLButtonElement>(".cls-pruned-restore-btn")!.click();
    const gmAfter = getConversationChars();

    expect(gmBefore).toBeGreaterThan(0);
    expect(gmDuring).toBe(gmBefore);
    expect(gmAfter).toBe(gmBefore);
  });

  test("8. Điều hướng SPA: handleConversationRouteChange reset sạch state để hội thoại mới prune độc lập", () => {
    const { doc, container, win } = setupDom("https://chatgpt.com/c/conv-old");
    state.readingHistoryMode = true;
    state.lastScrollTop = 120;
    state.lastVirtualizationKey = "stale-key";

    // Navigate to a new conversation path and reset state
    win.history.pushState({}, "", "/c/conv-new-42");
    handleConversationRouteChange(win.location.pathname);

    expect(state.readingHistoryMode).toBe(false);
    expect(state.lastScrollTop).toBeNull();
    expect(state.lastVirtualizationKey).toBe("");

    const nextTurns = Array.from({ length: 12 }, (_, i) => {
      const top = i < 4 ? -2000 + i * 300 : (i - 7) * 200;
      return createChatGptTurn(doc, i, { turnId: `new-${i}`, top, bottom: top + 240 });
    });
    container.replaceChildren(...nextTurns);

    optimizeLongConversationDom();

    expect(nextTurns.slice(0, 4).every((el) => el.dataset.clsPruned === "1")).toBe(true);
  });
});
