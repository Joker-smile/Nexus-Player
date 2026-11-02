import { describe, expect, it } from 'vitest';
import { dedupeVideos, mergeVideoLists, parsePlayLines } from '../video';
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
      'lzm3u8$$$gsm3u8',
      'https://parser.example/?url='
    );

    expect(lines).toHaveLength(2);
    expect(lines[0].sourceName).toBe('💎 量子专线 01');
    expect(lines[1].sourceName).toBe('✨ 光速专线 01');
    expect(lines[0].episodes).toHaveLength(2);
    expect(lines[0].episodes[1]).toEqual({ name: '第02集', url: 'https://cdn.a/2.m3u8' });
    expect(lines[0].parserUrl).toBe('https://parser.example/?url=');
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
