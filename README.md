# Shopee Spend — giao diện GitHub Pages

Website: https://ibrahimvu.github.io/shopee-spend/

Giao diện báo cáo gia đình, đăng nhập và quản trị được phục vụ bởi GitHub Pages. Đăng nhập bằng tài khoản và mật khẩu website hiện có. Quyền từng tài khoản Shopee, quyền tổng hợp gia đình, dữ liệu đơn, nguồn thanh toán và mã cập nhật được kiểm tra/lưu tại máy chủ hiện tại. Kho này có mã giao diện và mã API Supabase; không có dữ liệu đơn hàng thật, mật khẩu hoặc khóa cập nhật.

## Cập nhật giao diện

Sửa trong `web/` hoặc `shared/`, chạy `npm run build`, commit cả nguồn và `docs/`, rồi đẩy nhánh `main`. Workflow `.github/workflows/pages.yml` tự xuất bản thư mục `docs/` sau mỗi lần đẩy `main`; không cần thư viện phụ thuộc. Các đường dẫn chạy trong `/shopee-spend/`; `index.html` là đăng nhập, `report.html` là báo cáo và `manage.html` là quản trị.

Đăng nhập dùng phiên ngắn hạn trong sessionStorage và gửi qua Authorization đến API HTTPS đã cấu hình. Cookie bên thứ ba không cần thiết. Máy chủ chỉ cấp CORS cho origin Pages đã xác định và vẫn kiểm tra vai trò/tài khoản cho từng request. Không đưa dữ liệu cá nhân hoặc thông tin đăng nhập vào kho GitHub hay file cấu hình công khai.

## Tiện ích Shopee Spend

Giữ kết nối cập nhật đã lưu. Trang quản trị hiển thị riêng link kết nối tiện ích và link xem cho gia đình. Trình duyệt mới/tên miền mới có thể yêu cầu đăng nhập lại; dữ liệu và mật khẩu tại máy chủ vẫn dùng như trước.


## Triển khai Supabase bằng token

Project đích: `rnuuisskshsvbhjmkael`. Không cần kết nối tài khoản Supabase vào ChatGPT. Chủ project tạo Personal Access Token tại https://supabase.com/dashboard/account/tokens rồi lưu vào GitHub Actions repository secret có tên `SUPABASE_ACCESS_TOKEN` tại https://github.com/IbrahimVu/shopee-spend/settings/secrets/actions. Cần đăng nhập Supabase một lần để tạo token. Token sử dụng quyền quản lý của tài khoản tạo nó; có thể thu hồi sau khi hoàn tất triển khai.

Không nhập token vào chat, mã nguồn, `deployment.json`, giao diện website hoặc extension. Khóa publishable/anon dành cho ứng dụng và khóa service_role không thay thế Personal Access Token để tạo cấu trúc dữ liệu và triển khai Edge Function.

Workflow **Prepare Supabase backend** trong tab Actions chạy thủ công. Nó kiểm thử trên PostgreSQL tạm, tạo schema riêng `shopee_private` và bucket riêng tư `shopee-spend-private`, sau đó triển khai Edge Function `shopee-api` vào project đích. Workflow dừng nếu đã có dữ liệu ứng dụng chưa được ghi nhận bởi quá trình chuyển. Token chỉ được truyền vào các bước quản lý và triển khai, không được đóng gói vào Pages hay Edge Function.

Đây là bước chuẩn bị, chưa chuyển dữ liệu thật và chưa đổi API website. File `migration-plan.json` là artifact ngắn hạn chỉ có thông tin kiểm tra và dấu băm; không chứa token hay dữ liệu đơn. Chỉ chuyển `deployment.json` sang API mới sau khi đã sao chép và đối chiếu dữ liệu, mật khẩu, phân quyền, mã cập nhật và các nguồn thanh toán. Giữ bản gốc ở máy chủ cũ để có thể phục hồi.

API mới tiếp tục dùng phiên đăng nhập và mã cập nhật của Shopee Spend. Gateway Supabase được cấu hình `verify_jwt=false` vì các token ứng dụng này không phải JWT Supabase; mọi API đọc/ghi dữ liệu vẫn kiểm tra phiên, vai trò và tài khoản tại máy chủ. Schema riêng bị thu hồi quyền của `anon` và `authenticated`, bật RLS, và Storage bucket không công khai.

Chạy `npm ci`, `npm run build:api` để đóng gói API. `TEST_DATABASE_URL` trỏ đến PostgreSQL dùng cho kiểm thử trên localhost, rồi chạy `npm run test:api`; mỗi bộ kiểm thử dùng cơ sở dữ liệu tạm riêng. Không trỏ kiểm thử vào project Supabase thật.
