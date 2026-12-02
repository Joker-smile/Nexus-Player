import { describe, expect, it, vi, beforeEach } from 'vitest';
import { TvRemoteService } from '../tvRemoteService';

function createContext(overrides: Partial<Parameters<typeof TvRemoteService.handleMobileBack>[0]> = {}) {
  return {
    showLibraryModal: { value: false },
    showSettingsModal: { value: false },
    showMobileLiveSheet: { value: false },
    showEpisodeSheet: { value: false },
    isLiveFullscreen: { value: false },
    activeVideo: { value: null as any },
    isLivePlayback: { value: false },
    searchKeyword: { value: '' },
    closePlayer: vi.fn(),
    goHome: vi.fn(),
    showToast: vi.fn(),
    flushHistory: vi.fn(),
    ...overrides,
  };
}

describe('TvRemoteService.handleMobileBack', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.advanceTimersByTime(10000);
  });

  it('优先关闭手机端直播选台底部抽屉', () => {
    const ctx = createContext({
      showMobileLiveSheet: { value: true },
      isLiveFullscreen: { value: true },
    });

    const consumed = TvRemoteService.handleMobileBack(ctx);

    expect(consumed).toBe(true);
    expect(ctx.showMobileLiveSheet.value).toBe(false);
    expect(ctx.isLiveFullscreen.value).toBe(true);
  });

  it('依次关闭追番/历史弹窗与设置弹窗', () => {
    const ctx = createContext({
      showLibraryModal: { value: true },
      showSettingsModal: { value: true },
    });

    expect(TvRemoteService.handleMobileBack(ctx)).toBe(true);
    expect(ctx.showLibraryModal.value).toBe(false);
    expect(ctx.showSettingsModal.value).toBe(true);

    expect(TvRemoteService.handleMobileBack(ctx)).toBe(true);
    expect(ctx.showSettingsModal.value).toBe(false);
  });

  it('直播全屏时先退出全屏而不是直接退出应用', () => {
    const ctx = createContext({
      isLiveFullscreen: { value: true },
      isLivePlayback: { value: true },
      activeVideo: { value: { id: 'live_1' } },
    });

    const consumed = TvRemoteService.handleMobileBack(ctx);

    expect(consumed).toBe(true);
    expect(ctx.isLiveFullscreen.value).toBe(false);
    expect(ctx.closePlayer).not.toHaveBeenCalled();
  });

  it('点播播放中按返回关闭播放器，不触发退出应用', () => {
    const ctx = createContext({
      isLivePlayback: { value: false },
      activeVideo: { value: { id: 'vod_1' } },
    });

    const consumed = TvRemoteService.handleMobileBack(ctx);

    expect(consumed).toBe(true);
    expect(ctx.closePlayer).toHaveBeenCalledTimes(1);
    expect(ctx.showToast).not.toHaveBeenCalled();
  });

  it('点播搜索结果页先返回首页，再双击退出', () => {
    const ctx = createContext({
      isLivePlayback: { value: false },
      searchKeyword: { value: '流浪地球' },
    });

    expect(TvRemoteService.handleMobileBack(ctx)).toBe(true);
    expect(ctx.goHome).toHaveBeenCalledTimes(1);

    ctx.searchKeyword.value = '';
    expect(TvRemoteService.handleMobileBack(ctx)).toBe(true);
    expect(ctx.showToast).toHaveBeenCalledWith('⚠️ 再按一次退出 Nexus Player', 2500);

    vi.advanceTimersByTime(1000);
    expect(TvRemoteService.handleMobileBack(ctx)).toBe(false);
  });

  it('直播非全屏一级页面直接支持 2.5 秒内双击退出', () => {
    const ctx = createContext({
      isLivePlayback: { value: true },
      activeVideo: { value: { id: 'live_1' } },
    });

    // 第一次按返回：提示再按一次退出，不关闭正在播放的直播
    expect(TvRemoteService.handleMobileBack(ctx)).toBe(true);
    expect(ctx.closePlayer).not.toHaveBeenCalled();
    expect(ctx.flushHistory).toHaveBeenCalledTimes(1);
    expect(ctx.showToast).toHaveBeenCalledTimes(1);

    // 超过 2.5 秒后再次按返回：重新提示
    vi.advanceTimersByTime(2600);
    expect(TvRemoteService.handleMobileBack(ctx)).toBe(true);
    expect(ctx.showToast).toHaveBeenCalledTimes(2);

    // 2.5 秒内第二次按返回：返回 false 允许调用方 exitApp
    vi.advanceTimersByTime(1000);
    expect(TvRemoteService.handleMobileBack(ctx)).toBe(false);
  });

  it('点播全集抽屉打开时先关闭抽屉再关闭播放器', () => {
    const ctx = createContext({
      showEpisodeSheet: { value: true },
      isLivePlayback: { value: false },
      activeVideo: { value: { id: 'vod_1' } },
    });

    const consumed = TvRemoteService.handleMobileBack(ctx);

    expect(consumed).toBe(true);
    expect(ctx.showEpisodeSheet.value).toBe(false);
    expect(ctx.closePlayer).not.toHaveBeenCalled();
  });
});

