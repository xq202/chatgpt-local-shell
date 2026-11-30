# Đặc Tả Nâng Cấp v1.4.0 — Local Shell Context Manager

## 1. Mục Tiêu & Nguyên Tắc Thiết Kế

Cơ chế **Context Manager** được xây dựng dùng chung cho cả **ChatGPT Web** và **Google Gemini Web** nhằm giảm lượng lịch sử dư thừa và dung lượng output đẩy vào cửa sổ ngữ cảnh (context window) của model, đồng thời đảm bảo công việc có thể tiếp tục liền mạch khi chuyển sang cuộc trò chuyện mới.

### Giới hạn nền tảng cần nắm rõ
- Extension hoạt động ở tầng giao diện trình duyệt (DOM) nên không thể xóa lịch sử hội thoại cũ đã được OpenAI hoặc Google lưu trên máy chủ của phiên chat hiện tại.
- Giải pháp giảm tiêu hao quota/token thực chất nhất gồm 3 trụ cột:
  1. **Phân tầng ngữ cảnh (`L0–L3`)**: Chỉ nạp đúng lượng thông tin dự án phù hợp với độ phức tạp của tác vụ.
  2. **Nén output tại nguồn (`Output Modes`)**: Giới hạn kích thước stdout/stderr trả về chat theo chế độ chọn trước, lưu phần đầy đủ vào `.cls-logs/` để truy xuất theo nhu cầu.
  3. **Đóng gói bàn giao (`Session Handover`)**: Tổng hợp tự động trạng thái làm việc từ dữ liệu thật của Runner (`git`, `.cls-backups`, lịch sử lệnh) để khởi tạo nhanh một cuộc trò chuyện mới gọn nhẹ.

### Phân biệt 2 khái niệm lưu trữ
- **Turn Checkpoint (`Undo (N)`)**: Snapshot file trên ổ đĩa trước mỗi lượt AI chỉnh sửa (`.cls-backups/_turns/`), dùng để hoàn tác mã nguồn.
- **Session Handover (`.cls-handover.json`)**: Bản tóm tắt trạng thái phiên làm việc (nhiệm vụ, file đã chạm tới, lệnh gần nhất, bước tiếp theo), dùng để chuyển giao ngữ cảnh sang cuộc trò chuyện mới.

---

## 2. Kiến Trúc Ngữ Cảnh 4 Tầng (L0–L3)

| Tầng | Tên gọi | Nội dung | Cơ chế nạp |
| :--- | :--- | :--- | :--- |
| **L0** | Global Memory | Quy tắc giao tiếp `shell-exec`, ràng buộc 1 block/lượt, ưu tiên `cls-file`. | Luôn nạp khi khởi tạo prompt hoặc bàn giao. |
| **L1** | Project Memory | Cây thư mục dự án, nhánh Git, tài liệu hướng dẫn (`AGENTS.md` / `README.md`). | Tự động điều chỉnh độ sâu theo `Context Level` (`lite` bỏ qua, `balanced` depth 2, `deep` depth 3). |
| **L2** | Task Memory | Dữ liệu trong `<project>/.cls-handover.json` (nhiệm vụ, tóm tắt, file đã sửa, việc cần làm tiếp). | Tự động nạp vào `/context` và `/handover` nếu tồn tại. |
| **L3** | On-demand Context | Nội dung chi tiết từng file mã nguồn hoặc file log đầy đủ trong `.cls-logs/`. | AI chủ động đọc khi cần bằng `cls-file read` / `cls-file search`. |

---

## 3. Đặc Tả Backend (`server.ts` — Đã Triển Khai)

### 3.1. Phân tầng ngữ cảnh: `GET /context`
Hỗ trợ query parameter `level` và `sessionId` (hoặc header `X-Session-Id`):

- **Request**: `GET /context?level=lite|balanced|deep&cwd=<path>&sessionId=<id>`
- **Các mức `level`**:
  - `lite`: Chỉ trả về L0 + `git status --short` + L2 (`HandoverState` nếu có). Bỏ qua cây thư mục và tài liệu hướng dẫn.
  - `balanced` *(mặc định)*: Trả về L0 + `git status --short` + L2 + cây thư mục (depth 2, tối đa 60 mục) + tài liệu hướng dẫn (tối đa 2,500 ký tự).
  - `deep`: Trả về đầy đủ L0 + L1 (cây thư mục depth 3, tối đa 90 mục, tài liệu hướng dẫn tối đa 4,000 ký tự) + L2 + `git diff --stat` + danh sách file vừa sửa trong phiên hiện tại.
- **Response bổ sung**:
  - `level`: `"lite" | "balanced" | "deep"`
  - `estimatedChars`: Tổng số ký tự của khối ngữ cảnh đã định dạng.
  - `estimatedTokens`: Ước lượng token (`Math.ceil(estimatedChars / 4)`).
  - `handover`: Đối tượng `HandoverState | null`.

### 3.2. Đóng gói & Bàn giao phiên: `POST /handover` & `GET /handover`
Thay vì yêu cầu AI tự viết YAML thủ công (tốn thêm 1 lượt gọi model), Runner tự động tổng hợp dữ liệu thật từ phiên làm việc:

