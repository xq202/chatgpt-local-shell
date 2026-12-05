import * as fs from "node:fs";
import * as path from "node:path";
import { atomicWrite, readStdin, resolveTargetPath, splitLines } from "./path-guard.ts";
import { saveSnapshot } from "./snapshots.ts";
import { runPostEditDiagnostics } from "./diagnostics.ts";

export interface PatchBlock {
  search: string;
  replace: string;
}

export function parsePatchBlocks(stdinText: string): PatchBlock[] {
  const normalized = stdinText.replace(/\r\n/g, "\n");
  const blockRegex = /<<<<<<< SEARCH\n([\s\S]*?)\n=======\n([\s\S]*?)\n>>>>>>> REPLACE/g;
  const blocks: PatchBlock[] = [];
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(normalized)) !== null) {
    blocks.push({ search: match[1], replace: match[2] });
  }
  if (blocks.length === 0) {
    throw new Error(
      "No valid SEARCH/REPLACE blocks found on stdin. Format:\n<<<<<<< SEARCH\nexact old text\n=======\nnew text\n>>>>>>> REPLACE"
    );
  }
  return blocks;
}

export function findLineNumbersOfOccurrences(haystack: string, needle: string): number[] {
  const lineNums: number[] = [];
  let idx = 0;
  while (true) {
    const found = haystack.indexOf(needle, idx);
    if (found === -1) break;
    const lineNum = haystack.slice(0, found).split("\n").length;
    lineNums.push(lineNum);
    idx = found + Math.max(1, needle.length);
  }
  return lineNums;
}

export async function cmdPatch(args: string[]): Promise<void> {
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const positional = args.filter((a) => !a.startsWith("--"));
  const fileArg = positional[0];
  if (!fileArg) {
    throw new Error("Usage: cls-file patch <path> [--all] <<'EOF' ... EOF");
  }

  const replaceAll = flags.has("--all");
  const stdinText = await readStdin();
  if (!stdinText.trim()) {
    throw new Error("Empty stdin. Pipe SEARCH/REPLACE block(s) via heredoc.");
  }

  const blocks = parsePatchBlocks(stdinText);
  const filePath = resolveTargetPath(fileArg, true);
  const raw = fs.readFileSync(filePath, "utf-8");
  const usesCrlf = raw.includes("\r\n");
  let working = raw.replace(/\r\n/g, "\n");

  const summary: string[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const { search, replace } = blocks[i];
    if (search === "") {
      throw new Error(`Block #${i + 1}: SEARCH section cannot be empty.`);
    }
    const occurrences = findLineNumbersOfOccurrences(working, search);
    if (occurrences.length === 0) {
      throw new Error(
        `Block #${i + 1}: SEARCH text not found in ${fileArg}. Verify exact indentation and line content with \`cls-file read\`.`
      );
    }
    if (occurrences.length > 1 && !replaceAll) {
      throw new Error(
        `Block #${i + 1}: SEARCH text matched ${occurrences.length} locations (lines ${occurrences.join(", ")}). Include 1-2 surrounding lines for a unique match, or pass --all.`
      );
    }

    if (replaceAll) {
      working = working.split(search).join(replace);
      summary.push(`block #${i + 1}: replaced ${occurrences.length} occurrence(s) at lines ${occurrences.join(", ")}`);
    } else {
      const pos = working.indexOf(search);
      working = working.slice(0, pos) + replace + working.slice(pos + search.length);
      const newLineCount = replace.split("\n").length;
      summary.push(`block #${i + 1}: updated at line ${occurrences[0]} (${newLineCount} line(s))`);
    }
  }

  const output = usesCrlf ? working.replace(/\n/g, "\r\n") : working;
  saveSnapshot(filePath, "patch");
  atomicWrite(filePath, output);
  console.log(`Patched ${path.relative(process.cwd(), filePath) || fileArg}: ${summary.join("; ")}`);
  runPostEditDiagnostics([filePath]);
}

export async function cmdReplaceLines(args: string[]): Promise<void> {
  const [fileArg, startStr, endStr] = args;
  if (!fileArg || !startStr || !endStr) {
    throw new Error("Usage: cls-file replace-lines <path> <start> <end> <<'EOF' ... EOF");
  }
  const start = Number(startStr);
  const end = Number(endStr);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
    throw new Error(`Invalid line range: ${startStr}..${endStr}`);
  }

  const filePath = resolveTargetPath(fileArg, true);
  const raw = fs.readFileSync(filePath, "utf-8");
  const usesCrlf = raw.includes("\r\n");
  const normalized = raw.replace(/\r\n/g, "\n");
  const hadTrailingNewline = normalized.endsWith("\n");
  const lines = splitLines(normalized);

  if (end > lines.length) {
    throw new Error(`End line ${end} exceeds total lines (${lines.length}) in ${fileArg}`);
  }

  const stdinText = await readStdin();
  const replacementLines = stdinText === "" ? [] : splitLines(stdinText);

  lines.splice(start - 1, end - start + 1, ...replacementLines);
  let nextContent = lines.join("\n");
  if (hadTrailingNewline && nextContent.length > 0) {
    nextContent += "\n";
  }
  if (usesCrlf) {
    nextContent = nextContent.replace(/\n/g, "\r\n");
  }

  saveSnapshot(filePath, `replace-lines:${start}-${end}`);
  atomicWrite(filePath, nextContent);
  console.log(
    `Replaced lines ${start}-${end} in ${path.relative(process.cwd(), filePath) || fileArg} with ${replacementLines.length} line(s) (total now ${lines.length}).`
  );
  runPostEditDiagnostics([filePath]);
}

