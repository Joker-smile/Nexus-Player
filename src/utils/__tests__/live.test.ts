import { describe, expect, it } from 'vitest';
import { mapHkTwSupplementCategory, normalizeLiveChannelKey, rankLiveStreamUrls } from '../live';

describe('直播频道归一', () => {
  it('把常见台名写法归一到同一键', () => {
    expect(normalizeLiveChannelKey('TVB翡翠台')).toBe(normalizeLiveChannelKey('翡翠台'));
    expect(normalizeLiveChannelKey('凤凰中文高清')).toBe(normalizeLiveChannelKey('凤凰中文'));
    expect(normalizeLiveChannelKey('港台电视31')).toBe(normalizeLiveChannelKey('RTHK31'));
    expect(normalizeLiveChannelKey('東森新聞')).toBe(normalizeLiveChannelKey('东森新闻'));
    expect(normalizeLiveChannelKey('無綫新聞台')).toBe(normalizeLiveChannelKey('无线新闻'));
    expect(normalizeLiveChannelKey('八大戏剧台')).toBe(normalizeLiveChannelKey('八大戏剧'));
    expect(normalizeLiveChannelKey('VIUTV1')).toBe(normalizeLiveChannelKey('ViuTV'));
  });

  it('补充源只接收港澳台相关分组', () => {
    expect(mapHkTwSupplementCategory('香港频道', '翡翠台')).toBe('港澳台');
    expect(mapHkTwSupplementCategory('Hong Kong', 'ViuTV')).toBe('港澳台');
    expect(mapHkTwSupplementCategory('台湾频道', '民视新闻')).toBe('台湾精选');
    expect(mapHkTwSupplementCategory('其他频道', '东森超视')).toBe('台湾精选');
    expect(mapHkTwSupplementCategory('央视频道', 'CCTV-1')).toBe('');
  });

  it('把实测可播线路排到长期失效线路前面', () => {
    expect(rankLiveStreamUrls([
      'http://38.64.72.148/hls/modn/list/2013/chunklist0.m3u8',
      'https://hrtv.118138.xyz/hr/5YWs6KeG.m3u8',
      'https://example.com/other.m3u8',
    ])).toEqual([
      'https://hrtv.118138.xyz/hr/5YWs6KeG.m3u8',
      'https://example.com/other.m3u8',
      'http://38.64.72.148/hls/modn/list/2013/chunklist0.m3u8',
    ]);
  });

  it('把应用内可播线路排到偏慢代理和纯音频线路前面', () => {
    expect(rankLiveStreamUrls([
      'http://r.jdshipin.com/qClQf',
      'http://218.13.139.26:9901/tsfile/live/1079_1.m3u8?key=txiptv&playlive=1&authid=0',
      'https://cdn3.indevs.in/stream/tvb/fct/',
      'http://playtv-live.ifeng.com/live/06OLEGEGM4G_audio.m3u8',
    ])).toEqual([
      'https://cdn3.indevs.in/stream/tvb/fct/',
      'http://r.jdshipin.com/qClQf',
      'http://218.13.139.26:9901/tsfile/live/1079_1.m3u8?key=txiptv&playlive=1&authid=0',
      'http://playtv-live.ifeng.com/live/06OLEGEGM4G_audio.m3u8',
    ]);
  });
});
