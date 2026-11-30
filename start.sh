#!/bin/sh
set -eu

CLS_LAUNCH_CWD="${CLS_LAUNCH_CWD:-$(pwd)}"
export CLS_LAUNCH_CWD
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$SCRIPT_DIR"

# Load .env if present
if [ -f "$SCRIPT_DIR/.env" ]; then
  set -a
  # shellcheck disable=SC1091
  . "$SCRIPT_DIR/.env"
  set +a
fi

install_bun() {
  echo "[SETUP] Đang tự động cài đặt Bun..."
  if ! command -v curl >/dev/null 2>&1; then
    echo "[Error] Không tìm thấy 'curl' để tải Bun. Vui lòng cài curl (sudo apt install curl unzip) rồi chạy lại." >&2
    exit 1
  fi
  if ! command -v unzip >/dev/null 2>&1; then
    echo "[Warn] Chưa thấy 'unzip'. Bộ cài Bun trên Linux thường cần 'unzip' (sudo apt install unzip)." >&2
  fi
  curl -fsSL https://bun.sh/install | bash
  if [ -x "$HOME/.bun/bin/bun" ]; then
    PATH="$HOME/.bun/bin:$PATH"
    export PATH
  fi
}

ensure_bun() {
  if command -v bun >/dev/null 2>&1; then
    return 0
  fi
  if [ -x "$HOME/.bun/bin/bun" ]; then
    PATH="$HOME/.bun/bin:$PATH"
    export PATH
    return 0
  fi

  # Tự động cài Bun nếu đang chạy lệnh setup hoặc khi người dùng đồng ý
  if [ "${1:-}" = "auto" ]; then
    install_bun
  else
    echo "[Info] Chưa tìm thấy 'bun' trên máy này. Đang tiến hành cài đặt tự động..."
    install_bun
  fi

  if ! command -v bun >/dev/null 2>&1; then
    echo "[Error] Không thể cài đặt 'bun' tự động. Vui lòng cài thủ công: curl -fsSL https://bun.sh/install | bash" >&2
    exit 1
  fi
}

ACTION="${1:-fg}"

# Đảm bảo Bun đã được cài đặt (tự cài nếu chưa có)
if [ "$ACTION" = "setup" ] || [ "$ACTION" = "install" ] || [ "$ACTION" = "--setup" ]; then
  ensure_bun auto
else
  ensure_bun
fi

# Đảm bảo scripts/cls-file có quyền thực thi trên Unix/Linux/macOS
if [ -f "$SCRIPT_DIR/scripts/cls-file" ] && [ ! -x "$SCRIPT_DIR/scripts/cls-file" ]; then
  chmod +x "$SCRIPT_DIR/scripts/cls-file" 2>/dev/null || true
fi

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-19888}"
HEALTH_URL="http://${HOST}:${PORT}/health"

STATE_DIR="$SCRIPT_DIR/.chatgpt-local-shell"
PID_FILE="$STATE_DIR/runner.pid"
LOG_FILE="$STATE_DIR/runner.log"

is_healthy() {
  bun -e '
    fetch(process.argv[1])
      .then((r) => process.exit(r.ok ? 0 : 1))
      .catch(() => process.exit(1));
  ' "$HEALTH_URL" >/dev/null 2>&1
}

read_pid() {
  if [ -f "$PID_FILE" ]; then
    PID=$(cat "$PID_FILE" 2>/dev/null || true)
    if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
      printf '%s' "$PID"
      return 0
    fi
    rm -f "$PID_FILE"
  fi
  return 1
}

print_help() {
  cat <<USAGE
Cách dùng: ./start.sh [lệnh]

Lệnh hỗ trợ:
  setup, install   Cài đặt toàn bộ môi trường (Bun, cls-file CLI, .env, ~/Projects, deps)
  fg, foreground   Khởi chạy trực tiếp trên terminal hiện tại (mặc định)
  dev              Khởi chạy chế độ tự reload khi sửa code (bun --watch)
  bg, start        Khởi chạy chạy ngầm (background) và ghi log
  stop             Dừng tiến trình server đang chạy
  restart          Khởi động lại server ở chế độ chạy ngầm (bg)
  status           Kiểm tra trạng thái hoạt động của server
  token            Hiển thị Auth Token của phiên server hiện tại
  logs             Xem log khi chạy ngầm (tail -f)
  -h, --help       Hiển thị hướng dẫn này

Biến môi trường tùy chọn (có thể đặt trong .env):
  HOST=127.0.0.1   PORT=19888   ALLOWED_ROOT=~/Projects
USAGE
}

cmd_setup() {
  bun run "$SCRIPT_DIR/scripts/setup.ts"
}

