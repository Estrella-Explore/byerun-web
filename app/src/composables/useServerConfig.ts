import { ref, computed } from 'vue';
import axios from 'axios';

export const OFFICIAL_SERVER_URL = 'https://run-lb.tanmasports.com/v1';
export const PROXY_SERVER_URL = 'https://api.byerun.top';
export const MESSAGE_SERVER_URL = 'https://chatserver.byerun.top';

// 官方源只放行 content-type / token 两个跨域头，真实请求还要带 appKey / sign，
// 所以网页端直连官方源必然被浏览器拦下（APP 原生请求不受 CORS 约束，才提示「仅 APP 可用」）。
// 配好 VITE_OFFICIAL_RELAY_URL 指向自建同源反代后，网页端的「官方源」与自动回退都走这条中继。
export const OFFICIAL_RELAY_URL = String(import.meta.env.VITE_OFFICIAL_RELAY_URL || '')
  .trim()
  .replace(/\/+$/, '');

export const getOfficialFallbackUrl = (): string => OFFICIAL_RELAY_URL || OFFICIAL_SERVER_URL;

const PROBE_TIMEOUT = 8000;

export type ServerSourceType = 'proxy' | 'official' | 'custom';

const SOURCE_STORAGE_KEY = 'byerun.server_source_type';
const CUSTOM_URL_STORAGE_KEY = 'byerun.server_custom_url';

function getInitialSourceType(): ServerSourceType {
  if (typeof window === 'undefined') return 'proxy';
  try {
    const val = localStorage.getItem(SOURCE_STORAGE_KEY);
    if (val === 'proxy' || val === 'official' || val === 'custom') return val;
  } catch {}
  return 'proxy';
}

function getInitialCustomUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(CUSTOM_URL_STORAGE_KEY) || '';
  } catch {}
  return '';
}

const sourceType = ref<ServerSourceType>(getInitialSourceType());
const customUrl = ref<string>(getInitialCustomUrl());
const isFallbackActive = ref<boolean>(false);

// 监听变更回调列表
type ServerChangeCallback = (newBaseUrl: string) => void;
const serverChangeListeners: Set<ServerChangeCallback> = new Set();

export const onServerChange = (cb: ServerChangeCallback) => {
  serverChangeListeners.add(cb);
  return () => serverChangeListeners.delete(cb);
};

export const getActiveApiBaseUrl = (): string => {
  if (isFallbackActive.value) return getOfficialFallbackUrl();
  if (sourceType.value === 'official') return getOfficialFallbackUrl();
  if (sourceType.value === 'custom') {
    const clean = customUrl.value.trim().replace(/\/+$/, '');
    return clean || PROXY_SERVER_URL;
  }
  return PROXY_SERVER_URL;
};

// 浏览器里一旦跨域失败，axios 只能拿到 "Network Error"，status 是空的，
// 于是「服务端 403 / 源站 5xx / DNS 挂了」在界面上全变成同一个「不可用」。
// 这里用 mode:'no-cors' 再探一次：即使返回 403/5xx，opaque response 也算连通；
// 直接抛错才是 DNS / TLS / 超时层面的不可达。
const probeReachable = async (url: string, path: string): Promise<'reachable' | 'unreachable'> => {
  if (typeof fetch !== 'function') return 'unreachable';
  try {
    await fetch(`${url}${path}`, {
      mode: 'no-cors',
      cache: 'no-store',
      signal: typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? AbortSignal.timeout(PROBE_TIMEOUT) : undefined,
    });
    return 'reachable';
  } catch {
    return 'unreachable';
  }
};

