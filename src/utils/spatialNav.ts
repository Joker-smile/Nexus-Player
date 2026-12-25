export type NavDirection = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export function isElementInteractable(el: HTMLElement): boolean {
  if (!el || !el.getClientRects().length) return false;
  if ((el as HTMLButtonElement).disabled) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && style.pointerEvents !== 'none';
}

export function collectVisibleFocusables(
  root: ParentNode | null | undefined,
  selector: string = 'button:not([disabled]), [role="button"], .video-card, .continue-card, [tabindex]:not([tabindex="-1"])'
): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(isElementInteractable);
}

/**
 * 基于元素在视口中的矩形坐标，沿指定方向查找最近的下一个可聚焦元素。
 * 优先匹配同轴对齐的元素（主轴距离 + 2.2 × 垂直偏差最小）。
 */
export function findNextSpatialElement(
  current: HTMLElement | null,
  candidates: HTMLElement[],
  direction: NavDirection
): HTMLElement | null {
  if (!candidates.length) return null;
  if (!current || !candidates.includes(current)) {
    return direction === 'UP' || direction === 'LEFT'
      ? candidates[candidates.length - 1]
      : candidates[0];
  }
  const curRect = current.getBoundingClientRect();
  const curCx = curRect.left + curRect.width / 2;
  const curCy = curRect.top + curRect.height / 2;

  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    if (cand === current) continue;
    const rect = cand.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let primaryDist = 0;
    let perpDist = 0;

    if (direction === 'RIGHT') {
      if (cx <= curCx + 2) continue;
      primaryDist = cx - curCx;
      perpDist = Math.abs(cy - curCy);
    } else if (direction === 'LEFT') {
      if (cx >= curCx - 2) continue;
      primaryDist = curCx - cx;
      perpDist = Math.abs(cy - curCy);
    } else if (direction === 'DOWN') {
      if (cy <= curCy + 2) continue;
      primaryDist = cy - curCy;
      perpDist = Math.abs(cx - curCx);
    } else {
      if (cy >= curCy - 2) continue;
      primaryDist = curCy - cy;
      perpDist = Math.abs(cx - curCx);
    }

    const score = primaryDist + perpDist * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }

  return best;
}

/**
 * 「同行优先」的空间导航：横向移动时先限制在垂直间距 ±tolerance 的同一行内找最近目标，
 * 同行没有候选时返回 null（保持原地），换行交给上下方向键完成。
 * 解决播放器底部控制条（art-controls）与上方悬浮 HUD 两行按钮垂直间距很近时，
 * 通用算法被斜上方按钮「截胡」，导致部分同行按钮永远无法到达的问题。
 */
export function findNextSpatialElementRowAware(
  current: HTMLElement | null,
  candidates: HTMLElement[],
  direction: NavDirection,
  rowTolerance = 28
): HTMLElement | null {
  if (!candidates.length) return null;
  if (direction !== 'LEFT' && direction !== 'RIGHT') {
    return findNextSpatialElement(current, candidates, direction);
  }
  if (!current || !candidates.includes(current)) {
    return findNextSpatialElement(current, candidates, direction);
  }

  const curRect = current.getBoundingClientRect();
  const curCx = curRect.left + curRect.width / 2;
  const curCy = curRect.top + curRect.height / 2;

  let best: HTMLElement | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const cand of candidates) {
    if (cand === current) continue;
    const rect = cand.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (Math.abs(cy - curCy) > rowTolerance) continue;
    if (direction === 'RIGHT' ? cx <= curCx + 2 : cx >= curCx - 2) continue;
    const dist = Math.abs(cx - curCx);
    if (dist < bestDist) {
      bestDist = dist;
      best = cand;
    }
  }
  return best;
}
