# ⚡ ChatGPT + Gemini + DeepSeek + Qwen + Copilot + Z.ai + Ptero Local Shell (Codex Bridge) v1.6.3

> Cầu nối an toàn và hiệu năng cao cho phép **ChatGPT, Google Gemini, DeepSeek, Qwen Chat, Microsoft Copilot, Z.ai và Ptero Web** thực thi các lệnh bash/shell trực tiếp trên máy tính của bạn (tương tự OpenAI Codex / Claude Computer Use), đồng thời tự động nhận diện và gửi lại kết quả terminal cho AI tiếp tục công việc.

---

## 🌟 Tính Năng Nổi Bật (v1.6.3)

- **Web Dashboard Trực Quan**: Truy cập `http://127.0.0.1:19888` để xem trạng thái runner, cấu hình, lịch sử thực thi lệnh và test lệnh tương tác.
- **Dừng Lệnh Linh Hoạt (Cancel / Kill Process)**: Hỗ trợ nút **"Dừng"** ngay trên giao diện code block của ChatGPT, Gemini, DeepSeek, Qwen, Copilot, Z.ai hoặc Ptero khi lệnh chạy quá lâu hoặc bị treo, kèm nút **`Stop` / `Stop (N)`** ngay trên thanh nổi để hủy nhanh toàn bộ tiến trình đang chạy.
- **Đổi Thư Mục Làm Việc Nhanh (`Root / CWD Popover`)**: Bấm trực tiếp vào nhãn thư mục trên thanh nổi để chọn nhanh các dự án con bên trong `ALLOWED_ROOT` (tự động lấy qua `GET /info`) hoặc nhập đường dẫn tùy chỉnh và reset phiên làm việc ngay lập tức.
- **Bảo Vệ Lệnh Nguy Hiểm (Safe Guardrails)**: Tự động chặn các lệnh có nguy cơ phá hủy hệ thống (`rm -rf /`, `mkfs`, fork bombs, v.v.).
- **Phiên Làm Việc Bền Vững (`Persistent Session`)**:
  - Tự động ghi nhớ thư mục làm việc (`cwd`) theo từng cuộc hội thoại (`X-Session-Id`). Khi AI chạy `cd <project>`, các lượt sau tiếp tục ngay tại thư mục đó.
- **3 Chế Độ Phân Quyền & Giới Hạn Bước Tự Hành (`Step X/Max`)**:
  - **`Read-Only` (Mặc định):** Chỉ tự động chạy các lệnh đọc/kiểm tra an toàn (`cls-file outline/read/search/history`, `ls`, `cat`, `rg`, `git status/diff/log`) và gắn nhãn **`Read-only`** trên code block.
  - **`Auto-Edit`:** Cho phép tự động chạy các thao tác sửa file trong dự án (`cls-file patch/multi-patch/replace-lines/write/append`) và lệnh kiểm thử/build cục bộ (`bun test`, `npm test`, `tsc`, `pytest`, `cargo test/check`, `go test`) với nhãn **`Safe Edit / Test`**, trong khi vẫn giữ lại các lệnh shell nguy cơ cao để duyệt thủ công.
  - **`Full-Auto`:** Tự động thực thi toàn bộ lệnh shell hợp lệ (vẫn chịu sự bảo vệ của Safe Guardrails và Interactive TTY Guard).
  - **Bộ đếm `Step X/Max`:** Tự động tạm dừng vòng lặp tự hành khi đạt ngưỡng bước liên tiếp (mặc định `10`, có thể đổi nhanh `5 / 10 / 20 / 50` hoặc bấm để reset ngay trên thanh nổi).
- **Chẩn Đoán Lỗi Tự Động Sau Khi Sửa File (`Post-Edit Diagnostics`)**:
  - Ngay sau khi `cls-file` ghi hoặc sửa file (`patch`, `multi-patch`, `replace-lines`, `write`, `append`), hệ thống tự động kiểm tra cú pháp **JSON**, **JS/TS/JSX/TSX** (qua `Bun.Transpiler` + `tsc --noEmit`), và **Python** (`py_compile`), đính kèm cảnh báo vào stdout để AI tự sửa lỗi ngay ở lượt kế tiếp.
