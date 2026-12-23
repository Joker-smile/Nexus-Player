/// <reference types="vite/client" />

/** 构建期由 vite.config.ts 注入的应用版本号 */
declare const __APP_VERSION__: string;

interface ElectronLiveInitResult {
  success: boolean;
  verified?: boolean;
  challenge?: boolean;
  needsVerification?: boolean;
  cookie?: string;
  error?: string;
}

interface ElectronLiveChannelsResult {
  success: boolean;
  channels?: unknown[];
  throttled?: boolean;
  /** hd.rip 上游风控拦截（如 Cloudflare Error 1020） */
  blocked?: boolean;
  challenge?: boolean;
  needsVerification?: boolean;
  error?: string;
}

interface ElectronLiveStreamResult {
  success: boolean;
  /** hd.rip 触发频控、处于冷却期时为 true */
  throttled?: boolean;
  /** hd.rip 上游风控拦截（如 Cloudflare Error 1020） */
  blocked?: boolean;
  /** 需要完成 hd.rip 的 Cloudflare 安全验证 */
  challenge?: boolean;
  needsVerification?: boolean;
  data?: {
    url?: string;
    rawUrl?: string;
    sig_ttl?: number;
    [key: string]: unknown;
  };
  error?: string;
}

interface ElectronAPI {
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  toggleAlwaysOnTop: () => Promise<boolean>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (callback: (isMaximized: boolean) => void) => void;
  initLiveTv: () => Promise<ElectronLiveInitResult>;
  getLiveChannels: () => Promise<ElectronLiveChannelsResult>;
  getLiveStream: (channelId: number) => Promise<ElectronLiveStreamResult>;
  getLiveStreamProxyUrl: (url: string) => Promise<string>;
  getStreamProxyUrl: (url: string) => Promise<string>;
  openExternal: (url: string) => Promise<{ success: boolean; error?: string }>;
}

interface Window {
  electronAPI?: ElectronAPI;
}
