import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { startTestServer, type TestServerContext } from "./helpers/test-server.ts";

let server: TestServerContext;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.stop();
});

describe("ChatGPT Local Shell Runner Server — Core", () => {
  test("GET /health should return status ok and version without exposing allowedRoot", async () => {
    const res = await fetch(`${server.baseUrl}/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.version).toBe("1.6.5");
    expect(data.port).toBe(server.port);
    expect(data.allowedRoot).toBeUndefined();
  });

  test("OPTIONS /exec should allow Gemini origin via CORS", async () => {
    const res = await fetch(`${server.baseUrl}/exec`, {
      method: "OPTIONS",
      headers: { Origin: "https://gemini.google.com" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://gemini.google.com");
  });

  test("OPTIONS /exec should allow X-Output-Mode and supported platform origins while rejecting untrusted origins", async () => {
    const allowedOrigins = [
      "https://chat.deepseek.com",
      "https://chat.qwen.ai",
      "https://copilot.com",
      "https://copilot.microsoft.com",
      "https://chat.z.ai",
      "https://ptero.pro",
      "http://127.0.0.1:19888",
      "http://localhost:3000",
    ];
    for (const origin of allowedOrigins) {
      const res = await fetch(`${server.baseUrl}/exec`, {
        method: "OPTIONS",
        headers: { Origin: origin },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(origin);
      expect(res.headers.get("Access-Control-Allow-Headers")).toContain("X-Output-Mode");
    }

    const blockedOrigins = [
      "https://evil.example",
      "http://localhost.evil.com",
      "http://127.0.0.1.evil.com",
    ];
    for (const origin of blockedOrigins) {
      const res = await fetch(`${server.baseUrl}/exec`, {
        method: "OPTIONS",
        headers: { Origin: origin },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });

  test("GET / should serve dashboard with valid JavaScript and working button handlers", async () => {
    const res = await fetch(`${server.baseUrl}/`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("ChatGPT Local Shell Runner");
    expect(text).toContain("Interactive Shell Test");

    const scriptMatch = text.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();
    const script = scriptMatch?.[1] || "";

    expect(() => new Bun.Transpiler({ loader: "js" }).transformSync(script)).not.toThrow();

    for (const handler of ["toggleToken", "copyToken", "copyPrompt", "runTestCmd"]) {
      expect(script).toContain("function " + handler + "(");
    }

    for (const markup of [
      'onclick="toggleToken(this)"',
      'onclick="copyToken()"',
      'onclick="copyPrompt()"',
      'onclick="runTestCmd()"',
    ]) {
      expect(text).toContain(markup);
    }

    expect(script).toContain("tick.repeat(3)");
    expect(script).toContain("escHtml(item.command)");
  });

  test("GET / should omit CORS headers and include security headers", async () => {
    for (const pathname of ["/", "/index.html"]) {
      const res = await fetch(`${server.baseUrl}${pathname}`, {
        headers: { Origin: "https://chatgpt.com" },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
  });

  test("POST /exec without token should return 401 Unauthorized", async () => {
    const res = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "echo 'hello'" }),
    });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.ok).toBe(false);
  });

  test("POST /exec with valid token should execute command successfully", async () => {
    const res = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ command: "echo 'local runner test output'" }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.exitCode).toBe(0);
    expect(data.stdout.trim()).toBe("local runner test output");
    expect(data.durationMs).toBeGreaterThanOrEqual(0);
  });

  test("POST /exec should block dangerous command by default", async () => {
    const res = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ command: "rm -rf /" }),
    });
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.ok).toBe(false);
    expect(data.isDangerous).toBe(true);
  });

  test("POST /exec should reject CWD outside ALLOWED_ROOT", async () => {
    const res = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ command: "ls", cwd: "/tmp" }),
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.ok).toBe(false);
    expect(data.error).toContain("allowed root");
  });

  test("GET /info should return system information and directory list", async () => {
    const res = await fetch(`${server.baseUrl}/info`, {
      headers: server.authHeaders(),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.version).toBe("1.6.5");
    expect(data.platform).toBeDefined();
    expect(Array.isArray(data.subdirs)).toBe(true);
  });

  test("GET /directories should require Bearer authentication", async () => {
    const res = await fetch(`${server.baseUrl}/directories`);
    expect(res.status).toBe(401);
  });

  test("GET /directories should expose project, home and filesystem navigation", async () => {
    const res = await fetch(`${server.baseUrl}/directories`, {
      headers: server.authHeaders(),
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.cwd).toBe(fs.realpathSync(server.repoRoot));
    expect(data.isRoot).toBe(true);
    expect(data.isFilesystemRoot).toBe(false);
    expect(data.parent).toBe(path.dirname(data.cwd));
    expect(data.homeDirectory).toBe(os.homedir());
    expect(data.filesystemRoot).toBe(path.parse(data.cwd).root);
    expect(Array.isArray(data.directories)).toBe(true);

    for (const directory of data.directories) {
      expect(directory.name).toBe(path.basename(directory.path));
      expect(path.dirname(directory.path)).toBe(data.cwd);
    }
  });

  test("GET /directories should browse outside the active project root", async () => {
    const outsidePath = os.tmpdir();
    const res = await fetch(
      `${server.baseUrl}/directories?cwd=${encodeURIComponent(outsidePath)}`,
      { headers: server.authHeaders() }
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.cwd).toBe(fs.realpathSync(outsidePath));
    expect(
      data.directories.some((entry: { path: string }) => entry.path === fs.realpathSync(server.projectDir))
    ).toBe(true);
  });

  test("POST /project-root should require Bearer authentication", async () => {
    const res = await fetch(`${server.baseUrl}/project-root`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: server.projectDir }),
    });
    expect(res.status).toBe(401);
  });

  test("POST /project-root should activate and persist a project outside the initial root", async () => {
    try {
      const res = await fetch(`${server.baseUrl}/project-root`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ path: server.projectDir }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.projectRoot).toBe(fs.realpathSync(server.projectDir));

      const configPath = path.join(server.stateDir, "project.json");
      const saved = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      expect(saved.projectRoot).toBe(fs.realpathSync(server.projectDir));

      const infoRes = await fetch(`${server.baseUrl}/info`, {
        headers: server.authHeaders(),
      });
      const infoData = await infoRes.json();
      expect(infoData.allowedRoot).toBe(fs.realpathSync(server.projectDir));

      const markerPath = path.join(server.projectDir, "project-root-check.txt");
      const execRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          command: "cls-file write project-root-check.txt <<'EOF'\nproject root active\nEOF",
          cwd: server.projectDir,
        }),
      });

      expect(execRes.status).toBe(200);
      expect((await execRes.json()).ok).toBe(true);
      expect(fs.readFileSync(markerPath, "utf-8")).toBe("project root active\n");

      const blockedRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ command: "pwd", cwd: server.repoRoot }),
      });

      expect(blockedRes.status).toBe(400);
      expect((await blockedRes.json()).error).toContain("allowed root");
    } finally {
      const restoreRes = await fetch(`${server.baseUrl}/project-root`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ path: server.repoRoot }),
      });
      expect(restoreRes.status).toBe(200);
    }
  });

  test("POST /cancel should terminate a long-running process", async () => {
    const executionId = "test-cancel-exec-001";
    const execPromise = fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        command: "sleep 10",
        executionId,
      }),
    });

    await new Promise((r) => setTimeout(r, 150));

    const cancelRes = await fetch(`${server.baseUrl}/cancel`, {
      method: "POST",
      headers: server.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ executionId }),
    });
    expect(cancelRes.status).toBe(200);
    const cancelData = await cancelRes.json();
    expect(cancelData.ok).toBe(true);
    expect(cancelData.cancelled).toBe(true);

    const execRes = await execPromise;
    const execData = await execRes.json();
    expect(execData.ok).toBe(false);
  });

  test("GET /history should record executed commands", async () => {
    const res = await fetch(`${server.baseUrl}/history`, {
      headers: server.authHeaders(),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);
  });

  test("POST /exec should strip SHELL_RUNNER_TOKEN and CLS_STATE_DIR from child env", async () => {
    const res = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        command: 'printf "tok=[%s] state=[%s]" "${SHELL_RUNNER_TOKEN:-}" "${CLS_STATE_DIR:-}"',
      }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.stdout).toBe("tok=[] state=[]");
  });

  test("POST /exec and POST /cancel should require application/json Content-Type", async () => {
    for (const endpoint of ["/exec", "/cancel"]) {
      const res = await fetch(`${server.baseUrl}${endpoint}`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "text/plain" }),
        body: JSON.stringify({ command: "echo blocked" }),
      });
      expect(res.status).toBe(415);
      const data = await res.json();
      expect(data.ok).toBe(false);
    }
  });

  test("POST /exec should enforce TTY guard through quotes and git global flags", async () => {
    for (const command of ["echo 'a\\' && vim x", 'echo "ok\\\\" && git -C . commit']) {
      const res = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ command }),
      });
      expect(res.status).toBe(422);
      const data = await res.json();
      expect(data.ok).toBe(false);
      expect(data.isInteractiveBlocked).toBe(true);
    }
  });
});
