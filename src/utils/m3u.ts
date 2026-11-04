import type { LiveChannel, LiveCategory } from '../types/live';
import { detectCategory } from './live';
import { normalizeTitle } from './text';

/** M3U 播放列表条目（解析 #EXTINF 元数据 + 播放地址） */
export interface M3UEntry {
  name: string;
  url: string;
  logo?: string;
  group?: string;
}

/**
 * 判断是否为 HLS 流地址（.m3u8，允许携带查询参数）。
 * 过滤 mp4/YouTube 等无法走 Hls.js 管线的源。
 */
export function isHlsStreamUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  if (/youtube\.com|youtu\.be/i.test(url)) return false;
  const path = url.split('?')[0].split('#')[0];
  return /\.m3u8$/i.test(path) || /\.ts$/i.test(path);
}

/**
 * 解析 M3U/M3U8 播放列表文本。
 * 支持 `#EXTINF:-1 tvg-logo=".." group-title="..",频道名` 换行接 URL 的标准格式，
 * 兼容 CRLF 与多余空行。仅保留可播放的 HLS 流。
 */
export function parseM3U(text: string): M3UEntry[] {
  if (!text || !text.includes('#EXTINF')) return [];

  const lines = text.split(/\r?\n/);
  const result: M3UEntry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXTINF')) continue;

    // 名称在最后一个逗号之后（属性中不会出现裸逗号结尾）
    const commaIdx = line.indexOf(',');
    const meta = commaIdx >= 0 ? line.slice(0, commaIdx) : line;
    const name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
    if (!name) continue;

    const logoMatch = meta.match(/tvg-logo="([^"]*)"/);
    const groupMatch = meta.match(/group-title="([^"]*)"/);

    // 向下寻找紧随的 URL 行
    let url = '';
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j].trim();
      if (!next) continue;
      if (next.startsWith('#')) {
        // #EXTVLCOPT 等附属行，跳过后继续找 URL
        continue;
      }
      url = next;
      break;
    }

    if (!isHlsStreamUrl(url)) continue;

    result.push({
      name: cleanChannelName(name),
      url,
      logo: logoMatch ? logoMatch[1] : undefined,
      group: groupMatch ? groupMatch[1] : undefined,
    });
  }

  return result;
}

/** 去掉频道名里的画质/标注噪音，如 "CTS (1080p) [Geo-blocked]" → "CTS" */
export function cleanChannelName(raw: string): string {
  return raw
    .replace(/\((?:\d{3,4}[pi])\)/gi, '')      // (1080p) (576i)
    .replace(/\[(?:[^\]]{0,24})\]/g, '')        // [Geo-blocked] [Not 24/7]
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** 备用直播源配置 */
export interface LiveSourceConfig {
  id: string;
  label: string;
  type: 'hdrip' | 'm3u';
  url?: string;
  /** m3u 源的镜像地址（主地址超时后自动切换） */
  mirror?: string;
  /** 按地区归入的分类（作为关键词识别不出时的兜底） */
  region?: LiveCategory;
}

/** 内置备用源：仅港澳台（iptv-org 按国家分列表，天然不含大陆频道） */
export const BACKUP_LIVE_SOURCES: LiveSourceConfig[] = [
  {
    id: 'iptvorg-hk',
    label: '香港',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/hk.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/hk.m3u',
    region: '港澳台',
  },
  {
    id: 'iptvorg-tw',
    label: '台湾',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/tw.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/tw.m3u',
    region: '台湾精选',
  },
  {
    id: 'iptvorg-mo',
    label: '澳门',
    type: 'm3u',
    url: 'https://iptv-org.github.io/iptv/countries/mo.m3u',
    mirror: 'https://cdn.jsdelivr.net/gh/iptv-org/iptv@master/streams/mo.m3u',
    region: '港澳台',
  },
];

/**
 * 把 M3U 条目转换为直播频道模型。
 * 分类策略：先走关键词智能识别（含中英文台名），
 * 识别不出（默认影视综合）时按源地区归类。
 */
export function m3uEntryToChannel(
  entry: M3UEntry,
  source: LiveSourceConfig,
  id: number
): LiveChannel {
  const detected = detectCategory(entry.name, entry.group || '');
  const fallback = source.region || '影视综合';
  const category: LiveCategory = detected === '影视综合' ? fallback : detected;

  return {
    id,
    name: entry.name,
    logo: entry.logo || '',
    intro: entry.group ? `来自 ${source.label} 备用源` : `来自 ${source.label} 备用源`,
    category,
    playUrl: entry.url,
    sourceId: source.id,
    sourceLabel: source.label,
  };
}

/** 频道名归一化键（跨源去重用） */
export function channelKey(name: string): string {
  return normalizeTitle(name);
}

/**
 * 合并主源（hd.rip）与备用源频道：
 * - 主源优先，同名频道保留主源版本，并把备源地址挂为 backupUrls 供单频道容灾
 * - 备源独有的频道追加到列表尾部，各自携带来源标识
 */
export function mergeLiveChannels(
  primary: LiveChannel[],
  backups: { source: LiveSourceConfig; channels: LiveChannel[] }[]
): LiveChannel[] {
  const byKey = new Map<string, LiveChannel>();
  const order: string[] = [];

  for (const ch of primary) {
    const key = channelKey(ch.name);
    if (!key) continue;
    if (!byKey.has(key)) {
      byKey.set(key, { ...ch, backupUrls: [] });
      order.push(key);
    }
  }

  for (const { channels } of backups) {
    for (const ch of channels) {
      const key = channelKey(ch.name);
      if (!key) continue;
      const existing = byKey.get(key);
      if (existing) {
        // 主源同名频道：挂为容灾备份地址
        if (ch.playUrl && !(existing.backupUrls || []).includes(ch.playUrl)) {
          existing.backupUrls = [...(existing.backupUrls || []), ch.playUrl];
        }
      } else {
        byKey.set(key, { ...ch, backupUrls: [] });
        order.push(key);
      }
    }
  }

  return order.map(k => byKey.get(k)!);
}
