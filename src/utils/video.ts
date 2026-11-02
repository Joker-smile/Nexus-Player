import type { VideoDetail, VideoSourceLine } from '../types/video';
import { normalizeTitle } from './text';

const SOURCE_NAME_MAP: Record<string, string> = {
  'lzm3u8': '量子专线',
  'liangzi': '量子专线',
  'gsm3u8': '光速专线',
  'gsyun': '光速专线',
  'ffm3u8': '非凡专线',
  'feifan': '非凡专线',
  'bfm3u8': '暴风专线',
  'hnm3u8': '红牛专线',
  'kuaikua': '快快专线',
  'wjm3u8': '无尽专线',
  'snm3u8': '索尼专线',
  'zuidam3u8': '最大专线',
};

/**
 * 解析 MacCMS 的 vod_play_from / vod_play_url 多线路结构。
 * 格式示例：from = "lzm3u8$$$gsm3u8"，url = "第01集$url#第02集$url$$$第01集$url"
 */
export function parsePlayLines(playUrl: string, fromStr: string, parserUrl?: string): VideoSourceLine[] {
  if (!playUrl) return [];

  const lineSources = (fromStr || '').split('$$$');
  const lineUrls = playUrl.split('$$$');
  const result: VideoSourceLine[] = [];
  const countMap: Record<string, number> = {};

  lineUrls.forEach((urlGroup, idx) => {
    const rawName = (lineSources[idx] || `线路${idx + 1}`).trim().toLowerCase();

    let baseName = '';
    for (const [key, label] of Object.entries(SOURCE_NAME_MAP)) {
      if (rawName.includes(key)) {
        baseName = label;
        break;
      }
    }

    if (!baseName) {
      if (rawName) {
        baseName = rawName.toUpperCase().replace(/M3U8/g, '').trim() + '专线';
      } else {
        baseName = '极速专线';
      }
    }

    countMap[baseName] = (countMap[baseName] || 0) + 1;
    const count = countMap[baseName];

    let icon = '💎';
    if (baseName.includes('光速')) icon = '✨';
    if (baseName.includes('非凡')) icon = '⚡';
    if (baseName.includes('暴风')) icon = '🌀';
    if (baseName.includes('红牛')) icon = '🐂';

    const finalName = `${icon} ${baseName} ${String(count).padStart(2, '0')}`;

    const episodes: VideoSourceLine['episodes'] = [];
    urlGroup.split('#').forEach(epRaw => {
      const parts = epRaw.split('$');
      if (parts.length >= 2) {
        const name = parts[0].trim();
        const url = parts[1].trim();
        if (url.startsWith('http')) {
          episodes.push({ name, url });
        }
      }
    });

    if (episodes.length > 0) {
      result.push({ sourceName: finalName, episodes, parserUrl });
    }
  });

  return result;
}

/**
 * 按归一化标题去重（保留首次出现的对象）。
 */
export function dedupeVideos(list: VideoDetail[]): VideoDetail[] {
  const map = new Map<string, VideoDetail>();
  list.forEach(item => {
    if (!item || !item.title) return;
    const key = normalizeTitle(item.title);
    if (key && !map.has(key)) {
      map.set(key, item);
    }
  });
  return Array.from(map.values());
}

/**
 * 聚合多源线路并去重。历史记录构造的 dummy 对象会被真实数据补全。
 */
export function mergeVideoLists(...lists: VideoDetail[][]): VideoDetail[] {
  const map = new Map<string, VideoDetail>();

  lists.flat().forEach(item => {
    if (!item || !item.title) return;
    const key = normalizeTitle(item.title);

    if (!map.has(key)) {
      // 深拷贝线路数组，防止污染原始对象
      map.set(key, { ...item, lines: item.lines ? [...item.lines] : [] });
    } else {
      const existing = map.get(key)!;

      // 历史记录 dummy 对象或信息缺失时，用新数据补全
      if (!existing.desc || existing.desc === '从观看历史中恢复播放' || existing.desc === '暂无详细简介') {
        existing.desc = item.desc || existing.desc;
        existing.year = item.year || existing.year;
        existing.area = item.area || existing.area;
        existing.actor = item.actor || existing.actor;
        existing.director = item.director || existing.director;
        existing.cover = item.cover || existing.cover;
        existing.remarks = item.remarks || existing.remarks;
      }

      (item.lines || []).forEach(newLine => {
        const existingLineIdx = existing.lines.findIndex(l => l.sourceName === newLine.sourceName);
        if (existingLineIdx === -1) {
          existing.lines.push(newLine);
        } else if (newLine.episodes.length > existing.lines[existingLineIdx].episodes.length) {
          // 同名线路的新数据包含更多集数时覆盖
          existing.lines[existingLineIdx] = newLine;
        }
      });
    }
  });

  return Array.from(map.values());
}
