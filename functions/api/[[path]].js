/**
 * byerun 官方源中继（Cloudflare Pages Functions）
 *
 * 与 scripts/relay-worker.js 同一套逻辑，区别是它跟着 Pages 站点一起部署：
 *   站点根目录 /functions/api/[[path]].js  →  线上 /api/* 全部反代到官方源
 *
 * 部署后前端只需要：
 *   VITE_OFFICIAL_RELAY_URL=https://<你的域名>/api
 * 因为与页面同源，CORS 与 preflight 问题一并消失。
 */

const UPSTREAM = 'https://run-lb.tanmasports.com/v1';

// 上游只认这几个头，其余浏览器头一律不透传，避免触发上游风控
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

export async function onRequest(context) {
  const { request, params } = context;
  const cors = corsHeaders(request);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  const url = new URL(request.url);
  // params.path 是 [[path]] 捕获到的数组，例如 /api/activity/list -> ['activity','list']
  const rest = Array.isArray(params.path) ? params.path.join('/') : String(params.path || '');
  const pathname = `/api/${rest}`.replace(/\/api\/api\//, '/api/');

  if (pathname === '/api/__relay_health' || pathname === '/api/health') {
    return new Response(JSON.stringify({ ok: true, upstream: UPSTREAM }), {
      headers: { 'content-type': 'application/json', ...cors },
    });
  }

  const headers = new Headers();
  for (const [k, v] of request.headers) {
    if (PASS_HEADERS.includes(k.toLowerCase())) headers.set(k, v);
  }
  // Origin 固定成上游自身：浏览器带来的页面来源会被上游当成非 App 流量
  headers.set('Origin', 'https://run-lb.tanmasports.com');

  const upstreamPath = pathname.replace(/^\/api/, '');
  const init = { method: request.method, headers, redirect: 'follow' };
  if (!['GET', 'HEAD'].includes(request.method)) init.body = request.body;

  const upstream = await fetch(UPSTREAM + upstreamPath + url.search, init);

  const out = new Headers(upstream.headers);
  // Workers 的 fetch 已解压，保留这些头会让浏览器解码失败
  out.delete('content-encoding');
  out.delete('content-length');
  out.delete('transfer-encoding');
  for (const [k, v] of Object.entries(cors)) out.set(k, v);

  return new Response(upstream.body, { status: upstream.status, headers: out });
}
