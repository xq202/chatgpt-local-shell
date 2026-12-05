import * as path from "node:path";

// Dangerous command patterns prevention
export const DANGEROUS_PATTERNS = [
  /rm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(?:--no-preserve-root\s+)?(\/\*?|~\/?\*?|\$(?:\{?HOME\}?)\/?\*?)(?:\s+--no-preserve-root)?\s*($|[;&|])/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, // Fork bomb
  /mkfs(\.[a-z0-9]+)?\s+\/dev\//i,
  /dd\s+if=.*of=\/dev\/(sd[a-z]|nvme[0-9]n[0-9]|hd[a-z])/i,
  />\s*\/dev\/(sd[a-z]|nvme[0-9]n[0-9]|hd[a-z])/i,
];

const DANGEROUS_RM_TARGETS = new Set([
  "/",
  "/*",
  "~",
  "~/",
  "~/*",
  "$HOME",
  "$HOME/",
  "$HOME/*",
  "${HOME}",
  "${HOME}/",
  "${HOME}/*",
]);

function isDangerousRmSegment(seg: string): boolean {
  const rawTokens = tokenizeSegment(seg);
  let idx = 0;
  while (idx < rawTokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTokens[idx])) {
    idx++;
  }
  const tokens = rawTokens.slice(idx);
  if (tokens.length === 0) return false;

  // Strip optional leading sudo + flags
  let cmdIdx = 0;
  if (path.basename(tokens[0]) === "sudo") {
    cmdIdx = 1;
    while (cmdIdx < tokens.length && tokens[cmdIdx].startsWith("-")) {
      cmdIdx++;
    }
  }
  if (cmdIdx >= tokens.length || path.basename(tokens[cmdIdx]) !== "rm") {
    return false;
  }

  let hasRecursive = false;
  let hasForce = false;
  let hasDangerousTarget = false;
  let endOfFlags = false;

  for (const arg of tokens.slice(cmdIdx + 1)) {
    if (!endOfFlags && arg === "--") {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && arg.startsWith("-")) {
      if (arg === "--recursive") hasRecursive = true;
      else if (arg === "--force") hasForce = true;
      else if (!arg.startsWith("--")) {
        if (arg.includes("r") || arg.includes("R")) hasRecursive = true;
        if (arg.includes("f")) hasForce = true;
      }
      continue;
    }
    if (DANGEROUS_RM_TARGETS.has(arg)) {
      hasDangerousTarget = true;
    }
  }

  return hasRecursive && hasForce && hasDangerousTarget;
}

export function isCommandDangerous(cmd: string): boolean {
  const trimmed = cmd.trim();
  if (DANGEROUS_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return true;
  }
  return splitShellSegments(trimmed).some((seg) => isDangerousRmSegment(seg));
}

export interface InteractiveGuardResult {
  blocked: boolean;
  rule?: string;
  reason?: string;
  suggestion?: string;
}

export interface ShellSegmentEntry {
  segment: string;
  precededByPipe: boolean;
}

export function splitShellSegmentsWithOps(cmd: string): ShellSegmentEntry[] {
  // Split top-level command segments on &&, ||, ;, |, or newlines (outside quotes)
  const entries: ShellSegmentEntry[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let precededByPipe = false;

  const pushSegment = (nextPrecededByPipe: boolean) => {
    const trimmed = current.trim();
    if (trimmed) {
      entries.push({ segment: trimmed, precededByPipe });
    }
    current = "";
    precededByPipe = nextPrecededByPipe;
  };

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < cmd.length) {
        current += ch + cmd[i + 1];
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      current += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < cmd.length) {
      current += ch + cmd[i + 1];
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\n" || ch === ";") {
      pushSegment(false);
      continue;
    }
    if ((ch === "&" && cmd[i + 1] === "&") || (ch === "|" && cmd[i + 1] === "|")) {
      pushSegment(false);
      i++;
      continue;
    }
    if (ch === "|") {
      pushSegment(true);
      continue;
    }
    current += ch;
  }
  const trimmed = current.trim();
  if (trimmed) {
    entries.push({ segment: trimmed, precededByPipe });
  }
  return entries;
}

export function splitShellSegments(cmd: string): string[] {
  return splitShellSegmentsWithOps(cmd).map((entry) => entry.segment);
}

export function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
        const next = segment[i + 1];
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
          i++;
          continue;
        }
      }
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "\\" && i + 1 < segment.length) {
      current += segment[i + 1];
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function segmentHasExplicitStdin(seg: string): boolean {
  let outsideQuotes = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < seg.length) {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "\\" && i + 1 < seg.length) {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      outsideQuotes += " ";
      continue;
    }
    outsideQuotes += ch;
  }
  return /<<-?\s*\S+|<<<|(?:^|\s)<\s*\S+/.test(outsideQuotes);
}

