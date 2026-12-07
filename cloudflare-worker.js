// TÙY CHỌN: Dán mã này lên Cloudflare Workers (miễn phí 100.000 lượt/ngày)
// để bật nút "Tra cứu trực tiếp" ngay trên trình duyệt từ GitHub Pages.
// Chỉ cho phép chuyển tiếp tới đúng tên miền cskh.evnspc.vn để đảm bảo an toàn.

export default {
  async fetch(request) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url');
    if (!target || !target.startsWith('https://www.cskh.evnspc.vn/TraCuu/')) {
      return new Response('Chỉ hỗ trợ tra cứu từ https://www.cskh.evnspc.vn/TraCuu/', {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    const upstream = await fetch(target, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: 'https://www.cskh.evnspc.vn/TraCuu/LichNgungGiamCungCapDien',
      },
    });

    const html = await upstream.text();
    return new Response(html, {
      status: upstream.status,
      headers: {
        ...corsHeaders,
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  },
};
