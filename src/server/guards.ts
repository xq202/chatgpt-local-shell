import * as path from "node:path";

// Dangerous command patterns prevention
export const DANGEROUS_PATTERNS = [
  /rm\s+(-[a-zA-Z]*r[a-zA-Z]*f|-[a-zA-Z]*f[a-zA-Z]*r)\s+(\/|~\/|\$HOME\/?)\s*($|[;&|])/i,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, // Fork bomb
  /mkfs(\.[a-z0-9]+)?\s+\/dev\//i,
  /dd\s+if=.*of=\/dev\/(sd[a-z]|nvme[0-9]n[0-9]|hd[a-z])/i,
  />\s*\/dev\/(sd[a-z]|nvme[0-9]n[0-9]|hd[a-z])/i,
];

export function isCommandDangerous(cmd: string): boolean {
  return DANGEROUS_PATTERNS.some((pattern) => pattern.test(cmd.trim()));
}

export interface InteractiveGuardResult {
  blocked: boolean;
  rule?: string;
  reason?: string;
  suggestion?: string;
}

export function splitShellSegments(cmd: string): string[] {
  // Split top-level command segments on &&, ||, ;, |, or newlines (outside quotes)
  const segments: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    const prev = i > 0 ? cmd[i - 1] : "";
    if (quote) {
      current += ch;
      if (ch === quote && prev !== "\\") {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "\n" || ch === ";") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }
    if ((ch === "&" && cmd[i + 1] === "&") || (ch === "|" && cmd[i + 1] === "|")) {
      if (current.trim()) segments.push(current.trim());
      current = "";
      i++;
      continue;
    }
    if (ch === "|") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) segments.push(current.trim());
  return segments;
}

export function tokenizeSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i];
    const prev = i > 0 ? segment[i - 1] : "";
    if (quote) {
      if (ch === quote && prev !== "\\") {
        quote = null;
      } else {
        current += ch;
      }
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

export function checkInteractiveCommand(cmd: string): InteractiveGuardResult {
  // If heredoc or input redirection is used, stdin is explicitly fed
  const hasExplicitStdin = /<<-?\s*['"]?[a-zA-Z0-9_]+['"]?|<<<|\s<\s*\S+/.test(cmd);
  const segments = splitShellSegments(cmd);

  for (let segIdx = 0; segIdx < segments.length; segIdx++) {
    const seg = segments[segIdx];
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
    const hasPipeIn = segIdx > 0 && cmd.includes("|");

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

    // 5. Bare language REPLs (python, node, bun, irb, php, lua, R)
    const replBins = new Set(["python", "python3", "node", "irb", "lua", "R"]);
    if (replBins.has(bin) && args.length === 0 && !hasExplicitStdin && !hasPipeIn) {
      return {
        blocked: true,
        rule: "bare-repl",
        reason: `Chạy '${bin}' không kèm tham số sẽ mở REPL tương tác và treo chờ input.`,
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

    // 6. Git interactive subcommands
    if (bin === "git" && args.length > 0) {
      const sub = args.find((a) => !a.startsWith("-")) || "";
      const subArgs = args.slice(args.indexOf(sub) + 1);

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
