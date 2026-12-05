import * as fs from "node:fs";
import * as path from "node:path";
import { ALLOWED_ROOT, isPathInsideRoot } from "./path-guard.ts";

export function findNearestTsConfig(startDir: string): string | null {
  let current = startDir;
  while (current && isPathInsideRoot(ALLOWED_ROOT, current)) {
    const candidate = path.join(current, "tsconfig.json");
    if (fs.existsSync(candidate)) return candidate;
    if (current === ALLOWED_ROOT) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export function runPostEditDiagnostics(filePaths: string[]): void {
  if (process.env.CLS_NO_DIAG === "1" || filePaths.length === 0) return;

  const uniquePaths = [...new Set(filePaths)];
  const issues: string[] = [];

  for (const fp of uniquePaths) {
    const rel = path.relative(process.cwd(), fp) || fp;
    const ext = path.extname(fp).toLowerCase();

    // 1. JSON syntax check
    if (ext === ".json") {
      try {
        JSON.parse(fs.readFileSync(fp, "utf-8"));
      } catch (err: any) {
        issues.push(`[JSON Syntax] ${rel}: ${err?.message || err}`);
      }
      continue;
    }

    // 2. Fast single-file syntax check via Bun.Transpiler for JS/TS/JSX/TSX
    if ([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].includes(ext)) {
      try {
        const rawExt = ext.replace(".", "");
        const loader = rawExt === "ts" || rawExt === "tsx" || rawExt === "jsx" ? rawExt : "js";
        const transpiler = new Bun.Transpiler({ loader });
        transpiler.transformSync(fs.readFileSync(fp, "utf-8"));
      } catch (err: any) {
        const msg = String(err?.message || err).trim();
        issues.push(`[Syntax Error] ${rel}:\n${msg}`);
      }
      continue;
    }

    // 3. Python syntax check if python3 exists
    if (ext === ".py") {
      const pyCheck = Bun.spawnSync(["python3", "-m", "py_compile", fp], { stderr: "pipe" });
      if (pyCheck.exitCode !== 0) {
        const errText = new TextDecoder().decode(pyCheck.stderr).trim();
        issues.push(`[Python Syntax] ${rel}:\n${errText}`);
      }
    }
  }

  // 4. Project-level TypeScript typecheck if any TS/TSX file was edited inside a tsconfig project
  const tsFiles = uniquePaths.filter((fp) => [".ts", ".tsx"].includes(path.extname(fp).toLowerCase()));
  if (tsFiles.length > 0) {
    const tsconfig = findNearestTsConfig(path.dirname(tsFiles[0]));
    if (tsconfig) {
      const projectDir = path.dirname(tsconfig);
      const localTsc = path.join(projectDir, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
      const tscBin = fs.existsSync(localTsc) ? localTsc : Bun.which("tsc");
      if (tscBin) {
        // Check project tsconfig first; if an edited file is outside tsconfig, check it with ESNext target/module flags
        const commands: string[][] = [
          [tscBin, "--noEmit", "--pretty", "false", "-p", tsconfig],
          [
            tscBin,
            "--noEmit",
            "--pretty",
            "false",
            "--target",
            "esnext",
            "--module",
            "esnext",
            "--moduleResolution",
            "bundler",
            "--allowImportingTsExtensions",
            "--skipLibCheck",
            ...tsFiles,
          ],
        ];
        const diagLines: string[] = [];
        for (const cmdArgs of commands) {
          const tscRes = Bun.spawnSync(cmdArgs, {
            cwd: projectDir,
            stdout: "pipe",
            stderr: "pipe",
          });
          if (tscRes.exitCode !== 0) {
            const combined = (
              new TextDecoder().decode(tscRes.stdout) +
              "\n" +
              new TextDecoder().decode(tscRes.stderr)
            ).trim();
            for (const line of combined.split("\n")) {
              const trimmed = line.trim();
              if (trimmed && !diagLines.includes(trimmed)) {
                diagLines.push(trimmed);
              }
            }
          }
        }
        if (diagLines.length > 0) {
          const preview = diagLines.slice(0, 15).join("\n");
          const suffix = diagLines.length > 15 ? `\n... (+${diagLines.length - 15} more TypeScript diagnostic line(s))` : "";
          issues.push(`[TypeScript Diagnostics]\n${preview}${suffix}`);
        }
      }
    }
  }

  if (issues.length > 0) {
    console.log(`\n⚠️ [Post-Edit Diagnostics] Found ${issues.length} issue(s):\n${issues.join("\n\n")}`);
  }
}
