/**
 * byerun 官方源中继（Cloudflare Worker）
 *
 * 部署：Dashboard → Workers → 新建 → 粘贴本文件 → 绑定自定义域名（例如 api-relay.yourdomain.com）
 * 然后在 app/.env 里写：
 *   VITE_OFFICIAL_RELAY_URL=https://api-relay.yourdomain.com
 *
 * 作用：解决官方源 https://run-lb.tanmasports.com/v1 只放行 content-type / token 两个跨域头，
 * 导致网页端带 appKey / sign 的请求被浏览器拦下的问题；顺带可以给代理源做健康探测。
 */

const UPSTREAM = 'https://run-lb.tanmasports.com/v1';

// 上游只认这几个头里的 token / sign / appKey，其余浏览器头一律不透传，避免触发上游风控
const PASS_HEADERS = ['appkey', 'sign', 'token', 'content-type', 'accept', 'authorization', 'user-agent'];
const EXPOSE_HEADERS = 'content-type, token';

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '*';
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'appKey, sign, token, content-type, accept, authorization',
    'Access-Control-Expose-Headers': EXPOSE_HEADERS,
    'Access-Control-Max-Age': '3600',
    Vary: 'Origin',
  };
}

export default {
  async fetch(request) {
    const cors = corsHeaders(request);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    if (url.pathname === '/__relay_health' || url.pathname === '/health') {
      return new Response(JSON.stringify({ ok: true, upstream: UPSTREAM }), {
        headers: { 'content-type': 'application/json', ...cors },
      });
    }

    const headers = new Headers();
    for (const [k, v] of request.headers) {
      if (PASS_HEADERS.includes(k.toLowerCase())) headers.set(k, v);
    }
    // Origin 固定成上游自身：浏览器带的页面来源会被上游风控当成非 App 流量
    headers.set('Origin', 'https://run-lb.tanmasports.com');
    // UA 不自己造：客户端（App WebView / 浏览器）带什么就原样透传什么

    const init = { method: request.method, headers, redirect: 'follow' };
    if (!['GET', 'HEAD'].includes(request.method)) init.body = request.body;

    const upstream = await fetch(UPSTREAM + url.pathname + url.search, init);

    const out = new Headers(upstream.headers);
    // Worker 的 fetch 已解压，若保留这两个头会让浏览器解码失败
    out.delete('content-encoding');
    out.delete('content-length');
    out.delete('transfer-encoding');
    for (const [k, v] of Object.entries(cors)) out.set(k, v);

    return new Response(upstream.body, { status: upstream.status, headers: out });
  },
};
