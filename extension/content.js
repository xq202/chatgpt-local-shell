(() => {
  const DEFAULT_CONFIG = {
    serverUrl: "http://127.0.0.1:19888",
    token: "",
    cwd: "",
    autoRun: false,
    autoSend: true,
  };

  const SYSTEM_PROMPT = `Bạn đang làm việc với một cầu nối shell cục bộ trên máy tính của tôi (giống Codex).
Khi cần kiểm tra file, đọc code, sửa file hoặc chạy lệnh trên máy tôi, hãy xuất ĐÚNG một code block có ngôn ngữ là \`shell-exec\` chứa lệnh bash cần chạy, ví dụ:

\`\`\`shell-exec
ls -la
\`\`\`

Quy tắc:
- Chỉ xuất lệnh \`shell-exec\` khi cần thao tác trên máy thật, KHÔNG dùng sandbox nội bộ của bạn.
- Chờ tôi (hoặc extension) gửi lại kết quả \`[Local Shell Result]\` rồi mới tiếp tục bước tiếp theo.
- Ưu tiên lệnh ngắn gọn, an toàn, không in output quá dài.`;

  const SUPPORTED_LANGS = new Set([
    "shell-exec",
    "bash",
    "sh",
    "zsh",
    "shell",
    "terminal",
    "console",
  ]);

  let config = { ...DEFAULT_CONFIG };
  let isOnline = false;
  let pillDot = null;
  let autoRunBtn = null;
  let autoStatusEl = null;
  let lastAutoStatus = "";

  // Track active execution controllers for cancellation
  const activeAborts = new Map();

  // Auto-run tracking
  const knownAssistantMessages = new WeakSet();
  const pendingAutoMessages = new Set();
  let autoRunTimer = null;
  let autoRunProcessing = false;
  const AUTO_RUN_SETTLE_MS = 1200;
  const AUTO_RUN_RECHECK_MS = 500;

  async function loadConfig() {
    const stored = await chrome.storage.local.get(DEFAULT_CONFIG);
    config = { ...DEFAULT_CONFIG, ...stored };
    updatePillUI();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;

    const wasAutoRunEnabled = Boolean(config.autoRun);
    for (const [key, value] of Object.entries(changes)) {
      config[key] = value.newValue;
    }

    if (!wasAutoRunEnabled && config.autoRun) {
      clearTimeout(autoRunTimer);
      autoRunTimer = null;
      rememberExistingAssistantMessages({ includeStreamingLatest: true });
    } else if (wasAutoRunEnabled && !config.autoRun) {
      clearTimeout(autoRunTimer);
      autoRunTimer = null;
      pendingAutoMessages.clear();
    }

    updatePillUI();
    if (config.autoRun && changes.token) scanAndMaybeAutoRun(false);
  });

  function isChatGPTStreaming() {
    const selectors = [
      'button[data-testid="stop-button"]',
      'button[data-testid="stop-generating-button"]',
      'button[aria-label="Stop generating" i]',
      'button[aria-label="Stop streaming" i]',
    ];

    return selectors.some((selector) =>
      [...document.querySelectorAll(selector)].some((button) => {
        const rect = button.getBoundingClientRect();
        const style = getComputedStyle(button);
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          style.visibility !== "hidden" &&
          style.display !== "none"
        );
      })
    );
  }

  function getCodeElement(preEl) {
    return preEl.querySelector("code, .cm-content") || preEl;
  }

  function detectLang(preEl, codeEl) {
    if (
      !preEl ||
      preEl.classList?.contains("cls-output") ||
      preEl.closest?.(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")
    )
      return "";

    const cls = typeof codeEl?.className === "string" ? codeEl.className : "";
    const match = cls.match(/language-([a-z0-9_-]+)/i);
    if (match) return match[1].toLowerCase();

    const roots = [preEl.parentElement, preEl.parentElement?.parentElement].filter(Boolean);
    for (const root of roots) {
      if (root.querySelectorAll("pre").length > 1) continue;

      for (const el of root.querySelectorAll("span, div")) {
        if (el.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper"))
          continue;
        if (
          el === preEl ||
          el.contains(preEl) ||
          (codeEl && (codeEl.contains(el) || el.contains(codeEl)))
        )
          continue;

        const label = (el.textContent || "").trim().toLowerCase();
        if (SUPPORTED_LANGS.has(label)) return label;
      }
    }
    return "";
  }

  async function insertTextAndSend(text) {
    const editor =
      document.querySelector("#prompt-textarea") ||
      document.querySelector('div[contenteditable="true"][role="textbox"]');

    if (!editor) {
      return { ok: false, sent: false, reason: "Không tìm thấy ô soạn thảo ChatGPT." };
    }

    const normalize = (value) =>
      String(value || "")
        .normalize("NFC")
        .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
        .replace(/\u00a0/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const readEditor = () =>
      editor.tagName === "TEXTAREA"
        ? editor.value
        : editor.innerText || editor.textContent || "";

    if (normalize(readEditor())) {
      return { ok: false, sent: false, reason: "Ô chat đang có bản nháp; không ghi đè." };
    }

    editor.focus();

    if (editor.tagName === "TEXTAREA") {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set;
      if (setter) setter.call(editor, text);
      else editor.value = text;

      editor.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(editor);
      selection.removeAllRanges();
      selection.addRange(range);

      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, text);
      } catch {}

      if (!inserted || !normalize(readEditor())) {
        // Fallback: simulate paste via ClipboardEvent for ProseMirror
        try {
          const dt = new DataTransfer();
          dt.setData("text/plain", text);
          const pasteEvt = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          editor.dispatchEvent(pasteEvt);
        } catch {}
      }

      if (!normalize(readEditor())) {
        editor.textContent = text;
        editor.dispatchEvent(
          new InputEvent("input", {
            bubbles: true,
            inputType: "insertText",
            data: text,
          })
        );
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 200));

    const currentNormalized = normalize(readEditor());
    // ProseMirror may auto-format markdown fences (```text), so check the stable marker
    // rather than requiring an exact character-for-character match of the raw fence string.
    if (!editor.isConnected || !currentNormalized.includes("[Local Shell Result]")) {
      return {
        ok: false,
        sent: false,
        reason: "Đã thử chèn nhưng nội dung composer không chứa kết quả shell.",
      };
    }

    if (!config.autoSend) {
      return {
        ok: true,
        sent: false,
        reason: "Đã chèn kết quả; tùy chọn tự động gửi đang tắt.",
      };
    }

    const findSendButton = () => {
      const scope = editor.closest("form") || document;
      const selectors = [
        'button[data-testid="send-button"]',
        'button[data-testid="composer-send-button"]',
        "button#composer-submit-button",
        'button[aria-label*="Send" i]',
        'button[aria-label*="Gửi" i]',
        'button[type="submit"]',
      ];

      for (const selector of selectors) {
        const candidates = [...scope.querySelectorAll(selector)];
        for (const btn of candidates) {
          const label = (btn.getAttribute("aria-label") || "").toLowerCase();
          if (label.includes("voice") || label.includes("dictate") || label.includes("stop")) {
            continue;
          }
          const rect = btn.getBoundingClientRect();
          const style = getComputedStyle(btn);
          const visible =
            rect.width > 0 &&
            rect.height > 0 &&
            style.visibility !== "hidden" &&
            style.display !== "none";
          const enabled =
            !btn.disabled && btn.getAttribute("aria-disabled") !== "true";
          if (visible && enabled) return btn;
        }
      }
      return null;
    };

    const isMessageSubmitted = () => {
      if (!editor.isConnected) return true;
      if (!normalize(readEditor())) return true;
      if (isChatGPTStreaming()) return true;
      return false;
    };

    // Wait up to 4s for the Send button to become enabled
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200));

      if (!editor.isConnected) {
        return { ok: true, sent: true, reason: "Composer đã gửi." };
      }

      const liveNormalized = normalize(readEditor());
      if (!liveNormalized) {
        return { ok: true, sent: true, reason: "Tin nhắn đã được gửi." };
      }
      if (liveNormalized !== currentNormalized) {
        return {
          ok: true,
          sent: false,
          reason: "Composer đã thay đổi; hủy gửi để bảo vệ nội dung người dùng.",
        };
      }

      const sendBtn = findSendButton();
      if (sendBtn) {
        sendBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 350));

        if (isMessageSubmitted()) {
          return { ok: true, sent: true, reason: "Đã bấm nút gửi." };
        }

        // Fallback 1: full pointer/mouse sequence on sendBtn
        try {
          sendBtn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
          sendBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
          sendBtn.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
          sendBtn.click();
        } catch {}

        await new Promise((resolve) => setTimeout(resolve, 300));
        if (isMessageSubmitted()) {
          return { ok: true, sent: true, reason: "Đã gửi qua pointer click." };
        }

        // Fallback 2: press Enter in editor
        try {
          editor.focus();
          editor.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              code: "Enter",
              keyCode: 13,
              which: 13,
              bubbles: true,
              cancelable: true,
            })
          );
        } catch {}

        await new Promise((resolve) => setTimeout(resolve, 300));
        if (isMessageSubmitted()) {
          return { ok: true, sent: true, reason: "Đã gửi bằng phím Enter." };
        }
      }
    }

    // Last-resort Enter fallback if no Send button matched (e.g., localized aria-label)
    try {
      editor.focus();
      editor.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (isMessageSubmitted()) {
        return { ok: true, sent: true, reason: "Đã gửi bằng phím Enter." };
      }
    } catch {}

    return {
      ok: true,
      sent: false,
      reason: "Đã chèn kết quả nhưng không kích hoạt được nút Gửi sau 4 giây.",
    };
  }

  function getOrCreateOutputElements(preEl) {
    let wrapper = preEl.parentElement?.querySelector(".cls-output-wrapper[data-for-pre='1']");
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

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "cls-tool-btn";
      copyBtn.textContent = "Copy";
      copyBtn.addEventListener("click", () => {
        const outText = preText.textContent || "";
        navigator.clipboard.writeText(outText);
        copyBtn.textContent = "Copied!";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1500);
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

      const preText = document.createElement("pre");
      preText.className = "cls-output";

      wrapper.appendChild(header);
      wrapper.appendChild(preText);
      preEl.insertAdjacentElement("afterend", wrapper);
    }

    return {
      wrapper,
      headerInfo: wrapper.querySelector(".cls-output-info"),
      preText: wrapper.querySelector(".cls-output"),
    };
  }

  async function cancelExecution(executionId, baseUrl, token) {
    if (!executionId) return;
    try {
      await fetch(`${baseUrl}/cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ executionId }),
      });
    } catch {}
  }

  async function executeBlock(preEl, codeEl, barBtn, source = "manual") {
    if (!preEl || !codeEl || preEl.dataset.clsExecuting === "1") return false;

    const command = (codeEl.textContent || "").trim();
    if (!command) return false;

    if (source === "auto") {
      if (preEl.dataset.clsAutoRunState) return false;
      preEl.dataset.clsAutoRunState = "running";
    } else if (!preEl.dataset.clsAutoRunState) {
      preEl.dataset.clsAutoRunState = "manual";
    }

    if (!config.token) {
      if (source === "auto") {
        preEl.dataset.clsAutoRunState = "needs-token";
        if (barBtn) barBtn.title = "Configure Bearer Token before running.";
      } else {
        alert("Chưa cấu hình Bearer Token. Hãy bấm vào icon extension để nhập token.");
      }
      return false;
    }

    preEl.dataset.clsExecuting = "1";
    const executionId = crypto.randomUUID();
    const abortCtrl = new AbortController();
    activeAborts.set(executionId, abortCtrl);

    const barRight = barBtn.parentElement;
    let cancelBtn = null;
    if (barRight) {
      barBtn.disabled = true;
      barBtn.textContent = "Đang chạy...";

      cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "cls-cancel-btn";
      cancelBtn.textContent = "Dừng";
      cancelBtn.addEventListener("click", async () => {
        cancelBtn.textContent = "Đang dừng...";
        cancelBtn.disabled = true;
        abortCtrl.abort();
        const baseUrl = (config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
        await cancelExecution(executionId, baseUrl, config.token);
      });
      barRight.appendChild(cancelBtn);
    }

    const { headerInfo, preText } = getOrCreateOutputElements(preEl);
    headerInfo.textContent = `Running: ${command.slice(0, 45)}...`;
    preText.textContent = `$ ${command}\nExecuting on local runner...`;

    let requestStarted = false;
    try {
      const baseUrl = (config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      requestStarted = true;

      const res = await fetch(`${baseUrl}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.token}`,
        },
        body: JSON.stringify({
          command,
          cwd: config.cwd || undefined,
          executionId,
        }),
        signal: abortCtrl.signal,
      });

      const data = await res.json();
      if (!res.ok) {
        headerInfo.textContent = `Error (${res.status})`;
        preText.textContent = `Error (${res.status}): ${data.error || "Unknown error"}`;
        return false;
      }

      const combined = [
        data.stdout ? data.stdout.trimEnd() : "",
        data.stderr ? `[stderr]\n${data.stderr.trimEnd()}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      const display = combined || "(no output)";
      headerInfo.textContent = `exit ${data.exitCode} · ${data.durationMs}ms · ${data.cwd}`;
      preText.textContent = display;

      const fence = String.fromCharCode(96).repeat(3);
      const safeDisplay = display.replaceAll(
        fence,
        fence.slice(0, 2) + "\u200b" + fence.slice(2)
      );

      const replyText = [
        "[Local Shell Result]",
        `cwd: ${data.cwd}`,
        `exit_code: ${data.exitCode}${data.timedOut ? " (TIMED OUT)" : ""}`,
        fence + "text",
        safeDisplay,
        fence,
      ].join("\n");

      const forwardResult = await insertTextAndSend(replyText);
      if (!forwardResult.ok) {
        headerInfo.textContent += " · Forward failed";
        setAutoStatus("Forward failed", forwardResult.reason);
      } else if (!forwardResult.sent) {
        headerInfo.textContent += " · Not sent";
        setAutoStatus("Not sent", forwardResult.reason);
      } else {
        headerInfo.textContent += " · Sent to ChatGPT ✓";
        setAutoStatus("Sent", "Kết quả đã được gửi lại ChatGPT.");
      }

      return true;
    } catch (err) {
      if (err.name === "AbortError") {
        headerInfo.textContent = "Cancelled by user";
        preText.textContent += "\n\n[Execution cancelled by user]";
      } else {
        headerInfo.textContent = "Connection failed";
        preText.textContent = `Connection failed: ${err?.message || err}\nKiểm tra lại Server tại ${config.serverUrl}`;
      }
      return false;
    } finally {
      activeAborts.delete(executionId);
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
    if (
      !preEl ||
      preEl.classList.contains("cls-output") ||
      preEl.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")
    )
      return;
    if (preEl.dataset.clsAttached === "1" || preEl.closest("[data-cls-attached='1']")) return;

    const codeEl = getCodeElement(preEl);
    if (!codeEl || !(codeEl.textContent || "").trim()) return;

    const lang = detectLang(preEl, codeEl);
    if (!SUPPORTED_LANGS.has(lang)) return;

    preEl.dataset.clsAttached = "1";
    if (isInitialScan) preEl.dataset.clsAutoRan = "1";

    const bar = document.createElement("div");
    bar.className = "cls-bar";

    const left = document.createElement("div");
    left.className = "cls-bar-left";
    left.innerHTML = `<span>⚡ Local Shell</span><span class="cls-tag">${lang}</span>`;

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
    preEl.insertAdjacentElement("beforebegin", bar);
  }

  function getAssistantMessages() {
    const conversation =
      document.querySelector('[data-thread-find-target="conversation"]') || document;

    const unique = (nodes) => [...new Set(nodes)].filter(Boolean);

    const legacy = [...conversation.querySelectorAll('[data-message-author-role="assistant"]')];
    if (legacy.length) return legacy;

    const searchUnits = [
      ...conversation.querySelectorAll('[data-chatgpt-search-unit-key$=":assistant"]'),
    ];
    if (searchUnits.length) return searchUnits;

    const markdown = [
      ...conversation.querySelectorAll('[data-markdown-text-style="assistant-message"]'),
    ];
    if (markdown.length) {
      return unique(
        markdown.map(
          (node) =>
            node.closest('[data-chatgpt-search-unit-key$=":assistant"]') ||
            node.closest("[data-turn-key]") ||
            node
        )
      );
    }

    const roles = [...conversation.querySelectorAll('[data-conversation-role="assistant"]')];
    if (roles.length) {
      return unique(
        roles.map(
          (node) =>
            node.closest('[data-chatgpt-search-unit-key$=":assistant"]') ||
            node.closest("[data-turn-key]") ||
            node.parentElement ||
            node
        )
      );
    }

    return [];
  }

  function rememberExistingAssistantMessages({ includeStreamingLatest = false } = {}) {
    const messages = getAssistantMessages();
    const latest = messages[messages.length - 1];
    const shouldTrackStreaming =
      includeStreamingLatest && Boolean(latest) && isChatGPTStreaming();

    pendingAutoMessages.clear();

    for (const message of messages) {
      if (shouldTrackStreaming && message === latest) {
        knownAssistantMessages.delete(message);
        pendingAutoMessages.add(message);
      } else {
        knownAssistantMessages.add(message);
      }
    }

    if (shouldTrackStreaming) {
      scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
    }
  }

  function collectLatestAssistantMessage() {
    if (!config.autoRun) return;

    const messages = getAssistantMessages();
    const latest = messages[messages.length - 1];
    if (!latest) {
      setAutoStatus("No assistant", "Không tìm thấy message assistant.");
      return;
    }

    if (!knownAssistantMessages.has(latest)) {
      knownAssistantMessages.add(latest);
      pendingAutoMessages.clear();
      pendingAutoMessages.add(latest);
      setAutoStatus("New reply", "Đã nhận diện phản hồi assistant mới.");
      return;
    }

    const state = latest.dataset.clsAutoProcessed;
    if (state === "done" || state === "multiple") return;

    const blocks = getShellExecBlocks(latest);
    if (!blocks.length) return;

    if (state === "no-shell" || (state === "needs-token" && config.token)) {
      delete latest.dataset.clsAutoProcessed;
      for (const block of blocks) {
        if (block.dataset.clsAutoRunState === "needs-token" && config.token) {
          delete block.dataset.clsAutoRunState;
        }
      }
    }

    if (latest.dataset.clsAutoProcessed !== "done") {
      pendingAutoMessages.add(latest);
    }
  }

  function getMessageSnapshot(message) {
    const clone = message.cloneNode(true);
    clone
      .querySelectorAll(".cls-bar, .cls-output, #cls-floating-pill, .cls-output-wrapper")
      .forEach((el) => el.remove());
    return clone.textContent || "";
  }

  function scheduleAutoRunCheck(delay = AUTO_RUN_SETTLE_MS) {
    if (!config.autoRun || pendingAutoMessages.size === 0) return;

    clearTimeout(autoRunTimer);
    autoRunTimer = setTimeout(() => {
      autoRunTimer = null;
      processPendingAutoRun();
    }, delay);
  }

  function getShellExecBlocks(message) {
    const attached = [
      ...(message.matches?.("[data-cls-attached='1']") ? [message] : []),
      ...message.querySelectorAll("[data-cls-attached='1']"),
    ];

    return attached.filter((el) => {
      if (
        el.classList.contains("cls-output") ||
        el.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")
      )
        return false;
      const codeEl = getCodeElement(el);
      return codeEl && detectLang(el, codeEl) === "shell-exec";
    });
  }

  async function processPendingAutoRun() {
    if (!config.autoRun) {
      pendingAutoMessages.clear();
      setAutoStatus("Disabled", "Auto-run đang tắt.");
      return;
    }
    if (autoRunProcessing) {
      scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
      return;
    }
    if (isChatGPTStreaming()) {
      setAutoStatus("Waiting", "Đang chờ ChatGPT hoàn tất phản hồi.");
      scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
      return;
    }

    const candidates = [...pendingAutoMessages].filter((message) => message.isConnected);
    pendingAutoMessages.clear();

    const messages = getAssistantMessages();
    const latest = messages[messages.length - 1];
    const message = candidates[candidates.length - 1];

    if (!message || message !== latest) {
      setAutoStatus("No new reply", "Không có message mới phù hợp để chạy.");
      return;
    }
    if (["done", "multiple"].includes(message.dataset.clsAutoProcessed)) return;

    autoRunProcessing = true;
    try {
      const nodes = message.querySelectorAll(
        '[data-code-block-source="true"], pre:not(.cls-output), .cm-editor'
      );
      for (const node of nodes) attachToPre(node, false);

      const snapshot = getMessageSnapshot(message);
      if (message.dataset.clsAutoStableSnapshot !== snapshot) {
        message.dataset.clsAutoStableSnapshot = snapshot;
        pendingAutoMessages.add(message);
        scheduleAutoRunCheck(AUTO_RUN_SETTLE_MS);
        return;
      }

      const shellBlocks = getShellExecBlocks(message);

      if (shellBlocks.length === 0) {
        message.dataset.clsAutoProcessed = "no-shell";
        setAutoStatus("No shell block", "Không nhận diện được block shell-exec.");
        return;
      }

      if (shellBlocks.length > 1) {
        message.dataset.clsAutoProcessed = "multiple";
        setAutoStatus("Multiple blocks", "Có nhiều block shell-exec; bỏ qua auto-run.");
        return;
      }

      const preEl = shellBlocks[0];
      const codeEl = getCodeElement(preEl);
      const barBtn = preEl.previousElementSibling?.querySelector(".cls-run-btn");

      if (!codeEl || !(codeEl.textContent || "").trim() || !barBtn || barBtn.disabled) {
        pendingAutoMessages.add(message);
        scheduleAutoRunCheck(AUTO_RUN_RECHECK_MS);
        return;
      }

      const blockState = preEl.dataset.clsAutoRunState;
      if (["manual", "done", "running"].includes(blockState)) {
        message.dataset.clsAutoProcessed = "done";
        return;
      }

      if (!config.token) {
        setAutoStatus("No token", "Chưa cấu hình Bearer Token.");
        preEl.dataset.clsAutoRunState = "needs-token";
        message.dataset.clsAutoProcessed = "needs-token";
        return;
      }

      message.dataset.clsAutoProcessed = "done";
      setAutoStatus("Running", "Đang tự động thực thi shell-exec.");
      await executeBlock(preEl, codeEl, barBtn, "auto");
    } finally {
      autoRunProcessing = false;
      if (pendingAutoMessages.size) scheduleAutoRunCheck();
    }
  }

  function scanAndMaybeAutoRun(isInitialScan = false) {
    const pres = document.querySelectorAll(
      '[data-code-block-source="true"], pre:not(.cls-output), .cm-editor'
    );

    for (const preEl of pres) {
      if (
        preEl.classList.contains("cls-output") ||
        preEl.closest(".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper")
      )
        continue;
      attachToPre(preEl, isInitialScan);
    }

    if (isInitialScan) {
      rememberExistingAssistantMessages();
      setAutoStatus(config.autoRun ? "Ready" : "Disabled", "Sẵn sàng nhận diện lệnh.");
      return;
    }

    if (!config.autoRun) {
      setAutoStatus("Disabled", "Bật Auto-run trong popup hoặc pill.");
      return;
    }

    collectLatestAssistantMessage();
    if (pendingAutoMessages.size) scheduleAutoRunCheck();
  }

  function updatePillUI() {
    if (pillDot) {
      pillDot.className = isOnline ? "cls-dot ok" : "cls-dot";
      pillDot.title = isOnline ? "Local Runner: Online" : "Local Runner: Offline";
    }
    if (autoRunBtn) {
      autoRunBtn.textContent = config.autoRun ? "Auto: ON" : "Auto: OFF";
      autoRunBtn.className = config.autoRun ? "cls-pill-btn active" : "cls-pill-btn";
    }
    if (autoStatusEl && !lastAutoStatus) {
      autoStatusEl.textContent = config.autoRun ? "Ready" : "Disabled";
    }
  }

  function setAutoStatus(state, detail = "") {
    const key = `${state}|${detail}`;
    if (lastAutoStatus === key) return;
    lastAutoStatus = key;

    if (autoStatusEl) {
      autoStatusEl.textContent = state;
      autoStatusEl.title = detail || state;
    }
  }

  async function checkHealth() {
    try {
      const baseUrl = (config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const res = await fetch(`${baseUrl}/health`);
      const data = await res.json();
      isOnline = Boolean(data.ok);
    } catch {
      isOnline = false;
    }
    updatePillUI();
  }

  function makeDraggable(el) {
    let isDragging = false;
    let startX = 0;
    let startY = 0;
    let initialLeft = 0;
    let initialTop = 0;

    el.addEventListener("mousedown", (e) => {
      if (e.target.tagName === "BUTTON") return;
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
      if (!isDragging) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      el.style.left = `${Math.max(10, Math.min(window.innerWidth - el.offsetWidth - 10, initialLeft + dx))}px`;
      el.style.top = `${Math.max(10, Math.min(window.innerHeight - el.offsetHeight - 10, initialTop + dy))}px`;
    });

    window.addEventListener("mouseup", () => {
      isDragging = false;
    });
  }

  function createFloatingPill() {
    if (document.getElementById("cls-floating-pill")) return;
    const pill = document.createElement("div");
    pill.id = "cls-floating-pill";
    pill.className = "cls-floating";

    pillDot = document.createElement("span");
    pillDot.className = "cls-dot";

    const label = document.createElement("span");
    label.textContent = "Local Shell";

    autoStatusEl = document.createElement("span");
    autoStatusEl.className = "cls-status";
    autoStatusEl.textContent = config.autoRun ? "Ready" : "Disabled";

    autoRunBtn = document.createElement("button");
    autoRunBtn.type = "button";
    autoRunBtn.className = "cls-pill-btn";
    autoRunBtn.addEventListener("click", async () => {
      const next = !config.autoRun;
      await chrome.storage.local.set({ autoRun: next });
    });

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "cls-pill-btn";
    copyBtn.textContent = "Prompt";
    copyBtn.title = "Copy System Prompt";
    copyBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(SYSTEM_PROMPT);
      copyBtn.textContent = "Copied!";
      setTimeout(() => (copyBtn.textContent = "Prompt"), 1500);
    });

    const dashBtn = document.createElement("button");
    dashBtn.type = "button";
    dashBtn.className = "cls-pill-btn";
    dashBtn.textContent = "Web UI";
    dashBtn.title = "Mở Web Dashboard Runner";
    dashBtn.addEventListener("click", () => {
      const baseUrl = (config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      window.open(baseUrl, "_blank");
    });

    pill.appendChild(pillDot);
    pill.appendChild(label);
    pill.appendChild(autoStatusEl);
    pill.appendChild(autoRunBtn);
    pill.appendChild(copyBtn);
    pill.appendChild(dashBtn);
    document.body.appendChild(pill);

    makeDraggable(pill);
    updatePillUI();
  }

  async function init() {
    await loadConfig();
    createFloatingPill();
    scanAndMaybeAutoRun(true);
    checkHealth();
    setInterval(checkHealth, 8000);

    let timer = null;
    const observer = new MutationObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => scanAndMaybeAutoRun(false), 350);
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  init();
})();
