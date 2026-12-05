import { isElementVisible } from "./state.ts";

export type PlatformId =
  | "chatgpt"
  | "gemini"
  | "deepseek"
  | "qwen"
  | "copilot"
  | "zai"
  | "ptero";

export const PLATFORM_MATCHERS: ReadonlyArray<readonly [PlatformId, (h: string) => boolean]> = [
  ["gemini", (h) => h === "gemini.google.com"],
  ["deepseek", (h) => h === "chat.deepseek.com"],
  ["qwen", (h) => h === "chat.qwen.ai"],
  ["copilot", (h) => h === "copilot.com" || h === "copilot.microsoft.com" || h.endsWith(".copilot.com")],
  ["zai", (h) => h === "chat.z.ai" || h.endsWith(".z.ai")],
  ["ptero", (h) => h === "ptero.pro" || h.endsWith(".ptero.pro")],
];

export function detectPlatform(
  hostname = typeof location !== "undefined" ? location.hostname : ""
): PlatformId {
  return PLATFORM_MATCHERS.find(([, match]) => match(hostname))?.[0] || "chatgpt";
}

export const PLATFORM: PlatformId = detectPlatform();

export const PLATFORM_LABELS: Record<PlatformId, string> = {
  gemini: "Gemini",
  deepseek: "DeepSeek",
  qwen: "Qwen",
  copilot: "Copilot",
  zai: "Z.ai",
  ptero: "Ptero",
  chatgpt: "ChatGPT",
};

export function getPlatformLabel(platform = detectPlatform()): string {
  return PLATFORM_LABELS[platform] || "ChatGPT";
}

export const PLATFORM_LABEL = getPlatformLabel(PLATFORM);

export const STREAMING_SELECTORS: Record<PlatformId, string[]> = {
  gemini: [
    'button[aria-label*="Stop" i]',
    'button[aria-label*="Dừng" i]',
    'button[aria-label*="Ngừng" i]',
    'button[data-test-id*="stop" i]',
    "button.stop-button",
    ".send-button.stop",
  ],
  deepseek: [
    'button[aria-label*="Stop" i]',
    'div[role="button"][aria-label*="Stop" i]',
    'button[aria-label*="Dừng" i]',
    'button[aria-label*="停止" i]',
    ".ds-markdown--streaming",
    "._4f9bf79 .ds-loading",
  ],
  qwen: [
    'button[aria-label*="Stop" i]',
    'button[aria-label*="Dừng" i]',
    'button[aria-label*="停止" i]',
    '[role="button"][aria-label*="Stop" i]',
    '[role="button"][aria-label*="Dừng" i]',
    '[role="button"][aria-label*="停止" i]',
    "form button i.icon-StopIcon",
    "i.icon-StopIcon",
    "button.stop-button",
    ".message-input-right-button-stop",
    ".qwen-markdown--streaming",
  ],
  copilot: [
    'button[data-testid*="stop" i]',
    'button[aria-label*="Stop" i]',
    'button[aria-label*="Dừng" i]',
    'button[aria-label*="Ngừng" i]',
    '[role="button"][aria-label*="Stop" i]',
    '[data-testid="ai-message"][aria-busy="true"]',
    '[data-content="ai-message"][aria-busy="true"]',
  ],
  zai: [
    'button[aria-label="Stop" i]',
    'button[aria-label*="Stop" i]',
    'button[aria-label*="Dừng" i]',
    'button[aria-label*="停止" i]',
    '[data-slot="agent-thinking-indicator"]',
  ],
  ptero: [
    "#chat-send-btn.is-stop",
    'button#chat-send-btn[title*="Stop" i]',
    'button#chat-send-btn[aria-label*="Stop" i]',
  ],
  chatgpt: [
    'button[data-testid="stop-button"]',
    'button[data-testid="stop-generating-button"]',
    'button[aria-label="Stop" i]',
    'button[aria-label="Stop generating" i]',
    'button[aria-label="Stop streaming" i]',
    'button[aria-label*="Dừng" i]',
    '[data-message-author-role="assistant"] .result-streaming',
  ],
};

