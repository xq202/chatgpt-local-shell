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

  // src/extension/popup.ts
  function getErrorMessage(err, fallback = "") {
    if (err instanceof Error && err.message)
      return err.message;
    if (err && typeof err === "object" && "message" in err && typeof err.message === "string") {
      return err.message;
    }
    return fallback;
  }
  function showStatus(text, isError = false) {
    const el = document.getElementById("status");
    if (!el)
      return;
    el.textContent = text;
    el.style.color = isError ? "#f87171" : "#93c5fd";
    setTimeout(() => {
      if (el.textContent === text)
        el.textContent = "";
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
        if (badge) {
          badge.textContent = showLatency ? `Online (${latency}ms)` : `Online v${data.version || "1.0"}`;
          badge.className = "badge ok";
        }
        return data;
      }
    } catch {}
    if (badge) {
      badge.textContent = "Offline";
      badge.className = "badge err";
    }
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
    const browseCwdBtn = document.getElementById("browseCwdBtn");
    const cwdPicker = document.getElementById("cwdPicker");
    const cwdRootBtn = document.getElementById("cwdRootBtn");
    const cwdHomeBtn = document.getElementById("cwdHomeBtn");
    const cwdFsRootBtn = document.getElementById("cwdFsRootBtn");
    const cwdUpBtn = document.getElementById("cwdUpBtn");
    const cwdCloseBtn = document.getElementById("cwdCloseBtn");
    const cwdSelectBtn = document.getElementById("cwdSelectBtn");
    const cwdCurrentPath = document.getElementById("cwdCurrentPath");
    const cwdSearch = document.getElementById("cwdSearch");
    const cwdDirectoryList = document.getElementById("cwdDirectoryList");
    const cwdPickerMessage = document.getElementById("cwdPickerMessage");
    const toggleTokenBtn = document.getElementById("toggleTokenBtn");
    let allowedRoot = "";
    let homeDirectory = "";
    let filesystemRoot = "";
    let currentBrowsePath = "";
    let currentBrowseParent = null;
    let browseDirectories = [];
    let directoriesTruncated = false;
    serverUrlInput.value = cfg.serverUrl || DEFAULT_CONFIG.serverUrl;
    tokenInput.value = cfg.token || "";
    cwdInput.value = cfg.cwd || "";
    permissionModeSelect.value = getEffectivePermissionMode(cfg);
    contextLevelSelect.value = ["lite", "balanced", "deep"].includes(cfg.contextLevel) ? cfg.contextLevel : "balanced";
    outputModeSelect.value = ["compact", "standard", "full"].includes(cfg.outputMode) ? cfg.outputMode : "standard";
    autoSendInput.checked = Boolean(cfg.autoSend);
    stopOnErrorInput.checked = Boolean(cfg.stopOnError);
    maxAutoRunsInput.value = String(Number(cfg.maxAutoRuns) || 10);
    const updateDashboardLink = () => {
      const url = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      dashboardLink.href = url;
    };
    updateDashboardLink();
    serverUrlInput.addEventListener("input", updateDashboardLink);
    const refreshAllowedRoot = async (healthData = null) => {
      const health = healthData || await checkHealth(serverUrlInput.value);
      if (!health) {
        allowedRoot = "";
        return { ok: false, reason: "offline", allowedRoot: "" };
      }
      if (health.allowedRoot) {
        allowedRoot = health.allowedRoot;
        return { ok: true, allowedRoot };
      }
      const token = tokenInput.value.trim();
      if (!token) {
        allowedRoot = "";
        return { ok: false, reason: "missing-token", allowedRoot: "" };
      }
      const baseUrl = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      try {
        const res = await fetch(`${baseUrl}/info`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.status === 401 || res.status === 403) {
          allowedRoot = "";
          return { ok: false, reason: "unauthorized", allowedRoot: "" };
        }
        const info = await res.json();
        if (res.ok && info?.ok && info.allowedRoot) {
          allowedRoot = info.allowedRoot;
          return { ok: true, allowedRoot };
        }
      } catch {}
      allowedRoot = "";
      return { ok: false, reason: "unknown", allowedRoot: "" };
    };
    const initialRoot = await refreshAllowedRoot();
    if (initialRoot.ok && !cwdInput.value && initialRoot.allowedRoot) {
      cwdInput.value = initialRoot.allowedRoot;
    }
    let tokenVisible = false;
    toggleTokenBtn.addEventListener("click", () => {
      tokenVisible = !tokenVisible;
      tokenInput.type = tokenVisible ? "text" : "password";
      toggleTokenBtn.textContent = tokenVisible ? "Ẩn" : "Hiện";
    });
    document.getElementById("testBtn").addEventListener("click", async () => {
      showStatus("Đang kiểm tra kết nối...");
      const data = await checkHealth(serverUrlInput.value, true);
      if (data) {
        const rootResult = await refreshAllowedRoot(data);
        showStatus(`Kết nối thành công! Root: ${rootResult.allowedRoot || "OK"}`);
        if (!cwdInput.value && rootResult.allowedRoot) {
          cwdInput.value = rootResult.allowedRoot;
        }
      } else {
        showStatus("Không thể kết nối tới Runner Server. Hãy kiểm tra lại URL.", true);
      }
    });
    const renderDirectoryList = () => {
      const query = cwdSearch.value.trim().toLocaleLowerCase();
      const matches = browseDirectories.filter((entry) => entry.name.toLocaleLowerCase().includes(query));
      cwdDirectoryList.replaceChildren();
      if (matches.length === 0) {
        const empty = document.createElement("div");
        empty.className = "cwd-directory-empty";
        empty.textContent = query ? "Không tìm thấy thư mục phù hợp." : "Thư mục này chưa có thư mục con.";
        cwdDirectoryList.appendChild(empty);
      } else {
        for (const entry of matches) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "cwd-directory-item";
          button.title = entry.path;
          const icon = document.createElement("span");
          icon.textContent = "\uD83D\uDCC1";
          const name = document.createElement("span");
          name.className = "cwd-directory-name";
          name.textContent = entry.name;
          const arrow = document.createElement("span");
          arrow.textContent = "›";
          arrow.style.color = "#94a3b8";
          button.append(icon, name, arrow);
          button.addEventListener("click", () => loadDirectory(entry.path));
          cwdDirectoryList.appendChild(button);
        }
      }
      const countText = `${matches.length} thư mục`;
      cwdPickerMessage.textContent = countText + (directoriesTruncated ? ` · Chỉ hiển thị ${browseDirectories.length} thư mục đầu tiên.` : "");
    };
    const loadDirectory = async (targetPath) => {
      const token = tokenInput.value.trim();
      if (!token) {
        cwdPickerMessage.textContent = "Hãy nhập Bearer Token để duyệt thư mục.";
        cwdPickerMessage.style.color = "#f87171";
        return false;
      }
      cwdPickerMessage.style.color = "#94a3b8";
      cwdPickerMessage.textContent = "Đang tải danh sách thư mục...";
      cwdDirectoryList.replaceChildren();
      const baseUrl = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const params = new URLSearchParams;
      if (targetPath)
        params.set("cwd", targetPath);
      try {
        const res = await fetch(`${baseUrl}/directories?${params.toString()}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json();
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || `Không thể duyệt thư mục (${res.status})`);
        }
        currentBrowsePath = data.cwd;
        currentBrowseParent = data.parent;
        browseDirectories = Array.isArray(data.directories) ? data.directories : [];
        directoriesTruncated = Boolean(data.truncated);
        cwdCurrentPath.textContent = currentBrowsePath;
        cwdCurrentPath.title = currentBrowsePath;
        homeDirectory = data.homeDirectory || homeDirectory;
        filesystemRoot = data.filesystemRoot || filesystemRoot;
        cwdUpBtn.disabled = !currentBrowseParent;
        cwdRootBtn.disabled = !allowedRoot || currentBrowsePath === allowedRoot;
        cwdHomeBtn.disabled = !homeDirectory || currentBrowsePath === homeDirectory;
        cwdFsRootBtn.disabled = !filesystemRoot || currentBrowsePath === filesystemRoot;
        cwdSearch.value = "";
        renderDirectoryList();
        return true;
      } catch (err) {
        currentBrowsePath = "";
        currentBrowseParent = null;
        browseDirectories = [];
        cwdDirectoryList.replaceChildren();
        const empty = document.createElement("div");
        empty.className = "cwd-directory-empty";
        empty.textContent = "Không thể tải danh sách thư mục.";
        cwdDirectoryList.appendChild(empty);
        cwdPickerMessage.style.color = "#f87171";
        cwdPickerMessage.textContent = getErrorMessage(err, "Đã xảy ra lỗi.") + (allowedRoot ? " · Nhấn Root để quay về thư mục gốc." : "");
        cwdUpBtn.disabled = true;
        cwdSelectBtn.disabled = true;
        return false;
      } finally {
        if (currentBrowsePath)
          cwdSelectBtn.disabled = false;
      }
    };
    browseCwdBtn.addEventListener("click", async () => {
      if (!cwdPicker.hidden) {
        cwdPicker.hidden = true;
        return;
      }
      cwdPicker.hidden = false;
      const rootResult = await refreshAllowedRoot();
      if (!rootResult.ok) {
        cwdPickerMessage.style.color = "#f87171";
        if (rootResult.reason === "missing-token") {
          cwdPickerMessage.textContent = "Hãy nhập Bearer Token để duyệt thư mục.";
        } else if (rootResult.reason === "unauthorized") {
          cwdPickerMessage.textContent = "Bearer Token không hợp lệ.";
        } else {
          cwdPickerMessage.textContent = "Không kết nối được Runner Server.";
        }
        return;
      }
      await loadDirectory(cwdInput.value.trim() || rootResult.allowedRoot);
    });
    cwdRootBtn.addEventListener("click", () => {
      if (allowedRoot)
        loadDirectory(allowedRoot);
    });
    cwdHomeBtn.addEventListener("click", () => {
      if (homeDirectory)
        loadDirectory(homeDirectory);
    });
    cwdFsRootBtn.addEventListener("click", () => {
      if (filesystemRoot)
        loadDirectory(filesystemRoot);
    });
    cwdUpBtn.addEventListener("click", () => {
      if (currentBrowseParent)
        loadDirectory(currentBrowseParent);
    });
    cwdSearch.addEventListener("input", renderDirectoryList);
    cwdCloseBtn.addEventListener("click", () => {
      cwdPicker.hidden = true;
    });
    cwdSelectBtn.addEventListener("click", async () => {
      if (!currentBrowsePath)
        return;
      const baseUrl = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const token = tokenInput.value.trim();
      if (!token) {
        cwdPickerMessage.style.color = "#f87171";
        cwdPickerMessage.textContent = "Hãy nhập Bearer Token trước.";
        return;
      }
      cwdSelectBtn.disabled = true;
      cwdPickerMessage.style.color = "#94a3b8";
      cwdPickerMessage.textContent = "Đang đặt dự án chính...";
      try {
        const res = await fetch(`${baseUrl}/project-root`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ path: currentBrowsePath })
        });
        const data = await res.json();
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || `Không thể đổi dự án (${res.status})`);
        }
        allowedRoot = data.projectRoot || data.allowedRoot;
        cwdInput.value = allowedRoot;
        await chrome.storage.local.set({ cwd: allowedRoot });
        cwdPicker.hidden = true;
        await checkHealth(serverUrlInput.value);
        showStatus("Đã đặt dự án chính: " + allowedRoot);
      } catch (err) {
        cwdPickerMessage.style.color = "#f87171";
        cwdPickerMessage.textContent = getErrorMessage(err, "Không thể đặt dự án chính.");
      } finally {
        cwdSelectBtn.disabled = false;
      }
    });
    document.getElementById("autoCwdBtn").addEventListener("click", async () => {
      const rootResult = await refreshAllowedRoot();
      if (rootResult.ok && rootResult.allowedRoot) {
        cwdInput.value = rootResult.allowedRoot;
        showStatus("Đã chuyển CWD về thư mục gốc!");
      } else if (rootResult.reason === "missing-token") {
        showStatus("Hãy nhập Bearer Token trước.", true);
      } else if (rootResult.reason === "unauthorized") {
        showStatus("Bearer Token không hợp lệ.", true);
      } else {
        showStatus("Server offline hoặc không tìm thấy allowedRoot.", true);
      }
    });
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
        maxAutoRuns: Math.min(Math.max(Number(maxAutoRunsInput.value) || 10, 1), 50)
      };
      await chrome.storage.local.set(next);
      await checkHealth(next.serverUrl);
      showStatus("Đã lưu cấu hình thành công!");
    });
    document.getElementById("copyPromptBtn").addEventListener("click", async () => {
      let fullPrompt = SYSTEM_PROMPT;
      let withContext = false;
      const baseUrl = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      const token = tokenInput.value.trim();
      const cwd = cwdInput.value.trim();
      if (token) {
        try {
          const params = new URLSearchParams;
          if (cwd)
            params.set("cwd", cwd);
          params.set("level", contextLevelSelect.value || "balanced");
          const res = await fetch(`${baseUrl}/context?${params.toString()}`, {
            headers: { Authorization: `Bearer ${token}` }
          });
          const data = await res.json();
          if (res.ok && data?.ok && data?.formatted) {
            fullPrompt = `${SYSTEM_PROMPT}

${data.formatted}`;
            withContext = true;
          }
        } catch {}
      }
      await navigator.clipboard.writeText(fullPrompt);
      showStatus(withContext ? "Đã copy System Prompt + Ngữ cảnh dự án!" : "Đã copy System Prompt (không kèm ngữ cảnh dự án).");
    });
    document.getElementById("openDashboardBtn").addEventListener("click", () => {
      const url = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      chrome.tabs.create({ url });
    });
  });
})();
