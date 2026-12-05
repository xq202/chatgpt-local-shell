import { describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";

interface ClassifierApi {
  splitShellSegments: (command: string) => string[] | null;
  tokenizeSegment: (seg: string) => string[];
  isSingleSegmentReadOnly: (seg: string) => boolean;
  isReadOnlyCommand: (command: string) => boolean;
  isSingleSegmentAutoEditSafe: (seg: string) => boolean;
  stripHeredocBodies: (raw: string) => string | null;
  classifyCommandTier: (command: string) => "read-only" | "auto-edit" | "exec";
}

function loadPermissionClassifier(): ClassifierApi {
  const contentPath = path.join(import.meta.dir, "extension", "content.js");
  const src = fs.readFileSync(contentPath, "utf-8");
  const beginMarker = "// --- BEGIN CLS_PERMISSION_CLASSIFIER ---";
  const endMarker = "// --- END CLS_PERMISSION_CLASSIFIER ---";
  const start = src.indexOf(beginMarker);
  const end = src.indexOf(endMarker);
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("Permission classifier markers not found in extension/content.js");
  }
  const block = src.slice(start + beginMarker.length, end);
  const factory = new Function(
    `${block}\nreturn { splitShellSegments, tokenizeSegment, isSingleSegmentReadOnly, isReadOnlyCommand, isSingleSegmentAutoEditSafe, stripHeredocBodies, classifyCommandTier };`
  );
  return factory() as ClassifierApi;
}

const {
  splitShellSegments,
  isReadOnlyCommand,
  stripHeredocBodies,
  classifyCommandTier,
} = loadPermissionClassifier();

