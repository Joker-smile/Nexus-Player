import { describe, expect, it, vi } from 'vitest';

// 平台能力按需 mock：默认（浏览器/桌面）没有原生 TVBus 插件
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false },
  registerPlugin: vi.fn(() => {
    throw new Error('should not register on web');
  }),
}));

describe('TvBusService（Web/桌面端）', () => {
  it('不支持 P2P 的平台提示需要 Android 客户端', async () => {
    const { TvBusService, TVBUS_UNSUPPORTED_MESSAGE } = await import('../tvBusService');

    expect(TvBusService.isSupported()).toBe(false);
    const result = await TvBusService.play('tvbus://abc', '翡翠台');
    expect(result.type).toBe('error');
    expect(result.message).toBe(TVBUS_UNSUPPORTED_MESSAGE);
  });

  it('stop 在不支持的平台是安全的空操作', async () => {
    const { TvBusService } = await import('../tvBusService');
    await expect(TvBusService.stop()).resolves.toBeUndefined();
  });

  it('非法 tvbus 地址直接返回错误', async () => {
    // 单独重载模块并模拟支持平台
    vi.resetModules();
    const playMock = vi.fn(async () => ({ started: true }));
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { isNativePlatform: () => true },
      registerPlugin: vi.fn(() => ({ play: playMock, stop: vi.fn(async () => undefined), addListener: vi.fn() })),
    }));
    const { TvBusService } = await import('../tvBusService');

    expect(TvBusService.isSupported()).toBe(true);
    const bad = await TvBusService.play('https://example.com/live.m3u8', 'x');
    expect(bad.type).toBe('error');
    expect(playMock).not.toHaveBeenCalled();

    const ok = await TvBusService.play('tvbus://abc', '翡翠台');
    expect(ok.type).toBe('started');
    expect(playMock).toHaveBeenCalledWith({ url: 'tvbus://abc', name: '翡翠台' });
  });
});
