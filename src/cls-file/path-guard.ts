import * as fs from "node:fs";
import * as path from "node:path";
import { isPathInsideRoot } from "../shared/paths.ts";

export { isPathInsideRoot };

export function resolveAllowedRoot(): string {
  const envRoot = process.env.ALLOWED_ROOT?.trim();
  if (envRoot) {
    try {
      return fs.realpathSync(path.resolve(envRoot));
    } catch {}
  }
  const launchCwd = process.env.CLS_LAUNCH_CWD?.trim();
  if (launchCwd) {
    try {
      return fs.realpathSync(path.resolve(launchCwd));
    } catch {}
  }
  return fs.realpathSync(process.cwd());
}

export const ALLOWED_ROOT = resolveAllowedRoot();

export function resolveTargetPath(inputPath: string, mustExist = true): string {
  if (!inputPath) {
    throw new Error("Missing file path.");
  }
  const resolved = path.resolve(process.cwd(), inputPath);
  if (mustExist) {
    const real = fs.realpathSync(resolved);
    if (!isPathInsideRoot(ALLOWED_ROOT, real)) {
      throw new Error(`Path outside ALLOWED_ROOT (${ALLOWED_ROOT}): ${real}`);
    }
    return real;
  } else {
    const parent = path.dirname(resolved);
    // Walk up to the nearest existing ancestor and validate it BEFORE creating any directories
    let existingAncestor = parent;
    while (!fs.existsSync(existingAncestor)) {
      const nextAncestor = path.dirname(existingAncestor);
      if (nextAncestor === existingAncestor) break;
      existingAncestor = nextAncestor;
    }
    const realAncestor = fs.realpathSync(existingAncestor);
    if (!isPathInsideRoot(ALLOWED_ROOT, realAncestor)) {
      throw new Error(`Path outside ALLOWED_ROOT (${ALLOWED_ROOT}): ${resolved}`);
    }
    fs.mkdirSync(parent, { recursive: true });
    const realParent = fs.realpathSync(parent);
    if (!isPathInsideRoot(ALLOWED_ROOT, realParent)) {
      throw new Error(`Path outside ALLOWED_ROOT (${ALLOWED_ROOT}): ${resolved}`);
    }
    try {
      const lst = fs.lstatSync(resolved);
      if (lst.isSymbolicLink()) {
        const real = fs.realpathSync(resolved);
        if (!isPathInsideRoot(ALLOWED_ROOT, real)) {
          throw new Error(`Path outside ALLOWED_ROOT (${ALLOWED_ROOT}): ${real}`);
        }
        return real;
      }
    } catch (err: any) {
      if (err?.code !== "ENOENT") throw err;
    }
    if (fs.existsSync(resolved)) {
      const real = fs.realpathSync(resolved);
      if (!isPathInsideRoot(ALLOWED_ROOT, real)) {
        throw new Error(`Path outside ALLOWED_ROOT (${ALLOWED_ROOT}): ${real}`);
      }
      return real;
    }
    return path.join(realParent, path.basename(resolved));
  }
}

export function atomicWrite(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  let mode: number | null = null;
  try {
    mode = fs.statSync(filePath).mode;
  } catch {}
  const tmp = path.join(dir, `.cls-tmp-${process.pid}-${Date.now()}`);
  fs.writeFileSync(tmp, content, "utf-8");
  if (mode !== null) {
    try { fs.chmodSync(tmp, mode); } catch {}
  }
  fs.renameSync(tmp, filePath);
}

export async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    return "";
  }
  return await new Response(Bun.stdin.stream()).text();
}

export function splitLines(content: string): string[] {
  if (content === "") return [];
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  return lines;
}
