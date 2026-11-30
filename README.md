# ⚡ ChatGPT + Gemini Local Shell (Codex Bridge) v1.3.0

> Cầu nối an toàn và hiệu năng cao cho phép **ChatGPT và Google Gemini Web** thực thi các lệnh bash/shell trực tiếp trên máy tính của bạn (tương tự OpenAI Codex / Claude Computer Use), đồng thời tự động nhận diện và gửi lại kết quả terminal cho AI tiếp tục công việc.

---

## 🌟 Tính Năng Nổi Bật (v1.3.0)

- **Web Dashboard Trực Quan**: Truy cập `http://127.0.0.1:19888` để xem trạng thái runner, cấu hình, lịch sử thực thi lệnh và test lệnh tương tác.
- **Dừng Lệnh Linh Hoạt (Cancel / Kill Process)**: Hỗ trợ nút "Dừng" ngay trên giao diện code block của ChatGPT hoặc Gemini khi lệnh chạy quá lâu hoặc bị treo.
- **Bảo Vệ Lệnh Nguy Hiểm (Safe Guardrails)**: Tự động chặn các lệnh có nguy cơ phá hủy hệ thống (`rm -rf /`, `mkfs`, fork bombs, v.v.).
- **Phiên Làm Việc Bền Vững (`Persistent Session`)**:
  - Tự động ghi nhớ thư mục làm việc (`cwd`) theo từng cuộc hội thoại (`X-Session-Id`). Khi AI chạy `cd <project>`, các lượt sau tiếp tục ngay tại thư mục đó.
- **3 Chế Độ Phân Quyền & Giới Hạn Bước Tự Hành (`Step X/Max`)**:
  - **`Read-Only` (Mặc định):** Chỉ tự động chạy các lệnh đọc/kiểm tra an toàn (`cls-file outline/read/search/history`, `ls`, `cat`, `rg`, `git status/diff/log`) và gắn nhãn **`Read-only`** trên code block.
  - **`Auto-Edit`:** Cho phép tự động chạy các thao tác sửa file trong dự án (`cls-file patch/multi-patch/replace-lines/write/append`) và lệnh kiểm thử/build cục bộ (`bun test`, `npm test`, `tsc`, `pytest`, `cargo test/check`, `go test`) với nhãn **`Safe Edit / Test`**, trong khi vẫn giữ lại các lệnh shell nguy cơ cao để duyệt thủ công.
  - **`Full-Auto`:** Tự động thực thi toàn bộ lệnh shell hợp lệ (vẫn chịu sự bảo vệ của Safe Guardrails và Interactive TTY Guard).
  - **Bộ đếm `Step X/Max`:** Tự động tạm dừng vòng lặp tự hành khi đạt ngưỡng bước liên tiếp (mặc định `10`, có thể đổi nhanh `5 / 10 / 20 / 30` hoặc bấm để reset ngay trên thanh nổi).
- **Chẩn Đoán Lỗi Tự Động Sau Khi Sửa File (`Post-Edit Diagnostics`)**:
  - Ngay sau khi `cls-file` ghi hoặc sửa file (`patch`, `multi-patch`, `replace-lines`, `write`, `append`), hệ thống tự động kiểm tra cú pháp **JSON**, **JS/TS/JSX/TSX** (qua `Bun.Transpiler` + `tsc --noEmit`), và **Python** (`py_compile`), đính kèm cảnh báo vào stdout để AI tự sửa lỗi ngay ở lượt kế tiếp.
- **Turn Checkpoint & Hoàn Tác Nhanh (`Rollback Turn`)**:
  - Mọi thay đổi file trong cùng một lượt thực thi (`CLS_SESSION_ID` + `CLS_EXECUTION_ID`) được gom nhóm thành Turn Checkpoint.
  - Nút **`Undo (N)`** tự động xuất hiện trên thanh nổi của Extension khi phiên có file thay đổi, cho phép khôi phục nguyên trạng toàn bộ các file bị sửa hoặc xóa các file mới tạo của lượt gần nhất chỉ với một cú bấm.
- **Nạp Ngữ Cảnh Dự Án Tự Động (`GET /context`)**:
  - Bấm **Prompt** trên thanh nổi hoặc popup để sao chép System Prompt kèm sẵn `cwd`, trạng thái Git, cây thư mục 2 cấp và nội dung `AGENTS.md` / `README.md`.
- **Thanh Điều Khiển Nổi (Draggable Floating Pill)**:
  - Hiển thị trạng thái kết nối Online/Offline, bộ chọn chế độ quyền (`Read-Only` / `Auto-Edit` / `Full-Auto`), bộ đếm `Step X/Max`, nút `Undo (N)`, Copy Prompt + Context và mở Web Dashboard.
