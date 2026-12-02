import { describe, expect, it } from 'vitest';
import {
  appendSourceQuery,
  extractSourceQuery,
  parseHlsPlaylist,
  resolveUrl,
} from '../../services/downloadCacheService';

const MEDIA_PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-TARGETDURATION:10',
  '#EXT-X-KEY:METHOD=AES-128,URI="https://cdn.a/key.bin",IV=0x1234',
  '#EXT-X-MAP:URI="init.mp4"',
  '#EXTINF:9.5,',
  'seg_001.ts',
  '#EXTINF:10.0,',
  '/abs/seg_002.ts',
  '#EXTINF:10.0,',
  'https://other.cdn/seg_003.ts',
  '#EXT-X-ENDLIST',
].join('\n');

const MASTER_PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720',
  '720/index.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1920x1080',
  '../1080/index.m3u8',
].join('\n');

describe('parseHlsPlaylist', () => {
  const base = 'https://host.a/live/entry/index.m3u8';

  it('解析媒体清单：分片解析为绝对地址', () => {
    const p = parseHlsPlaylist(MEDIA_PLAYLIST, base);
    expect(p.isMaster).toBe(false);
    expect(p.segments).toEqual([
      'https://host.a/live/entry/seg_001.ts',
      'https://host.a/abs/seg_002.ts',
      'https://other.cdn/seg_003.ts',
    ]);
  });

  it('收集 AES 密钥与 EXT-X-MAP 初始化段（NONE 方法跳过）', () => {
    const p = parseHlsPlaylist(MEDIA_PLAYLIST, base);
    expect(p.keyUris).toEqual(['https://cdn.a/key.bin']);
    expect(p.mapUris).toEqual(['https://host.a/live/entry/init.mp4']);
  });

  it('解析 master 清单并按带宽降序返回变体', () => {
    const p = parseHlsPlaylist(MASTER_PLAYLIST, base);
    expect(p.isMaster).toBe(true);
    expect(p.segments).toEqual([]);
    expect(p.variants).toHaveLength(2);
    expect(p.variants[0].bandwidth).toBe(2000000);
    expect(p.variants[0].url).toBe('https://host.a/live/1080/index.m3u8');
    expect(p.variants[1].url).toBe('https://host.a/live/entry/720/index.m3u8');
  });

  it('相对地址解析基准（dev 代理根路径）', () => {
    expect(resolveUrl('seg.ts', 'http://127.0.0.1:5199/api/proxy/https/host.a/x/index.m3u8'))
      .toBe('http://127.0.0.1:5199/api/proxy/https/host.a/x/seg.ts');
  });
});

describe('source query 规则（与 hls.js 播放键一致）', () => {
  it('源带查询串时补齐到缺少查询串的分片键', () => {
    expect(appendSourceQuery('https://c/seg.ts', '?sign=abc')).toBe('https://c/seg.ts?sign=abc');
    expect(appendSourceQuery('https://c/seg.ts?x=1', '?sign=abc')).toBe('https://c/seg.ts?x=1');
  });

  it('本地回环地址不补齐（Electron 代理 URL 自带完整参数）', () => {
    expect(appendSourceQuery('http://127.0.0.1:8080/seg.ts', '?sign=abc'))
      .toBe('http://127.0.0.1:8080/seg.ts');
    expect(extractSourceQuery('http://127.0.0.1:8080/live?url=x&token=y')).toBe('');
  });

  it('extractSourceQuery 提取普通地址查询串', () => {
    expect(extractSourceQuery('https://h/live/index.m3u8?sign=zzz')).toBe('?sign=zzz');
    expect(extractSourceQuery('https://h/live/index.m3u8')).toBe('');
  });
});
