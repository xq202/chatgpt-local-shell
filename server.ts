import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";

const VERSION = "1.6.3";
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 19888);
const STATE_DIR = process.env.CLS_STATE_DIR?.trim()
  ? path.resolve(process.env.CLS_STATE_DIR.trim())
  : path.join(os.homedir(), ".chatgpt-local-shell");
const PROJECT_CONFIG_PATH = path.join(STATE_DIR, "project.json");

function resolvePersistedProjectRoot(): string | null {
  try {
    const config = JSON.parse(fs.readFileSync(PROJECT_CONFIG_PATH, "utf-8"));
    if (typeof config?.projectRoot !== "string" || !config.projectRoot.trim()) return null;
    const real = fs.realpathSync(config.projectRoot);
    if (!fs.statSync(real).isDirectory()) return null;
    return real;
  } catch {
    return null;
  }
}

function persistProjectRoot(projectRoot: string): void {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const tempPath = `${PROJECT_CONFIG_PATH}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(
      tempPath,
      JSON.stringify({ projectRoot, updatedAt: new Date().toISOString() }, null, 2) + "\n",
      { encoding: "utf-8", mode: 0o600 }
    );
    fs.renameSync(tempPath, PROJECT_CONFIG_PATH);
  } catch (err) {
    try { fs.unlinkSync(tempPath); } catch {}
    throw err;
  }
}

// A saved project takes precedence over the launch-time default.
function resolveInitialAllowedRoot(): string {
  const persistedRoot = resolvePersistedProjectRoot();
  if (persistedRoot) return persistedRoot;
  const envRoot = process.env.ALLOWED_ROOT?.trim();
  if (envRoot) {
    try {
      return fs.realpathSync(path.resolve(envRoot));
    } catch {
      console.warn(`[Runner] Configured ALLOWED_ROOT does not exist: ${envRoot}`);
    }
  }

  const launchCwd = process.env.CLS_LAUNCH_CWD?.trim();
  if (launchCwd) {
    try {
      return fs.realpathSync(path.resolve(launchCwd));
    } catch {}
  }

  return fs.realpathSync(process.cwd());
}

function resolveShellBinary(): string {
  if (process.env.CLS_SHELL?.trim()) {
    return process.env.CLS_SHELL.trim();
  }
  if (process.platform === "win32") {
    const gitBashCandidates = [
      process.env.GIT_BASH_PATH,
      "C:\\Program Files\\Git\\bin\\bash.exe",
      "C:\\Program Files\\Git\\usr\\bin\\bash.exe",
      "C:\\Program Files (x86)\\Git\\bin\\bash.exe",
      path.join(os.homedir(), "AppData", "Local", "Programs", "Git", "bin", "bash.exe"),
    ].filter(Boolean) as string[];

    for (const candidate of gitBashCandidates) {
      try {
        if (fs.existsSync(candidate)) return candidate;
      } catch {}
    }
    const foundBash = Bun.which("bash");
    if (foundBash) return foundBash;
    return "bash";
  }
  return process.env.SHELL || Bun.which("bash") || "bash";
}

let ALLOWED_ROOT = resolveInitialAllowedRoot();
const MAX_OUTPUT_CHARS = 32000;
const OUTPUT_MODE_LIMITS = {
  compact: 1500,
  standard: MAX_OUTPUT_CHARS,
  full: 120000,
} as const;
type OutputMode = keyof typeof OUTPUT_MODE_LIMITS;
type ContextLevel = "lite" | "balanced" | "deep";

function normalizeOutputMode(raw?: string | null): OutputMode {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "compact" || val === "full") return val;
  return "standard";
}

function normalizeContextLevel(raw?: string | null): ContextLevel {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "lite" || val === "deep") return val;
  return "balanced";
}

const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 300000; // 5 minutes

function getOrCreateToken(): string {
  if (process.env.SHELL_RUNNER_TOKEN?.trim()) {
    return process.env.SHELL_RUNNER_TOKEN.trim();
  }

  const candidateDirs = [
    STATE_DIR,
    path.join(process.cwd(), ".chatgpt-local-shell"),
  ];

  for (const dir of candidateDirs) {
    const tokenFile = path.join(dir, "token");
    try {
      if (fs.existsSync(tokenFile)) {
        const existing = fs.readFileSync(tokenFile, "utf-8").trim();
        if (existing) return existing;
      }
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const token = crypto.randomBytes(24).toString("hex");
      fs.writeFileSync(tokenFile, token + "\n", { encoding: "utf-8", mode: 0o600 });
      return token;
    } catch {}
  }

  return crypto.randomBytes(24).toString("hex");
}

const AUTH_TOKEN = getOrCreateToken();

function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const ALLOWED_WEB_ORIGINS = new Set([
  "https://chatgpt.com",
  "https://gemini.google.com",
  "https://chat.deepseek.com",
  "https://chat.qwen.ai",
  "https://copilot.com",
  "https://copilot.microsoft.com",
  "https://chat.z.ai",
  "https://ptero.pro",
]);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const isLocalOrigin =
    origin === "http://127.0.0.1" ||
    origin.startsWith("http://127.0.0.1:") ||
    origin === "http://localhost" ||
    origin.startsWith("http://localhost:");
  const allowed =
    ALLOWED_WEB_ORIGINS.has(origin) ||
    origin.startsWith("chrome-extension://") ||
    origin.startsWith("moz-extension://") ||
    isLocalOrigin;

  const result: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Execution-Id, X-Session-Id, X-Output-Mode",
    "Access-Control-Allow-Private-Network": "true",
    "Vary": "Origin",
  };
  if (allowed) {
    result["Access-Control-Allow-Origin"] = origin;
  }
  return result;
}

function isPathInsideRoot(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative));
}

function resolveSafeCwd(requestedCwd?: string): string {
  const target = requestedCwd?.trim() ? path.resolve(requestedCwd.trim()) : ALLOWED_ROOT;
  const real = fs.realpathSync(target);
  if (!isPathInsideRoot(ALLOWED_ROOT, real)) {
    throw new Error(`CWD must be inside allowed root: ${ALLOWED_ROOT} (attempted ${real})`);
  }
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Target path is not a directory: ${real}`);
  }
  return real;
}