const GIT_VALUE_GLOBAL_FLAGS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--super-prefix",
  "--config-env",
  "--list-cmds",
]);

const PYTHON_REPL_ONLY_FLAGS = new Set([
  "-q",
  "--quiet",
  "-i",
  "-B",
  "-u",
  "-O",
  "-OO",
  "-s",
  "-E",
  "-S",
  "-v",
]);

const NODE_REPL_ONLY_FLAGS = new Set(["-q", "--quiet", "-i", "--interactive", "--no-warnings"]);

export function checkInteractiveCommand(cmd: string): InteractiveGuardResult {
  const segments = splitShellSegmentsWithOps(cmd);

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const { segment: seg, precededByPipe } = segments[segIdx];
    const hasExplicitStdin = segmentHasExplicitStdin(seg);
    const hasPipeIn = precededByPipe;

    const rawTokens = tokenizeSegment(seg);
    // Strip leading VAR=val env assignments
    let idx = 0;
    while (idx < rawTokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTokens[idx])) {
      idx++;
    }
    const tokens = rawTokens.slice(idx);
    if (tokens.length === 0) continue;

    const bin = path.basename(tokens[0]);
    const args = tokens.slice(1);

    // 1. Interactive terminal editors & TUI monitors
    const tuiEditors = new Set(["vim", "vi", "nvim", "nano", "emacs", "pico", "joe", "micro"]);
    if (tuiEditors.has(bin)) {
      return {
        blocked: true,
        rule: "tui-editor",
        reason: `Lệnh '${bin}' mở trình soạn thảo TUI tương tác và sẽ bị treo khi chạy ngầm.`,
        suggestion: "Dùng `cls-file patch`, `cls-file replace-lines` hoặc `cls-file write` để sửa file không tương tác.",
      };
    }

    const tuiMonitors = new Set(["top", "htop", "btop", "watch", "tmux", "screen"]);
    if (tuiMonitors.has(bin)) {
      return {
        blocked: true,
        rule: "tui-monitor",
        reason: `Lệnh '${bin}' chạy giao diện theo dõi liên tục/tương tác và sẽ treo đến khi timeout.`,
        suggestion: bin === "top" || bin === "htop" || bin === "btop"
          ? "Dùng `ps aux --sort=-%mem | head -n 20` hoặc `top -b -n 1` để lấy snapshot một lần."
          : "Chạy lệnh một lần thay vì mở phiên tương tác liên tục.",
      };
    }

    // 2. Pagers without piped/batch mode
    if ((bin === "less" || bin === "more" || bin === "man") && !hasPipeIn) {
      return {
        blocked: true,
        rule: "pager",
        reason: `Lệnh '${bin}' mở bộ phân trang (pager) chờ phím bấm từ người dùng.`,
        suggestion: bin === "man"
          ? `Dùng \`MANPAGER=cat man ${args.join(" ") || "<cmd>"}\` hoặc \`<cmd> --help\`.`
          : `Dùng \`cls-file read ${args[0] || "<file>"}\` hoặc \`cat ${args.join(" ")}\`.`,
      };
    }

    // 3. Remote interactive shells
    if (bin === "ssh" || bin === "telnet" || bin === "ftp" || bin === "sftp") {
      // Allow non-interactive ssh if BatchMode=yes and a remote command is supplied
      const hasBatchMode = args.some((a) => /BatchMode=yes/i.test(a));
      if (!hasBatchMode) {
        return {
          blocked: true,
          rule: "remote-shell",
          reason: `Lệnh '${bin}' có thể mở phiên từ xa hoặc dừng hỏi mật khẩu/host key.`,
          suggestion: "Nếu cần chạy lệnh SSH tự động, dùng `ssh -o BatchMode=yes -o ConnectTimeout=10 user@host '<cmd>'`.",
        };
      }
    }

    // 4. Privilege escalation / password prompts
    if (bin === "sudo") {
      const hasNonInteractive = args.some((a) => a === "-n" || a === "--non-interactive" || a === "-S" || a === "--stdin");
      if (!hasNonInteractive && !hasExplicitStdin) {
        return {
          blocked: true,
          rule: "sudo-prompt",
          reason: "Lệnh `sudo` không có cờ `-n` sẽ dừng lại chờ nhập mật khẩu và gây treo.",
          suggestion: "Dùng `sudo -n <lệnh>` (nếu đã cấu hình NOPASSWD) hoặc chạy lệnh cần quyền root trực tiếp trên terminal của bạn.",
        };
      }
    }

    if (bin === "su" || bin === "passwd") {
      return {
        blocked: true,
        rule: "auth-prompt",
        reason: `Lệnh '${bin}' yêu cầu nhập mật khẩu tương tác từ TTY.`,
        suggestion: "Thực hiện thao tác xác thực này trực tiếp trên terminal cá nhân.",
      };
    }

    // 5. Bare language REPLs & interactive flags (python, node, bun, irb, php, lua, R)
    const bareReplBins = new Set(["python", "python3", "node", "irb", "php", "lua", "R"]);
    const isBareRepl = bareReplBins.has(bin) && args.length === 0;
    const isPythonFlagRepl =
      (bin === "python" || bin === "python3") &&
      (args.some((a) => a === "-i" || a === "--interactive") ||
        (args.length > 0 && args.every((a) => PYTHON_REPL_ONLY_FLAGS.has(a))));
    const isNodeFlagRepl =
      bin === "node" &&
      (args.some((a) => a === "-i" || a === "--interactive") ||
        (args.length > 0 && args.every((a) => NODE_REPL_ONLY_FLAGS.has(a))));
    const isPhpInteractive = bin === "php" && args.includes("-a");

    if ((isBareRepl || isPythonFlagRepl || isNodeFlagRepl || isPhpInteractive) && !hasExplicitStdin && !hasPipeIn) {
      return {
        blocked: true,
        rule: "bare-repl",
        reason: `Chạy '${bin}' ở chế độ REPL sẽ mở phiên tương tác và treo chờ input.`,
        suggestion: `Truyền đường dẫn script hoặc dùng cờ thực thi inline (ví dụ: \`${bin} -c "..."\` hoặc \`node -e "..."\`).`,
      };
    }
    if (bin === "bun" && args.length === 0 && !hasExplicitStdin && !hasPipeIn) {
      return {
        blocked: true,
        rule: "bare-repl",
        reason: "Chạy `bun` không kèm tham số chỉ in trợ giúp hoặc chờ tác vụ; hãy chỉ rõ lệnh con.",
        suggestion: "Dùng `bun run <file>`, `bun test` hoặc `bun -e \"...\"`.",
      };
    }

    // 5b. Interactive DB shells without batch query/file
    if (bin === "sqlite3" && !hasExplicitStdin && !hasPipeIn) {
      const hasInfoFlag = args.some((a) => a === "-version" || a === "--version" || a === "-help" || a === "--help");
      const positionals = args.filter((a) => !a.startsWith("-"));
      if (!hasInfoFlag && positionals.length <= 1) {
        return {
          blocked: true,
          rule: "db-repl",
          reason: "Lệnh `sqlite3` không kèm câu truy vấn SQL sẽ mở shell tương tác và treo.",
          suggestion: "Truyền câu lệnh SQL làm tham số thứ hai: `sqlite3 <db> \"SELECT ...\"`.",
        };
      }
    }
    if (bin === "psql" && !hasExplicitStdin && !hasPipeIn) {
      const hasBatchFlag = args.some(
        (a) =>
          a === "-c" ||
          a.startsWith("--command") ||
          a === "-f" ||
          a.startsWith("--file") ||
          a === "-l" ||
          a === "--list" ||
          a === "-V" ||
          a === "--version" ||
          a === "--help" ||
          a === "-?"
      );
      if (!hasBatchFlag) {
        return {
          blocked: true,
          rule: "db-repl",
          reason: "Lệnh `psql` thiếu `-c` hoặc `-f` sẽ mở shell PostgreSQL tương tác.",
          suggestion: "Dùng `psql <conn> -c \"<SQL>\"` hoặc `psql <conn> -f <file.sql>`.",
        };
      }
    }
    if (bin === "mysql" && !hasExplicitStdin && !hasPipeIn) {
      const hasBatchFlag = args.some(
        (a) =>
          a === "-e" ||
          a.startsWith("--execute") ||
          a === "-V" ||
          a === "--version" ||
          a === "--help" ||
          a === "-?"
      );
      if (!hasBatchFlag) {
        return {
          blocked: true,
          rule: "db-repl",
          reason: "Lệnh `mysql` thiếu `-e` hoặc input redirection sẽ mở shell MySQL tương tác.",
          suggestion: "Dùng `mysql <db> -e \"<SQL>\"` hoặc chuyển hướng file `< dump.sql`.",
        };
      }
    }

    // 5c. Interactive container exec/run TTY sessions
    if (bin === "docker" || bin === "podman" || bin === "kubectl") {
      const sub = args.find((a) => !a.startsWith("-")) || "";
      if (sub === "exec" || (bin !== "kubectl" && sub === "run")) {
        const subArgs = args.slice(args.indexOf(sub) + 1);
        const hasInteractiveFlag = subArgs.some(
          (a) => a === "--interactive" || /^-[a-zA-Z]*i/.test(a)
        );
        const hasTtyFlag = subArgs.some((a) => a === "--tty" || /^-[a-zA-Z]*t/.test(a));
        if (hasInteractiveFlag && hasTtyFlag && !hasExplicitStdin) {
          return {
            blocked: true,
            rule: "container-tty",
            reason: `Lệnh \`${bin} ${sub} -it\` mở phiên TTY tương tác và sẽ bị treo.`,
            suggestion: `Bỏ cờ \`-t\`/\`-i\` và truyền lệnh thực thi trực tiếp (ví dụ: \`${bin} ${sub} <target> sh -c "..."\`).`,
          };
        }
      }
    }

    // 6. Git interactive subcommands
    if (bin === "git" && args.length > 0) {
      let gIdx = 0;
      while (gIdx < args.length) {
        const flag = args[gIdx];
        if (flag === "--") {
          gIdx++;
          break;
        }
        if (!flag.startsWith("-")) break;
        gIdx += GIT_VALUE_GLOBAL_FLAGS.has(flag) ? 2 : 1;
      }
      const sub = args[gIdx] || "";
      const subArgs = args.slice(gIdx + 1);

      if (sub === "commit") {
        const hasMsgOrNoEdit = subArgs.some(
          (a) =>
            a === "-m" ||
            a.startsWith("-m") ||
            a === "--message" ||
            a.startsWith("--message=") ||
            a === "--no-edit" ||
            a === "-F" ||
            a.startsWith("--file=") ||
            a === "-C" ||
            a === "--reuse-message"
        );
        if (!hasMsgOrNoEdit) {
          return {
            blocked: true,
            rule: "git-commit-editor",
            reason: "Lệnh `git commit` thiếu `-m` hoặc `--no-edit` sẽ mở editor tương tác và bị treo.",
            suggestion: "Dùng `git commit -m \"<nội dung commit>\"` hoặc `git commit --amend --no-edit`.",
          };
        }
      }

      if (sub === "rebase" && subArgs.some((a) => a === "-i" || a === "--interactive")) {
        return {
          blocked: true,
          rule: "git-interactive",
          reason: "Lệnh `git rebase -i` yêu cầu editor tương tác.",
          suggestion: "Dùng `git rebase <branch>` không tương tác hoặc thao tác trực tiếp trên terminal.",
        };
      }

      if (sub === "add" && subArgs.some((a) => a === "-p" || a === "--patch" || a === "-i" || a === "--interactive")) {
        return {
          blocked: true,
          rule: "git-interactive",
          reason: "Lệnh `git add -p/-i` yêu cầu chọn từng hunk tương tác từ bàn phím.",
          suggestion: "Dùng `git add <file>` cho từng tệp cụ thể thay vì chế độ `-p`.",
        };
      }
    }

    // 7. Interactive package/init prompts
    if ((bin === "npm" || bin === "yarn" || bin === "pnpm" || bin === "bun") && args[0] === "init") {
      const hasYes = args.some((a) => a === "-y" || a === "--yes");
      if (!hasYes) {
        return {
          blocked: true,
          rule: "pkg-init-prompt",
          reason: `Lệnh \`${bin} init\` thiếu cờ \`-y\` sẽ dừng hỏi từng trường cấu hình.`,
          suggestion: `Dùng \`${bin} init -y\` để khởi tạo mặc định không tương tác.`,
        };
      }
    }

    if ((bin === "apt" || bin === "apt-get" || bin === "dnf" || bin === "yum") && (args.includes("install") || args.includes("remove") || args.includes("upgrade"))) {
      const hasYes = args.some((a) => a === "-y" || a === "--yes" || a === "--assumeyes");
      if (!hasYes) {
        return {
          blocked: true,
          rule: "pkg-manager-prompt",
          reason: `Lệnh \`${bin}\` thiếu cờ \`-y\` sẽ dừng chờ xác nhận \`[Y/n]\`.`,
          suggestion: `Thêm \`-y\` (ví dụ: \`sudo -n ${bin} install -y <package>\`).`,
        };
      }
    }
  }

  return { blocked: false };
}
