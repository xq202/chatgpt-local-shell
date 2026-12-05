import * as path from "node:path";
import * as crypto from "node:crypto";
import {
  DEFAULT_TIMEOUT_MS,
  getAllowedRoot,
  MAX_TIMEOUT_MS,
  PROJECT_DIR,
  resolveShellBinary,
} from "../config.ts";
import { checkInteractiveCommand, isCommandDangerous } from "../guards.ts";
import {
  normalizeOutputMode,
  OUTPUT_MODE_LIMITS,
  type OutputMode,
  truncateOutput,
} from "../output.ts";
import { resolveSafeCwd } from "../security.ts";
import {
  activeProcesses,
  getSession,
  recordExecution,
  sanitizeSessionId,
  SESSION_CWD_MARKER_PREFIX,
  sessions,
  setSessionCwd,
} from "../sessions.ts";

const pendingKillTimers = new Map<string, ReturnType<typeof setTimeout>>();

function clearExecutionTimers(executionId: string, mainTimer: ReturnType<typeof setTimeout>): void {
  clearTimeout(mainTimer);
  const entry = activeProcesses.get(executionId);
  if (entry?.killTimer) clearTimeout(entry.killTimer);
  const pendingKill = pendingKillTimers.get(executionId);
  if (pendingKill) {
    clearTimeout(pendingKill);
    pendingKillTimers.delete(executionId);
  }
}

export async function handleCancelRequest(
  req: Request,
  headers: Record<string, string>
): Promise<Response> {
  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return Response.json(
      { ok: false, error: "Unsupported Media Type: expected application/json" },
      { status: 415, headers }
    );
  }

  let body: { executionId?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400, headers });
  }

  const executionId = body.executionId;
  if (!executionId || !activeProcesses.has(executionId)) {
    return Response.json(
      { ok: false, error: "Process not found or already completed" },
      { status: 404, headers }
    );
  }

  const active = activeProcesses.get(executionId)!;
  try {
    clearTimeout(active.timer);
    try {
      if (active.proc.pid && process.platform !== "win32") {
        process.kill(-active.proc.pid, "SIGTERM");
      } else {
        active.proc.kill("SIGTERM");
      }
    } catch {
      active.proc.kill("SIGTERM");
    }
    const killTimer = setTimeout(() => {
      pendingKillTimers.delete(executionId);
      try {
        if (active.proc.pid && process.platform !== "win32") {
          process.kill(-active.proc.pid, "SIGKILL");
        } else {
          active.proc.kill("SIGKILL");
        }
      } catch {}
    }, 1500);
    killTimer.unref?.();
    active.killTimer = killTimer;
    pendingKillTimers.set(executionId, killTimer);
  } catch (err: any) {
    return Response.json({ ok: false, error: err.message }, { status: 500, headers });
  }

  activeProcesses.delete(executionId);
  return Response.json({ ok: true, cancelled: true, executionId }, { headers });
}

