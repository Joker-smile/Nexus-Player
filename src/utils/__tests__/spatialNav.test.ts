import { describe, expect, it } from 'vitest';
import { findNextSpatialElement, findNextSpatialElementRowAware } from '../spatialNav';

function mockBox(id: string, left: number, top: number, width = 80, height = 36): HTMLElement {
  const el = {
    id,
    getBoundingClientRect: () => ({
      left,
      top,
      right: left + width,
      bottom: top + height,
      width,
      height,
      x: left,
      y: top,
      toJSON: () => ({}),
    }),
  };
  return el as unknown as HTMLElement;
}

describe('findNextSpatialElement', () => {
  it('picks the nearest aligned element in each cardinal direction', () => {
    const topLeft = mockBox('top-left', 20, 20);
    const topRight = mockBox('top-right', 200, 20);
    const bottomLeft = mockBox('bottom-left', 20, 120);
    const bottomRight = mockBox('bottom-right', 200, 120);
    const all = [topLeft, topRight, bottomLeft, bottomRight];

    expect(findNextSpatialElement(topLeft, all, 'RIGHT')?.id).toBe('top-right');
    expect(findNextSpatialElement(topLeft, all, 'DOWN')?.id).toBe('bottom-left');
    expect(findNextSpatialElement(bottomRight, all, 'LEFT')?.id).toBe('bottom-left');
    expect(findNextSpatialElement(bottomRight, all, 'UP')?.id).toBe('top-right');
  });

  it('returns null when no element exists in the requested direction', () => {
    const a = mockBox('a', 20, 20);
    const b = mockBox('b', 140, 20);
    expect(findNextSpatialElement(a, [a, b], 'UP')).toBeNull();
    expect(findNextSpatialElement(a, [a, b], 'LEFT')).toBeNull();
  });

  it('picks first candidate on DOWN/RIGHT and last on UP/LEFT when current is null', () => {
    const a = mockBox('a', 20, 20);
    const b = mockBox('b', 140, 20);
    expect(findNextSpatialElement(null, [a, b], 'DOWN')?.id).toBe('a');
    expect(findNextSpatialElement(null, [a, b], 'UP')?.id).toBe('b');
  });
});

describe('findNextSpatialElementRowAware', () => {
  // 场景：播放器底部控制条与上方悬浮 HUD 两行按钮垂直间距很近。
  // 通用算法会被斜上方按钮截胡；同行优先算法应先在同一行内移动。
  const rowA = [mockBox('a1', 20, 100), mockBox('a2', 200, 100), mockBox('a3', 380, 100)];
  const rowB = [mockBox('b1', 30, 140), mockBox('b2', 210, 140)];

  it('同一行内横向移动只落在同行按钮上', () => {
    expect(findNextSpatialElementRowAware(rowA[0], [...rowA, ...rowB], 'RIGHT')?.id).toBe('a2');
    expect(findNextSpatialElementRowAware(rowA[2], [...rowA, ...rowB], 'LEFT')?.id).toBe('a2');
  });

  it('同行没有候选时返回 null（换行交给上下键）', () => {
    expect(findNextSpatialElementRowAware(rowA[2], [...rowA, ...rowB], 'RIGHT')).toBeNull();
    expect(findNextSpatialElementRowAware(rowA[0], [...rowA, ...rowB], 'LEFT')).toBeNull();
  });

  it('垂直方向与入口 fallback 交给通用空间算法', () => {
    expect(findNextSpatialElementRowAware(rowA[0], [...rowA, ...rowB], 'DOWN')?.id).toBe('b1');
    expect(findNextSpatialElementRowAware(null, [...rowA, ...rowB], 'RIGHT')?.id).toBe('a1');
    // null 入口的 fallback 与通用算法一致：LEFT/UP 取候选数组末位，RIGHT/DOWN 取首位
    expect(findNextSpatialElementRowAware(null, [...rowA, ...rowB], 'LEFT')?.id).toBe('b2');
  });
});
