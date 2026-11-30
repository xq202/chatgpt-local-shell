#!/usr/bin/env bun
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
const isWin = process.platform === "win32";

function logStep(step: string, msg: string) {
  console.log(`[${step}] ${msg}`);
}

function commandExists(cmd: string): boolean {
  try {
    return Boolean(Bun.which(cmd));
  } catch {
    return false;
  }
}

function runSync(cmd: string[], cwd = ROOT_DIR) {
  return Bun.spawnSync(cmd, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
    stdin: "inherit",
  });
}

async function ensureDependencies() {
  const pkgPath = path.join(ROOT_DIR, "package.json");
  if (!fs.existsSync(pkgPath)) return;

  const nodeModules = path.join(ROOT_DIR, "node_modules");
  if (!fs.existsSync(nodeModules)) {
    logStep("DEPS", "Đang cài đặt dependencies bằng bun install...");
    const res = runSync(["bun", "install"]);
    if (res.exitCode !== 0) {
      console.warn("[WARN] bun install không thành công (server vẫn có thể chạy trực tiếp với Bun).");
    }
  } else {
    logStep("DEPS", "Đã có node_modules.");
  }
}

function ensureAllowedRoot() {
  const envRoot = process.env.ALLOWED_ROOT?.trim();
  const launchCwd = process.env.CLS_LAUNCH_CWD?.trim();
  const targetRoot = envRoot
    ? path.resolve(envRoot)
    : launchCwd
      ? path.resolve(launchCwd)
      : process.cwd();

  if (!fs.existsSync(targetRoot)) {
    fs.mkdirSync(targetRoot, { recursive: true });
    logStep("DIR", `Đã tạo thư mục làm việc mặc định: ${targetRoot}`);
  } else {
    logStep("DIR", `Thư mục làm việc sẵn sàng: ${targetRoot}`);
  }
}

function ensureEnvFile() {
  const envPath = path.join(ROOT_DIR, ".env");
  const examplePath = path.join(ROOT_DIR, ".env.example");

  if (!fs.existsSync(examplePath)) {
    const sample = [
      "# Cấu hình tùy chọn cho chatgpt-local-shell",
      "# HOST=127.0.0.1",
      "# PORT=19888",
      "# ALLOWED_ROOT=/path/to/your/project",
      "# SHELL_RUNNER_TOKEN=",
      "",
    ].join("\n");
    fs.writeFileSync(examplePath, sample, "utf-8");
    logStep("ENV", "Đã tạo mẫu cấu hình .env.example");
  }

  if (!fs.existsSync(envPath)) {
    fs.copyFileSync(examplePath, envPath);
    logStep("ENV", "Đã khởi tạo .env từ .env.example");
  } else {
    logStep("ENV", "Đã có file .env");
  }
}

function ensureScriptsReady() {
  const clsFileSrc = path.join(ROOT_DIR, "scripts", "cls-file");
  if (!fs.existsSync(clsFileSrc)) {
    throw new Error(`Không tìm thấy ${clsFileSrc}`);
  }

  if (!isWin) {
    try {
      fs.chmodSync(clsFileSrc, 0o755);
      const startSh = path.join(ROOT_DIR, "start.sh");
      if (fs.existsSync(startSh)) fs.chmodSync(startSh, 0o755);
    } catch {}
  }

  logStep("CLI", "Công cụ cls-file đã sẵn sàng (tự động inject khi server thực thi lệnh).");
}

function checkPlatformTools() {
  logStep("OS", `Nền tảng: ${process.platform} (${os.arch()}) | Bun ${Bun.version}`);

  if (isWin) {
    const hasGitBash =
      commandExists("bash") ||
      fs.existsSync("C:\\Program Files\\Git\\bin\\bash.exe") ||
      fs.existsSync("C:\\Program Files (x86)\\Git\\bin\\bash.exe");

    if (hasGitBash) {
      logStep("SHELL", "Đã tìm thấy Git Bash trên Windows.");
    } else {
      console.warn(
        "[WARN] Chưa phát hiện Git Bash (bash.exe). Khuyến nghị cài Git for Windows (winget install Git.Git) để chạy lệnh bash mượt nhất."
      );
    }
  } else {
    const shell = process.env.SHELL || (commandExists("bash") ? "bash" : "sh");
    logStep("SHELL", `Shell mặc định: ${shell}`);
  }

  if (commandExists("git")) {
    logStep("GIT", "Đã cài đặt git.");
  } else {
    console.warn("[WARN] Chưa tìm thấy 'git' trong PATH.");
  }
}

async function main() {
  console.log("=== Thiết lập môi trường chatgpt-local-shell ===");
  checkPlatformTools();
  ensureAllowedRoot();
  ensureEnvFile();
  ensureScriptsReady();
  await ensureDependencies();

  console.log("\n[READY] Hoàn tất thiết lập môi trường!");
  console.log("Bước tiếp theo:");
  if (isWin) {
    console.log("  1. Chạy server ngầm : .\\start.bat start   (hoặc ./start.sh start trong Git Bash)");
    console.log("  2. Lấy Auth Token   : .\\start.bat token");
  } else {
    console.log("  1. Chạy server ngầm : ./start.sh start");
    console.log("  2. Lấy Auth Token   : ./start.sh token");
  }
  console.log("  3. Mở chrome://extensions -> Load unpacked thư mục 'extension/' và dán Token.");
}

main().catch((err) => {
  console.error(`[ERROR] Setup thất bại: ${err?.message || err}`);
  process.exit(1);
});