export async function handleExecRequest(
  req: Request,
  headers: Record<string, string>
): Promise<Response> {
  const contentType = (req.headers.get("content-type") || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return Response.json(
      { ok: false, error: "Unsupported Media Type: expected application/json" },
      { status: 415, headers }
    );
  }

  let body: {
    command?: string;
    cwd?: string;
    initialCwd?: string;
    timeoutMs?: number;
    force?: boolean;
    executionId?: string;
    sessionId?: string;
    resetSession?: boolean;
    outputMode?: OutputMode;
  };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400, headers });
  }

  const command = typeof body.command === "string" ? body.command.trim() : "";
  if (!command) {
    return Response.json({ ok: false, error: "Missing command" }, { status: 400, headers });
  }

  // Safety check
  if (!body.force && isCommandDangerous(command)) {
    return Response.json(
      {
        ok: false,
        error: "Command blocked by security guardrails (potentially destructive). Use force: true to override.",
        isDangerous: true,
      },
      { status: 403, headers }
    );
  }

  // Interactive TTY Guard check (prevents commands from hanging on stdin prompts)
  if (!body.force) {
    const ttyCheck = checkInteractiveCommand(command);
    if (ttyCheck.blocked) {
      return Response.json(
        {
          ok: false,
          error: `[Interactive TTY Guard] ${ttyCheck.reason}${ttyCheck.suggestion ? `\nGợi ý: ${ttyCheck.suggestion}` : ""}`,
          isInteractiveBlocked: true,
          guardRule: ttyCheck.rule,
          suggestion: ttyCheck.suggestion,
        },
        { status: 422, headers }
      );
    }
  }

  const sessionId = sanitizeSessionId(
    body.sessionId || req.headers.get("x-session-id")
  );
  if (sessionId && body.resetSession) {
    sessions.delete(sessionId);
  }
  const existingSession = sessionId ? getSession(sessionId) : null;

  let safeCwd: string;
  try {
    const requestedOrSessionCwd = body.cwd?.trim()
      ? body.cwd.trim()
      : existingSession?.cwd || body.initialCwd?.trim();
    safeCwd = resolveSafeCwd(requestedOrSessionCwd);
  } catch (err: any) {
    return Response.json({ ok: false, error: err?.message || "Invalid cwd" }, { status: 400, headers });
  }

  const timeoutMs = Math.min(
    Math.max(Number(body.timeoutMs) || DEFAULT_TIMEOUT_MS, 1000),
    MAX_TIMEOUT_MS
  );
  const outputMode = normalizeOutputMode(
    body.outputMode || req.headers.get("x-output-mode")
  );
  const maxOutputChars = OUTPUT_MODE_LIMITS[outputMode];

  const executionId = body.executionId || crypto.randomUUID();
  const started = Date.now();

  // Determine shell binary (cross-platform: Linux, macOS, Windows Git Bash)
  const shellBin = resolveShellBinary();
  const scriptsDir = path.join(PROJECT_DIR, "scripts");
  const clsFileScript = path.join(scriptsDir, "cls-file").replace(/\\/g, "/");
  const bunBin = (process.execPath || "bun").replace(/\\/g, "/");
  const currentPath = process.env.PATH || "";
  const nextPath = currentPath.includes(scriptsDir)
    ? currentPath
    : `${scriptsDir}${path.delimiter}${currentPath}`;

  // Auto-inject cls-file shell function so it works zero-setup on Linux, macOS & Windows
  const clsFileFn = `cls-file() { "${bunBin}" "${clsFileScript}" "$@"; }; export -f cls-file 2>/dev/null || true`;
  const commandWithHelpers = `${clsFileFn}\n${command}`;

  const cwdMarker = `${SESSION_CWD_MARKER_PREFIX}${executionId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const pwdExpr = process.platform === "win32" ? "$(pwd -W 2>/dev/null || pwd)" : "$PWD";
  const wrappedCommand = sessionId
    ? `${commandWithHelpers}\n__cls_ec=$?\nprintf '\\n${cwdMarker}:%s\\n' "${pwdExpr}"\nexit $__cls_ec`
    : commandWithHelpers;

  const { SHELL_RUNNER_TOKEN: _strippedToken, CLS_STATE_DIR: _strippedStateDir, ...childBaseEnv } =
    process.env;

  const proc = Bun.spawn([shellBin, "-lc", wrappedCommand], {
    cwd: safeCwd,
    detached: process.platform !== "win32",
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...childBaseEnv,
      PATH: nextPath,
      ALLOWED_ROOT: getAllowedRoot(),
      CLS_SESSION_ID: sessionId || "",
      CLS_EXECUTION_ID: executionId,
      CI: "true",
      DEBIAN_FRONTEND: "noninteractive",
      GIT_TERMINAL_PROMPT: "0",
      PAGER: "cat",
      GIT_PAGER: "cat",
    },
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      if (proc.pid && process.platform !== "win32") {
        process.kill(-proc.pid, "SIGKILL");
      } else {
        proc.kill("SIGKILL");
      }
    } catch {
      try { proc.kill("SIGKILL"); } catch {}
    }
  }, timeoutMs);

  activeProcesses.set(executionId, {
    id: executionId,
    command,
    cwd: safeCwd,
    startedAt: started,
    proc,
    timer,
  });

  try {
    const [stdoutRawWithMarker, stderrRaw, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);

    clearExecutionTimers(executionId, timer);
    activeProcesses.delete(executionId);

    let stdoutRaw = stdoutRawWithMarker;
    let finalCwd = safeCwd;

    if (sessionId) {
      const markerNeedle = `\n${cwdMarker}:`;
      const markerIdx = stdoutRawWithMarker.lastIndexOf(markerNeedle);
      if (markerIdx !== -1) {
        stdoutRaw = stdoutRawWithMarker.slice(0, markerIdx);
        const rawReportedCwd = stdoutRawWithMarker
          .slice(markerIdx + markerNeedle.length)
          .trim();
        try {
          finalCwd = resolveSafeCwd(rawReportedCwd);
        } catch {
          finalCwd = safeCwd;
        }
      }
      setSessionCwd(sessionId, finalCwd);
    }

    const durationMs = Date.now() - started;
    const ok = !timedOut && exitCode === 0;

    recordExecution({
      id: executionId,
      sessionId: sessionId || undefined,
      command: command.length > 80 ? command.slice(0, 77) + "..." : command,
      cwd: finalCwd,
      exitCode: timedOut ? -1 : exitCode,
      durationMs,
      timestamp: new Date().toLocaleTimeString(),
      ok,
    });

    return Response.json(
      {
        ok,
        executionId,
        sessionId: sessionId || undefined,
        outputMode,
        exitCode: timedOut ? -1 : exitCode,
        timedOut,
        cwd: finalCwd,
        durationMs,
        stdout: truncateOutput(stdoutRaw, maxOutputChars, { executionId, stream: "stdout" }),
        stderr: truncateOutput(stderrRaw, maxOutputChars, { executionId, stream: "stderr" }),
      },
      {
        headers: {
          ...headers,
          "X-Execution-Id": executionId,
        },
      }
    );
  } catch (err: any) {
    clearExecutionTimers(executionId, timer);
    activeProcesses.delete(executionId);
    return Response.json(
      {
        ok: false,
        executionId,
        error: err?.message || "Execution failed",
        durationMs: Date.now() - started,
      },
      { status: 500, headers }
    );
  }
}
