import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Android 原生 hd.rip 安全验证桥接（见 android/.../HdripAuthPlugin.java）：
 * - 隐藏 WebView 自动完成 Cloudflare Managed Challenge；
 * - 需要交互时弹出原生验证窗口，支持触屏与 Android TV 遥控器；
 * - 返回验证后的完整 Cookie（含 cf_clearance / hdrip_s）与 WebView 真实 UA，
 *   后续 API 请求必须使用同一套 UA + Cookie。
 */
export interface HdripAuthResult {
  verified: boolean;
  cookie?: string;
  userAgent?: string;
  error?: string;
}

interface HdripAuthNativePlugin {
  ensureVerified(options?: { force?: boolean; allowPrompt?: boolean }): Promise<HdripAuthResult>;
}

const NativeHdripAuth = registerPlugin<HdripAuthNativePlugin>('HdripAuth');

export function isHdripAuthPluginAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('HdripAuth');
  } catch {
    return false;
  }
}

export async function ensureHdripVerified(options: {
  force?: boolean;
  allowPrompt?: boolean;
} = {}): Promise<HdripAuthResult> {
  if (!isHdripAuthPluginAvailable()) {
    return {
      verified: false,
      error: '当前平台无法自动完成 hd.rip 安全验证',
    };
  }

  try {
    return await NativeHdripAuth.ensureVerified({
      force: Boolean(options.force),
      allowPrompt: options.allowPrompt !== false,
    });
  } catch (err: any) {
    return {
      verified: false,
      error: err?.message || 'hd.rip 安全验证失败',
    };
  }
}
