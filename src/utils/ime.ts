/**
 * 输入法（IME）组合输入相关的按键判定。
 *
 * 背景：安卓 WebView 上用中文输入法打字时，输入法「确认候选词」会产生 keydown 事件
 * （常见 keyCode 229 / isComposing=true；部分输入法在 compositionend 之后才派发 Enter，
 * 此时 isComposing 已经是 false）。如果页面把这个 Enter 当成「用户要搜索」，
 * 就会 blur 输入框并把输入法尚未提交的文字清掉，表现为「输入的文字自己消失」。
 */

export const IME_ENTER_GUARD_MS = 150;

export interface ImeKeyEventLike {
  isComposing?: boolean;
  keyCode?: number;
}

/**
 * 按键是否仍处于输入法组合阶段（拼音候选未提交）。
 */
export function isImeComposingKeyEvent(
  event: ImeKeyEventLike | null | undefined,
  isComposing: boolean = false
): boolean {
  if (isComposing) return true;
  if (!event) return false;
  return event.isComposing === true || event.keyCode === 229;
}

/**
 * Enter 是否只是输入法「确认候选词」，而不是用户真正要提交搜索。
 * @param isComposing 通过 compositionstart / compositionend 维护的组合状态
 * @param compositionEndedAt 最近一次 compositionend 的时间戳（0 表示从未发生）
 */
export function isImeConfirmEnter(
  event: ImeKeyEventLike | null | undefined,
  options: {
    isComposing: boolean;
    compositionEndedAt: number;
    now?: number;
    guardMs?: number;
  }
): boolean {
  if (isImeComposingKeyEvent(event, options.isComposing)) return true;
  if (!options.compositionEndedAt) return false;
  const now = options.now ?? Date.now();
  return now - options.compositionEndedAt < (options.guardMs ?? IME_ENTER_GUARD_MS);
}