export const COMPOSER_STOP_CONFIG: Partial<
  Record<PlatformId, { editorSelector: string; composerSelector: string; fallbackDepth: 2 | 3 }>
> = {
  deepseek: {
    editorSelector: "textarea#chat-input, textarea",
    composerSelector: ".bf38813a, .ec4f5d61, form",
    fallbackDepth: 2,
  },
  qwen: {
    editorSelector:
      'textarea.message-input-textarea, #chat-input, div[contenteditable="true"][role="textbox"], textarea',
    composerSelector: ".message-input-container, .chat-input-container, form",
    fallbackDepth: 3,
  },
  zai: {
    editorSelector: "textarea#chat-input, textarea._message-input-scope, textarea",
    composerSelector: ".messageInputContainer, form",
    fallbackDepth: 3,
  },
  copilot: {
    editorSelector:
      '#m365-chat-editor-target-element, [data-lexical-editor="true"], textarea#userInput, textarea[data-testid="composer-input"], [contenteditable="true"][role="textbox"], textarea',
    composerSelector:
      '.fai-BebopLiteChatInput, [class*="ChatInput"], [data-testid="composer"], form, [class*="composer"], [class*="input"]',
    fallbackDepth: 3,
  },
};

export const CODE_BLOCK_CONTAINER_SELECTORS: Partial<Record<PlatformId, string>> = {
  gemini: "code-block, .code-block",
  deepseek: ".md-code-block",
  qwen: ".qwen-markdown-code, .code-block, [class*='code-block'], [class*='markdown-code'], [class*='codeBlock']",
  copilot:
    '.scriptor-component-code-block, .scriptor-codeblock-virtualized, [id^="code-block-host-"], [data-testid*="code"], [class*="code-block"], [class*="CodeBlock"], [class*="codeBlock"]',
  ptero: ".chat-code-block",
};

export function getPlatformCodeBlock(preEl: HTMLElement): HTMLElement | null {
  const platform = detectPlatform();
  if (platform === "zai") {
    const appCode = preEl.closest<HTMLElement>(".app-code[data-code-view]");
    return appCode?.parentElement?.parentElement || appCode || null;
  }
  const selector = CODE_BLOCK_CONTAINER_SELECTORS[platform];
  return selector ? preEl.closest<HTMLElement>(selector) : null;
}

export const EDITOR_SELECTORS: Record<PlatformId, string[]> = {
  gemini: [
    "rich-textarea div.ql-editor[contenteditable='true']",
    "div.ql-editor[contenteditable='true']",
    "rich-textarea [contenteditable='true']",
    '[aria-label="Enter a prompt here"][contenteditable="true"]',
    '[aria-label*="Nhập câu lệnh" i][contenteditable="true"]',
    '[aria-label*="Hỏi Gemini" i][contenteditable="true"]',
    '[contenteditable="true"][role="textbox"]',
    "textarea:not([aria-hidden='true'])",
  ],
  deepseek: [
    "textarea#chat-input",
    "textarea.ds-scroll-area",
    'textarea[placeholder*="DeepSeek" i]',
    "textarea",
  ],
  qwen: [
    "textarea.message-input-textarea",
    "#chat-input",
    'textarea[placeholder*="Qwen" i]',
    'div[contenteditable="true"][role="textbox"]',
    "textarea",
  ],
  copilot: [
    "#m365-chat-editor-target-element",
    '[data-lexical-editor="true"][contenteditable="true"]',
    'span[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"][role="textbox"]',
    "textarea#userInput",
    'textarea[data-testid="composer-input"]',
    'textarea[placeholder*="Copilot" i]',
    "textarea",
  ],
  zai: [
    "textarea#chat-input",
    "textarea._message-input-scope",
    'textarea[placeholder*="Send a Message" i]',
    "textarea",
  ],
  ptero: [
    "textarea#chat-input",
    "textarea.chat-input",
    'textarea[placeholder*="Message the AI" i]',
    "textarea",
  ],
  chatgpt: [
    "#prompt-textarea",
    'div[contenteditable="true"][role="textbox"]',
    "textarea",
  ],
};

