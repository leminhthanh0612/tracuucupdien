# Bảng Tra Cứu Lịch Cúp Điện EVNSPC (Web Tĩnh + jQuery cho GitHub Pages)

Trang web tĩnh thuần (HTML + CSS + JavaScript + jQuery) tự động tra cứu trạng thái lịch ngừng giảm cung cấp điện mới nhất từ [EVNSPC](https://www.cskh.evnspc.vn/TraCuu/LichNgungGiamCungCapDien) **ngay mỗi lần bạn truy cập trang**.

## Cấu trúc thư mục
- `index.html`, `style.css`, `app.js`: Trang web tĩnh sử dụng jQuery.
- `dsmakhachhang.txt`: Danh sách mã trạm và mã khách hàng.
- `cloudflare-worker.js`: Mã Cloudflare Worker miễn phí (100.000 lượt/ngày) để trình duyệt gọi trực tiếp EVNSPC mà không bị chặn CORS.

## Cách đưa lên GitHub Pages miễn phí (2 bước)
1. **Tạo Proxy miễn phí (1 phút — chỉ làm 1 lần):**
   - Đăng nhập [dash.cloudflare.com](https://dash.cloudflare.com/) → **Workers & Pages** → **Create Worker** → dán toàn bộ nội dung file `cloudflare-worker.js` → bấm **Deploy**.
   - Sao chép URL Worker (dạng `https://evnspc-proxy.tenban.workers.dev`) rồi dán vào biến `DEFAULT_PROXY_URL` ở đầu file `app.js`:
     ```js
     var DEFAULT_PROXY_URL = 'https://evnspc-proxy.tenban.workers.dev/?url=';
     ```
     *(Hoặc nhập trực tiếp qua nút **Cài đặt Proxy** ngay trên giao diện web.)*
2. **Bật GitHub Pages:**
   - Đẩy thư mục này lên GitHub (nhánh `main`).
   - Vào **Settings → Pages → Source: Deploy from a branch → `main` / `/ (root)` → Save**.
   - Từ giờ, **mỗi lần mở trang**, web sẽ tự động tải `dsmakhachhang.txt` và tra cứu trạng thái mới nhất trực tiếp từ EVNSPC.
