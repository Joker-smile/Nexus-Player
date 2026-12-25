import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * TVBus P2P 播放桥接：
 * 仅 Android 客户端内置 TVBus 协议引擎（原生 libtvcore + ExoPlayer 内嵌覆盖层）。
 * 其他平台没有 P2P 引擎，只能提示用户。
 * 视频以原生 View 叠加在直播页播放框位置，频道列表/换台/全屏等交互全部沿用应用原有 UI。
 */

export interface TvBusOverlayRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TvBusPluginProtocol {
  /** 在指定位置（dp）展示 P2P 视频覆盖层并启动引擎 */
  play(options: { url: string; name: string } & TvBusOverlayRect): Promise<{ started: boolean }>;
  /** 更新覆盖层位置；宽高为 0 时隐藏画面（引擎继续运行，抽屉/弹窗打开时用） */
  layout(options: TvBusOverlayRect): Promise<void>;
  /** 停止 P2P 播放并移除覆盖层 */
  stop(): Promise<void>;
}

export interface TvBusEvent {
  type: 'started' | 'closed' | 'error' | 'tap';
  message?: string;
}

export const TVBUS_UNSUPPORTED_MESSAGE =
  '该频道为 P2P（tvbus 协议）频道，需要内置 P2P 引擎的 Android 客户端才能播放';

const TvBusPlugin = Capacitor.isNativePlatform()
  ? registerPlugin<TvBusPluginProtocol>('TvBus')
  : null;

type TvBusListener = (event: TvBusEvent) => void;

class TvBusServiceClass {
  private listeners = new Set<TvBusListener>();
  private bridge: TvBusPluginProtocol | null = TvBusPlugin;

  constructor() {
    if (this.bridge) {
      // Capacitor 原生插件自动具备 addListener 能力
      (this.bridge as any).addListener?.('tvbusEvent', (data: TvBusEvent) => {
        for (const listener of this.listeners) {
          try {
            listener(data);
          } catch (e) {}
        }
      });
    }
  }

  /** 当前平台是否支持 P2P（tvbus）播放 */
  isSupported(): boolean {
    return Boolean(this.bridge);
  }

  /** 停止当前 P2P 播放并移除覆盖层 */
  async stop(): Promise<void> {
    if (!this.bridge) return;
    try {
      await this.bridge.stop();
    } catch (e) {}
  }

  /** 在播放框位置展示 P2P 视频覆盖层（resolve 即代表覆盖层已挂载，开播/失败通过事件通知） */
  async play(url: string, name: string = '', rect?: TvBusOverlayRect): Promise<TvBusEvent> {
    if (!this.bridge) {
      return { type: 'error', message: TVBUS_UNSUPPORTED_MESSAGE };
    }
    const cleanUrl = String(url || '').trim();
    if (!/^tvbus:\/\//i.test(cleanUrl)) {
      return { type: 'error', message: '无效的 P2P 频道地址' };
    }
    const pos = rect || { x: 0, y: 0, w: 0, h: 0 };
    try {
      const result = await this.bridge.play({
        url: cleanUrl,
        name,
        x: pos.x,
        y: pos.y,
        w: pos.w,
        h: pos.h,
      });
      if (result?.started) {
        return { type: 'started' };
      }
      return { type: 'error', message: 'P2P 覆盖层启动失败' };
    } catch (err: any) {
      return { type: 'error', message: err?.message || 'P2P 引擎启动失败' };
    }
  }

  /** 更新覆盖层位置（宽高为 0 时隐藏画面） */
  async layout(rect: TvBusOverlayRect): Promise<void> {
    if (!this.bridge) return;
    try {
      await this.bridge.layout({ x: rect.x, y: rect.y, w: rect.w, h: rect.h });
    } catch (e) {}
  }

  addListener(listener: TvBusListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const TvBusService = new TvBusServiceClass();