- **Turn Checkpoint & Hoàn Tác Nhanh (`Rollback Turn`)**:
  - Mọi thay đổi file trong cùng một lượt thực thi (`CLS_SESSION_ID` + `CLS_EXECUTION_ID`) được gom nhóm thành Turn Checkpoint.
  - Nút **`Undo (N)`** tự động xuất hiện trên thanh nổi của Extension khi phiên có file thay đổi, cho phép khôi phục nguyên trạng toàn bộ các file bị sửa hoặc xóa các file mới tạo của lượt gần nhất chỉ với một cú bấm.
- **Nạp Ngữ Cảnh Dự Án Tự Động (`GET /context`)**:
  - Bấm **Prompt** trên thanh nổi hoặc popup để sao chép System Prompt kèm sẵn `cwd`, trạng thái Git, cây thư mục và nội dung `AGENTS.md` / `README.md`.
- **Context Manager (v1.4.0) — Phân Tầng Ngữ Cảnh & Nén Output**:
  - **3 mức ngữ cảnh (`level`)**: `lite` (chỉ L0 + Git status + Handover), `balanced` (mặc định — thêm cây thư mục depth 2 + docs ≤2.500 ký tự), `deep` (cây depth 3 + docs ≤4.000 ký tự + `git diff --stat` + file vừa sửa). Đặt trong popup hoặc truyền `?level=` khi gọi `GET /context`.
  - **3 chế độ nén output (`outputMode`)**: `compact` (1.500 ký tự), `standard` (32.000 — mặc định), `full` (120.000). Phần vượt ngưỡng được lưu đầy đủ vào `.cls-logs/<executionId>.stdout.log` kèm gợi ý `cls-file read`.
  - **Session Handover (`POST /handover`)**: Nút **`Handover`** trên thanh nổi mở popover nhập nhanh `Task` / `Next steps`; Runner tự tổng hợp Git branch/status/diff, file đã sửa trong phiên (từ `journal.jsonl`) và 8 lệnh gần nhất để sinh `handoverPrompt`, ghi `.cls-handover.json` và tự copy vào clipboard kèm số token ước lượng — sẵn sàng dán sang cuộc trò chuyện mới.
  - **Context Stats**: Nhãn `Ctx ~Xk` (mặc định `Ctx 0k`) trên thanh nổi hiển thị ước tính tổng số `k` tokens của toàn bộ đoạn chat hiện tại và cập nhật theo thời gian thực.
- **Thanh Điều Khiển Nổi Thu Gọn Được (Collapsible Draggable Floating Pill)**:
  - Hiển thị trạng thái kết nối Online/Offline, bộ chọn thư mục dự án (`CWD`), bộ chọn chế độ quyền (`Read-Only` / `Auto-Edit` / `Full-Auto`), bộ đếm `Step X/Max`, nút `Stop (N)` khi có lệnh đang chạy, nút `Undo (N)`, `Handover`, Copy Prompt + Context, mở Web Dashboard và nút thu gọn/mở rộng (`▾` / `▸`).
- **Tối Ưu Hội Thoại Dài (DOM Virtualization & Pruning)**: Tự động thu gọn các lượt cũ ngoài cửa sổ gần nhất thành thanh placeholder nhẹ kèm nút `Mở lại`, giảm giật lag trên các phiên chat dài.
- **Hỗ Trợ Đa Ngôn Ngữ Block**: Nhận diện `shell-exec`, `bash`, `sh`, `zsh`, `shell`, `terminal`, `console`.
- **An Toàn Tuyệt Đối**:
  - Giới hạn thư mục thực thi trong `ALLOWED_ROOT` (mặc định `~/Projects`).
  - Xác thực bằng Bearer Token ngẫu nhiên (sử dụng `crypto.timingSafeEqual` chống timing attacks).
  - Tự động cắt ngắn (truncate) output an toàn khi lệnh in quá nhiều dòng log.

---

## 🏗 Kiến Trúc Hệ Thống

```mermaid
flowchart LR
    A[ChatGPT / Gemini / DeepSeek\nQwen / Copilot / Z.ai / Ptero Web UI] <-->|Content Script\n& Floating Pill| B[Chrome Extension\nManifest V3]
    B <-->|HTTP REST + Bearer Token\nhttp://127.0.0.1:19888| C[Bun Runner Server\nserver.ts]
    C <-->|Bun.spawn / bash| D[Hệ Thống Cục Bộ\nALLOWED_ROOT: ~/Projects]
    E[Trình Duyệt] -->|Web Dashboard| C
```

