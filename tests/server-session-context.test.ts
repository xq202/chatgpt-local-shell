import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { startTestServer, type TestServerContext } from "./helpers/test-server.ts";

let server: TestServerContext;

beforeAll(async () => {
  server = await startTestServer();
});

afterAll(async () => {
  await server.stop();
});

describe("ChatGPT Local Shell Runner — Sessions, Context & Rollback", () => {
  test("Persistent Session should preserve cwd across requests and support GET/DELETE /session", async () => {
    const sessionId = "test-session-persist-001";
    const subDir = path.join(server.repoRoot, "extension");

    // 1. Change directory inside session
    const res1 = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({
        "Content-Type": "application/json",
        "X-Session-Id": sessionId,
      }),
      body: JSON.stringify({ command: "cd extension && pwd" }),
    });
    expect(res1.status).toBe(200);
    const data1 = await res1.json();
    expect(data1.ok).toBe(true);
    expect(data1.cwd).toBe(subDir);
    expect(data1.stdout.trim()).toBe(subDir);

    // 2. Next command without cwd should automatically inherit extension/
    const res2 = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({
        "Content-Type": "application/json",
        "X-Session-Id": sessionId,
      }),
      body: JSON.stringify({ command: "pwd" }),
    });
    expect(res2.status).toBe(200);
    const data2 = await res2.json();
    expect(data2.ok).toBe(true);
    expect(data2.cwd).toBe(subDir);
    expect(data2.stdout.trim()).toBe(subDir);

    // 3. GET /session should report persisted cwd
    const getRes = await fetch(`${server.baseUrl}/session?sessionId=${sessionId}`, {
      headers: server.authHeaders(),
    });
    expect(getRes.status).toBe(200);
    const getData = await getRes.json();
    expect(getData.ok).toBe(true);
    expect(getData.exists).toBe(true);
    expect(getData.cwd).toBe(subDir);
    expect(getData.commandCount).toBe(2);

    // 4. DELETE /session should clear session state
    const delRes = await fetch(`${server.baseUrl}/session?sessionId=${sessionId}`, {
      method: "DELETE",
      headers: server.authHeaders(),
    });
    expect(delRes.status).toBe(200);
    const delData = await delRes.json();
    expect(delData.deleted).toBe(true);
  });

  test("GET /context should return directory tree, git info, and project guide", async () => {
    const res = await fetch(`${server.baseUrl}/context`, {
      headers: server.authHeaders(),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.cwd).toBe(server.repoRoot);
    expect(data.tree).toContain("server.ts");
    expect(data.tree).toContain("extension/");
    expect(data.git.isGit).toBe(true);
    expect(typeof data.git.branch).toBe("string");
    expect(["AGENTS.md", "README.md"]).toContain(data.guide?.fileName);
    expect(data.formatted).toContain("--- Ngữ cảnh dự án hiện tại (Context Level: BALANCED) ---");
  });

  test("Smart Output Truncation should persist full stdout to .cls-logs and include cls-file read hint", async () => {
    const res = await fetch(`${server.baseUrl}/exec`, {
      method: "POST",
      headers: server.authHeaders({ "Content-Type": "application/json" }),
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

  test("Turn Checkpoint & Rollback should revert multi-file changes from a session turn", async () => {
    const testSessionId = `test-turn-session-${Date.now()}`;
    const file1Rel = ".tmp-turn-1.txt";
    const file2Rel = ".tmp-turn-2.txt";
    const file1Abs = path.join(server.repoRoot, file1Rel);
    const file2Abs = path.join(server.repoRoot, file2Rel);

    fs.writeFileSync(file1Abs, "original-1\n", "utf-8");

    try {
      const patchRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({
          "Content-Type": "application/json",
          "X-Session-Id": testSessionId,
        }),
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

      const cpRes = await fetch(
        `${server.baseUrl}/checkpoint?sessionId=${encodeURIComponent(testSessionId)}`,
        {
          headers: server.authHeaders(),
        }
      );
      const cpData = await cpRes.json();
      expect(cpData.ok).toBe(true);
      expect(cpData.turnCount).toBe(1);
      expect(cpData.fileCount).toBe(2);

      const rbRes = await fetch(`${server.baseUrl}/checkpoint/rollback`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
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
    const handoverPath = path.join(server.repoRoot, ".cls-handover.json");
    const backupHandover = fs.existsSync(handoverPath)
      ? fs.readFileSync(handoverPath, "utf-8")
      : null;

    try {
      // 1. Compact outputMode truncates long stdout around ~1500 chars
      const execRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({
          "Content-Type": "application/json",
          "X-Session-Id": sessionId,
        }),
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
      const hoRes = await fetch(`${server.baseUrl}/handover`, {
        method: "POST",
        headers: server.authHeaders({
          "Content-Type": "application/json",
          "X-Session-Id": sessionId,
        }),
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
        `${server.baseUrl}/context?level=lite&sessionId=${encodeURIComponent(sessionId)}`,
        { headers: server.authHeaders() }
      );
      const liteData = await liteRes.json();
      expect(liteData.ok).toBe(true);
      expect(liteData.level).toBe("lite");
      expect(liteData.tree).toBe("");
      expect(liteData.formatted).toContain("Implement v1.4.0 Context Manager");

      const deepRes = await fetch(
        `${server.baseUrl}/context?level=deep&sessionId=${encodeURIComponent(sessionId)}`,
        { headers: server.authHeaders() }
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

  test("POST /checkpoint/rollback should handle deleted parent directories for both new and existing files", async () => {
    const testSessionId = `test-rb-missing-parent-${Date.now()}`;
    const baseRel = `.tmp-rb-parent-${Date.now()}`;
    const baseAbs = path.join(server.repoRoot, baseRel);
    const existingFileRel = `${baseRel}/existing/keep.txt`;
    const existingFileAbs = path.join(server.repoRoot, existingFileRel);
    const newFileRel = `${baseRel}/newdir/created.txt`;
    const newFileAbs = path.join(server.repoRoot, newFileRel);

    fs.mkdirSync(path.dirname(existingFileAbs), { recursive: true });
    fs.writeFileSync(existingFileAbs, "before-edit\n", "utf-8");

    try {
      const execRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({
          "Content-Type": "application/json",
          "X-Session-Id": testSessionId,
        }),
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

      const rbRes = await fetch(`${server.baseUrl}/checkpoint/rollback`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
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
      fs.rmSync(path.join(server.repoRoot, ".cls-backups", "_turns", testSessionId), {
        recursive: true,
        force: true,
      });
    }
  });
});
