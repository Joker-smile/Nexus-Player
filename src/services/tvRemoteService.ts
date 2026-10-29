import { ref } from 'vue';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

export type TvAction = 
  | 'UP' 
  | 'DOWN' 
  | 'LEFT' 
  | 'RIGHT' 
  | 'OK' 
  | 'BACK' 
  | 'MENU' 
  | 'PLAY_PAUSE'
  | 'NUM';

export interface TvKeyEvent {
  action: TvAction;
  num?: number;
  rawEvent?: KeyboardEvent;
}

type TvKeyHandler = (event: TvKeyEvent) => boolean | void;

export class TvRemoteService {
  private static handlers: TvKeyHandler[] = [];
  private static isInitialized = false;
  private static backButtonListener: any = null;

  public static isTvMode = ref(true); // 默认电视专版开启 TV 遥控模式

  /**
   * 初始化全局按键监听与 Android 返回键拦截
   */
  public static init() {
    if (this.isInitialized) return;
    this.isInitialized = true;

    window.addEventListener('keydown', this.handleKeyDown, { capture: true });

    // 拦截 Android 原生物理返回键 (遥控器返回键)
    if (Capacitor.isNativePlatform()) {
      try {
        this.backButtonListener = CapApp.addListener('backButton', () => {
          this.dispatch({ action: 'BACK' });
        });
      } catch (err) {
        console.warn('[TvRemoteService] 注册原生返回键异常:', err);
      }
    }

    console.log('[TvRemoteService] TV 遥控器状态机与空间按键系统初始化就绪');
  }

  /**
   * 注册按键拦截监听
   */
  public static onKey(handler: TvKeyHandler): () => void {
    this.handlers.push(handler);
    return () => {
      const idx = this.handlers.indexOf(handler);
      if (idx !== -1) {
        this.handlers.splice(idx, 1);
      }
    };
  }

  /**
   * 分发 TV 动作给订阅者 (栈顶优先，若处理者返回 true 则阻断冒泡)
   */
  public static dispatch(event: TvKeyEvent): boolean {
    for (let i = this.handlers.length - 1; i >= 0; i--) {
      const consumed = this.handlers[i](event);
      if (consumed) {
        return true;
      }
    }
    return false;
  }

  /**
   * 全局键盘/遥控器 KeyDown 统一处理器
   */
  private static handleKeyDown = (e: KeyboardEvent) => {
    // 如果当前焦点位于文本输入框，则允许原生打字，不拦截
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
      if (e.key === 'Escape') {
        (activeEl as HTMLElement).blur();
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    let action: TvAction | null = null;
    let numVal: number | undefined = undefined;

    const key = e.key;
    const keyCode = e.keyCode || e.which;

    switch (key) {
      case 'ArrowUp':
      case 'Up':
        action = 'UP';
        break;
      case 'ArrowDown':
      case 'Down':
        action = 'DOWN';
        break;
      case 'ArrowLeft':
      case 'Left':
        action = 'LEFT';
        break;
      case 'ArrowRight':
      case 'Right':
        action = 'RIGHT';
        break;
      case 'Enter':
      case 'Select':
      case 'Ok':
        action = 'OK';
        break;
      case 'Escape':
      case 'Backspace':
      case 'GoBack':
        action = 'BACK';
        break;
      case 'ContextMenu':
      case 'Menu':
        action = 'MENU';
        break;
      case 'MediaPlayPause':
      case ' ':
        action = 'PLAY_PAUSE';
        break;
      default:
        // 数字键 0-9
        if (/^[0-9]$/.test(key) || (keyCode >= 48 && keyCode <= 57) || (keyCode >= 96 && keyCode <= 105)) {
          action = 'NUM';
          numVal = parseInt(key, 10);
          if (isNaN(numVal)) {
            numVal = keyCode >= 96 ? keyCode - 96 : keyCode - 48;
          }
        }
        break;
    }

    // Android 遥控特定物理键码补全兜底
    if (!action) {
      if (keyCode === 19) action = 'UP';           // KEYCODE_DPAD_UP
      else if (keyCode === 20) action = 'DOWN';    // KEYCODE_DPAD_DOWN
      else if (keyCode === 21) action = 'LEFT';    // KEYCODE_DPAD_LEFT
      else if (keyCode === 22) action = 'RIGHT';   // KEYCODE_DPAD_RIGHT
      else if (keyCode === 23 || keyCode === 66) action = 'OK'; // KEYCODE_DPAD_CENTER / ENTER
      else if (keyCode === 4) action = 'BACK';      // KEYCODE_BACK
      else if (keyCode === 82) action = 'MENU';     // KEYCODE_MENU
    }

    if (action) {
      const handled = this.dispatch({
        action,
        num: numVal,
        rawEvent: e,
      });

      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  };

  /**
   * 优雅销毁
   */
  public static destroy() {
    window.removeEventListener('keydown', this.handleKeyDown, { capture: true });
    if (this.backButtonListener) {
      this.backButtonListener.remove();
      this.backButtonListener = null;
    }
    this.handlers = [];
    this.isInitialized = false;
  }
}
