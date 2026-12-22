// Phục vụ web tĩnh, riêng /api/* thì chuyển qua Cloudflare Tunnel tới worker trên điện thoại.
// Việc kiểm tra đăng nhập (Firebase ID token + email) vẫn do worker trên điện thoại làm.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      const target = new URL(url.pathname + url.search, 'http://localhost:3847');
      return await env.TELEHUB_WORKER.fetch(new Request(target, request));
    } catch {
      return Response.json({ error: 'Không kết nối được worker trên điện thoại' }, { status: 502 });
    }
  },
};