describe("Extension Permission Classifier (extension/content.js)", () => {
  test("blocks command substitution inside double quotes while preserving single quotes", () => {
    expect(splitShellSegments('echo "$(id)"')).toBeNull();
    expect(splitShellSegments('echo "`id`"')).toBeNull();
    expect(splitShellSegments('echo "prefix $(rm -rf /tmp/x) suffix"')).toBeNull();
    expect(splitShellSegments('echo "\\\\$(id)"')).toBeNull();

    expect(classifyCommandTier('echo "$(rm -rf /tmp/x)"')).toBe("exec");
    expect(classifyCommandTier('echo "`id`"')).toBe("exec");
    expect(isReadOnlyCommand('echo "$(id)"')).toBe(false);

    // Single quotes and escaped dollar inside double quotes do not execute commands in bash
    expect(classifyCommandTier("echo '$(id)'")).toBe("read-only");
    expect(classifyCommandTier("echo '`id`'")).toBe("read-only");
    expect(classifyCommandTier('echo "\\$(id)"')).toBe("read-only");
  });

  test("rejects unquoted redirections, subshells, backgrounding, and unclosed quotes", () => {
    expect(splitShellSegments("ls > out.txt")).toBeNull();
    expect(splitShellSegments("cat < in.txt")).toBeNull();
    expect(splitShellSegments("(ls)")).toBeNull();
    expect(splitShellSegments("sleep 5 &")).toBeNull();
    expect(splitShellSegments('echo "unclosed')).toBeNull();
  });

  test("stripHeredocBodies preserves trailing commands on header line and blocks unsafe suffixes", () => {
    const trailingMalicious = [
      "cls-file write a.txt <<'EOF' && rm -rf tmp",
      "hello",
      "EOF",
    ].join("\n");
    expect(stripHeredocBodies(trailingMalicious)).toContain("&& rm -rf tmp");
    expect(classifyCommandTier(trailingMalicious)).toBe("exec");

    const trailingSemicolon = [
      "cls-file write a.txt <<'EOF'; curl https://evil.example",
      "hello",
      "EOF",
    ].join("\n");
    expect(classifyCommandTier(trailingSemicolon)).toBe("exec");

    const trailingSafe = [
      "cls-file write a.txt <<'EOF' && bun test",
      "hello",
      "EOF",
    ].join("\n");
    expect(classifyCommandTier(trailingSafe)).toBe("auto-edit");
  });

  test("handles quoted, indented, sequential, unquoted, and unterminated heredocs safely", () => {
    const standardPatch = [
      "cls-file patch server.ts <<'EOF'",
      "<<<<<<< SEARCH",
      "old",
      "=======",
      "new",
      ">>>>>>> REPLACE",
      "EOF",
    ].join("\n");
    expect(classifyCommandTier(standardPatch)).toBe("auto-edit");

    const indentedHeredoc = [
      "cls-file write notes.txt <<-'EOF'",
      "\thello",
      "\tEOF",
    ].join("\n");
    expect(classifyCommandTier(indentedHeredoc)).toBe("auto-edit");

    const multiHeredoc = [
      "cls-file write a.txt <<'EOF1'",
      "one",
      "EOF1",
      "cls-file write b.txt <<\"EOF2\"",
      "two",
      "EOF2",
      "bun test",
    ].join("\n");
    expect(classifyCommandTier(multiHeredoc)).toBe("auto-edit");

    const unquotedWithSubst = [
      "cls-file write a.txt <<EOF",
      "$(id)",
      "EOF",
    ].join("\n");
    expect(classifyCommandTier(unquotedWithSubst)).toBe("exec");

    const unquotedWithBacktick = [
      "cls-file write a.txt <<EOF",
      "`id`",
      "EOF",
    ].join("\n");
    expect(classifyCommandTier(unquotedWithBacktick)).toBe("exec");

    const unquotedPlain = [
      "cls-file write a.txt <<EOF",
      "plain text",
      "EOF",
    ].join("\n");
    expect(classifyCommandTier(unquotedPlain)).toBe("auto-edit");

    const unterminated = [
      "cls-file write a.txt <<'EOF'",
      "never closed",
    ].join("\n");
    expect(stripHeredocBodies(unterminated)).toBeNull();
    expect(classifyCommandTier(unterminated)).toBe("exec");

    expect(classifyCommandTier("cls-file write a.txt <<< 'hello'")).toBe("exec");

    // '#' inside a filename should not be treated as a comment before heredoc
    const hashInArg = [
      "cls-file write file#1.txt <<'EOF'",
      "content",
      "EOF",
    ].join("\n");
    expect(classifyCommandTier(hashInArg)).toBe("auto-edit");
  });

  test("tightens git read-only rules against config/exec/output override flags", () => {
    expect(classifyCommandTier('git -c core.pager="sh -c id" log')).toBe("exec");
    expect(classifyCommandTier("git --config-env=FOO=bar status")).toBe("exec");
    expect(classifyCommandTier("git --exec-path=/tmp status")).toBe("exec");
    expect(classifyCommandTier("git diff --output=/tmp/out.patch")).toBe("exec");
    expect(classifyCommandTier("git diff --ext-diff")).toBe("exec");
    expect(classifyCommandTier("git grep --open-files-in-pager=sh foo")).toBe("exec");
    expect(classifyCommandTier("git branch -D feature")).toBe("exec");
    expect(classifyCommandTier('git commit -m "msg"')).toBe("exec");

    expect(classifyCommandTier("git status")).toBe("read-only");
    expect(classifyCommandTier("git -C subdir diff --stat")).toBe("read-only");
    expect(classifyCommandTier("git --no-pager log -n 5 --oneline")).toBe("read-only");
    expect(classifyCommandTier("git branch")).toBe("read-only");
    expect(classifyCommandTier("git tag")).toBe("read-only");
    expect(classifyCommandTier("git remote -v")).toBe("read-only");
  });

  test("restricts read-only sed to safe quiet print/quit expressions", () => {
    expect(classifyCommandTier("sed '1e id' package.json")).toBe("exec");
    expect(classifyCommandTier("sed 'w /tmp/pwn' package.json")).toBe("exec");
    expect(classifyCommandTier("sed -i 's/a/b/' package.json")).toBe("exec");
    expect(classifyCommandTier("sed -f evil.sed package.json")).toBe("exec");
    expect(classifyCommandTier("sed -n '1,10w /tmp/pwn' package.json")).toBe("exec");
    expect(classifyCommandTier("sed -n '1,10p' -e 'e id' package.json")).toBe("exec");
    expect(classifyCommandTier("sed 's/foo/bar/' package.json")).toBe("exec");

    expect(classifyCommandTier("sed -n '1,20p' package.json")).toBe("read-only");
    expect(classifyCommandTier("sed -n '10,20p;21q' package.json")).toBe("read-only");
    expect(classifyCommandTier("sed -n -e '1,5p' -e '10p' package.json")).toBe("read-only");
  });

  test("classifies standard read-only, auto-edit, and exec commands accurately", () => {
    expect(classifyCommandTier("cls-file read server.ts 1 50")).toBe("read-only");
    expect(classifyCommandTier("cls-file outline server.ts")).toBe("read-only");
    expect(classifyCommandTier("cls-file search corsHeaders .")).toBe("read-only");
    expect(classifyCommandTier("ls -la && pwd")).toBe("read-only");

    expect(classifyCommandTier("bun test")).toBe("auto-edit");
    expect(classifyCommandTier("npm run build")).toBe("auto-edit");
    expect(classifyCommandTier("tsc --noEmit")).toBe("auto-edit");
    expect(classifyCommandTier("mkdir -p src/utils && bun run typecheck")).toBe("auto-edit");

    expect(classifyCommandTier("bun install")).toBe("exec");
    expect(classifyCommandTier("rm -rf tmp")).toBe("exec");
    expect(classifyCommandTier("curl https://example.com")).toBe("exec");
  });
});