// Browsing can traverse any directory accessible to the local OS user.
// This does not expand the execution boundary: only the selected project root is executable.
function resolveBrowsableDirectory(requestedPath?: string): string {
  const target = requestedPath?.trim() ? path.resolve(requestedPath.trim()) : ALLOWED_ROOT;
  const real = fs.realpathSync(target);
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Target path is not a directory: ${real}`);
  }
  fs.accessSync(real, fs.constants.R_OK | fs.constants.X_OK);
  return real;
}

function resolveNewProjectRoot(requestedPath: string): string {
  if (!requestedPath?.trim()) throw new Error("Missing project directory");
  const real = fs.realpathSync(path.resolve(requestedPath.trim()));
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Target path is not a directory: ${real}`);
  }
  fs.accessSync(real, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
  return real;
}

const MAX_LOG_FILES = 50;

function persistFullOutputLog(executionId: string, stream: "stdout" | "stderr", fullText: string): string | null {
  const logsDir = path.join(ALLOWED_ROOT, ".cls-logs");
  try {
    fs.mkdirSync(logsDir, { recursive: true });
    const fileName = `${executionId}.${stream}.log`;
    const fullPath = path.join(logsDir, fileName);
    fs.writeFileSync(fullPath, fullText, "utf-8");

    // Prune oldest logs beyond MAX_LOG_FILES
    const entries = fs
      .readdirSync(logsDir)
      .filter((f) => f.endsWith(".log"))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(logsDir, f)).mtimeMs }))
      .sort((a, b) => a.mtime - b.mtime);

    while (entries.length > MAX_LOG_FILES) {
      const oldest = entries.shift()!;
      try { fs.unlinkSync(path.join(logsDir, oldest.name)); } catch {}
    }

    return path.relative(ALLOWED_ROOT, fullPath).replace(/\\/g, "/");
  } catch {
    return null;
  }
}

function truncateOutput(
  text: string,
  maxLen = MAX_OUTPUT_CHARS,
  context?: { executionId: string; stream: "stdout" | "stderr" }
): string {
  if (text.length <= maxLen) return text;
  const headLen = Math.floor(maxLen * 0.50);
  const tailLen = Math.floor(maxLen * 0.42);
  const head = text.slice(0, headLen);
  const tail = text.slice(-tailLen);
  const omittedChars = text.length - (headLen + tailLen);
  const totalLines = text.split("\n").length;

  let logHint = "";
  if (context) {
    const savedRelPath = persistFullOutputLog(context.executionId, context.stream, text);
    if (savedRelPath) {
      logHint = `\nFull ${context.stream} (${totalLines} lines) saved to: ${savedRelPath} (inspect with: cls-file read "${ALLOWED_ROOT.replace(/\\/g, "/")}/${savedRelPath}" 1 250)`;
    }
  }

  return `${head}\n\n... [smart-truncated ${omittedChars} chars of ${text.length} total chars${logHint}] ...\n\n${tail}`;
}

// Dangerous command patterns prevention
const DANGEROUS_PATTERNS = [
  /rm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|~\/|\$HOME\/?)\s*($|[;&|])/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, // Fork bomb
  /mkfs(\.[a-z0-9]+)?\s+\/dev\//i,
  /dd\s+if=.*of=\/dev\/(sd[a-z]|nvme[0-9]n[0-9]|hd[a-z])/i,
  />\s*\/dev\/(sd[a-z]|nvme[0-9]n[0-9]|hd[a-z])/i,
];

function isCommandDangerous(cmd: string): boolean {
  return DANGEROUS_PATTERNS.some((pattern) => pattern.test(cmd.trim()));
}

interface InteractiveGuardResult {
  blocked: boolean;
  rule?: string;
  reason?: string;
  suggestion?: string;
}

