# ⚡ ChatGPT Local Shell (Codex Bridge) v1.2.0

> Cầu nối an toàn và hiệu năng cao cho phép **ChatGPT Web** thực thi các lệnh bash/shell trực tiếp trên máy tính của bạn (tương tự OpenAI Codex / Claude Computer Use), đồng thời tự động nhận diện và gửi lại kết quả terminal cho AI tiếp tục công việc.

---

## 🌟 Tính Năng Nổi Bật (v1.2.0)

- **Web Dashboard Trực Quan**: Truy cập `http://127.0.0.1:19888` để xem trạng thái runner, cấu hình, lịch sử thực thi lệnh và test lệnh tương tác.
- **Dừng Lệnh Linh Hoạt (Cancel / Kill Process)**: Hỗ trợ nút "Dừng" ngay trên giao diện code block của ChatGPT khi lệnh chạy quá lâu hoặc bị treo.
- **Bảo Vệ Lệnh Nguy Hiểm (Safe Guardrails)**: Tự động chặn các lệnh có nguy cơ phá hủy hệ thống (`rm -rf /`, `mkfs`, fork bombs, v.v.).
- **Tự Động Chạy (Auto-run) & Gửi (Auto-send)**:
  - Chỉ tự động chạy code block mới nhất sau khi ChatGPT hoàn tất streaming.
  - Tự động dán output `[Local Shell Result]` vào composer và bấm Send.
  - Cơ chế bảo vệ bản nháp: không bao giờ ghi đè nếu người dùng đang gõ dở văn bản.
- **Thanh Điều Khiển Nổi (Draggable Floating Pill)**:
  - Hiển thị trạng thái kết nối Online/Offline với chấm đèn LED.
  - Có thể kéo thả (drag & drop) đến bất kỳ vị trí nào trên màn hình.
  - Phím tắt bật/tắt Auto-run, Copy System Prompt, Mở Web Dashboard.
- **Hỗ Trợ Đa Ngôn Ngữ Block**: Nhận diện `shell-exec`, `bash`, `sh`, `zsh`, `shell`, `terminal`, `console`.
- **An Toàn Tuyệt Đối**:
  - Giới hạn thư mục thực thi trong `ALLOWED_ROOT` (mặc định `~/Projects`).
  - Xác thực bằng Bearer Token ngẫu nhiên (sử dụng `crypto.timingSafeEqual` chống timing attacks).
  - Tự động cắt ngắn (truncate) output an toàn khi lệnh in quá nhiều dòng log.

---

## 🏗 Kiến Trúc Hệ Thống

```mermaid
flowchart LR
    A[ChatGPT Web UI\nchatgpt.com] <-->|Content Script\n& Floating Pill| B[Chrome Extension\nManifest V3]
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
🚀 [chatgpt-local-shell v1.2.0] Runner started!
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

### 3. Bắt Đầu Làm Việc Với ChatGPT

1. Truy cập [https://chatgpt.com](https://chatgpt.com).
2. Bạn sẽ thấy thanh nổi `⚡ Local Shell` ở góc phải dưới màn hình.
3. Bấm **"Copy Prompt"** (trên thanh nổi hoặc trong popup extension) và gửi cho ChatGPT:

```markdown
Bạn đang làm việc với một cầu nối shell cục bộ trên máy tính của tôi (giống Codex).
Khi cần kiểm tra file, đọc code, sửa file hoặc chạy lệnh trên máy tôi, hãy xuất ĐÚNG một code block có ngôn ngữ là `shell-exec` chứa lệnh bash cần chạy, ví dụ:

```shell-exec
ls -la
```

Quy tắc:
- Chỉ xuất lệnh `shell-exec` khi cần thao tác trên máy thật, KHÔNG dùng sandbox nội bộ của bạn.
- Chờ tôi (hoặc extension) gửi lại kết quả `[Local Shell Result]` rồi mới tiếp tục bước tiếp theo.
- Ưu tiên lệnh ngắn gọn, an toàn, không in output quá dài.
```

4. ChatGPT giờ đây có thể xuất các lệnh bash để kiểm tra thư mục, tạo file, chạy test hoặc build project, và tiện ích sẽ tự động thực thi và trả kết quả về!

---

## 📡 Danh Sách API Endpoints Của Runner

| Method | Endpoint | Auth | Mô Tả |
|---|---|---|---|
| `GET` | `/` | Không | Web Dashboard trực quan |
| `GET` | `/health` | Không | Kiểm tra trạng thái server, port, phiên bản |
| `GET` | `/info` | Có | Thông tin hệ điều hành, user, danh sách thư mục con trong `ALLOWED_ROOT` |
| `GET` | `/history` | Có | Danh sách các lệnh đã thực thi gần nhất |
| `POST` | `/exec` | Có | Thực thi lệnh bash (`{ command, cwd?, timeoutMs?, executionId?, force? }`) |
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