- **Hỗ Trợ Đa Ngôn Ngữ Block**: Nhận diện `shell-exec`, `bash`, `sh`, `zsh`, `shell`, `terminal`, `console`.
- **An Toàn Tuyệt Đối**:
  - Giới hạn thư mục thực thi trong `ALLOWED_ROOT` (mặc định `~/Projects`).
  - Xác thực bằng Bearer Token ngẫu nhiên (sử dụng `crypto.timingSafeEqual` chống timing attacks).
  - Tự động cắt ngắn (truncate) output an toàn khi lệnh in quá nhiều dòng log.

---

## 🏗 Kiến Trúc Hệ Thống

```mermaid
flowchart LR
    A[ChatGPT + Gemini Web UI] <-->|Content Script\n& Floating Pill| B[Chrome Extension\nManifest V3]
    B <-->|HTTP REST + Bearer Token\nhttp://127.0.0.1:19888| C[Bun Runner Server\nserver.ts]
    C <-->|Bun.spawn / bash| D[Hệ Thống Cục Bộ\nALLOWED_ROOT: ~/Projects]
    E[Trình Duyệt] -->|Web Dashboard| C
```

---

## 🚀 Hướng Dẫn Cài Đặt Nhanh

### 1. Khởi động Local Runner Server

Yêu cầu máy tính đã cài đặt [Bun](https://bun.sh) (`curl -fsSL https://bun.sh/install | bash`).

```bash
# Clone hoặc điều hướng vào thư mục dự án
cd ~/Projects/chatgpt-local-shell

# Khởi chạy server
bun run start

# Hoặc chế độ dev (tự reload khi sửa code)
bun run dev
```

Server sẽ in ra thông tin:
```text
======================================================
🚀 [chatgpt-local-shell v1.3.0] Runner started!
🌐 Dashboard:    http://127.0.0.1:19888
📂 Allowed Root: /home/username/Projects
🔑 Auth Token:   fef03a72472020dd841a4093de4e2928c1cc013c9c0de700
======================================================
```

> **Mẹo**: Bạn có thể mở ngay `http://127.0.0.1:19888` trên trình duyệt để kiểm tra kết nối, sao chép token hoặc chạy thử lệnh!

---

### 2. Cài Đặt Extension Trên Trình Duyệt

1. Mở trình duyệt Chrome / Brave / Edge / Arc.
2. Truy cập `chrome://extensions` (hoặc `brave://extensions`).
3. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
4. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `chatgpt-local-shell/extension`.
5. Bấm vào icon extension trên thanh công cụ:
   - Dán **Bearer Token** từ terminal (hoặc lấy từ Dashboard `http://127.0.0.1:19888`).
   - Bấm **"Lấy CWD"** để tự động điền thư mục làm việc từ server.
   - Bấm **"💾 Lưu Cấu Hình"**.
   - Bấm **"Ping"** để kiểm tra trạng thái Online.

---

### 3. Bắt Đầu Làm Việc Với ChatGPT hoặc Gemini

1. Truy cập [ChatGPT](https://chatgpt.com) hoặc [Gemini](https://gemini.google.com).
2. Bạn sẽ thấy thanh nổi `⚡ Local Shell` ở góc phải dưới màn hình.
3. Bấm **"Copy Prompt"** (trên thanh nổi hoặc trong popup extension) và gửi cho ChatGPT hoặc Gemini:

~~~markdown
Bạn đang làm việc với cầu nối Local Shell trên máy tính của tôi, dùng trong ChatGPT hoặc Google Gemini.
Khi cần kiểm tra file, đọc code, sửa file hoặc chạy lệnh trên máy tôi, hãy xuất ĐÚNG một code block có ngôn ngữ là `shell-exec` chứa lệnh bash cần chạy, ví dụ:

~~~shell-exec
ls -la
~~~

Công cụ thao tác file có sẵn (ưu tiên dùng thay vì sed/awk/bun -e):
- `cls-file outline <path>` : xem nhanh danh sách class, function, interface, type kèm số dòng
- `cls-file read <path> [start] [end]` : đọc file kèm số dòng (mặc định tối đa 250 dòng/lần)
- `cls-file search <pattern> [path]` : tìm chuỗi/regex trong thư mục
- `cls-file patch <path> <<'EOF'` : sửa chính xác theo khối `<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE`
- `cls-file multi-patch <<'EOF'` : sửa đồng thời nhiều file qua các mục `=== FILE: <path> ===`
- `cls-file replace-lines <path> <start> <end> <<'EOF'` : thay thế khoảng dòng
- `cls-file write <path> <<'EOF'` : tạo mới hoặc ghi đè file an toàn
- `cls-file undo <path>` / `cls-file history <path>` : hoàn tác thay đổi gần nhất hoặc xem lịch sử backup

Quy tắc:
- Chỉ xuất lệnh `shell-exec` khi cần thao tác trên máy thật, KHÔNG dùng sandbox nội bộ của bạn.
- Thư mục làm việc (`cwd`) được giữ xuyên suốt phiên chat: nếu đã `cd <project>`, các lượt sau không cần `cd` lại.
- Chờ tôi (hoặc extension) gửi lại kết quả `[Local Shell Result]` rồi mới tiếp tục bước tiếp theo.
- Ưu tiên lệnh ngắn gọn, an toàn, không in output quá dài.
~~~

4. ChatGPT và Gemini giờ đây có thể xuất các lệnh bash (và dùng trực tiếp lệnh `cls-file`) để kiểm tra thư mục, đọc/sửa code chính xác, chạy test hoặc build project, và tiện ích sẽ tự động thực thi và trả kết quả về!

---

## 🧰 Công Cụ Thao Tác File (`cls-file`)

Runner tự động thêm `scripts/` vào `PATH` khi chạy lệnh, giúp AI đọc và sửa file an toàn bên trong `ALLOWED_ROOT` mà không cần viết các lệnh `sed` hay `bun -e` dài dòng:

| Lệnh | Chức Năng |
|---|---|
| `cls-file outline <path>` | Trích xuất cấu trúc `class`, `interface`, `type`, `function`, `method` kèm số dòng |
| `cls-file read <path> [start] [end]` | Đọc file kèm số dòng (hỗ trợ cú pháp `<path>:start-end`, mặc định tối đa 250 dòng/lần) |
| `cls-file search <pattern> [path] [--regex]` | Tìm chuỗi hoặc biểu thức chính quy trong thư mục (bỏ qua `.git`, `node_modules`) |
| `cls-file patch <path> [--all] <<'EOF'` | Áp dụng khối `<<<<<<< SEARCH` / `=======` / `>>>>>>> REPLACE` chính xác và ghi file nguyên tử |
| `cls-file multi-patch [--all] <<'EOF'` | Áp dụng đồng thời nhiều khối SEARCH/REPLACE trên nhiều file (`=== FILE: <path> ===`) |
| `cls-file replace-lines <path> <start> <end> <<'EOF'` | Thay thế khoảng dòng từ `start` đến `end` |
| `cls-file write <path> <<'EOF'` | Tạo mới hoặc ghi đè file nguyên tử (tự chụp snapshot trước khi ghi) |
| `cls-file append <path> <<'EOF'` | Nối thêm nội dung vào cuối file (tự chụp snapshot trước khi ghi) |
| `cls-file history <path>` | Liệt kê các mốc backup tự động của file trong `.cls-backups` |
| `cls-file undo <path> [snapshotId]` | Hoàn tác file về phiên bản trước đó (hoặc xóa file mới tạo) |

---
## 📡 Danh Sách API Endpoints Của Runner

| Method | Endpoint | Auth | Mô Tả |
|---|---|---|---|
| `GET` | `/` | Không | Web Dashboard trực quan |
| `GET` | `/health` | Không | Kiểm tra trạng thái server, port, phiên bản |
| `GET` | `/info` | Có | Thông tin hệ điều hành, user, danh sách thư mục con trong `ALLOWED_ROOT` |
| `GET` | `/context` | Có | Lấy ngữ cảnh dự án (`cwd`, nhánh & trạng thái Git, cây thư mục, `AGENTS.md`/`README.md`) |
| `GET` / `DELETE` | `/session` | Có | Xem hoặc đặt lại trạng thái thư mục làm việc (`cwd`) của phiên chat |
| `GET` | `/checkpoint` | Có | Kiểm tra số lượt sửa file (`turnCount`) và danh sách file đã thay đổi trong phiên |
| `POST` | `/checkpoint/rollback` | Có | Hoàn tác toàn bộ thay đổi của lượt gần nhất (`scope: "last"`) hoặc cả phiên (`scope: "all"`) |
| `GET` | `/history` | Có | Danh sách các lệnh đã thực thi gần nhất |
| `POST` | `/exec` | Có | Thực thi lệnh bash (`{ command, cwd?, sessionId?, timeoutMs?, executionId?, force? }`) |
| `POST` | `/cancel` | Có | Hủy tiến trình đang chạy (`{ executionId }`) |
---

## 🛡️ Cơ Chế Bảo Mật

1. **Ranh Giới Thư Mục (Allowed Root)**: Lệnh chỉ được phép chạy bên trong `ALLOWED_ROOT` (mặc định `~/Projects`). Đường dẫn yêu cầu sẽ được resolve qua `fs.realpathSync` để ngăn chặn path traversal attack (`../`).
2. **Khóa Xác Thực (Bearer Token)**: Lưu trữ tại `~/.chatgpt-local-shell/token` với quyền truy cập `0600`.
3. **Chống Tấn Công Định Thời**: So khớp token qua `crypto.timingSafeEqual`.
4. **Phát Hiện Lệnh Độc Hại**: Tự động phát hiện và chặn các mẫu lệnh phá hoại như `rm -rf /`, `mkfs`, fork bombs.

---

## 📄 Giấy Phép

Phát hành dưới giấy phép [MIT](LICENSE).
