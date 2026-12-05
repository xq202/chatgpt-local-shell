import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  AUTH_TOKEN,
  getAllowedRoot,
  persistProjectRoot,
  PORT,
  setAllowedRoot,
  VERSION,
} from "./config.ts";
import {
  buildHandoverPrompt,
  buildHandoverState,
  buildProjectContextBlock,
  getHandoverFilePath,
  normalizeContextLevel,
  readHandoverState,
} from "./context.ts";
import { getDashboardHtml } from "./dashboard.ts";
import { handleCheckpointRequest } from "./routes/checkpoint.ts";
import { handleCancelRequest, handleExecRequest } from "./routes/exec.ts";
import {
  corsHeaders,
  resolveBrowsableDirectory,
  resolveNewProjectRoot,
  resolveSafeCwd,
  timingSafeEqualStr,
} from "./security.ts";
import {
  activeProcesses,
  getSession,
  recentExecutions,
  sanitizeSessionId,
  sessions,
} from "./sessions.ts";

export async function handleRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const headers = corsHeaders(req);

  // Preflight CORS
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers });
  }

  // Dashboard root page (never attach CORS headers to HTML containing AUTH_TOKEN)
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
    return new Response(getDashboardHtml(), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  }

  // Health check endpoint (public - avoid exposing host filesystem paths)
  if (req.method === "GET" && url.pathname === "/health") {
    return Response.json(
      {
        ok: true,
        version: VERSION,
        port: PORT,
        activeProcesses: activeProcesses.size,
        uptime: Math.floor(process.uptime()),
        platform: process.platform,
      },
      { headers }
    );
  }

  // Authenticated endpoints below
  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token || !timingSafeEqualStr(token, AUTH_TOKEN)) {
    return Response.json(
      { ok: false, error: "Unauthorized: invalid or missing Bearer token" },
      { status: 401, headers }
    );
  }

  // Change and persist the active main project directory.
  if (req.method === "POST" && url.pathname === "/project-root") {
    if (activeProcesses.size > 0) {
      return Response.json(
        { ok: false, error: "Không thể đổi dự án khi vẫn còn lệnh đang chạy." },
        { status: 409, headers }
      );
    }

    let body: { path?: string } = {};
    try {
      body = await req.json();
    } catch {
      return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400, headers });
    }

    try {
      const nextRoot = resolveNewProjectRoot(body.path || "");
      persistProjectRoot(nextRoot);

      if (nextRoot !== getAllowedRoot()) {
        setAllowedRoot(nextRoot);
        sessions.clear();
      }

      const activeRoot = getAllowedRoot();
      return Response.json(
        { ok: true, projectRoot: activeRoot, allowedRoot: activeRoot },
        { headers }
      );
    } catch (err: any) {
      return Response.json(
        { ok: false, error: err?.message || "Cannot use this project directory" },
        { status: 403, headers }
      );
    }
  }

  // System info & allowed directories list
  if (req.method === "GET" && url.pathname === "/info") {
    const allowedRoot = getAllowedRoot();
    let subdirs: string[] = [];
    try {
      subdirs = fs
        .readdirSync(allowedRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith("."))
        .map((d) => path.join(allowedRoot, d.name))
        .slice(0, 30);
    } catch {}

    return Response.json(
      {
        ok: true,
        version: VERSION,
        allowedRoot,
        user: os.userInfo().username,
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        subdirs,
        activeTasks: activeProcesses.size,
        activeSessions: sessions.size,
      },
      { headers }
    );
  }

  // Browse any directory readable by the OS account running this local server.
  if (req.method === "GET" && url.pathname === "/directories") {
    let targetDir: string;
    try {
      targetDir = resolveBrowsableDirectory(url.searchParams.get("cwd") || undefined);
    } catch (err: any) {
      return Response.json(
        { ok: false, error: err?.message || "Invalid or inaccessible directory" },
        { status: 403, headers }
      );
    }

    let entries: fs.Dirent[];
    try {
      entries = fs
        .readdirSync(targetDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .filter((entry) => {
          try {
            fs.accessSync(path.join(targetDir, entry.name), fs.constants.R_OK | fs.constants.X_OK);
            return true;
          } catch {
            return false;
          }
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return Response.json(
        { ok: false, error: "Cannot read this directory" },
        { status: 403, headers }
      );
    }

    const allowedRoot = getAllowedRoot();
    const filesystemRoot = path.parse(targetDir).root;
    const isFilesystemRoot = targetDir === filesystemRoot;
    const limit = 250;
    return Response.json(
      {
        ok: true,
        cwd: targetDir,
        parent: isFilesystemRoot ? null : path.dirname(targetDir),
        isRoot: targetDir === allowedRoot,
        isFilesystemRoot,
        projectRoot: allowedRoot,
        homeDirectory: os.homedir(),
        filesystemRoot,
        directories: entries.slice(0, limit).map((entry) => ({
          name: entry.name,
          path: path.join(targetDir, entry.name),
        })),
        truncated: entries.length > limit,
      },
      { headers }
    );
  }

  // Project context snapshot for System Prompt injection (supports level=lite|balanced|deep)
  if (req.method === "GET" && url.pathname === "/context") {
    const sessionId = sanitizeSessionId(
      url.searchParams.get("sessionId") || req.headers.get("x-session-id")
    );
    const session = sessionId ? getSession(sessionId) : null;
    const requestedCwd = url.searchParams.get("cwd")?.trim() || session?.cwd;
    const level = normalizeContextLevel(url.searchParams.get("level"));
    let targetDir: string;
    try {
      targetDir = resolveSafeCwd(requestedCwd);
    } catch (err: any) {
      return Response.json({ ok: false, error: err.message }, { status: 403, headers });
    }
    const ctx = buildProjectContextBlock(targetDir, { level, sessionId: sessionId || undefined });
    return Response.json({ ok: true, ...ctx }, { headers });
  }

  // Session Handover / Context Compaction endpoint
  if (url.pathname === "/handover") {
    const querySessionId = sanitizeSessionId(
      url.searchParams.get("sessionId") || req.headers.get("x-session-id")
    );

    if (req.method === "GET") {
      const session = querySessionId ? getSession(querySessionId) : null;
      const requestedCwd = url.searchParams.get("cwd")?.trim() || session?.cwd;
      let targetDir: string;
      try {
        targetDir = resolveSafeCwd(requestedCwd);
      } catch (err: any) {
        return Response.json({ ok: false, error: err.message }, { status: 403, headers });
      }
      const state = readHandoverState(targetDir);
      if (!state) {
        return Response.json({ ok: true, exists: false, cwd: targetDir, handover: null }, { headers });
      }
      const prompt = buildHandoverPrompt(state);
      return Response.json(
        {
          ok: true,
          exists: true,
          cwd: targetDir,
          handover: state,
          handoverPrompt: prompt,
          estimatedTokens: Math.ceil(prompt.length / 4),
        },
        { headers }
      );
    }

    if (req.method === "POST") {
      let body: {
        sessionId?: string;
        cwd?: string;
        task?: string;
        summary?: string;
        nextSteps?: string[];
      } = {};
      try {
        body = await req.json();
      } catch {}

      const sessionId = sanitizeSessionId(body.sessionId || querySessionId);
      const session = sessionId ? getSession(sessionId) : null;
      const requestedCwd = body.cwd?.trim() || session?.cwd;
      let targetDir: string;
      try {
        targetDir = resolveSafeCwd(requestedCwd);
      } catch (err: any) {
        return Response.json({ ok: false, error: err.message }, { status: 403, headers });
      }

      const state = buildHandoverState({
        targetDir,
        sessionId: sessionId || undefined,
        task: body.task,
        summary: body.summary,
        nextSteps: body.nextSteps,
      });

      fs.writeFileSync(
        getHandoverFilePath(targetDir),
        JSON.stringify(state, null, 2) + "\n",
        "utf-8"
      );

      const handoverPrompt = buildHandoverPrompt(state);
      return Response.json(
        {
          ok: true,
          cwd: targetDir,
          handover: state,
          handoverPrompt,
          estimatedChars: handoverPrompt.length,
          estimatedTokens: Math.ceil(handoverPrompt.length / 4),
        },
        { headers }
      );
    }
  }

  // Turn Checkpoint inspection & rollback
  if (url.pathname === "/checkpoint" || url.pathname === "/checkpoint/rollback") {
    return handleCheckpointRequest(req, url, headers);
  }

  // Session state inspection & reset
  if (url.pathname === "/session") {
    const sessionId = sanitizeSessionId(
      url.searchParams.get("sessionId") || req.headers.get("x-session-id")
    );
    if (!sessionId) {
      return Response.json({ ok: false, error: "Missing sessionId" }, { status: 400, headers });
    }
    if (req.method === "GET") {
      const session = getSession(sessionId);
      return Response.json(
        {
          ok: true,
          sessionId,
          exists: Boolean(session),
          cwd: session?.cwd || getAllowedRoot(),
          commandCount: session?.commandCount || 0,
          updatedAt: session?.updatedAt || null,
        },
        { headers }
      );
    }
    if (req.method === "DELETE") {
      const deleted = sessions.delete(sessionId);
      return Response.json({ ok: true, sessionId, deleted }, { headers });
    }
  }

  // Execution history
  if (req.method === "GET" && url.pathname === "/history") {
    return Response.json(recentExecutions, { headers });
  }

  // Cancel running process endpoint
  if (req.method === "POST" && url.pathname === "/cancel") {
    return handleCancelRequest(req, headers);
  }

  // Command execution endpoint
  if (req.method === "POST" && url.pathname === "/exec") {
    return handleExecRequest(req, headers);
  }

  return Response.json({ ok: false, error: "Not found" }, { status: 404, headers });
}
