import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import * as crypto from "node:crypto";

export function resolvePort(raw = process.env.PORT): number {
  const trimmed = raw?.trim();
  const parsed = trimmed ? Number(trimmed) : 19888;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`Invalid PORT configuration: ${raw}`);
  }
  return parsed;
}

export const VERSION = "1.6.5";
export const HOST = process.env.HOST || "127.0.0.1";
export const PORT = resolvePort();
export const STATE_DIR = process.env.CLS_STATE_DIR?.trim()
  ? path.resolve(process.env.CLS_STATE_DIR.trim())
  : path.join(os.homedir(), ".chatgpt-local-shell");
export const PROJECT_CONFIG_PATH = path.join(STATE_DIR, "project.json");
export const PROJECT_DIR = path.resolve(import.meta.dir, "../..");

export const DEFAULT_TIMEOUT_MS = 30000;
export const MAX_TIMEOUT_MS = 300000; // 5 minutes

export function resolvePersistedProjectRoot(): string | null {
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

export function persistProjectRoot(projectRoot: string): void {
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
export function resolveInitialAllowedRoot(): string {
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

export function resolveShellBinary(): string {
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

export function getOrCreateToken(): string {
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
        try {
          const mode = fs.statSync(tokenFile).mode & 0o777;
          if ((mode & 0o077) !== 0) {
            fs.chmodSync(tokenFile, 0o600);
          }
        } catch {}
        const existing = fs.readFileSync(tokenFile, "utf-8").trim();
        if (existing) return existing;
      }
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const token = crypto.randomBytes(24).toString("hex");
      fs.writeFileSync(tokenFile, token + "\n", { encoding: "utf-8", mode: 0o600 });
      return token;
    } catch {}
  }

  console.warn("[Runner] Warning: Failed to persist auth token to disk; using ephemeral token for this run.");
  return crypto.randomBytes(24).toString("hex");
}

let ALLOWED_ROOT = resolveInitialAllowedRoot();

export function getAllowedRoot(): string {
  return ALLOWED_ROOT;
}

export function setAllowedRoot(nextRoot: string): void {
  ALLOWED_ROOT = nextRoot;
}

export const AUTH_TOKEN = getOrCreateToken();
