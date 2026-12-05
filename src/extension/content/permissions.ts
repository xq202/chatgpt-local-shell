export type CommandTier = "read-only" | "auto-edit" | "exec";

export function splitShellSegments(command: string): string[] | null {
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    const next = command[i + 1];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < command.length) {
        current += ch + next;
        i++;
        continue;
      }
      if (quote === '"' && (ch === "`" || (ch === "$" && next === "("))) {
        return null;
      }
      if (ch === quote) quote = null;
      current += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < command.length) {
      current += ch + next;
      i++;
      continue;
    }
    // Reject command substitution, subshells, redirections, backgrounding
    if (
      ch === "`" ||
      ch === ">" ||
      ch === "<" ||
      ch === "(" ||
      ch === ")" ||
      (ch === "$" && next === "(")
    ) {
      return null;
    }
    if (ch === ";" || ch === "\n" || ch === "|") {
      if (ch === "|" && next === "|") i++;
      segments.push(current.trim());
      current = "";
      continue;
    }
    if (ch === "&") {
      if (next === "&") {
        i++;
        segments.push(current.trim());
        current = "";
        continue;
      }
      return null; // single & background operator
    }
    current += ch;
  }
  if (quote) return null; // unclosed quote
  segments.push(current.trim());
  return segments.filter(Boolean);
}

export function tokenizeSegment(seg: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) {
        tokens.push(cur);
        cur = "";
      }
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

const SIMPLE_READONLY_CMDS = new Set([
  "ls",
  "ll",
  "la",
  "dir",
  "pwd",
  "cd",
  "cat",
  "head",
  "tail",
  "less",
  "more",
  "wc",
  "stat",
  "file",
  "which",
  "whereis",
  "type",
  "uname",
  "whoami",
  "id",
  "hostname",
  "date",
  "uptime",
  "df",
  "du",
  "free",
  "ps",
  "pgrep",
  "lsof",
  "ss",
  "netstat",
  "env",
  "printenv",
  "echo",
  "printf",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "ag",
  "ack",
  "tree",
  "realpath",
  "readlink",
  "basename",
  "dirname",
  "diff",
  "cmp",
  "md5sum",
  "sha256sum",
  "jq",
  "yq",
]);

const GIT_READONLY_SUBCMDS = new Set([
  "status",
  "diff",
  "log",
  "show",
  "rev-parse",
  "ls-files",
  "ls-tree",
  "blame",
  "shortlog",
  "describe",
  "reflog",
  "grep",
]);