---

## 🚀 Hướng Dẫn Cài Đặt Nhanh

### 1. Khởi động Local Runner Server

#### Trên Linux / macOS
Yêu cầu [Bun](https://bun.sh) (`curl -fsSL https://bun.sh/install | bash`). Script `./start.sh` sẽ tự động cài đặt Bun nếu máy chưa có.

```bash
# Điều hướng vào thư mục dự án
cd ~/Projects/chatgpt-local-shell

# Khởi chạy trực tiếp trên terminal
bun run start        # Hoặc: bun run dev (tự reload khi sửa code)

# Hoặc dùng script quản lý tiến trình chạy ngầm (daemon)
./start.sh start     # Khởi động ngầm
./start.sh status    # Kiểm tra trạng thái & PID
./start.sh token     # In nhanh Bearer Token
./start.sh logs      # Xem log trực tiếp
./start.sh stop      # Dừng server
```

#### Trên Windows (CMD / PowerShell)
Yêu cầu [Bun](https://bun.sh) (`powershell -c "irm bun.sh/install.ps1 | iex"`). Script `start.bat` cũng tự động cài Bun nếu chưa có trên máy (có thể nhấp đúp trực tiếp `start.bat` trong File Explorer để chạy ngầm).

```bat
:: Điều hướng vào thư mục dự án
cd %USERPROFILE%\Projects\chatgpt-local-shell

:: Khởi chạy trực tiếp trên terminal
bun run start

:: Hoặc dùng script quản lý tiến trình chạy ngầm
start.bat start      :: Khởi động ngầm (hoặc chạy trực tiếp start.bat)
start.bat status     :: Kiểm tra trạng thái & PID
start.bat token      :: In nhanh Bearer Token
start.bat logs       :: Xem log trực tiếp (PowerShell Get-Content -Wait)
start.bat stop       :: Dừng server
```

> **Cấu hình tùy chọn (`.env`)**: Sao chép `.env.example` thành `.env` để tùy chỉnh `HOST` (mặc định `127.0.0.1`), `PORT` (mặc định `19888`), `ALLOWED_ROOT` (mặc định `~/Projects` hoặc `%USERPROFILE%\Projects`) hoặc cố định `SHELL_RUNNER_TOKEN`.

Server sẽ in ra thông tin:
```text
======================================================
🚀 [chatgpt-local-shell v1.6.3] Runner started!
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
   - Bấm **"📁 Duyệt"** để duyệt/đặt dự án chính, hoặc **"Root"** để tự động điền thư mục gốc từ server.
   - Bấm **"💾 Lưu Cấu Hình"**.
   - Bấm **"Ping"** để kiểm tra trạng thái Online.

---

### 3. Bắt Đầu Làm Việc Với ChatGPT, Gemini, DeepSeek, Qwen, Copilot, Z.ai hoặc Ptero

1. Truy cập [ChatGPT](https://chatgpt.com), [Gemini](https://gemini.google.com), [DeepSeek](https://chat.deepseek.com), [Qwen Chat](https://chat.qwen.ai), [Microsoft Copilot](https://copilot.com/chat/) (`copilot.microsoft.com`), [Z.ai](https://chat.z.ai), hoặc [Ptero](https://ptero.pro).
2. Bạn sẽ thấy thanh nổi `⚡ Local Shell` ở góc phải dưới màn hình.
3. Bấm **"Copy Prompt"** (trên thanh nổi hoặc trong popup extension) và gửi cho AI:

~~~~markdown
Bạn đang kết nối với máy thật của tôi qua **Local Shell Bridge**.
Chỉ khi **tôi yêu cầu** đọc/sửa file, chạy test/build hoặc thực thi lệnh trên máy tôi, hãy xuất **DUY NHẤT một** code block `shell-exec` ở cuối phản hồi, ví dụ:

~~~shell-exec
ls -la
~~~

### Quy Tắc Thực Thi (Bắt Buộc)
1. **Không tự ý hành động khi khởi tạo**: Nếu tin nhắn chỉ cung cấp hướng dẫn kết nối và ngữ cảnh dự án mà **chưa có yêu cầu công việc cụ thể**, **KHÔNG** xuất block `shell-exec` và không tự ý chạy lệnh kiểm tra, đọc file hay chạy test — chỉ xác nhận ngắn gọn đã sẵn sàng và chờ yêu cầu của tôi.
2. **1 lượt = 1 block `shell-exec`**: KHÔNG xuất nhiều block `shell-exec` trong cùng một câu trả lời. Sau khi xuất block, DỪNG lại và chờ phản hồi `[Local Shell Result]` rồi mới đi bước tiếp theo.
3. **Không dùng sandbox nội bộ**: Mọi thao tác kiểm tra dự án thật đều chạy qua `shell-exec`. Nếu chỉ viết ví dụ minh họa cho tôi đọc tham khảo, dùng `bash` (KHÔNG dùng `shell-exec`).
4. **Giữ nguyên `cwd` theo phiên**: Thư mục làm việc được lưu xuyên suốt cuộc chat; sau khi `cd <project>`, các lượt sau không cần `cd` lại.
5. **Quy trình làm việc chuẩn**:
   - Đọc trước khi sửa: dùng `cls-file outline` / `cls-file search` / `cls-file read` (khớp 100% nội dung gốc trước khi patch).
   - Xử lý Post-Edit Diagnostics: ngay sau mỗi lần ghi/sửa file, hệ thống tự kiểm tra lỗi cú pháp/TypeScript/Python; nếu thấy cảnh báo `⚠️ [Post-Edit Diagnostics]`, hãy sửa ngay ở lượt kế tiếp.
   - Gọn output & tránh treo: không dùng lệnh tương tác (`vim`, `less`, `git add -p`, `npm init`); khi output dài bị cắt và lưu vào `.cls-logs/`, dùng `cls-file read` để đọc đúng đoạn cần thiết.

### Công Cụ `cls-file` (Ưu Tiên Dùng Thay `sed`/`awk`/`cat <<EOF`)
- `cls-file outline <path>` — liệt kê class, function, interface, type kèm số dòng
- `cls-file read <path> [start] [end]` — đọc file kèm số dòng (tối đa 250 dòng/lần)
- `cls-file search <pattern> [path]` — tìm chuỗi/regex trong dự án
- `cls-file patch <path> <<'EOF'` — sửa theo khối `<<<<<<< SEARCH ... ======= ... >>>>>>> REPLACE`
- `cls-file multi-patch <<'EOF'` — sửa đồng thời nhiều file với các mục `=== FILE: <path> ===`
- `cls-file replace-lines <path> <start> <end> <<'EOF'` — thay thế khoảng dòng
- `cls-file write <path> <<'EOF'` — tạo mới hoặc ghi đè file nguyên tử
- `cls-file undo <path>` / `cls-file history <path>` — hoàn tác hoặc xem lịch sử backup
~~~~

4. ChatGPT, Gemini, DeepSeek, Qwen, Copilot, Z.ai và Ptero giờ đây có thể xuất các lệnh bash (và dùng trực tiếp lệnh `cls-file`) để kiểm tra thư mục, đọc/sửa code chính xác, chạy test hoặc build project, và tiện ích sẽ tự động thực thi và trả kết quả về!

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
| `GET` | `/directories` | Có | Duyệt thư mục trên máy cục bộ (`?cwd=`) để chọn dự án chính trong popup (tối đa 250 thư mục con mỗi lần) |
| `POST` | `/project-root` | Có | Đổi và lưu bền vững thư mục dự án chính (`ALLOWED_ROOT`) tại `~/.chatgpt-local-shell/project.json` |
| `GET` | `/context` | Có | Lấy ngữ cảnh dự án theo tầng (`?level=lite\|balanced\|deep`, mặc định `balanced`), trả kèm `estimatedChars`/`estimatedTokens` và `handover` |
| `GET` | `/handover` | Có | Đọc bản bàn giao gần nhất của dự án (`.cls-handover.json`) nếu có, kèm `handoverPrompt` |
| `POST` | `/handover` | Có | Tạo bản bàn giao phiên (`{ sessionId?, cwd?, task?, summary?, nextSteps? }`) từ dữ liệu thật (Git, file đã sửa, lệnh gần nhất), ghi `.cls-handover.json` và trả `handoverPrompt` |
| `GET` / `DELETE` | `/session` | Có | Xem hoặc đặt lại trạng thái thư mục làm việc (`cwd`) của phiên chat |
| `GET` | `/checkpoint` | Có | Kiểm tra số lượt sửa file (`turnCount`) và danh sách file đã thay đổi trong phiên |
| `POST` | `/checkpoint/rollback` | Có | Hoàn tác toàn bộ thay đổi của lượt gần nhất (`scope: "last"`) hoặc cả phiên (`scope: "all"`) |
| `GET` | `/history` | Có | Danh sách các lệnh đã thực thi gần nhất |
| `POST` | `/exec` | Có | Thực thi lệnh bash (`{ command, cwd?, sessionId?, timeoutMs?, executionId?, force?, outputMode? }`); `outputMode` = `compact\|standard\|full` (hoặc header `X-Output-Mode`) |
| `POST` | `/cancel` | Có | Hủy tiến trình đang chạy (`{ executionId }`) |
---

## 🛡️ Cơ Chế Bảo Mật & Giới Hạn (Security Model & Limitations)

1. **Ranh Giới Thư Mục (Allowed Root)**: `cwd` của tiến trình shell và toàn bộ thao tác file qua `cls-file` / `/checkpoint/rollback` được kiểm tra qua `fs.realpathSync` và `fs.lstatSync` để nằm trong `ALLOWED_ROOT` (mặc định `~/Projects`), ngăn chặn path traversal (`../`) và symlink escape.
2. **Khóa Xác Thực (Bearer Token) & Localhost Binding**: Token lưu trữ tại `~/.chatgpt-local-shell/token` (`0600`), so khớp qua `crypto.timingSafeEqual`. Server mặc định chỉ lắng nghe trên `127.0.0.1` và không tiết lộ đường dẫn hệ thống qua endpoint công khai `/health`.
3. **Phát Hiện Lệnh Độc Hại & TTY Guard**: Chặn các mẫu lệnh phá hoại (`rm -rf /`, `mkfs`, fork bombs) và lệnh tương tác treo `stdin` khi không bật `force: true`.
4. **Giới Hạn Vận Hành (Không phải OS Sandbox)**:
   - `ALLOWED_ROOT` là ranh giới kiểm soát ở tầng ứng dụng/CLI, **không phải** container hay chroot ở tầng hệ điều hành. Lệnh shell vẫn chạy dưới quyền user hiện tại và có thể truy cập các tài nguyên hệ thống mà user đó được phép đọc/ghi.
   - Chế độ `Auto-Edit` cho phép chạy các lệnh build/test (`bun run build`, `npm test`, ...), nghĩa là script cấu hình sẵn trong repository sẽ được thực thi. Chế độ `Full-Auto` cho phép chạy lệnh bất kỳ mà không cần xác nhận thủ công.
   - **Khuyến nghị**: Không cấu hình `HOST=0.0.0.0` để mở Runner ra mạng công cộng và chỉ bật `Auto-Edit` / `Full-Auto` trên các repository đáng tin cậy.

---

## 🛠 Phát Triển & Kiểm Thử

- **Cấu trúc mã nguồn**:
  - `src/shared/`: Dùng chung giữa server, CLI và extension (`paths.ts`, `prompt.ts`).
  - `src/server/`: Các module của Runner Server (`config`, `security`, `guards`, `sessions`, `output`, `context`, `dashboard`, `router`, `routes/*`), khởi chạy qua `server.ts`.
  - `src/cls-file/`: Các module của CLI `scripts/cls-file` (`path-guard`, `snapshots`, `diagnostics`, `read-search`, `edit-ops`).
  - `src/extension/`: Mã nguồn TypeScript của Chrome Extension (`shared/config.ts`, `background.ts`, `popup.ts`, `content/*.ts`).
  - `tests/`: Bộ unit & integration test tách theo miền (`tests/helpers/test-server.ts`, `tests/server-core.test.ts`, `tests/server-session-context.test.ts`, `tests/cls-file.test.ts`, `tests/extension-permissions.test.ts`).
- **Quy trình build & kiểm thử** (khi chỉnh sửa `src/extension/`, bắt buộc build lại bundle vào `extension/` để Chrome Load unpacked dùng bản mới nhất):
  ```bash
  bun run build:ext && bun run typecheck && bun test
  ```

---

## 📄 Giấy Phép

Phát hành dưới giấy phép [MIT](LICENSE).