cmd_status() {
  PID=$(read_pid || true)
  if is_healthy; then
    if [ -n "$PID" ]; then
      echo "[ONLINE] chatgpt-local-shell đang chạy (PID: $PID) tại http://${HOST}:${PORT}"
    else
      echo "[ONLINE] chatgpt-local-shell đang chạy tại http://${HOST}:${PORT}"
    fi
    return 0
  else
    echo "[OFFLINE] Server không phản hồi tại http://${HOST}:${PORT}"
    return 1
  fi
}

cmd_stop() {
  STOPPED=0
  PID=$(read_pid || true)
  if [ -n "$PID" ]; then
    kill "$PID" 2>/dev/null || true
    i=0
    while [ "$i" -lt 30 ] && kill -0 "$PID" 2>/dev/null; do
      sleep 0.1
      i=$((i + 1))
    done
    if kill -0 "$PID" 2>/dev/null; then
      kill -9 "$PID" 2>/dev/null || true
    fi
    rm -f "$PID_FILE"
    STOPPED=1
  fi

  # Fallback: stop any bun server.ts running in this project directory
  if command -v pkill >/dev/null 2>&1; then
    if pkill -f "bun.*${SCRIPT_DIR}/server\.ts|bun run server\.ts" 2>/dev/null; then
      STOPPED=1
    fi
  fi

  if [ "$STOPPED" -eq 1 ]; then
    echo "[STOPPED] Đã dừng chatgpt-local-shell."
  else
    echo "[INFO] Không có tiến trình server nào đang chạy."
  fi
}

cmd_bg() {
  if is_healthy; then
    cmd_status
    echo "Gợi ý: Dùng './start.sh restart' nếu bạn vừa cập nhật code."
    return 0
  fi

  mkdir -p "$STATE_DIR"
  nohup bun run "$SCRIPT_DIR/server.ts" >>"$LOG_FILE" 2>&1 &
  NEW_PID=$!
  echo "$NEW_PID" >"$PID_FILE"

  i=0
  while [ "$i" -lt 30 ]; do
    if is_healthy; then
      echo "[STARTED] chatgpt-local-shell đang chạy ngầm (PID: $NEW_PID)"
      echo "  Dashboard : http://${HOST}:${PORT}"
      echo "  Log file  : $LOG_FILE"
      return 0
    fi
    if ! kill -0 "$NEW_PID" 2>/dev/null; then
      break
    fi
    sleep 0.1
    i=$((i + 1))
  done

  echo "[ERROR] Khởi động thất bại. Xem log tại: $LOG_FILE" >&2
  tail -n 20 "$LOG_FILE" >&2 || true
  exit 1
}

cmd_fg() {
  if is_healthy; then
    cmd_status
    echo "Gợi ý: Dùng './start.sh restart' để khởi động lại với code mới."
    exit 1
  fi
  exec bun run "$SCRIPT_DIR/server.ts"
}

cmd_dev() {
  if is_healthy; then
    cmd_status
    echo "Gợi ý: Hãy dừng server hiện tại ('./start.sh stop') trước khi chạy dev."
    exit 1
  fi
  exec bun --watch "$SCRIPT_DIR/server.ts"
}

cmd_token() {
  TOKEN=""
  if [ -n "${SHELL_RUNNER_TOKEN:-}" ]; then
    TOKEN="$SHELL_RUNNER_TOKEN"
  elif [ -f "$HOME/.chatgpt-local-shell/token" ]; then
    TOKEN=$(tr -d '[:space:]' < "$HOME/.chatgpt-local-shell/token" 2>/dev/null || true)
  elif [ -f "$STATE_DIR/token" ]; then
    TOKEN=$(tr -d '[:space:]' < "$STATE_DIR/token" 2>/dev/null || true)
  elif [ -f "$LOG_FILE" ]; then
    TOKEN=$(grep -oE 'Auth Token:[[:space:]]*[A-Za-z0-9_-]+' "$LOG_FILE" | tail -n 1 | awk '{print $NF}' || true)
  fi

  if [ -z "$TOKEN" ]; then
    echo "[ERROR] Không tìm thấy Auth Token. Hãy khởi động server trước ('./start.sh start')." >&2
    return 1
  fi

  printf '%s\n' "$TOKEN"
}

cmd_logs() {
  mkdir -p "$STATE_DIR"
  touch "$LOG_FILE"
  exec tail -n 50 -f "$LOG_FILE"
}

case "$ACTION" in
  setup|install|--setup)
    cmd_setup
    ;;
  fg|foreground)
    cmd_fg
    ;;
  dev)
    cmd_dev
    ;;
  bg|start|daemon)
    cmd_bg
    ;;
  stop)
    cmd_stop
    ;;
  restart)
    cmd_stop
    sleep 0.2
    cmd_bg
    ;;
  status)
    cmd_status
    ;;
  token|get-token)
    cmd_token
    ;;
  logs)
    cmd_logs
    ;;
  -h|--help|help)
    print_help
    ;;
  *)
    echo "[Error] Lệnh không hợp lệ: $ACTION" >&2
    print_help >&2
    exit 1
    ;;
esac
