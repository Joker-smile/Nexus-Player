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
  | 'CHANNEL_UP'
  | 'CHANNEL_DOWN'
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

  /**
   * 是否为电视设备（Android TV / 电视盒子）。结果缓存，判定策略：
   * 1) UA 命中 TV 关键词 → TV；
   * 2) 具备触摸能力（触摸点 / ontouchstart）→ 手机/平板；
   * 3) 无触摸但有鼠标指针（pointer:fine，桌面浏览器/模拟器）→ 非 TV；
   * 4) 既无触摸也无任何指针（TV WebView 典型特征）→ TV。
   * 仅原生端生效，桌面 Electron 与浏览器不受影响。
   */
  private static tvDeviceCache: boolean | null = null;

  public static isTvDevice(): boolean {
    if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) return false;
    if (this.tvDeviceCache !== null) return this.tvDeviceCache;

    let result = false;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
    if (/(Android TV|GoogleTV|Google TV|BRAVIA|AFT[A-Z0-9]|NVIDIA SHIELD|SHIELD Android TV|MiBOX|Mi TV|MIBOX|Leanback|TV Box)/i.test(ua)) {
      result = true;
    } else {
      const hasTouch =
        (typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0) > 0 ||
        ('ontouchstart' in window);
      if (!hasTouch) {
        try {
          const coarse = window.matchMedia('(pointer: coarse)').matches;
          const fine = window.matchMedia('(pointer: fine)').matches;
          // 无触摸且没有任何指针输入（TV WebView 典型特征）才判为 TV；
          // 模拟器等带鼠标（pointer:fine）的环境保持普通手机界面
          result = !coarse && !fine;
        } catch (e) {
          result = false;
        }
      }
    }
    this.tvDeviceCache = result;
    return result;
  }

  /**
   * 初始化全局按键监听与 Android 返回键拦截
   */
  public static init() {
    if (this.isInitialized) return;
    this.isInitialized = true;

    window.addEventListener('keydown', this.handleKeyDown, { capture: true });

    // 拦截 Android 原生物理返回键 (仅电视/盒子遥控器走 TV 状态机；手机/平板由 handleMobileBack 统一处理，避免双重触发)
    if (Capacitor.isNativePlatform() && this.isTvDevice()) {
      try {
        void CapApp.addListener('backButton', () => {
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
    // 原生返回键不经过 keydown，输入框聚焦时先退出编辑，避免遥控方向键一直被困在输入框里
    if (event.action === 'BACK' && typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
        activeEl.blur();
        return true;
      }
    }

    for (let i = this.handlers.length - 1; i >= 0; i--) {
      const consumed = this.handlers[i](event);
      if (consumed) {
        return true;
      }
    }
    return false;
  }

  /**
   * 手机 / 平板端返回键行为链（非 TV 遥控器逻辑）：
   * 输入框失焦 → 选台抽屉 → 弹窗 → 全屏 → 点播详情/搜索结果 → 首页/直播页双击退出
   * 返回 true 表示事件已被消费，false 表示触发退出应用。
   */
  public static handleMobileBack(context: {
    showLibraryModal: { value: boolean };
    showSettingsModal: { value: boolean };
    showMobileLiveSheet?: { value: boolean };
    showEpisodeSheet?: { value: boolean };
    isLiveFullscreen?: { value: boolean };
    activeVideo: { value: any };
    isLivePlayback: { value: boolean };
    searchKeyword?: { value: string };
    closePlayer: () => void;
    goHome?: () => void;
    showToast: (msg: string, duration?: number) => void;
    flushHistory: () => void;
  }): boolean {
    // 1. 输入框聚焦时先退出编辑
    if (typeof document !== 'undefined') {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
        activeEl.blur();
        return true;
      }
    }

    // 2. 关闭手机端直播选台抽屉 / 点播全集抽屉
    if (context.showMobileLiveSheet?.value) {
      context.showMobileLiveSheet.value = false;
      return true;
    }
    if (context.showEpisodeSheet?.value) {
      context.showEpisodeSheet.value = false;
      return true;
    }

    // 3. 关闭弹窗
    if (context.showLibraryModal.value) {
      context.showLibraryModal.value = false;
      return true;
    }
    if (context.showSettingsModal.value) {
      context.showSettingsModal.value = false;
      return true;
    }

    // 4. 检查其他可见弹窗 (投屏等)
    if (typeof document !== 'undefined') {
      const overlay = Array.from(document.querySelectorAll<HTMLElement>('.modal-overlay'))
        .find(el => {
          const style = getComputedStyle(el);
          return style.visibility !== 'hidden' && style.display !== 'none';
        });
      if (overlay) {
        const closeBtn = overlay.querySelector<HTMLElement>(
          '.close-modal-btn, .close-btn, .modal-close, [data-close]'
        );
        if (closeBtn) closeBtn.click();
        return true;
      }
    }

    // 5. 退出直播全屏 / 原生播放器全屏
    if (context.isLiveFullscreen?.value) {
      context.isLiveFullscreen.value = false;
      return true;
    }
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return true;
    }

    // 6. 关闭点播播放器（返回影片列表）；直播模式作为一级 Tab 直接走退出确认，不退回无频道的待机页
    if (!context.isLivePlayback.value && context.activeVideo.value) {
      context.closePlayer();
      return true;
    }

    // 7. 点播搜索结果页先返回首页瀑布流
    if (!context.isLivePlayback.value && context.searchKeyword?.value.trim() && context.goHome) {
      context.goHome();
      return true;
    }

    // 8. 顶层页面双击退出
    context.flushHistory();
    const now = Date.now();
    if (now >= this._lastMobileBackTime && now - this._lastMobileBackTime < 2500) {
      return false; // 返回 false 让调用方执行 exitApp
    }
    this._lastMobileBackTime = now;
    context.showToast('⚠️ 再按一次退出 Nexus Player', 2500);
    return true;
  }

  private static _lastMobileBackTime = 0;

  /**
   * 全局键盘/遥控器 KeyDown 统一处理器
   */
  private static handleKeyDown = (e: KeyboardEvent) => {
    // 如果当前焦点位于文本输入框，则允许原生打字
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
      // 输入法组合中的按键（拼音候选选择/确认，安卓常见 keyCode 229）属于输入法本身，
      // 页面不能 blur 输入框，否则会打断候选词提交、让正在输入的文字消失
      if (e.isComposing || e.keyCode === 229) {
        return;
      }
      if (e.key === 'Escape') {
        activeEl.blur();
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // 电视遥控器没有鼠标：方向键应先退出输入框，并立即用于页面导航（一次按键生效）
      const isArrowKey = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key);
      if (this.isTvDevice() && isArrowKey) {
        activeEl.blur();
      } else {
        return;
      }
    }

    let action: TvAction | null = null;
    let numVal: number | undefined = undefined;

    const key = e.key;
    const keyCode = e.keyCode || e.which;
    const code = e.code || '';

    switch (key) {
      case 'ArrowUp':
      case 'Up':
      case 'DPAD_UP':
        action = 'UP';
        break;
      case 'ArrowDown':
      case 'Down':
      case 'DPAD_DOWN':
        action = 'DOWN';
        break;
      case 'ArrowLeft':
      case 'Left':
      case 'DPAD_LEFT':
        action = 'LEFT';
        break;
      case 'ArrowRight':
      case 'Right':
      case 'DPAD_RIGHT':
        action = 'RIGHT';
        break;
      case 'Enter':
      case 'Select':
      case 'Ok':
      case 'OK':
      case 'DPAD_CENTER':
        action = 'OK';
        break;
      case 'Escape':
      case 'GoBack':
        action = 'BACK';
        break;
      case 'Backspace':
        // Backspace acts as BACK only on TV devices; on phones/tablets it's the
        // normal delete key and must not trigger navigation.
        if (this.isTvDevice()) {
          action = 'BACK';
        }
        break;
      case 'ContextMenu':
      case 'Menu':
        action = 'MENU';
        break;
      case 'MediaPlayPause':
      case 'MediaPlay':
      case 'MediaPause':
      case ' ':
        action = 'PLAY_PAUSE';
        break;
      case 'ChannelUp':
        action = 'CHANNEL_UP';
        break;
      case 'ChannelDown':
        action = 'CHANNEL_DOWN';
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

    // 物理键码补全兜底（部分电视 WebView 只给 keyCode，不给可读的 e.key）。
    // 注意：桌面键盘上 b=66、r=82、u=85，与 Android 的 OK / MENU / PLAY_PAUSE 键码冲突，
    // 因此只有「没有可读按键名」或按键名不是单个可打印字符时才允许走键码兜底。
    const readableKey = typeof key === 'string' ? key : '';
    const allowKeyCodeFallback =
      readableKey === '' ||
      readableKey === 'Unidentified' ||
      readableKey === 'Process' ||
      readableKey === 'Dead' ||
      readableKey.length > 1;

    if (!action && allowKeyCodeFallback) {
      if (keyCode === 38 || keyCode === 19) action = 'UP';       // ArrowUp / KEYCODE_DPAD_UP
      else if (keyCode === 40 || keyCode === 20) action = 'DOWN'; // ArrowDown / KEYCODE_DPAD_DOWN
      else if (keyCode === 37 || keyCode === 21) action = 'LEFT'; // ArrowLeft / KEYCODE_DPAD_LEFT
      else if (keyCode === 39 || keyCode === 22) action = 'RIGHT';// ArrowRight / KEYCODE_DPAD_RIGHT
      else if (keyCode === 13 || keyCode === 23 || keyCode === 66 || keyCode === 160) action = 'OK'; // Enter / DPAD_CENTER / NumpadEnter
      else if (keyCode === 4) action = 'BACK';                    // KEYCODE_BACK
      else if (keyCode === 82) action = 'MENU';                   // KEYCODE_MENU
      else if (keyCode === 85 || keyCode === 126 || keyCode === 127) action = 'PLAY_PAUSE'; // Media Play/Pause
      else if (keyCode === 166) action = 'CHANNEL_UP';            // KEYCODE_CHANNEL_UP
      else if (keyCode === 167) action = 'CHANNEL_DOWN';          // KEYCODE_CHANNEL_DOWN
      else if (code === 'ArrowUp') action = 'UP';
      else if (code === 'ArrowDown') action = 'DOWN';
      else if (code === 'ArrowLeft') action = 'LEFT';
      else if (code === 'ArrowRight') action = 'RIGHT';
      else if (code === 'Enter' || code === 'NumpadEnter') action = 'OK';
    }

    // 遥控器长按会持续发送 repeat 事件：方向键保留连发（快速翻页），
    // 但 OK / 返回 / 菜单 / 播放暂停 / 换台只认第一次，避免「按一次触发两次」。
    const repeatableActions: TvAction[] = ['UP', 'DOWN', 'LEFT', 'RIGHT'];
    if (action && e.repeat && !repeatableActions.includes(action)) {
      e.preventDefault();
      e.stopPropagation();
      return;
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
}