export const SEND_BUTTON_SELECTORS: Record<PlatformId, string[]> = {
  gemini: [
    'button[aria-label="Send message"]',
    'button[aria-label="Gửi tin nhắn"]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="Gửi" i]',
    "button.send-button",
    ".send-button",
    'button[data-test-id="send-button"]',
    'button[type="submit"]',
  ],
  deepseek: [
    'div[role="button"][aria-label*="Send" i]',
    'button[aria-label*="Send" i]',
    'div[role="button"][aria-label*="Gửi" i]',
    'div[role="button"][aria-label*="发送" i]',
    ".bf38813a div[role='button'].ds-icon-button:last-of-type",
    ".ec4f5d61 div[role='button'].ds-icon-button:last-of-type",
    'button[type="submit"]',
  ],
  qwen: [
    "#send-message-button",
    ".message-input-right-button-send",
    'button[aria-label*="Send" i]',
    'button[aria-label*="Gửi" i]',
    'button[aria-label*="发送" i]',
    '[role="button"][aria-label*="Send" i]',
    '[role="button"][aria-label*="Gửi" i]',
    '[role="button"][aria-label*="发送" i]',
    'button[type="submit"]',
  ],
  copilot: [
    'button[data-testid="submit-button"]',
    'button[data-testid="send-button"]',
    'button[aria-label*="Submit" i]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="Gửi" i]',
    '.fai-BebopLiteChatInput__actions button:not([data-testid="PlusMenuButton"])',
    'button[type="submit"]',
  ],
  zai: [
    "button#send-message-button",
    "button.sendMessageButton",
    'button[aria-label*="Send" i]',
    'button[aria-label*="Gửi" i]',
    'button[type="submit"]',
  ],
  ptero: [
    "button#chat-send-btn",
    'button#chat-send-btn[title*="Send" i]',
  ],
  chatgpt: [
    'button[data-testid="send-button"]',
    'button[data-testid="composer-send-button"]',
    "button#composer-submit-button",
    'button[aria-label*="Send" i]',
    'button[aria-label*="Gửi" i]',
    'button[type="submit"]',
  ],
};

const SESSION_PATH_PATTERNS: Partial<Record<PlatformId, { regex: RegExp; reject?: string }>> = {
  chatgpt: { regex: /\/c\/([a-zA-Z0-9-]+)/ },
  gemini: { regex: /\/app\/([a-zA-Z0-9_-]+)/ },
  deepseek: { regex: /\/a\/chat\/s\/([a-zA-Z0-9_-]+)/ },
  qwen: { regex: /\/c\/([a-zA-Z0-9_-]+)/ },
  copilot: { regex: /\/(?:chat\/conversation|chats|chat|c)\/([a-zA-Z0-9_-]+)/, reject: "conversation" },
  zai: { regex: /\/c\/([a-zA-Z0-9_-]+)/ },
};

export function getSessionId(): string {
  const platform = detectPlatform();
  const path = typeof location !== "undefined" ? location.pathname || "" : "";
  if (platform === "ptero") {
    let activeId =
      document.querySelector<HTMLElement>(".chat-conv-item.active")?.dataset?.id?.trim() || "";
    if (!activeId) {
      try {
        activeId = (localStorage.getItem("mlp_ai_chat_active_conversation") || "").trim();
      } catch {}
    }
    if (activeId) {
      return `ptero:${activeId.replace(/[^a-zA-Z0-9._:-]/g, "_")}`;
    }
  } else {
    const matcher = SESSION_PATH_PATTERNS[platform];
    if (matcher) {
      const m = path.match(matcher.regex);
      if (m && (!matcher.reject || m[1] !== matcher.reject)) {
        return `${platform}:${m[1]}`;
      }
    }
  }

  try {
    let fallback = sessionStorage.getItem("cls_tab_session_id");
    if (!fallback) {
      fallback = `${platform}:tab-${crypto.randomUUID()}`;
      sessionStorage.setItem("cls_tab_session_id", fallback);
    }
    return fallback;
  } catch {
    return `${platform}:default`;
  }
}

