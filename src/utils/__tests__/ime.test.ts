import { describe, expect, it } from 'vitest';
import { IME_ENTER_GUARD_MS, isImeComposingKeyEvent, isImeConfirmEnter } from '../ime';

describe('isImeComposingKeyEvent', () => {
  it('识别 compositionstart 维护的组合状态', () => {
    expect(isImeComposingKeyEvent({ keyCode: 13 }, true)).toBe(true);
    expect(isImeComposingKeyEvent({ keyCode: 13 }, false)).toBe(false);
  });

  it('识别 isComposing 与安卓 keyCode 229', () => {
    expect(isImeComposingKeyEvent({ isComposing: true })).toBe(true);
    expect(isImeComposingKeyEvent({ keyCode: 229 })).toBe(true);
    expect(isImeComposingKeyEvent({ keyCode: 13, isComposing: false })).toBe(false);
    expect(isImeComposingKeyEvent(null)).toBe(false);
  });
});

describe('isImeConfirmEnter', () => {
  it('组合中的 Enter 属于输入法确认', () => {
    expect(
      isImeConfirmEnter(
        { isComposing: true, keyCode: 13 },
        { isComposing: false, compositionEndedAt: 0, now: 1000 }
      )
    ).toBe(true);
    expect(
      isImeConfirmEnter(
        { keyCode: 13 },
        { isComposing: true, compositionEndedAt: 0, now: 1000 }
      )
    ).toBe(true);
  });

  it('安卓在 compositionend 之后才派发的 Enter 也按输入法确认处理', () => {
    const event = { keyCode: 13, isComposing: false };
    expect(
      isImeConfirmEnter(event, {
        isComposing: false,
        compositionEndedAt: 1000,
        now: 1000 + IME_ENTER_GUARD_MS - 1,
      })
    ).toBe(true);
  });

  it('组合结束后超过保护期的 Enter 才是用户真正的搜索/提交', () => {
    const event = { keyCode: 13, isComposing: false };
    expect(
      isImeConfirmEnter(event, {
        isComposing: false,
        compositionEndedAt: 1000,
        now: 1000 + IME_ENTER_GUARD_MS + 1,
      })
    ).toBe(false);
    // 从未发生过组合输入：正常响应 Enter
    expect(
      isImeConfirmEnter(event, { isComposing: false, compositionEndedAt: 0, now: 5000 })
    ).toBe(false);
  });
});
