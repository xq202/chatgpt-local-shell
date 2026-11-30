import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import * as path from "node:path";
import * as fs from "node:fs";

let serverProc: any;
const PORT = 19899;
const TEST_TOKEN = "test-token-chatgpt-local-shell-12345678";
const BASE_URL = `http://127.0.0.1:${PORT}`;

beforeAll(async () => {
  serverProc = Bun.spawn(["bun", "run", "server.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(PORT),
      SHELL_RUNNER_TOKEN: TEST_TOKEN,
      ALLOWED_ROOT: process.cwd(),
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  // Wait for server to come online
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
});

afterAll(() => {
  if (serverProc) {
    try {
      serverProc.kill("SIGKILL");
    } catch {}
  }
});

describe("ChatGPT Local Shell Runner Server", () => {
  test("GET /health should return status ok and version", async () => {
    const res = await fetch(`${BASE_URL}/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.version).toBe("1.2.0");
    expect(data.port).toBe(PORT);
  });

  test("GET / should serve the Web Dashboard HTML", async () => {
    const res = await fetch(`${BASE_URL}/`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("ChatGPT Local Shell Runner");
    expect(text).toContain("Interactive Shell Test");
  });

  test("POST /exec without token should return 401 Unauthorized", async () => {
    const res = await fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command: "echo 'hello'" }),
    });
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.ok).toBe(false);
  });

  test("POST /exec with valid token should execute command successfully", async () => {
    const res = await fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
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
    const res = await fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({ command: "rm -rf /" }),
    });
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.ok).toBe(false);
    expect(data.isDangerous).toBe(true);
  });

  test("POST /exec should reject CWD outside ALLOWED_ROOT", async () => {
    const res = await fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({ command: "ls", cwd: "/tmp" }),
    });
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.ok).toBe(false);
    expect(data.error).toContain("allowed root");
  });

  test("GET /info should return system information and directory list", async () => {
    const res = await fetch(`${BASE_URL}/info`, {
      headers: {
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.version).toBe("1.2.0");
    expect(data.platform).toBeDefined();
    expect(Array.isArray(data.subdirs)).toBe(true);
  });

  test("GET /history should record executed commands", async () => {
    const res = await fetch(`${BASE_URL}/history`, {
      headers: {
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(Array.isArray(data)).toBe(true);
    expect(data.length).toBeGreaterThan(0);
  });
});
