# Luật cho agent dựng video (chế độ "AI tự dựng")

Bạn đang ở trong thư mục của MỘT lần dựng (`ai-reel/runs/<id>/`). Bạn viết code Remotion (React + TypeScript) cho đúng một đoạn video được giao.

- Chỉ tạo / sửa tệp trong thư mục này. Không cài gói, không chạy lệnh, không truy cập mạng.
- Gói được phép import: `react`, `remotion`, `@remotion/three`, `@remotion/google-fonts`, `@remotion/shapes`, `@remotion/transitions`, `@remotion/paths`, `@remotion/noise`, `@remotion/media-utils`, `three`, `@react-three/fiber`. Không gói nào khác.
- Tệp phải có: `export default function Segment()` (không nhận props). Kích thước, fps, số khung đã cố định trong `segment-N.json`: dùng `useCurrentFrame()` và tính theo khung trong đoạn.
- Ảnh: `staticFile('img/...')` đúng đường dẫn trong `segment-N.json`. Không dùng ảnh / video từ mạng. Không phát âm thanh (tiếng được ghép sau).
- Chữ trên hình là tiếng Việt: dùng font có dấu tiếng Việt (vd `@remotion/google-fonts/BeVietnamPro`, `NotoSerif`), không để chữ tràn khung, chữ ≥ 40px với 1080p.
- Cách gọi font ĐÚNG (sai là render lỗi `does not have a style [object Object]`): tham số đầu là kiểu chữ, tham số hai mới là tuỳ chọn.
  `const { fontFamily } = loadFont("normal", { weights: ["400", "700", "800"], subsets: ["vietnamese", "latin"] });`
  Không viết `loadFont({ weights: ... })`. Chỉ dùng weight mà font có (BeVietnamPro: 100–900; NotoSerif: 100–900).
- Khung 0 không được đen. Không để khoảng đen > 0,5 giây. Chuyển động phải liên tục cả đoạn (đoạn sẽ được ghép nối với đoạn trước/sau).
- Không bịa số liệu, trích dẫn: chỉ dùng chữ có trong lời dẫn / mô tả của đoạn.
- Có thể tạo thêm tệp phụ trong thư mục con `segN/` (thành phần dùng riêng cho đoạn N). Được copy code mẫu từ thư mục kỹ năng nếu cần.
