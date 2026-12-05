import { SYSTEM_PROMPT } from "../shared/prompt.ts";
import { AUTH_TOKEN, getAllowedRoot, HOST, PORT, VERSION } from "./config.ts";
import { escapeHtml } from "./security.ts";

// Built-in Web Dashboard HTML
export function getDashboardHtml(): string {
  const allowedRoot = getAllowedRoot();
  const serializedPrompt = JSON.stringify(SYSTEM_PROMPT)
    .replace(/</g, "\\u003c")
    .replace(/```/g, '" + tick.repeat(3) + "');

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
        <p style="font-size: 13px; color: var(--text-muted); margin-bottom: 12px;">Allowed Root: <strong style="color:var(--text)">${escapeHtml(allowedRoot)}</strong></p>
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
      let prompt = ${serializedPrompt};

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
