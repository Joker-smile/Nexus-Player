import type { VideoDetail, VideoSourceLine } from '../types/video';
import { normalizeTitle } from './text';

/**
 * 还原 MacCMS 接口常见的 JSON 转义斜杠（https:\/\/host\/a.m3u8）。
 * 部分采集站会把整段 play_url 二次转义，直接播放会得到非法 URL。
 */
export function normalizePlayUrl(url: string): string {
  return (url || '').replace(/\\\//g, '/').trim();
}

/** 是否为可直接交给 HLS / 原生播放器的媒体直链（m3u8 / mp4 / flv / ts） */
export function isDirectVideoUrl(url: string): boolean {
  if (!url) return false;
  return /\.(m3u8|mp4|flv|ts)(?:[?#]|$)/i.test(normalizePlayUrl(url));
}

/**
 * 剥离本地 Electron 代理（127.0.0.1:PORT/live?url=...）或 Vite 开发代理（/api/proxy?url=...）包装，
 * 还原真实上游媒体 URL 以准确识别流格式。
 */
export function unwrapStreamProxyUrl(url: string): string {
  const normalized = normalizePlayUrl(url);
  if (!normalized) return '';
  try {
    const parsed = new URL(normalized, 'http://localhost');
    const nestedUrl = parsed.searchParams.get('url');
    if (nestedUrl && /^https?:\/\//i.test(nestedUrl)) {
      return nestedUrl;
    }
    if (parsed.pathname.startsWith('/api/proxy/http/')) {
      return `http://${parsed.pathname.slice('/api/proxy/http/'.length)}${parsed.search}`;
    }
    if (parsed.pathname.startsWith('/api/proxy/https/')) {
      return `https://${parsed.pathname.slice('/api/proxy/https/'.length)}${parsed.search}`;
    }
  } catch {
    // 非法 URL 保持原样回退检测
  }
  return normalized;
}

/**
 * 判断地址是否应走 HLS (Hls.js / 原生 m3u8) 管线：
 * - 先剥离 Electron / Dev 本地代理外衣再匹配 `.m3u8`；
 * - 直播频道默认视作 HLS 流（除非显式为 mp4/webm/flv/mkv/mov 直链）。
 */
export function isHlsStreamUrl(url: string, isLive: boolean = false): boolean {
  const unwrapped = unwrapStreamProxyUrl(url);
  if (!unwrapped) return false;
  if (/\.m3u8(?:[?#]|$)/i.test(unwrapped)) return true;
  if (isLive) {
    return !/\.(?:mp4|webm|ogg|flv|mkv|mov)(?:[?#]|$)/i.test(unwrapped);
  }
  return false;
}

/**
 * 选择默认线路：优先第一条带直链的线路。
 * 量子/光速/非凡等采集站现在会同时下发「网页播放页」和「m3u8 直链」两条线路，
 * 老逻辑固定选第 2 条，遇到线路顺序变化就会选到 HTML 页导致“无法播放”。
 */
export function findPreferredLineIndex(lines: VideoSourceLine[] | undefined): number {
  if (!lines || lines.length === 0) return 0;
  const directIdx = lines.findIndex(line =>
    (line.episodes || []).some(ep => isDirectVideoUrl(ep.url))
  );
  return directIdx >= 0 ? directIdx : 0;
}

/**
 * 查找下一条尚未尝试且包含可播放直链的备用线路索引。
 * 优先匹配包含同名/同集号直链且 URL 不同的线路；全部尝试完毕时返回 -1（避免死循环）。
 */
export function findNextPlayableLineIndex(
  lines: VideoSourceLine[] | undefined,
  currentIdx: number,
  triedIndices: Set<number>,
  currentEpisodeName: string = '',
  failedUrls?: Set<string>
): number {
  if (!lines || lines.length === 0) return -1;

  const currentNumStr = currentEpisodeName.replace(/[^0-9]/g, '');
  const currentNum = currentNumStr ? parseInt(currentNumStr, 10) : NaN;

  const resolveLineTargetUrl = (line: VideoSourceLine): string => {
    const eps = line.episodes || [];
    if (eps.length === 0) return '';
    if (currentEpisodeName) {
      const exact = eps.find(e => e.name === currentEpisodeName);
      if (exact) return exact.url;
      if (!Number.isNaN(currentNum)) {
        const byNum = eps.find(e => {
          const numStr = e.name.replace(/[^0-9]/g, '');
          return numStr ? parseInt(numStr, 10) === currentNum : false;
        });
        if (byNum) return byNum.url;
      }
    }
    const firstDirect = eps.find(e => isDirectVideoUrl(e.url));
    return firstDirect ? firstDirect.url : eps[0].url;
  };

  let fallbackCandidate = -1;
  for (let step = 1; step <= lines.length; step++) {
    const candidate = (currentIdx + step) % lines.length;
    if (candidate === currentIdx || triedIndices.has(candidate)) continue;
    const targetUrl = resolveLineTargetUrl(lines[candidate]);
    if (!isDirectVideoUrl(targetUrl)) continue;
    if (failedUrls && failedUrls.has(normalizePlayUrl(targetUrl))) {
      if (fallbackCandidate === -1) fallbackCandidate = candidate;
      continue;
    }
    return candidate;
  }

  return fallbackCandidate;
}

/**
 * 统计线路所属的“源分组”数量（如 量子专线 / 光速专线 / 非凡专线）。
 * 同一采集站会下发多条线路（网页页 + 直链），不能据此认为已经拿到多源备份。
 */
export function countDistinctSourceGroups(lines: VideoSourceLine[] | undefined): number {
  if (!lines || lines.length === 0) return 0;
  const groups = new Set<string>();
  lines.forEach(line => {
    const base = (line.sourceName || '')
      .replace(/^[^\p{L}\p{N}]+/u, '') // 去掉 💎 / ✨ 等图标前缀（保留 360 这类数字开头的源名）
      .replace(/\s*\d{1,2}\s*$/, '')   // 去掉结尾的线路序号
      .trim();
    groups.add(base || line.sourceName || '');
  });
  return groups.size;
}

const SOURCE_NAME_MAP: Record<string, string> = {
  'lzm3u8': '量子专线',
  'liangzi': '量子专线',
  'gsm3u8': '光速专线',
  'gsyun': '光速专线',
  'ffm3u8': '非凡专线',
  'feifan': '非凡专线',
  '360zy': '360专线',
  'hyyun': '虎牙专线',
  'hym3u8': '虎牙专线',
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
export function parsePlayLines(playUrl: string, fromStr: string): VideoSourceLine[] {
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
    if (baseName.includes('360')) icon = '🎬';
    if (baseName.includes('虎牙')) icon = '🔥';

    const finalName = `${icon} ${baseName} ${String(count).padStart(2, '0')}`;

    const episodes: VideoSourceLine['episodes'] = [];
    urlGroup.split('#').forEach(epRaw => {
      const parts = epRaw.split('$');
      if (parts.length >= 2) {
        const name = parts[0].trim();
        const url = normalizePlayUrl(parts[1]);
        if (url.startsWith('http')) {
          episodes.push({ name, url });
        }
      }
    });

    if (episodes.length > 0) {
      result.push({ sourceName: finalName, episodes });
    }
  });

  // 同一部影片同时下发「网页播放页」和直链时，网页播放页无法直接交给播放器，
  // 留着只会让用户切到一条必然失败的线路，这里直接过滤掉。
  const hasDirectLine = result.some(line => line.episodes.some(ep => isDirectVideoUrl(ep.url)));
  if (hasDirectLine) {
    const playable = result.filter(line =>
      !line.episodes.every(ep => /\/(?:share|play)\//i.test(ep.url))
    );
    if (playable.length > 0) return playable;
  }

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
