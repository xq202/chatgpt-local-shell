import { DEFAULT_CONFIG, modeToLegacyFlags } from "../shared/config.ts";
import { isAutoModeActive, state } from "./state.ts";
import { PLATFORM_LABEL, getSessionId } from "./platforms.ts";
import { classifyCommandTier } from "./permissions.ts";
import {
  SUPPORTED_LANGS,
  detectLang,
  extractCodeText,
  getCodeBlockHost,
  getCodeElement,
} from "./code-detect.ts";
import { insertTextAndSend } from "./composer.ts";
import { bgFetch, cancelExecution } from "./transport.ts";
import {
  refreshCheckpointStatus,
  setAutoStatus,
  updateContextStats,
  updateStopAllButton,
} from "./ui-pill.ts";

export { bgFetch, cancelExecution };

export function getOrCreateOutputElements(preEl: HTMLElement): {
  wrapper: HTMLElement;
  headerInfo: HTMLElement;
  preText: HTMLPreElement;
} {
  const hostEl = getCodeBlockHost(preEl) || preEl;
  let wrapper = hostEl.nextElementSibling?.classList?.contains("cls-output-wrapper")
    ? (hostEl.nextElementSibling as HTMLElement)
    : hostEl.parentElement?.querySelector<HTMLElement>(
        ":scope > .cls-output-wrapper[data-for-pre='1']"
      );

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

    wrapper.appendChild(header);
    wrapper.appendChild(preText);
    hostEl.insertAdjacentElement("afterend", wrapper);
  }

  return {
    wrapper,
    headerInfo: wrapper.querySelector(".cls-output-info") as HTMLElement,
    preText: wrapper.querySelector(".cls-output") as HTMLPreElement,
  };
}

export async function executeBlock(
  preEl: HTMLElement,
  codeEl: HTMLElement,
  barBtn: HTMLButtonElement | null,
  source: "manual" | "auto" = "manual"
): Promise<boolean> {
  if (!preEl || !codeEl || preEl.dataset.clsExecuting === "1") return false;

  const command = extractCodeText(preEl, codeEl).trim();
  if (!command) return false;

  if (source === "auto") {
    if (preEl.dataset.clsAutoRunState) return false;
    preEl.dataset.clsAutoRunState = "running";
  } else if (!preEl.dataset.clsAutoRunState) {
    preEl.dataset.clsAutoRunState = "manual";
  }

  if (!state.config.token) {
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
  state.activeAborts.set(executionId, abortCtrl);
  updateStopAllButton();

  const barRight = barBtn?.parentElement;
  let cancelBtn: HTMLButtonElement | null = null;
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
  preText.textContent = `$ ${command}\nExecuting on local runner...`;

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
        "X-Session-Id": sessionId,
      },
      body: JSON.stringify({
        command,
        initialCwd: state.config.cwd || undefined,
        sessionId,
        resetSession: shouldReset || undefined,
        executionId,
        outputMode: state.config.outputMode || "standard",
      }),
      signal: abortCtrl.signal,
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
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      headerInfo.textContent = "Cancelled by user";
      preText.textContent += "\n\n[Execution cancelled by user]";
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      headerInfo.textContent = "Connection failed";
      preText.textContent = `Connection failed: ${msg}\nKiểm tra lại Server tại ${state.config.serverUrl}`;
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

export function attachToPre(preEl: HTMLElement, isInitialScan: boolean): void {
  if (
    !preEl ||
    preEl.classList.contains("cls-output") ||
    preEl.closest(
      ".cls-output, .cls-bar, #cls-floating-pill, .cls-output-wrapper, .thinking-chain-container, .ds-think-content, [class*='think-content'], [class*='thinking-content'], [class*='reasoning-content']"
    )
  ) {
    return;
  }
  if (preEl.dataset.clsAttached === "1" || preEl.closest("[data-cls-attached='1']")) return;

  const codeEl = getCodeElement(preEl);
  const cmdText = extractCodeText(preEl, codeEl).trim();
  if (!codeEl || !cmdText) return;

  const lang = detectLang(preEl, codeEl);
  if (!SUPPORTED_LANGS.has(lang)) return;

  preEl.dataset.clsAttached = "1";
  if (isInitialScan) preEl.dataset.clsAutoRan = "1";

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
