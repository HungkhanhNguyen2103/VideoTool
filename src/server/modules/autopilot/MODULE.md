# autopilot — chạy tự động trọn quy trình (Phòng Video của VCA AI)

Depends on: `project`, `job` (eslint `ALLOWED.autopilot`).

## Routes

- `POST /api/autopilot/produce` — `AutoProduceRequest` (`contracts/autopilot.ts`): tạo dự án (tỉ lệ khung → độ phân giải đầu tiên trong `ASPECT_RESOLUTIONS`) và xếp hàng một job `auto-produce` (`maxAttempts` 2). Trả `{ projectId, jobId }`.
- `GET /api/autopilot/runs?limit=` — các lần chạy mới nhất: trạng thái, % tổng, bước hiện tại (đọc từ dòng log `[Bước n/8]`), kết quả.

## Job `auto-produce` (src/worker/auto-produce.ts)

Gọi lại các job handler sẵn có trong cùng job: viết kịch bản (tiếp tục nếu dở) → tự duyệt mọi chương + `finalizeScript` → visual prompt (2 lượt; còn trống thì dùng lời dẫn) → `generate-images` phạm vi missing (2 lượt; còn thiếu thì báo lỗi) → voiceover → căn từng từ → render → chép `.mp4` vào `outputDir` (không đè, thêm “ (2)”). Mỗi bước bỏ qua phần đã xong nên chạy lại sau khi máy tắt sẽ tiếp từ chỗ dở. Trên Windows giữ máy không ngủ trong lúc chạy (`keep-awake.ts`). Tiến độ tổng theo `AUTOPILOT_STEP_WEIGHTS`.

## Kết nối VCA AI (vca-link.ts)

Chỉ bật khi `.env` có `VCA_URL` và `VCA_LINK_SECRET` (do `scripts\video-link.ps1` bên VCA ghi). Worker gọi RA `/app/agent/video/{poll,wait,ack,report,research}`, ký HMAC giống tác tử nhà máy (`x-vo-ts`, `x-vo-sig`). Không hỏi định kỳ: một lời gọi `wait` (≤ 50 giây) chờ tin; có tin hoặc VCA khởi động lại thì `poll`. `poll` trả lô cần nghiên cứu, video chờ nhận, video đang theo dõi (để gửi lại trạng thái thật nếu VCA lỡ báo cáo) và yêu cầu huỷ. Job `auto-produce` báo `running/done/failed` theo từng bước; job `autopilot-research` dùng Claude CLI với `WebSearch,WebFetch` (chỉ đọc) để ra tiêu đề + brief rồi gửi về VCA.

## Ảnh làm tay trên Google Flow (`images.provider = 'flow-manual'`)

Flow không có API nên không tự động hoá. Ở bước ảnh, job nhập mọi `.zip` có sẵn trong `<outputDir>\_Flow cho anh\<tiêu đề>` (không có outputDir: `data/flow/...`), đổi tên thành `.da-nhap.zip`; còn scene thiếu ảnh thì ghi `prompts.json` (`exportScenesJson`) + `HUONG-DAN.txt`, báo VCA `waiting` (kèm prompts) và kết thúc với `result.waitingFlow`. Owner bấm "Đã có ảnh, làm tiếp" → VCA trả mục trong `poll.resume` → `resumeAutoProduce` xếp job mới cho cùng dự án; các bước đã xong được bỏ qua.

## Người gác cổng (scripts/gatekeeper.mjs)

Chương trình nhỏ (Node thuần, không dùng GPU) do `scripts/autostart.ps1` cài thành tác vụ ẩn khi đăng nhập Windows (`conhost --headless`). Nó gọi `/app/agent/video/gate` (chờ tin ≤ 50 giây) và nhận `{ want, busy }`: có việc (`busy`) hoặc owner bấm Bật (`want: on`) thì chạy `npm run dev` (đổi bằng `GATE_START_CMD`); rảnh `GATE_IDLE_MINUTES` phút (mặc định 15) thì tắt cả cây tiến trình và báo `idle_stop` để VCA đưa nút về Tắt; owner bấm Tắt khi không có việc thì tắt ngay. video-tool mở tay thì không đụng vào. Nhật ký `data/gatekeeper.log`, `data/video-tool.log`.

## Chưa kiểm chứng

Chưa chạy thật với VCA, Claude CLI có WebSearch, render thật và lệnh giữ máy thức trên Windows; test dùng handler giả, CLI giả và MongoDB.
