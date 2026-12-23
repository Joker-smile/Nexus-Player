import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * TVBus P2P 播放桥接：
 * 仅 Android 客户端内置了 TVBus 协议引擎（原生 libtvcore + ExoPlayer 播放页）。
 * 其他平台没有 P2P 引擎，只能提示用户。
 */

export interface TvBusPluginProtocol {
  /** 启动原生 P2P 播放页（立即返回，播放结果通过 tvbusEvent 通知） */
  play(options: { url: string; name: string }): Promise<{ started: boolean }>;
  /** 停止 P2P 播放并关闭原生播放页 */
  stop(): Promise<void>;
}

export interface TvBusEvent {
  type: 'started' | 'closed' | 'error';
  message?: string;
  url?: string;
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

  /** 停止当前 P2P 播放 */
  async stop(): Promise<void> {
    if (!this.bridge) return;
    try {
      await this.bridge.stop();
    } catch (e) {}
  }

  /** 启动原生 P2P 播放页，resolve 前会等待引擎真正开播或失败 */
  async play(url: string, name: string = ''): Promise<TvBusEvent> {
    if (!this.bridge) {
      return { type: 'error', message: TVBUS_UNSUPPORTED_MESSAGE };
    }
    const cleanUrl = String(url || '').trim();
    if (!/^tvbus:\/\//i.test(cleanUrl)) {
      return { type: 'error', message: '无效的 P2P 频道地址' };
    }
    try {
      const result = await this.bridge.play({ url: cleanUrl, name });
      if (result?.started) {
        return { type: 'started', url: cleanUrl };
      }
      return { type: 'error', message: 'P2P 引擎未能启动播放' };
    } catch (err: any) {
      return { type: 'error', message: err?.message || 'P2P 引擎启动失败' };
    }
  }

  addListener(listener: TvBusListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

export const TvBusService = new TvBusServiceClass();
