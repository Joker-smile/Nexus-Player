import { describe, expect, it, beforeEach, vi } from 'vitest';

function installLiveTestStorage(initial: Record<string, string> = {}) {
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

const SAMPLE_M3U = [
  '#EXTM3U',
  '#EXTINF:-1 tvg-logo="https://freetv.us.ci/cctv1.png" group-title="央视卫视",CCTV-1 综合',
  'https://cdn.example.com/cctv1.m3u8',
  '#EXTINF:-1 tvg-logo="https://freetv.us.ci/hk.png" group-title="港澳台",翡翠台',
  'http://cdn.example.com/tvb.m3u8',
].join('\n');

function installFetchSuccess(m3uText = SAMPLE_M3U) {
  return vi.fn(async (_input: any) => ({
    ok: true,
    status: 200,
    text: async () => m3uText,
  }));
}

describe('M3U 直播源', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    installLiveTestStorage();
  });

  it('未配置自定义地址时默认拉取 https://freetv.us.ci/live.m3u 并解析频道', async () => {
    const fetchMock = installFetchSuccess();
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    expect(LiveTvService.isCustomSourceConfigured()).toBe(true);

    const channels = await LiveTvService.getChannels(true);
    expect(channels).toHaveLength(2);
    expect(channels[0]).toMatchObject({
      name: 'CCTV-1 综合',
      category: '央视卫视',
      playUrl: 'https://cdn.example.com/cctv1.m3u8',
      sourceId: 'm3u',
      logo: 'https://freetv.us.ci/cctv1.png',
    });
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(encodeURIComponent('https://freetv.us.ci/live.m3u'));

    const streamUrl = await LiveTvService.getStreamUrl(channels[0].id, false, channels[0]);
    expect(streamUrl).toBe('https://cdn.example.com/cctv1.m3u8');
  });

  it('保存自定义 M3U 地址后优先从自定义地址加载频道', async () => {
    const customUrl = 'https://example.com/custom.m3u';
    installLiveTestStorage({ NEXUS_PLAYER_LIVE_SOURCE_URL: customUrl });
    const fetchMock = installFetchSuccess();
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    const channels = await LiveTvService.getChannels(true);
    expect(channels).toHaveLength(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain(encodeURIComponent(customUrl));
    expect(String(fetchMock.mock.calls[0][0])).not.toContain(encodeURIComponent('https://freetv.us.ci/live.m3u'));
  });

  it('M3U 源拉取失败时返回明确错误，不会回退其他直播接口', async () => {
    const fetchMock = vi.fn(async (_input: any) => ({
      ok: false,
      status: 404,
      text: async () => 'not found',
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    await expect(LiveTvService.getChannels(true)).rejects.toThrow('直播源加载失败 (HTTP 404)');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).not.toContain('play.php');
  });

  it('M3U 内容为空时返回明确错误而不是静默成功', async () => {
    const fetchMock = installFetchSuccess('#EXTM3U\n# no channels here');
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    await expect(LiveTvService.getChannels(true)).rejects.toThrow('直播源未包含可播放的 M3U 频道');
  });

  it('解析 tvbus:// P2P 频道并保留 isP2p 标记', async () => {
    const p2pM3u = [
      '#EXTM3U',
      '#EXTINF:-1 group-title="港台",翡翠台 P2P',
      'tvbus://3BBc3zTuYpaA8jviVRfsDTbZtA2bfxsBudQL5GrMe7TWyk1o9c',
    ].join('\n');
    const fetchMock = installFetchSuccess(p2pM3u);
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    const channels = await LiveTvService.getChannels(true);
    expect(channels).toHaveLength(1);
    expect(channels[0].isP2p).toBe(true);
    expect(channels[0].playUrl).toBe('tvbus://3BBc3zTuYpaA8jviVRfsDTbZtA2bfxsBudQL5GrMe7TWyk1o9c');

    // P2P 频道播放地址原样返回，不做代理包装
    const streamUrl = await LiveTvService.getStreamUrl(channels[0].id, false, channels[0]);
    expect(streamUrl).toBe('tvbus://3BBc3zTuYpaA8jviVRfsDTbZtA2bfxsBudQL5GrMe7TWyk1o9c');
  });

  it('切换直播源后清空缓存，不会复用上一个源的内存频道', async () => {
    const store = installLiveTestStorage();
    const fetchMock = vi.fn(async (input: any) => {
      const decoded = decodeURIComponent(String(input));
      const body = decoded.includes('second.m3u')
        ? '#EXTM3U\n#EXTINF:-1 group-title="测试",第二源频道\nhttps://cdn.example.com/second.m3u8'
        : SAMPLE_M3U;
      return { ok: true, status: 200, text: async () => body };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    const first = await LiveTvService.getChannels(true);
    expect(first[0].name).toBe('CCTV-1 综合');

    store.set('NEXUS_PLAYER_LIVE_SOURCE_URL', 'https://example.com/second.m3u');
    LiveTvService.clearChannelsCache();
    const second = await LiveTvService.getChannels(true);
    expect(second).toHaveLength(1);
    expect(second[0].name).toBe('第二源频道');
  });

  it('同名多线路会合并为备用地址，且频道 ID 不随列表顺序变化', async () => {
    installLiveTestStorage({ NEXUS_PLAYER_LIVE_SOURCE_URL: 'https://example.com/custom.m3u' });
    const firstOrder = [
      '#EXTM3U',
      '#EXTINF:-1 group-title="港澳台",翡翠台',
      'https://cdn.example.com/jade-a.m3u8',
      '#EXTINF:-1 group-title="港澳台",翡翠台',
      'https://cdn.example.com/jade-b.m3u8',
      '#EXTINF:-1 group-title="央视卫视",CCTV-1 综合',
      'https://cdn.example.com/cctv1.m3u8',
    ].join('\n');
    const secondOrder = [
      '#EXTM3U',
      '#EXTINF:-1 group-title="央视卫视",CCTV-1 综合',
      'https://cdn.example.com/cctv1.m3u8',
      '#EXTINF:-1 group-title="港澳台",翡翠台',
      'https://cdn.example.com/jade-a.m3u8',
      '#EXTINF:-1 group-title="港澳台",翡翠台',
      'https://cdn.example.com/jade-b.m3u8',
    ].join('\n');

    let body = firstOrder;
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => body,
    })));

    const { LiveTvService } = await import('../liveTvService');
    const first = await LiveTvService.getChannels(true);
    const jade = first.find(item => item.name === '翡翠台');
    const cctv = first.find(item => item.name === 'CCTV-1 综合');
    expect(first).toHaveLength(2);
    expect(jade?.backupUrls).toEqual(['https://cdn.example.com/jade-b.m3u8']);

    body = secondOrder;
    LiveTvService.clearChannelsCache();
    const second = await LiveTvService.getChannels(true);
    expect(second.find(item => item.name === '翡翠台')?.id).toBe(jade?.id);
    expect(second.find(item => item.name === 'CCTV-1 综合')?.id).toBe(cctv?.id);
  });

  it('默认源会合并港澳台补充列表中的同名备用线路', async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const decoded = decodeURIComponent(String(input));
      const body = decoded.includes('iptv-zb-zy.pages.dev')
        ? '#EXTM3U\n#EXTINF:-1 group-title="香港频道",翡翠台\nhttps://cdn.example.com/jade-backup.m3u8\n#EXTINF:-1 group-title="香港频道",TVB Plus\nhttps://cdn.example.com/tvbplus.m3u8'
        : SAMPLE_M3U;
      return { ok: true, status: 200, text: async () => body };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    const channels = await LiveTvService.getChannels(true);
    const jade = channels.find(item => item.name === '翡翠台');
    expect(jade?.backupUrls).toContain('https://cdn.example.com/jade-backup.m3u8');
    expect(channels.some(item => item.name === 'TVB Plus' && item.category === '港澳台')).toBe(true);
  });

  it('默认源会把补充列表里实测更稳的港澳台线路排到主线路', async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const decoded = decodeURIComponent(String(input));
      const body = decoded.includes('yy-niuma/live-tv')
        ? '#EXTM3U\n#EXTINF:-1 group-title="🇹🇼 台湾",公视\nhttps://hrtv.118138.xyz/hr/5YWs6KeG.m3u8'
        : [
            '#EXTM3U',
            '#EXTINF:-1 group-title="港澳台",公视',
            'http://38.64.72.148/hls/modn/list/2013/chunklist0.m3u8',
          ].join('\n');
      return { ok: true, status: 200, text: async () => body };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { LiveTvService } = await import('../liveTvService');
    const channels = await LiveTvService.getChannels(true);
    const pts = channels.find(item => item.name === '公视');
    expect(pts?.playUrl).toBe('https://hrtv.118138.xyz/hr/5YWs6KeG.m3u8');
    expect(pts?.backupUrls).toContain('http://38.64.72.148/hls/modn/list/2013/chunklist0.m3u8');
    expect(pts?.category).toBe('港澳台');
  });
});
