import * as fs from "node:fs";
import * as path from "node:path";
import { ALLOWED_ROOT, isPathInsideRoot, resolveTargetPath, splitLines } from "./path-guard.ts";

export const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  ".bun",
  "archive",
  ".cls-backups",
  ".cls-logs",
]);

export function baseIsBinary(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return [".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".zip", ".gz", ".pdf", ".woff", ".woff2", ".ttf"].includes(ext);
}

export function cmdRead(args: string[]): void {
  const rawTarget = args[0];
  if (!rawTarget) {
    throw new Error("Usage: cls-file read <path>[:start-end] [start] [end]");
  }

  let fileArg = rawTarget;
  let startLine: number | undefined;
  let endLine: number | undefined;

  const rangeMatch = rawTarget.match(/^(.*):(\d+)(?:-(\d+))?$/);
  if (rangeMatch && !fs.existsSync(rawTarget)) {
    fileArg = rangeMatch[1];
    startLine = Number(rangeMatch[2]);
    endLine = rangeMatch[3] ? Number(rangeMatch[3]) : startLine + 120;
  }

  if (args[1] !== undefined) startLine = Number(args[1]);
  if (args[2] !== undefined) endLine = Number(args[2]);

  const filePath = resolveTargetPath(fileArg, true);
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${fileArg}`);
  }

  const content = fs.readFileSync(filePath, "utf-8");
  const lines = splitLines(content);
  const total = lines.length;

  if (total === 0) {
    console.log(`File: ${path.relative(process.cwd(), filePath) || fileArg} (empty, 0 lines)`);
    return;
  }

  const s = Math.max(1, startLine ?? 1);
  const defaultCap = startLine !== undefined ? s + 249 : 250;
  const e = Math.min(total, endLine ?? defaultCap);

  if (s > total) {
    throw new Error(`Start line ${s} exceeds total lines (${total}) in ${fileArg}`);
  }

  const padWidth = String(e).length;
  console.log(`File: ${path.relative(process.cwd(), filePath) || fileArg} (lines ${s}-${e} of ${total})`);
  for (let i = s; i <= e; i++) {
    console.log(`${String(i).padStart(padWidth, " ")} | ${lines[i - 1]}`);
  }
  if (e < total && endLine === undefined) {
    console.log(`... (${total - e} more lines; run: cls-file read ${fileArg} ${e + 1} ${Math.min(total, e + 250)})`);
  }
}

export function cmdSearch(args: string[]): void {
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const positional = args.filter((a) => !a.startsWith("--"));
  const pattern = positional[0];
  const targetArg = positional[1] || ".";

  if (!pattern) {
    throw new Error("Usage: cls-file search <pattern> [path] [--regex]");
  }

  const targetPath = resolveTargetPath(targetArg, true);
  const isRegex = flags.has("--regex");
  const regex = isRegex ? new RegExp(pattern) : null;
  const maxMatches = 60;
  const matches: string[] = [];
  const visitedDirs = new Set<string>();

  function walk(current: string): void {
    if (matches.length >= maxMatches) return;
    let lstat: fs.Stats;
    try {
      lstat = fs.lstatSync(current);
    } catch {
      return;
    }

    let stat = lstat;
    if (lstat.isSymbolicLink()) {
      try {
        const real = fs.realpathSync(current);
        if (!isPathInsideRoot(ALLOWED_ROOT, real)) return;
        stat = fs.statSync(real);
      } catch {
        // Skip broken or inaccessible symlinks
        return;
      }
    }

    if (stat.isDirectory()) {
      const base = path.basename(current);
      if (current !== targetPath && SKIP_DIRS.has(base)) return;
      let realDir: string;
      try {
        realDir = fs.realpathSync(current);
      } catch {
        return;
      }
      if (visitedDirs.has(realDir)) return;
      visitedDirs.add(realDir);
      let entries: string[];
      try {
        entries = fs.readdirSync(current);
      } catch {
        return;
      }
      for (const entry of entries) {
        walk(path.join(current, entry));
        if (matches.length >= maxMatches) break;
      }
      return;
    }
    if (!stat.isFile() || stat.size > 1024 * 1024) return;
    if (baseIsBinary(current)) return;

    let text: string;
    try {
      text = fs.readFileSync(current, "utf-8");
    } catch {
      return;
    }
    if (text.includes("\u0000")) return;

    const lines = text.replace(/\r\n/g, "\n").split("\n");
    const rel = path.relative(process.cwd(), current) || current;
    for (let i = 0; i < lines.length; i++) {
      const hit = regex ? regex.test(lines[i]) : lines[i].includes(pattern);
      if (hit) {
        matches.push(`${rel}:${i + 1}: ${lines[i].trimEnd()}`);
        if (matches.length >= maxMatches) break;
      }
    }
  }

  walk(targetPath);

  if (matches.length === 0) {
    console.log(`No matches for "${pattern}" in ${targetArg}`);
    return;
  }
  console.log(matches.join("\n"));
  if (matches.length >= maxMatches) {
    console.log(`... (truncated at ${maxMatches} matches)`);
  }
}

export interface OutlineSymbol {
  line: number;
  kind: string;
  signature: string;
}

export function extractOutlineSymbols(lines: string[], ext: string): OutlineSymbol[] {
  const symbols: OutlineSymbol[] = [];
  const isPython = ext === ".py";
  const isGo = ext === ".go";
  const isRust = ext === ".rs";
  const isMarkdown = ext === ".md" || ext === ".mdx";

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) {
      continue;
    }

    const lineNum = i + 1;

    if (isMarkdown) {
      const mdMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (mdMatch) {
        symbols.push({ line: lineNum, kind: `h${mdMatch[1].length}`, signature: mdMatch[2].trim() });
      }
      continue;
    }

    if (isPython) {
      const pyMatch = rawLine.match(/^(\s*)(async\s+def|def|class)\s+([a-zA-Z0-9_]+[^:]*)/);
      if (pyMatch) {
        const indent = pyMatch[1].length > 0 ? "  " : "";
        symbols.push({
          line: lineNum,
          kind: pyMatch[2].includes("class") ? "class" : "def",
          signature: `${indent}${pyMatch[2]} ${pyMatch[3].trim()}`,
        });
      }
      continue;
    }

    if (isGo) {
      const goMatch = trimmed.match(/^(func\s+(?:\([^)]+\)\s*)?[a-zA-Z0-9_]+\s*\([^)]*\)[^{]*|type\s+[a-zA-Z0-9_]+\s+(?:struct|interface))/);
      if (goMatch) {
        symbols.push({
          line: lineNum,
          kind: trimmed.startsWith("type ") ? "type" : "func",
          signature: goMatch[1].trim(),
        });
      }
      continue;
    }

    if (isRust) {
      const rsMatch = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(fn|struct|enum|trait|impl|mod)\s+([^{;]+)/);
      if (rsMatch) {
        symbols.push({
          line: lineNum,
          kind: rsMatch[1],
          signature: `${rsMatch[1]} ${rsMatch[2].trim()}`,
        });
      }
      continue;
    }

    // JS / TS / JSX / TSX / general C-like declarations
    const declMatch = rawLine.match(
      /^(\s*)(?:export\s+(?:default\s+)?)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(class|interface|type|enum|function\*?)\s+([a-zA-Z0-9_$]+(?:<[^>]+>)?(?:\s*\([^)]*\))?)/
    );
    if (declMatch) {
      const indent = declMatch[1].length > 0 ? "  " : "";
      symbols.push({
        line: lineNum,
        kind: declMatch[2],
        signature: `${indent}${declMatch[2]} ${declMatch[3].trim()}`,
      });
      continue;
    }

    // Top-level const arrow functions
    const constFnMatch = rawLine.match(
      /^(?:export\s+)?const\s+([a-zA-Z0-9_$]+)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z0-9_$]+)\s*=>/
    );
    if (constFnMatch) {
      symbols.push({
        line: lineNum,
        kind: "fn",
        signature: `const ${constFnMatch[1]} = (...) =>`,
      });
      continue;
    }

    // Class methods (indented 2 or 4 spaces)
    const methodMatch = rawLine.match(
      /^(\s{2,4})(?:public|private|protected|static|readonly|async|get|set|\s)*([a-zA-Z0-9_$]+)\s*(?:<[^>]+>)?\s*\(([^)]*)\)\s*(?::\s*[^{;]+)?\s*\{/
    );
    if (methodMatch) {
      const name = methodMatch[2];
      if (!["if", "for", "while", "switch", "catch", "constructor", "return", "typeof"].includes(name)) {
        symbols.push({
          line: lineNum,
          kind: "method",
          signature: `  ${name}(${methodMatch[3].trim()})`,
        });
      }
    }
  }

  return symbols;
}

export function cmdOutline(args: string[]): void {
  const fileArg = args[0];
  if (!fileArg) {
    throw new Error("Usage: cls-file outline <path>");
  }
  const filePath = resolveTargetPath(fileArg, true);
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) {
    throw new Error(`Not a file: ${fileArg}`);
  }
  const content = fs.readFileSync(filePath, "utf-8");
  const lines = splitLines(content);
  const ext = path.extname(filePath).toLowerCase();
  const rel = path.relative(process.cwd(), filePath) || fileArg;

  if (lines.length === 0) {
    console.log(`Outline: ${rel} (empty, 0 lines)`);
    return;
  }

  const symbols = extractOutlineSymbols(lines, ext);
  console.log(`Outline: ${rel} (${lines.length} lines, ${symbols.length} symbol(s))`);
  if (symbols.length === 0) {
    console.log("  (no top-level symbols detected; use `cls-file read` to inspect content)");
    return;
  }

  const padWidth = String(lines.length).length;
  for (const sym of symbols) {
    console.log(`  L${String(sym.line).padStart(padWidth, " ")} | [${sym.kind}] ${sym.signature}`);
  }
}
