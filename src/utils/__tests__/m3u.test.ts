import { describe, expect, it } from 'vitest';
import type { LiveChannel } from '../../types/live';
import {
  cleanChannelName,
  isHlsStreamUrl,
  mergeLiveChannels,
  m3uEntryToChannel,
  parseM3U,
  translateChannelName,
  type LiveSourceConfig,
} from '../m3u';

const SAMPLE = `#EXTM3U
#EXTINF:-1 tvg-id="RTHK31.hk" tvg-logo="https://example.com/31.png" group-title="General",RTHK 31 (1080p)
https://example.com/rthk31/index.m3u8
#EXTINF:-1 group-title="News",TVB News [Geo-blocked]
#EXTVLCOPT:http-user-agent=Mozilla/5.0
https://example.com/tvb-news/index.m3u8
#EXTINF:-1,YouTube Live
https://www.youtube.com/watch?v=abc
#EXTINF:-1,MP4 频道
https://example.com/video.mp4
`;

describe('isHlsStreamUrl', () => {
  it('只接受 HTTP(S) 的 HLS/TS 流', () => {
    expect(isHlsStreamUrl('https://a.com/live/index.m3u8?token=1')).toBe(true);
    expect(isHlsStreamUrl('http://a.com/live/1.ts')).toBe(true);
    expect(isHlsStreamUrl('https://a.com/video.mp4')).toBe(false);
    expect(isHlsStreamUrl('https://www.youtube.com/watch?v=abc')).toBe(false);
    expect(isHlsStreamUrl('/relative/index.m3u8')).toBe(false);
  });
});

describe('cleanChannelName', () => {
  it('去掉画质与状态标注', () => {
    expect(cleanChannelName('CTS (1080p) [Geo-blocked]')).toBe('CTS');
    expect(cleanChannelName('  Phoenix  HD  ')).toBe('Phoenix HD');
  });
});

describe('parseM3U', () => {
  it('解析标准 #EXTINF 并过滤非 HLS 与地域限制源', () => {
    const entries = parseM3U(SAMPLE);
    // TVB News 标记 [Geo-blocked]，境外必然无法播放，应被剔除
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      name: 'RTHK 31',
      url: 'https://example.com/rthk31/index.m3u8',
      logo: 'https://example.com/31.png',
      group: 'General',
    });
  });

  it('空文本或无 EXTINF 时返回空数组', () => {
    expect(parseM3U('')).toEqual([]);
    expect(parseM3U('#EXTM3U\nhttps://a.com/1.m3u8')).toEqual([]);
  });

  it('兼容 CRLF 换行', () => {
    const entries = parseM3U(SAMPLE.replace(/\n/g, '\r\n'));
    expect(entries).toHaveLength(1);
  });

  it('属性值内含逗号时仍能正确提取台名', () => {
    const text = `#EXTM3U
#EXTINF:-1 tvg-id="LotusTV.mo" tvg-logo="https://example.com/lotus.png" http-user-agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36" group-title="General",Lotus TV (720p)
https://example.com/lotus/index.m3u8
`;
    const entries = parseM3U(text);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('Lotus TV');
    expect(entries[0].group).toBe('General');
  });
});

describe('translateChannelName', () => {
  it('常见港澳台英文台名翻译为中文', () => {
    expect(translateChannelName('RTHK TV 31')).toBe('港台电视31');
    expect(translateChannelName('Jade')).toBe('翡翠台');
    expect(translateChannelName('CTS')).toBe('华视主频');
    expect(translateChannelName('TVBS-Asia')).toBe('TVBS Asia');
    expect(translateChannelName('TDM Ou Mun')).toBe('澳视澳门台');
    expect(translateChannelName('Lotus TV')).toBe('莲花卫视');
  });

  it('未收录台名保持原文', () => {
    expect(translateChannelName('Some Unknown TV')).toBe('Some Unknown TV');
  });
});

describe('m3uEntryToChannel', () => {
  const source: LiveSourceConfig = {
    id: 'iptvorg-hk',
    label: '香港',
    type: 'm3u',
  };

  it('统一归入备用源分类，台名转中文并保留来源', () => {
    const news = m3uEntryToChannel(
      { name: 'TVB News', url: 'https://a.com/1.m3u8' },
      source,
      100001
    );
    expect(news.category).toBe('备用源');
    expect(news.name).toBe('无线新闻台');
    expect(news.sourceId).toBe('iptvorg-hk');
    expect(news.sourceLabel).toBe('香港');
    expect(news.intro).toContain('香港');

    const general = m3uEntryToChannel(
      { name: 'RTHK TV 31', url: 'https://a.com/2.m3u8', group: 'General' },
      source,
      100002
    );
    expect(general.category).toBe('备用源');
    expect(general.name).toBe('港台电视31');
    expect(general.id).toBe(100002);
  });
});

const BACKUP_SOURCE: LiveSourceConfig = {
  id: 'iptvorg-hk',
  label: '香港',
  type: 'm3u',
};

describe('mergeLiveChannels', () => {
  const primary: LiveChannel[] = [
    { id: 1, name: '凤凰卫视', logo: '', category: '港澳台', playUrl: 'https://hd.rip/1.m3u8', sourceId: 'hdrip', sourceLabel: 'hd.rip' },
    { id: 2, name: 'CCTV-5', logo: '', category: '体育赛事', playUrl: 'https://hd.rip/2.m3u8', sourceId: 'hdrip', sourceLabel: 'hd.rip' },
  ];
  const backup: LiveChannel[] = [
    { id: 100001, name: '凤凰卫视', logo: '', category: '备用源', playUrl: 'https://iptv/1.m3u8', sourceId: 'iptvorg-hk', sourceLabel: '香港' },
    { id: 100002, name: '港台电视31', logo: '', category: '备用源', playUrl: 'https://iptv/2.m3u8', sourceId: 'iptvorg-hk', sourceLabel: '香港' },
  ];

  it('主源优先，同名源挂为容灾直链，备源独有频道追加', () => {
    const merged = mergeLiveChannels(primary, [{ source: BACKUP_SOURCE, channels: backup }]);
    expect(merged).toHaveLength(3);
    expect(merged[0].name).toBe('凤凰卫视');
    expect(merged[0].sourceId).toBe('hdrip');
    expect(merged[0].backupUrls).toEqual(['https://iptv/1.m3u8']);
    expect(merged[1].name).toBe('CCTV-5');
    expect(merged[1].backupUrls).toEqual([]);
    expect(merged[2].name).toBe('港台电视31');
    expect(merged[2].category).toBe('备用源');
    expect(merged[2].sourceId).toBe('iptvorg-hk');
  });

  it('主源为空时仍可只用备源', () => {
    const merged = mergeLiveChannels([], [{ source: BACKUP_SOURCE, channels: backup }]);
    expect(merged).toHaveLength(2);
    expect(merged.every(c => c.sourceId === 'iptvorg-hk')).toBe(true);
  });
});
