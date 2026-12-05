import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

export interface TestServerContext {
  port: number;
  token: string;
  baseUrl: string;
  stateDir: string;
  projectDir: string;
  repoRoot: string;
  authHeaders: (extra?: Record<string, string>) => Record<string, string>;
  stop: () => Promise<void>;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("Failed to allocate free port")));
        return;
      }
      const { port } = addr;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export async function startTestServer(options?: { port?: number }): Promise<TestServerContext> {
  const repoRoot = path.resolve(import.meta.dir, "../..");
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "cls-runner-state-"));
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "cls-runner-project-"));
  const port = options?.port ?? (await getFreePort());
  const token = "test-token-chatgpt-local-shell-12345678";
  const baseUrl = `http://127.0.0.1:${port}`;

  const serverProc = Bun.spawn(["bun", "run", "server.ts"], {
    cwd: repoRoot,
    env: {
      ...process.env,
      PORT: String(port),
      SHELL_RUNNER_TOKEN: token,
      ALLOWED_ROOT: repoRoot,
      CLS_STATE_DIR: stateDir,
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  let online = false;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) {
        online = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }

  if (!online) {
    try {
      serverProc.kill("SIGKILL");
      await serverProc.exited;
    } catch {}
    fs.rmSync(stateDir, { recursive: true, force: true });
    fs.rmSync(projectDir, { recursive: true, force: true });
    throw new Error(`Test server failed to become healthy on ${baseUrl}`);
  }

  return {
    port,
    token,
    baseUrl,
    stateDir,
    projectDir,
    repoRoot,
    authHeaders: (extra = {}) => ({
      Authorization: `Bearer ${token}`,
      ...extra,
    }),
    stop: async () => {
      try {
        serverProc.kill("SIGKILL");
        await serverProc.exited;
      } catch {}
      fs.rmSync(stateDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    },
  };
}