- **Request (`POST /handover`)**:

      {
        "sessionId": "optional-session-id",
        "cwd": "/path/to/project",
        "task": "Tên nhiệm vụ hiện tại (tùy chọn)",
        "summary": "Ghi chú tóm tắt bổ sung (tùy chọn)",
        "nextSteps": ["Bước tiếp theo 1", "Bước tiếp theo 2"]
      }

- **Nguồn dữ liệu tự động thu thập**:
  1. `git rev-parse --abbrev-ref HEAD`, `git status --short`, `git diff --stat`.
  2. Danh sách file đã sửa trong phiên từ `.cls-backups/_turns/<sessionId>/journal.jsonl`.
  3. Tối đa 8 lệnh gần nhất của phiên trong `recentExecutions` kèm `exitCode`.
- **Lưu trữ & Đầu ra**:
  - Ghi nguyên tử ra `<targetDir>/.cls-handover.json` (đã thêm vào `.gitignore`).
  - Trả về `handover` (JSON) và `handoverPrompt` (chuỗi prompt hoàn chỉnh gồm L0 + L2 + Git status/diff sẵn sàng dán vào cuộc trò chuyện mới) kèm `estimatedTokens`.
- **`GET /handover`**: Đọc lại bản bàn giao gần nhất của thư mục dự án nếu đã tồn tại (`exists: true | false`).

### 3.3. Nén output thực thi: `POST /exec` (`outputMode`)
Tham số `outputMode` (qua JSON body hoặc header `X-Output-Mode`) điều chỉnh ngưỡng cắt gọn của `truncateOutput()`:

| Chế độ | Ngưỡng ký tự (`maxLen`) | Hành vi khi vượt ngưỡng |
| :--- | :--- | :--- |
| `compact` | `1,500` ký tự | Giữ 50% đầu + 42% cuối, lưu toàn bộ ra `.cls-logs/<executionId>.stdout.log` kèm lệnh `cls-file read`. |
| `standard` *(mặc định)* | `32,000` ký tự | Cân bằng giữa chi tiết log và dung lượng hội thoại. |
| `full` | `120,000` ký tự | Dùng khi cần đọc toàn bộ stack trace hoặc output lớn. |

---

## 4. Thiết Kế Extension UI & Luồng Tương Tác (Bước 2 — Kế Hoạch Tiếp Theo)

### 4.1. Cài đặt trong Popup (`extension/popup.html` & `extension/popup.js`)
Thêm 2 lựa chọn gọn vào thẻ cấu hình (`.toggles-card`) và lưu trong `chrome.storage.local`:
- **`contextLevel`**: `lite` | `balanced` *(mặc định)* | `deep` — dùng khi bấm `Copy Prompt` hoặc chèn ngữ cảnh khởi đầu.
- **`outputMode`**: `compact` | `standard` *(mặc định)* | `full` — gửi kèm trong mọi request `POST /exec`.

### 4.2. Thanh điều khiển nổi (`extension/content.js` & `extension/styles.css`)
- **Nút `Handover`**: Đặt trên Floating Pill cạnh nút `Undo (N)` và `Root`.
  - Khi bấm: mở popover gọn cho phép nhập nhanh `Task` / `Next steps` (không bắt buộc), gọi `POST /handover`, sao chép `handoverPrompt` vào clipboard (hoặc chèn trực tiếp vào ô nhập nếu người dùng vừa mở chat mới), và hiển thị số token ước lượng của gói bàn giao.
- **Hiển thị minh bạch dung lượng (`Context Stats`)**:
  - Hiển thị số ký tự / token ước lượng của riêng phần dữ liệu do extension gửi đi (`Prompt` và `[Local Shell Result]`), kèm ghi chú rõ đây là dung lượng cục bộ của extension chứ không bao gồm lịch sử nội bộ phía máy chủ ChatGPT/Gemini.

### 4.3. Đồng bộ phiên bản
- Cập nhật `version` lên `1.4.0` trong `extension/manifest.json`, `extension/popup.html`, và `package.json` sau khi hoàn tất Bước 2.

---

## 5. Danh Sách Kiểm Thử & Xác Minh

1. **Backend (`server.test.ts`)**:
   - Kiểm tra `GET /health` và `GET /info` trả về `version: "1.4.0"`.
   - Kiểm tra `POST /exec` với `outputMode: "compact"` cắt gọn output dài xuống dưới ~2,200 ký tự và ghi log đầy đủ.
   - Kiểm tra `POST /handover` tạo `.cls-handover.json` và sinh `handoverPrompt` chứa thông tin nhiệm vụ.
   - Kiểm tra `GET /context?level=lite` có `estimatedTokens` nhỏ hơn đáng kể so với `GET /context?level=deep`.
2. **Extension Build Check**:

       bun test && bun build extension/content.js --outdir /tmp/cls-check && bun build extension/popup.js --outdir /tmp/cls-check && rm -rf /tmp/cls-check
