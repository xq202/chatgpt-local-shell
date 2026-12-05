import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import * as path from "node:path";
import * as fs from "node:fs";
import * as os from "node:os";

const TEST_STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cls-runner-state-"));
const TEST_PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "cls-runner-project-"));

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
      CLS_STATE_DIR: TEST_STATE_DIR,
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
  fs.rmSync(TEST_STATE_DIR, { recursive: true, force: true });
  fs.rmSync(TEST_PROJECT_DIR, { recursive: true, force: true });
});

describe("ChatGPT Local Shell Runner Server", () => {
  test("GET /health should return status ok and version without exposing allowedRoot", async () => {
    const res = await fetch(`${BASE_URL}/health`);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.version).toBe("1.6.3");
    expect(data.port).toBe(PORT);
    expect(data.allowedRoot).toBeUndefined();
  });

  test("OPTIONS /exec should allow Gemini origin via CORS", async () => {
    const res = await fetch(`${BASE_URL}/exec`, {
      method: "OPTIONS",
      headers: { Origin: "https://gemini.google.com" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://gemini.google.com");
  });

  test("GET / should serve dashboard with valid JavaScript and working button handlers", async () => {
    const res = await fetch(`${BASE_URL}/`);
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
    expect(data.version).toBe("1.6.3");
    expect(data.platform).toBeDefined();
    expect(Array.isArray(data.subdirs)).toBe(true);
  });

  test("GET /directories should require Bearer authentication", async () => {
    const res = await fetch(`${BASE_URL}/directories`);
    expect(res.status).toBe(401);
  });

  test("GET /directories should expose project, home and filesystem navigation", async () => {
    const res = await fetch(`${BASE_URL}/directories`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.cwd).toBe(fs.realpathSync(process.cwd()));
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
      `${BASE_URL}/directories?cwd=${encodeURIComponent(outsidePath)}`,
      { headers: { Authorization: `Bearer ${TEST_TOKEN}` } }
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.cwd).toBe(fs.realpathSync(outsidePath));
    expect(data.directories.some((entry: { path: string }) =>
      entry.path === fs.realpathSync(TEST_PROJECT_DIR)
    )).toBe(true);
  });

  test("POST /project-root should require Bearer authentication", async () => {
    const res = await fetch(`${BASE_URL}/project-root`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: TEST_PROJECT_DIR }),
    });
    expect(res.status).toBe(401);
  });

  test("POST /project-root should activate and persist a project outside the initial root", async () => {
    try {
      const res = await fetch(`${BASE_URL}/project-root`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ path: TEST_PROJECT_DIR }),
      });

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.projectRoot).toBe(fs.realpathSync(TEST_PROJECT_DIR));

      const configPath = path.join(TEST_STATE_DIR, "project.json");
      const saved = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      expect(saved.projectRoot).toBe(fs.realpathSync(TEST_PROJECT_DIR));

      const infoRes = await fetch(`${BASE_URL}/info`, {
        headers: { Authorization: `Bearer ${TEST_TOKEN}` },
      });
      const infoData = await infoRes.json();
      expect(infoData.allowedRoot).toBe(fs.realpathSync(TEST_PROJECT_DIR));

      const markerPath = path.join(TEST_PROJECT_DIR, "project-root-check.txt");
      const execRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({
          command: "cls-file write project-root-check.txt <<'EOF'\nproject root active\nEOF",
          cwd: TEST_PROJECT_DIR,
        }),
      });

      expect(execRes.status).toBe(200);
      expect((await execRes.json()).ok).toBe(true);
      expect(fs.readFileSync(markerPath, "utf-8")).toBe("project root active\n");

      const blockedRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: "pwd", cwd: process.cwd() }),
      });

      expect(blockedRes.status).toBe(400);
      expect((await blockedRes.json()).error).toContain("allowed root");
    } finally {
      const restoreRes = await fetch(`${BASE_URL}/project-root`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ path: process.cwd() }),
      });
      expect(restoreRes.status).toBe(200);
    }
  });

  test("POST /cancel should terminate a long-running process", async () => {
    const executionId = "test-cancel-exec-001";
    const execPromise = fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({
        command: "sleep 10",
        executionId,
      }),
    });

    await new Promise((r) => setTimeout(r, 150));

    const cancelRes = await fetch(`${BASE_URL}/cancel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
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

  test("cls-file helper should support write, read, patch, search, and ALLOWED_ROOT check", async () => {
    const tmpRel = ".tmp-cls-file-test.txt";
    const tmpAbs = path.join(process.cwd(), tmpRel);
    try {
      const cmd = [
        `cls-file write ${tmpRel} <<'INNER_EOF'`,
        `line one`,
        `const value = 42;`,
        `line three`,
        `INNER_EOF`,
        `cls-file read ${tmpRel} 2 3`,
        `cls-file patch ${tmpRel} <<'INNER_EOF'`,
        `<<<<<<< SEARCH`,
        `const value = 42;`,
        `=======`,
        `const value = 99;`,
        `>>>>>>> REPLACE`,
        `INNER_EOF`,
        `cls-file search "value = 99" ${tmpRel}`,
      ].join("\n");

      const res = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: cmd }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.stdout).toContain("2 | const value = 42;");
      expect(data.stdout).toContain("Patched .tmp-cls-file-test.txt");
      expect(data.stdout).toContain(".tmp-cls-file-test.txt:2: const value = 99;");

      const outsideRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: "cls-file read /etc/passwd" }),
      });
      const outsideData = await outsideRes.json();
      expect(outsideData.ok).toBe(false);
      expect(outsideData.stderr).toContain("outside ALLOWED_ROOT");
    } finally {
      if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs);
    }
  });

  test("Persistent Session should preserve cwd across requests and support GET/DELETE /session", async () => {
    const sessionId = "test-session-persist-001";
    const subDir = path.join(process.cwd(), "extension");

    // 1. Change directory inside session
    const res1 = await fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
        "X-Session-Id": sessionId,
      },
      body: JSON.stringify({ command: "cd extension && pwd" }),
    });
    expect(res1.status).toBe(200);
    const data1 = await res1.json();
    expect(data1.ok).toBe(true);
    expect(data1.cwd).toBe(subDir);
    expect(data1.stdout.trim()).toBe(subDir);

    // 2. Next command without cwd should automatically inherit extension/
    const res2 = await fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
        "X-Session-Id": sessionId,
      },
      body: JSON.stringify({ command: "pwd" }),
    });
    expect(res2.status).toBe(200);
    const data2 = await res2.json();
    expect(data2.ok).toBe(true);
    expect(data2.cwd).toBe(subDir);
    expect(data2.stdout.trim()).toBe(subDir);

    // 3. GET /session should report persisted cwd
    const getRes = await fetch(`${BASE_URL}/session?sessionId=${sessionId}`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(getRes.status).toBe(200);
    const getData = await getRes.json();
    expect(getData.ok).toBe(true);
    expect(getData.exists).toBe(true);
    expect(getData.cwd).toBe(subDir);
    expect(getData.commandCount).toBe(2);

    // 4. DELETE /session should clear session state
    const delRes = await fetch(`${BASE_URL}/session?sessionId=${sessionId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(delRes.status).toBe(200);
    const delData = await delRes.json();
    expect(delData.deleted).toBe(true);
  });

  test("GET /context should return directory tree, git info, and project guide", async () => {
    const res = await fetch(`${BASE_URL}/context`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.cwd).toBe(process.cwd());
    expect(data.tree).toContain("server.ts");
    expect(data.tree).toContain("extension/");
    expect(data.git.isGit).toBe(true);
    expect(typeof data.git.branch).toBe("string");
    expect(["AGENTS.md", "README.md"]).toContain(data.guide?.fileName);
    expect(data.formatted).toContain("--- Ngữ cảnh dự án hiện tại (Context Level: BALANCED) ---");
  });

  test("cls-file should auto-snapshot on write/patch and support history + undo", async () => {
    const tmpRel = ".tmp-cls-undo-test.txt";
    const tmpAbs = path.join(process.cwd(), tmpRel);
    try {
      if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs);

      // 1. Create new file with cls-file write
      const writeRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({
          command: "cls-file write " + tmpRel + " <<'IN_EOF'\nversion 1\nIN_EOF",
        }),
      });
      const writeData = await writeRes.json();
      expect(writeData.ok).toBe(true);
      expect(fs.readFileSync(tmpAbs, "utf-8")).toBe("version 1\n");

      // 2. Patch file to version 2
      const patchRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({
          command: "cls-file patch " + tmpRel + " <<'IN_EOF'\n<<<<<<< SEARCH\nversion 1\n=======\nversion 2\n>>>>>>> REPLACE\nIN_EOF",
        }),
      });
      const patchData = await patchRes.json();
      expect(patchData.ok).toBe(true);
      expect(fs.readFileSync(tmpAbs, "utf-8")).toBe("version 2\n");

      // 3. Check history shows 2 snapshots
      const histRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: `cls-file history ${tmpRel}` }),
      });
      const histData = await histRes.json();
      expect(histData.ok).toBe(true);
      expect(histData.stdout).toContain("patch (modified)");
      expect(histData.stdout).toContain("write (created-new)");

      // 4. First undo restores version 1
      const undo1Res = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: `cls-file undo ${tmpRel}` }),
      });
      const undo1Data = await undo1Res.json();
      expect(undo1Data.ok).toBe(true);
      expect(fs.readFileSync(tmpAbs, "utf-8")).toBe("version 1\n");

      // 5. Second undo removes newly created file
      const undo2Res = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: `cls-file undo ${tmpRel}` }),
      });
      const undo2Data = await undo2Res.json();
      expect(undo2Data.ok).toBe(true);
      expect(fs.existsSync(tmpAbs)).toBe(false);
    } finally {
      if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs);
    }
  });

  test("cls-file outline and multi-patch should extract symbols and patch multiple files atomically", async () => {
    const fileA = ".tmp-mp-a.ts";
    const fileB = ".tmp-mp-b.ts";
    const absA = path.join(process.cwd(), fileA);
    const absB = path.join(process.cwd(), fileB);

    try {
      fs.writeFileSync(absA, "export interface UserConfig {\n  name: string;\n}\n\nexport function greet(u: UserConfig) {\n  return u.name;\n}\n", "utf-8");
      fs.writeFileSync(absB, "import { greet } from './.tmp-mp-a';\nconst msg = greet({ name: 'Alice' });\n", "utf-8");

      const outlineRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: `cls-file outline ${fileA}` }),
      });
      const outlineData = await outlineRes.json();
      expect(outlineData.ok).toBe(true);
      expect(outlineData.stdout).toContain("[interface] interface UserConfig");
      expect(outlineData.stdout).toContain("[function] function greet(u: UserConfig)");

      const mpCmd = [
        "cls-file multi-patch <<'EOF'",
        `=== FILE: ${fileA} ===`,
        "<<<<<<< SEARCH",
        "  name: string;",
        "=======",
        "  name: string;\n  role: string;",
        ">>>>>>> REPLACE",
        `=== FILE: ${fileB} ===`,
        "<<<<<<< SEARCH",
        "const msg = greet({ name: 'Alice' });",
        "=======",
        "const msg = greet({ name: 'Alice', role: 'admin' });",
        ">>>>>>> REPLACE",
        "EOF",
      ].join("\n");

      const mpRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ command: mpCmd }),
      });
      const mpData = await mpRes.json();
      expect(mpData.ok).toBe(true);
      expect(fs.readFileSync(absA, "utf-8")).toContain("role: string;");
      expect(fs.readFileSync(absB, "utf-8")).toContain("role: 'admin'");
    } finally {
      if (fs.existsSync(absA)) fs.unlinkSync(absA);
      if (fs.existsSync(absB)) fs.unlinkSync(absB);
    }
  });

  test("Smart Output Truncation should persist full stdout to .cls-logs and include cls-file read hint", async () => {
    const res = await fetch(`${BASE_URL}/exec`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TEST_TOKEN}`,
      },
      body: JSON.stringify({
        command: `bun -e "console.log('LINE_START'); console.log('X'.repeat(40000)); console.log('LINE_END');"`,
      }),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.stdout).toContain("LINE_START");
    expect(data.stdout).toContain("LINE_END");
    expect(data.stdout).toContain("smart-truncated");
    expect(data.stdout).toContain(".cls-logs/");
    expect(data.stdout).toContain("cls-file read");
  });

  test("Post-Edit Diagnostics should automatically report JSON/TS syntax errors after write or patch", async () => {
    const badJsonRel = ".tmp-bad-diag.json";
    const badJsonAbs = path.join(process.cwd(), badJsonRel);
    const badTsRel = ".tmp-bad-diag.ts";
    const badTsAbs = path.join(process.cwd(), badTsRel);

    try {
      const jsonRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({
          command: `cls-file write ${badJsonRel} <<'EOF'\n{"broken": }\nEOF`,
        }),
      });
      const jsonData = await jsonRes.json();
      expect(jsonData.ok).toBe(true);
      expect(jsonData.stdout).toContain("[Post-Edit Diagnostics]");
      expect(jsonData.stdout).toContain("[JSON Syntax]");

      const tsRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({
          command: `cls-file write ${badTsRel} <<'EOF'\nconst count: number = "not-a-number";\nEOF`,
        }),
      });
      const tsData = await tsRes.json();
      expect(tsData.ok).toBe(true);
      expect(tsData.stdout).toContain("[Post-Edit Diagnostics]");
      expect(tsData.stdout).toContain("TS2322");
    } finally {
      if (fs.existsSync(badJsonAbs)) fs.unlinkSync(badJsonAbs);
      if (fs.existsSync(badTsAbs)) fs.unlinkSync(badTsAbs);
    }
  });

  test("Turn Checkpoint & Rollback should revert multi-file changes from a session turn", async () => {
    const testSessionId = `test-turn-session-${Date.now()}`;
    const file1Rel = ".tmp-turn-1.txt";
    const file2Rel = ".tmp-turn-2.txt";
    const file1Abs = path.join(process.cwd(), file1Rel);
    const file2Abs = path.join(process.cwd(), file2Rel);

    fs.writeFileSync(file1Abs, "original-1\n", "utf-8");

    try {
      const patchRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
          "X-Session-Id": testSessionId,
        },
        body: JSON.stringify({
          sessionId: testSessionId,
          command: [
            `cls-file patch ${file1Rel} <<'EOF'`,
            "<<<<<<< SEARCH",
            "original-1",
            "=======",
            "modified-1",
            ">>>>>>> REPLACE",
            "EOF",
            `cls-file write ${file2Rel} <<'EOF'`,
            "newly-created-2",
            "EOF",
          ].join("\n"),
        }),
      });
      const patchData = await patchRes.json();
      expect(patchData.ok).toBe(true);
      expect(fs.readFileSync(file1Abs, "utf-8")).toBe("modified-1\n");
      expect(fs.existsSync(file2Abs)).toBe(true);

      const cpRes = await fetch(`${BASE_URL}/checkpoint?sessionId=${encodeURIComponent(testSessionId)}`, {
        headers: { Authorization: `Bearer ${TEST_TOKEN}` },
      });
      const cpData = await cpRes.json();
      expect(cpData.ok).toBe(true);
      expect(cpData.turnCount).toBe(1);
      expect(cpData.fileCount).toBe(2);

      const rbRes = await fetch(`${BASE_URL}/checkpoint/rollback`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ sessionId: testSessionId, scope: "last" }),
      });
      const rbData = await rbRes.json();
      expect(rbData.ok).toBe(true);
      expect(rbData.revertedCount).toBe(2);
      expect(fs.readFileSync(file1Abs, "utf-8")).toBe("original-1\n");
      expect(fs.existsSync(file2Abs)).toBe(false);
    } finally {
      if (fs.existsSync(file1Abs)) fs.unlinkSync(file1Abs);
      if (fs.existsSync(file2Abs)) fs.unlinkSync(file2Abs);
    }
  });

  test("Context Manager: GET /context levels, POST /handover & compact outputMode", async () => {
    const sessionId = `test-ctx-session-${Date.now()}`;
    const handoverPath = path.join(process.cwd(), ".cls-handover.json");
    const backupHandover = fs.existsSync(handoverPath)
      ? fs.readFileSync(handoverPath, "utf-8")
      : null;

    try {
      // 1. Compact outputMode truncates long stdout around ~1500 chars
      const execRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
          "X-Session-Id": sessionId,
        },
        body: JSON.stringify({
          sessionId,
          outputMode: "compact",
          command: "bun -e 'console.log(\"A\".repeat(4000))'",
        }),
      });
      const execData = await execRes.json();
      expect(execData.ok).toBe(true);
      expect(execData.outputMode).toBe("compact");
      expect(execData.stdout.length).toBeLessThan(2200);
      expect(execData.stdout).toContain("smart-truncated");

      // 2. Create Handover snapshot
      const hoRes = await fetch(`${BASE_URL}/handover`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
          "X-Session-Id": sessionId,
        },
        body: JSON.stringify({
          sessionId,
          task: "Implement v1.4.0 Context Manager",
          summary: "Added backend context levels and handover endpoints",
          nextSteps: ["Update popup UI", "Add Handover pill button"],
        }),
      });
      const hoData = await hoRes.json();
      expect(hoData.ok).toBe(true);
      expect(hoData.handover.task).toBe("Implement v1.4.0 Context Manager");
      expect(hoData.handoverPrompt).toContain("Implement v1.4.0 Context Manager");
      expect(hoData.estimatedTokens).toBeGreaterThan(20);

      // 3. Compare lite vs deep context levels
      const liteRes = await fetch(
        `${BASE_URL}/context?level=lite&sessionId=${encodeURIComponent(sessionId)}`,
        { headers: { Authorization: `Bearer ${TEST_TOKEN}` } }
      );
      const liteData = await liteRes.json();
      expect(liteData.ok).toBe(true);
      expect(liteData.level).toBe("lite");
      expect(liteData.tree).toBe("");
      expect(liteData.formatted).toContain("Implement v1.4.0 Context Manager");

      const deepRes = await fetch(
        `${BASE_URL}/context?level=deep&sessionId=${encodeURIComponent(sessionId)}`,
        { headers: { Authorization: `Bearer ${TEST_TOKEN}` } }
      );
      const deepData = await deepRes.json();
      expect(deepData.ok).toBe(true);
      expect(deepData.level).toBe("deep");
      expect(deepData.estimatedTokens).toBeGreaterThan(liteData.estimatedTokens);
    } finally {
      if (backupHandover !== null) {
        fs.writeFileSync(handoverPath, backupHandover, "utf-8");
      } else if (fs.existsSync(handoverPath)) {
        fs.unlinkSync(handoverPath);
      }
    }
  });

  test("GET / should omit CORS headers and include security headers", async () => {
    for (const pathname of ["/", "/index.html"]) {
      const res = await fetch(`${BASE_URL}${pathname}`, {
        headers: { Origin: "https://chatgpt.com" },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
      expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
    }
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
      const res = await fetch(`${BASE_URL}/exec`, {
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
      const res = await fetch(`${BASE_URL}/exec`, {
        method: "OPTIONS",
        headers: { Origin: origin },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });

  test("cls-file search should skip .cls-logs, ignore broken/escaping symlinks, and support ALLOWED_ROOT=/", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cls-search-reg-"));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "cls-outside-reg-"));
    try {
      const visibleFile = path.join(tmpDir, "visible.txt");
      fs.writeFileSync(visibleFile, "cls-reg-needle-visible\n", "utf-8");

      fs.mkdirSync(path.join(tmpDir, ".cls-logs"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, ".cls-logs", "sample.stdout.log"),
        "cls-reg-needle-hidden-log\n",
        "utf-8"
      );

      const outsideFile = path.join(outsideDir, "secret.txt");
      fs.writeFileSync(outsideFile, "cls-reg-needle-outside\n", "utf-8");

      fs.symlinkSync(path.join(tmpDir, "non-existent-target"), path.join(tmpDir, "broken-link"));
      fs.symlinkSync(outsideFile, path.join(tmpDir, "escape-link"));

      const searchProc = Bun.spawnSync(
        ["bun", path.join(process.cwd(), "scripts", "cls-file"), "search", "cls-reg-needle", tmpDir],
        {
          env: { ...process.env, ALLOWED_ROOT: tmpDir },
          stdout: "pipe",
          stderr: "pipe",
        }
      );
      const searchOut = new TextDecoder().decode(searchProc.stdout);
      expect(searchProc.exitCode).toBe(0);
      expect(searchOut).toContain("cls-reg-needle-visible");
      expect(searchOut).not.toContain("cls-reg-needle-hidden-log");
      expect(searchOut).not.toContain("cls-reg-needle-outside");

      const rootReadProc = Bun.spawnSync(
        ["bun", path.join(process.cwd(), "scripts", "cls-file"), "read", visibleFile],
        {
          env: { ...process.env, ALLOWED_ROOT: "/" },
          stdout: "pipe",
          stderr: "pipe",
        }
      );
      const rootReadOut = new TextDecoder().decode(rootReadProc.stdout);
      expect(rootReadProc.exitCode).toBe(0);
      expect(rootReadOut).toContain("cls-reg-needle-visible");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });

  test("POST /checkpoint/rollback should handle deleted parent directories for both new and existing files", async () => {
    const testSessionId = `test-rb-missing-parent-${Date.now()}`;
    const baseRel = `.tmp-rb-parent-${Date.now()}`;
    const baseAbs = path.join(process.cwd(), baseRel);
    const existingFileRel = `${baseRel}/existing/keep.txt`;
    const existingFileAbs = path.join(process.cwd(), existingFileRel);
    const newFileRel = `${baseRel}/newdir/created.txt`;
    const newFileAbs = path.join(process.cwd(), newFileRel);

    fs.mkdirSync(path.dirname(existingFileAbs), { recursive: true });
    fs.writeFileSync(existingFileAbs, "before-edit\n", "utf-8");

    try {
      const execRes = await fetch(`${BASE_URL}/exec`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
          "X-Session-Id": testSessionId,
        },
        body: JSON.stringify({
          sessionId: testSessionId,
          command: [
            `cls-file write ${existingFileRel} <<'INNER_EOF'`,
            "after-edit",
            "INNER_EOF",
            `cls-file write ${newFileRel} <<'INNER_EOF'`,
            "brand-new",
            "INNER_EOF",
          ].join("\n"),
        }),
      });
      const execData = await execRes.json();
      expect(execData.ok).toBe(true);
      expect(fs.readFileSync(existingFileAbs, "utf-8")).toBe("after-edit\n");
      expect(fs.readFileSync(newFileAbs, "utf-8")).toBe("brand-new\n");

      // Delete both parent directories before triggering rollback
      fs.rmSync(baseAbs, { recursive: true, force: true });
      expect(fs.existsSync(baseAbs)).toBe(false);

      const rbRes = await fetch(`${BASE_URL}/checkpoint/rollback`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_TOKEN}`,
        },
        body: JSON.stringify({ sessionId: testSessionId, scope: "last" }),
      });
      expect(rbRes.status).toBe(200);
      const rbData = await rbRes.json();
      expect(rbData.ok).toBe(true);
      expect(rbData.revertedCount).toBe(2);
      expect(fs.readFileSync(existingFileAbs, "utf-8")).toBe("before-edit\n");
      expect(fs.existsSync(newFileAbs)).toBe(false);
    } finally {
      fs.rmSync(baseAbs, { recursive: true, force: true });
      fs.rmSync(path.join(process.cwd(), ".cls-backups", "_turns", testSessionId), {
        recursive: true,
        force: true,
      });
    }
  });
});
