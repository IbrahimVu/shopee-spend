# Shopee Spend — GitHub Pages và Supabase

Website: https://ibrahimvu.github.io/shopee-spend/

Giao diện báo cáo gia đình, đăng nhập và quản trị được phục vụ bởi GitHub Pages. Đăng nhập bằng tài khoản và mật khẩu website hiện có. Quyền từng tài khoản Shopee, quyền tổng hợp gia đình, dữ liệu đơn, nguồn thanh toán và mã cập nhật được kiểm tra/lưu tại Supabase Edge Functions, PostgreSQL và Storage riêng tư. Kho này có mã giao diện và mã API Supabase; không có dữ liệu đơn hàng thật, mật khẩu hoặc khóa cập nhật.

## Cập nhật giao diện

Sửa trong `web/` hoặc `shared/`, chạy `npm run build`, commit cả nguồn và `docs/`, rồi đẩy nhánh `main`. Workflow `.github/workflows/pages.yml` tự xuất bản thư mục `docs/` sau mỗi lần đẩy `main`; không cần thư viện phụ thuộc. Các đường dẫn chạy trong `/shopee-spend/`; `index.html` là đăng nhập, `report.html` là báo cáo và `manage.html` là quản trị.

Đăng nhập dùng phiên ngắn hạn trong sessionStorage và gửi qua Authorization đến API HTTPS đã cấu hình. Cookie bên thứ ba không cần thiết. Máy chủ chỉ cấp CORS cho origin Pages đã xác định và vẫn kiểm tra vai trò/tài khoản cho từng request. Không đưa dữ liệu cá nhân hoặc thông tin đăng nhập vào kho GitHub hay file cấu hình công khai.

## Tiện ích Shopee Spend

Giữ kết nối cập nhật đã lưu. Trang quản trị hiển thị riêng link kết nối tiện ích và link xem cho gia đình. Trình duyệt mới/tên miền mới có thể yêu cầu đăng nhập lại; dữ liệu và mật khẩu tại máy chủ vẫn dùng như trước.


## Triển khai và cập nhật Supabase bằng token

Project đích: `rnuuisskshsvbhjmkael`. Không cần kết nối tài khoản Supabase vào ChatGPT. Chủ project tạo Personal Access Token tại https://supabase.com/dashboard/account/tokens rồi lưu vào GitHub Actions repository secret có tên `SUPABASE_ACCESS_TOKEN` tại https://github.com/IbrahimVu/shopee-spend/settings/secrets/actions. Cần đăng nhập Supabase một lần để tạo token. Token sử dụng quyền quản lý của tài khoản tạo nó; có thể thu hồi sau khi hoàn tất triển khai.

Không nhập token vào chat, mã nguồn, `deployment.json`, giao diện website hoặc extension. Khóa publishable/anon dành cho ứng dụng và khóa service_role không thay thế Personal Access Token để tạo cấu trúc dữ liệu và triển khai Edge Function.

Workflow **Deploy Supabase backend** trong tab Actions chạy thủ công hoặc tự chạy khi mã máy chủ thay đổi trên nhánh `main`. Nó kiểm thử trên PostgreSQL tạm, tạo schema riêng `shopee_private` và bucket riêng tư `shopee-spend-private`, sau đó triển khai Edge Function `shopee-api` vào project đích. Workflow dừng nếu đã có dữ liệu ứng dụng chưa được ghi nhận bởi quá trình chuyển. Token chỉ được truyền vào các bước quản lý và triển khai, không được đóng gói vào Pages hay Edge Function.

Website đã được cấu hình dùng API Supabase sau khi quá trình chuyển dữ liệu đối chiếu thành công từng bảng, dấu băm snapshot, báo cáo và phân quyền. Máy chủ cũ được giữ làm bản sao phục hồi và ngừng nhận thay đổi sau khi hoàn tất chuyển. File `migration-plan.json` và `migration-summary.json` là artifact kiểm tra, không chứa token, mật khẩu hay dữ liệu đơn hàng. Workflow chuyển dữ liệu là thao tác một lần; không chạy lại sau khi website đã nhận thay đổi mới trên Supabase.

API mới tiếp tục dùng phiên đăng nhập và mã cập nhật của Shopee Spend. Gateway Supabase được cấu hình `verify_jwt=false` vì các token ứng dụng này không phải JWT Supabase; mọi API đọc/ghi dữ liệu vẫn kiểm tra phiên, vai trò và tài khoản tại máy chủ. Schema riêng bị thu hồi quyền của `anon` và `authenticated`, bật RLS, và Storage bucket không công khai.

Chạy `npm ci`, `npm run build:api` để đóng gói API. `TEST_DATABASE_URL` trỏ đến PostgreSQL dùng cho kiểm thử trên localhost, rồi chạy `npm run test:api`; mỗi bộ kiểm thử dùng cơ sở dữ liệu tạm riêng. Không trỏ kiểm thử vào project Supabase thật.


Project chỉ cần Personal Access Token được lưu sẵn trong GitHub Actions để triển khai các lần sau, miễn token còn hạn và quyền vẫn còn hiệu lực. Khi thay token, chỉ cập nhật repository secret `SUPABASE_ACCESS_TOKEN`. Các quyền tối thiểu cho triển khai/chuyển dữ liệu: Project settings (Read only), Database (Read and write), Edge Functions (Read and write), API keys và API key secrets (Read only). Edge function secrets (Read and write) và Logs (Read only) phục vụ bảo trì khi cần.

Extension từ 0.5.0 chấp nhận link Edge Function đầy đủ và chuyển các kết nối của máy chủ cũ sang Supabase, giữ nguyên mã cập nhật theo tài khoản. Khi mở tiện ích, bấm **Lưu và kiểm tra kết nối** một lần để cấp quyền trình duyệt cho tên miền Supabase. Link xem báo cáo vẫn là GitHub Pages.


Gói cập nhật chung cho các bản tiện ích cũ: https://ibrahimvu.github.io/shopee-spend/downloads/ShopeeSpend-CapNhat-Chung-v0.5.0.zip

Gói cài mới: https://ibrahimvu.github.io/shopee-spend/downloads/ShopeeSpend-Windows-v0.5.0.zip

Người đã cài tiện ích dùng bộ cập nhật chung, chọn đúng thư mục cũ rồi Reload trong Chrome/Edge. Bộ cập nhật giữ khóa ID hiện tại hoặc trạng thái không có khóa của các bản cũ; không đưa gói cá nhân ghim ID theo đường dẫn Windows vào kho công khai.


Trang tải công khai, có nút tải và hướng dẫn cập nhật: https://ibrahimvu.github.io/shopee-spend/downloads.html. Link này có ngay trên màn hình đăng nhập; không cần đăng nhập để tải tiện ích.