export function isPlatformStreaming(): boolean {
  const platform = detectPlatform();
  const selectors = STREAMING_SELECTORS[platform];
  if (
    selectors.some((selector) =>
      [...document.querySelectorAll(selector)].some(isElementVisible)
    )
  ) {
    return true;
  }

  if (platform === "gemini") {
    const responses = [...document.querySelectorAll("model-response")];
    const latest = responses[responses.length - 1];
    if (latest && latest.getAttribute("aria-busy") === "true" && isElementVisible(latest)) {
      return true;
    }
  } else if (platform === "chatgpt") {
    const chatEditor = [
      ...document.querySelectorAll('#prompt-textarea, div[contenteditable="true"][role="textbox"], textarea'),
    ].find(isElementVisible);
    const form = chatEditor?.closest?.("form") || document.querySelector("main form");
    if (form) {
      const stopBtn = [...form.querySelectorAll<HTMLButtonElement>("button")].find((btn) => {
        if (!isElementVisible(btn) || btn.disabled) return false;
        const testId = (btn.getAttribute("data-testid") || "").toLowerCase();
        const label = (btn.getAttribute("aria-label") || "").toLowerCase();
        return (
          testId.includes("stop") ||
          label === "stop" ||
          label.includes("stop generating") ||
          label.includes("stop streaming") ||
          label.includes("dừng")
        );
      });
      if (stopBtn) return true;
    }
  } else {
    const stopCfg = COMPOSER_STOP_CONFIG[platform];
    if (stopCfg) {
      const editor = [...document.querySelectorAll(stopCfg.editorSelector)].find(isElementVisible);
      const fallbackParent =
        stopCfg.fallbackDepth === 2
          ? editor?.parentElement?.parentElement
          : editor?.parentElement?.parentElement?.parentElement;
      const composer = editor?.closest(stopCfg.composerSelector) || fallbackParent;
      if (composer) {
        const actionBtns = [...composer.querySelectorAll<HTMLElement>('div[role="button"], button')];
        const hasStopSquare = actionBtns.some((btn) => {
          if (
            !isElementVisible(btn) ||
            (btn as HTMLButtonElement).disabled ||
            btn.getAttribute("aria-disabled") === "true"
          ) {
            return false;
          }
          const rect = btn.querySelector("svg rect");
          const label = (btn.getAttribute("aria-label") || "").toLowerCase();
          const cls = typeof btn.className === "string" ? btn.className.toLowerCase() : "";
          return (
            Boolean(rect) ||
            label.includes("stop") ||
            label.includes("dừng") ||
            label.includes("停止") ||
            cls.includes("stop")
          );
        });
        if (hasStopSquare) return true;
      }
    }
  }

  return false;
}

