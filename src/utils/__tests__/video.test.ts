import { describe, expect, it } from 'vitest';
import {
  countDistinctSourceGroups,
  dedupeVideos,
  findNextPlayableLineIndex,
  findPreferredLineIndex,
  isDirectVideoUrl,
  isHlsStreamUrl,
  mergeVideoLists,
  normalizePlayUrl,
  parsePlayLines,
  unwrapStreamProxyUrl,
} from '../video';
import type { VideoDetail } from '../../types/video';

function makeVideo(overrides: Partial<VideoDetail> & { title: string }): VideoDetail {
  return {
    id: overrides.title,
    cover: '',
    type: '电影',
    lines: [],
    ...overrides,
  };
}

describe('parsePlayLines', () => {
  it('解析多线路、多剧集与专线名称', () => {
    const lines = parsePlayLines(
      '第01集$https://cdn.a/1.m3u8#第02集$https://cdn.a/2.m3u8$$$第01集$https://cdn.b/1.m3u8',
      'lzm3u8$$$gsm3u8'
    );

    expect(lines).toHaveLength(2);
    expect(lines[0].sourceName).toBe('💎 量子专线 01');
    expect(lines[1].sourceName).toBe('✨ 光速专线 01');
    expect(lines[0].episodes).toHaveLength(2);
    expect(lines[0].episodes[1]).toEqual({ name: '第02集', url: 'https://cdn.a/2.m3u8' });
  });

  it('同一专线重复出现时自动递增编号', () => {
    const lines = parsePlayLines(
      '第01集$https://cdn.a/1.m3u8$$$第01集$https://cdn.b/1.m3u8',
      'lzm3u8$$$lzm3u8'
    );

    expect(lines.map(l => l.sourceName)).toEqual(['💎 量子专线 01', '💎 量子专线 02']);
  });

  it('过滤非 http 协议与空剧集', () => {
    const lines = parsePlayLines('第01集$ftp://bad/1.m3u8#第02集$https://cdn.a/2.m3u8', 'custom');
    expect(lines).toHaveLength(1);
    expect(lines[0].episodes).toHaveLength(1);
    expect(lines[0].sourceName).toBe('💎 CUSTOM专线 01');
  });

  it('空播放地址返回空数组', () => {
    expect(parsePlayLines('', 'lzm3u8')).toEqual([]);
  });

  it('还原被 JSON 转义的斜杠', () => {
    const lines = parsePlayLines(
      '第01集$https:\\/\\/cdn.a\\/1.m3u8',
      'lzm3u8'
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].episodes[0].url).toBe('https://cdn.a/1.m3u8');
  });
});

describe('play url helpers', () => {
  it('识别直链与网页播放页', () => {
    expect(isDirectVideoUrl('https://cdn.a/1.m3u8')).toBe(true);
    expect(isDirectVideoUrl('https://cdn.a/movie.mp4?token=1')).toBe(true);
    expect(isDirectVideoUrl('https://cdn.a/share/abc')).toBe(false);
  });

  it('存在直链时过滤掉无法播放的网页播放页线路', () => {
    const lines = parsePlayLines(
      '第01集$https://cdn.a/share/abc$$$第01集$https://cdn.a/1.m3u8',
      'lzm3u8$$$gsm3u8'
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].episodes[0].url).toBe('https://cdn.a/1.m3u8');
  });

  it('全部都是网页播放页时保留原线路作为兜底', () => {
    const lines = parsePlayLines('第01集$https://cdn.a/share/abc', 'lzm3u8');
    expect(lines).toHaveLength(1);
  });

  it('优先选择直链线路而不是网页播放页', () => {
    const lines = [
      { sourceName: '💎 量子专线 01', episodes: [{ name: '第01集', url: 'https://cdn.a/share/abc' }] },
      { sourceName: '💎 量子专线 02', episodes: [{ name: '第01集', url: 'https://cdn.a/1.m3u8' }] },
    ];
    expect(findPreferredLineIndex(lines)).toBe(1);
    expect(findPreferredLineIndex([])).toBe(0);
  });

  it('按源分组统计线路（同源网页页 + 直链只算一个源）', () => {
    expect(countDistinctSourceGroups([
      { sourceName: '💎 量子专线 01', episodes: [] },
      { sourceName: '💎 量子专线 02', episodes: [] },
    ])).toBe(1);
    expect(countDistinctSourceGroups([
      { sourceName: '💎 量子专线 02', episodes: [] },
      { sourceName: '✨ 光速专线 02', episodes: [] },
      { sourceName: '⚡ 非凡专线 02', episodes: [] },
    ])).toBe(3);
  });

  it('normalizePlayUrl 只还原转义斜杠', () => {
    expect(normalizePlayUrl('  https:\\/\\/a\\/b.m3u8  ')).toBe('https://a/b.m3u8');
  });

  it('unwrapStreamProxyUrl 正确剥离 Electron 与 Vite 代理外衣', () => {
    const raw = 'https://cdn.example.com/stream/AnimalPlanet/playlist.m3u8?tid=1&s=abc';
    const electronProxy = `http://127.0.0.1:54321/live?url=${encodeURIComponent(raw)}&token=tok`;
    const viteQueryProxy = `/api/proxy?url=${encodeURIComponent(raw)}`;
    const vitePathProxy = '/api/proxy/https/cdn.example.com/stream/test.m3u8?s=1';

    expect(unwrapStreamProxyUrl(electronProxy)).toBe(raw);
    expect(unwrapStreamProxyUrl(viteQueryProxy)).toBe(raw);
    expect(unwrapStreamProxyUrl(vitePathProxy)).toBe('https://cdn.example.com/stream/test.m3u8?s=1');
  });

  it('isHlsStreamUrl 能识别本地代理包装的 m3u8、直链 m3u8 及无后缀直播流', () => {
    const raw = 'https://cdn.example.com/stream/AnimalPlanet/playlist.m3u8?tid=1&s=abc';
    const electronProxy = `http://127.0.0.1:54321/live?url=${encodeURIComponent(raw)}&token=tok`;

    expect(isHlsStreamUrl(electronProxy, true)).toBe(true);
    expect(isHlsStreamUrl(electronProxy, false)).toBe(true);
    expect(isHlsStreamUrl('https://cdn.a/live/channel1?token=123', true)).toBe(true);
    expect(isHlsStreamUrl('https://cdn.a/movie.mp4?token=123', false)).toBe(false);
    expect(isHlsStreamUrl('https://cdn.a/movie.mp4?token=123', true)).toBe(false);
  });
});