const explainFailure = async (url: string, path: string, e: any): Promise<string> => {
  if (e?.code === 'ECONNABORTED' || /timeout/i.test(String(e?.message || ''))) {
    return `请求超时（${PROBE_TIMEOUT}ms 内无响应）`;
  }
  const status = e?.response?.status;
  if (status) {
    const biz = e.response?.data?.msg || e.response?.data?.message;
    if (status === 404) return `404 接口不存在（地址是否少了 /v1）`;
    if (status >= 500) return `服务端异常 HTTP ${status}`;
    return `HTTP ${status}${biz ? `：${biz}` : ''}`;
  }
  const reach = await probeReachable(url, path);
  return reach === 'reachable'
    ? '服务可达，但响应被跨域策略拦下（CORS 未放行自定义头）或状态异常'
    : '网络不可达（DNS / TLS / 连接超时，或域名被墙）';
};

export const useServerConfig = () => {
  const activeBaseUrl = computed(() => getActiveApiBaseUrl());

  const notifyChange = () => {
    const current = getActiveApiBaseUrl();
    serverChangeListeners.forEach((listener) => {
      try {
        listener(current);
      } catch (e) {
        console.error('Server change listener error:', e);
      }
    });
  };

  const setSourceType = (type: ServerSourceType) => {
    sourceType.value = type;
    isFallbackActive.value = false;
    try {
      localStorage.setItem(SOURCE_STORAGE_KEY, type);
    } catch {}
    notifyChange();
  };

  const setCustomUrl = (url: string) => {
    customUrl.value = url;
    try {
      localStorage.setItem(CUSTOM_URL_STORAGE_KEY, url);
    } catch {}
    if (sourceType.value === 'custom') {
      isFallbackActive.value = false;
      notifyChange();
    }
  };

  const setFallbackActive = (active: boolean) => {
    isFallbackActive.value = active;
    notifyChange();
  };

  const resetToDefault = () => {
    sourceType.value = 'proxy';
    customUrl.value = '';
    isFallbackActive.value = false;
    try {
      localStorage.removeItem(SOURCE_STORAGE_KEY);
      localStorage.removeItem(CUSTOM_URL_STORAGE_KEY);
    } catch {}
    notifyChange();
  };

  const testConnection = async (targetUrl: string): Promise<{ ok: boolean; latency: number; message: string }> => {
    const url = targetUrl.trim().replace(/\/+$/, '');
    if (!url) return { ok: false, latency: -1, message: '请输入有效的服务地址' };
    const start = Date.now();
    try {
      await axios.get(`${url}/auth/query/token`, { timeout: PROBE_TIMEOUT });
      const latency = Date.now() - start;
      return { ok: true, latency, message: '服务连接正常' };
    } catch (e: any) {
      const latency = Date.now() - start;
      // 401/403 或 code 10001/40010 表示服务连通且网关正常响应拦截
      if (e.response && (e.response.status === 401 || e.response.status === 403 || e.response.data?.code === 10001 || e.response.data?.code === 40010)) {
        return { ok: true, latency, message: '服务连接成功（网关正常）' };
      }
      return { ok: false, latency: -1, message: await explainFailure(url, '/auth/query/token', e) };
    }
  };

  const testMessageServerConnection = async (targetUrl: string = MESSAGE_SERVER_URL): Promise<{ ok: boolean; latency: number; message: string }> => {
    const url = (targetUrl || MESSAGE_SERVER_URL).trim().replace(/\/+$/, '');
    const start = Date.now();
    try {
      await axios.get(`${url}/health`, { timeout: PROBE_TIMEOUT });
      const latency = Date.now() - start;
      return { ok: true, latency, message: '消息服务连接正常' };
    } catch (e: any) {
      const latency = Date.now() - start;
      if (e.response && (e.response.status === 200 || e.response.data?.code === '20000')) {
        return { ok: true, latency, message: '消息服务连接正常' };
      }
      return { ok: false, latency: -1, message: await explainFailure(url, '/health', e) };
    }
  };

  return {
    sourceType,
    customUrl,
    activeBaseUrl,
    isFallbackActive,
    OFFICIAL_SERVER_URL,
    OFFICIAL_RELAY_URL,
    PROXY_SERVER_URL,
    MESSAGE_SERVER_URL,
    setSourceType,
    setCustomUrl,
    setFallbackActive,
    resetToDefault,
    testConnection,
    testMessageServerConnection,
  };
};
