/// <reference types="vite/client" />

/** 构建期由 vite.config.ts 注入的应用版本号 */
declare const __APP_VERSION__: string;

interface ElectronAPI {
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  toggleAlwaysOnTop: () => Promise<boolean>;
  isMaximized: () => Promise<boolean>;
  onMaximizedChange: (callback: (isMaximized: boolean) => void) => void;
  getStreamProxyUrl: (url: string) => Promise<string>;
  openExternal: (url: string) => Promise<{ success: boolean; error?: string }>;
}

interface Window {
  electronAPI?: ElectronAPI;
}
