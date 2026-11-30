# Hướng Dẫn Dự Án (`chatgpt-local-shell`)

## Tổng Quan Kiến Trúc
- `server.ts`: HTTP server chạy bằng Bun (`http://127.0.0.1:19888`), quản lý phiên làm việc (`X-Session-Id`), thực thi lệnh an toàn trong `ALLOWED_ROOT`, tự cắt gọn output dài kèm lưu log tại `$ALLOWED_ROOT/.cls-logs`, cung cấp `/context`, `/session`, `/exec`, `/cancel` và Web Dashboard.
- `scripts/cls-file`: CLI thao tác file nguyên tử (`outline`, `read`, `search`, `patch`, `multi-patch`, `replace-lines`, `write`, `append`, `history`, `undo`) kèm cơ chế tự động lưu snapshot tại `$ALLOWED_ROOT/.cls-backups`.
- `extension/`: Chrome Extension Manifest V3 (`content.js`, `background.js`, `popup.html`, `popup.js`, `styles.css`) tích hợp nút điều khiển vào ChatGPT và Google Gemini Web.
- `start.sh`: Script quản lý vòng đời tiến trình runner (`start`, `stop`, `restart`, `status`, `token`, `logs`).
- `server.test.ts`: Bộ unit test tích hợp chạy bằng `bun test`.

## Quy Ước Phát Triển & Kiểm Thử
- **Chỉnh sửa file**: Luôn ưu tiên dùng `cls-file patch` hoặc `cls-file replace-lines` thay vì `sed`/`awk` để giữ nguyên quyền thực thi và tạo bản sao lưu tự động.
- **Kiểm thử bắt buộc**: Sau khi thay đổi `server.ts`, `scripts/cls-file`, hoặc `extension/*`, chạy:
  ```bash
  bun test && bun build extension/content.js --outdir /tmp/cls-check && bun build extension/popup.js --outdir /tmp/cls-check && rm -rf /tmp/cls-check
__cls_ec=$?
printf '\n__CLS_SESSION_CWD_72aecad7c0ea48e1bdf2b5978c15cc93:%s\n' "$PWD"
exit $__cls_ec
