import {
  DEFAULT_CONFIG,
  getEffectivePermissionMode,
  modeToLegacyFlags,
  SYSTEM_PROMPT,
  type ExtensionConfig,
} from "./shared/config.ts";

interface HealthResponse {
  ok?: boolean;
  version?: string;
  allowedRoot?: string;
}

interface DirectoryEntry {
  name: string;
  path: string;
}

function getErrorMessage(err: unknown, fallback = ""): string {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return fallback;
}

function showStatus(text: string, isError = false): void {
  const el = document.getElementById("status");
  if (!el) return;
  el.textContent = text;
  el.style.color = isError ? "#f87171" : "#93c5fd";
  setTimeout(() => {
    if (el.textContent === text) el.textContent = "";
  }, 2500);
}

async function checkHealth(serverUrl?: string, showLatency = false): Promise<HealthResponse | null> {
  const badge = document.getElementById("healthBadge");
  const baseUrl = (serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
  const started = Date.now();

  try {
    const res = await fetch(`${baseUrl}/health`);
    const data = (await res.json()) as HealthResponse;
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
  const cfg = (await chrome.storage.local.get(DEFAULT_CONFIG)) as ExtensionConfig;

  const serverUrlInput = document.getElementById("serverUrl") as HTMLInputElement;
  const tokenInput = document.getElementById("token") as HTMLInputElement;
  const cwdInput = document.getElementById("cwd") as HTMLInputElement;
  const permissionModeSelect = document.getElementById("permissionMode") as HTMLSelectElement;
  const contextLevelSelect = document.getElementById("contextLevel") as HTMLSelectElement;
  const outputModeSelect = document.getElementById("outputMode") as HTMLSelectElement;
  const autoSendInput = document.getElementById("autoSend") as HTMLInputElement;
  const stopOnErrorInput = document.getElementById("stopOnError") as HTMLInputElement;
  const maxAutoRunsInput = document.getElementById("maxAutoRuns") as HTMLInputElement;
  const dashboardLink = document.getElementById("dashboardLink") as HTMLAnchorElement;
  const browseCwdBtn = document.getElementById("browseCwdBtn") as HTMLButtonElement;
  const cwdPicker = document.getElementById("cwdPicker") as HTMLElement;
  const cwdRootBtn = document.getElementById("cwdRootBtn") as HTMLButtonElement;
  const cwdHomeBtn = document.getElementById("cwdHomeBtn") as HTMLButtonElement;
  const cwdFsRootBtn = document.getElementById("cwdFsRootBtn") as HTMLButtonElement;
  const cwdUpBtn = document.getElementById("cwdUpBtn") as HTMLButtonElement;
  const cwdCloseBtn = document.getElementById("cwdCloseBtn") as HTMLButtonElement;
  const cwdSelectBtn = document.getElementById("cwdSelectBtn") as HTMLButtonElement;
  const cwdCurrentPath = document.getElementById("cwdCurrentPath") as HTMLElement;
  const cwdSearch = document.getElementById("cwdSearch") as HTMLInputElement;
  const cwdDirectoryList = document.getElementById("cwdDirectoryList") as HTMLElement;
  const cwdPickerMessage = document.getElementById("cwdPickerMessage") as HTMLElement;
  const toggleTokenBtn = document.getElementById("toggleTokenBtn") as HTMLButtonElement;

  let allowedRoot = "";
  let homeDirectory = "";
  let filesystemRoot = "";
  let currentBrowsePath = "";
  let currentBrowseParent: string | null = null;
  let browseDirectories: DirectoryEntry[] = [];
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

  // Keep the current allowed root in sync with the selected Runner Server via authenticated /info.
  const refreshAllowedRoot = async (healthData: HealthResponse | null = null) => {
    const health = healthData || (await checkHealth(serverUrlInput.value));
    if (!health) {
      allowedRoot = "";
      return { ok: false as const, reason: "offline", allowedRoot: "" };
    }

    if (health.allowedRoot) {
      allowedRoot = health.allowedRoot;
      return { ok: true as const, allowedRoot };
    }

    const token = tokenInput.value.trim();
    if (!token) {
      allowedRoot = "";
      return { ok: false as const, reason: "missing-token", allowedRoot: "" };
    }

    const baseUrl = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    try {
      const res = await fetch(`${baseUrl}/info`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        allowedRoot = "";
        return { ok: false as const, reason: "unauthorized", allowedRoot: "" };
      }
      const info = await res.json();
      if (res.ok && info?.ok && info.allowedRoot) {
        allowedRoot = info.allowedRoot;
        return { ok: true as const, allowedRoot };
      }
    } catch {}

    allowedRoot = "";
    return { ok: false as const, reason: "unknown", allowedRoot: "" };
  };

  // Initial health check
  const initialRoot = await refreshAllowedRoot();
  if (initialRoot.ok && !cwdInput.value && initialRoot.allowedRoot) {
    cwdInput.value = initialRoot.allowedRoot;
  }

  // Toggle token visibility
  let tokenVisible = false;
  toggleTokenBtn.addEventListener("click", () => {
    tokenVisible = !tokenVisible;
    tokenInput.type = tokenVisible ? "text" : "password";
    toggleTokenBtn.textContent = tokenVisible ? "Ẩn" : "Hiện";
  });

  // Ping test button
  document.getElementById("testBtn")!.addEventListener("click", async () => {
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

  // Render the current directory's child folders without injecting HTML.
  const renderDirectoryList = () => {
    const query = cwdSearch.value.trim().toLocaleLowerCase();
    const matches = browseDirectories.filter((entry) =>
      entry.name.toLocaleLowerCase().includes(query)
    );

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
        icon.textContent = "📁";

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
    cwdPickerMessage.textContent =
      countText + (directoriesTruncated ? ` · Chỉ hiển thị ${browseDirectories.length} thư mục đầu tiên.` : "");
  };

  // Load and validate a directory through the authenticated local server.
  const loadDirectory = async (targetPath: string): Promise<boolean> => {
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
    const params = new URLSearchParams();
    if (targetPath) params.set("cwd", targetPath);

    try {
      const res = await fetch(`${baseUrl}/directories?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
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
    } catch (err: unknown) {
      currentBrowsePath = "";
      currentBrowseParent = null;
      browseDirectories = [];
      cwdDirectoryList.replaceChildren();

      const empty = document.createElement("div");
      empty.className = "cwd-directory-empty";
      empty.textContent = "Không thể tải danh sách thư mục.";
      cwdDirectoryList.appendChild(empty);

      cwdPickerMessage.style.color = "#f87171";
      cwdPickerMessage.textContent =
        getErrorMessage(err, "Đã xảy ra lỗi.") +
        (allowedRoot ? " · Nhấn Root để quay về thư mục gốc." : "");
      cwdUpBtn.disabled = true;
      cwdSelectBtn.disabled = true;
      return false;
    } finally {
      if (currentBrowsePath) cwdSelectBtn.disabled = false;
    }
  };

  // Toggle the folder picker and start from the current CWD.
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
    if (allowedRoot) loadDirectory(allowedRoot);
  });

  cwdHomeBtn.addEventListener("click", () => {
    if (homeDirectory) loadDirectory(homeDirectory);
  });

  cwdFsRootBtn.addEventListener("click", () => {
    if (filesystemRoot) loadDirectory(filesystemRoot);
  });

  cwdUpBtn.addEventListener("click", () => {
    if (currentBrowseParent) loadDirectory(currentBrowseParent);
  });

  cwdSearch.addEventListener("input", renderDirectoryList);

  cwdCloseBtn.addEventListener("click", () => {
    cwdPicker.hidden = true;
  });

  cwdSelectBtn.addEventListener("click", async () => {
    if (!currentBrowsePath) return;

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
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ path: currentBrowsePath }),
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
    } catch (err: unknown) {
      cwdPickerMessage.style.color = "#f87171";
      cwdPickerMessage.textContent = getErrorMessage(err, "Không thể đặt dự án chính.");
    } finally {
      cwdSelectBtn.disabled = false;
    }
  });

  // Root shortcut
  document.getElementById("autoCwdBtn")!.addEventListener("click", async () => {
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

  // Save config
  document.getElementById("saveBtn")!.addEventListener("click", async () => {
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
  document.getElementById("copyPromptBtn")!.addEventListener("click", async () => {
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
  document.getElementById("openDashboardBtn")!.addEventListener("click", () => {
    const url = (serverUrlInput.value.trim() || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    chrome.tabs.create({ url });
  });
});
