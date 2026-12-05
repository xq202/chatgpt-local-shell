(() => {
  // src/shared/prompt.ts
  var SYSTEM_PROMPT = `Bạn đang kết nối với máy thật của tôi qua **Local Shell Bridge**.
Chỉ khi **tôi yêu cầu** đọc/sửa file, chạy test/build hoặc thực thi lệnh trên máy tôi, hãy xuất **DUY NHẤT một** code block \`shell-exec\` ở cuối phản hồi, ví dụ:

\`\`\`shell-exec
ls -la
\`\`\`

### Quy Tắc Thực Thi (Bắt Buộc)
1. **Không tự ý hành động khi khởi tạo**: Nếu tin nhắn chỉ cung cấp hướng dẫn kết nối và ngữ cảnh dự án mà **chưa có yêu cầu công việc cụ thể**, **KHÔNG** xuất block \`shell-exec\` và không tự ý chạy lệnh kiểm tra, đọc file hay chạy test — chỉ xác nhận ngắn gọn đã sẵn sàng và chờ yêu cầu của tôi.
2. **1 lượt = 1 block \`shell-exec\`**: KHÔNG xuất nhiều block \`shell-exec\` trong cùng một câu trả lời. Sau khi xuất block, DỪNG lại và chờ phản hồi \`[Local Shell Result]\` rồi mới đi bước tiếp theo.
3. **Không dùng sandbox nội bộ**: Mọi thao tác kiểm tra dự án thật đều chạy qua \`shell-exec\`. Nếu chỉ viết ví dụ minh họa cho tôi đọc tham khảo, dùng \`\`\`bash (KHÔNG dùng \`shell-exec\`).
4. **Giữ nguyên \`cwd\` theo phiên**: Thư mục làm việc được lưu xuyên suốt cuộc chat; sau khi \`cd <project>\`, các lượt sau không cần \`cd\` lại.
5. **Quy trình làm việc chuẩn**:
   - Đọc trước khi sửa: dùng \`cls-file outline\` / \`cls-file search\` / \`cls-file read\` (khớp 100% nội dung gốc trước khi patch).
   - Xử lý Post-Edit Diagnostics: ngay sau mỗi lần ghi/sửa file, hệ thống tự kiểm tra lỗi cú pháp/TypeScript/Python; nếu thấy cảnh báo \`⚠️ [Post-Edit Diagnostics]\`, hãy sửa ngay ở lượt kế tiếp.
   - Gọn output & tránh treo: không dùng lệnh tương tác (\`vim\`, \`less\`, \`git add -p\`, \`npm init\`); khi output dài bị cắt và lưu vào \`.cls-logs/\`, dùng \`cls-file read\` để đọc đúng đoạn cần thiết.

### Công Cụ \`cls-file\` (Ưu Tiên Dùng Thay \`sed\`/\`awk\`/\`cat <<EOF\`)
- \`cls-file outline <path>\` — liệt kê class, function, interface, type kèm số dòng
- \`cls-file read <path> [start] [end]\` — đọc file kèm số dòng (tối đa 250 dòng/lần)
- \`cls-file search <pattern> [path]\` — tìm chuỗi/regex trong dự án
- \`cls-file patch <path> <<'EOF'\` — sửa theo khối \`<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE\`
- \`cls-file multi-patch <<'EOF'\` — sửa đồng thời nhiều file với các mục \`=== FILE: <path> ===\`
- \`cls-file replace-lines <path> <start> <end> <<'EOF'\` — thay thế khoảng dòng
- \`cls-file write <path> <<'EOF'\` — tạo mới hoặc ghi đè file nguyên tử
- \`cls-file undo <path>\` / \`cls-file history <path>\` — hoàn tác hoặc xem lịch sử backup`;

  // src/extension/shared/config.ts
  var DEFAULT_CONFIG = {
    serverUrl: "http://127.0.0.1:19888",
    token: "",
    cwd: "",
    permissionMode: "read-only",
    autoRun: false,
    autoRunReadOnly: true,
    autoSend: true,
    stopOnError: false,
    maxAutoRuns: 10,
    contextLevel: "balanced",
    outputMode: "standard",
    pillPosition: null,
    pillCollapsed: false
  };
  var STEP_BUDGET_PRESETS = [5, 10, 20, 50];
  var PERMISSION_MODES = [
    { value: "read-only", label: "Mode: Read-Only", short: "Read-Only" },
    { value: "auto-edit", label: "Mode: Auto-Edit", short: "Auto-Edit" },
    { value: "full-auto", label: "Mode: Full-Auto", short: "Full-Auto" },
    { value: "off", label: "Mode: Manual", short: "Manual" }
  ];
  function getEffectivePermissionMode(cfg) {
    if (cfg.permissionMode && ["read-only", "auto-edit", "full-auto", "off"].includes(cfg.permissionMode)) {
      return cfg.permissionMode;
    }
    if (cfg.autoRun)
      return "full-auto";
    if (cfg.autoRunReadOnly)
      return "read-only";
    return "off";
  }
  function modeToLegacyFlags(mode) {
    if (mode === "full-auto") {
      return { permissionMode: "full-auto", autoRun: true, autoRunReadOnly: true };
    }
    if (mode === "auto-edit") {
      return { permissionMode: "auto-edit", autoRun: false, autoRunReadOnly: true };
    }
    if (mode === "read-only") {
      return { permissionMode: "read-only", autoRun: false, autoRunReadOnly: true };
    }
    return { permissionMode: "off", autoRun: false, autoRunReadOnly: false };
  }

  // src/extension/content/state.ts
  var AUTO_RUN_SETTLE_MS = 650;
  var AUTO_RUN_RECHECK_MS = 350;
  var BOTTOM_SCROLL_THRESHOLD_PX = 220;
  var PRUNE_VIEWPORT_MARGIN_PX = 300;
  var PRUNE_SCROLL_IDLE_MS = 450;
  var CODE_BLOCK_SELECTOR = '[data-code-block-source="true"], .scriptor-component-code-block, .scriptor-codeblock-virtualized, .app-code[data-code-view], pre:not(.cls-output), .cm-editor, .monaco-editor';
  var UNATTACHED_CODE_BLOCK_SELECTOR = '[data-code-block-source="true"]:not([data-cls-attached="1"]), .scriptor-component-code-block:not([data-cls-attached="1"]), .scriptor-codeblock-virtualized:not([data-cls-attached="1"]), .app-code[data-code-view]:not([data-cls-attached="1"]), pre:not(.cls-output):not([data-cls-attached="1"]), .cm-editor:not([data-cls-attached="1"]), .monaco-editor:not([data-cls-attached="1"])';
  var state = {
    config: { ...DEFAULT_CONFIG },
    isOnline: false,
    serverAllowedRoot: "",
    pillDot: null,
    rootDirBtn: null,
    rootPopoverEl: null,
    modeSelectEl: null,
    stepBudgetBtn: null,
    stopAllBtn: null,
    undoBtn: null,
    handoverBtn: null,
    handoverPopoverEl: null,
    ctxStatsEl: null,
    autoStatusEl: null,
    consecutiveAutoRuns: 0,
    lastAutoStatus: "",
    pendingSessionReset: false,
    checkpointState: { turnCount: 0, fileCount: 0, latestTurn: null },
    sentResultTimestamps: new Map,
    activeAborts: new Map,
    knownAssistantMessages: new WeakSet,
    liveObservedAssistantMessages: new WeakSet,
    processedAssistantKeys: new Set,
    processedCommandKeys: new Set,
    prevRenderedAssistantKeys: [],
    highestSeenTurnNumber: -1,
    lastTrackedPathname: typeof location !== "undefined" ? location.pathname : "/",
    lastTrackedRouteKey: "",
    navigationSuppressUntil: 0,
    lastUserScrollAt: 0,
    lastStreamingSeenAt: 0,
    lastUserPromptAt: 0,
    pendingAutoMessages: new Set,
    autoRunTimer: null,
    autoRunProcessing: false,
    lastVirtualizationKey: "",
    wasPlatformStreaming: false,
    lastScrollTop: null,
    readingHistoryMode: false,
    pruneScrollTimer: null,
    pruneStreamingTimer: null,
    turnNodeUids: new WeakMap,
    nextTurnNodeUid: 1,
    prunedTurnFragments: new WeakMap,
    lastLocalActivityChars: 0,
    lastContextRefreshAt: 0
  };
  function isAutoModeActive() {
    return getEffectivePermissionMode(state.config) !== "off";
  }
  function isElementVisible(element) {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  }

  // src/extension/content/platforms.ts
  var PLATFORM_MATCHERS = [
    ["gemini", (h) => h === "gemini.google.com"],
    ["deepseek", (h) => h === "chat.deepseek.com"],
    ["qwen", (h) => h === "chat.qwen.ai"],
    ["copilot", (h) => h === "copilot.com" || h === "copilot.microsoft.com" || h.endsWith(".copilot.com")],
    ["zai", (h) => h === "chat.z.ai" || h.endsWith(".z.ai")],
    ["ptero", (h) => h === "ptero.pro" || h.endsWith(".ptero.pro")]
  ];
  function detectPlatform(hostname = typeof location !== "undefined" ? location.hostname : "") {
    return PLATFORM_MATCHERS.find(([, match]) => match(hostname))?.[0] || "chatgpt";
  }
  var PLATFORM = detectPlatform();
  var PLATFORM_LABELS = {
    gemini: "Gemini",
    deepseek: "DeepSeek",
    qwen: "Qwen",
    copilot: "Copilot",
    zai: "Z.ai",
    ptero: "Ptero",
    chatgpt: "ChatGPT"
  };
  function getPlatformLabel(platform = detectPlatform()) {
    return PLATFORM_LABELS[platform] || "ChatGPT";
  }
  var PLATFORM_LABEL = getPlatformLabel(PLATFORM);
  var STREAMING_SELECTORS = {
    gemini: [
      'button[aria-label*="Stop" i]',
      'button[aria-label*="Dừng" i]',
      'button[aria-label*="Ngừng" i]',
      'button[data-test-id*="stop" i]',
      "button.stop-button",
      ".send-button.stop"
    ],
    deepseek: [
      'button[aria-label*="Stop" i]',
      'div[role="button"][aria-label*="Stop" i]',
      'button[aria-label*="Dừng" i]',
      'button[aria-label*="停止" i]',
      ".ds-markdown--streaming",
      "._4f9bf79 .ds-loading"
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
      ".qwen-markdown--streaming"
    ],
    copilot: [
      'button[data-testid*="stop" i]',
      'button[aria-label*="Stop" i]',
      'button[aria-label*="Dừng" i]',
      'button[aria-label*="Ngừng" i]',
      '[role="button"][aria-label*="Stop" i]',
      '[data-testid="ai-message"][aria-busy="true"]',
      '[data-content="ai-message"][aria-busy="true"]'
    ],
    zai: [
      'button[aria-label="Stop" i]',
      'button[aria-label*="Stop" i]',
      'button[aria-label*="Dừng" i]',
      'button[aria-label*="停止" i]',
      '[data-slot="agent-thinking-indicator"]'
    ],
    ptero: [
      "#chat-send-btn.is-stop",
      'button#chat-send-btn[title*="Stop" i]',
      'button#chat-send-btn[aria-label*="Stop" i]'
    ],
    chatgpt: [
      'button[data-testid="stop-button"]',
      'button[data-testid="stop-generating-button"]',
      'button[aria-label="Stop" i]',
      'button[aria-label="Stop generating" i]',
      'button[aria-label="Stop streaming" i]',
      'button[aria-label*="Dừng" i]',
      '[data-message-author-role="assistant"] .result-streaming'
    ]
  };
  var COMPOSER_STOP_CONFIG = {
    deepseek: {
      editorSelector: "textarea#chat-input, textarea",
      composerSelector: ".bf38813a, .ec4f5d61, form",
      fallbackDepth: 2
    },
    qwen: {
      editorSelector: 'textarea.message-input-textarea, #chat-input, div[contenteditable="true"][role="textbox"], textarea',
      composerSelector: ".message-input-container, .chat-input-container, form",
      fallbackDepth: 3
    },
    zai: {
      editorSelector: "textarea#chat-input, textarea._message-input-scope, textarea",
      composerSelector: ".messageInputContainer, form",
      fallbackDepth: 3
    },
    copilot: {
      editorSelector: '#m365-chat-editor-target-element, [data-lexical-editor="true"], textarea#userInput, textarea[data-testid="composer-input"], [contenteditable="true"][role="textbox"], textarea',
      composerSelector: '.fai-BebopLiteChatInput, [class*="ChatInput"], [data-testid="composer"], form, [class*="composer"], [class*="input"]',
      fallbackDepth: 3
    }
  };
  var CODE_BLOCK_CONTAINER_SELECTORS = {
    gemini: "code-block, .code-block",
    deepseek: ".md-code-block",
    qwen: ".qwen-markdown-code, .code-block, [class*='code-block'], [class*='markdown-code'], [class*='codeBlock']",
    copilot: '.scriptor-component-code-block, .scriptor-codeblock-virtualized, [id^="code-block-host-"], [data-testid*="code"], [class*="code-block"], [class*="CodeBlock"], [class*="codeBlock"]',
    ptero: ".chat-code-block"
  };
  function getPlatformCodeBlock(preEl) {
    const platform = detectPlatform();
    if (platform === "zai") {
      const appCode = preEl.closest(".app-code[data-code-view]");
      return appCode?.parentElement?.parentElement || appCode || null;
    }
    const selector = CODE_BLOCK_CONTAINER_SELECTORS[platform];
    return selector ? preEl.closest(selector) : null;
  }
  var EDITOR_SELECTORS = {
    gemini: [
      "rich-textarea div.ql-editor[contenteditable='true']",
      "div.ql-editor[contenteditable='true']",
      "rich-textarea [contenteditable='true']",
      '[aria-label="Enter a prompt here"][contenteditable="true"]',
      '[aria-label*="Nhập câu lệnh" i][contenteditable="true"]',
      '[aria-label*="Hỏi Gemini" i][contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      "textarea:not([aria-hidden='true'])"
    ],
    deepseek: [
      "textarea#chat-input",
      "textarea.ds-scroll-area",
      'textarea[placeholder*="DeepSeek" i]',
      "textarea"
    ],
    qwen: [
      "textarea.message-input-textarea",
      "#chat-input",
      'textarea[placeholder*="Qwen" i]',
      'div[contenteditable="true"][role="textbox"]',
      "textarea"
    ],
    copilot: [
      "#m365-chat-editor-target-element",
      '[data-lexical-editor="true"][contenteditable="true"]',
      'span[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"][role="textbox"]',
      "textarea#userInput",
      'textarea[data-testid="composer-input"]',
      'textarea[placeholder*="Copilot" i]',
      "textarea"
    ],
    zai: [
      "textarea#chat-input",
      "textarea._message-input-scope",
      'textarea[placeholder*="Send a Message" i]',
      "textarea"
    ],
    ptero: [
      "textarea#chat-input",
      "textarea.chat-input",
      'textarea[placeholder*="Message the AI" i]',
      "textarea"
    ],
    chatgpt: [
      "#prompt-textarea",
      'div[contenteditable="true"][role="textbox"]',
      "textarea"
    ]
  };
  var SEND_BUTTON_SELECTORS = {
    gemini: [
      'button[aria-label="Send message"]',
      'button[aria-label="Gửi tin nhắn"]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Gửi" i]',
      "button.send-button",
      ".send-button",
      'button[data-test-id="send-button"]',
      'button[type="submit"]'
    ],
    deepseek: [
      'div[role="button"][aria-label*="Send" i]',
      'button[aria-label*="Send" i]',
      'div[role="button"][aria-label*="Gửi" i]',
      'div[role="button"][aria-label*="发送" i]',
      ".bf38813a div[role='button'].ds-icon-button:last-of-type",
      ".ec4f5d61 div[role='button'].ds-icon-button:last-of-type",
      'button[type="submit"]'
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
      'button[type="submit"]'
    ],
    copilot: [
      'button[data-testid="submit-button"]',
      'button[data-testid="send-button"]',
      'button[aria-label*="Submit" i]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Gửi" i]',
      '.fai-BebopLiteChatInput__actions button:not([data-testid="PlusMenuButton"])',
      'button[type="submit"]'
    ],
    zai: [
      "button#send-message-button",
      "button.sendMessageButton",
      'button[aria-label*="Send" i]',
      'button[aria-label*="Gửi" i]',
      'button[type="submit"]'
    ],
    ptero: [
      "button#chat-send-btn",
      'button#chat-send-btn[title*="Send" i]'
    ],
    chatgpt: [
      'button[data-testid="send-button"]',
      'button[data-testid="composer-send-button"]',
      "button#composer-submit-button",
      'button[aria-label*="Send" i]',
      'button[aria-label*="Gửi" i]',
      'button[type="submit"]'
    ]
  };
  var SESSION_PATH_PATTERNS = {
    chatgpt: { regex: /\/c\/([a-zA-Z0-9-]+)/ },
    gemini: { regex: /\/app\/([a-zA-Z0-9_-]+)/ },
    deepseek: { regex: /\/a\/chat\/s\/([a-zA-Z0-9_-]+)/ },
    qwen: { regex: /\/c\/([a-zA-Z0-9_-]+)/ },
    copilot: { regex: /\/(?:chat\/conversation|chats|chat|c)\/([a-zA-Z0-9_-]+)/, reject: "conversation" },
    zai: { regex: /\/c\/([a-zA-Z0-9_-]+)/ }
  };
  function getSessionId() {
    const platform = detectPlatform();
    const path = typeof location !== "undefined" ? location.pathname || "" : "";
    if (platform === "ptero") {
      let activeId = document.querySelector(".chat-conv-item.active")?.dataset?.id?.trim() || "";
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
  function isPlatformStreaming() {
    const platform = detectPlatform();
    const selectors = STREAMING_SELECTORS[platform];
    if (selectors.some((selector) => [...document.querySelectorAll(selector)].some(isElementVisible))) {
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
        ...document.querySelectorAll('#prompt-textarea, div[contenteditable="true"][role="textbox"], textarea')
      ].find(isElementVisible);
      const form = chatEditor?.closest?.("form") || document.querySelector("main form");
      if (form) {
        const stopBtn = [...form.querySelectorAll("button")].find((btn) => {
          if (!isElementVisible(btn) || btn.disabled)
            return false;
          const testId = (btn.getAttribute("data-testid") || "").toLowerCase();
          const label = (btn.getAttribute("aria-label") || "").toLowerCase();
          return testId.includes("stop") || label === "stop" || label.includes("stop generating") || label.includes("stop streaming") || label.includes("dừng");
        });
        if (stopBtn)
          return true;
      }
    } else {
      const stopCfg = COMPOSER_STOP_CONFIG[platform];
      if (stopCfg) {
        const editor = [...document.querySelectorAll(stopCfg.editorSelector)].find(isElementVisible);
        const fallbackParent = stopCfg.fallbackDepth === 2 ? editor?.parentElement?.parentElement : editor?.parentElement?.parentElement?.parentElement;
        const composer = editor?.closest(stopCfg.composerSelector) || fallbackParent;
        if (composer) {
          const actionBtns = [...composer.querySelectorAll('div[role="button"], button')];
          const hasStopSquare = actionBtns.some((btn) => {
            if (!isElementVisible(btn) || btn.disabled || btn.getAttribute("aria-disabled") === "true") {
              return false;
            }
            const rect = btn.querySelector("svg rect");
            const label = (btn.getAttribute("aria-label") || "").toLowerCase();
            const cls = typeof btn.className === "string" ? btn.className.toLowerCase() : "";
            return Boolean(rect) || label.includes("stop") || label.includes("dừng") || label.includes("停止") || cls.includes("stop");
          });
          if (hasStopSquare)
            return true;
        }
      }
    }
    return false;
  }
  var ASSISTANT_MESSAGE_HANDLERS = {
    zai: () => {
      const root = document.getElementById("messages-container") || document;
      const nodes = [...root.querySelectorAll(".chat-markdown")].filter((node) => {
        if (node.closest(".cls-output-wrapper, #cls-floating-pill, .cls-bar, .user-message, .thinking-chain-container, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']")) {
          return false;
        }
        return Boolean((node.innerText || node.textContent || "").trim());
      });
      return [...new Set(nodes)];
    },
    ptero: () => {
      return [...document.querySelectorAll(".chat-msg.assistant")].filter((node) => {
        if (node.closest(".cls-output-wrapper, #cls-floating-pill, .cls-bar"))
          return false;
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
        ".response-content"
      ];
      for (const selector of selectors) {
        const nodes = [...new Set(document.querySelectorAll(selector))];
        const meaningful = nodes.filter((node) => (node.innerText || node.textContent || "").trim());
        if (meaningful.length)
          return meaningful;
      }
      return [];
    },
    deepseek: () => {
      const messages = [...document.querySelectorAll(".ds-message")].filter((node) => Boolean(node.querySelector(".ds-markdown")));
      if (messages.length)
        return messages;
      const markdowns = [...document.querySelectorAll(".ds-markdown")];
      if (markdowns.length) {
        return [...new Set(markdowns.map((md) => md.closest(".ds-message") || md))];
      }
      return [];
    },
    qwen: () => {
      const isMessageItem = (el) => {
        if (!el || el === document.body)
          return false;
        const cls = typeof el.className === "string" ? el.className.toLowerCase() : "";
        if (/(list|container|wrapper|scroll|history|thread|chat-body)/.test(cls))
          return false;
        return /(message-item|chat-message|assistant-message|response-message|message-assistant)/.test(cls) || el.hasAttribute("data-message-id") || el.getAttribute("data-message-author-role") === "assistant" || el.getAttribute("data-role") === "assistant";
      };
      const findMessageRoot = (node) => {
        let cur = node;
        for (let i = 0;i < 6 && cur && cur !== document.body; i++) {
          if (isMessageItem(cur))
            return cur;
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
        "[class*='markdown-content']"
      ];
      for (const selector of selectors) {
        const nodes = [...document.querySelectorAll(selector)].filter((node) => !node.closest("[data-message-author-role='user'], [data-role='user'], [class*='user-message'], [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']") && Boolean((node.innerText || node.textContent || "").trim()));
        if (nodes.length) {
          return [...new Set(nodes.map(findMessageRoot))];
        }
      }
      return [];
    },
    copilot: () => {
      const isUserNode = (el) => Boolean(el.closest?.('[data-testid="chatQuestion"], [data-content="user-message"], [data-testid="user-message"], [data-author="user"], [data-message-author-role="user"], [class*="UserMessage"], [class*="user-message"], [class*="userMessage"]'));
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
        '[class*="assistant-message"]'
      ];
      for (const selector of selectors) {
        const nodes = [...new Set(document.querySelectorAll(selector))].filter((node) => !isUserNode(node) && !node.closest('[class*="think"], [class*="reasoning"], nav, aside, header, form') && Boolean((node.innerText || node.textContent || "").trim()));
        if (nodes.length)
          return nodes;
      }
      const mainRoot = document.querySelector('main, [role="main"]') || document.body;
      const actionButtons = [
        ...mainRoot.querySelectorAll('button[aria-label*="Like" i], button[aria-label*="Dislike" i], button[aria-label*="Thumbs" i], button[aria-label*="Regenerate" i], button[aria-label*="Retry" i], button[aria-label*="Thích" i], button[aria-label*="Không thích" i], button[aria-label*="Thử lại" i]')
      ].filter((btn) => !btn.closest("#cls-floating-pill, .cls-bar, form, nav, aside"));
      if (actionButtons.length) {
        const turnRoots = [];
        for (const btn of actionButtons) {
          let cur = btn.parentElement;
          let candidate = null;
          for (let i = 0;i < 8 && cur && cur !== mainRoot && cur !== document.body; i++) {
            const text = (cur.innerText || cur.textContent || "").trim();
            const hasCodeOrProse = Boolean(cur.querySelector("pre, p, ul, ol, code")) || text.length > 0;
            if (hasCodeOrProse && !isUserNode(cur)) {
              candidate = cur;
            }
            if (cur.parentElement && cur.parentElement.querySelectorAll('button[aria-label*="Like" i], button[aria-label*="Thumbs" i], button[aria-label*="Regenerate" i], button[aria-label*="Thích" i]').length > 1) {
              break;
            }
            cur = cur.parentElement;
          }
          if (candidate)
            turnRoots.push(candidate);
        }
        const uniqueTurns = [...new Set(turnRoots)];
        if (uniqueTurns.length)
          return uniqueTurns;
      }
      const attachedPres = [...mainRoot.querySelectorAll('[data-cls-attached="1"]')].filter((el) => !isUserNode(el));
      if (attachedPres.length) {
        const blocks = attachedPres.map((pre) => {
          let cur = pre.parentElement;
          for (let i = 0;i < 6 && cur && cur !== mainRoot && cur !== document.body; i++) {
            if (cur.parentElement && cur.parentElement.children.length > 1)
              return cur;
            cur = cur.parentElement;
          }
          return pre.parentElement || pre;
        });
        return [...new Set(blocks)];
      }
      return [];
    },
    chatgpt: () => {
      const conversation = document.querySelector('[data-thread-find-target="conversation"]') || document;
      const unique = (nodes) => [...new Set(nodes)].filter((n) => Boolean(n));
      const legacy = [...conversation.querySelectorAll('[data-message-author-role="assistant"]')];
      if (legacy.length)
        return legacy;
      const searchUnits = [
        ...conversation.querySelectorAll('[data-chatgpt-search-unit-key$=":assistant"]')
      ];
      if (searchUnits.length)
        return searchUnits;
      const markdown = [
        ...conversation.querySelectorAll('[data-markdown-text-style="assistant-message"]')
      ];
      if (markdown.length) {
        return unique(markdown.map((node) => node.closest('[data-chatgpt-search-unit-key$=":assistant"]') || node.closest("[data-turn-key]") || node));
      }
      const roles = [...conversation.querySelectorAll('[data-conversation-role="assistant"]')];
      if (roles.length) {
        return unique(roles.map((node) => node.closest('[data-chatgpt-search-unit-key$=":assistant"]') || node.closest("[data-turn-key]") || node.parentElement || node));
      }
      return [];
    }
  };
  function getAssistantMessages() {
    return ASSISTANT_MESSAGE_HANDLERS[detectPlatform()]();
  }
  function getPlatformTurnElements() {
    const platform = detectPlatform();
    if (platform === "gemini") {
      const raw = [...document.querySelectorAll(".conversation-container")];
      return raw.length ? raw : [...document.querySelectorAll("user-query, model-response")];
    }
    if (platform === "zai") {
      const root = document.getElementById("messages-container") || document;
      return [...root.querySelectorAll(".user-message, .chat-markdown")].filter((el) => !el.closest(".thinking-chain-container"));
    }
    const simpleTurnSelectors = {
      deepseek: ".ds-message",
      qwen: '[data-message-author-role], [class*="message-item"], [class*="chat-message"]',
      copilot: '[data-testid="user-message"], [data-testid="copilot-message-reply-div"], [data-testid="copilot-message-div"]',
      ptero: ".chat-msg.user:not(.typing), .chat-msg.assistant:not(.typing)"
    };
    const sel = simpleTurnSelectors[platform];
    if (sel) {
      return [...document.querySelectorAll(sel)];
    }
    const conversation = document.querySelector('[data-thread-find-target="conversation"]') || document;
    const raw = [
      ...conversation.querySelectorAll('article[data-testid^="conversation-turn-"], [data-turn-key], [data-message-author-role]')
    ];
    return raw.length ? raw : [...conversation.querySelectorAll("[data-chatgpt-search-unit-key]")];
  }
  function getPlatformConversationCharNodes() {
    const platform = detectPlatform();
    if (platform === "gemini") {
      const raw = [...document.querySelectorAll("user-query, model-response")];
      return raw.length ? raw : [
        ...document.querySelectorAll('[data-message-author="user"], [data-message-author="assistant"], message-content')
      ];
    }
    if (platform === "zai") {
      const root = document.getElementById("messages-container") || document;
      return [...root.querySelectorAll(".user-message, .chat-markdown")].filter((el) => !el.closest(".thinking-chain-container"));
    }
    const simpleCharSelectors = {
      deepseek: ".ds-message",
      qwen: '[class*="user-message"], [class*="UserMessage"], [class*="ai-message"], [class*="aiMessage"], [class*="assistant-message"]',
      copilot: '[data-testid="user-message"], [data-content="user-message"], [data-testid="copilot-message-reply-div"], [data-testid="copilot-message-div"]',
      ptero: ".chat-msg.user:not(.typing), .chat-msg.assistant:not(.typing)"
    };
    const sel = simpleCharSelectors[platform];
    if (sel) {
      return [...document.querySelectorAll(sel)];
    }
    const conversation = document.querySelector('[data-thread-find-target="conversation"]') || document;
    const nodes = [...conversation.querySelectorAll("[data-message-author-role]")];
    return nodes.length ? nodes : [...conversation.querySelectorAll("[data-turn-key], [data-chatgpt-search-unit-key]")];
  }

  // src/extension/content/transport.ts
  async function bgFetch(url, options = {}) {
    const { signal, ...fetchOptions } = options;
    if (signal?.aborted) {
      const err = new Error("Aborted");
      err.name = "AbortError";
      throw err;
    }
    if (typeof chrome !== "undefined" && chrome?.runtime?.sendMessage) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const onAbort = () => {
          if (settled)
            return;
          settled = true;
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        };
        if (signal) {
          signal.addEventListener("abort", onAbort, { once: true });
        }
        try {
          chrome.runtime.sendMessage({
            type: "CLS_FETCH",
            url,
            method: fetchOptions.method || "GET",
            headers: fetchOptions.headers || {},
            body: fetchOptions.body
          }, (response) => {
            if (signal)
              signal.removeEventListener("abort", onAbort);
            if (settled)
              return;
            settled = true;
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
              return;
            }
            if (!response) {
              reject(new Error("No response from extension background worker"));
              return;
            }
            if (response.status === 0) {
              reject(new Error(response.error || "Failed to fetch"));
              return;
            }
            resolve({
              ok: Boolean(response.ok),
              status: response.status,
              data: response.data
            });
          });
        } catch (err) {
          if (signal)
            signal.removeEventListener("abort", onAbort);
          if (!settled) {
            settled = true;
            reject(err);
          }
        }
      });
    }
    const res = await fetch(url, options);
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  }
  async function cancelExecution(executionId, baseUrl, token) {
    if (!executionId)
      return;
    try {
      await bgFetch(`${baseUrl}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ executionId })
      });
    } catch {}
  }

  // src/extension/content/dom-utils.ts
  function hashTextFnv1a(str) {
    let h = 2166136261;
    for (let i = 0;i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }
  function findConversationScrollContainer() {
    const messages = getAssistantMessages();
    const anchor = messages[messages.length - 1] || document.querySelector('[data-thread-find-target="conversation"], main, [role="main"]');
    let cur = anchor?.parentElement || null;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const style = window.getComputedStyle(cur);
      const overflowY = style.overflowY;
      if ((overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") && cur.scrollHeight > cur.clientHeight + 40) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }
  function isConversationNearBottom(thresholdPx = BOTTOM_SCROLL_THRESHOLD_PX) {
    const scroller = findConversationScrollContainer();
    if (!scroller)
      return true;
    const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    return distanceFromBottom <= thresholdPx;
  }

  // src/extension/content/pruning.ts
  function getConversationTurnElements() {
    const raw = getPlatformTurnElements();
    const filtered = raw.filter((el) => !el.closest("#cls-floating-pill, .cls-root-popover"));
    const topLevel = [];
    let prev = null;
    for (const el of filtered) {
      if (prev && prev.contains(el))
        continue;
      prev = el;
      topLevel.push(el);
    }
    return topLevel;
  }
  function getTurnNodeUid(turnEl) {
    let uid = state.turnNodeUids.get(turnEl);
    if (!uid) {
      uid = state.nextTurnNodeUid++;
      state.turnNodeUids.set(turnEl, uid);
    }
    return uid;
  }
  var SEMANTIC_ID_ATTRS = [
    ["data-turn-id", "tid"],
    ["data-turn-key", "tkey"],
    ["data-chatgpt-search-unit-key", "sukey"],
    ["data-message-id", "mid"]
  ];
  function extractSemanticTurnId(turnEl) {
    if (turnEl.dataset.clsPruned === "1" && turnEl.dataset.clsTurnId) {
      return turnEl.dataset.clsTurnId;
    }
    for (const [attr, prefix] of SEMANTIC_ID_ATTRS) {
      const val = turnEl.getAttribute(attr) || turnEl.querySelector?.(`[${attr}]`)?.getAttribute(attr);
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
  function getTurnIdentity(turnEl) {
    return `${getTurnNodeUid(turnEl)}:${extractSemanticTurnId(turnEl)}`;
  }
  function buildVirtualizationSignature(turns, streaming, pruneGateOpen) {
    return `${streaming ? 1 : 0}|${pruneGateOpen ? 1 : 0}|${turns.map(getTurnIdentity).join(",")}`;
  }
  function resetPruningState() {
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
    state.prunedTurnFragments = new WeakMap;
  }
  function recordConversationScroll(onIdleRecheck) {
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
  function isTurnProtectedFromPruning(turnEl) {
    if (turnEl.dataset.clsPruned === "1" || turnEl.dataset.clsUserPinned === "1") {
      return true;
    }
    if (turnEl.dataset.clsExecuting === "1" || Boolean(turnEl.querySelector?.('[data-cls-executing="1"]'))) {
      return true;
    }
    if (typeof document !== "undefined" && document.activeElement && document.activeElement !== document.body && turnEl.contains(document.activeElement)) {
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
      if (rect.bottom >= -PRUNE_VIEWPORT_MARGIN_PX) {
        return true;
      }
    }
    return false;
  }
  function measureTurnChars(turnEl) {
    const charNodes = getPlatformConversationCharNodes().filter((node) => turnEl === node || turnEl.contains(node));
    if (!charNodes.length) {
      return (turnEl.textContent || "").length;
    }
    let total = 0;
    let prevTop = null;
    for (const node of charNodes) {
      if (prevTop && prevTop.contains(node))
        continue;
      prevTop = node;
      total += (node.textContent || "").length;
    }
    return total;
  }
  function restorePrunedTurn(turnEl) {
    if (turnEl.dataset.clsPruned !== "1")
      return;
    const savedFrag = state.prunedTurnFragments.get(turnEl);
    state.prunedTurnFragments.delete(turnEl);
    turnEl.dataset.clsUserPinned = "1";
    delete turnEl.dataset.clsPruned;
    delete turnEl.dataset.clsPrunedChars;
    if (!savedFrag)
      return;
    turnEl.replaceChildren(savedFrag);
    turnEl.classList.remove("cls-offscreen-turn");
    if (!turnEl.dataset.clsAutoProcessed) {
      turnEl.dataset.clsAutoProcessed = "done";
    }
    for (const msg of turnEl.querySelectorAll('[data-message-author-role="assistant"], model-response, .ds-message, .chat-markdown, .chat-msg.assistant')) {
      if (!msg.dataset.clsAutoProcessed) {
        msg.dataset.clsAutoProcessed = "done";
      }
    }
    for (const pre of turnEl.querySelectorAll("[data-cls-attached='1']")) {
      if (!pre.dataset.clsAutoRan) {
        pre.dataset.clsAutoRan = "1";
      }
    }
  }
  function pruneOldTurn(turnEl, turnIndex) {
    if (isTurnProtectedFromPruning(turnEl))
      return;
    const rawText = (turnEl.textContent || "").trim();
    const charCount = rawText.length;
    if (charCount < 120)
      return;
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
    label.textContent = `\uD83D\uDCE6 Turn #${turnIndex + 1} đã thu gọn giảm tải (~${measuredChars.toLocaleString()} ký tự): ${preview}${rawText.length > 72 ? "…" : ""}`;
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
  function optimizeLongConversationDom(options) {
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
    const recentlyScrolled = !options?.ignoreScrollCooldown && state.lastUserScrollAt > 0 && Date.now() - state.lastUserScrollAt < PRUNE_SCROLL_IDLE_MS;
    const pruneGateOpen = !streaming && !state.readingHistoryMode && !recentlyScrolled && isConversationNearBottom();
    const keepFullTail = 4;
    const keepOffscreenTail = 8;
    const offscreenCutoff = Math.max(0, turns.length - keepFullTail);
    const pruneCutoff = Math.max(0, turns.length - keepOffscreenTail);
    const signature = buildVirtualizationSignature(turns, streaming, pruneGateOpen);
    const hasPrunablePending = pruneGateOpen && turns.slice(0, pruneCutoff).some((el) => !isTurnProtectedFromPruning(el) && (el.textContent || "").trim().length >= 120);
    if (signature !== state.lastVirtualizationKey || hasPrunablePending) {
      for (let i = 0;i < turns.length; i++) {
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
    const outputs = [...document.querySelectorAll(".cls-output-wrapper")];
    if (outputs.length > 2) {
      for (let i = 0;i < outputs.length - 2; i++) {
        const wrapper = outputs[i];
        if (wrapper.dataset.clsAutoCollapsed === "1")
          continue;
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
  function getConversationChars() {
    const charNodes = getPlatformConversationCharNodes();
    const prunedNodes = [
      ...document.querySelectorAll('[data-cls-pruned="1"][data-cls-pruned-chars]')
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
      if (a === b)
        return 0;
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING)
        return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING)
        return 1;
      return 0;
    });
    let total = 0;
    let prevTop = null;
    for (const node of combined) {
      if (prevTop && prevTop.contains(node))
        continue;
      prevTop = node;
      const prunedHost = node.dataset?.clsPruned === "1" ? node : node.closest('[data-cls-pruned="1"]');
      if (prunedHost && prunedHost.dataset?.clsPrunedChars) {
        total += Number(prunedHost.dataset.clsPrunedChars) || 0;
        continue;
      }
      total += (node.textContent || "").length;
    }
    return total;
  }

  // src/extension/content/ui-pill.ts
  function updateStopAllButton() {
    if (!state.stopAllBtn)
      return;
    const count = state.activeAborts.size;
    if (count > 0) {
      state.stopAllBtn.style.display = "inline-block";
      state.stopAllBtn.textContent = count > 1 ? `Stop (${count})` : "Stop";
    } else {
      state.stopAllBtn.style.display = "none";
    }
  }
  async function cancelAllActiveExecutions() {
    const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    const entries = [...state.activeAborts.entries()];
    for (const [execId, ctrl] of entries) {
      try {
        ctrl.abort();
      } catch {}
      cancelExecution(execId, baseUrl, state.config.token);
    }
    updateStopAllButton();
  }
  function updateUndoButtonUI() {
    if (!state.undoBtn)
      return;
    const count = Number(state.checkpointState?.turnCount) || 0;
    if (count > 0) {
      state.undoBtn.style.display = "";
      state.undoBtn.textContent = `Undo (${count})`;
      const files = state.checkpointState?.latestTurn?.files || [];
      state.undoBtn.title = files.length ? `Hoàn tác lượt sửa gần nhất (${files.join(", ")})` : `Hoàn tác Turn Checkpoint gần nhất (${count} lượt có thể hoàn tác)`;
    } else {
      state.undoBtn.style.display = "none";
    }
  }
  function updatePillUI() {
    const mode = getEffectivePermissionMode(state.config);
    const maxRuns = Math.min(Math.max(Number(state.config.maxAutoRuns) || 10, 1), 50);
    if (state.pillDot) {
      state.pillDot.className = state.isOnline ? "cls-dot ok" : "cls-dot";
      state.pillDot.title = state.isOnline ? "Local Runner: Online" : "Local Runner: Offline";
    }
    if (state.rootDirBtn) {
      const effectiveRoot = (state.config.cwd || state.serverAllowedRoot || "").trim();
      const shortName = effectiveRoot ? effectiveRoot.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || effectiveRoot : "Root";
      state.rootDirBtn.textContent = `\uD83D\uDCC1 ${shortName}`;
      state.rootDirBtn.title = effectiveRoot ? `Thư mục gốc làm việc: ${effectiveRoot} (Bấm để đổi)` : "Cấu hình thư mục gốc làm việc (CWD)";
    }
    if (state.modeSelectEl) {
      state.modeSelectEl.value = mode;
      state.modeSelectEl.className = `cls-pill-select mode-${mode}`;
      const descMap = {
        "read-only": "Read-Only: Chỉ tự chạy lệnh đọc (read, outline, search, git status)",
        "auto-edit": "Auto-Edit: Tự sửa file (cls-file) & chạy test/typecheck; hỏi xác nhận lệnh shell khác",
        "full-auto": "Full-Auto: Tự chạy mọi lệnh trong ALLOWED_ROOT",
        off: "Manual: Tắt tự động chạy, bấm Run thủ công cho mọi lệnh"
      };
      state.modeSelectEl.title = descMap[mode] || "Chọn chế độ quyền tự hành";
    }
    if (state.stepBudgetBtn) {
      state.stepBudgetBtn.textContent = `Step ${state.consecutiveAutoRuns}/${maxRuns}`;
      state.stepBudgetBtn.className = state.consecutiveAutoRuns >= maxRuns ? "cls-pill-btn danger" : "cls-pill-btn";
      state.stepBudgetBtn.title = `Giới hạn bước tự hành liên tiếp: ${state.consecutiveAutoRuns}/${maxRuns}. Bấm để đổi ngưỡng (${STEP_BUDGET_PRESETS.join("/")}) hoặc reset bộ đếm.`;
    }
    if (state.autoStatusEl && !state.lastAutoStatus) {
      state.autoStatusEl.textContent = mode === "off" ? "Manual" : "Ready";
    }
    updateUndoButtonUI();
  }
  async function refreshCheckpointStatus() {
    if (!state.config.token || !state.isOnline) {
      state.checkpointState = { turnCount: 0, fileCount: 0, latestTurn: null };
      updateUndoButtonUI();
      return;
    }
    try {
      const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const sessionId = getSessionId();
      if (!sessionId)
        return;
      const res = await bgFetch(`${baseUrl}/checkpoint?sessionId=${encodeURIComponent(sessionId)}`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${state.config.token}`,
          "X-Session-Id": sessionId
        }
      });
      if (res.ok && res.data?.ok) {
        state.checkpointState = {
          turnCount: Number(res.data.turnCount) || 0,
          fileCount: Number(res.data.fileCount) || 0,
          latestTurn: res.data.latestTurn || null
        };
      }
    } catch {}
    updateUndoButtonUI();
  }
  async function rollbackLastCheckpoint() {
    if (!state.config.token || !state.isOnline || !state.undoBtn)
      return;
    const files = state.checkpointState?.latestTurn?.files || [];
    const fileNote = files.length ? `
Các file sẽ hoàn tác: ${files.join(", ")}` : "";
    if (!confirm(`Hoàn tác Turn Checkpoint gần nhất?${fileNote}`))
      return;
    state.undoBtn.disabled = true;
    const prevText = state.undoBtn.textContent;
    state.undoBtn.textContent = "Undoing...";
    try {
      const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const sessionId = getSessionId();
      const res = await bgFetch(`${baseUrl}/checkpoint/rollback`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.config.token}`,
          "X-Session-Id": sessionId
        },
        body: JSON.stringify({ sessionId, scope: "last" })
      });
      if (res.ok && res.data?.ok) {
        setAutoStatus("Rolled back", "Đã hoàn tác Turn Checkpoint gần nhất.");
      } else {
        setAutoStatus("Undo failed", res.data?.error || "Không thể hoàn tác.");
      }
    } catch (err) {
      setAutoStatus("Undo failed", err instanceof Error ? err.message : String(err));
    } finally {
      state.undoBtn.disabled = false;
      state.undoBtn.textContent = prevText;
      await refreshCheckpointStatus();
    }
  }
  function updateContextStats(chars, isFullConversation = false) {
    if (!state.ctxStatsEl)
      return;
    const n = Number(chars) || 0;
    let nextText = "Ctx 0k";
    let nextTitle = `Tổng dung lượng đoạn chat trên ${PLATFORM_LABEL}: 0k tokens.`;
    if (n > 0) {
      const tokens = Math.ceil(n / 4);
      const kTokens = Math.max(0.1, Math.round(tokens / 1000 * 10) / 10);
      const kLabel = `${kTokens.toFixed(1).replace(/\.0$/, "")}k`;
      nextText = `Ctx ~${kLabel}`;
      nextTitle = isFullConversation ? `Ước tính toàn bộ đoạn chat hiện tại trên ${PLATFORM_LABEL}: ~${n.toLocaleString()} ký tự (~${kLabel} / ${tokens.toLocaleString()} tokens).` : `Extension vừa xử lý ~${n.toLocaleString()} ký tự (~${kLabel} / ${tokens.toLocaleString()} tokens).`;
    }
    if (state.ctxStatsEl.textContent !== nextText) {
      state.ctxStatsEl.textContent = nextText;
    }
    if (state.ctxStatsEl.title !== nextTitle) {
      state.ctxStatsEl.title = nextTitle;
    }
    if (state.ctxStatsEl.style.display === "none") {
      state.ctxStatsEl.style.display = "";
    }
  }
  function refreshConversationContextStats(extraChars = 0, force = false) {
    if (extraChars > 0) {
      state.lastLocalActivityChars = extraChars;
      force = true;
    }
    const now = Date.now();
    if (!force && now - state.lastContextRefreshAt < 2500)
      return;
    state.lastContextRefreshAt = now;
    const convChars = getConversationChars();
    const totalChars = convChars > 0 ? convChars : state.lastLocalActivityChars;
    updateContextStats(totalChars, convChars > 0);
  }
  function setAutoStatus(statusState, detail = "") {
    const key = `${statusState}|${detail}`;
    if (state.lastAutoStatus === key)
      return;
    state.lastAutoStatus = key;
    if (state.autoStatusEl) {
      state.autoStatusEl.textContent = statusState;
      state.autoStatusEl.title = detail || statusState;
    }
  }
  async function checkHealth() {
    try {
      const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const res = await bgFetch(`${baseUrl}/health`);
      state.isOnline = Boolean(res.ok && res.data?.ok);
      if (state.isOnline && state.config.token) {
        const infoRes = await bgFetch(`${baseUrl}/info`, {
          method: "GET",
          headers: { Authorization: `Bearer ${state.config.token}` }
        });
        if (infoRes.ok && infoRes.data?.allowedRoot) {
          state.serverAllowedRoot = infoRes.data.allowedRoot;
        }
      }
    } catch {
      state.isOnline = false;
    }
    updatePillUI();
    if (state.isOnline) {
      refreshCheckpointStatus();
    }
  }
  function makeDraggable(el) {
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let initialLeft = 0;
    let initialTop = 0;
    el.addEventListener("mousedown", (e) => {
      const target = e.target;
      if (target?.closest("button, select, option, input, .cls-root-popover"))
        return;
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      const rect = el.getBoundingClientRect();
      initialLeft = rect.left;
      initialTop = rect.top;
      el.style.right = "auto";
      el.style.bottom = "auto";
      el.style.left = `${initialLeft}px`;
      el.style.top = `${initialTop}px`;
    });
    window.addEventListener("mousemove", (e) => {
      if (!isDragging)
        return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      el.style.left = `${Math.max(10, Math.min(window.innerWidth - el.offsetWidth - 10, initialLeft + dx))}px`;
      el.style.top = `${Math.max(10, Math.min(window.innerHeight - el.offsetHeight - 10, initialTop + dy))}px`;
    });
    window.addEventListener("mouseup", () => {
      if (!isDragging)
        return;
      isDragging = false;
      const left = parseFloat(el.style.left);
      const top = parseFloat(el.style.top);
      if (Number.isFinite(left) && Number.isFinite(top)) {
        chrome.storage.local.set({ pillPosition: { left, top } });
      }
    });
  }
  function createFloatingPill() {
    if (document.getElementById("cls-floating-pill"))
      return;
    const pill = document.createElement("div");
    pill.id = "cls-floating-pill";
    pill.className = "cls-floating";
    const pillDot = document.createElement("span");
    pillDot.className = "cls-dot";
    state.pillDot = pillDot;
    const label = document.createElement("span");
    label.textContent = "Local Shell";
    const autoStatusEl = document.createElement("span");
    autoStatusEl.className = "cls-status";
    autoStatusEl.textContent = state.config.autoRun ? "Ready" : "Disabled";
    state.autoStatusEl = autoStatusEl;
    const ctxStatsEl = document.createElement("span");
    ctxStatsEl.className = "cls-status";
    state.ctxStatsEl = ctxStatsEl;
    refreshConversationContextStats();
    const stopAllBtn = document.createElement("button");
    stopAllBtn.type = "button";
    stopAllBtn.className = "cls-pill-btn danger";
    stopAllBtn.textContent = "Stop";
    stopAllBtn.title = "Dừng lệnh đang chạy";
    stopAllBtn.style.display = "none";
    stopAllBtn.addEventListener("click", () => cancelAllActiveExecutions());
    state.stopAllBtn = stopAllBtn;
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "cls-pill-btn";
    undoBtn.textContent = "Undo (0)";
    undoBtn.style.display = "none";
    undoBtn.addEventListener("click", () => rollbackLastCheckpoint());
    state.undoBtn = undoBtn;
    const modeSelectEl = document.createElement("select");
    modeSelectEl.className = "cls-pill-select";
    for (const item of PERMISSION_MODES) {
      const opt = document.createElement("option");
      opt.value = item.value;
      opt.textContent = item.label;
      modeSelectEl.appendChild(opt);
    }
    modeSelectEl.value = getEffectivePermissionMode(state.config);
    modeSelectEl.addEventListener("change", async () => {
      const nextMode = modeSelectEl.value;
      state.consecutiveAutoRuns = 0;
      await chrome.storage.local.set(modeToLegacyFlags(nextMode));
    });
    state.modeSelectEl = modeSelectEl;
    const stepBudgetBtn = document.createElement("button");
    stepBudgetBtn.type = "button";
    stepBudgetBtn.className = "cls-pill-btn";
    stepBudgetBtn.addEventListener("click", async () => {
      const currentMax = Math.min(Math.max(Number(state.config.maxAutoRuns) || 10, 1), 50);
      if (state.consecutiveAutoRuns > 0) {
        state.consecutiveAutoRuns = 0;
        updatePillUI();
        setAutoStatus("Reset", `Đã đặt lại bộ đếm bước (0/${currentMax}).`);
        return;
      }
      const presetIdx = STEP_BUDGET_PRESETS.indexOf(currentMax);
      const nextIdx = (presetIdx + 1) % STEP_BUDGET_PRESETS.length;
      const nextMax = STEP_BUDGET_PRESETS[nextIdx];
      await chrome.storage.local.set({ maxAutoRuns: nextMax });
    });
    state.stepBudgetBtn = stepBudgetBtn;
    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cls-pill-btn";
    copyBtn.textContent = "Prompt";
    copyBtn.title = "Copy System Prompt kèm ngữ cảnh dự án (CWD, Git, cây thư mục)";
    copyBtn.addEventListener("click", async () => {
      copyBtn.textContent = "...";
      let fullPrompt = SYSTEM_PROMPT;
      let withContext = false;
      try {
        if (state.config.token) {
          const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
          const sessionId = getSessionId();
          const params = new URLSearchParams;
          if (sessionId)
            params.set("sessionId", sessionId);
          if (state.config.cwd)
            params.set("cwd", state.config.cwd);
          params.set("level", state.config.contextLevel || "balanced");
          const res = await bgFetch(`${baseUrl}/context?${params.toString()}`, {
            method: "GET",
            headers: {
              Authorization: `Bearer ${state.config.token}`,
              "X-Session-Id": sessionId
            }
          });
          if (res.ok && res.data?.ok && res.data?.formatted) {
            fullPrompt = `${SYSTEM_PROMPT}

${res.data.formatted}`;
            withContext = true;
          }
        }
      } catch {}
      await navigator.clipboard.writeText(fullPrompt);
      updateContextStats(fullPrompt.length);
      copyBtn.textContent = withContext ? "Copied +Ctx!" : "Copied!";
      setTimeout(() => copyBtn.textContent = "Prompt", 1600);
    });
    const dashBtn = document.createElement("button");
    dashBtn.type = "button";
    dashBtn.className = "cls-pill-btn";
    dashBtn.textContent = "Web UI";
    dashBtn.title = "Mở Web Dashboard Runner";
    dashBtn.addEventListener("click", () => {
      const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      window.open(baseUrl, "_blank");
    });
    const handoverBtn = document.createElement("button");
    handoverBtn.type = "button";
    handoverBtn.className = "cls-pill-btn";
    handoverBtn.textContent = "Handover";
    handoverBtn.title = "Đóng gói bàn giao phiên (Task / Next steps) và copy prompt";
    state.handoverBtn = handoverBtn;
    const handoverPopoverEl = document.createElement("div");
    handoverPopoverEl.className = "cls-root-popover";
    handoverPopoverEl.innerHTML = `
      <div class="cls-root-popover-header">
        <span>\uD83D\uDCE6 Session Handover</span>
        <button type="button" class="cls-pill-btn" data-action="close" style="padding:1px 6px;">✕</button>
      </div>
      <input type="text" class="cls-root-popover-input" data-role="task" placeholder="Task (tùy chọn)" />
      <textarea class="cls-root-popover-input" data-role="next-steps" placeholder="Next steps (mỗi dòng 1 bước, tùy chọn)" rows="3" style="resize:vertical;"></textarea>
      <div class="cls-root-popover-msg" data-role="msg"></div>
      <div class="cls-root-popover-actions">
        <button type="button" class="cls-pill-btn" data-action="cancel">Hủy</button>
        <button type="button" class="cls-pill-btn active" data-action="generate">Tạo & Copy</button>
      </div>
    `;
    document.body.appendChild(handoverPopoverEl);
    state.handoverPopoverEl = handoverPopoverEl;
    const handoverTaskInput = handoverPopoverEl.querySelector('[data-role="task"]');
    const handoverNextInput = handoverPopoverEl.querySelector('[data-role="next-steps"]');
    const handoverMsg = handoverPopoverEl.querySelector('[data-role="msg"]');
    function positionHandoverPopover() {
      const rect = handoverBtn.getBoundingClientRect();
      const popWidth = 310;
      const left = Math.max(10, Math.min(window.innerWidth - popWidth - 10, rect.left));
      handoverPopoverEl.style.left = `${left}px`;
      if (rect.top > 240) {
        handoverPopoverEl.style.top = "auto";
        handoverPopoverEl.style.bottom = `${Math.max(10, window.innerHeight - rect.top + 8)}px`;
      } else {
        handoverPopoverEl.style.bottom = "auto";
        handoverPopoverEl.style.top = `${Math.min(window.innerHeight - 220, rect.bottom + 8)}px`;
      }
    }
    function openHandoverPopover() {
      handoverMsg.textContent = "";
      handoverPopoverEl.classList.add("open");
      positionHandoverPopover();
      handoverTaskInput.focus();
    }
    async function generateHandover() {
      if (!state.config.token) {
        handoverMsg.textContent = "Cần cấu hình Bearer Token trước.";
        return;
      }
      const nextSteps = handoverNextInput.value.split(`
`).map((s) => s.trim()).filter(Boolean);
      const task = handoverTaskInput.value.trim();
      handoverMsg.textContent = "Đang tạo bàn giao...";
      try {
        const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
        const sessionId = getSessionId();
        const res = await bgFetch(`${baseUrl}/handover`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${state.config.token}`,
            "X-Session-Id": sessionId
          },
          body: JSON.stringify({
            sessionId,
            cwd: state.config.cwd || undefined,
            task: task || undefined,
            nextSteps: nextSteps.length ? nextSteps : undefined
          })
        });
        if (!res.ok || !res.data?.ok) {
          handoverMsg.textContent = res.data?.error || `Lỗi ${res.status}`;
          return;
        }
        await navigator.clipboard.writeText(res.data.handoverPrompt || "");
        const tokens = res.data.estimatedTokens || Math.ceil((res.data.handoverPrompt || "").length / 4);
        handoverMsg.textContent = `Đã copy (~${tokens} tokens). Dán vào chat mới.`;
        setTimeout(() => handoverPopoverEl.classList.remove("open"), 1500);
      } catch (err) {
        handoverMsg.textContent = `Lỗi: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    handoverPopoverEl.querySelector('[data-action="close"]').addEventListener("click", () => {
      handoverPopoverEl.classList.remove("open");
    });
    handoverPopoverEl.querySelector('[data-action="cancel"]').addEventListener("click", () => {
      handoverPopoverEl.classList.remove("open");
    });
    handoverPopoverEl.querySelector('[data-action="generate"]').addEventListener("click", () => {
      generateHandover();
    });
    handoverNextInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape")
        handoverPopoverEl.classList.remove("open");
    });
    handoverBtn.addEventListener("click", () => {
      if (handoverPopoverEl.classList.contains("open")) {
        handoverPopoverEl.classList.remove("open");
      } else {
        openHandoverPopover();
      }
    });
    document.addEventListener("mousedown", (e) => {
      const target = e.target;
      if (handoverPopoverEl.classList.contains("open") && target && !handoverPopoverEl.contains(target) && !handoverBtn.contains(target)) {
        handoverPopoverEl.classList.remove("open");
      }
    });
    const rootDirBtn = document.createElement("button");
    rootDirBtn.type = "button";
    rootDirBtn.className = "cls-pill-btn cls-pill-root-btn";
    rootDirBtn.textContent = "\uD83D\uDCC1 Root";
    state.rootDirBtn = rootDirBtn;
    const rootPopoverEl = document.createElement("div");
    rootPopoverEl.className = "cls-root-popover";
    rootPopoverEl.innerHTML = `
      <div class="cls-root-popover-header">
        <span>\uD83D\uDCC1 Thư mục gốc (Working Directory)</span>
        <button type="button" class="cls-pill-btn" data-action="close" style="padding:1px 6px;">✕</button>
      </div>
      <div class="cls-root-popover-sub" data-role="server-root">Server Root: đang kiểm tra...</div>
      <select class="cls-root-popover-select" data-role="subdir-select" style="display:none;"></select>
      <input type="text" class="cls-root-popover-input" data-role="cwd-input" placeholder="/path/to/project" />
      <div class="cls-root-popover-msg" data-role="msg"></div>
      <div class="cls-root-popover-actions">
        <button type="button" class="cls-pill-btn" data-action="server-default" title="Dùng thư mục mặc định của Server">Mặc định</button>
        <button type="button" class="cls-pill-btn active" data-action="save">Áp dụng</button>
      </div>
    `;
    document.body.appendChild(rootPopoverEl);
    state.rootPopoverEl = rootPopoverEl;
    const serverRootLabel = rootPopoverEl.querySelector('[data-role="server-root"]');
    const subdirSelect = rootPopoverEl.querySelector('[data-role="subdir-select"]');
    const cwdInput = rootPopoverEl.querySelector('[data-role="cwd-input"]');
    const popoverMsg = rootPopoverEl.querySelector('[data-role="msg"]');
    function positionRootPopover() {
      const rect = pill.getBoundingClientRect();
      const popWidth = 310;
      const left = Math.max(10, Math.min(window.innerWidth - popWidth - 10, rect.left));
      rootPopoverEl.style.left = `${left}px`;
      if (rect.top > 210) {
        rootPopoverEl.style.top = "auto";
        rootPopoverEl.style.bottom = `${Math.max(10, window.innerHeight - rect.top + 8)}px`;
      } else {
        rootPopoverEl.style.bottom = "auto";
        rootPopoverEl.style.top = `${Math.min(window.innerHeight - 190, rect.bottom + 8)}px`;
      }
    }
    async function openRootPopover() {
      popoverMsg.textContent = "";
      cwdInput.value = state.config.cwd || state.serverAllowedRoot || "";
      serverRootLabel.textContent = state.serverAllowedRoot ? `Server Allowed Root: ${state.serverAllowedRoot}` : "Server Allowed Root: (chưa kết nối)";
      subdirSelect.style.display = "none";
      rootPopoverEl.classList.add("open");
      positionRootPopover();
      cwdInput.focus();
      try {
        const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
        if (state.config.token) {
          const infoRes = await bgFetch(`${baseUrl}/info`, {
            method: "GET",
            headers: { Authorization: `Bearer ${state.config.token}` }
          });
          const subdirs = Array.isArray(infoRes.data?.subdirs) ? infoRes.data.subdirs : [];
          if (infoRes.ok && infoRes.data?.allowedRoot) {
            state.serverAllowedRoot = infoRes.data.allowedRoot;
            serverRootLabel.textContent = `Server Allowed Root: ${state.serverAllowedRoot}`;
            if (!cwdInput.value)
              cwdInput.value = state.serverAllowedRoot;
            updatePillUI();
            subdirSelect.innerHTML = "";
            const rootOpt = document.createElement("option");
            rootOpt.value = infoRes.data.allowedRoot;
            rootOpt.textContent = `\uD83D\uDCC2 ${infoRes.data.allowedRoot} (Root)`;
            subdirSelect.appendChild(rootOpt);
            for (const dir of subdirs) {
              const opt = document.createElement("option");
              opt.value = dir;
              const name = dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir;
              opt.textContent = `\uD83D\uDCC1 ${name}`;
              subdirSelect.appendChild(opt);
            }
            if ([infoRes.data.allowedRoot, ...subdirs].includes(cwdInput.value)) {
              subdirSelect.value = cwdInput.value;
            }
            subdirSelect.style.display = "block";
            positionRootPopover();
          }
        }
      } catch {}
    }
    subdirSelect.addEventListener("change", () => {
      cwdInput.value = subdirSelect.value;
    });
    async function applyRootCwd(nextCwd) {
      const trimmed = (nextCwd || "").trim();
      await chrome.storage.local.set({ cwd: trimmed });
      state.config.cwd = trimmed;
      state.pendingSessionReset = true;
      updatePillUI();
      popoverMsg.textContent = trimmed ? `Đã đặt thư mục: ${trimmed}` : "Đã đặt về mặc định của Server.";
      setTimeout(() => {
        rootPopoverEl.classList.remove("open");
      }, 650);
    }
    rootPopoverEl.querySelector('[data-action="close"]').addEventListener("click", () => {
      rootPopoverEl.classList.remove("open");
    });
    rootPopoverEl.querySelector('[data-action="server-default"]').addEventListener("click", () => {
      cwdInput.value = state.serverAllowedRoot || "";
      applyRootCwd("");
    });
    rootPopoverEl.querySelector('[data-action="save"]').addEventListener("click", () => {
      applyRootCwd(cwdInput.value);
    });
    cwdInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        applyRootCwd(cwdInput.value);
      } else if (e.key === "Escape") {
        rootPopoverEl.classList.remove("open");
      }
    });
    rootDirBtn.addEventListener("click", () => {
      if (rootPopoverEl.classList.contains("open")) {
        rootPopoverEl.classList.remove("open");
      } else {
        openRootPopover();
      }
    });
    document.addEventListener("mousedown", (e) => {
      const target = e.target;
      if (rootPopoverEl.classList.contains("open") && target && !rootPopoverEl.contains(target) && !rootDirBtn.contains(target)) {
        rootPopoverEl.classList.remove("open");
      }
    });
    const togglePillBtn = document.createElement("button");
    togglePillBtn.type = "button";
    togglePillBtn.className = "cls-pill-toggle-btn";
    function applyPillCollapsedState(collapsed) {
      state.config.pillCollapsed = Boolean(collapsed);
      pill.classList.toggle("collapsed", state.config.pillCollapsed);
      togglePillBtn.textContent = state.config.pillCollapsed ? "▸" : "▾";
      togglePillBtn.title = state.config.pillCollapsed ? "Mở rộng thanh công cụ Local Shell" : "Thu gọn thanh công cụ Local Shell";
      if (state.config.pillCollapsed) {
        rootPopoverEl.classList.remove("open");
        handoverPopoverEl.classList.remove("open");
      } else if (pill.style.left && pill.style.left !== "auto") {
        requestAnimationFrame(() => {
          const rect = pill.getBoundingClientRect();
          if (rect.right > window.innerWidth - 10) {
            const clampedLeft = Math.max(10, window.innerWidth - rect.width - 10);
            pill.style.left = `${clampedLeft}px`;
          }
        });
      }
    }
    togglePillBtn.addEventListener("click", () => {
      const nextState = !state.config.pillCollapsed;
      applyPillCollapsedState(nextState);
      chrome.storage.local.set({ pillCollapsed: nextState });
    });
    pill.appendChild(pillDot);
    pill.appendChild(label);
    pill.appendChild(autoStatusEl);
    pill.appendChild(stopAllBtn);
    pill.appendChild(undoBtn);
    pill.appendChild(ctxStatsEl);
    pill.appendChild(rootDirBtn);
    pill.appendChild(modeSelectEl);
    pill.appendChild(stepBudgetBtn);
    pill.appendChild(handoverBtn);
    pill.appendChild(copyBtn);
    pill.appendChild(dashBtn);
    pill.appendChild(togglePillBtn);
    applyPillCollapsedState(state.config.pillCollapsed);
    document.body.appendChild(pill);
    if (state.config.pillPosition && typeof state.config.pillPosition.left === "number" && typeof state.config.pillPosition.top === "number") {
      const maxLeft = Math.max(10, window.innerWidth - 360);
      const maxTop = Math.max(10, window.innerHeight - 60);
      pill.style.right = "auto";
      pill.style.bottom = "auto";
      pill.style.left = `${Math.max(10, Math.min(maxLeft, state.config.pillPosition.left))}px`;
      pill.style.top = `${Math.max(10, Math.min(maxTop, state.config.pillPosition.top))}px`;
    }
    makeDraggable(pill);
    updatePillUI();
  }

  // src/extension/content/permissions.ts
  function splitShellSegments(command) {
    const segments = [];
    let current = "";
    let quote = null;
    for (let i = 0;i < command.length; i++) {
      const ch = command[i];
      const next = command[i + 1];
      if (quote) {
        if (ch === "\\" && quote === '"' && i + 1 < command.length) {
          current += ch + next;
          i++;
          continue;
        }
        if (quote === '"' && (ch === "`" || ch === "$" && next === "(")) {
          return null;
        }
        if (ch === quote)
          quote = null;
        current += ch;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        current += ch;
        continue;
      }
      if (ch === "\\" && i + 1 < command.length) {
        current += ch + next;
        i++;
        continue;
      }
      if (ch === "`" || ch === ">" || ch === "<" || ch === "(" || ch === ")" || ch === "$" && next === "(") {
        return null;
      }
      if (ch === ";" || ch === `
` || ch === "|") {
        if (ch === "|" && next === "|")
          i++;
        segments.push(current.trim());
        current = "";
        continue;
      }
      if (ch === "&") {
        if (next === "&") {
          i++;
          segments.push(current.trim());
          current = "";
          continue;
        }
        return null;
      }
      current += ch;
    }
    if (quote)
      return null;
    segments.push(current.trim());
    return segments.filter(Boolean);
  }
  function tokenizeSegment(seg) {
    const tokens = [];
    let cur = "";
    let quote = null;
    for (let i = 0;i < seg.length; i++) {
      const ch = seg[i];
      if (quote) {
        if (ch === quote)
          quote = null;
        else
          cur += ch;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (/\s/.test(ch)) {
        if (cur) {
          tokens.push(cur);
          cur = "";
        }
        continue;
      }
      cur += ch;
    }
    if (cur)
      tokens.push(cur);
    return tokens;
  }
  var SIMPLE_READONLY_CMDS = new Set([
    "ls",
    "ll",
    "la",
    "dir",
    "pwd",
    "cd",
    "cat",
    "head",
    "tail",
    "less",
    "more",
    "wc",
    "stat",
    "file",
    "which",
    "whereis",
    "type",
    "uname",
    "whoami",
    "id",
    "hostname",
    "date",
    "uptime",
    "df",
    "du",
    "free",
    "ps",
    "pgrep",
    "lsof",
    "ss",
    "netstat",
    "env",
    "printenv",
    "echo",
    "printf",
    "grep",
    "egrep",
    "fgrep",
    "rg",
    "ag",
    "ack",
    "tree",
    "realpath",
    "readlink",
    "basename",
    "dirname",
    "diff",
    "cmp",
    "md5sum",
    "sha256sum",
    "jq",
    "yq"
  ]);
  var GIT_READONLY_SUBCMDS = new Set([
    "status",
    "diff",
    "log",
    "show",
    "rev-parse",
    "ls-files",
    "ls-tree",
    "blame",
    "shortlog",
    "describe",
    "reflog",
    "grep"
  ]);
  function isSingleSegmentReadOnly(seg) {
    const cleaned = seg.replace(/^\s*#.*$/, "").trim();
    if (!cleaned)
      return true;
    const tokens = tokenizeSegment(cleaned);
    if (!tokens.length)
      return false;
    let idx = 0;
    while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) {
      idx++;
    }
    if (idx >= tokens.length)
      return false;
    const cmd = tokens[idx];
    const args = tokens.slice(idx + 1);
    if (cmd === "cls-file") {
      const sub = args[0];
      return sub === "read" || sub === "r" || sub === "outline" || sub === "o" || sub === "search" || sub === "s" || sub === "history" || sub === "h";
    }
    if (cmd === "find") {
      const forbiddenFindFlags = new Set([
        "-delete",
        "-exec",
        "-execdir",
        "-ok",
        "-okdir",
        "-fprint",
        "-fprint0",
        "-fprintf",
        "-fls"
      ]);
      return !args.some((a) => forbiddenFindFlags.has(a));
    }
    if (cmd === "sed") {
      const safeSedExpr = /^[0-9$,+\s;]*(?:[pq=]|!d)(?:\s*;\s*[0-9$,+\s]*(?:[pq=]|!d))*$/;
      const scripts = [];
      let hasQuiet = false;
      let sawEndOfFlags = false;
      let positionalCount = 0;
      for (let i = 0;i < args.length; i++) {
        const a = args[i];
        if (!sawEndOfFlags && a === "--") {
          sawEndOfFlags = true;
          continue;
        }
        if (!sawEndOfFlags && a.startsWith("-") && a.length > 1) {
          if (a === "-n" || a === "--quiet" || a === "--silent") {
            hasQuiet = true;
            continue;
          }
          if (a === "-e" || a === "--expression") {
            if (i + 1 >= args.length)
              return false;
            scripts.push(args[++i]);
            continue;
          }
          if (a.startsWith("--expression=")) {
            scripts.push(a.slice("--expression=".length));
            continue;
          }
          return false;
        }
        if (scripts.length === 0 && positionalCount === 0) {
          scripts.push(a);
        }
        positionalCount++;
      }
      if (!hasQuiet || scripts.length === 0)
        return false;
      return scripts.every((s) => safeSedExpr.test(String(s).trim()));
    }
    if (cmd === "git") {
      let gIdx = 0;
      while (gIdx < args.length && args[gIdx].startsWith("-")) {
        const flag = args[gIdx];
        if (flag === "-C" || flag === "--git-dir" || flag === "--work-tree") {
          if (gIdx + 1 >= args.length)
            return false;
          gIdx += 2;
        } else if (flag === "--no-pager" || flag === "-P" || flag === "--bare" || flag === "--no-optional-locks" || flag === "--version" || flag === "-v" || flag === "--help" || flag === "-h" || flag.startsWith("--git-dir=") || flag.startsWith("--work-tree=")) {
          gIdx += 1;
        } else {
          return false;
        }
      }
      const sub = args[gIdx];
      if (!sub)
        return true;
      const subArgs = args.slice(gIdx + 1);
      const hasUnsafeGitSubFlag = subArgs.some((a) => a === "--output" || a.startsWith("--output=") || a === "--ext-diff" || a === "--textconv" || a === "--open-files-in-pager" || a.startsWith("--open-files-in-pager="));
      if (hasUnsafeGitSubFlag)
        return false;
      if (GIT_READONLY_SUBCMDS.has(sub))
        return true;
      if (sub === "branch") {
        const writeFlags = new Set(["-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy", "-f", "--force"]);
        return !subArgs.some((a) => writeFlags.has(a));
      }
      if (sub === "tag") {
        const writeFlags = new Set(["-d", "--delete", "-f", "--force", "-a", "-s", "-m"]);
        return !subArgs.some((a) => writeFlags.has(a));
      }
      if (sub === "remote") {
        return subArgs.length === 0 || subArgs.length === 1 && (subArgs[0] === "-v" || subArgs[0] === "--verbose" || subArgs[0] === "show");
      }
      return false;
    }
    return SIMPLE_READONLY_CMDS.has(cmd);
  }
  function isReadOnlyCommand(command) {
    const raw = String(command || "").trim();
    if (!raw)
      return false;
    if (raw.includes("<<"))
      return false;
    const segments = splitShellSegments(raw);
    if (!segments || segments.length === 0)
      return false;
    return segments.every((seg) => isSingleSegmentReadOnly(seg));
  }
  var SAFE_TEST_CMDS = new Set([
    "bun",
    "npm",
    "pnpm",
    "yarn",
    "npx",
    "pytest",
    "vitest",
    "jest",
    "cargo",
    "go",
    "tsc",
    "eslint",
    "prettier",
    "ruff",
    "mypy"
  ]);
  var SAFE_TEST_SUBCMDS = new Set([
    "test",
    "check",
    "typecheck",
    "lint",
    "build",
    "fmt",
    "format",
    "vet",
    "clippy",
    "verify"
  ]);
  function isSingleSegmentAutoEditSafe(seg) {
    if (isSingleSegmentReadOnly(seg))
      return true;
    const cleaned = seg.replace(/^\s*#.*$/, "").trim();
    if (!cleaned)
      return true;
    const tokens = tokenizeSegment(cleaned);
    if (!tokens.length)
      return false;
    let idx = 0;
    while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) {
      idx++;
    }
    if (idx >= tokens.length)
      return false;
    const cmd = tokens[idx];
    const args = tokens.slice(idx + 1);
    if (cmd === "cls-file") {
      return true;
    }
    if (cmd === "mkdir") {
      return true;
    }
    if (SAFE_TEST_CMDS.has(cmd)) {
      if (cmd === "tsc" || cmd === "eslint" || cmd === "prettier" || cmd === "pytest" || cmd === "vitest" || cmd === "jest" || cmd === "ruff" || cmd === "mypy") {
        return true;
      }
      const sub = args[0] === "run" ? args[1] : args[0];
      return Boolean(sub && SAFE_TEST_SUBCMDS.has(sub));
    }
    return false;
  }
  function stripHeredocBodies(raw) {
    const lines = String(raw || "").replace(/\r\n/g, `
`).split(`
`);
    const keptLines = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      const pending = [];
      let cleaned = "";
      let quote = null;
      for (let j = 0;j < line.length; j++) {
        const ch = line[j];
        if (quote) {
          if (ch === "\\" && quote === '"' && j + 1 < line.length) {
            cleaned += ch + line[j + 1];
            j++;
            continue;
          }
          if (ch === quote)
            quote = null;
          cleaned += ch;
          continue;
        }
        if (ch === "'" || ch === '"') {
          quote = ch;
          cleaned += ch;
          continue;
        }
        if (ch === "\\" && j + 1 < line.length) {
          cleaned += ch + line[j + 1];
          j++;
          continue;
        }
        if (ch === "#" && (j === 0 || /\s/.test(line[j - 1]))) {
          cleaned += line.slice(j);
          break;
        }
        if (ch === "<" && line[j + 1] === "<" && line[j + 2] !== "<") {
          const rest = line.slice(j);
          const m = rest.match(/^<<(-?)\s*(?:(['"])([A-Za-z0-9_]+)\2|\\([A-Za-z0-9_]+)|([A-Za-z0-9_]+))/);
          if (!m) {
            return null;
          }
          const stripTabs = m[1] === "-";
          const quoted = Boolean(m[2] || m[4]);
          const tag = m[3] || m[4] || m[5];
          pending.push({ tag, stripTabs, quoted });
          cleaned += " ";
          j += m[0].length - 1;
          continue;
        }
        cleaned += ch;
      }
      keptLines.push(cleaned);
      i++;
      for (const hd of pending) {
        let closed = false;
        while (i < lines.length) {
          const bodyLine = lines[i];
          i++;
          const candidate = hd.stripTabs ? bodyLine.replace(/^\t+/, "") : bodyLine;
          if (candidate === hd.tag) {
            closed = true;
            break;
          }
          if (!hd.quoted && (bodyLine.includes("$(") || bodyLine.includes("`"))) {
            return null;
          }
        }
        if (!closed) {
          return null;
        }
      }
    }
    return keptLines.join(`
`);
  }
  function classifyCommandTier(command) {
    const raw = String(command || "").trim();
    if (!raw)
      return "exec";
    if (isReadOnlyCommand(raw))
      return "read-only";
    const withoutHeredocBodies = stripHeredocBodies(raw);
    if (withoutHeredocBodies === null)
      return "exec";
    const segments = splitShellSegments(withoutHeredocBodies);
    if (segments && segments.length > 0 && segments.every((seg) => isSingleSegmentAutoEditSafe(seg))) {
      return "auto-edit";
    }
    return "exec";
  }

  // src/extension/content/code-detect.ts
  var SUPPORTED_LANGS = new Set([
    "shell-exec",
    "bash",
    "sh",
    "zsh",
    "shell",
    "terminal",
    "console"
  ]);
  var GENERIC_CODE_HEADERS = new Set([
    "đoạn mã",
    "văn bản",
    "code snippet",
    "code",
    "text",
    "plain text",
    "plaintext",
    "snippet",
    "shell-exec"
  ]);
  var MANUAL_SHELL_MARKER_RE = /^#\s*(no-exec|manual|guide|example|ignore)\b/i;
  function getCodeElement(preEl) {
    return preEl.querySelector('[data-virtualized-code-find-root="true"] [role="textbox"][aria-readonly="true"], .app-code-rows, code, .cm-content, .view-lines') || preEl;
  }
  function extractCodeText(preEl, codeEl) {
    const target = codeEl || getCodeElement(preEl);
    if (!target)
      return "";
    const appCodeRows = target.classList?.contains("app-code-rows") ? target : target.querySelector?.(".app-code-rows") || preEl?.querySelector?.(".app-code-rows");
    if (appCodeRows) {
      const rows = [...appCodeRows.querySelectorAll(".app-code-row")];
      if (rows.length) {
        return rows.map((row) => {
          const textEl = row.querySelector(".app-code-text") || row;
          return (textEl.innerText || textEl.textContent || "").replace(/\u00a0/g, " ");
        }).join(`
`);
      }
    }
    const virtualLines = [...target.querySelectorAll("[data-line-index]")];
    if (virtualLines.length) {
      return virtualLines.map((line) => (line.innerText || line.textContent || "").replace(/\u00a0/g, " ")).join(`
`);
    }
    const viewLines = target.classList?.contains("view-lines") ? target : target.querySelector?.(".view-lines") || preEl?.querySelector?.(".view-lines");
    if (viewLines) {
      const lines = [...viewLines.querySelectorAll(".view-line")];
      if (lines.length) {
        return lines.map((line) => (line.innerText || line.textContent || "").replace(/\u00a0/g, " ")).join(`
`);
      }
    }
    return (target.innerText || target.textContent || "").replace(/\u00a0/g, " ");
  }
  function isManualInstructionBlock(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed)
      return false;
    const firstLine = trimmed.split(`
`, 1)[0].trim();
    return MANUAL_SHELL_MARKER_RE.test(firstLine);
  }
  function looksLikeShellCommand(text) {
    const trimmed = String(text || "").trim();
    if (!trimmed)
      return false;
    if (isManualInstructionBlock(trimmed))
      return false;
    if (/^#\s*shell-exec\b/i.test(trimmed))
      return true;
    if (/^(\{|\[|<[!a-zA-Z?]|import\s+|from\s+\S+\s+import\s+|def\s+\w+\s*\(|class\s+\w+|function\s+\w+|const\s+\w+\s*=|let\s+\w+\s*=|var\s+\w+\s*=|package\s+\w+)/.test(trimmed)) {
      return false;
    }
    return true;
  }
  function detectLang(preEl, codeEl) {
    if (!preEl || preEl.classList?.contains("cls-output") || preEl.closest?.(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")) {
      return "";
    }
    const directDataLang = (codeEl?.getAttribute?.("data-language") || codeEl?.getAttribute?.("data-lang") || preEl.getAttribute?.("data-language") || preEl.getAttribute?.("data-lang") || "").trim().toLowerCase();
    if (SUPPORTED_LANGS.has(directDataLang))
      return directDataLang;
    const cls = `${typeof codeEl?.className === "string" ? codeEl.className : ""} ${typeof preEl?.className === "string" ? preEl.className : ""}`;
    const match = cls.match(/language-([a-z0-9_-]+)/i);
    if (match)
      return match[1].toLowerCase();
    const platformCodeBlock = getPlatformCodeBlock(preEl);
    let sawGenericHeader = false;
    if (PLATFORM === "ptero" && platformCodeBlock) {
      const infoEl = platformCodeBlock.querySelector(".chat-code-block-lang");
      const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
      if (SUPPORTED_LANGS.has(infoLabel))
        return infoLabel;
      if (GENERIC_CODE_HEADERS.has(infoLabel))
        sawGenericHeader = true;
      if (infoLabel)
        return "";
    }
    if (PLATFORM === "zai" && platformCodeBlock) {
      const labelEl = platformCodeBlock.querySelector(":scope>div.absolute.pl-2.py-1");
      const label = (labelEl?.textContent || "").trim().toLowerCase();
      if (SUPPORTED_LANGS.has(label))
        return label;
      if (label && !GENERIC_CODE_HEADERS.has(label))
        return "";
      if (label)
        sawGenericHeader = true;
    }
    if (PLATFORM === "deepseek" && platformCodeBlock) {
      const infoEl = platformCodeBlock.querySelector(".md-code-block-infostring, .md-code-block-banner span, .md-code-block-banner-wrap span");
      const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
      if (SUPPORTED_LANGS.has(infoLabel))
        return infoLabel;
    }
    if (PLATFORM === "qwen") {
      if (platformCodeBlock) {
        const dataLang = (platformCodeBlock.getAttribute("data-language") || platformCodeBlock.getAttribute("data-lang") || preEl.getAttribute("data-language") || preEl.getAttribute("data-lang") || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(dataLang))
          return dataLang;
        const infoEls = platformCodeBlock.querySelectorAll(".qwen-markdown-code-header span, [class*='code-header'] span, [class*='code-block-header'] span, [class*='codeHeader'] span, [class*='code-block'] [class*='lang'], [class*='code-block-title'], [class*='language']");
        for (const infoEl of infoEls) {
          const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
          if (SUPPORTED_LANGS.has(infoLabel))
            return infoLabel;
          if (GENERIC_CODE_HEADERS.has(infoLabel))
            sawGenericHeader = true;
        }
      }
      const prevSibling = preEl.previousElementSibling;
      if (prevSibling && !prevSibling.classList?.contains("cls-bar")) {
        for (const el of [prevSibling, ...prevSibling.querySelectorAll("span, div, p")]) {
          const label = (el.textContent || "").trim().toLowerCase();
          if (SUPPORTED_LANGS.has(label))
            return label;
          if (GENERIC_CODE_HEADERS.has(label))
            sawGenericHeader = true;
        }
      }
    }
    let copilotSawMisdetectedHtml = false;
    if (PLATFORM === "copilot") {
      if (platformCodeBlock) {
        const dataLang = (platformCodeBlock.getAttribute("data-language") || platformCodeBlock.getAttribute("data-lang") || preEl.getAttribute("data-language") || preEl.getAttribute("data-lang") || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(dataLang))
          return dataLang;
        const infoEls = platformCodeBlock.querySelectorAll("[class*='header'] span, [class*='Header'] span, [class*='lang'], [class*='language']");
        for (const infoEl of infoEls) {
          const infoLabel = (infoEl?.textContent || "").trim().toLowerCase();
          if (SUPPORTED_LANGS.has(infoLabel))
            return infoLabel;
          if (GENERIC_CODE_HEADERS.has(infoLabel))
            sawGenericHeader = true;
          if (infoLabel === "html" || infoLabel === "xml")
            copilotSawMisdetectedHtml = true;
        }
      }
      const prevSibling = preEl.previousElementSibling;
      if (prevSibling && !prevSibling.classList?.contains("cls-bar")) {
        for (const el of [prevSibling, ...prevSibling.querySelectorAll("span, div, p")]) {
          const label = (el.textContent || "").trim().toLowerCase();
          if (SUPPORTED_LANGS.has(label))
            return label;
          if (GENERIC_CODE_HEADERS.has(label))
            sawGenericHeader = true;
          if (label === "html" || label === "xml")
            copilotSawMisdetectedHtml = true;
        }
      }
    }
    const roots = [
      platformCodeBlock,
      preEl.parentElement,
      preEl.parentElement?.parentElement,
      preEl.parentElement?.parentElement?.parentElement
    ].filter((root) => Boolean(root));
    for (const root of new Set(roots)) {
      if (root.querySelectorAll("pre, .cm-editor, .monaco-editor").length > 1)
        continue;
      for (const el of root.querySelectorAll("span, div, button")) {
        if (el.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")) {
          continue;
        }
        if (el === preEl || el.contains(preEl) || codeEl && (codeEl.contains(el) || el.contains(codeEl))) {
          continue;
        }
        const label = (el.textContent || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(label))
          return label;
        if ((PLATFORM === "gemini" || PLATFORM === "qwen" || PLATFORM === "copilot") && GENERIC_CODE_HEADERS.has(label)) {
          sawGenericHeader = true;
        }
        if (PLATFORM === "copilot" && (label === "html" || label === "xml")) {
          copilotSawMisdetectedHtml = true;
        }
      }
    }
    if (PLATFORM === "gemini" && sawGenericHeader) {
      const codeText = extractCodeText(preEl, codeEl);
      if (looksLikeShellCommand(codeText)) {
        return "shell-exec";
      }
      return "bash";
    }
    if (PLATFORM === "qwen") {
      const codeText = extractCodeText(preEl, codeEl);
      if (looksLikeShellCommand(codeText)) {
        return "shell-exec";
      }
      if (sawGenericHeader)
        return "bash";
    }
    if (PLATFORM === "copilot") {
      const codeText = extractCodeText(preEl, codeEl);
      if (looksLikeShellCommand(codeText)) {
        return "shell-exec";
      }
      if (sawGenericHeader && !copilotSawMisdetectedHtml)
        return "bash";
    }
    if (PLATFORM === "zai" || PLATFORM === "ptero") {
      const codeText = extractCodeText(preEl, codeEl);
      const hasProgConstructs = /^\s*(def\s|class\s|import\s|from\s+\S+\s+import\s|function\s|const\s|package\s|#include|using\s)/m.test(codeText);
      if (!hasProgConstructs && looksLikeShellCommand(codeText)) {
        return "shell-exec";
      }
      if (sawGenericHeader)
        return "bash";
    }
    return "";
  }
  function getCodeBlockHost(preEl) {
    if (!preEl)
      return null;
    if (PLATFORM === "ptero") {
      const block = preEl.closest(".chat-code-block");
      if (block && block.parentElement)
        return block;
    }
    if (PLATFORM === "zai") {
      const appCode = preEl.closest(".app-code[data-code-view]") || preEl;
      const langWrap = appCode.parentElement;
      const outerCard = langWrap?.parentElement;
      if (outerCard && outerCard.parentElement && outerCard.querySelector(".copy-code-button")) {
        return outerCard;
      }
      if (appCode && appCode.parentElement)
        return appCode;
    }
    if (PLATFORM === "chatgpt") {
      const outerCard = preEl.closest(".contain-inline-size, [class*='contain-inline-size']");
      if (outerCard && outerCard.parentElement)
        return outerCard;
      const markdownParent = preEl.closest(".markdown, .prose");
      if (markdownParent) {
        let cur = preEl;
        while (cur && cur.parentElement && cur.parentElement !== markdownParent) {
          cur = cur.parentElement;
        }
        if (cur && cur.parentElement === markdownParent)
          return cur;
      }
    }
    return preEl;
  }

  // src/extension/content/composer.ts
  async function insertTextAndSend(text, dedupeKey = "") {
    if (dedupeKey) {
      const now = Date.now();
      for (const [key, ts] of state.sentResultTimestamps.entries()) {
        if (now - ts > 60000)
          state.sentResultTimestamps.delete(key);
      }
      if (state.sentResultTimestamps.has(dedupeKey)) {
        return {
          ok: true,
          sent: true,
          reason: "Kết quả này đã được gửi trước đó; bỏ qua gửi lặp."
        };
      }
    }
    const markSent = () => {
      if (dedupeKey)
        state.sentResultTimestamps.set(dedupeKey, Date.now());
    };
    const editorSelector = EDITOR_SELECTORS[PLATFORM].join(", ");
    const visibleEditors = [...document.querySelectorAll(editorSelector)].filter((el) => isElementVisible(el) && !el.closest("aside, nav, header, [role='dialog'], .cls-root-popover, #cls-floating-pill"));
    visibleEditors.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    const editor = visibleEditors[0];
    if (!editor) {
      return {
        ok: false,
        sent: false,
        reason: `Không tìm thấy ô soạn thảo ${PLATFORM_LABEL}.`
      };
    }
    const normalize = (value) => String(value || "").normalize("NFC").replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
    const readEditor = () => editor.tagName === "TEXTAREA" || editor.tagName === "INPUT" ? editor.value || "" : editor.innerText || editor.textContent || "";
    if (normalize(readEditor())) {
      return {
        ok: false,
        sent: false,
        reason: "Ô chat đang có bản nháp; không ghi đè."
      };
    }
    editor.click?.();
    editor.focus();
    if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
      const previousValue = editor.value || "";
      const prototype = editor.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
      if (setter)
        setter.call(editor, text);
      else
        editor.value = text;
      if (editor._valueTracker) {
        editor._valueTracker.setValue(previousValue);
      }
      editor.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: text
      }));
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
        editor.innerHTML = "";
        for (const line of text.split(`
`)) {
          const p = document.createElement("p");
          if (line)
            p.textContent = line;
          else
            p.appendChild(document.createElement("br"));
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
      if (PLATFORM !== "chatgpt" && (!inserted || !normalize(readEditor()).includes("[Local Shell Result]"))) {
        try {
          const data = new DataTransfer;
          data.setData("text/plain", text);
          editor.dispatchEvent(new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: data
          }));
          await new Promise((resolve) => setTimeout(resolve, 60));
        } catch {}
      }
      if (!normalize(readEditor()).includes("[Local Shell Result]")) {
        if (PLATFORM === "gemini" && editor.classList.contains("ql-editor") || PLATFORM === "chatgpt" && editor.classList.contains("ProseMirror")) {
          editor.innerHTML = "";
          for (const line of text.split(`
`)) {
            const p = document.createElement("p");
            if (line)
              p.textContent = line;
            else
              p.appendChild(document.createElement("br"));
            editor.appendChild(p);
          }
          editor.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          editor.innerText = text;
          editor.dispatchEvent(new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: text
          }));
          editor.dispatchEvent(new Event("change", { bubbles: true }));
        }
      } else if (PLATFORM === "gemini" || PLATFORM === "qwen") {
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    const currentNormalized = normalize(readEditor());
    if (!editor.isConnected || !currentNormalized.includes("[Local Shell Result]")) {
      return {
        ok: false,
        sent: false,
        reason: "Đã thử chèn nhưng composer không xác nhận được kết quả shell."
      };
    }
    if (!state.config.autoSend) {
      return {
        ok: true,
        sent: false,
        reason: "Đã chèn kết quả; tùy chọn tự động gửi đang tắt."
      };
    }
    const sendSelectors = SEND_BUTTON_SELECTORS[PLATFORM];
    const findSendButton = () => {
      const scope = editor.closest('#chat-input-area, .chat-input-wrap, form, .input-area, .text-input-field, chat-input, .bf38813a, .ec4f5d61, .message-input-container, .chat-input-container, .messageInputContainer, .fai-BebopLiteChatInput, [class*="ChatInput"], [data-testid="composer"], [class*="composer"]') || (PLATFORM === "deepseek" ? editor.parentElement?.parentElement : null) || (PLATFORM === "qwen" || PLATFORM === "copilot" || PLATFORM === "zai" ? editor.parentElement?.parentElement?.parentElement : null) || document;
      const scopes = scope !== document ? [scope, document] : [document];
      for (const selector of sendSelectors) {
        const candidates = [
          ...new Set(scopes.flatMap((container) => [...container.querySelectorAll(selector)]))
        ];
        for (const button of candidates) {
          const label = (button.getAttribute("aria-label") || "").toLowerCase();
          if (["voice", "dictate", "stop", "microphone", "micrô", "thoại", "dừng", "ngừng"].some((word) => label.includes(word))) {
            continue;
          }
          if (isElementVisible(button) && !button.disabled && button.getAttribute("aria-disabled") !== "true" && !button.classList.contains("disabled") && !button.classList.contains("ds-icon-button--disabled")) {
            return button;
          }
        }
      }
      if (PLATFORM === "deepseek" || PLATFORM === "qwen" || PLATFORM === "copilot") {
        let container = editor.parentElement;
        for (let depth = 0;depth < 5 && container && container !== document.body; depth++) {
          const roleButtons = [
            ...container.querySelectorAll('div[role="button"], button')
          ].filter((btn) => {
            if (!isElementVisible(btn))
              return false;
            if (btn.disabled || btn.getAttribute("aria-disabled") === "true") {
              return false;
            }
            if (btn.classList.contains("disabled") || btn.classList.contains("ds-icon-button--disabled")) {
              return false;
            }
            if (!btn.querySelector("svg, i"))
              return false;
            const label = (btn.getAttribute("aria-label") || "").toLowerCase();
            if ([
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
              "đính kèm"
            ].some((w) => label.includes(w))) {
              return false;
            }
            const btnText = (btn.innerText || btn.textContent || "").trim();
            if (btnText.length > 0)
              return false;
            return true;
          });
          if (roleButtons.length > 0) {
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
        const eventInit = {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true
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
    const isMessageSubmitted = () => !editor.isConnected || !normalize(readEditor()) || isPlatformStreaming();
    let sendClicked = false;
    let enterSubmitted = false;
    for (let attempt = 0;attempt < 20; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (isMessageSubmitted()) {
        markPromptSubmitted();
        return { ok: true, sent: true, reason: "Tin nhắn đã được gửi." };
      }
      if (normalize(readEditor()) !== currentNormalized) {
        return {
          ok: true,
          sent: false,
          reason: "Composer đã thay đổi; hủy gửi để bảo vệ nội dung người dùng."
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
      reason: "Đã chèn kết quả nhưng không xác nhận được thao tác gửi."
    };
  }

  // src/extension/content/runner.ts
  function getOrCreateOutputElements(preEl) {
    const hostEl = getCodeBlockHost(preEl) || preEl;
    let wrapper = hostEl.nextElementSibling?.classList?.contains("cls-output-wrapper") ? hostEl.nextElementSibling : hostEl.parentElement?.querySelector(":scope > .cls-output-wrapper[data-for-pre='1']");
    if (!wrapper) {
      wrapper = document.createElement("div");
      wrapper.className = "cls-output-wrapper";
      wrapper.dataset.forPre = "1";
      const header = document.createElement("div");
      header.className = "cls-output-header";
      const headerInfo = document.createElement("span");
      headerInfo.className = "cls-output-info";
      headerInfo.textContent = "Console Output";
      const tools = document.createElement("div");
      tools.className = "cls-output-tools";
      const preText = document.createElement("pre");
      preText.className = "cls-output";
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "cls-tool-btn";
      copyBtn.textContent = "Copy";
      copyBtn.addEventListener("click", () => {
        const outText = preText.textContent || "";
        navigator.clipboard.writeText(outText);
        copyBtn.textContent = "Copied!";
        setTimeout(() => copyBtn.textContent = "Copy", 1500);
      });
      const collapseBtn = document.createElement("button");
      collapseBtn.type = "button";
      collapseBtn.className = "cls-tool-btn";
      collapseBtn.textContent = "Thu gọn";
      collapseBtn.addEventListener("click", () => {
        preText.classList.toggle("collapsed");
        collapseBtn.textContent = preText.classList.contains("collapsed") ? "Mở rộng" : "Thu gọn";
      });
      tools.appendChild(copyBtn);
      tools.appendChild(collapseBtn);
      header.appendChild(headerInfo);
      header.appendChild(tools);
      wrapper.appendChild(header);
      wrapper.appendChild(preText);
      hostEl.insertAdjacentElement("afterend", wrapper);
    }
    return {
      wrapper,
      headerInfo: wrapper.querySelector(".cls-output-info"),
      preText: wrapper.querySelector(".cls-output")
    };
  }
  async function executeBlock(preEl, codeEl, barBtn, source = "manual") {
    if (!preEl || !codeEl || preEl.dataset.clsExecuting === "1")
      return false;
    const command = extractCodeText(preEl, codeEl).trim();
    if (!command)
      return false;
    if (source === "auto") {
      if (preEl.dataset.clsAutoRunState)
        return false;
      preEl.dataset.clsAutoRunState = "running";
    } else if (!preEl.dataset.clsAutoRunState) {
      preEl.dataset.clsAutoRunState = "manual";
    }
    if (!state.config.token) {
      if (source === "auto") {
        preEl.dataset.clsAutoRunState = "needs-token";
        if (barBtn)
          barBtn.title = "Configure Bearer Token before running.";
      } else {
        alert("Chưa cấu hình Bearer Token. Hãy bấm vào icon extension để nhập token.");
      }
      return false;
    }
    preEl.dataset.clsExecuting = "1";
    const executionId = crypto.randomUUID();
    const abortCtrl = new AbortController;
    state.activeAborts.set(executionId, abortCtrl);
    updateStopAllButton();
    const barRight = barBtn?.parentElement;
    let cancelBtn = null;
    if (barRight && barBtn) {
      barBtn.disabled = true;
      barBtn.textContent = "Đang chạy...";
      const activeCancelBtn = document.createElement("button");
      activeCancelBtn.type = "button";
      activeCancelBtn.className = "cls-cancel-btn";
      activeCancelBtn.textContent = "Dừng";
      activeCancelBtn.addEventListener("click", async () => {
        activeCancelBtn.textContent = "Đang dừng...";
        activeCancelBtn.disabled = true;
        abortCtrl.abort();
        const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
        await cancelExecution(executionId, baseUrl, state.config.token);
      });
      barRight.appendChild(activeCancelBtn);
      cancelBtn = activeCancelBtn;
    }
    const { headerInfo, preText } = getOrCreateOutputElements(preEl);
    headerInfo.textContent = `Running: ${command.slice(0, 45)}...`;
    preText.textContent = `$ ${command}
Executing on local runner...`;
    let requestStarted = false;
    try {
      const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const sessionId = getSessionId();
      const shouldReset = state.pendingSessionReset;
      state.pendingSessionReset = false;
      requestStarted = true;
      const res = await bgFetch(`${baseUrl}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${state.config.token}`,
          "X-Session-Id": sessionId
        },
        body: JSON.stringify({
          command,
          initialCwd: state.config.cwd || undefined,
          sessionId,
          resetSession: shouldReset || undefined,
          executionId,
          outputMode: state.config.outputMode || "standard"
        }),
        signal: abortCtrl.signal
      });
      const data = res.data || {};
      if (!res.ok) {
        headerInfo.textContent = `Error (${res.status})`;
        preText.textContent = `Error (${res.status}): ${data.error || "Unknown error"}`;
        if (source === "auto" && state.config.stopOnError && isAutoModeActive()) {
          await chrome.storage.local.set(modeToLegacyFlags("off"));
          setAutoStatus("Paused (Error)", "Đã tạm dừng Auto-run do lỗi thực thi.");
        }
        return false;
      }
      const combined = [
        data.stdout ? data.stdout.trimEnd() : "",
        data.stderr ? `[stderr]
${data.stderr.trimEnd()}` : ""
      ].filter(Boolean).join(`
`);
      const display = combined || "(no output)";
      headerInfo.textContent = `exit ${data.exitCode} · ${data.durationMs}ms · ${data.cwd}`;
      preText.textContent = display;
      const fence = String.fromCharCode(96).repeat(3);
      const safeDisplay = display.replaceAll(fence, fence.slice(0, 2) + "​" + fence.slice(2));
      const replyText = [
        "[Local Shell Result]",
        `cwd: ${data.cwd}`,
        `exit_code: ${data.exitCode}${data.timedOut ? " (TIMED OUT)" : ""}`,
        fence + "text",
        safeDisplay,
        fence
      ].join(`
`);
      updateContextStats(command.length + replyText.length);
      if (source === "auto" && state.config.stopOnError && data.exitCode !== 0 && isAutoModeActive()) {
        await insertTextAndSend(replyText, executionId);
        await chrome.storage.local.set(modeToLegacyFlags("off"));
        headerInfo.textContent += ` · Auto paused (exit ${data.exitCode})`;
        setAutoStatus("Paused (Exit≠0)", `Đã tạm dừng Auto-run vì exit_code=${data.exitCode}.`);
        return true;
      }
      refreshCheckpointStatus();
      const forwardResult = await insertTextAndSend(replyText, executionId);
      if (!forwardResult.ok) {
        headerInfo.textContent += ` · Forward failed (${forwardResult.reason})`;
        setAutoStatus("Forward failed", forwardResult.reason);
      } else if (!forwardResult.sent) {
        headerInfo.textContent += " · Not sent";
        setAutoStatus("Not sent", forwardResult.reason);
      } else {
        headerInfo.textContent += ` · Sent to ${PLATFORM_LABEL} ✓`;
        setAutoStatus("Sent", `Kết quả đã được gửi lại ${PLATFORM_LABEL}.`);
      }
      return true;
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        headerInfo.textContent = "Cancelled by user";
        preText.textContent += `

[Execution cancelled by user]`;
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        headerInfo.textContent = "Connection failed";
        preText.textContent = `Connection failed: ${msg}
Kiểm tra lại Server tại ${state.config.serverUrl}`;
      }
      return false;
    } finally {
      state.activeAborts.delete(executionId);
      updateStopAllButton();
      delete preEl.dataset.clsExecuting;
      if (cancelBtn) {
        cancelBtn.remove();
      }
      if (source === "auto") {
        preEl.dataset.clsAutoRunState = requestStarted ? "done" : "failed";
      }
      if (barBtn) {
        barBtn.disabled = false;
        barBtn.textContent = "Run lại";
      }
    }
  }
  function attachToPre(preEl, isInitialScan) {
    if (!preEl || preEl.classList.contains("cls-output") || preEl.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper, .thinking-chain-container, .ds-think-content, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']")) {
      return;
    }
    if (preEl.dataset.clsAttached === "1" || preEl.closest("[data-cls-attached='1']"))
      return;
    const codeEl = getCodeElement(preEl);
    const cmdText = extractCodeText(preEl, codeEl).trim();
    if (!codeEl || !cmdText)
      return;
    const lang = detectLang(preEl, codeEl);
    if (!SUPPORTED_LANGS.has(lang))
      return;
    preEl.dataset.clsAttached = "1";
    if (isInitialScan)
      preEl.dataset.clsAutoRan = "1";
    const bar = document.createElement("div");
    bar.className = "cls-bar";
    const left = document.createElement("div");
    left.className = "cls-bar-left";
    const titleSpan = document.createElement("span");
    titleSpan.textContent = "⚡ Local Shell";
    const tagSpan = document.createElement("span");
    tagSpan.className = "cls-tag";
    tagSpan.textContent = lang;
    const tier = classifyCommandTier(cmdText);
    const tierSpan = document.createElement("span");
    if (tier === "read-only") {
      tierSpan.className = "cls-tag readonly";
      tierSpan.textContent = "Read-only";
      tierSpan.title = "Lệnh chỉ đọc an toàn (tự chạy ở chế độ Read-Only, Auto-Edit, Full-Auto)";
    } else if (tier === "auto-edit") {
      tierSpan.className = "cls-tag autoedit";
      tierSpan.textContent = "Safe Edit / Test";
      tierSpan.title = "Lệnh sửa file qua cls-file hoặc chạy test/typecheck (tự chạy ở chế độ Auto-Edit & Full-Auto)";
    } else {
      tierSpan.className = "cls-tag exec";
      tierSpan.textContent = "Shell Exec";
      tierSpan.title = "Lệnh shell tổng quát (chỉ tự chạy ở chế độ Full-Auto)";
    }
    left.appendChild(titleSpan);
    left.appendChild(tagSpan);
    left.appendChild(tierSpan);
    const right = document.createElement("div");
    right.className = "cls-bar-right";
    const btn = document.createElement("button");
    btn.className = "cls-run-btn";
    btn.type = "button";
    btn.textContent = "Run on Laptop";
    btn.addEventListener("click", () => executeBlock(preEl, codeEl, btn, "manual"));
    right.appendChild(btn);
    bar.appendChild(left);
    bar.appendChild(right);
    const hostEl = getCodeBlockHost(preEl) || preEl;
    hostEl.insertAdjacentElement("beforebegin", bar);
  }

  // src/extension/content/auto-run.ts
  function isMessageViewportNearBottom(message) {
    if (!message || typeof message.getBoundingClientRect !== "function")
      return true;
    const rect = message.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0)
      return false;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 800;
    return rect.bottom >= 0 && rect.top <= viewportHeight + 120 && isConversationNearBottom();
  }
  function getMessageSnapshot(message) {
    const clone = message.cloneNode(true);
    clone.querySelectorAll(".cls-bar, .cls-output, #cls-floating-pill, .cls-output-wrapper").forEach((el) => el.remove());
    return clone.textContent || "";
  }
  function getStableAssistantDomId(message) {
    if (!message)
      return "";
    const msgIdEl = message.matches?.("[data-message-id]") ? message : message.querySelector?.("[data-message-id]") || message.closest?.("[data-message-id]");
    const msgId = msgIdEl?.getAttribute("data-message-id");
    if (msgId)
      return `msgid:${msgId}`;
    const turnEl = message.closest?.('article[data-testid^="conversation-turn-"], [data-turn-id], [data-turn-key], [data-chatgpt-search-unit-key]');
    const turnId = turnEl?.getAttribute("data-turn-id");
    if (turnId)
      return `turnid:${turnId}`;
    const turnKey = turnEl?.getAttribute("data-turn-key");
    if (turnKey)
      return `turnkey:${turnKey}`;
    const searchKey = turnEl?.getAttribute("data-chatgpt-search-unit-key");
    if (searchKey)
      return `searchkey:${searchKey}`;
    const testId = turnEl?.getAttribute("data-testid");
    if (testId)
      return `testid:${testId}`;
    const normalized = getMessageSnapshot(message).replace(/\s+/g, " ").trim().slice(0, 400);
    return normalized ? `snap:${normalized.length}:${hashTextFnv1a(normalized)}` : "";
  }
  function isTopScrollVirtualizationMount(messages) {
    const currentKeys = messages.map(getStableAssistantDomId).filter(Boolean);
    const prevKeys = state.prevRenderedAssistantKeys;
    state.prevRenderedAssistantKeys = currentKeys;
    if (!prevKeys.length || !currentKeys.length)
      return false;
    const currentSet = new Set(currentKeys);
    const prevLast = prevKeys[prevKeys.length - 1];
    const currentLast = currentKeys[currentKeys.length - 1];
    if (prevLast && !currentSet.has(prevLast) && currentLast !== prevLast) {
      return true;
    }
    const prevFirst = prevKeys[0];
    const prevFirstNewIdx = currentKeys.indexOf(prevFirst);
    if (prevFirstNewIdx > 0 && currentLast === prevLast) {
      return true;
    }
    return false;
  }
  function isHistoricalScrollMount(message = null) {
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
    if (!isConversationNearBottom())
      return true;
    if (now - state.lastUserScrollAt < 1200)
      return true;
    if (message && !isMessageViewportNearBottom(message))
      return true;
    return false;
  }
  function collectRawShellExecCodes(message) {
    if (!message)
      return [];
    const candidates = [
      ...message.matches?.(CODE_BLOCK_SELECTOR) ? [message] : [],
      ...message.querySelectorAll(CODE_BLOCK_SELECTOR)
    ];
    const codes = [];
    for (const el of candidates) {
      if (el.classList.contains("cls-output") || el.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper, .thinking-chain-container, .ds-think-content, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']")) {
        continue;
      }
      const codeEl = getCodeElement(el);
      if (!codeEl)
        continue;
      const codeText = extractCodeText(el, codeEl).trim();
      if (!codeText || isManualInstructionBlock(codeText))
        continue;
      if (detectLang(el, codeEl) === "shell-exec") {
        codes.push(codeText);
      }
    }
    return codes;
  }
  function extractTurnNumber(message) {
    if (!message)
      return -1;
    const turnArticle = message.closest('article[data-testid^="conversation-turn-"], [data-testid^="conversation-turn-"], [data-turn-key]');
    const testId = turnArticle?.getAttribute("data-testid") || "";
    const m = testId.match(/conversation-turn-(\d+)/);
    if (m)
      return Number(m[1]);
    const turnKey = turnArticle?.getAttribute("data-turn-key") || "";
    const mk = turnKey.match(/(?:^|[:_-])(\d+)$/);
    if (mk)
      return Number(mk[1]);
    return -1;
  }
  function getAssistantTrackingKeys(message) {
    const keys = [];
    if (!message)
      return keys;
    const msgIdEl = message.matches?.("[data-message-id]") ? message : message.querySelector?.("[data-message-id]") || message.closest?.("[data-message-id]");
    const msgId = msgIdEl?.getAttribute("data-message-id");
    if (msgId)
      keys.push(`msgid:${msgId}`);
    const turnEl = message.closest?.('article[data-testid^="conversation-turn-"], [data-turn-id], [data-turn-key], [data-chatgpt-search-unit-key]');
    const turnId = turnEl?.getAttribute("data-turn-id");
    if (turnId)
      keys.push(`turnid:${turnId}`);
    const turnKey = turnEl?.getAttribute("data-turn-key");
    if (turnKey)
      keys.push(`turnkey:${turnKey}`);
    const searchKey = turnEl?.getAttribute("data-chatgpt-search-unit-key");
    if (searchKey)
      keys.push(`searchkey:${searchKey}`);
    const turnNum = extractTurnNumber(message);
    if (turnNum >= 0)
      keys.push(`turnnum:${turnNum}`);
    if (!keys.length) {
      const normalized = getMessageSnapshot(message).replace(/\s+/g, " ").trim().slice(0, 400);
      if (normalized)
        keys.push(`snap:${normalized.length}:${hashTextFnv1a(normalized)}`);
    }
    return keys;
  }
  function getCommandTrackingKey(message, rawCode) {
    const trimmed = String(rawCode || "").trim();
    if (!trimmed)
      return "";
    const identityKeys = getAssistantTrackingKeys(message);
    if (!identityKeys.length)
      return "";
    return `cmd:${location.pathname}:${identityKeys[0]}:${trimmed.length}:${hashTextFnv1a(trimmed)}`;
  }
  function markAssistantProcessed(message) {
    if (!message)
      return;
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
      if (cmdKey)
        state.processedCommandKeys.add(cmdKey);
    }
  }
  function isAssistantAlreadyProcessed(message) {
    if (!message)
      return false;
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
      if (allBlocksSeen)
        return true;
    }
    return false;
  }
  function getShellExecBlocks(message) {
    const attached = [
      ...message.matches?.("[data-cls-attached='1']") ? [message] : [],
      ...message.querySelectorAll("[data-cls-attached='1']")
    ];
    return attached.filter((el) => {
      if (el.classList.contains("cls-output") || el.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper, .thinking-chain-container, .ds-think-content, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']")) {
        return false;
      }
      const codeEl = getCodeElement(el);
      if (!codeEl)
        return false;
      const codeText = extractCodeText(el, codeEl);
      if (isManualInstructionBlock(codeText))
        return false;
      const lang = detectLang(el, codeEl);
      return lang === "shell-exec";
    });
  }
  function rememberExistingAssistantMessages({
    includeStreamingLatest = false
  } = {}) {
    const messages = getAssistantMessages();
    state.prevRenderedAssistantKeys = messages.map(getStableAssistantDomId).filter(Boolean);
    const latest = messages[messages.length - 1];
    const shouldTrackStreaming = includeStreamingLatest && Boolean(latest) && isPlatformStreaming();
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
  function handleConversationRouteChange(nextPathname) {
    state.lastTrackedPathname = nextPathname;
    resetPruningState();
    state.lastLocalActivityChars = 0;
    state.consecutiveAutoRuns = 0;
    state.knownAssistantMessages = new WeakSet;
    state.liveObservedAssistantMessages = new WeakSet;
    state.processedAssistantKeys = new Set;
    state.processedCommandKeys = new Set;
    state.prevRenderedAssistantKeys = [];
    state.highestSeenTurnNumber = -1;
    state.lastUserPromptAt = 0;
    state.pendingAutoMessages.clear();
    if (state.autoRunTimer !== null)
      clearTimeout(state.autoRunTimer);
    state.autoRunTimer = null;
    state.navigationSuppressUntil = Date.now() + 1500;
    rememberExistingAssistantMessages({ includeStreamingLatest: isPlatformStreaming() });
    refreshConversationContextStats(0, true);
  }
  function collectLatestAssistantMessage() {
    if (!isAutoModeActive())
      return;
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
    for (let i = 0;i < messages.length - 1; i++) {
      if (!state.knownAssistantMessages.has(messages[i])) {
        markAssistantProcessed(messages[i]);
      }
    }
    if (isScrollVirtualization && !state.liveObservedAssistantMessages.has(latest) && !isPlatformStreaming()) {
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
      if (turnNum > state.highestSeenTurnNumber)
        state.highestSeenTurnNumber = turnNum;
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
    if (!blocks.length)
      return;
    if (msgState === "no-shell" || msgState === "needs-token" && state.config.token) {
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
  function scheduleAutoRunCheck(delay = AUTO_RUN_SETTLE_MS) {
    if (!isAutoModeActive() || state.pendingAutoMessages.size === 0)
      return;
    if (state.autoRunTimer !== null)
      clearTimeout(state.autoRunTimer);
    state.autoRunTimer = setTimeout(() => {
      state.autoRunTimer = null;
      processPendingAutoRun();
    }, delay);
  }
  async function processPendingAutoRun() {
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
      const nodes = message.querySelectorAll(CODE_BLOCK_SELECTOR);
      for (const node of nodes)
        attachToPre(node, false);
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
      const barBtn = hostEl.previousElementSibling?.querySelector(".cls-run-btn") || preEl.previousElementSibling?.querySelector(".cls-run-btn") || hostEl.parentElement?.querySelector(":scope > .cls-bar .cls-run-btn") || preEl.parentElement?.querySelector(":scope > .cls-bar .cls-run-btn");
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
      if (!state.liveObservedAssistantMessages.has(message) && cmdKey && state.processedCommandKeys.has(cmdKey)) {
        preEl.dataset.clsAutoRunState = "done";
        message.dataset.clsAutoProcessed = "done";
        markAssistantProcessed(message);
        setAutoStatus("Ready", "Lệnh trong lượt này đã được xử lý trước đó.");
        return;
      }
      const allowedByMode = mode === "full-auto" || mode === "auto-edit" && (tier === "read-only" || tier === "auto-edit") || mode === "read-only" && tier === "read-only";
      if (!allowedByMode) {
        message.dataset.clsAutoProcessed = "done";
        markAssistantProcessed(message);
        const neededMode = tier === "auto-edit" ? "Auto-Edit" : "Full-Auto";
        setAutoStatus("Approval needed", `Chế độ hiện tại (${mode}) yêu cầu bấm Run thủ công cho lệnh ${tier} (hoặc chuyển sang ${neededMode}).`);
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
      if (state.pendingAutoMessages.size)
        scheduleAutoRunCheck();
    }
  }
  function scanAndMaybeAutoRun(isInitialScan = false) {
    const selector = isInitialScan ? CODE_BLOCK_SELECTOR : UNATTACHED_CODE_BLOCK_SELECTOR;
    let scanRoots = [document];
    if (!isInitialScan) {
      const turns = getConversationTurnElements();
      if (turns.length > 2) {
        scanRoots = turns.slice(-2);
      }
    }
    for (const root of scanRoots) {
      const pres = root.querySelectorAll(selector);
      for (const preEl of pres) {
        if (preEl.classList.contains("cls-output") || preEl.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")) {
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
    if (state.pendingAutoMessages.size)
      scheduleAutoRunCheck();
  }

  // src/extension/content/index.ts
  async function loadConfig() {
    const stored = await chrome.storage.local.get(DEFAULT_CONFIG);
    state.config = { ...DEFAULT_CONFIG, ...stored };
    updatePillUI();
  }
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local")
      return;
    const wasAnyAutoEnabled = isAutoModeActive();
    for (const [key, value] of Object.entries(changes)) {
      state.config[key] = value.newValue;
    }
    if (changes.cwd && changes.cwd.oldValue !== changes.cwd.newValue) {
      state.pendingSessionReset = true;
    }
    const isAnyAutoEnabled = isAutoModeActive();
    if (!wasAnyAutoEnabled && isAnyAutoEnabled) {
      state.consecutiveAutoRuns = 0;
      if (state.autoRunTimer !== null)
        clearTimeout(state.autoRunTimer);
      state.autoRunTimer = null;
      rememberExistingAssistantMessages({ includeStreamingLatest: true });
    } else if (wasAnyAutoEnabled && !isAnyAutoEnabled) {
      if (state.autoRunTimer !== null)
        clearTimeout(state.autoRunTimer);
      state.autoRunTimer = null;
      state.pendingAutoMessages.clear();
    }
    updatePillUI();
    if (isAnyAutoEnabled && changes.token)
      scanAndMaybeAutoRun(false);
  });
  async function init() {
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
    let timer = null;
    const isExtensionOwnNode = (node) => {
      const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
      return Boolean(el?.closest?.("#cls-floating-pill, .cls-bar, .cls-output-wrapper, .cls-root-popover, .cls-pruned-placeholder"));
    };
    const onUserScroll = () => {
      recordConversationScroll(() => refreshConversationContextStats());
    };
    const recordUserInteraction = (e) => {
      if (e.type === "keydown") {
        const ke = e;
        if (["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"].includes(ke.key)) {
          onUserScroll();
          return;
        }
        if (ke.key === "Enter" && !ke.shiftKey) {
          const target = ke.target;
          if (target?.matches?.('#prompt-textarea, textarea, [contenteditable="true"]')) {
            state.lastUserPromptAt = Date.now();
          }
        }
        return;
      }
      if (e.type === "pointerdown") {
        const target = e.target;
        const sendBtn = target?.closest?.('button[data-testid="send-button"], button[aria-label*="Send" i], button[aria-label*="Gửi" i], button[title*="Send" i], button#chat-send-btn');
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
      const pathChanged = location.pathname !== lastPathname || routeKey !== state.lastTrackedRouteKey;
      if (!pathChanged && mutations.every((m) => isExtensionOwnNode(m.target))) {
        return;
      }
      if (pathChanged || location.pathname !== state.lastTrackedPathname) {
        lastPathname = location.pathname;
        state.lastTrackedRouteKey = routeKey;
        handleConversationRouteChange(location.pathname);
      }
      if (timer !== null)
        clearTimeout(timer);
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
      attributeFilter: ["aria-busy", "disabled", "data-testid", "data-turn-id", "data-message-id"]
    });
  }
  init();
})();
