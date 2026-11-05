/// <reference types="vite/client" />

/** 构建期由 vite.config.ts 注入的应用版本号 */
declare const __APP_VERSION__: string;

interface ElectronLiveInitResult {
  success: boolean;
  cookie?: string;
  error?: string;
}

interface ElectronLiveChannelsResult {
  success: boolean;
  channels?: unknown[];
  error?: string;
}

interface ElectronLiveStreamResult {
  success: boolean;
  /** hd.rip 触发频控、处于冷却期时为 true */
  throttled?: boolean;
  data?: {
    url?: string;
    rawUrl?: string;
    sig_ttl?: number;
    [key: string]: unknown;
  };
  error?: string;
}

interface ElectronAPI {
  isElectron: true;
  platform: string;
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
  getAppVersion: () => Promise<string>;
  openExternal: (url: string) => Promise<{ success: boolean; error?: string }>;
}

interface Window {
  electronAPI?: ElectronAPI;
}
