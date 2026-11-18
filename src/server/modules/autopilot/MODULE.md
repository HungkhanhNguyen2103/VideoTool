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

## AI tự dựng (`build.mode = 'ai'`, src/worker/ai-reel/)

Sau bước render thường (giữ làm nguồn tiếng và dự phòng), video được chia thành các đoạn ~25 giây theo ranh giới cảnh (`segments.ts`, cùng công thức khung với bản thường). **Đạo diễn** (Claude Code, chỉ đọc, gọi 1 lần) đọc kỹ năng phong cách `ai-reel/vendor/animation-skills/skills/<style>/SKILL.md` và trả `{look, segments[{index, brief}]}`. **Thợ** (Codex `exec --sandbox workspace-write` hoặc Claude Code không có Bash/web) chạy song song (Codex 3, Claude 2), mỗi thợ viết `SegmentN.tsx` trong `ai-reel/runs/<project>-<ts>/` theo `AGENTS.md`, `segment-N.json` (ảnh, thời gian từng chữ) và tài liệu trong `ai-reel/vendor/` (remotion-skills, remotion-templates, video-shotcraft). Máy render từng đoạn lần lượt bằng `ai-reel/render.mjs` (không gian Remotion riêng, NVENC nếu có, lỗi thì CPU), soi khung đen (> 0,5 giây là lỗi), lỗi thì đưa lỗi cho thợ sửa tối đa 2 lần, vẫn lỗi thì cắt đúng đoạn đó từ bản thường. Cuối cùng ghép (ffmpeg concat, NVENC/libx264) và lấy tiếng của bản thường. Lỗi toàn bộ → giữ bản thường. Cài: `node ai-reel/setup.mjs` (npm install trong ai-reel/ + clone nguyên các repo vào ai-reel/vendor/, không đưa vào git).

## Người gác cổng (scripts/gatekeeper.mjs)

Chương trình nhỏ (Node thuần, không dùng GPU) do `scripts/autostart.ps1` cài thành tác vụ ẩn khi đăng nhập Windows (`conhost --headless`). Nó gọi `/app/agent/video/gate` (chờ tin ≤ 50 giây) và nhận `{ want, busy }`: có việc (`busy`) hoặc owner bấm Bật (`want: on`) thì chạy `npm run dev` (đổi bằng `GATE_START_CMD`); rảnh `GATE_IDLE_MINUTES` phút (mặc định 15) thì tắt cả cây tiến trình và báo `idle_stop` để VCA đưa nút về Tắt; owner bấm Tắt khi không có việc thì tắt ngay. video-tool mở tay thì không đụng vào. BitBrowser (Local API `BITBROWSER_API`, mặc định `127.0.0.1:54345`, token tuỳ chọn `BITBROWSER_KEY`): lệnh `bitbrowser-open` mở profile; `bitbrowser-list` và lúc khởi động đọc danh sách profile (chỉ id, tên, ghi chú, số thứ tự; tối đa 5 trang × 100) gửi VCA (`bit_profiles`) để chọn / tự ghép kênh. Nhật ký `data/gatekeeper.log`, `data/video-tool.log`.

## Radar đối thủ (job `autopilot-research` có `radar`)

Lô radar từ VCA mang `radar {channel, competitors, performance?}`. `runAgy` (Antigravity CLI, gói Google AI Pro) chạy trước; lỗi/treo/hết lượt thì `chatWithFallback` chuyển sang Claude CLI (WebSearch/WebFetch chỉ đọc). Kết quả `{ideas, insights}` gửi `/app/agent/video/research`. `performance {good[], weak[]}` (video tốt / kém của chính kênh, VCA lấy từ số liệu YouTube) được đưa vào prompt để làm thêm hướng tốt, tránh hướng kém.

## Số liệu YouTube cho VCA (job `autopilot-stats`, GĐ3)

`poll.stats = true` → xếp đúng một job `autopilot-stats` (đang có job thì dùng lại) và báo mã job qua `ack.stats`. Job chạy trong worker (`src/worker/registry.ts`): `collectYoutubeVcaStats` của module `youtube` đồng bộ lần lượt các kênh đã kết nối (OAuth chỉ đọc; lỗi một kênh không dừng kênh khác; kênh cần kết nối lại thì không đồng bộ) rồi tóm tắt từ dữ liệu đã lưu: người đăng ký, 28 ngày (lượt xem, phút xem, sub mới) so với 28 ngày trước, tối đa 40 video công khai mới nhất (lượt xem, thích, bình luận, lượt xem/ngày, % xem trung bình). Gửi `/app/agent/video/stats`; không có kênh nào thì gửi `error`. Không gửi token, email hay đường dẫn máy.

## Chưa kiểm chứng

Chưa chạy thật với VCA, Claude CLI có WebSearch, render thật và lệnh giữ máy thức trên Windows; test dùng handler giả, CLI giả và MongoDB.