function splitShellSegments(cmd: string): string[] {
  // Split top-level command segments on &&, ||, ;, |, or newlines (outside quotes)
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const prev = i > 0 ? cmd[i - 1] : "";
    if (quote) {
      current += ch;
      if (ch === quote && prev !== "\\") {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\n" || ch === ";") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }
    if ((ch === "&" && cmd[i + 1] === "&") || (ch === "|" && cmd[i + 1] === "|")) {
      if (current.trim()) segments.push(current.trim());
      current = "";
      i++;
      continue;
    }
    if (ch === "|") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) segments.push(current.trim());
  return segments;
}

function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    const prev = i > 0 ? segment[i - 1] : "";
    if (quote) {
      if (ch === quote && prev !== "\\") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function checkInteractiveCommand(cmd: string): InteractiveGuardResult {
  // If heredoc or input redirection is used, stdin is explicitly fed
  const hasExplicitStdin = /<<-?\s*['"]?[a-zA-Z0-9_]+['"]?|<<<|\s<\s*\S+/.test(cmd);
  const segments = splitShellSegments(cmd);

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
    const rawTokens = tokenizeSegment(seg);
    // Strip leading VAR=val env assignments
    let idx = 0;
    while (idx < rawTokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTokens[idx])) {
      idx++;
    }
    const tokens = rawTokens.slice(idx);
    if (tokens.length === 0) continue;

    const bin = path.basename(tokens[0]);
    const args = tokens.slice(1);
    const hasPipeIn = segIdx > 0 && cmd.includes("|");

    // 1. Interactive terminal editors & TUI monitors
    const tuiEditors = new Set(["vim", "vi", "nvim", "nano", "emacs", "pico", "joe", "micro"]);
    if (tuiEditors.has(bin)) {
      return {
        blocked: true,
        rule: "tui-editor",
        reason: `Lệnh '${bin}' mở trình soạn thảo TUI tương tác và sẽ bị treo khi chạy ngầm.`,
        suggestion: "Dùng `cls-file patch`, `cls-file replace-lines` hoặc `cls-file write` để sửa file không tương tác.",
      };
    }

    const tuiMonitors = new Set(["top", "htop", "btop", "watch", "tmux", "screen"]);
    if (tuiMonitors.has(bin)) {
      return {
        blocked: true,
        rule: "tui-monitor",
        reason: `Lệnh '${bin}' chạy giao diện theo dõi liên tục/tương tác và sẽ treo đến khi timeout.`,
        suggestion: bin === "top" || bin === "htop" || bin === "btop"
          ? "Dùng `ps aux --sort=-%mem | head -n 20` hoặc `top -b -n 1` để lấy snapshot một lần."
          : "Chạy lệnh một lần thay vì mở phiên tương tác liên tục.",
      };
    }

    // 2. Pagers without piped/batch mode
    if ((bin === "less" || bin === "more" || bin === "man") && !hasPipeIn) {
      return {
        blocked: true,
        rule: "pager",
        reason: `Lệnh '${bin}' mở bộ phân trang (pager) chờ phím bấm từ người dùng.`,
        suggestion: bin === "man"
          ? `Dùng \`MANPAGER=cat man ${args.join(" ") || "<cmd>"}\` hoặc \`<cmd> --help\`.`
          : `Dùng \`cls-file read ${args[0] || "<file>"}\` hoặc \`cat ${args.join(" ")}\`.`,
      };
    }

    // 3. Remote interactive shells
    if (bin === "ssh" || bin === "telnet" || bin === "ftp" || bin === "sftp") {
      // Allow non-interactive ssh if BatchMode=yes and a remote command is supplied
      const hasBatchMode = args.some((a) => /BatchMode=yes/i.test(a));
      if (!hasBatchMode) {
        return {
          blocked: true,
          rule: "remote-shell",
          reason: `Lệnh '${bin}' có thể mở phiên từ xa hoặc dừng hỏi mật khẩu/host key.`,
          suggestion: "Nếu cần chạy lệnh SSH tự động, dùng `ssh -o BatchMode=yes -o ConnectTimeout=10 user@host '<cmd>'`.",
        };
      }
    }

    // 4. Privilege escalation / password prompts
    if (bin === "sudo") {
      const hasNonInteractive = args.some((a) => a === "-n" || a === "--non-interactive" || a === "-S" || a === "--stdin");
      if (!hasNonInteractive && !hasExplicitStdin) {
        return {
          blocked: true,
          rule: "sudo-prompt",
          reason: "Lệnh `sudo` không có cờ `-n` sẽ dừng lại chờ nhập mật khẩu và gây treo.",
          suggestion: "Dùng `sudo -n <lệnh>` (nếu đã cấu hình NOPASSWD) hoặc chạy lệnh cần quyền root trực tiếp trên terminal của bạn.",
        };
      }
    }

    if (bin === "su" || bin === "passwd") {
      return {
        blocked: true,
        rule: "auth-prompt",
        reason: `Lệnh '${bin}' yêu cầu nhập mật khẩu tương tác từ TTY.`,
        suggestion: "Thực hiện thao tác xác thực này trực tiếp trên terminal cá nhân.",
      };
    }

    // 5. Bare language REPLs (python, node, bun, irb, php, lua, R)
    const replBins = new Set(["python", "python3", "node", "irb", "lua", "R"]);
    if (replBins.has(bin) && args.length === 0 && !hasExplicitStdin && !hasPipeIn) {
      return {
        blocked: true,
        rule: "bare-repl",
        reason: `Chạy '${bin}' không kèm tham số sẽ mở REPL tương tác và treo chờ input.`,
        suggestion: `Truyền đường dẫn script hoặc dùng cờ thực thi inline (ví dụ: \`${bin} -c "..."\` hoặc \`node -e "..."\`).`,
      };
    }
    if (bin === "bun" && args.length === 0 && !hasExplicitStdin && !hasPipeIn) {
      return {
        blocked: true,
        rule: "bare-repl",
        reason: "Chạy `bun` không kèm tham số chỉ in trợ giúp hoặc chờ tác vụ; hãy chỉ rõ lệnh con.",
        suggestion: "Dùng `bun run <file>`, `bun test` hoặc `bun -e \"...\"`.",
      };
    }

    // 6. Git interactive subcommands
    if (bin === "git" && args.length > 0) {
      const sub = args.find((a) => !a.startsWith("-")) || "";
      const subArgs = args.slice(args.indexOf(sub) + 1);

      if (sub === "commit") {
        const hasMsgOrNoEdit = subArgs.some(
          (a) =>
            a === "-m" ||
            a.startsWith("-m") ||
            a === "--message" ||
            a.startsWith("--message=") ||
            a === "--no-edit" ||
            a === "-F" ||
            a.startsWith("--file=") ||
            a === "-C" ||
            a === "--reuse-message"
        );
        if (!hasMsgOrNoEdit) {
          return {
            blocked: true,
            rule: "git-commit-editor",
            reason: "Lệnh `git commit` thiếu `-m` hoặc `--no-edit` sẽ mở editor tương tác và bị treo.",
            suggestion: "Dùng `git commit -m \"<nội dung commit>\"` hoặc `git commit --amend --no-edit`.",
          };
        }
      }

      if (sub === "rebase" && subArgs.some((a) => a === "-i" || a === "--interactive")) {
        return {
          blocked: true,
          rule: "git-interactive",
          reason: "Lệnh `git rebase -i` yêu cầu editor tương tác.",
          suggestion: "Dùng `git rebase <branch>` không tương tác hoặc thao tác trực tiếp trên terminal.",
        };
      }

      if (sub === "add" && subArgs.some((a) => a === "-p" || a === "--patch" || a === "-i" || a === "--interactive")) {
        return {
          blocked: true,
          rule: "git-interactive",
          reason: "Lệnh `git add -p/-i` yêu cầu chọn từng hunk tương tác từ bàn phím.",
          suggestion: "Dùng `git add <file>` cho từng tệp cụ thể thay vì chế độ `-p`.",
        };
      }
    }

    // 7. Interactive package/init prompts
    if ((bin === "npm" || bin === "yarn" || bin === "pnpm" || bin === "bun") && args[0] === "init") {
      const hasYes = args.some((a) => a === "-y" || a === "--yes");
      if (!hasYes) {
        return {
          blocked: true,
          rule: "pkg-init-prompt",
          reason: `Lệnh \`${bin} init\` thiếu cờ \`-y\` sẽ dừng hỏi từng trường cấu hình.`,
          suggestion: `Dùng \`${bin} init -y\` để khởi tạo mặc định không tương tác.`,
        };
      }
    }

    if ((bin === "apt" || bin === "apt-get" || bin === "dnf" || bin === "yum") && (args.includes("install") || args.includes("remove") || args.includes("upgrade"))) {
      const hasYes = args.some((a) => a === "-y" || a === "--yes" || a === "--assumeyes");
      if (!hasYes) {
        return {
          blocked: true,
          rule: "pkg-manager-prompt",
          reason: `Lệnh \`${bin}\` thiếu cờ \`-y\` sẽ dừng chờ xác nhận \`[Y/n]\`.`,
          suggestion: `Thêm \`-y\` (ví dụ: \`sudo -n ${bin} install -y <package>\`).`,
        };
      }
    }
  }

  return { blocked: false };
}

interface ActiveProcess {
  id: string;
  command: string;
  cwd: string;
  startedAt: number;
  proc: any;
  timer: any;
  killTimer?: any;
}

interface SessionState {
  id: string;
  cwd: string;
  updatedAt: number;
  commandCount: number;
}

const sessions = new Map<string, SessionState>();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const SESSION_CWD_MARKER_PREFIX = "__CLS_SESSION_CWD_";

function sanitizeSessionId(raw?: string | null): string {
  const cleaned = String(raw || "").trim().replace(/[^a-zA-Z0-9._:-]/g, "");
  return cleaned.slice(0, 128);
}

function pruneExpiredSessions() {
  const now = Date.now();
  for (const [id, session] of sessions.entries()) {
    if (now - session.updatedAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

function getSession(sessionId?: string | null): SessionState | null {
  const id = sanitizeSessionId(sessionId);
  if (!id) return null;
  pruneExpiredSessions();
  return sessions.get(id) || null;
}

function setSessionCwd(sessionId: string, cwd: string): SessionState {
  const existing = sessions.get(sessionId);
  const next: SessionState = {
    id: sessionId,
    cwd,
    updatedAt: Date.now(),
    commandCount: (existing?.commandCount || 0) + 1,
  };
  sessions.set(sessionId, next);
  return next;
}

const activeProcesses = new Map<string, ActiveProcess>();
const recentExecutions: Array<{
  id: string;
  sessionId?: string;
  command: string;
  cwd: string;
  exitCode: number | null;
  durationMs: number;
  timestamp: string;
  ok: boolean;
}> = [];

function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function recordExecution(entry: (typeof recentExecutions)[0]) {
  recentExecutions.unshift(entry);
  if (recentExecutions.length > 50) {
    recentExecutions.pop();
  }
}

const CONTEXT_SKIP_DIRS = new Set([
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

function buildDirectoryTree(rootDir: string, maxDepth = 2, maxEntries = 60): string {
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

interface HandoverState {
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

const HANDOVER_FILENAME = ".cls-handover.json";

function getHandoverFilePath(targetDir: string): string {
  return path.join(targetDir, HANDOVER_FILENAME);
}

function readHandoverState(targetDir: string): HandoverState | null {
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

function getSessionTouchedFiles(sessionId?: string, targetDir?: string): string[] {
  if (!sessionId) return [];
  const safeSlug = sessionId.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
  const journalPath = path.join(ALLOWED_ROOT, ".cls-backups", "_turns", safeSlug, "journal.jsonl");
  if (!fs.existsSync(journalPath)) return [];
  try {
    const lines = fs
      .readFileSync(journalPath, "utf-8")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const files: string[] = [];
    const baseDir = targetDir || ALLOWED_ROOT;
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

function getGitSummary(targetDir: string): {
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

function formatHandoverMarkdown(state: HandoverState): string {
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

function buildHandoverState(params: {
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

function buildHandoverPrompt(state: HandoverState): string {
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

function readProjectGuide(targetDir: string, maxChars?: number): { fileName: string; content: string } | null {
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

function buildProjectContextBlock(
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

// Built-in Web Dashboard HTML
function getDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ChatGPT Local Shell Runner</title>
  <style>
    :root {
      --bg: #0b0f19;
      --card-bg: #111827;
      --card-border: #1f2937;
      --accent: #3b82f6;
      --accent-hover: #2563eb;
      --text: #f9fafb;
      --text-muted: #9ca3af;
      --success: #10b981;
      --danger: #ef4444;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      padding: 32px 20px;
      line-height: 1.5;
    }
    .container { max-width: 900px; margin: 0 auto; }
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--card-border);
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      padding: 4px 12px;
      border-radius: 9999px;
      background: rgba(16, 185, 129, 0.15);
      color: var(--success);
      font-weight: 600;
    }
    .status-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--success);
      box-shadow: 0 0 8px var(--success);
    }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; margin-bottom: 24px; }
    .card {
      background: var(--card-bg);
      border: 1px solid var(--card-border);
      border-radius: 12px;
      padding: 20px;
    }
    .card h3 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); margin-bottom: 12px; }
    .mono-box {
      background: #060910;
      border: 1px solid var(--card-border);
      border-radius: 8px;
      padding: 10px 14px;
      font-family: var(--font-mono);
      font-size: 13px;
      color: #93c5fd;
      display: flex;
      justify-content: space-between;
      align-items: center;
      word-break: break-all;
    }
    .btn {
      background: var(--accent);
      color: white;
      border: none;
      padding: 8px 14px;
      border-radius: 6px;
      font-weight: 500;
      font-size: 13px;
      cursor: pointer;
      transition: background 0.2s;
    }
    .btn:hover { background: var(--accent-hover); }
    .btn-secondary { background: #374151; color: var(--text); }
    .btn-secondary:hover { background: #4b5563; }
    .console-input {
      display: flex;
      gap: 8px;
      margin-top: 12px;
    }
    input[type="text"] {
      flex: 1;
      background: #060910;
      border: 1px solid var(--card-border);
      border-radius: 6px;
      padding: 10px 14px;
      color: var(--text);
      font-family: var(--font-mono);
      font-size: 13px;
    }
    input[type="text"]:focus { outline: 1px solid var(--accent); border-color: var(--accent); }
    .output-pre {
      background: #060910;
      border: 1px solid var(--card-border);
      border-radius: 8px;
      padding: 14px;
      font-family: var(--font-mono);
      font-size: 12px;
      color: #d1d5db;
      max-height: 280px;
      overflow-y: auto;
      white-space: pre-wrap;
      margin-top: 12px;
    }
    .table-container { overflow-x: auto; margin-top: 8px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { padding: 10px 12px; text-align: left; border-bottom: 1px solid var(--card-border); }
    th { color: var(--text-muted); font-weight: 500; }
    .exit-ok { color: var(--success); font-weight: 600; font-family: var(--font-mono); }
    .exit-err { color: var(--danger); font-weight: 600; font-family: var(--font-mono); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <h2>⚡ ChatGPT Local Shell Runner</h2>
        <span class="status-badge"><span class="status-dot"></span> Online v${VERSION}</span>
      </div>
      <div>
        <button class="btn btn-secondary" onclick="copyPrompt()">📋 Copy System Prompt</button>
      </div>
    </header>

    <div class="grid">
      <div class="card">
        <h3>Runner Configuration</h3>
        <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 8px;">Address: <strong style="color:var(--text)">http://${escapeHtml(HOST)}:${PORT}</strong></p>
        <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 12px;">Allowed Root: <strong style="color:var(--text)">${escapeHtml(ALLOWED_ROOT)}</strong></p>
        <div class="mono-box">
          <span id="tokenText">••••••••••••••••••••••••</span>
          <button class="btn btn-secondary" style="padding:4px 8px; font-size:11px;" onclick="toggleToken(this)">Show</button>
          <button class="btn" style="padding:4px 8px; font-size:11px; margin-left:6px;" onclick="copyToken()">Copy Token</button>
        </div>
      </div>

      <div class="card">
        <h3>Extension Setup</h3>
        <ol style="font-size: 13px; color: var(--text-muted); padding-left: 20px; line-height: 1.8;">
          <li>Load <code>extension/</code> folder as unpacked in Chrome / Brave / Edge.</li>
          <li>Paste the <strong>Bearer Token</strong> into the extension popup.</li>
          <li>Open <a href="https://chatgpt.com" target="_blank" style="color:var(--accent); text-decoration:none;">chatgpt.com</a> and paste the System Prompt.</li>
          <li>Enjoy autonomous local terminal agent execution!</li>
        </ol>
      </div>
    </div>

    <div class="card" style="margin-bottom: 24px;">
      <h3>Interactive Shell Test</h3>
      <div class="console-input">
        <input type="text" id="testCmd" placeholder="echo 'Hello from ChatGPT Local Shell!' && uname -a" value="echo 'Runner v${VERSION} is working!' && date">
        <button class="btn" onclick="runTestCmd()">Execute</button>
      </div>
      <pre id="testOutput" class="output-pre" style="display:none;"></pre>
    </div>

    <div class="card">
      <h3>Recent Executions</h3>
      <div class="table-container">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Command</th>
              <th>Exit Code</th>
              <th>Duration</th>
            </tr>
          </thead>
          <tbody id="historyBody">
            <tr><td colspan="4" style="text-align:center; color:var(--text-muted);">No commands executed yet.</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <script>
    const REAL_TOKEN = ${JSON.stringify(AUTH_TOKEN).replace(/</g, "\\u003c")};
    let tokenVisible = false;

    function toggleToken(btn) {
      tokenVisible = !tokenVisible;
      document.getElementById("tokenText").textContent = tokenVisible ? REAL_TOKEN : "••••••••••••••••••••••••";
      if (btn) btn.textContent = tokenVisible ? "Hide" : "Show";
    }

    async function copyText(value) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(value);
          return;
        }
        const area = document.createElement("textarea");
        area.value = value;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const copied = document.execCommand("copy");
        area.remove();
        if (!copied) throw new Error("Clipboard permission denied");
      } catch (err) {
        throw new Error("Clipboard failed: " + (err?.message || err));
      }
    }

    async function copyToken() {
      try {
        await copyText(REAL_TOKEN);
        alert("Bearer Token copied to clipboard!");
      } catch (err) {
        alert(err.message);
      }
    }

    async function copyPrompt() {
      const tick = String.fromCharCode(96);
      let prompt = [
        "Bạn đang kết nối với máy thật của tôi qua **Local Shell Bridge**.",
        "Chỉ khi **tôi yêu cầu** đọc/sửa file, chạy test/build hoặc thực thi lệnh trên máy tôi, hãy xuất **DUY NHẤT một** code block " + tick + "shell-exec" + tick + " ở cuối phản hồi, ví dụ:",
        "",
        tick.repeat(3) + "shell-exec",
        "ls -la",
        tick.repeat(3),
        "",
        "### Quy Tắc Thực Thi (Bắt Buộc)",
        "1. **Không tự ý hành động khi khởi tạo**: Nếu tin nhắn chỉ cung cấp hướng dẫn kết nối và ngữ cảnh dự án mà **chưa có yêu cầu công việc cụ thể**, **KHÔNG** xuất block " + tick + "shell-exec" + tick + " và không tự ý chạy lệnh kiểm tra, đọc file hay chạy test — chỉ xác nhận ngắn gọn đã sẵn sàng và chờ yêu cầu của tôi.",
        "2. **1 lượt = 1 block " + tick + "shell-exec" + tick + "**: KHÔNG xuất nhiều block " + tick + "shell-exec" + tick + " trong cùng một câu trả lời. Sau khi xuất block, DỪNG lại và chờ phản hồi " + tick + "[Local Shell Result]" + tick + " rồi mới đi bước tiếp theo.",
        "3. **Không dùng sandbox nội bộ**: Mọi thao tác kiểm tra dự án thật đều chạy qua " + tick + "shell-exec" + tick + ". Nếu chỉ viết ví dụ minh họa cho tôi đọc tham khảo, dùng " + tick.repeat(3) + "bash (KHÔNG dùng " + tick + "shell-exec" + tick + ").",
        "4. **Giữ nguyên " + tick + "cwd" + tick + " theo phiên**: Thư mục làm việc được lưu xuyên suốt cuộc chat; sau khi " + tick + "cd <project>" + tick + ", các lượt sau không cần " + tick + "cd" + tick + " lại.",
        "5. **Quy trình làm việc chuẩn**:",
        "   - Đọc trước khi sửa: dùng " + tick + "cls-file outline" + tick + " / " + tick + "cls-file search" + tick + " / " + tick + "cls-file read" + tick + " (khớp 100% nội dung gốc trước khi patch).",
        "   - Xử lý Post-Edit Diagnostics: ngay sau mỗi lần ghi/sửa file, hệ thống tự kiểm tra lỗi cú pháp/TypeScript/Python; nếu thấy cảnh báo " + tick + "⚠️ [Post-Edit Diagnostics]" + tick + ", hãy sửa ngay ở lượt kế tiếp.",
        "   - Gọn output & tránh treo: không dùng lệnh tương tác (" + tick + "vim" + tick + ", " + tick + "less" + tick + ", " + tick + "git add -p" + tick + ", " + tick + "npm init" + tick + "); khi output dài bị cắt và lưu vào " + tick + ".cls-logs/" + tick + ", dùng " + tick + "cls-file read" + tick + " để đọc đúng đoạn cần thiết.",
        "",
        "### Công Cụ " + tick + "cls-file" + tick + " (Ưu Tiên Dùng Thay " + tick + "sed" + tick + "/" + tick + "awk" + tick + "/" + tick + "cat <<EOF" + tick + ")",
        "- " + tick + "cls-file outline <path>" + tick + " — liệt kê class, function, interface, type kèm số dòng",
        "- " + tick + "cls-file read <path> [start] [end]" + tick + " — đọc file kèm số dòng (tối đa 250 dòng/lần)",
        "- " + tick + "cls-file search <pattern> [path]" + tick + " — tìm chuỗi/regex trong dự án",
        "- " + tick + "cls-file patch <path> <<'EOF'" + tick + " — sửa theo khối " + tick + "<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE" + tick,
        "- " + tick + "cls-file multi-patch <<'EOF'" + tick + " — sửa đồng thời nhiều file với các mục " + tick + "=== FILE: <path> ===" + tick,
        "- " + tick + "cls-file replace-lines <path> <start> <end> <<'EOF'" + tick + " — thay thế khoảng dòng",
        "- " + tick + "cls-file write <path> <<'EOF'" + tick + " — tạo mới hoặc ghi đè file nguyên tử",
        "- " + tick + "cls-file undo <path>" + tick + " / " + tick + "cls-file history <path>" + tick + " — hoàn tác hoặc xem lịch sử backup"
      ].join(String.fromCharCode(10));

      try {
        const res = await fetch("/context", {
          headers: { Authorization: "Bearer " + REAL_TOKEN },
        });
        const data = await res.json();
        if (res.ok && data && data.ok && data.formatted) {
          prompt += String.fromCharCode(10).repeat(2) + data.formatted;
        }
      } catch (err) {
        console.warn("Could not load project context:", err);
      }

      try {
        await copyText(prompt);
        alert("System prompt + project context copied to clipboard!");
      } catch (err) {
        alert(err.message);
      }
    }

    async function runTestCmd() {
      const cmd = document.getElementById("testCmd").value.trim();
      if (!cmd) return;
      const pre = document.getElementById("testOutput");
      pre.style.display = "block";
      pre.textContent = "Running: " + cmd + "...";

      try {
        const res = await fetch("/exec", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": "Bearer " + REAL_TOKEN
          },
          body: JSON.stringify({ command: cmd })
        });
        const data = await res.json();
        pre.textContent = [
          "[exit " + data.exitCode + " · " + data.durationMs + "ms]",
          data.stdout || "",
          data.stderr ? "[stderr]\\n" + data.stderr : ""
        ].filter(Boolean).join("\\n");
        loadHistory();
      } catch (err) {
        pre.textContent = "Error executing command: " + err.message;
      }
    }

    function escHtml(s) {
      return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }

    async function loadHistory() {
      try {
        const res = await fetch("/history", {
          headers: { "Authorization": "Bearer " + REAL_TOKEN }
        });
        const list = await res.json();
        const tbody = document.getElementById("historyBody");
        if (!list.length) return;
        tbody.innerHTML = list.map(item =>
          "<tr>" +
          '<td style="color:var(--text-muted); font-size:12px;">' + escHtml(item.timestamp) + "</td>" +
          "<td><code>" + escHtml(item.command) + "</code></td>" +
          '<td class="' + (item.ok ? "exit-ok" : "exit-err") + '">' + escHtml(item.exitCode) + "</td>" +
          '<td style="color:var(--text-muted);">' + escHtml(item.durationMs) + "ms</td>" +
          "</tr>"
        ).join("");
      } catch {}
    }

    loadHistory();
  </script>
</body>
</html>`;
}

Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req) {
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

        if (nextRoot !== ALLOWED_ROOT) {
          ALLOWED_ROOT = nextRoot;
          sessions.clear();
        }

        return Response.json(
          { ok: true, projectRoot: ALLOWED_ROOT, allowedRoot: ALLOWED_ROOT },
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
      let subdirs: string[] = [];
      try {
        subdirs = fs
          .readdirSync(ALLOWED_ROOT, { withFileTypes: true })
          .filter((d) => d.isDirectory() && !d.name.startsWith("."))
          .map((d) => path.join(ALLOWED_ROOT, d.name))
          .slice(0, 30);
      } catch {}

      return Response.json(
        {
          ok: true,
          version: VERSION,
          allowedRoot: ALLOWED_ROOT,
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

      const filesystemRoot = path.parse(targetDir).root;
      const isFilesystemRoot = targetDir === filesystemRoot;
      const limit = 250;
      return Response.json(
        {
          ok: true,
          cwd: targetDir,
          parent: isFilesystemRoot ? null : path.dirname(targetDir),
          isRoot: targetDir === ALLOWED_ROOT,
          isFilesystemRoot,
          projectRoot: ALLOWED_ROOT,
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
      const sessionId = sanitizeSessionId(
        url.searchParams.get("sessionId") || req.headers.get("x-session-id")
      );

      if (req.method === "GET" && url.pathname === "/checkpoint") {
        if (!sessionId) {
          return Response.json({ ok: false, error: "Missing sessionId" }, { status: 400, headers });
        }
        const safeSlug = sessionId.replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 128);
        const journalPath = path.join(ALLOWED_ROOT, ".cls-backups", "_turns", safeSlug, "journal.jsonl");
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
          .filter(Boolean) as Array<{
            sessionId: string;
            executionId: string;
            snapshotId: string;
            targetPath: string;
            existed: boolean;
            operation: string;
            timestamp: string;
          }>;

        const turns: Array<{ executionId: string; files: string[]; timestamp: string }> = [];
        for (const item of entries) {
          const rel = path.relative(ALLOWED_ROOT, item.targetPath) || item.targetPath;
          const last = turns[turns.length - 1];
          if (last && last.executionId === item.executionId) {
            if (!last.files.includes(rel)) last.files.push(rel);
            last.timestamp = item.timestamp;
          } else {
            turns.push({ executionId: item.executionId, files: [rel], timestamp: item.timestamp });
          }
        }

        const uniqueFiles = [...new Set(entries.map((e) => path.relative(ALLOWED_ROOT, e.targetPath) || e.targetPath))];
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
        const turnDir = path.join(ALLOWED_ROOT, ".cls-backups", "_turns", safeSlug);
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
          .filter(Boolean) as Array<{
            sessionId: string;
            executionId: string;
            snapshotId: string;
            targetPath: string;
            existed: boolean;
            operation: string;
            timestamp: string;
          }>;

        if (entries.length === 0) {
          return Response.json({ ok: false, error: "Checkpoint journal is empty" }, { status: 404, headers });
        }

        let toRevert: typeof entries = [];
        let remaining: typeof entries = [];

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
              // Parent directory no longer exists: validate nearest existing ancestor is inside ALLOWED_ROOT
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
              if (!isPathInsideRoot(ALLOWED_ROOT, realAncestor)) {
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
              if (!isPathInsideRoot(ALLOWED_ROOT, reconstructedParent)) {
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
            if (!isPathInsideRoot(ALLOWED_ROOT, reconstructedFile)) {
              return Response.json(
                { ok: false, error: `Rollback target outside ALLOWED_ROOT: ${reconstructedFile}` },
                { status: 403, headers }
              );
            }
            const relFile = path.relative(ALLOWED_ROOT, reconstructedFile);
            const fileSlug = relFile.replace(/[^a-zA-Z0-9._-]/g, "_") || "root-file";
            const bakDir = path.join(ALLOWED_ROOT, ".cls-backups", fileSlug);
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

            // Existing file's parent directory was deleted before rollback: recreate safely inside ALLOWED_ROOT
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
          if (!isPathInsideRoot(ALLOWED_ROOT, resolvedFile)) {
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
            if (!isPathInsideRoot(ALLOWED_ROOT, realTarget)) {
              return Response.json(
                { ok: false, error: `Rollback target resolves outside ALLOWED_ROOT: ${realTarget}` },
                { status: 403, headers }
              );
            }
          } catch (err: any) {
            if (err?.code !== "ENOENT") throw err;
          }
          const relFile = path.relative(ALLOWED_ROOT, resolvedFile);
          const fileSlug = relFile.replace(/[^a-zA-Z0-9._-]/g, "_") || "root-file";
          const bakDir = path.join(ALLOWED_ROOT, ".cls-backups", fileSlug);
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
            cwd: session?.cwd || ALLOWED_ROOT,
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
        active.killTimer = setTimeout(() => {
          try {
            if (active.proc.pid && process.platform !== "win32") {
              process.kill(-active.proc.pid, "SIGKILL");
            } else {
              active.proc.kill("SIGKILL");
            }
          } catch {}
        }, 1500);
      } catch (err: any) {
        return Response.json({ ok: false, error: err.message }, { status: 500, headers });
      }

      activeProcesses.delete(executionId);
      return Response.json({ ok: true, cancelled: true, executionId }, { headers });
    }

    // Command execution endpoint
    if (req.method === "POST" && url.pathname === "/exec") {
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
      const scriptsDir = path.join(import.meta.dir, "scripts");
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

      const proc = Bun.spawn([shellBin, "-lc", wrappedCommand], {
        cwd: safeCwd,
        detached: process.platform !== "win32",
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          PATH: nextPath,
          ALLOWED_ROOT,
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

        clearTimeout(timer);
        const entry = activeProcesses.get(executionId);
        if (entry?.killTimer) clearTimeout(entry.killTimer);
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
        clearTimeout(timer);
        const entry = activeProcesses.get(executionId);
        if (entry?.killTimer) clearTimeout(entry.killTimer);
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

    return Response.json({ ok: false, error: "Not found" }, { status: 404, headers });
  },
});

console.log(`\n======================================================`);
console.log(`🚀 [chatgpt-local-shell v${VERSION}] Runner started!`);
console.log(`🌐 Dashboard:    http://${HOST}:${PORT}`);
console.log(`📂 Allowed Root: ${ALLOWED_ROOT}`);
console.log(`🔑 Auth Token:   ${AUTH_TOKEN}`);
console.log(`======================================================\n`);
