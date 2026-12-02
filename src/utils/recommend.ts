import type { VideoDetail } from '../types/video';

const BROAD_CATEGORY_PATTERNS: RegExp[] = [
  /剧|连续|国产|港|台|欧美|日|韩|泰|海外/,
  /电影|动作|喜剧|爱情|科幻|恐怖|剧情|战争|悬疑|惊悚|犯罪|片$/,
  /动漫|动画|番剧|里番/,
  /综艺|真人秀|脱口秀/,
  /纪录/,
];

function getBroadCategoryIndex(typeText: string): number {
  return BROAD_CATEGORY_PATTERNS.findIndex((re) => re.test(typeText || ''));
}

/**
 * 从当前片库中筛选同类相关推荐（排除正在播放的影片）。
 * 优先匹配同细分类型与地区，其次同大类，最后按片库原有顺序补齐至指定数量。
 */
export function getRelatedVideos(
  currentVideo: VideoDetail | null,
  catalog: VideoDetail[],
  limit: number = 10
): VideoDetail[] {
  if (!currentVideo || !Array.isArray(catalog) || catalog.length === 0 || limit <= 0) {
    return [];
  }

  const currentBroadIdx = getBroadCategoryIndex(currentVideo.type);
  const currentType = (currentVideo.type || '').trim();
  const currentArea = (currentVideo.area || '').trim();
  const seenIds = new Set<string>([currentVideo.id]);

  const scored: { video: VideoDetail; score: number; order: number }[] = [];

  catalog.forEach((item, index) => {
    if (!item || seenIds.has(item.id)) return;
    seenIds.add(item.id);

    let score = 0;
    const itemType = (item.type || '').trim();
    const itemArea = (item.area || '').trim();

    if (currentType && itemType === currentType) {
      score += 4;
    } else if (currentBroadIdx !== -1 && getBroadCategoryIndex(itemType) === currentBroadIdx) {
      score += 2;
    }

    if (currentArea && itemArea && (itemArea === currentArea || itemArea.includes(currentArea) || currentArea.includes(itemArea))) {
      score += 1;
    }

    // 港台/大陆华语剧在缺少完全同标签时适度加权，贴近国内视频 App 推荐习惯
    if (score === 2 && /港|台|国产/.test(currentType) && /港|台|国产/.test(itemType)) {
      score += 1;
    }

    scored.push({ video: item, score, order: index });
  });

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.order - b.order));
  return scored.slice(0, limit).map((entry) => entry.video);
}

/** 规范化记录的滚动位置，保证仅保存非负整数像素值 */
export function clampScrollTop(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}
