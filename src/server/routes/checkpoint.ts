import * as fs from "node:fs";
import * as path from "node:path";
import { isPathInsideRoot } from "../../shared/paths.ts";
import { getAllowedRoot } from "../config.ts";
import { resolveSafeCwd } from "../security.ts";
import { sanitizeSessionId } from "../sessions.ts";

interface JournalEntry {
  sessionId: string;
  executionId: string;
  snapshotId: string;
  targetPath: string;
  existed: boolean;
  operation: string;
  timestamp: string;
}

export async function handleCheckpointRequest(
  req: Request,
  url: URL,
  headers: Record<string, string>
): Promise<Response> {
  const allowedRoot = getAllowedRoot();
  const sessionId = sanitizeSessionId(
    url.searchParams.get("sessionId") || req.headers.get("x-session-id")
  );

  if (req.method === "GET" && url.pathname === "/checkpoint") {
    if (!sessionId) {
      return Response.json({ ok: false, error: "Missing sessionId" }, { status: 400, headers });
    }
    const safeSlug = sessionId.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
    const journalPath = path.join(allowedRoot, ".cls-backups", "_turns", safeSlug, "journal.jsonl");
    if (!fs.existsSync(journalPath)) {
      return Response.json({ ok: true, sessionId, turnCount: 0, fileCount: 0, latestTurn: null }, { headers });
    }
    const lines = fs
      .readFileSync(journalPath, "utf-8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const entries = lines
      .map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      })
      .filter(Boolean) as JournalEntry[];

    const turns: Array<{ executionId: string; files: string[]; timestamp: string }> = [];
    for (const item of entries) {
      const rel = path.relative(allowedRoot, item.targetPath) || item.targetPath;
      const last = turns[turns.length - 1];
      if (last && last.executionId === item.executionId) {
        if (!last.files.includes(rel)) last.files.push(rel);
        last.timestamp = item.timestamp;
      } else {
        turns.push({ executionId: item.executionId, files: [rel], timestamp: item.timestamp });
      }
    }

    const uniqueFiles = [...new Set(entries.map((e) => path.relative(allowedRoot, e.targetPath) || e.targetPath))];
    return Response.json(
      {
        ok: true,
        sessionId,
        turnCount: turns.length,
        fileCount: uniqueFiles.length,
        latestTurn: turns[turns.length - 1] || null,
        turns: turns.slice(-10),
      },
      { headers }
    );
  }

  if (req.method === "POST" && url.pathname === "/checkpoint/rollback") {
    let body: { sessionId?: string; scope?: "last" | "all" } = {};
    try {
      body = await req.json();
    } catch {}

    const targetSessionId = sanitizeSessionId(body.sessionId || sessionId);
    if (!targetSessionId) {
      return Response.json({ ok: false, error: "Missing sessionId" }, { status: 400, headers });
    }
    const scope = body.scope === "all" ? "all" : "last";
    const safeSlug = targetSessionId.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
    const turnDir = path.join(allowedRoot, ".cls-backups", "_turns", safeSlug);
    const journalPath = path.join(turnDir, "journal.jsonl");

    if (!fs.existsSync(journalPath)) {
      return Response.json({ ok: false, error: "No checkpoints recorded for this session" }, { status: 404, headers });
    }

    const rawLines = fs
      .readFileSync(journalPath, "utf-8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const entries = rawLines
      .map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      })
      .filter(Boolean) as JournalEntry[];

    if (entries.length === 0) {
      return Response.json({ ok: false, error: "Checkpoint journal is empty" }, { status: 404, headers });
    }

    let toRevert: JournalEntry[] = [];
    let remaining: JournalEntry[] = [];

    if (scope === "all") {
      toRevert = [...entries];
      remaining = [];
    } else {
      const lastExecId = entries[entries.length - 1].executionId;
      let splitIdx = entries.length - 1;
      while (splitIdx > 0 && entries[splitIdx - 1].executionId === lastExecId) {
        splitIdx--;
      }
      toRevert = entries.slice(splitIdx);
      remaining = entries.slice(0, splitIdx);
    }

    const revertedFiles: string[] = [];
    for (let i = toRevert.length - 1; i >= 0; i--) {
      const item = toRevert[i];
      const rawParentDir = path.resolve(path.dirname(item.targetPath));
      const fileName = path.basename(item.targetPath);
      let safeTarget: string | null = null;
      let reconstructedParent: string | null = null;

      try {
        safeTarget = resolveSafeCwd(rawParentDir);
      } catch (err: any) {
        if (err?.code === "ENOENT") {
          // Parent directory no longer exists: validate nearest existing ancestor is inside allowedRoot
          let existingAncestor = rawParentDir;
          while (!fs.existsSync(existingAncestor)) {
            const nextAncestor = path.dirname(existingAncestor);
            if (nextAncestor === existingAncestor) break;
            existingAncestor = nextAncestor;
          }
          let realAncestor: string;
          try {
            realAncestor = fs.realpathSync(existingAncestor);
          } catch {
            return Response.json(
              { ok: false, error: `Cannot resolve rollback parent ancestor: ${rawParentDir}` },
              { status: 403, headers }
            );
          }
          if (!isPathInsideRoot(allowedRoot, realAncestor)) {
            return Response.json(
              { ok: false, error: `Rollback target outside ALLOWED_ROOT: ${item.targetPath}` },
              { status: 403, headers }
            );
          }
          const missingSub = path.relative(existingAncestor, rawParentDir);
          if (
            missingSub === ".." ||
            missingSub.startsWith(`..${path.sep}`) ||
            path.isAbsolute(missingSub)
          ) {
            return Response.json(
              { ok: false, error: `Rollback target outside ALLOWED_ROOT: ${item.targetPath}` },
              { status: 403, headers }
            );
          }
          reconstructedParent = path.join(realAncestor, missingSub);
          if (!isPathInsideRoot(allowedRoot, reconstructedParent)) {
            return Response.json(
              { ok: false, error: `Rollback target outside ALLOWED_ROOT: ${item.targetPath}` },
              { status: 403, headers }
            );
          }
        } else {
          return Response.json(
            { ok: false, error: err?.message || `Rollback target outside ALLOWED_ROOT: ${item.targetPath}` },
            { status: 403, headers }
          );
        }
      }

      if (!safeTarget && reconstructedParent) {
        const reconstructedFile = path.join(reconstructedParent, fileName);
        if (!isPathInsideRoot(allowedRoot, reconstructedFile)) {
          return Response.json(
            { ok: false, error: `Rollback target outside ALLOWED_ROOT: ${reconstructedFile}` },
            { status: 403, headers }
          );
        }
        const relFile = path.relative(allowedRoot, reconstructedFile);
        const fileSlug = relFile.replace(/[^a-zA-Z0-9._-]/g, "_") || "root-file";
        const bakDir = path.join(allowedRoot, ".cls-backups", fileSlug);
        const bakPath = path.join(bakDir, `${item.snapshotId}.bak`);
        const metaPath = path.join(bakDir, `${item.snapshotId}.meta.json`);

        if (!item.existed || !fs.existsSync(bakPath)) {
          // Newly created file (and its parent directory) is already removed, or no backup payload exists
          try { fs.unlinkSync(bakPath); } catch {}
          try { fs.unlinkSync(metaPath); } catch {}
          if (!revertedFiles.includes(relFile)) {
            revertedFiles.push(relFile);
          }
          continue;
        }

        // Existing file's parent directory was deleted before rollback: recreate safely inside allowedRoot
        fs.mkdirSync(reconstructedParent, { recursive: true });
        try {
          safeTarget = resolveSafeCwd(reconstructedParent);
        } catch (err: any) {
          return Response.json(
            { ok: false, error: err?.message || `Rollback parent outside ALLOWED_ROOT: ${reconstructedParent}` },
            { status: 403, headers }
          );
        }
      }

      const resolvedFile = path.join(safeTarget!, fileName);
      if (!isPathInsideRoot(allowedRoot, resolvedFile)) {
        return Response.json(
          { ok: false, error: `Rollback target outside ALLOWED_ROOT: ${resolvedFile}` },
          { status: 403, headers }
        );
      }
      try {
        const targetStat = fs.lstatSync(resolvedFile);
        if (targetStat.isSymbolicLink()) {
          return Response.json(
            { ok: false, error: `Refusing to rollback symlink target: ${resolvedFile}` },
            { status: 403, headers }
          );
        }
        const realTarget = fs.realpathSync(resolvedFile);
        if (!isPathInsideRoot(allowedRoot, realTarget)) {
          return Response.json(
            { ok: false, error: `Rollback target resolves outside ALLOWED_ROOT: ${realTarget}` },
            { status: 403, headers }
          );
        }
      } catch (err: any) {
        if (err?.code !== "ENOENT") throw err;
      }
      const relFile = path.relative(allowedRoot, resolvedFile);
      const fileSlug = relFile.replace(/[^a-zA-Z0-9._-]/g, "_") || "root-file";
      const bakDir = path.join(allowedRoot, ".cls-backups", fileSlug);
      const bakPath = path.join(bakDir, `${item.snapshotId}.bak`);
      const metaPath = path.join(bakDir, `${item.snapshotId}.meta.json`);

      if (!item.existed) {
        if (fs.existsSync(resolvedFile)) {
          fs.unlinkSync(resolvedFile);
        }
      } else if (fs.existsSync(bakPath)) {
        fs.copyFileSync(bakPath, resolvedFile);
      }

      try { fs.unlinkSync(bakPath); } catch {}
      try { fs.unlinkSync(metaPath); } catch {}
      if (!revertedFiles.includes(relFile)) {
        revertedFiles.push(relFile);
      }
    }

    if (remaining.length === 0) {
      try { fs.unlinkSync(journalPath); } catch {}
    } else {
      fs.writeFileSync(
        journalPath,
        remaining.map((r) => JSON.stringify(r)).join("\n") + "\n",
        "utf-8"
      );
    }

    return Response.json(
      {
        ok: true,
        sessionId: targetSessionId,
        scope,
        revertedCount: revertedFiles.length,
        revertedFiles,
        remainingTurns: [...new Set(remaining.map((r) => r.executionId))].length,
      },
      { headers }
    );
  }

  return Response.json({ ok: false, error: "Method not allowed" }, { status: 405, headers });
}
