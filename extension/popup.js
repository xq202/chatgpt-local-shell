const DEFAULT_CONFIG = {
  serverUrl: "http://127.0.0.1:19888",
  token: "",
  cwd: "",
  permissionMode: "read-only",
  autoRun: false,
  autoRunReadOnly: true,
  autoSend: true,
  stopOnError: false,
  maxAutoRuns: 10,
};

function getEffectivePermissionMode(cfg) {
  if (cfg.permissionMode && ["read-only", "auto-edit", "full-auto", "off"].includes(cfg.permissionMode)) {
    return cfg.permissionMode;
  }
  if (cfg.autoRun) return "full-auto";
  if (cfg.autoRunReadOnly) return "read-only";
  return "off";
}

function modeToLegacyFlags(mode) {
  if (mode === "full-auto") return { permissionMode: "full-auto", autoRun: true, autoRunReadOnly: true };
  if (mode === "auto-edit") return { permissionMode: "auto-edit", autoRun: false, autoRunReadOnly: true };
  if (mode === "read-only") return { permissionMode: "read-only", autoRun: false, autoRunReadOnly: true };
  return { permissionMode: "off", autoRun: false, autoRunReadOnly: false };
}

const SYSTEM_PROMPT = `Bạn đang làm việc với cầu nối Local Shell trên máy tính của tôi, dùng trong ChatGPT hoặc Google Gemini.
Khi cần kiểm tra file, đọc code, sửa file hoặc chạy lệnh trên máy tôi, hãy xuất ĐÚNG một code block có ngôn ngữ là \`shell-exec\` chứa lệnh bash cần chạy, ví dụ:

\`\`\`shell-exec
ls -la
\`\`\`

Công cụ thao tác file có sẵn (ưu tiên dùng thay vì sed/awk/bun -e):
- \`cls-file outline <path>\` : xem nhanh danh sách class, function, interface, type kèm số dòng
- \`cls-file read <path> [start] [end]\` : đọc file kèm số dòng (mặc định tối đa 250 dòng/lần)
- \`cls-file search <pattern> [path]\` : tìm chuỗi/regex trong thư mục
- \`cls-file patch <path> <<'EOF'\` : sửa chính xác theo khối \`<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE\`
- \`cls-file multi-patch <<'EOF'\` : sửa đồng thời nhiều file qua các mục \`=== FILE: <path> ===\`
- \`cls-file replace-lines <path> <start> <end> <<'EOF'\` : thay thế khoảng dòng
- \`cls-file write <path> <<'EOF'\` : tạo mới hoặc ghi đè file an toàn
- \`cls-file undo <path>\` / \`cls-file history <path>\` : hoàn tác thay đổi gần nhất hoặc xem lịch sử backup

Quy tắc:
- Chỉ xuất lệnh \`shell-exec\` khi cần thao tác trên máy thật, KHÔNG dùng sandbox nội bộ của bạn.
- Thư mục làm việc (\`cwd\`) được giữ xuyên suốt phiên chat: nếu đã \`cd <project>\`, các lượt sau không cần \`cd\` lại.
- Chờ tôi (hoặc extension) gửi lại kết quả \`[Local Shell Result]\` rồi mới tiếp tục bước tiếp theo.
- Ưu tiên lệnh ngắn gọn, an toàn, không in output quá dài.`;

function showStatus(text, isError = false) {
  const el = document.getElementById("status");
  if (!el) return;
  el.textContent = text;
  el.style.color = isError ? "#f87171" : "#93c5fd";
  setTimeout(() => {
    if (el.textContent === text) el.textContent = "";
  }, 2500);
}

