# Hướng Dẫn Dự Án (`chatgpt-local-shell`)

## Tổng Quan Kiến Trúc
- `server.ts`: HTTP server chạy bằng Bun (`http://127.0.0.1:19888`), quản lý phiên làm việc (`X-Session-Id`), thực thi lệnh an toàn trong `ALLOWED_ROOT`, tự cắt gọn output dài kèm lưu log tại `$ALLOWED_ROOT/.cls-logs`, cung cấp `/context`, `/session`, `/checkpoint`, `/checkpoint/rollback`, `/exec`, `/cancel` và Web Dashboard.
- `scripts/cls-file`: CLI thao tác file nguyên tử (`outline`, `read`, `search`, `patch`, `multi-patch`, `replace-lines`, `write`, `append`, `history`, `undo`) kèm tự động lưu snapshot theo từng file và Turn Checkpoint theo phiên tại `$ALLOWED_ROOT/.cls-backups`, đồng thời chạy **Post-Edit Diagnostics** (JSON, JS/TS/JSX/TSX, Python) ngay sau mỗi thao tác ghi/sửa file.
- `extension/`: Chrome Extension Manifest V3 (`content.js`, `background.js`, `popup.html`, `popup.js`, `styles.css`) hỗ trợ 3 chế độ phân quyền (`Read-Only`, `Auto-Edit`, `Full-Auto`), bộ đếm giới hạn bước tự hành (`Step X/Max`) và nút `Undo (N)` hoàn tác Turn Checkpoint trực tiếp trên ChatGPT, Google Gemini, DeepSeek, Qwen Chat và Microsoft Copilot Web.
- `start.sh`: Script quản lý vòng đời tiến trình runner (`start`, `stop`, `restart`, `status`, `token`, `logs`).
- `server.test.ts`: Bộ unit test tích hợp chạy bằng `bun test`.

## Quy Ước Phát Triển & Kiểm Thử
- **Chỉnh sửa file**: Luôn ưu tiên dùng `cls-file patch`, `cls-file multi-patch` hoặc `cls-file replace-lines` thay vì `sed`/`awk` để giữ nguyên quyền thực thi, tạo bản sao lưu tự động và kích hoạt Post-Edit Diagnostics.
- **Kiểm thử bắt buộc**: Sau khi thay đổi `server.ts`, `scripts/cls-file`, hoặc `extension/*`, chạy:
  ```bash
  bun test && bun build extension/content.js --outdir /tmp/cls-check && bun build extension/popup.js --outdir /tmp/cls-check && rm -rf /tmp/cls-check
__cls_ec=$?
printf '\n__CLS_SESSION_CWD_72aecad7c0ea48e1bdf2b5978c15cc93:%s\n' "$PWD"
exit $__cls_ec
