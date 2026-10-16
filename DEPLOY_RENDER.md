# Triển khai Chia Điện trên Render Free

## Cấu hình đã chuẩn bị

- Runtime: Node.js 22.
- Build: `npm ci && npm test`.
- Start: `npm start`.
- Health check: `/healthz`.
- Region: Singapore. Instance type: Free.
- `render.yaml` khai báo sẵn các mục này; không dùng database hoặc disk trả phí.

## Ba biến môi trường bắt buộc

1. `APP_PIN`: mã truy cập 6 chữ số, giữ cả số 0 đầu.
2. `SHEETS_ENDPOINT`: URL Apps Script `/exec` hiện đang hoạt động.
3. `SHEETS_TOKEN`: đúng mã bí mật đã cấu hình trên Apps Script.

Ngoài ra đặt `NODE_ENV=production` (đã có trong Blueprint).
Render tự cung cấp địa chỉ public; không cần đặt `APP_ORIGIN` trừ khi dùng domain khác.
Không đưa token, file `.local`, ảnh báo cáo hay file Excel lên GitHub.

Trên máy quản lý có thể chuẩn bị `.local/render.env` để nhập các biến vào Render.
File này là bí mật: chỉ chủ web giữ, không gửi vào chat, không commit, không chia sẻ
cho người chỉ cần xem báo cáo.

## Các bước trên Render

1. Đăng nhập Render và cho phép Render đọc repo GitHub riêng tư của dự án.
2. Tạo Web Service từ repo, chọn **Free**. Hoặc tạo Blueprint từ `render.yaml`.
3. Kiểm tra lại build/start/region/health check theo cấu hình trên.
4. Nhập các biến môi trường trước khi chạy server. Không chọn database/disk trả phí.
5. Triển khai và chờ trạng thái Live.
6. Mở địa chỉ HTTPS được Render cấp, nhập mã truy cập và kiểm tra đọc lịch sử.
   Đừng lưu số liệu mẫu lên Sheet thật để kiểm thử.

## Sau khi chạy

- `/healthz` xác nhận server chạy, không xác nhận Google đã kết nối.
- Sau đăng nhập, phần báo cáo chỉ báo kết nối thành công khi đọc thật từ Google.
- Báo cáo nằm trên Google Sheets; các biến môi trường giữ kết nối qua restart.
- Phiên đăng nhập nằm trong bộ nhớ: sau restart/cold start cần nhập mã lại.
- Render Free có thể ngủ khi không dùng; lần mở tiếp theo có thể chậm.
- Nếu cần sửa Apps Script, dùng mã trên máy quản lý, giữ nguyên token; không tải
  secret từ web public.
- Không công khai file Google Sheet. Hai nhà chỉ cần địa chỉ web và mã truy cập.
