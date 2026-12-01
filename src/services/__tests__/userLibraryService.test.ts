import { describe, expect, it, beforeEach, vi } from 'vitest';

function installMockLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const mock = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, val: string) => {
      store.set(key, String(val));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', mock);
  return store;
}

describe('UserLibraryService watch history live exclusion', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('不保存 live_ 前缀或电视直播类型的记录到观看历史', async () => {
    installMockLocalStorage();
    const { UserLibraryService } = await import('../userLibraryService');

    UserLibraryService.saveWatchHistory({
      videoId: 'live_123',
      videoTitle: 'CCTV-1',
      cover: '',
      type: '电视直播 · 影视综合',
      lineIdx: 0,
      lineName: '极速直链',
      epName: 'CCTV-1',
      epUrl: 'https://example.com/live.m3u8',
      currentTime: 30,
      duration: 0,
    });

    UserLibraryService.saveWatchHistory({
      videoId: 'vod_1',
      videoTitle: '流浪地球',
      cover: '',
      type: '科幻片',
      lineIdx: 0,
      lineName: '专线 01',
      epName: 'HD',
      epUrl: 'https://example.com/vod.m3u8',
      currentTime: 120,
      duration: 7200,
    });

    const history = UserLibraryService.getHistory();
    expect(history).toHaveLength(1);
    expect(history[0].videoId).toBe('vod_1');
  });

  it('读取历史时自动清理历史遗留的直播记录', async () => {
    installMockLocalStorage({
      NEXUS_WATCH_HISTORY_LIST: JSON.stringify([
        {
          videoId: 'live_99',
          videoTitle: '八大综合',
          cover: '',
          type: '电视直播 · 台湾精选',
          lineIdx: 0,
          lineName: '极速直链',
          epName: '八大综合',
          epUrl: 'https://example.com/gtv.m3u8',
          currentTime: 15,
          duration: 0,
          updatedAt: 1000,
        },
        {
          videoId: 'vod_2',
          videoTitle: '测试剧集',
          cover: '',
          type: '连续剧',
          lineIdx: 0,
          lineName: '专线 01',
          epName: '第01集',
          epUrl: 'https://example.com/ep1.m3u8',
          currentTime: 45,
          duration: 2400,
          updatedAt: 2000,
        },
      ]),
    });

    const { UserLibraryService } = await import('../userLibraryService');
    const history = UserLibraryService.getHistory();

    expect(history).toHaveLength(1);
    expect(history[0].videoId).toBe('vod_2');
  });
});
