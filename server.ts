import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";

const VERSION = "1.2.0";
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 19888);

// Default to ~/Projects if exists, otherwise fallback to current working directory or home
function resolveInitialAllowedRoot(): string {
  const envRoot = process.env.ALLOWED_ROOT?.trim();
  if (envRoot) {
    try {
      return fs.realpathSync(path.resolve(envRoot));
    } catch {
      console.warn(`[Runner] Configured ALLOWED_ROOT does not exist: ${envRoot}`);
    }
  }

  const defaultProjects = path.join(os.homedir(), "Projects");
  try {
    if (fs.existsSync(defaultProjects)) {
      return fs.realpathSync(defaultProjects);
    }
  } catch {}

  return fs.realpathSync(os.homedir());
}

const ALLOWED_ROOT = resolveInitialAllowedRoot();
const MAX_OUTPUT_CHARS = 32000;
const DEFAULT_TIMEOUT_MS = 30000;
const MAX_TIMEOUT_MS = 300000; // 5 minutes

function getOrCreateToken(): string {
  if (process.env.SHELL_RUNNER_TOKEN?.trim()) {
    return process.env.SHELL_RUNNER_TOKEN.trim();
  }

  const candidateDirs = [
    path.join(os.homedir(), ".chatgpt-local-shell"),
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

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const allowed =
    origin === "https://chatgpt.com" ||
    origin.startsWith("chrome-extension://") ||
    origin.startsWith("moz-extension://") ||
    origin.startsWith("http://127.0.0.1") ||
    origin.startsWith("http://localhost");

  return {
    "Access-Control-Allow-Origin": allowed ? origin : "https://chatgpt.com",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Execution-Id",
    "Vary": "Origin",
  };
}

function resolveSafeCwd(requestedCwd?: string): string {
  const target = requestedCwd?.trim() ? path.resolve(requestedCwd.trim()) : ALLOWED_ROOT;
  const real = fs.realpathSync(target);
  if (real !== ALLOWED_ROOT && !real.startsWith(ALLOWED_ROOT + path.sep)) {
    throw new Error(`CWD must be inside allowed root: ${ALLOWED_ROOT} (attempted ${real})`);
  }
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Target path is not a directory: ${real}`);
  }
  return real;
}

function truncateOutput(text: string, maxLen = MAX_OUTPUT_CHARS): string {
  if (text.length <= maxLen) return text;
  const headLen = Math.floor(maxLen * 0.55);
  const tailLen = Math.floor(maxLen * 0.40);
  const head = text.slice(0, headLen);
  const tail = text.slice(-tailLen);
  return `${head}\n\n... [truncated ${text.length - (headLen + tailLen)} chars] ...\n\n${tail}`;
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

interface ActiveProcess {
  id: string;
  command: string;
  cwd: string;
  startedAt: number;
  proc: any;
  timer: any;
}

const activeProcesses = new Map<string, ActiveProcess>();
const recentExecutions: Array<{
  id: string;
  command: string;
  cwd: string;
  exitCode: number | null;
  durationMs: number;
  timestamp: string;
  ok: boolean;
}> = [];

function recordExecution(entry: (typeof recentExecutions)[0]) {
  recentExecutions.unshift(entry);
  if (recentExecutions.length > 50) {
    recentExecutions.pop();
  }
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
        <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 8px;">Address: <strong style="color:var(--text)">http://${HOST}:${PORT}</strong></p>
        <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 12px;">Allowed Root: <strong style="color:var(--text)">${ALLOWED_ROOT}</strong></p>
        <div class="mono-box">
          <span id="tokenText">••••••••••••••••••••••••</span>
          <button class="btn btn-secondary" style="padding:4px 8px; font-size:11px;" onclick="toggleToken()">Show</button>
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
    const REAL_TOKEN = "${AUTH_TOKEN}";
    let tokenVisible = false;

    function toggleToken() {
      tokenVisible = !tokenVisible;
      document.getElementById("tokenText").textContent = tokenVisible ? REAL_TOKEN : "••••••••••••••••••••••••";
      event.target.textContent = tokenVisible ? "Hide" : "Show";
    }

    function copyToken() {
      navigator.clipboard.writeText(REAL_TOKEN);
      alert("Bearer Token copied to clipboard!");
    }

    function copyPrompt() {
      const prompt = \`Bạn đang làm việc với một cầu nối shell cục bộ trên máy tính của tôi (giống Codex).
Khi cần kiểm tra file, đọc code, sửa file hoặc chạy lệnh trên máy tôi, hãy xuất ĐÚNG một code block có ngôn ngữ là \\\`shell-exec\\\` chứa lệnh bash cần chạy, ví dụ:

\\\\\`\\\\\`\\\\\`shell-exec
ls -la
\\\\\`\\\\\`\\\\\`

Quy tắc:
- Chỉ xuất lệnh \\\`shell-exec\\\` khi cần thao tác trên máy thật, KHÔNG dùng sandbox nội bộ của bạn.
- Chờ tôi (hoặc extension) gửi lại kết quả \\\`[Local Shell Result]\\\` rồi mới tiếp tục bước tiếp theo.
- Ưu tiên lệnh ngắn gọn, an toàn, không in output quá dài.\`;
      navigator.clipboard.writeText(prompt);
      alert("System prompt copied to clipboard!");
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

    async function loadHistory() {
      try {
        const res = await fetch("/history", {
          headers: { "Authorization": "Bearer " + REAL_TOKEN }
        });
        const list = await res.json();
        const tbody = document.getElementById("historyBody");
        if (!list.length) return;
        tbody.innerHTML = list.map(item => \`
          <tr>
            <td style="color:var(--text-muted); font-size:12px;">\${item.timestamp}</td>
            <td><code>\${item.command}</code></td>
            <td class="\${item.ok ? 'exit-ok' : 'exit-err'}">\${item.exitCode}</td>
            <td style="color:var(--text-muted);">\${item.durationMs}ms</td>
          </tr>
        \`).join("");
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

    // Dashboard root page
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return new Response(getDashboardHtml(), {
        headers: {
          ...headers,
          "Content-Type": "text/html; charset=utf-8",
        },
      });
    }

    // Health check endpoint (public)
    if (req.method === "GET" && url.pathname === "/health") {
      return Response.json(
        {
          ok: true,
          version: VERSION,
          allowedRoot: ALLOWED_ROOT,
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
        },
        { headers }
      );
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
        active.proc.kill("SIGTERM");
        setTimeout(() => {
          try {
            active.proc.kill("SIGKILL");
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
        timeoutMs?: number;
        force?: boolean;
        executionId?: string;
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

      let safeCwd: string;
      try {
        safeCwd = resolveSafeCwd(body.cwd);
      } catch (err: any) {
        return Response.json({ ok: false, error: err?.message || "Invalid cwd" }, { status: 400, headers });
      }

      const timeoutMs = Math.min(
        Math.max(Number(body.timeoutMs) || DEFAULT_TIMEOUT_MS, 1000),
        MAX_TIMEOUT_MS
      );

      const executionId = body.executionId || crypto.randomUUID();
      const started = Date.now();

      // Determine shell binary
      const shellBin = process.env.SHELL || "bash";
      const proc = Bun.spawn([shellBin, "-lc", command], {
        cwd: safeCwd,
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          PAGER: "cat",
          GIT_PAGER: "cat",
        },
      });

      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          proc.kill("SIGKILL");
        } catch {}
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
        const [stdoutRaw, stderrRaw, exitCode] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);

        clearTimeout(timer);
        activeProcesses.delete(executionId);

        const durationMs = Date.now() - started;
        const ok = !timedOut && exitCode === 0;

        recordExecution({
          id: executionId,
          command: command.length > 80 ? command.slice(0, 77) + "..." : command,
          cwd: safeCwd,
          exitCode: timedOut ? -1 : exitCode,
          durationMs,
          timestamp: new Date().toLocaleTimeString(),
          ok,
        });

        return Response.json(
          {
            ok,
            executionId,
            exitCode: timedOut ? -1 : exitCode,
            timedOut,
            cwd: safeCwd,
            durationMs,
            stdout: truncateOutput(stdoutRaw),
            stderr: truncateOutput(stderrRaw),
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