export async function cmdWrite(args: string[], append = false): Promise<void> {
  const fileArg = args[0];
  if (!fileArg) {
    throw new Error(`Usage: cls-file ${append ? "append" : "write"} <path> <<'EOF' ... EOF`);
  }
  const filePath = resolveTargetPath(fileArg, false);
  const stdinText = await readStdin();

  saveSnapshot(filePath, append ? "append" : "write");
  if (append && fs.existsSync(filePath)) {
    const existing = fs.readFileSync(filePath, "utf-8");
    const sep = existing.length > 0 && !existing.endsWith("\n") ? "\n" : "";
    atomicWrite(filePath, existing + sep + stdinText);
  } else {
    atomicWrite(filePath, stdinText);
  }

  const lineCount = splitLines(stdinText).length;
  console.log(
    `${append ? "Appended" : "Wrote"} ${lineCount} line(s) (${Buffer.byteLength(stdinText, "utf-8")} bytes) to ${path.relative(process.cwd(), filePath) || fileArg}`
  );
  runPostEditDiagnostics([filePath]);
}

export async function cmdMultiPatch(args: string[]): Promise<void> {
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const replaceAll = flags.has("--all");
  const stdinText = await readStdin();
  if (!stdinText.trim()) {
    throw new Error(
      "Empty stdin. Format:\n=== FILE: path/to/file1 ===\n<<<<<<< SEARCH\nold\n=======\nnew\n>>>>>>> REPLACE"
    );
  }

  const normalized = stdinText.replace(/\r\n/g, "\n");
  const fileHeaderRegex = /^=== FILE:\s*(.+?)\s*===$/gm;
  const headers: Array<{ fileArg: string; headerStart: number; bodyStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = fileHeaderRegex.exec(normalized)) !== null) {
    headers.push({
      fileArg: m[1].trim(),
      headerStart: m.index,
      bodyStart: m.index + m[0].length,
    });
  }

  if (headers.length === 0) {
    throw new Error(
      "No `=== FILE: <path> ===` sections found on stdin. Use `cls-file patch <path>` for a single file."
    );
  }

  interface PlannedFileWrite {
    fileArg: string;
    filePath: string;
    output: string;
    summary: string[];
  }

  const planned: PlannedFileWrite[] = [];

  for (let idx = 0; idx < headers.length; idx++) {
    const current = headers[idx];
    const nextStart = idx + 1 < headers.length ? headers[idx + 1].headerStart : normalized.length;
    const sectionBody = normalized.slice(current.bodyStart, nextStart);
    const blocks = parsePatchBlocks(sectionBody);
    const filePath = resolveTargetPath(current.fileArg, true);
    const raw = fs.readFileSync(filePath, "utf-8");
    const usesCrlf = raw.includes("\r\n");
    let working = raw.replace(/\r\n/g, "\n");
    const summary: string[] = [];

    for (let i = 0; i < blocks.length; i++) {
      const { search, replace } = blocks[i];
      if (search === "") {
        throw new Error(`[${current.fileArg}] Block #${i + 1}: SEARCH section cannot be empty.`);
      }
      const occurrences = findLineNumbersOfOccurrences(working, search);
      if (occurrences.length === 0) {
        throw new Error(
          `[${current.fileArg}] Block #${i + 1}: SEARCH text not found. Verify exact content with \`cls-file read\`.`
        );
      }
      if (occurrences.length > 1 && !replaceAll) {
        throw new Error(
          `[${current.fileArg}] Block #${i + 1}: SEARCH text matched ${occurrences.length} locations (lines ${occurrences.join(", ")}). Include surrounding lines or pass --all.`
        );
      }

      if (replaceAll) {
        working = working.split(search).join(replace);
        summary.push(`block #${i + 1} (${occurrences.length}x)`);
      } else {
        const pos = working.indexOf(search);
        working = working.slice(0, pos) + replace + working.slice(pos + search.length);
        summary.push(`block #${i + 1} at L${occurrences[0]}`);
      }
    }

    const output = usesCrlf ? working.replace(/\n/g, "\r\n") : working;
    planned.push({ fileArg: current.fileArg, filePath, output, summary });
  }

  for (const item of planned) {
    saveSnapshot(item.filePath, "multi-patch");
    atomicWrite(item.filePath, item.output);
    console.log(`Patched ${path.relative(process.cwd(), item.filePath) || item.fileArg}: ${item.summary.join(", ")}`);
  }
  runPostEditDiagnostics(planned.map((p) => p.filePath));
}
