import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolvePort } from "../src/server/config.ts";
import {
  checkInteractiveCommand,
  isCommandDangerous,
  splitShellSegments,
  tokenizeSegment,
} from "../src/server/guards.ts";

describe("Server Security & Interactive Guards", () => {
  test("A.3: quote and backslash handling treats single-quote backslashes as literal and handles escaped backslashes in double quotes", () => {
    expect(splitShellSegments("echo 'a\\' && vim x")).toEqual(["echo 'a\\'", "vim x"]);
    expect(splitShellSegments('echo "abc\\\\" && vim x')).toEqual(['echo "abc\\\\"', "vim x"]);
    expect(tokenizeSegment("echo 'a\\' \"b\\\\\"")).toEqual(["echo", "a\\", "b\\"]);

    expect(checkInteractiveCommand("echo 'a\\' && vim x").blocked).toBe(true);
    expect(checkInteractiveCommand('echo "abc\\\\" && top').blocked).toBe(true);
  });

  test("A.4: git subcommand detection skips value-taking global flags", () => {
    expect(checkInteractiveCommand("git -C /tmp/repo commit")).toMatchObject({
      blocked: true,
      rule: "git-commit-editor",
    });
    expect(checkInteractiveCommand("git -c user.name=Bot --git-dir=/tmp/.git rebase -i HEAD~1")).toMatchObject({
      blocked: true,
      rule: "git-interactive",
    });

    expect(checkInteractiveCommand('git -C /tmp/repo commit -m "feat: ok"').blocked).toBe(false);
  });

  test("C.1: DANGEROUS_PATTERNS blocks root/home variants while permitting normal workspace targets", () => {
    for (const cmd of [
      "rm -rf ~",
      "rm -rf /*",
      "rm -rf / --no-preserve-root",
      "rm -rf --no-preserve-root /",
      "rm -r -f /",
      "rm --recursive --force $HOME",
      "echo done && rm -rf ~/*",
    ]) {
      expect(isCommandDangerous(cmd)).toBe(true);
    }

    expect(isCommandDangerous("rm -rf ./dist")).toBe(false);
    expect(isCommandDangerous("rm -rf /tmp/build-cache")).toBe(false);
    expect(isCommandDangerous("rm -rf ~/safe-subdir")).toBe(false);
  });

  test("C.2: hasExplicitStdin and pipe detection are scoped per segment", () => {
    expect(checkInteractiveCommand("cat <<'EOF'\nhi\nEOF\n&& python3").blocked).toBe(true);
    expect(checkInteractiveCommand("echo ok | cat && less file.txt").blocked).toBe(true);
    expect(checkInteractiveCommand("echo a | grep a && python").blocked).toBe(true);

    expect(checkInteractiveCommand('echo "print(1)" | python3').blocked).toBe(false);
    expect(checkInteractiveCommand("less file.txt < input.txt").blocked).toBe(true);
    expect(checkInteractiveCommand("echo ok | less").blocked).toBe(false);
  });

  test("C.3: blocks bare/flag DB CLIs, container TTY sessions, and REPL flags while allowing batch calls", () => {
    for (const cmd of [
      "python -q",
      "python3 -i script.py",
      "node -q",
      "php",
      "php -a",
      "sqlite3",
      "sqlite3 app.db",
      "psql postgresql://localhost/db",
      "mysql -u root mydb",
      "docker exec -it my-container bash",
      "kubectl exec -ti my-pod -- sh",
    ]) {
      expect(checkInteractiveCommand(cmd).blocked).toBe(true);
    }

    for (const cmd of [
      'python3 -c "print(1)"',
      'node -e "console.log(1)"',
      'php -r "echo 1;"',
      'sqlite3 app.db "SELECT 1;"',
      'psql -c "SELECT 1;"',
      'mysql -e "SHOW DATABASES;"',
      "sqlite3 app.db < dump.sql",
      "docker exec my-container ls -la",
      "kubectl exec my-pod -- cat /etc/hosts",
    ]) {
      expect(checkInteractiveCommand(cmd).blocked).toBe(false);
    }
  });

  test("C.4: resolvePort validates port numbers and config tightens existing token permissions to 0o600", () => {
    expect(resolvePort(undefined)).toBe(19888);
    expect(resolvePort("19999")).toBe(19999);
    expect(() => resolvePort("abc")).toThrow();
    expect(() => resolvePort("0")).toThrow();
    expect(() => resolvePort("70000")).toThrow();
    expect(() => resolvePort("12.5")).toThrow();

    const tmpStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "cls-token-perm-"));
    try {
      const tokenPath = path.join(tmpStateDir, "token");
      fs.writeFileSync(tokenPath, "existing-secret-token\n", { encoding: "utf-8", mode: 0o644 });
      const proc = Bun.spawnSync(
        ["bun", "-e", 'import { AUTH_TOKEN } from "./src/server/config.ts"; console.log(AUTH_TOKEN);'],
        {
          cwd: path.resolve(import.meta.dir, ".."),
          env: {
            ...process.env,
            SHELL_RUNNER_TOKEN: "",
            CLS_STATE_DIR: tmpStateDir,
          },
          stdout: "pipe",
          stderr: "pipe",
        }
      );
      expect(proc.exitCode).toBe(0);
      expect(new TextDecoder().decode(proc.stdout).trim()).toBe("existing-secret-token");
      const modeAfter = fs.statSync(tokenPath).mode & 0o777;
      expect(modeAfter).toBe(0o600);
    } finally {
      fs.rmSync(tmpStateDir, { recursive: true, force: true });
    }
  });
});
