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
  const autoRunInput = document.getElementById("autoRun");
  const autoSendInput = document.getElementById("autoSend");
  const dashboardLink = document.getElementById("dashboardLink");

  serverUrlInput.value = cfg.serverUrl || DEFAULT_CONFIG.serverUrl;
  tokenInput.value = cfg.token || "";
  cwdInput.value = cfg.cwd || "";
  autoRunInput.checked = Boolean(cfg.autoRun);
  autoSendInput.checked = Boolean(cfg.autoSend);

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
    const next = {
      serverUrl: serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl,
      token: tokenInput.value.trim(),
      cwd: cwdInput.value.trim(),
      autoRun: autoRunInput.checked,
      autoSend: autoSendInput.checked,
    };

    await chrome.storage.local.set(next);
    await checkHealth(next.serverUrl);
    showStatus("Đã lưu cấu hình thành công!");
  });

  // Copy prompt
  document.getElementById("copyPromptBtn").addEventListener("click", async () => {
    await navigator.clipboard.writeText(SYSTEM_PROMPT);
    showStatus("Đã copy System Prompt vào clipboard!");
  });

  // Open Dashboard
  document.getElementById("openDashboardBtn").addEventListener("click", () => {
    const url = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    chrome.tabs.create({ url });
  });
});