export function isSingleSegmentReadOnly(seg: string): boolean {
  const cleaned = seg.replace(/^\s*#.*$/, "").trim();
  if (!cleaned) return true;
  const tokens = tokenizeSegment(cleaned);
  if (!tokens.length) return false;

  // Strip leading VAR=val env assignments
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) {
    idx++;
  }
  if (idx >= tokens.length) return false;

  const cmd = tokens[idx];
  const args = tokens.slice(idx + 1);

  if (cmd === "cls-file") {
    const sub = args[0];
    return (
      sub === "read" ||
      sub === "r" ||
      sub === "outline" ||
      sub === "o" ||
      sub === "search" ||
      sub === "s" ||
      sub === "history" ||
      sub === "h"
    );
  }

  if (cmd === "find") {
    const forbiddenFindFlags = new Set([
      "-delete",
      "-exec",
      "-execdir",
      "-ok",
      "-okdir",
      "-fprint",
      "-fprint0",
      "-fprintf",
      "-fls",
    ]);
    return !args.some((a) => forbiddenFindFlags.has(a));
  }

  if (cmd === "sed") {
    // Only allow read-only quiet print/quit expressions (e.g. `sed -n '1,50p' file`); block -i, -f, e/w/r commands
    const safeSedExpr = /^[0-9$,+\s;]*(?:[pq=]|!d)(?:\s*;\s*[0-9$,+\s]*(?:[pq=]|!d))*$/;
    const scripts: string[] = [];
    let hasQuiet = false;
    let sawEndOfFlags = false;
    let positionalCount = 0;

    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (!sawEndOfFlags && a === "--") {
        sawEndOfFlags = true;
        continue;
      }
      if (!sawEndOfFlags && a.startsWith("-") && a.length > 1) {
        if (a === "-n" || a === "--quiet" || a === "--silent") {
          hasQuiet = true;
          continue;
        }
        if (a === "-e" || a === "--expression") {
          if (i + 1 >= args.length) return false;
          scripts.push(args[++i]);
          continue;
        }
        if (a.startsWith("--expression=")) {
          scripts.push(a.slice("--expression=".length));
          continue;
        }
        return false;
      }
      if (scripts.length === 0 && positionalCount === 0) {
        scripts.push(a);
      }
      positionalCount++;
    }

    if (!hasQuiet || scripts.length === 0) return false;
    return scripts.every((s) => safeSedExpr.test(String(s).trim()));
  }

  if (cmd === "git") {
    // Allow only safe read-only global git flags; reject config/exec overrides (-c, --config-env, --exec-path, etc.)
    let gIdx = 0;
    while (gIdx < args.length && args[gIdx].startsWith("-")) {
      const flag = args[gIdx];
      if (flag === "-C" || flag === "--git-dir" || flag === "--work-tree") {
        if (gIdx + 1 >= args.length) return false;
        gIdx += 2;
      } else if (
        flag === "--no-pager" ||
        flag === "-P" ||
        flag === "--bare" ||
        flag === "--no-optional-locks" ||
        flag === "--version" ||
        flag === "-v" ||
        flag === "--help" ||
        flag === "-h" ||
        flag.startsWith("--git-dir=") ||
        flag.startsWith("--work-tree=")
      ) {
        gIdx += 1;
      } else {
        return false;
      }
    }
    const sub = args[gIdx];
    if (!sub) return true;
    const subArgs = args.slice(gIdx + 1);
    const hasUnsafeGitSubFlag = subArgs.some(
      (a) =>
        a === "--output" ||
        a.startsWith("--output=") ||
        a === "--ext-diff" ||
        a === "--textconv" ||
        a === "--open-files-in-pager" ||
        a.startsWith("--open-files-in-pager=")
    );
    if (hasUnsafeGitSubFlag) return false;
    if (GIT_READONLY_SUBCMDS.has(sub)) return true;
    if (sub === "branch") {
      const writeFlags = new Set(["-d", "-D", "--delete", "-m", "-M", "--move", "-c", "-C", "--copy", "-f", "--force"]);
      return !subArgs.some((a) => writeFlags.has(a));
    }
    if (sub === "tag") {
      const writeFlags = new Set(["-d", "--delete", "-f", "--force", "-a", "-s", "-m"]);
      return !subArgs.some((a) => writeFlags.has(a));
    }
    if (sub === "remote") {
      return (
        subArgs.length === 0 ||
        (subArgs.length === 1 && (subArgs[0] === "-v" || subArgs[0] === "--verbose" || subArgs[0] === "show"))
      );
    }
    return false;
  }

  return SIMPLE_READONLY_CMDS.has(cmd);
}

export function isReadOnlyCommand(command: string): boolean {
  const raw = String(command || "").trim();
  if (!raw) return false;
  // Block heredocs
  if (raw.includes("<<")) return false;
  const segments = splitShellSegments(raw);
  if (!segments || segments.length === 0) return false;
  return segments.every((seg) => isSingleSegmentReadOnly(seg));
}

const SAFE_TEST_CMDS = new Set([
  "bun",
  "npm",
  "pnpm",
  "yarn",
  "npx",
  "pytest",
  "vitest",
  "jest",
  "cargo",
  "go",
  "tsc",
  "eslint",
  "prettier",
  "ruff",
  "mypy",
]);

const SAFE_TEST_SUBCMDS = new Set([
  "test",
  "check",
  "typecheck",
  "lint",
  "build",
  "fmt",
  "format",
  "vet",
  "clippy",
  "verify",
]);