describe('dedupeVideos', () => {
  it('按归一化标题去重并保留首次出现项', () => {
    const list = [
      makeVideo({ title: ' 哪吒 2 ', id: 'a' }),
      makeVideo({ title: '哪吒2', id: 'b' }),
      makeVideo({ title: '流浪地球', id: 'c' }),
    ];

    const result = dedupeVideos(list);
    expect(result).toHaveLength(2);
    expect(result[0].id).toBe('a');
    expect(result[1].id).toBe('c');
  });

  it('忽略无标题项', () => {
    expect(dedupeVideos([makeVideo({ title: '' })])).toEqual([]);
  });
});

describe('mergeVideoLists', () => {
  it('合并同名片源并补全历史 dummy 信息', () => {
    const dummy = makeVideo({
      id: 'history',
      title: '哪吒 2',
      desc: '从观看历史中恢复播放',
      lines: [{ sourceName: 'A线', episodes: [{ name: '第01集', url: 'https://a/1.m3u8' }] }],
    });
    const fresh = makeVideo({
      id: 'fresh',
      title: '哪吒2',
      desc: '真实简介',
      cover: 'https://img/cover.jpg',
      lines: [
        { sourceName: 'A线', episodes: [
          { name: '第01集', url: 'https://a/1.m3u8' },
          { name: '第02集', url: 'https://a/2.m3u8' },
        ] },
        { sourceName: 'B线', episodes: [{ name: '第01集', url: 'https://b/1.m3u8' }] },
      ],
    });

    const merged = mergeVideoLists([dummy], [fresh]);

    expect(merged).toHaveLength(1);
    expect(merged[0].desc).toBe('真实简介');
    expect(merged[0].cover).toBe('https://img/cover.jpg');
    expect(merged[0].lines).toHaveLength(2);
    expect(merged[0].lines[0].episodes).toHaveLength(2);
  });

  it('不合并不同标题', () => {
    const merged = mergeVideoLists(
      [makeVideo({ title: '影片甲' })],
      [makeVideo({ title: '影片乙' })]
    );
    expect(merged).toHaveLength(2);
  });
});

describe('findNextPlayableLineIndex', () => {
  it('跳过网页播放页与已尝试线路，优先选择不同 URL 的可播直链', () => {
    const lines = [
      { sourceName: '线路0(已失败)', episodes: [{ name: '第01集', url: 'https://dead.a/1.m3u8' }] },
      { sourceName: '线路1(网页页)', episodes: [{ name: '第01集', url: 'https://web.a/share/1' }] },
      { sourceName: '线路2(重复坏链)', episodes: [{ name: '第01集', url: 'https://dead.a/1.m3u8' }] },
      { sourceName: '线路3(新直链)', episodes: [{ name: '第1集', url: 'https://good.b/1.m3u8' }] },
    ];

    const tried = new Set<number>([0]);
    const failedUrls = new Set<string>(['https://dead.a/1.m3u8']);

    expect(findNextPlayableLineIndex(lines, 0, tried, '第01集', failedUrls)).toBe(3);

    tried.add(3);
    // 剩余未尝试的线路2虽是直链但 URL 已标记失败，仍可作为兜底；若都尝试完返回 -1
    expect(findNextPlayableLineIndex(lines, 3, tried, '第01集', failedUrls)).toBe(2);

    tried.add(2);
    expect(findNextPlayableLineIndex(lines, 2, tried, '第01集', failedUrls)).toBe(-1);
  });
});
