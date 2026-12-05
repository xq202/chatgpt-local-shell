import * as fs from "node:fs";
import * as path from "node:path";
import { getAllowedRoot } from "./config.ts";

export const MAX_OUTPUT_CHARS = 32000;
export const OUTPUT_MODE_LIMITS = {
  compact: 1500,
  standard: MAX_OUTPUT_CHARS,
  full: 120000,
} as const;
export type OutputMode = keyof typeof OUTPUT_MODE_LIMITS;

export function normalizeOutputMode(raw?: string | null): OutputMode {
  const val = String(raw || "").trim().toLowerCase();
  if (val === "compact" || val === "full") return val;
  return "standard";
}

export const MAX_LOG_FILES = 50;

export function persistFullOutputLog(executionId: string, stream: "stdout" | "stderr", fullText: string): string | null {
  const allowedRoot = getAllowedRoot();
  const logsDir = path.join(allowedRoot, ".cls-logs");
  try {
    fs.mkdirSync(logsDir, { recursive: true });
    const fileName = `${executionId}.${stream}.log`;
    const fullPath = path.join(logsDir, fileName);
    fs.writeFileSync(fullPath, fullText, "utf-8");

    // Prune oldest logs beyond MAX_LOG_FILES
    const entries = fs
      .readdirSync(logsDir)
      .filter((f) => f.endsWith(".log"))
      .map((f) => ({ name: f, mtime: fs.statSync(path.join(logsDir, f)).mtimeMs }))
      .sort((a, b) => a.mtime - b.mtime);

    while (entries.length > MAX_LOG_FILES) {
      const oldest = entries.shift()!;
      try { fs.unlinkSync(path.join(logsDir, oldest.name)); } catch {}
    }

    return path.relative(allowedRoot, fullPath).replace(/\\/g, "/");
  } catch {
    return null;
  }
}

export function truncateOutput(
  text: string,
  maxLen = MAX_OUTPUT_CHARS,
  context?: { executionId: string; stream: "stdout" | "stderr" }
): string {
  if (text.length <= maxLen) return text;
  const headLen = Math.floor(maxLen * 0.50);
  const tailLen = Math.floor(maxLen * 0.42);
  const head = text.slice(0, headLen);
  const tail = text.slice(-tailLen);
  const omittedChars = text.length - (headLen + tailLen);
  const totalLines = text.split("\n").length;

  let logHint = "";
  if (context) {
    const savedRelPath = persistFullOutputLog(context.executionId, context.stream, text);
    if (savedRelPath) {
      logHint = `\nFull ${context.stream} (${totalLines} lines) saved to: ${savedRelPath} (inspect with: cls-file read "${getAllowedRoot().replace(/\\/g, "/")}/${savedRelPath}" 1 250)`;
    }
  }

  return `${head}\n\n... [smart-truncated ${omittedChars} chars of ${text.length} total chars${logHint}] ...\n\n${tail}`;
}
