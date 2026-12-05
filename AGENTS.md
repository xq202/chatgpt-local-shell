# Hướng Dẫn Dự Án (`chatgpt-local-shell`)

## Tổng Quan Kiến Trúc
- `server.ts` (entry point mỏng) + `src/server/` (`config.ts`, `security.ts`, `guards.ts`, `sessions.ts`, `output.ts`, `context.ts`, `dashboard.ts`, `router.ts`, `routes/checkpoint.ts`, `routes/exec.ts`) + `src/shared/` (`paths.ts`, `prompt.ts`): HTTP server chạy bằng Bun (`http://127.0.0.1:19888`), quản lý phiên làm việc (`X-Session-Id`), thực thi lệnh an toàn trong `ALLOWED_ROOT`, tự cắt gọn output dài kèm lưu log tại `$ALLOWED_ROOT/.cls-logs`, cung cấp `/context`, `/handover`, `/session`, `/checkpoint`, `/checkpoint/rollback`, `/directories`, `/project-root`, `/exec`, `/cancel` và Web Dashboard.
- `scripts/cls-file` (dispatcher mỏng) + `src/cls-file/` (`path-guard.ts`, `snapshots.ts`, `diagnostics.ts`, `read-search.ts`, `edit-ops.ts`): CLI thao tác file nguyên tử (`outline`, `read`, `search`, `patch`, `multi-patch`, `replace-lines`, `write`, `append`, `history`, `undo`) kèm tự động lưu snapshot theo từng file và Turn Checkpoint theo phiên tại `$ALLOWED_ROOT/.cls-backups`, đồng thời chạy **Post-Edit Diagnostics** (JSON, JS/TS/JSX/TSX, Python) ngay sau mỗi thao tác ghi/sửa file.
- `src/extension/` (`shared/config.ts`, `background.ts`, `popup.ts`, `content/*.ts`) biên dịch qua `scripts/build-extension.ts` (`bun run build:ext`) thành bundle Chrome Extension Manifest V3 tại `extension/` (`content.js`, `popup.js`, `background.js`, `popup.html`, `popup.css`, `styles.css`, `manifest.json`), hỗ trợ 3 chế độ phân quyền (`Read-Only`, `Auto-Edit`, `Full-Auto`), bộ đếm giới hạn bước tự hành (`Step X/Max`) và nút `Undo (N)` hoàn tác Turn Checkpoint trực tiếp trên ChatGPT, Google Gemini, DeepSeek, Qwen Chat, Microsoft Copilot, Z.ai và Ptero Web.
- `start.sh` / `start.bat`: Script quản lý vòng đời tiến trình runner (`start`, `stop`, `restart`, `status`, `token`, `logs`).
- `tests/` (`tests/helpers/test-server.ts`, `tests/server-core.test.ts`, `tests/server-session-context.test.ts`, `tests/cls-file.test.ts`, `tests/extension-permissions.test.ts`): Bộ unit & integration test chạy bằng `bun test`.

## Quy Ước Phát Triển & Kiểm Thử
- **Chỉnh sửa file**: Luôn ưu tiên dùng `cls-file patch`, `cls-file multi-patch` hoặc `cls-file replace-lines` thay vì `sed`/`awk` để giữ nguyên quyền thực thi, tạo bản sao lưu tự động và kích hoạt Post-Edit Diagnostics.
- **Chỉnh sửa Extension**: Chỉ chỉnh sửa mã nguồn TypeScript dưới `src/extension/` rồi chạy `bun run build:ext` để build lại bundle vào `extension/` (không sửa trực tiếp `extension/content.js`, `extension/popup.js`, `extension/background.js`).
- **Kiểm thử bắt buộc**: Sau khi thay đổi `server.ts`, `scripts/cls-file`, `src/*`, hoặc `extension/*`, chạy:
  ```bash
  bun run build:ext && bun run typecheck && bun test
  ```
