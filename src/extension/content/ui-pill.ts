import {
  DEFAULT_CONFIG,
  PERMISSION_MODES,
  STEP_BUDGET_PRESETS,
  SYSTEM_PROMPT,
  getEffectivePermissionMode,
  modeToLegacyFlags,
} from "../shared/config.ts";
import { state } from "./state.ts";
import { PLATFORM_LABEL, getSessionId } from "./platforms.ts";
import { bgFetch, cancelExecution } from "./transport.ts";
import { getConversationChars } from "./pruning.ts";

export function updateStopAllButton(): void {
  if (!state.stopAllBtn) return;
  const count = state.activeAborts.size;
  if (count > 0) {
    state.stopAllBtn.style.display = "inline-block";
    state.stopAllBtn.textContent = count > 1 ? `Stop (${count})` : "Stop";
  } else {
    state.stopAllBtn.style.display = "none";
  }
}

export async function cancelAllActiveExecutions(): Promise<void> {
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

export function updateUndoButtonUI(): void {
  if (!state.undoBtn) return;
  const count = Number(state.checkpointState?.turnCount) || 0;
  if (count > 0) {
    state.undoBtn.style.display = "";
    state.undoBtn.textContent = `Undo (${count})`;
    const files = state.checkpointState?.latestTurn?.files || [];
    state.undoBtn.title = files.length
      ? `Hoàn tác lượt sửa gần nhất (${files.join(", ")})`
      : `Hoàn tác Turn Checkpoint gần nhất (${count} lượt có thể hoàn tác)`;
  } else {
    state.undoBtn.style.display = "none";
  }
}

export function updatePillUI(): void {
  const mode = getEffectivePermissionMode(state.config);
  const maxRuns = Math.min(Math.max(Number(state.config.maxAutoRuns) || 10, 1), 50);

  if (state.pillDot) {
    state.pillDot.className = state.isOnline ? "cls-dot ok" : "cls-dot";
    state.pillDot.title = state.isOnline ? "Local Runner: Online" : "Local Runner: Offline";
  }
  if (state.rootDirBtn) {
    const effectiveRoot = (state.config.cwd || state.serverAllowedRoot || "").trim();
    const shortName = effectiveRoot
      ? effectiveRoot.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || effectiveRoot
      : "Root";
    state.rootDirBtn.textContent = `📁 ${shortName}`;
    state.rootDirBtn.title = effectiveRoot
      ? `Thư mục gốc làm việc: ${effectiveRoot} (Bấm để đổi)`
      : "Cấu hình thư mục gốc làm việc (CWD)";
  }
  if (state.modeSelectEl) {
    state.modeSelectEl.value = mode;
    state.modeSelectEl.className = `cls-pill-select mode-${mode}`;
    const descMap: Record<string, string> = {
      "read-only": "Read-Only: Chỉ tự chạy lệnh đọc (read, outline, search, git status)",
      "auto-edit": "Auto-Edit: Tự sửa file (cls-file) & chạy test/typecheck; hỏi xác nhận lệnh shell khác",
      "full-auto": "Full-Auto: Tự chạy mọi lệnh trong ALLOWED_ROOT",
      off: "Manual: Tắt tự động chạy, bấm Run thủ công cho mọi lệnh",
    };
    state.modeSelectEl.title = descMap[mode] || "Chọn chế độ quyền tự hành";
  }
  if (state.stepBudgetBtn) {
    state.stepBudgetBtn.textContent = `Step ${state.consecutiveAutoRuns}/${maxRuns}`;
    state.stepBudgetBtn.className =
      state.consecutiveAutoRuns >= maxRuns ? "cls-pill-btn danger" : "cls-pill-btn";
    state.stepBudgetBtn.title = `Giới hạn bước tự hành liên tiếp: ${state.consecutiveAutoRuns}/${maxRuns}. Bấm để đổi ngưỡng (${STEP_BUDGET_PRESETS.join("/")}) hoặc reset bộ đếm.`;
  }
  if (state.autoStatusEl && !state.lastAutoStatus) {
    state.autoStatusEl.textContent = mode === "off" ? "Manual" : "Ready";
  }
  updateUndoButtonUI();
}

export async function refreshCheckpointStatus(): Promise<void> {
  if (!state.config.token || !state.isOnline) {
    state.checkpointState = { turnCount: 0, fileCount: 0, latestTurn: null };
    updateUndoButtonUI();
    return;
  }
  try {
    const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    const sessionId = getSessionId();
    if (!sessionId) return;
    const res = await bgFetch(
      `${baseUrl}/checkpoint?sessionId=${encodeURIComponent(sessionId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${state.config.token}`,
          "X-Session-Id": sessionId,
        },
      }
    );
    if (res.ok && res.data?.ok) {
      state.checkpointState = {
        turnCount: Number(res.data.turnCount) || 0,
        fileCount: Number(res.data.fileCount) || 0,
        latestTurn: res.data.latestTurn || null,
      };
    }
  } catch {}
  updateUndoButtonUI();
}