async function checkHealth(serverUrl, showLatency = false) {
  const badge = document.getElementById("healthBadge");
  const baseUrl = (serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
  const started = Date.now();

  try {
    const res = await fetch(`${baseUrl}/health`);
    const data = await res.json();
    const latency = Date.now() - started;

    if (data.ok) {
      badge.textContent = showLatency ? `Online (${latency}ms)` : `Online v${data.version || "1.0"}`;
      badge.className = "badge ok";
      return data;
    }
  } catch {}

  badge.textContent = "Offline";
  badge.className = "badge err";
  return null;
}

document.addEventListener("DOMContentLoaded", async () => {
  const cfg = await chrome.storage.local.get(DEFAULT_CONFIG);

  const serverUrlInput = document.getElementById("serverUrl");
  const tokenInput = document.getElementById("token");
  const cwdInput = document.getElementById("cwd");
  const permissionModeSelect = document.getElementById("permissionMode");
  const autoSendInput = document.getElementById("autoSend");
  const stopOnErrorInput = document.getElementById("stopOnError");
  const maxAutoRunsInput = document.getElementById("maxAutoRuns");
  const dashboardLink = document.getElementById("dashboardLink");

  serverUrlInput.value = cfg.serverUrl || DEFAULT_CONFIG.serverUrl;
  tokenInput.value = cfg.token || "";
  cwdInput.value = cfg.cwd || "";
  permissionModeSelect.value = getEffectivePermissionMode(cfg);
  autoSendInput.checked = Boolean(cfg.autoSend);
  stopOnErrorInput.checked = Boolean(cfg.stopOnError);
  maxAutoRunsInput.value = Number(cfg.maxAutoRuns) || 10;

  const updateDashboardLink = () => {
    const url = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    dashboardLink.href = url;
  };
  updateDashboardLink();
  serverUrlInput.addEventListener("input", updateDashboardLink);

  // Initial health check
  const healthData = await checkHealth(serverUrlInput.value);
  if (healthData && !cwdInput.value && healthData.allowedRoot) {
    cwdInput.value = healthData.allowedRoot;
  }

  // Toggle token visibility
  let tokenVisible = false;
  document.getElementById("toggleTokenBtn").addEventListener("click", () => {
    tokenVisible = !tokenVisible;
    tokenInput.type = tokenVisible ? "text" : "password";
    document.getElementById("toggleTokenBtn").textContent = tokenVisible ? "Ẩn" : "Hiện";
  });

  // Ping test button
  document.getElementById("testBtn").addEventListener("click", async () => {
    showStatus("Đang kiểm tra kết nối...");
    const data = await checkHealth(serverUrlInput.value, true);
    if (data) {
      showStatus(`Kết nối thành công! Root: ${data.allowedRoot || "OK"}`);
      if (!cwdInput.value && data.allowedRoot) {
        cwdInput.value = data.allowedRoot;
      }
    } else {
      showStatus("Không thể kết nối tới Runner Server. Hãy kiểm tra lại URL.", true);
    }
  });

  // Auto CWD button
  document.getElementById("autoCwdBtn").addEventListener("click", async () => {
    const data = await checkHealth(serverUrlInput.value);
    if (data?.allowedRoot) {
      cwdInput.value = data.allowedRoot;
      showStatus("Đã cập nhật CWD từ Server!");
    } else {
      showStatus("Server offline hoặc không tìm thấy allowedRoot.", true);
    }
  });

  // Save config
  document.getElementById("saveBtn").addEventListener("click", async () => {
    const modeFlags = modeToLegacyFlags(permissionModeSelect.value);
    const next = {
      serverUrl: serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl,
      token: tokenInput.value.trim(),
      cwd: cwdInput.value.trim(),
      ...modeFlags,
      autoSend: autoSendInput.checked,
      stopOnError: stopOnErrorInput.checked,
      maxAutoRuns: Math.min(Math.max(Number(maxAutoRunsInput.value) || 10, 1), 50),
    };

    await chrome.storage.local.set(next);
    await checkHealth(next.serverUrl);
    showStatus("Đã lưu cấu hình thành công!");
  });

  // Copy prompt with auto project context
  document.getElementById("copyPromptBtn").addEventListener("click", async () => {
    let fullPrompt = SYSTEM_PROMPT;
    let withContext = false;
    const baseUrl = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    const token = tokenInput.value.trim();
    const cwd = cwdInput.value.trim();

    if (token) {
      try {
        const params = new URLSearchParams();
        if (cwd) params.set("cwd", cwd);
        const res = await fetch(`${baseUrl}/context?${params.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const data = await res.json();
        if (res.ok && data?.ok && data?.formatted) {
          fullPrompt = `${SYSTEM_PROMPT}\n\n${data.formatted}`;
          withContext = true;
        }
      } catch {}
    }

    await navigator.clipboard.writeText(fullPrompt);
    showStatus(
      withContext
        ? "Đã copy System Prompt + Ngữ cảnh dự án!"
        : "Đã copy System Prompt (không kèm ngữ cảnh dự án)."
    );
  });

  // Open Dashboard
  document.getElementById("openDashboardBtn").addEventListener("click", () => {
    const url = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    chrome.tabs.create({ url });
  });
});