const ASSISTANT_MESSAGE_HANDLERS: Record<PlatformId, () => HTMLElement[]> = {
  zai: () => {
    const root: ParentNode = document.getElementById("messages-container") || document;
    const nodes = [...root.querySelectorAll<HTMLElement>(".chat-markdown")].filter((node) => {
      if (
        node.closest(
          ".cls-output-wrapper, #cls-floating-pill, .cls-bar, .user-message, .thinking-chain-container, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']"
        )
      ) {
        return false;
      }
      return Boolean((node.innerText || node.textContent || "").trim());
    });
    return [...new Set(nodes)];
  },
  ptero: () => {
    return [...document.querySelectorAll<HTMLElement>(".chat-msg.assistant")].filter((node) => {
      if (node.closest(".cls-output-wrapper, #cls-floating-pill, .cls-bar")) return false;
      const text = (node.innerText || node.textContent || "").trim();
      return Boolean(text);
    });
  },
  gemini: () => {
    const selectors = [
      "model-response",
      '[data-message-author="assistant"]',
      "message-content",
      ".model-response-text",
      ".response-content",
    ];
    for (const selector of selectors) {
      const nodes = [...new Set(document.querySelectorAll<HTMLElement>(selector))];
      const meaningful = nodes.filter((node) =>
        (node.innerText || node.textContent || "").trim()
      );
      if (meaningful.length) return meaningful;
    }
    return [];
  },
  deepseek: () => {
    const messages = [...document.querySelectorAll<HTMLElement>(".ds-message")].filter((node) =>
      Boolean(node.querySelector(".ds-markdown"))
    );
    if (messages.length) return messages;

    const markdowns = [...document.querySelectorAll<HTMLElement>(".ds-markdown")];
    if (markdowns.length) {
      return [...new Set(markdowns.map((md) => md.closest<HTMLElement>(".ds-message") || md))];
    }
    return [];
  },
  qwen: () => {
    const isMessageItem = (el: HTMLElement | null) => {
      if (!el || el === document.body) return false;
      const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
      if (/(list|container|wrapper|scroll|history|thread|chat-body)/.test(cls)) return false;
      return (
        /(message-item|chat-message|assistant-message|response-message|message-assistant)/.test(cls) ||
        el.hasAttribute("data-message-id") ||
        el.getAttribute("data-message-author-role") === "assistant" ||
        el.getAttribute("data-role") === "assistant"
      );
    };
    const findMessageRoot = (node: HTMLElement) => {
      let cur: HTMLElement | null = node;
      for (let i = 0; i < 6 && cur && cur !== document.body; i++) {
        if (isMessageItem(cur)) return cur;
        cur = cur.parentElement;
      }
      return node;
    };
    const selectors = [
      "[data-message-author-role='assistant']",
      "[data-role='assistant']",
      ".chat-assistant-message",
      ".message-assistant",
      "[class*='assistant-message']",
      "[class*='response-message']",
      ".qwen-markdown",
      "[class*='qwen-markdown']",
      "[class*='markdown-content']",
    ];
    for (const selector of selectors) {
      const nodes = [...document.querySelectorAll<HTMLElement>(selector)].filter(
        (node) =>
          !node.closest(
            "[data-message-author-role='user'], [data-role='user'], [class*='user-message'], [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']"
          ) && Boolean((node.innerText || node.textContent || "").trim())
      );
      if (nodes.length) {
        return [...new Set(nodes.map(findMessageRoot))];
      }
    }
    return [];
  },
  copilot: () => {
    const isUserNode = (el: Element) =>
      Boolean(
        el.closest?.(
          '[data-testid="chatQuestion"], [data-content="user-message"], [data-testid="user-message"], [data-author="user"], [data-message-author-role="user"], [class*="UserMessage"], [class*="user-message"], [class*="userMessage"]'
        )
      );

    const selectors = [
      '[data-testid="copilot-message-reply-div"]',
      '[data-testid="copilot-message-div"]',
      '[data-testid="markdown-reply"]',
      '[data-content="ai-message"]',
      '[data-testid="ai-message"]',
      '[data-author="bot"]',
      '[data-message-author-role="assistant"]',
      '[class*="ai-message"]',
      '[class*="aiMessage"]',
      '[class*="bot-message"]',
      '[class*="botMessage"]',
      '[class*="assistant-message"]',
    ];
    for (const selector of selectors) {
      const nodes = [...new Set(document.querySelectorAll<HTMLElement>(selector))].filter(
        (node) =>
          !isUserNode(node) &&
          !node.closest('[class*="think"], [class*="reasoning"], nav, aside, header, form') &&
          Boolean((node.innerText || node.textContent || "").trim())
      );
      if (nodes.length) return nodes;
    }

    // Fallback 1: locate Copilot response turns via message action buttons (Thumbs up/down, Regenerate, Copy)
    const mainRoot: HTMLElement =
      document.querySelector<HTMLElement>('main, [role="main"]') || document.body;
    const actionButtons = [
      ...mainRoot.querySelectorAll<HTMLElement>(
        'button[aria-label*="Like" i], button[aria-label*="Dislike" i], button[aria-label*="Thumbs" i], button[aria-label*="Regenerate" i], button[aria-label*="Retry" i], button[aria-label*="Thích" i], button[aria-label*="Không thích" i], button[aria-label*="Thử lại" i]'
      ),
    ].filter((btn) => !btn.closest("#cls-floating-pill, .cls-bar, form, nav, aside"));

    if (actionButtons.length) {
      const turnRoots: HTMLElement[] = [];
      for (const btn of actionButtons) {
        let cur = btn.parentElement;
        let candidate: HTMLElement | null = null;
        for (let i = 0; i < 8 && cur && cur !== mainRoot && cur !== document.body; i++) {
          const text = (cur.innerText || cur.textContent || "").trim();
          const hasCodeOrProse = Boolean(cur.querySelector("pre, p, ul, ol, code")) || text.length > 0;
          if (hasCodeOrProse && !isUserNode(cur)) {
            candidate = cur;
          }
          // Stop before ascending into a container holding multiple turns
          if (
            cur.parentElement &&
            cur.parentElement.querySelectorAll(
              'button[aria-label*="Like" i], button[aria-label*="Thumbs" i], button[aria-label*="Regenerate" i], button[aria-label*="Thích" i]'
            ).length > 1
          ) {
            break;
          }
          cur = cur.parentElement;
        }
        if (candidate) turnRoots.push(candidate);
      }
      const uniqueTurns = [...new Set(turnRoots)];
      if (uniqueTurns.length) return uniqueTurns;
    }

    // Fallback 2: locate message containers holding attached shell blocks inside <main>
    const attachedPres = [...mainRoot.querySelectorAll<HTMLElement>('[data-cls-attached="1"]')].filter(
      (el) => !isUserNode(el)
    );
    if (attachedPres.length) {
      const blocks = attachedPres.map((pre) => {
        let cur = pre.parentElement;
        for (let i = 0; i < 6 && cur && cur !== mainRoot && cur !== document.body; i++) {
          if (cur.parentElement && cur.parentElement.children.length > 1) return cur;
          cur = cur.parentElement;
        }
        return pre.parentElement || pre;
      });
      return [...new Set(blocks)];
    }

    return [];
  },
  chatgpt: () => {
    const conversation: ParentNode =
      document.querySelector('[data-thread-find-target="conversation"]') || document;
    const unique = (nodes: Array<HTMLElement | null | undefined>) =>
      [...new Set(nodes)].filter((n): n is HTMLElement => Boolean(n));

    const legacy = [...conversation.querySelectorAll<HTMLElement>('[data-message-author-role="assistant"]')];
    if (legacy.length) return legacy;

    const searchUnits = [
      ...conversation.querySelectorAll<HTMLElement>('[data-chatgpt-search-unit-key$=":assistant"]'),
    ];
    if (searchUnits.length) return searchUnits;

    const markdown = [
      ...conversation.querySelectorAll<HTMLElement>('[data-markdown-text-style="assistant-message"]'),
    ];
    if (markdown.length) {
      return unique(
        markdown.map(
          (node) =>
            node.closest<HTMLElement>('[data-chatgpt-search-unit-key$=":assistant"]') ||
            node.closest<HTMLElement>("[data-turn-key]") ||
            node
        )
      );
    }

    const roles = [...conversation.querySelectorAll<HTMLElement>('[data-conversation-role="assistant"]')];
    if (roles.length) {
      return unique(
        roles.map(
          (node) =>
            node.closest<HTMLElement>('[data-chatgpt-search-unit-key$=":assistant"]') ||
            node.closest<HTMLElement>("[data-turn-key]") ||
            node.parentElement ||
            node
        )
      );
    }

    return [];
  },
};

