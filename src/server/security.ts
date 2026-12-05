import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { isPathInsideRoot } from "../shared/paths.ts";
import { getAllowedRoot } from "./config.ts";

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b) return false;
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export const ALLOWED_WEB_ORIGINS = new Set([
  "https://chatgpt.com",
  "https://gemini.google.com",
  "https://chat.deepseek.com",
  "https://chat.qwen.ai",
  "https://copilot.com",
  "https://copilot.microsoft.com",
  "https://chat.z.ai",
  "https://ptero.pro",
]);

export function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  const isLocalOrigin =
    origin === "http://127.0.0.1" ||
    origin.startsWith("http://127.0.0.1:") ||
    origin === "http://localhost" ||
    origin.startsWith("http://localhost:");
  const allowed =
    ALLOWED_WEB_ORIGINS.has(origin) ||
    origin.startsWith("chrome-extension://") ||
    origin.startsWith("moz-extension://") ||
    isLocalOrigin;

  const result: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Execution-Id, X-Session-Id, X-Output-Mode",
    "Access-Control-Allow-Private-Network": "true",
    "Vary": "Origin",
  };
  if (allowed) {
    result["Access-Control-Allow-Origin"] = origin;
  }
  return result;
}

export function resolveSafeCwd(requestedCwd?: string): string {
  const allowedRoot = getAllowedRoot();
  const target = requestedCwd?.trim() ? path.resolve(requestedCwd.trim()) : allowedRoot;
  const real = fs.realpathSync(target);
  if (!isPathInsideRoot(allowedRoot, real)) {
    throw new Error(`CWD must be inside allowed root: ${allowedRoot} (attempted ${real})`);
  }
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Target path is not a directory: ${real}`);
  }
  return real;
}

// Browsing can traverse any directory accessible to the local OS user.
// This does not expand the execution boundary: only the selected project root is executable.
export function resolveBrowsableDirectory(requestedPath?: string): string {
  const target = requestedPath?.trim() ? path.resolve(requestedPath.trim()) : getAllowedRoot();
  const real = fs.realpathSync(target);
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Target path is not a directory: ${real}`);
  }
  fs.accessSync(real, fs.constants.R_OK | fs.constants.X_OK);
  return real;
}

export function resolveNewProjectRoot(requestedPath: string): string {
  if (!requestedPath?.trim()) throw new Error("Missing project directory");
  const real = fs.realpathSync(path.resolve(requestedPath.trim()));
  if (!fs.statSync(real).isDirectory()) {
    throw new Error(`Target path is not a directory: ${real}`);
  }
  fs.accessSync(real, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
  return real;
}

export function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
