import { describe, expect, it } from 'vitest';
import { cleanM3uChannelName, isDummyLiveStreamUrl, isValidHttpUrl, isValidStreamUrl, parseM3U } from '../m3u';

describe('parseM3U', () => {
  it('解析标准 EXTINF 属性、频道名与后续流地址', () => {
    const text = [
      '#EXTM3U x-tvg-url="https://example.com/epg.xml"',
      '#EXTINF:-1 tvg-id="CCTV1" tvg-name="CCTV-1" tvg-logo="https://example.com/logo.png" group-title="央视卫视",CCTV-1 综合',
      'https://example.com/cctv1.m3u8',
    ].join('\r\n');

    expect(parseM3U(text)).toEqual([
      {
        name: 'CCTV-1 综合',
        url: 'https://example.com/cctv1.m3u8',
        logo: 'https://example.com/logo.png',
        group: '央视卫视',
      },
    ]);
  });

  it('支持属性引号内的逗号以及频道名内的逗号', () => {
    const text = [
      '#EXTINF:-1 http-user-agent="Mozilla/5.0 (Windows; U; Windows NT 10.0; zh-CN) AppleWebKit/537.36, like Gecko" group-title="新闻",News, Live HD',
      'http://example.com/news.m3u8',
    ].join('\n');

    const entries = parseM3U(text);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('News, Live HD');
    expect(entries[0].group).toBe('新闻');
  });

  it('兼容 BOM、CRLF、#EXTVLCOPT 附属行与相对流地址', () => {
    const text = '\uFEFF#EXTM3U\r\n#EXTINF:-1 group-title="电影",CHC 动作电影\r\n#EXTVLCOPT:http-user-agent=test\r\nstream/chc.m3u8\r\n';
    const entries = parseM3U(text, 'https://freetv.us.ci/live.m3u');

    expect(entries).toEqual([
      {
        name: 'CHC 动作电影',
        url: 'https://freetv.us.ci/stream/chc.m3u8',
        logo: undefined,
        group: '电影',
      },
    ]);
  });

  it('跳过缺少地址或非 http(s) 的条目，不误吞下一条目的流地址', () => {
    const text = [
      '#EXTINF:-1 group-title="测试",缺地址频道',
      '#EXTINF:-1,有效频道',
      'https://example.com/ok.m3u8',
      '#EXTINF:-1,无效协议',
      'rtmp://example.com/live',
      '#EXTINF:-1,YouTube 频道',
      'https://www.youtube.com/watch?v=abc',
    ].join('\n');

    const entries = parseM3U(text);
    expect(entries.map(e => e.name)).toEqual(['有效频道']);
    expect(entries[0].url).toBe('https://example.com/ok.m3u8');
  });

  it('解析 tvbus:// P2P 频道并标记 isP2p', () => {
    const text = [
      '#EXTM3U',
      '#EXTINF:-1 group-title="港台",翡翠台 P2P',
      'tvbus://3BBc3zTuYpaA8jviVRfsDTbZtA2bfxsBudQL5GrMe7TWyk1o9c',
      '#EXTINF:-1 group-title="电影",直连频道',
      'https://example.com/direct.m3u8',
    ].join('\n');

    const entries = parseM3U(text);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      name: '翡翠台 P2P',
      url: 'tvbus://3BBc3zTuYpaA8jviVRfsDTbZtA2bfxsBudQL5GrMe7TWyk1o9c',
      isP2p: true,
    });
    expect(entries[1].isP2p).toBeUndefined();
  });

  it('忽略没有 EXTINF 的文本', () => {
    expect(parseM3U('not a playlist')).toEqual([]);
  });

  it('在缺少 group-title 时使用 #EXTGRP 分组', () => {
    const text = [
      '#EXTM3U',
      '#EXTGRP:港澳台',
      '#EXTINF:-1,翡翠台',
      'https://example.com/jade.m3u8',
    ].join('\n');
    expect(parseM3U(text)[0].group).toBe('港澳台');
  });

  it('把 #EXTBACKUP 解析为同名备用线路，并丢弃占位假源', () => {
    const text = [
      '#EXTM3U',
      '#EXTINF:-1 group-title="台湾",公视',
      'http://38.64.72.148/hls/modn/list/2013/chunklist0.m3u8',
      '#EXTBACKUP:https://hrtv.118138.xyz/hr/5YWs6KeG.m3u8',
      '#EXTBACKUP:http://4gtv.cnlive.club/channel/n722644d8/index.m3u8',
      '#EXTINF:-1 group-title="台湾",东森超视',
      'https://tv123.cc.cd/live.php?ch=2251',
    ].join('\n');
    const entries = parseM3U(text);
    expect(entries.map(item => item.url)).toEqual([
      'http://38.64.72.148/hls/modn/list/2013/chunklist0.m3u8',
      'https://hrtv.118138.xyz/hr/5YWs6KeG.m3u8',
    ]);
    expect(entries.every(item => item.name === '公视')).toBe(true);
  });
});

describe('M3U 辅助函数', () => {
  it('清理频道名多余空白', () => {
    expect(cleanM3uChannelName('  CCTV-1   综合 \n')).toBe('CCTV-1 综合');
  });

  it('校验 http(s) 地址', () => {
    expect(isValidHttpUrl('https://freetv.us.ci/live.m3u')).toBe(true);
    expect(isValidHttpUrl('http://example.com/live.m3u')).toBe(true);
    expect(isValidHttpUrl('ftp://example.com/live.m3u')).toBe(false);
    expect(isValidHttpUrl('not-a-url')).toBe(false);
  });

  it('校验流地址有效性（http 直连与 tvbus P2P）', () => {
    expect(isValidStreamUrl('https://example.com/live.m3u8')).toBe(true);
    expect(isValidStreamUrl('tvbus://4ZACZkKJitMUWJmnmYe7gJb5koaGhv8b')).toBe(true);
    expect(isValidStreamUrl('ftp://example.com/live.m3u8')).toBe(false);
    expect(isValidStreamUrl('')).toBe(false);
  });

  it('识别占位假源地址', () => {
    expect(isDummyLiveStreamUrl('http://4gtv.cnlive.club/channel/n5ca63a3a/index.m3u8')).toBe(true);
    expect(isDummyLiveStreamUrl('https://tv123.cc.cd/live.php?ch=2251')).toBe(true);
    expect(isDummyLiveStreamUrl('https://hrtv.118138.xyz/hr/5YWs6KeG.m3u8')).toBe(false);
  });
});