export function getAssistantMessages(): HTMLElement[] {
  return ASSISTANT_MESSAGE_HANDLERS[detectPlatform()]();
}

export function getPlatformTurnElements(): HTMLElement[] {
  const platform = detectPlatform();
  if (platform === "gemini") {
    const raw = [...document.querySelectorAll<HTMLElement>(".conversation-container")];
    return raw.length ? raw : [...document.querySelectorAll<HTMLElement>("user-query, model-response")];
  }
  if (platform === "zai") {
    const root: ParentNode = document.getElementById("messages-container") || document;
    return [...root.querySelectorAll<HTMLElement>(".user-message, .chat-markdown")].filter(
      (el) => !el.closest(".thinking-chain-container")
    );
  }
  const simpleTurnSelectors: Partial<Record<PlatformId, string>> = {
    deepseek: ".ds-message",
    qwen: '[data-message-author-role], [class*="message-item"], [class*="chat-message"]',
    copilot:
      '[data-testid="user-message"], [data-testid="copilot-message-reply-div"], [data-testid="copilot-message-div"]',
    ptero: ".chat-msg.user:not(.typing), .chat-msg.assistant:not(.typing)",
  };
  const sel = simpleTurnSelectors[platform];
  if (sel) {
    return [...document.querySelectorAll<HTMLElement>(sel)];
  }
  const conversation: ParentNode =
    document.querySelector('[data-thread-find-target="conversation"]') || document;
  const raw = [
    ...conversation.querySelectorAll<HTMLElement>(
      'article[data-testid^="conversation-turn-"], [data-turn-key], [data-message-author-role]'
    ),
  ];
  return raw.length
    ? raw
    : [...conversation.querySelectorAll<HTMLElement>("[data-chatgpt-search-unit-key]")];
}

