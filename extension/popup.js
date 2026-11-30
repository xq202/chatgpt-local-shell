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
  contextLevel: "balanced",
  outputMode: "standard",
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

const SYSTEM_PROMPT = `Bạn đang kết nối với máy thật của tôi qua **Local Shell Bridge**.
Khi cần đọc/sửa file, chạy test/build hoặc thực thi lệnh trên máy tôi, hãy xuất **DUY NHẤT một** code block \`shell-exec\` ở cuối phản hồi, ví dụ:

\`\`\`shell-exec
ls -la
\`\`\`

### Quy Tắc Thực Thi (Bắt Buộc)
1. **1 lượt = 1 block \`shell-exec\`**: KHÔNG xuất nhiều block \`shell-exec\` trong cùng một câu trả lời. Sau khi xuất block, DỪNG lại và chờ phản hồi \`[Local Shell Result]\` rồi mới đi bước tiếp theo.
2. **Không dùng sandbox nội bộ**: Mọi thao tác kiểm tra dự án thật đều chạy qua \`shell-exec\`. Nếu chỉ viết ví dụ minh họa cho tôi đọc tham khảo, dùng \`\`\`bash (KHÔNG dùng \`shell-exec\`).
3. **Giữ nguyên \`cwd\` theo phiên**: Thư mục làm việc được lưu xuyên suốt cuộc chat; sau khi \`cd <project>\`, các lượt sau không cần \`cd\` lại.
4. **Quy trình làm việc chuẩn**:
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
  const contextLevelSelect = document.getElementById("contextLevel");
  const outputModeSelect = document.getElementById("outputMode");
  const autoSendInput = document.getElementById("autoSend");
  const stopOnErrorInput = document.getElementById("stopOnError");
  const maxAutoRunsInput = document.getElementById("maxAutoRuns");
  const dashboardLink = document.getElementById("dashboardLink");

  serverUrlInput.value = cfg.serverUrl || DEFAULT_CONFIG.serverUrl;
  tokenInput.value = cfg.token || "";
  cwdInput.value = cfg.cwd || "";
  permissionModeSelect.value = getEffectivePermissionMode(cfg);
  contextLevelSelect.value = ["lite", "balanced", "deep"].includes(cfg.contextLevel) ? cfg.contextLevel : "balanced";
  outputModeSelect.value = ["compact", "standard", "full"].includes(cfg.outputMode) ? cfg.outputMode : "standard";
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
      contextLevel: contextLevelSelect.value,
      outputMode: outputModeSelect.value,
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
        params.set("level", contextLevelSelect.value || "balanced");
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
