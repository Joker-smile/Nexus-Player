import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * 屏幕方向控制：
 * - Android 原生端使用内置的 ScreenOrientation 插件（见 android/.../ScreenOrientationPlugin.java）
 * - Web / 移动浏览器端回退到标准的 screen.orientation.lock API
 * 播放器进入全屏时强制横屏，退出全屏时恢复系统方向。
 */
interface ScreenOrientationNativePlugin {
  lockLandscape(): Promise<void>;
  unlock(): Promise<void>;
  setImmersive(options: { enabled: boolean }): Promise<void>;
}

const NativeScreenOrientation = registerPlugin<ScreenOrientationNativePlugin>('ScreenOrientation');

const isNative = (): boolean => {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
};

export async function lockLandscape(): Promise<void> {
  if (isNative()) {
    try {
      await NativeScreenOrientation.lockLandscape();
      return;
    } catch (err) {
      console.warn('[ScreenOrientation] 原生横屏锁定失败，尝试 Web API:', err);
    }
  }

  try {
    const orientation = typeof screen !== 'undefined' ? (screen.orientation as any) : null;
    if (orientation?.lock) {
      await orientation.lock('landscape');
    }
  } catch (err) {
    console.warn('[ScreenOrientation] 浏览器横屏锁定不可用:', err);
  }
}

export async function unlockOrientation(): Promise<void> {
  if (isNative()) {
    try {
      await NativeScreenOrientation.unlock();
      return;
    } catch (err) {
      console.warn('[ScreenOrientation] 原生方向恢复失败，尝试 Web API:', err);
    }
  }

  try {
    const orientation = typeof screen !== 'undefined' ? (screen.orientation as any) : null;
    if (orientation?.unlock) {
      orientation.unlock();
    }
  } catch (err) {
    console.warn('[ScreenOrientation] 浏览器方向恢复不可用:', err);
  }
}

/**
 * 全屏时隐藏 / 恢复 Android 系统状态栏与导航栏。
 * Web 端无原生系统栏概念，直接忽略。
 */
export async function setImmersive(enabled: boolean): Promise<void> {
  if (!isNative()) return;
  try {
    await NativeScreenOrientation.setImmersive({ enabled });
  } catch (err) {
    console.warn('[ScreenOrientation] 原生沉浸全屏切换失败:', err);
  }
}
