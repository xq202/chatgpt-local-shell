import * as fs from "node:fs";
import * as path from "node:path";
import { getAllowedRoot, VERSION } from "./config.ts";
import { recentExecutions } from "./sessions.ts";

export type ContextLevel = "lite" | "balanced" | "deep";

export function normalizeContextLevel(raw?: string | null): ContextLevel {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "lite" || val === "deep") return val;
  return "balanced";
}

export const CONTEXT_SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  ".bun",
  "archive",
  ".cls-backups",
  ".cls-logs",
  ".chatgpt-local-shell",
  "__pycache__",
  ".venv",
  "venv",
  "target",
]);

export function buildDirectoryTree(rootDir: string, maxDepth = 2, maxEntries = 60): string {
  const lines: string[] = [];
  let count = 0;

  function walk(dir: string, prefix: string, depth: number) {
    if (depth > maxDepth || count >= maxEntries) return;
    let entries: fs.Dirent[];
    try {
      entries = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((d) => !CONTEXT_SKIP_DIRS.has(d.name))
        .sort((a, b) => {
          if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
    } catch {
      return;
    }

    for (let i = 0; i < entries.length; i++) {
      if (count >= maxEntries) {
        lines.push(`${prefix}... (truncated)`);
        return;
      }
      const ent = entries[i];
      const isLast = i === entries.length - 1;
      const connector = isLast ? "└── " : "├── ";
      const suffix = ent.isDirectory() ? "/" : "";
      lines.push(`${prefix}${connector}${ent.name}${suffix}`);
      count++;

      if (ent.isDirectory() && depth < maxDepth) {
        const nextPrefix = prefix + (isLast ? "    " : "│   ");
        walk(path.join(dir, ent.name), nextPrefix, depth + 1);
      }
    }
  }

  walk(rootDir, "", 1);
  return lines.join("\n");
}

export interface HandoverState {
  version: string;
  updatedAt: string;
  sessionId?: string;
  cwd: string;
  task: string;
  summary: string;
  nextSteps: string[];
  modifiedFiles: string[];
  recentCommands: Array<{ command: string; exitCode: number | null; ok: boolean }>;
  gitBranch?: string;
  gitStatus?: string;
  gitDiffStat?: string;
}

export const HANDOVER_FILENAME = ".cls-handover.json";

export function getHandoverFilePath(targetDir: string): string {
  return path.join(targetDir, HANDOVER_FILENAME);
}

export function readHandoverState(targetDir: string): HandoverState | null {
  try {
    const filePath = getHandoverFilePath(targetDir);
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as HandoverState;
  } catch {
    return null;
  }
}

export function getSessionTouchedFiles(sessionId?: string, targetDir?: string): string[] {
  if (!sessionId) return [];
  const allowedRoot = getAllowedRoot();
  const safeSlug = sessionId.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
  const journalPath = path.join(allowedRoot, ".cls-backups", "_turns", safeSlug, "journal.jsonl");
  if (!fs.existsSync(journalPath)) return [];
  try {
    const lines = fs
      .readFileSync(journalPath, "utf-8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const files: string[] = [];
    const baseDir = targetDir || allowedRoot;
    for (const line of lines) {
      try {
        const entry = JSON.parse(line);
        if (entry?.targetPath) {
          const rel = path.relative(baseDir, entry.targetPath) || entry.targetPath;
          if (!files.includes(rel)) files.push(rel);
        }
      } catch {}
    }
    return files.slice(-20);
  } catch {
    return [];
  }
}

export function getGitSummary(targetDir: string): {
  isGit: boolean;
  branch?: string;
  status?: string;
  diffStat?: string;
} {
  try {
    const branchProc = Bun.spawnSync(["git", "rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: targetDir,
      stdout: "pipe",
      stderr: "pipe",
    });
    if (branchProc.exitCode !== 0) return { isGit: false };
    const branch = new TextDecoder().decode(branchProc.stdout).trim();

    const statusProc = Bun.spawnSync(["git", "status", "--short"], {
      cwd: targetDir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const rawStatus = new TextDecoder().decode(statusProc.stdout).trim();
    const statusLines = rawStatus ? rawStatus.split("\n") : [];
    const status =
      statusLines.length > 25
        ? [...statusLines.slice(0, 25), `... (${statusLines.length - 25} more files)`].join("\n")
        : rawStatus || "(clean working tree)";

    const diffProc = Bun.spawnSync(["git", "diff", "--stat"], {
      cwd: targetDir,
      stdout: "pipe",
      stderr: "pipe",
    });
    const diffStat =
      diffProc.exitCode === 0 ? new TextDecoder().decode(diffProc.stdout).trim() : "";

    return { isGit: true, branch, status, diffStat: diffStat || undefined };
  } catch {
    return { isGit: false };
  }
}

export function formatHandoverMarkdown(state: HandoverState): string {
  const lines: string[] = [
    `--- Trạng thái bàn giao phiên trước (L2 Task Memory) ---`,
    `Cập nhật lúc: ${state.updatedAt}`,
  ];
  if (state.task) lines.push(`Nhiệm vụ: ${state.task}`);
  if (state.summary) lines.push(`Tóm tắt: ${state.summary}`);
  if (state.modifiedFiles.length > 0) {
    lines.push(`File đã chạm tới:\n${state.modifiedFiles.map((f) => `- ${f}`).join("\n")}`);
  }
  if (state.recentCommands.length > 0) {
    lines.push(
      `Lệnh gần nhất:\n${state.recentCommands
        .map((c) => `- [${c.ok ? "OK" : `ERR:${c.exitCode ?? "?"}`}] ${c.command}`)
        .join("\n")}`
    );
  }
  if (state.nextSteps.length > 0) {
    lines.push(`Việc cần làm tiếp:\n${state.nextSteps.map((s) => `- ${s}`).join("\n")}`);
  }
  return lines.join("\n");
}

export function buildHandoverState(params: {
  targetDir: string;
  sessionId?: string;
  task?: string;
  summary?: string;
  nextSteps?: string[];
}): HandoverState {
  const git = getGitSummary(params.targetDir);
  const touchedFiles = getSessionTouchedFiles(params.sessionId, params.targetDir);
  const sessionCmds = recentExecutions
    .filter((e) => (!params.sessionId || e.sessionId === params.sessionId))
    .slice(0, 8)
    .reverse()
    .map((e) => ({ command: e.command, exitCode: e.exitCode, ok: e.ok }));

  const fallbackTask =
    params.task?.trim() ||
    readHandoverState(params.targetDir)?.task ||
    `Tiếp tục công việc tại ${path.basename(params.targetDir)}`;

  const autoSummaryParts: string[] = [];
  if (git.isGit && git.branch) {
    autoSummaryParts.push(`Branch: ${git.branch}.`);
  }
  if (touchedFiles.length > 0) {
    autoSummaryParts.push(`Đã chỉnh sửa ${touchedFiles.length} file trong phiên.`);
  }
  if (sessionCmds.length > 0) {
    const passed = sessionCmds.filter((c) => c.ok).length;
    autoSummaryParts.push(`Đã chạy ${sessionCmds.length} lệnh (${passed} thành công).`);
  }

  return {
    version: VERSION,
    updatedAt: new Date().toISOString(),
    sessionId: params.sessionId || undefined,
    cwd: params.targetDir,
    task: fallbackTask,
    summary: params.summary?.trim() || autoSummaryParts.join(" ") || "Đã lưu trạng thái làm việc hiện tại.",
    nextSteps: Array.isArray(params.nextSteps)
      ? params.nextSteps.map((s) => String(s).trim()).filter(Boolean)
      : [],
    modifiedFiles: touchedFiles,
    recentCommands: sessionCmds,
    gitBranch: git.branch,
    gitStatus: git.status,
    gitDiffStat: git.diffStat,
  };
}

export function buildHandoverPrompt(state: HandoverState): string {
  const baseRules = [
    "Bạn đang kết nối với máy thật của tôi qua Local Shell Bridge.",
    "Khi cần đọc/sửa file, chạy test/build hoặc thực thi lệnh trên máy tôi, hãy xuất DUY NHẤT một code block `shell-exec` ở cuối phản hồi và chờ `[Local Shell Result]`.",
    "Ưu tiên dùng `cls-file outline/read/search/patch/multi-patch/write/undo` thay vì `sed`/`awk`.",
  ].join("\n");

  const sections = [
    baseRules,
    formatHandoverMarkdown(state),
  ];

  if (state.gitStatus) {
    sections.push(`Git status (${state.gitBranch || "HEAD"}):\n${state.gitStatus}`);
  }
  if (state.gitDiffStat) {
    sections.push(`Git diff --stat:\n${state.gitDiffStat}`);
  }

  sections.push(
    "Hãy xác nhận ngắn gọn bạn đã nắm trạng thái bàn giao trên và đề xuất bước hành động tiếp theo."
  );

  return sections.join("\n\n");
}

export function readProjectGuide(targetDir: string, maxChars?: number): { fileName: string; content: string } | null {
  const candidates = ["AGENTS.md", "CLAUDE.md", ".cursorrules", "README.md"];
  for (const name of candidates) {
    const fullPath = path.join(targetDir, name);
    try {
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        const raw = fs.readFileSync(fullPath, "utf-8").trim();
        if (!raw) continue;
        const defaultLimit = name === "README.md" ? 1200 : 2500;
        const limit = typeof maxChars === "number" ? maxChars : defaultLimit;
        const clipped = raw.length > limit ? raw.slice(0, limit) + "\n... (truncated)" : raw;
        return { fileName: name, content: clipped };
      }
    } catch {}
  }
  return null;
}

export function buildProjectContextBlock(
  targetDir: string,
  options?: { level?: ContextLevel; sessionId?: string }
): {
  cwd: string;
  level: ContextLevel;
  estimatedChars: number;
  estimatedTokens: number;
  tree: string;
  git: { isGit: boolean; branch?: string; status?: string; diffStat?: string };
  guide: { fileName: string; content: string } | null;
  handover: HandoverState | null;
  formatted: string;
} {
  const level = options?.level || "balanced";
  const git = getGitSummary(targetDir);
  const handover = readHandoverState(targetDir);
  const tree = level === "lite" ? "" : buildDirectoryTree(targetDir, level === "deep" ? 3 : 2, level === "deep" ? 90 : 60);
  const guide =
    level === "lite"
      ? null
      : readProjectGuide(targetDir, level === "deep" ? 4000 : undefined);

  const sections: string[] = [
    `--- Ngữ cảnh dự án hiện tại (Context Level: ${level.toUpperCase()}) ---`,
  ];

  if (git.isGit) {
    sections.push(`Git branch: ${git.branch}\nGit status:\n${git.status}`);
    if (level === "deep" && git.diffStat) {
      sections.push(`Git diff --stat:\n${git.diffStat}`);
    }
  }

  if (handover) {
    sections.push(formatHandoverMarkdown(handover));
  }

  if (level === "deep" && options?.sessionId) {
    const touched = getSessionTouchedFiles(options.sessionId, targetDir);
    if (touched.length > 0) {
      sections.push(`File vừa sửa trong phiên hiện tại:\n${touched.map((f) => `- ${f}`).join("\n")}`);
    }
  }

  if (tree) {
    sections.push(`Cấu trúc thư mục:\n${tree}`);
  }

  if (guide) {
    sections.push(`Tài liệu hướng dẫn (${guide.fileName}):\n${guide.content}`);
  }

  const formatted = sections.join("\n\n");
  const estimatedChars = formatted.length;
  const estimatedTokens = Math.ceil(estimatedChars / 4);

  return {
    cwd: targetDir,
    level,
    estimatedChars,
    estimatedTokens,
    tree,
    git,
    guide,
    handover,
    formatted,
  };
}
