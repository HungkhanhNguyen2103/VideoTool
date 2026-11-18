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

## Bố cục và chữ trên hình (BẮT BUỘC, cao hơn chỉ dẫn của đạo diễn)

Đạo diễn: lên kế hoạch theo đúng các luật dưới đây. Thợ: nếu chỉ dẫn của đạo diễn trái với luật này thì làm theo luật này.

**Không phụ đề.** Không có thanh phụ đề, không chép nguyên câu lời dẫn lên hình. Chữ trên hình chỉ là CHỮ KHÓA (tối đa 7 chữ) lấy từ lời dẫn, hiện đúng lúc được đọc.

**Mỗi lúc một chỗ chữ cho một ý.** Cùng một cụm chữ không được hiện ở hai nơi cùng lúc. Trên màn hình cùng lúc tối đa: 1 tiêu đề + 2 nhãn ngắn. Chữ mới vào cùng vùng thì chữ cũ phải ra trước (không chồng lên nhau).

**Khung 1920x1080 và vùng an toàn.** Lề 120px trái/phải, 90px trên/dưới; không chữ nào ra ngoài vùng này. Hộp chữ rộng tối đa 1300px, tự xuống dòng, tối đa 2 dòng.

**Vị trí cố định cho cả video** (các đoạn ghép lại phải giống nhau):
- TIÊU ĐỀ / chữ khóa lớn: dải trên, canh trái tại x=120, y từ 110 đến 330. Cỡ 76–104px, đậm.
- NHÃN chỉ vào vật (thuyền, cọc, người): đặt sát vật, có đường dẫn mảnh, ở phía TRỐNG của vật (không đè lên vật). Cỡ 44–56px.
- CON SỐ / so sánh: thẻ ở giữa-phải (x 1000–1800, y 300–700), tối đa 2 thẻ.
- Bảng chú giải (nếu thật cần): góc dưới trái, tối đa 3 dòng, chữ ≥ 40px, có nền tối mờ. Nếu không đủ chỗ thì bỏ bảng chú giải, dùng nhãn trực tiếp trên vật.
- Đồ họa lớn (đường nước, hàng cọc, đội thuyền): đặt ở nửa dưới (y > 560) hoặc giữa, KHÔNG đi qua dải tiêu đề.

**Chữ không bao giờ bị đè.** Không đặt chữ sau hoặc dưới đồ họa (cọc, thuyền, đường nước). Chữ luôn ở lớp trên cùng (zIndex cao nhất). Trước khi đặt chữ, kiểm tra toạ độ: hộp chữ và hộp đồ họa không được giao nhau.

**Đọc được trên điện thoại.** Mọi chữ ≥ 40px (kể cả chú thích nhỏ, nhãn trục). Chữ trên ảnh phải có nền: hoặc khối tối mờ phía sau (rgba đen 0.45–0.6, bo góc 16px, đệm 16–24px), hoặc bóng đổ đậm. Không dùng chữ mỏng (weight < 600) trên ảnh.

**Không che chủ thể của ảnh.** Người, mặt, thuyền chính trong ảnh nền thường ở giữa: đặt chữ ở dải trên hoặc phía đối diện chủ thể. Nếu không chắc chủ thể ở đâu, đặt chữ ở dải trên và có nền mờ.

**Hiện chữ từng từ: GIỮ KHOẢNG TRẮNG.** Khi tách câu thành từng từ để hiện dần, mỗi từ (trừ từ cuối) phải có khoảng trắng phía sau, hoặc dùng flex với `flexWrap: "wrap"` và `columnGap: "0.28em"`. Không được ghép các từ dính liền (sai: "Mùađôngnăm938").

**Font.** Chỉ dùng font đã nạp bằng `loadFont("normal", {...})` với subsets ["vietnamese","latin"]; không để rơi về font mặc định (Times New Roman). Đặt `fontFamily` cho MỌI phần tử chữ, kể cả `<text>` trong SVG.

**Nền ảnh không quá tối.** Lớp phủ tối trên ảnh tối đa 35%; ảnh vẫn phải nhìn rõ.