export async function rollbackLastCheckpoint(): Promise<void> {
  if (!state.config.token || !state.isOnline || !state.undoBtn) return;
  const files = state.checkpointState?.latestTurn?.files || [];
  const fileNote = files.length ? `\nCác file sẽ hoàn tác: ${files.join(", ")}` : "";
  if (!confirm(`Hoàn tác Turn Checkpoint gần nhất?${fileNote}`)) return;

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
        "X-Session-Id": sessionId,
      },
      body: JSON.stringify({ sessionId, scope: "last" }),
    });
    if (res.ok && res.data?.ok) {
      setAutoStatus("Rolled back", "Đã hoàn tác Turn Checkpoint gần nhất.");
    } else {
      setAutoStatus("Undo failed", res.data?.error || "Không thể hoàn tác.");
    }
  } catch (err: unknown) {
    setAutoStatus("Undo failed", err instanceof Error ? err.message : String(err));
  } finally {
    state.undoBtn.disabled = false;
    state.undoBtn.textContent = prevText;
    await refreshCheckpointStatus();
  }
}

export function updateContextStats(chars: number, isFullConversation = false): void {
  if (!state.ctxStatsEl) return;
  const n = Number(chars) || 0;
  let nextText = "Ctx 0k";
  let nextTitle = `Tổng dung lượng đoạn chat trên ${PLATFORM_LABEL}: 0k tokens.`;
  if (n > 0) {
    const tokens = Math.ceil(n / 4);
    const kTokens = Math.max(0.1, Math.round((tokens / 1000) * 10) / 10);
    const kLabel = `${kTokens.toFixed(1).replace(/\.0$/, "")}k`;
    nextText = `Ctx ~${kLabel}`;
    nextTitle = isFullConversation
      ? `Ước tính toàn bộ đoạn chat hiện tại trên ${PLATFORM_LABEL}: ~${n.toLocaleString()} ký tự (~${kLabel} / ${tokens.toLocaleString()} tokens).`
      : `Extension vừa xử lý ~${n.toLocaleString()} ký tự (~${kLabel} / ${tokens.toLocaleString()} tokens).`;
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

export function refreshConversationContextStats(extraChars = 0, force = false): void {
  if (extraChars > 0) {
    state.lastLocalActivityChars = extraChars;
    force = true;
  }
  const now = Date.now();
  if (!force && now - state.lastContextRefreshAt < 2500) return;
  state.lastContextRefreshAt = now;

  const convChars = getConversationChars();
  const totalChars = convChars > 0 ? convChars : state.lastLocalActivityChars;
  updateContextStats(totalChars, convChars > 0);
}

export function setAutoStatus(statusState: string, detail = ""): void {
  const key = `${statusState}|${detail}`;
  if (state.lastAutoStatus === key) return;
  state.lastAutoStatus = key;

  if (state.autoStatusEl) {
    state.autoStatusEl.textContent = statusState;
    state.autoStatusEl.title = detail || statusState;
  }
}

export async function checkHealth(): Promise<void> {
  try {
    const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
    const res = await bgFetch(`${baseUrl}/health`);
    state.isOnline = Boolean(res.ok && res.data?.ok);
    if (state.isOnline && state.config.token) {
      const infoRes = await bgFetch(`${baseUrl}/info`, {
        method: "GET",
        headers: { Authorization: `Bearer ${state.config.token}` },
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

export function makeDraggable(el: HTMLElement): void {
  let isDragging = false;
  let startX = 0;
  let startY = 0;
  let initialLeft = 0;
  let initialTop = 0;

  el.addEventListener("mousedown", (e) => {
    const target = e.target as Element | null;
    if (target?.closest("button, select, option, input, .cls-root-popover")) return;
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
    if (!isDragging) return;
    isDragging = false;
    const left = parseFloat(el.style.left);
    const top = parseFloat(el.style.top);
    if (Number.isFinite(left) && Number.isFinite(top)) {
      chrome.storage.local.set({ pillPosition: { left, top } });
    }
  });
}

export function createFloatingPill(): void {
  if (document.getElementById("cls-floating-pill")) return;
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
    const presetIdx = STEP_BUDGET_PRESETS.indexOf(
      currentMax as (typeof STEP_BUDGET_PRESETS)[number]
    );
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
        const params = new URLSearchParams();
        if (sessionId) params.set("sessionId", sessionId);
        if (state.config.cwd) params.set("cwd", state.config.cwd);
        params.set("level", state.config.contextLevel || "balanced");
        const res = await bgFetch(`${baseUrl}/context?${params.toString()}`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${state.config.token}`,
            "X-Session-Id": sessionId,
          },
        });
        if (res.ok && res.data?.ok && res.data?.formatted) {
          fullPrompt = `${SYSTEM_PROMPT}\n\n${res.data.formatted}`;
          withContext = true;
        }
      }
    } catch {}
    await navigator.clipboard.writeText(fullPrompt);
    updateContextStats(fullPrompt.length);
    copyBtn.textContent = withContext ? "Copied +Ctx!" : "Copied!";
    setTimeout(() => (copyBtn.textContent = "Prompt"), 1600);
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
        <span>📦 Session Handover</span>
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

  const handoverTaskInput = handoverPopoverEl.querySelector('[data-role="task"]') as HTMLInputElement;
  const handoverNextInput = handoverPopoverEl.querySelector('[data-role="next-steps"]') as HTMLTextAreaElement;
  const handoverMsg = handoverPopoverEl.querySelector('[data-role="msg"]') as HTMLElement;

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
    const nextSteps = handoverNextInput.value
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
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
          "X-Session-Id": sessionId,
        },
        body: JSON.stringify({
          sessionId,
          cwd: state.config.cwd || undefined,
          task: task || undefined,
          nextSteps: nextSteps.length ? nextSteps : undefined,
        }),
      });
      if (!res.ok || !res.data?.ok) {
        handoverMsg.textContent = res.data?.error || `Lỗi ${res.status}`;
        return;
      }
      await navigator.clipboard.writeText(res.data.handoverPrompt || "");
      const tokens =
        res.data.estimatedTokens || Math.ceil((res.data.handoverPrompt || "").length / 4);
      handoverMsg.textContent = `Đã copy (~${tokens} tokens). Dán vào chat mới.`;
      setTimeout(() => handoverPopoverEl.classList.remove("open"), 1500);
    } catch (err: unknown) {
      handoverMsg.textContent = `Lỗi: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  handoverPopoverEl.querySelector('[data-action="close"]')!.addEventListener("click", () => {
    handoverPopoverEl.classList.remove("open");
  });
  handoverPopoverEl.querySelector('[data-action="cancel"]')!.addEventListener("click", () => {
    handoverPopoverEl.classList.remove("open");
  });
  handoverPopoverEl.querySelector('[data-action="generate"]')!.addEventListener("click", () => {
    generateHandover();
  });
  handoverNextInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") handoverPopoverEl.classList.remove("open");
  });
  handoverBtn.addEventListener("click", () => {
    if (handoverPopoverEl.classList.contains("open")) {
      handoverPopoverEl.classList.remove("open");
    } else {
      openHandoverPopover();
    }
  });
  document.addEventListener("mousedown", (e) => {
    const target = e.target as Node | null;
    if (
      handoverPopoverEl.classList.contains("open") &&
      target &&
      !handoverPopoverEl.contains(target) &&
      !handoverBtn.contains(target)
    ) {
      handoverPopoverEl.classList.remove("open");
    }
  });

  const rootDirBtn = document.createElement("button");
  rootDirBtn.type = "button";
  rootDirBtn.className = "cls-pill-btn cls-pill-root-btn";
  rootDirBtn.textContent = "📁 Root";
  state.rootDirBtn = rootDirBtn;

  const rootPopoverEl = document.createElement("div");
  rootPopoverEl.className = "cls-root-popover";
  rootPopoverEl.innerHTML = `
      <div class="cls-root-popover-header">
        <span>📁 Thư mục gốc (Working Directory)</span>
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

  const serverRootLabel = rootPopoverEl.querySelector('[data-role="server-root"]') as HTMLElement;
  const subdirSelect = rootPopoverEl.querySelector('[data-role="subdir-select"]') as HTMLSelectElement;
  const cwdInput = rootPopoverEl.querySelector('[data-role="cwd-input"]') as HTMLInputElement;
  const popoverMsg = rootPopoverEl.querySelector('[data-role="msg"]') as HTMLElement;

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
    serverRootLabel.textContent = state.serverAllowedRoot
      ? `Server Allowed Root: ${state.serverAllowedRoot}`
      : "Server Allowed Root: (chưa kết nối)";
    subdirSelect.style.display = "none";
    rootPopoverEl.classList.add("open");
    positionRootPopover();
    cwdInput.focus();

    try {
      const baseUrl = (state.config.serverUrl || DEFAULT_CONFIG.serverUrl).replace(/\/$/, "");
      if (state.config.token) {
        const infoRes = await bgFetch(`${baseUrl}/info`, {
          method: "GET",
          headers: { Authorization: `Bearer ${state.config.token}` },
        });
        const subdirs = Array.isArray(infoRes.data?.subdirs) ? (infoRes.data.subdirs as string[]) : [];
        if (infoRes.ok && infoRes.data?.allowedRoot) {
          state.serverAllowedRoot = infoRes.data.allowedRoot;
          serverRootLabel.textContent = `Server Allowed Root: ${state.serverAllowedRoot}`;
          if (!cwdInput.value) cwdInput.value = state.serverAllowedRoot;
          updatePillUI();
          subdirSelect.innerHTML = "";
          const rootOpt = document.createElement("option");
          rootOpt.value = infoRes.data.allowedRoot;
          rootOpt.textContent = `📂 ${infoRes.data.allowedRoot} (Root)`;
          subdirSelect.appendChild(rootOpt);
          for (const dir of subdirs) {
            const opt = document.createElement("option");
            opt.value = dir;
            const name = dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || dir;
            opt.textContent = `📁 ${name}`;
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

  async function applyRootCwd(nextCwd: string) {
    const trimmed = (nextCwd || "").trim();
    await chrome.storage.local.set({ cwd: trimmed });
    state.config.cwd = trimmed;
    state.pendingSessionReset = true;
    updatePillUI();
    popoverMsg.textContent = trimmed
      ? `Đã đặt thư mục: ${trimmed}`
      : "Đã đặt về mặc định của Server.";
    setTimeout(() => {
      rootPopoverEl.classList.remove("open");
    }, 650);
  }

  rootPopoverEl.querySelector('[data-action="close"]')!.addEventListener("click", () => {
    rootPopoverEl.classList.remove("open");
  });
  rootPopoverEl.querySelector('[data-action="server-default"]')!.addEventListener("click", () => {
    cwdInput.value = state.serverAllowedRoot || "";
    applyRootCwd("");
  });
  rootPopoverEl.querySelector('[data-action="save"]')!.addEventListener("click", () => {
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
    const target = e.target as Node | null;
    if (
      rootPopoverEl.classList.contains("open") &&
      target &&
      !rootPopoverEl.contains(target) &&
      !rootDirBtn.contains(target)
    ) {
      rootPopoverEl.classList.remove("open");
    }
  });

  const togglePillBtn = document.createElement("button");
  togglePillBtn.type = "button";
  togglePillBtn.className = "cls-pill-toggle-btn";

  function applyPillCollapsedState(collapsed: boolean) {
    state.config.pillCollapsed = Boolean(collapsed);
    pill.classList.toggle("collapsed", state.config.pillCollapsed);
    togglePillBtn.textContent = state.config.pillCollapsed ? "▸" : "▾";
    togglePillBtn.title = state.config.pillCollapsed
      ? "Mở rộng thanh công cụ Local Shell"
      : "Thu gọn thanh công cụ Local Shell";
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

  if (
    state.config.pillPosition &&
    typeof state.config.pillPosition.left === "number" &&
    typeof state.config.pillPosition.top === "number"
  ) {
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