export function getPlatformConversationCharNodes(): HTMLElement[] {
  const platform = detectPlatform();
  if (platform === "gemini") {
    const raw = [...document.querySelectorAll<HTMLElement>("user-query, model-response")];
    return raw.length
      ? raw
      : [
          ...document.querySelectorAll<HTMLElement>(
            '[data-message-author="user"], [data-message-author="assistant"], message-content'
          ),
        ];
  }
  if (platform === "zai") {
    const root: ParentNode = document.getElementById("messages-container") || document;
    return [...root.querySelectorAll<HTMLElement>(".user-message, .chat-markdown")].filter(
      (el) => !el.closest(".thinking-chain-container")
    );
  }
  const simpleCharSelectors: Partial<Record<PlatformId, string>> = {
    deepseek: ".ds-message",
    qwen: '[class*="user-message"], [class*="UserMessage"], [class*="ai-message"], [class*="aiMessage"], [class*="assistant-message"]',
    copilot:
      '[data-testid="user-message"], [data-content="user-message"], [data-testid="copilot-message-reply-div"], [data-testid="copilot-message-div"]',
    ptero: ".chat-msg.user:not(.typing), .chat-msg.assistant:not(.typing)",
  };
  const sel = simpleCharSelectors[platform];
  if (sel) {
    return [...document.querySelectorAll<HTMLElement>(sel)];
  }
  const conversation: ParentNode =
    document.querySelector('[data-thread-find-target="conversation"]') || document;
  const nodes = [...conversation.querySelectorAll<HTMLElement>("[data-message-author-role]")];
  return nodes.length
    ? nodes
    : [...conversation.querySelectorAll<HTMLElement>("[data-turn-key], [data-chatgpt-search-unit-key]")];
}
