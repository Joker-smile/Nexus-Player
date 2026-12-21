import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function installMockLocalStorage() {
  const store = new Map<string, string>();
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

function okResponse(payload: unknown) {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

function listPayload(title: string) {
  return {
    code: 1,
    list: [
      {
        vod_id: '1',
        vod_name: title,
        vod_pic: '',
        type_name: '连续剧',
        vod_year: '2024',
        vod_time: '2026-01-01 00:00:00',
        vod_play_from: 'lzm3u8',
        vod_play_url: `第01集$https://example.com/${encodeURIComponent(title)}.m3u8`,
      },
    ],
  };
}

async function loadServiceWithSource() {
  const { SettingsService } = await import('../settingsService');
  SettingsService.saveSources([
    {
      id: 'test',
      name: '测试源',
      url: 'https://source.test/api.php/provide/vod/',
      isActive: true,
    },
  ]);
  localStorage.setItem('NEXUS_PLAYER_VIDEO_SOURCES_VERSION', '2');
  const { VideoService } = await import('../videoService');
  VideoService.clearCache();
  return VideoService;
}

describe('VideoService 增强搜索（弱网/超时/缓存回退）', () => {
  beforeEach(() => {
    vi.resetModules();
    installMockLocalStorage();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('所有源网络失败时标记 networkError，并自动重试一次', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const result = await VideoService.searchVideosDetailed('三体', 1);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.items).toEqual([]);
    expect(result.networkError).toBe(true);
    expect(result.failedSources).toBe(1);
    expect(result.succeededSources).toBe(0);
    expect(result.errorMessage).toContain('网络');
  });

  it('首次请求失败但重试成功时正常返回结果，不误报为空', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary failure'))
      .mockResolvedValueOnce(okResponse(listPayload('三体')));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const result = await VideoService.searchVideosDetailed('三体', 1);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.networkError).toBe(false);
    expect(result.failedSources).toBe(0);
    expect(result.succeededSources).toBe(1);
    expect(result.items).toHaveLength(1);
    expect(result.items[0].title).toBe('三体');
  });

  it('源正常响应但列表为空时属于真实无结果，不标记网络错误', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse({ code: 1, list: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const result = await VideoService.searchVideosDetailed('不存在', 1);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.items).toEqual([]);
    expect(result.networkError).toBe(false);
    expect(result.succeededSources).toBe(1);
    expect(result.failedSources).toBe(0);
  });

  it('源超时后重试仍超时，标记超时与网络错误', async () => {
    const fetchMock = vi.fn().mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const result = await VideoService.searchVideosDetailed('三体', 1, {
      sourceTimeoutMs: 20,
      retryTimeoutMs: 20,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.timedOutSources).toBe(1);
    expect(result.networkError).toBe(true);
    expect(result.errorMessage).toContain('超时');
  });

  it('远端实时联想使用轻量 ac=list 请求并返回标题与类型', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse(listPayload('图书馆员 第一季')));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const partials: unknown[] = [];
    const items = await VideoService.getRemoteSearchSuggestions('图', {
      onPartial: list => partials.push(list),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(String(fetchMock.mock.calls[0][0]))).toContain('ac=list');
    expect(items).toEqual([{ title: '图书馆员 第一季', type: '连续剧' }]);
    expect(partials).toHaveLength(1);
  });

  it('远端联想会缓存结果，避免输入重复关键词时重复请求', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse(listPayload('图书馆员')));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    await VideoService.getRemoteSearchSuggestions('图');
    await VideoService.getRemoteSearchSuggestions('图');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('热门搜索由启用视频源的最近更新接口动态生成并缓存', async () => {
    const fetchMock = vi.fn().mockResolvedValue(okResponse(listPayload('图书馆员 第一季')));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const partials: unknown[] = [];
    const items = await VideoService.getHotSearchKeywords({
      onPartial: list => partials.push(list),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = decodeURIComponent(String(fetchMock.mock.calls[0][0]));
    expect(requestedUrl).toContain('ac=list');
    expect(requestedUrl).toContain('h=24');
    expect(items).toEqual([{ keyword: '图书馆员 第一季', badge: '连续剧' }]);
    expect(partials).toHaveLength(1);

    // 10 分钟缓存内不重复请求接口
    const cached = await VideoService.getHotSearchKeywords();
    expect(cached).toEqual(items);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('热门搜索接口全部失败时回退最近一次接口缓存', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse(listPayload('图书馆员 第一季')))
      .mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const first = await VideoService.getHotSearchKeywords();
    expect(first).toHaveLength(1);

    const second = await VideoService.getHotSearchKeywords({ forceRefresh: true });
    expect(second).toEqual(first);
  });

  it('断网时回退到上次成功的搜索缓存', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse(listPayload('三体')))
      .mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    const VideoService = await loadServiceWithSource();

    const first = await VideoService.searchVideosDetailed('三体', 1);
    expect(first.fromCache).toBe(false);
    expect(first.items).toHaveLength(1);

    const second = await VideoService.searchVideosDetailed('三体', 1, { forceRefresh: true });
    expect(second.fromCache).toBe(true);
    expect(second.networkError).toBe(true);
    expect(second.items).toHaveLength(1);
    expect(second.items[0].title).toBe('三体');
    expect(second.errorMessage).toContain('缓存');
  });
});
