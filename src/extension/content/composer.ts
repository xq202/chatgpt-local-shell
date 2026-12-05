import { isElementVisible, state } from "./state.ts";
import {
  EDITOR_SELECTORS,
  PLATFORM,
  PLATFORM_LABEL,
  SEND_BUTTON_SELECTORS,
  isPlatformStreaming,
} from "./platforms.ts";

export interface InsertSendResult {
  ok: boolean;
  sent: boolean;
  reason: string;
}

type ComposerEditorElement = HTMLElement & {
  value?: string;
  select?: () => void;
  _valueTracker?: { setValue(v: string): void };
};

export async function insertTextAndSend(
  text: string,
  dedupeKey = ""
): Promise<InsertSendResult> {
  if (dedupeKey) {
    const now = Date.now();
    for (const [key, ts] of state.sentResultTimestamps.entries()) {
      if (now - ts > 60_000) state.sentResultTimestamps.delete(key);
    }
    if (state.sentResultTimestamps.has(dedupeKey)) {
      return {
        ok: true,
        sent: true,
        reason: "Kết quả này đã được gửi trước đó; bỏ qua gửi lặp.",
      };
    }
  }

  const markSent = () => {
    if (dedupeKey) state.sentResultTimestamps.set(dedupeKey, Date.now());
  };

  const editorSelector = EDITOR_SELECTORS[PLATFORM].join(", ");

  const visibleEditors = [...document.querySelectorAll<HTMLElement>(editorSelector)].filter(
    (el) =>
      isElementVisible(el) &&
      !el.closest("aside, nav, header, [role='dialog'], .cls-root-popover, #cls-floating-pill")
  );
  visibleEditors.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
  const editor = visibleEditors[0] as ComposerEditorElement | undefined;

  if (!editor) {
    return {
      ok: false,
      sent: false,
      reason: `Không tìm thấy ô soạn thảo ${PLATFORM_LABEL}.`,
    };
  }

  const normalize = (value: string) =>
    String(value || "")
      .normalize("NFC")
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  const readEditor = () =>
    editor.tagName === "TEXTAREA" || editor.tagName === "INPUT"
      ? editor.value || ""
      : editor.innerText || editor.textContent || "";

  if (normalize(readEditor())) {
    return {
      ok: false,
      sent: false,
      reason: "Ô chat đang có bản nháp; không ghi đè.",
    };
  }

  editor.click?.();
  editor.focus();

  if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
    const previousValue = editor.value || "";
    const prototype =
      editor.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) setter.call(editor, text);
    else editor.value = text;
    if (editor._valueTracker) {
      editor._valueTracker.setValue(previousValue);
    }
    editor.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: text,
      })
    );
    editor.dispatchEvent(new Event("change", { bubbles: true }));

    if (!normalize(readEditor()).includes("[Local Shell Result]")) {
      try {
        editor.focus();
        editor.select?.();
        document.execCommand("insertText", false, text);
      } catch {}
    }
  } else {
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      selection?.removeAllRanges();
      selection?.addRange(range);
    } catch {}

    let inserted = false;
    if (PLATFORM === "chatgpt" && editor.classList.contains("ProseMirror")) {
      // Populate ProseMirror paragraphs directly so ChatGPT never converts long pastes into a .txt attachment
      editor.innerHTML = "";
      for (const line of text.split("\n")) {
        const p = document.createElement("p");
        if (line) p.textContent = line;
        else p.appendChild(document.createElement("br"));
        editor.appendChild(p);
      }
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      inserted = normalize(readEditor()).includes("[Local Shell Result]");
    }

    if (!inserted) {
      try {
        inserted = document.execCommand("insertText", false, text);
      } catch {}
    }

    if (
      PLATFORM !== "chatgpt" &&
      (!inserted || !normalize(readEditor()).includes("[Local Shell Result]"))
    ) {
      try {
        const data = new DataTransfer();
        data.setData("text/plain", text);
        editor.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: data,
          })
        );
        await new Promise((resolve) => setTimeout(resolve, 60));
      } catch {}
    }

    if (!normalize(readEditor()).includes("[Local Shell Result]")) {
      if (
        (PLATFORM === "gemini" && editor.classList.contains("ql-editor")) ||
        (PLATFORM === "chatgpt" && editor.classList.contains("ProseMirror"))
      ) {
        editor.innerHTML = "";
        for (const line of text.split("\n")) {
          const p = document.createElement("p");
          if (line) p.textContent = line;
          else p.appendChild(document.createElement("br"));
          editor.appendChild(p);
        }
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        editor.innerText = text;
        editor.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: text,
          })
        );
        editor.dispatchEvent(new Event("change", { bubbles: true }));
      }
    } else if (PLATFORM === "gemini" || PLATFORM === "qwen") {
      // Ensure framework change detection notices the updated content
      editor.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  await new Promise((resolve) => setTimeout(resolve, 250));

  const currentNormalized = normalize(readEditor());
  if (!editor.isConnected || !currentNormalized.includes("[Local Shell Result]")) {
    return {
      ok: false,
      sent: false,
      reason: "Đã thử chèn nhưng composer không xác nhận được kết quả shell.",
    };
  }

  if (!state.config.autoSend) {
    return {
      ok: true,
      sent: false,
      reason: "Đã chèn kết quả; tùy chọn tự động gửi đang tắt.",
    };
  }

  const sendSelectors = SEND_BUTTON_SELECTORS[PLATFORM];

  const findSendButton = (): HTMLElement | null => {
    const scope =
      editor.closest(
        '#chat-input-area, .chat-input-wrap, form, .input-area, .text-input-field, chat-input, .bf38813a, .ec4f5d61, .message-input-container, .chat-input-container, .messageInputContainer, .fai-BebopLiteChatInput, [class*="ChatInput"], [data-testid="composer"], [class*="composer"]'
      ) ||
      (PLATFORM === "deepseek" ? editor.parentElement?.parentElement : null) ||
      (PLATFORM === "qwen" || PLATFORM === "copilot" || PLATFORM === "zai"
        ? editor.parentElement?.parentElement?.parentElement
        : null) ||
      document;
    const scopes: Array<ParentNode> = scope !== document ? [scope, document] : [document];

    for (const selector of sendSelectors) {
      const candidates = [
        ...new Set(scopes.flatMap((container) => [...container.querySelectorAll<HTMLElement>(selector)])),
      ];

      for (const button of candidates) {
        const label = (button.getAttribute("aria-label") || "").toLowerCase();
        if (
          ["voice", "dictate", "stop", "microphone", "micrô", "thoại", "dừng", "ngừng"].some((word) =>
            label.includes(word)
          )
        ) {
          continue;
        }
        if (
          isElementVisible(button) &&
          !(button as HTMLButtonElement).disabled &&
          button.getAttribute("aria-disabled") !== "true" &&
          !button.classList.contains("disabled") &&
          !button.classList.contains("ds-icon-button--disabled")
        ) {
          return button;
        }
      }
    }

    if (PLATFORM === "deepseek" || PLATFORM === "qwen" || PLATFORM === "copilot") {
      // Walk up from textarea to locate the composer container holding both textarea and the send icon button
      let container = editor.parentElement;
      for (let depth = 0; depth < 5 && container && container !== document.body; depth++) {
        const roleButtons = [
          ...container.querySelectorAll<HTMLElement>('div[role="button"], button'),
        ].filter((btn) => {
          if (!isElementVisible(btn)) return false;
          if ((btn as HTMLButtonElement).disabled || btn.getAttribute("aria-disabled") === "true") {
            return false;
          }
          if (
            btn.classList.contains("disabled") ||
            btn.classList.contains("ds-icon-button--disabled")
          ) {
            return false;
          }
          if (!btn.querySelector("svg, i")) return false;
          const label = (btn.getAttribute("aria-label") || "").toLowerCase();
          if (
            [
              "voice",
              "dictate",
              "stop",
              "microphone",
              "micrô",
              "thoại",
              "dừng",
              "ngừng",
              "attach",
              "upload",
              "đính kèm",
            ].some((w) => label.includes(w))
          ) {
            return false;
          }
          // Ignore mode toggle pills like DeepThink / Thinking / Search that have visible text labels
          const btnText = (btn.innerText || btn.textContent || "").trim();
          if (btnText.length > 0) return false;
          return true;
        });

        if (roleButtons.length > 0) {
          // Pick the rightmost icon-only button in the composer (places Send at the bottom-right)
          roleButtons.sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            return rb.right - ra.right || rb.bottom - ra.bottom;
          });
          return roleButtons[0];
        }
        container = container.parentElement;
      }
    }

    return null;
  };

  const submitWithEnter = () => {
    try {
      editor.focus();
      const eventInit: KeyboardEventInit & { keyCode: number; which: number } = {
        key: "Enter",
        code: "Enter",
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      };
      editor.dispatchEvent(new KeyboardEvent("keydown", eventInit));
      editor.dispatchEvent(new KeyboardEvent("keypress", eventInit));
      editor.dispatchEvent(new KeyboardEvent("keyup", eventInit));
    } catch {}
  };

  const markPromptSubmitted = () => {
    state.lastUserPromptAt = Date.now();
    markSent();
  };

  const isMessageSubmitted = () =>
    !editor.isConnected || !normalize(readEditor()) || isPlatformStreaming();

  let sendClicked = false;
  let enterSubmitted = false;

  for (let attempt = 0; attempt < 20; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 200));

    if (isMessageSubmitted()) {
      markPromptSubmitted();
      return { ok: true, sent: true, reason: "Tin nhắn đã được gửi." };
    }

    if (normalize(readEditor()) !== currentNormalized) {
      return {
        ok: true,
        sent: false,
        reason: "Composer đã thay đổi; hủy gửi để bảo vệ nội dung người dùng.",
      };
    }

    if (!sendClicked) {
      const sendButton = findSendButton();
      if (sendButton) {
        sendClicked = true;
        sendButton.click();
        await new Promise((resolve) => setTimeout(resolve, 500));

        if (isMessageSubmitted()) {
          markPromptSubmitted();
          return { ok: true, sent: true, reason: "Đã gửi qua nút Send." };
        }
        continue;
      }
    }

    if (!enterSubmitted && (sendClicked || attempt >= 2)) {
      enterSubmitted = true;
      submitWithEnter();
      await new Promise((resolve) => setTimeout(resolve, 450));
      if (isMessageSubmitted()) {
        markPromptSubmitted();
        return { ok: true, sent: true, reason: "Đã gửi bằng phím Enter." };
      }
    }
  }

  return {
    ok: true,
    sent: false,
    reason: "Đã chèn kết quả nhưng không xác nhận được thao tác gửi.",
  };
}