export function isSingleSegmentAutoEditSafe(seg: string): boolean {
  if (isSingleSegmentReadOnly(seg)) return true;
  const cleaned = seg.replace(/^\s*#.*$/, "").trim();
  if (!cleaned) return true;
  const tokens = tokenizeSegment(cleaned);
  if (!tokens.length) return false;

  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) {
    idx++;
  }
  if (idx >= tokens.length) return false;

  const cmd = tokens[idx];
  const args = tokens.slice(idx + 1);

  // Allow all cls-file operations (read, outline, search, patch, multi-patch, replace-lines, write, append, history, undo)
  if (cmd === "cls-file") {
    return true;
  }

  // Allow mkdir -p for scaffolding new directories inside project
  if (cmd === "mkdir") {
    return true;
  }

  // Allow local test / lint / typecheck / build runners (block install/publish/deploy/exec)
  if (SAFE_TEST_CMDS.has(cmd)) {
    if (
      cmd === "tsc" ||
      cmd === "eslint" ||
      cmd === "prettier" ||
      cmd === "pytest" ||
      cmd === "vitest" ||
      cmd === "jest" ||
      cmd === "ruff" ||
      cmd === "mypy"
    ) {
      return true;
    }
    const sub = args[0] === "run" ? args[1] : args[0];
    return Boolean(sub && SAFE_TEST_SUBCMDS.has(sub));
  }

  return false;
}

export function stripHeredocBodies(raw: string): string | null {
  const lines = String(raw || "").replace(/\r\n/g, "\n").split("\n");
  const keptLines: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const pending: Array<{ tag: string; stripTabs: boolean; quoted: boolean }> = [];
    let cleaned = "";
    let quote: "'" | '"' | null = null;

    for (let j = 0; j < line.length; j++) {
      const ch = line[j];
      if (quote) {
        if (ch === "\\" && quote === '"' && j + 1 < line.length) {
          cleaned += ch + line[j + 1];
          j++;
          continue;
        }
        if (ch === quote) quote = null;
        cleaned += ch;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        cleaned += ch;
        continue;
      }
      if (ch === "\\" && j + 1 < line.length) {
        cleaned += ch + line[j + 1];
        j++;
        continue;
      }
      if (ch === "#" && (j === 0 || /\s/.test(line[j - 1]))) {
        cleaned += line.slice(j);
        break;
      }
      if (ch === "<" && line[j + 1] === "<" && line[j + 2] !== "<") {
        const rest = line.slice(j);
        const m = rest.match(/^<<(-?)\s*(?:(['"])([A-Za-z0-9_]+)\2|\\([A-Za-z0-9_]+)|([A-Za-z0-9_]+))/);
        if (!m) {
          return null;
        }
        const stripTabs = m[1] === "-";
        const quoted = Boolean(m[2] || m[4]);
        const tag = m[3] || m[4] || m[5];
        pending.push({ tag, stripTabs, quoted });
        cleaned += " ";
        j += m[0].length - 1;
        continue;
      }
      cleaned += ch;
    }

    keptLines.push(cleaned);
    i++;

    for (const hd of pending) {
      let closed = false;
      while (i < lines.length) {
        const bodyLine = lines[i];
        i++;
        const candidate = hd.stripTabs ? bodyLine.replace(/^\t+/, "") : bodyLine;
        if (candidate === hd.tag) {
          closed = true;
          break;
        }
        // Unquoted heredoc delimiters expand $(...) and backticks in bash
        if (!hd.quoted && (bodyLine.includes("$(") || bodyLine.includes("`"))) {
          return null;
        }
      }
      if (!closed) {
        return null;
      }
    }
  }

  return keptLines.join("\n");
}

export function classifyCommandTier(command: string): CommandTier {
  const raw = String(command || "").trim();
  if (!raw) return "exec";
  if (isReadOnlyCommand(raw)) return "read-only";

  // Strip heredoc bodies line-by-line while keeping trailing commands on the header line for validation
  const withoutHeredocBodies = stripHeredocBodies(raw);
  if (withoutHeredocBodies === null) return "exec";
  const segments = splitShellSegments(withoutHeredocBodies);
  if (segments && segments.length > 0 && segments.every((seg) => isSingleSegmentAutoEditSafe(seg))) {
    return "auto-edit";
  }
  return "exec";
}
