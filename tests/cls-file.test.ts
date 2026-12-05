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

describe("cls-file CLI & Post-Edit Diagnostics", () => {
  test("cls-file helper should support write, read, patch, search, and ALLOWED_ROOT check", async () => {
    const tmpRel = ".tmp-cls-file-test.txt";
    const tmpAbs = path.join(server.repoRoot, tmpRel);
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

      const res = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ command: cmd }),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.ok).toBe(true);
      expect(data.stdout).toContain("2 | const value = 42;");
      expect(data.stdout).toContain("Patched .tmp-cls-file-test.txt");
      expect(data.stdout).toContain(".tmp-cls-file-test.txt:2: const value = 99;");

      const outsideRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ command: "cls-file read /etc/passwd" }),
      });
      const outsideData = await outsideRes.json();
      expect(outsideData.ok).toBe(false);
      expect(outsideData.stderr).toContain("outside ALLOWED_ROOT");
    } finally {
      if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs);
    }
  });

  test("cls-file should auto-snapshot on write/patch and support history + undo", async () => {
    const tmpRel = ".tmp-cls-undo-test.txt";
    const tmpAbs = path.join(server.repoRoot, tmpRel);
    try {
      if (fs.existsSync(tmpAbs)) fs.unlinkSync(tmpAbs);

      // 1. Create new file with cls-file write
      const writeRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          command: "cls-file write " + tmpRel + " <<'IN_EOF'\nversion 1\nIN_EOF",
        }),
      });
      const writeData = await writeRes.json();
      expect(writeData.ok).toBe(true);
      expect(fs.readFileSync(tmpAbs, "utf-8")).toBe("version 1\n");

      // 2. Patch file to version 2
      const patchRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          command:
            "cls-file patch " +
            tmpRel +
            " <<'IN_EOF'\n<<<<<<< SEARCH\nversion 1\n=======\nversion 2\n>>>>>>> REPLACE\nIN_EOF",
        }),
      });
      const patchData = await patchRes.json();
      expect(patchData.ok).toBe(true);
      expect(fs.readFileSync(tmpAbs, "utf-8")).toBe("version 2\n");

      // 3. Check history shows 2 snapshots
      const histRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ command: `cls-file history ${tmpRel}` }),
      });
      const histData = await histRes.json();
      expect(histData.ok).toBe(true);
      expect(histData.stdout).toContain("patch (modified)");
      expect(histData.stdout).toContain("write (created-new)");

      // 4. First undo restores version 1
      const undo1Res = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ command: `cls-file undo ${tmpRel}` }),
      });
      const undo1Data = await undo1Res.json();
      expect(undo1Data.ok).toBe(true);
      expect(fs.readFileSync(tmpAbs, "utf-8")).toBe("version 1\n");

      // 5. Second undo removes newly created file
      const undo2Res = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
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
    const absA = path.join(server.repoRoot, fileA);
    const absB = path.join(server.repoRoot, fileB);

    try {
      fs.writeFileSync(
        absA,
        "export interface UserConfig {\n  name: string;\n}\n\nexport function greet(u: UserConfig) {\n  return u.name;\n}\n",
        "utf-8"
      );
      fs.writeFileSync(
        absB,
        "import { greet } from './.tmp-mp-a';\nconst msg = greet({ name: 'Alice' });\n",
        "utf-8"
      );

      const outlineRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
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

      const mpRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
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

  test("Post-Edit Diagnostics should automatically report JSON/TS syntax errors after write or patch", async () => {
    const badJsonRel = ".tmp-bad-diag.json";
    const badJsonAbs = path.join(server.repoRoot, badJsonRel);
    const badTsRel = ".tmp-bad-diag.ts";
    const badTsAbs = path.join(server.repoRoot, badTsRel);

    try {
      const jsonRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          command: `cls-file write ${badJsonRel} <<'EOF'\n{"broken": }\nEOF`,
        }),
      });
      const jsonData = await jsonRes.json();
      expect(jsonData.ok).toBe(true);
      expect(jsonData.stdout).toContain("[Post-Edit Diagnostics]");
      expect(jsonData.stdout).toContain("[JSON Syntax]");

      const tsRes = await fetch(`${server.baseUrl}/exec`, {
        method: "POST",
        headers: server.authHeaders({ "Content-Type": "application/json" }),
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
        ["bun", path.join(server.repoRoot, "scripts", "cls-file"), "search", "cls-reg-needle", tmpDir],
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
        ["bun", path.join(server.repoRoot, "scripts", "cls-file"), "read", visibleFile],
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
});
