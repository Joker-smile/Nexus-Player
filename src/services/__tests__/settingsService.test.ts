import { describe, expect, it, beforeEach, vi } from 'vitest';

function installMockLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, String(val));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  });
  return store;
}

describe('SettingsService 直播源地址', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('默认使用 https://freetv.us.ci/tvbus.m3u，保存自定义地址后可读取并去除首尾空白', async () => {
    installMockLocalStorage();
    const { DEFAULT_LIVE_SOURCE_URL, SettingsService } = await import('../settingsService');

    expect(DEFAULT_LIVE_SOURCE_URL).toBe('https://freetv.us.ci/tvbus.m3u');
    expect(SettingsService.getLiveSourceUrl()).toBe('https://freetv.us.ci/tvbus.m3u');

    SettingsService.saveLiveSourceUrl('  https://example.com/custom.m3u  ');
    expect(SettingsService.getLiveSourceUrl()).toBe('https://example.com/custom.m3u');
  });

  it('保存空地址会清除自定义配置，恢复默认 M3U 直播源', async () => {
    installMockLocalStorage();
    const { SettingsService } = await import('../settingsService');

    SettingsService.saveLiveSourceUrl('https://example.com/custom.m3u');
    SettingsService.saveLiveSourceUrl('   ');
    expect(SettingsService.getLiveSourceUrl()).toBe('https://freetv.us.ci/tvbus.m3u');
  });

  it('拒绝非 http(s) 地址，且不污染已保存配置', async () => {
    installMockLocalStorage();
    const { SettingsService } = await import('../settingsService');

    expect(() => SettingsService.saveLiveSourceUrl('ftp://example.com/live.m3u')).toThrow();
    expect(SettingsService.getLiveSourceUrl()).toBe('https://freetv.us.ci/tvbus.m3u');
  });

  it('重置为默认会清除自定义直播源地址并回到默认 M3U 源', async () => {
    installMockLocalStorage();
    const { SettingsService } = await import('../settingsService');

    SettingsService.saveLiveSourceUrl('https://example.com/custom.m3u');
    SettingsService.resetToDefault();
    expect(SettingsService.getLiveSourceUrl()).toBe('https://freetv.us.ci/tvbus.m3u');
  });

  it('本地缓存了非法地址时回退默认 M3U 直播源', async () => {
    installMockLocalStorage({ NEXUS_PLAYER_LIVE_SOURCE_URL: 'not-a-url' });
    const { SettingsService } = await import('../settingsService');

    expect(SettingsService.getLiveSourceUrl()).toBe('https://freetv.us.ci/tvbus.m3u');
  });
});
