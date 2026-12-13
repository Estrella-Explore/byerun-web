/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<{}, {}, any>;
  export default component;
}

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_CHAT_SERVER_BASE_URL?: string;
  readonly VITE_APP_KEY?: string;
  readonly VITE_APP_SECRET?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_OFFICIAL_RELAY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
