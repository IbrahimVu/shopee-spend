# Shopee Spend — giao diện GitHub Pages

Website: https://ibrahimvu.github.io/shopee-spend/

Giao diện báo cáo gia đình, đăng nhập và quản trị được phục vụ bởi GitHub Pages. Đăng nhập bằng tài khoản và mật khẩu website hiện có. Quyền từng tài khoản Shopee, quyền tổng hợp gia đình, dữ liệu đơn, nguồn thanh toán và mã cập nhật được kiểm tra/lưu tại máy chủ hiện tại. Kho này chỉ có mã giao diện; không có đơn hàng, mật khẩu hoặc khóa cập nhật.

## Cập nhật giao diện

Sửa trong `web/` hoặc `shared/`, chạy `npm run build`, commit cả nguồn và `docs/`, rồi đẩy nhánh `main`. Workflow `.github/workflows/pages.yml` tự xuất bản thư mục `docs/` sau mỗi lần đẩy `main`; không cần thư viện phụ thuộc. Các đường dẫn chạy trong `/shopee-spend/`; `index.html` là đăng nhập, `report.html` là báo cáo và `manage.html` là quản trị.

Đăng nhập dùng phiên ngắn hạn trong sessionStorage và gửi qua Authorization đến API HTTPS đã cấu hình. Cookie bên thứ ba không cần thiết. Máy chủ chỉ cấp CORS cho origin Pages đã xác định và vẫn kiểm tra vai trò/tài khoản cho từng request. Không đưa dữ liệu cá nhân hoặc thông tin đăng nhập vào kho GitHub hay file cấu hình công khai.

## Tiện ích Shopee Spend

Giữ kết nối cập nhật đã lưu. Trang quản trị hiển thị riêng link kết nối tiện ích và link xem cho gia đình. Trình duyệt mới/tên miền mới có thể yêu cầu đăng nhập lại; dữ liệu và mật khẩu tại máy chủ vẫn dùng như trước.
