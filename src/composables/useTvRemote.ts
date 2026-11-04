import { ref, nextTick, type Ref, type ComputedRef } from 'vue';
import type { LiveChannel, LiveCategory } from '../types/live';
import type { VideoDetail } from '../types/video';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { TvRemoteService, type TvKeyEvent } from '../services/tvRemoteService';

/**
 * TV 遥控交互逻辑（从 App.vue 抽离）：
 * 全屏/焦点管理、OSD 与抽屉、数字选台、上下台、方向键导航与返回语义。
 * 通过 context 注入对直播/点播/弹窗状态的依赖，保持单一职责。
 */
export interface TvRemoteContext {
  currentNavMode: Ref<'vod' | 'live'>;
  activeVideo: Ref<VideoDetail | null>;
  videoList: Ref<VideoDetail[]>;
  showLibraryModal: Ref<boolean>;
  showSettingsModal: Ref<boolean>;
  isElectron: Ref<boolean>;
  filteredLiveChannels: ComputedRef<LiveChannel[]>;
  currentLiveChannel: Ref<LiveChannel | null>;
  selectedLiveCategory: Ref<LiveCategory>;
  liveCategories: LiveCategory[];
  playLiveChannel: (channel: LiveChannel) => void;
  closePlayer: () => void;
  selectVideo: (video: VideoDetail) => void;
  loadNextPage: () => void;
  flushHistory: () => void;
  showToast: (msg: string, duration?: number) => void;
}

export function useTvRemote(ctx: TvRemoteContext) {
  // TV 全屏与焦点管理状态
  const isLiveFullscreen = ref(false);
  const liveFocusArea = ref<'channel' | 'cat'>('channel');
  const focusedLiveChannelIndex = ref(0);
  const focusedLiveCatIndex = ref(0);
  const focusedLiveChannelEl = ref<any>(null);
  const liveChannelsListRef = ref<HTMLElement | null>(null);

  // TV 专版遥控状态与抽屉管理
  const showTvOsd = ref(false);
  let tvOsdTimer: any = null;
  const showTvDrawer = ref(false);
  const showTvMainMenu = ref(false);
  const tvChannelNumberInput = ref('');
  let tvNumInputTimer: any = null;
  const focusedVodIndex = ref(0);

  const onSelectLiveChannel = (ch: LiveChannel, idx: number) => {
    focusedLiveChannelIndex.value = idx;
    liveFocusArea.value = 'channel';
    ctx.playLiveChannel(ch);
  };

  const selectLiveCategory = (cat: LiveCategory, idx?: number) => {
    ctx.selectedLiveCategory.value = cat;
    if (idx !== undefined) focusedLiveCatIndex.value = idx;
  };

  const scrollFocusedLiveChannelIntoView = () => {
    nextTick(() => {
      if (focusedLiveChannelEl.value && focusedLiveChannelEl.value.scrollIntoView) {
        focusedLiveChannelEl.value.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  };

  const triggerTvOsd = (duration: number = 3500) => {
    showTvOsd.value = true;
    if (tvOsdTimer) clearTimeout(tvOsdTimer);
    tvOsdTimer = setTimeout(() => {
      showTvOsd.value = false;
      tvOsdTimer = null;
    }, duration);
  };

  const playPrevChannel = () => {
    const list = ctx.filteredLiveChannels.value;
    if (list.length === 0) return;
    let idx = list.findIndex(c => c.id === ctx.currentLiveChannel.value?.id);
    if (idx <= 0) {
      idx = list.length - 1;
    } else {
      idx--;
    }
    ctx.playLiveChannel(list[idx]);
  };

  const playNextChannel = () => {
    const list = ctx.filteredLiveChannels.value;
    if (list.length === 0) return;
    let idx = list.findIndex(c => c.id === ctx.currentLiveChannel.value?.id);
    if (idx < 0 || idx >= list.length - 1) {
      idx = 0;
    } else {
      idx++;
    }
    ctx.playLiveChannel(list[idx]);
  };

  const onTvSelectCategory = (cat: LiveCategory) => {
    ctx.selectedLiveCategory.value = cat;
    nextTick(() => {
      if (ctx.filteredLiveChannels.value.length > 0) {
        ctx.playLiveChannel(ctx.filteredLiveChannels.value[0]);
      }
    });
  };

  const handleTvNumberInput = (num: number) => {
    tvChannelNumberInput.value += String(num);
    if (tvNumInputTimer) clearTimeout(tvNumInputTimer);
    tvNumInputTimer = setTimeout(() => {
      const targetNum = parseInt(tvChannelNumberInput.value, 10);
      tvChannelNumberInput.value = '';
      tvNumInputTimer = null;
      if (!isNaN(targetNum) && targetNum >= 1 && targetNum <= ctx.filteredLiveChannels.value.length) {
        ctx.playLiveChannel(ctx.filteredLiveChannels.value[targetNum - 1]);
      } else {
        ctx.showToast(`⚠️ 未找到编号为 ${targetNum} 的频道`);
      }
    }, 1400);
  };

  let lastBackTime = 0;
  const handleTvExitApp = () => {
    ctx.flushHistory();
    const now = Date.now();
    if (now - lastBackTime < 2500) {
      if (Capacitor.isNativePlatform()) {
        CapacitorApp.exitApp();
      } else if (ctx.isElectron.value) {
        window.close();
      }
    } else {
      lastBackTime = now;
      ctx.showToast('⚠️ 再按一次退出 Nexus Player', 2500);
    }
  };

  const scrollToFocusedVod = () => {
    nextTick(() => {
      const el = document.querySelector('.video-card.is-tv-focused');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  };

  /** 注册遥控按键监听，返回注销函数 */
  const setupTvRemoteKeys = (): (() => void) => {
    return TvRemoteService.onKey((e: TvKeyEvent) => {
      // A. 直播模式下的遥控交互
      if (ctx.currentNavMode.value === 'live') {
        if (e.action === 'NUM' && e.num !== undefined) {
          handleTvNumberInput(e.num);
          return true;
        }

        // A.1 全屏直播模式
        if (isLiveFullscreen.value) {
          if (e.action === 'BACK') {
            if (showTvDrawer.value) {
              showTvDrawer.value = false;
              return true;
            }
            if (showTvMainMenu.value) {
              showTvMainMenu.value = false;
              return true;
            }
            // 退出全屏
            isLiveFullscreen.value = false;
            return true;
          }
          return false; // 其余交给 TvLiveOverlay 处理
        }

        // A.2 经典双视窗模式 (左侧频道列表，右侧播放舞台)
        if (showTvMainMenu.value) {
          return false;
        }

        if (e.action === 'DOWN') {
          if (liveFocusArea.value === 'channel') {
            if (ctx.filteredLiveChannels.value.length > 0) {
              focusedLiveChannelIndex.value = Math.min(focusedLiveChannelIndex.value + 1, ctx.filteredLiveChannels.value.length - 1);
              scrollFocusedLiveChannelIntoView();
            }
            return true;
          } else if (liveFocusArea.value === 'cat') {
            liveFocusArea.value = 'channel';
            return true;
          }
        } else if (e.action === 'UP') {
          if (liveFocusArea.value === 'channel') {
            if (focusedLiveChannelIndex.value > 0) {
              focusedLiveChannelIndex.value--;
              scrollFocusedLiveChannelIntoView();
            } else {
              liveFocusArea.value = 'cat';
            }
            return true;
          }
        } else if (e.action === 'LEFT') {
          if (liveFocusArea.value === 'channel') {
            liveFocusArea.value = 'cat';
            return true;
          } else if (liveFocusArea.value === 'cat') {
            const curIdx = ctx.liveCategories.indexOf(ctx.selectedLiveCategory.value);
            if (curIdx > 0) {
              selectLiveCategory(ctx.liveCategories[curIdx - 1], curIdx - 1);
            }
            return true;
          }
        } else if (e.action === 'RIGHT') {
          if (liveFocusArea.value === 'cat') {
            const curIdx = ctx.liveCategories.indexOf(ctx.selectedLiveCategory.value);
            if (curIdx < ctx.liveCategories.length - 1) {
              selectLiveCategory(ctx.liveCategories[curIdx + 1], curIdx + 1);
            } else {
              liveFocusArea.value = 'channel';
            }
            return true;
          } else if (liveFocusArea.value === 'channel') {
            // 向右切入全屏大屏播放
            isLiveFullscreen.value = true;
            return true;
          }
        } else if (e.action === 'OK') {
          if (liveFocusArea.value === 'channel') {
            const ch = ctx.filteredLiveChannels.value[focusedLiveChannelIndex.value];
            if (ch) {
              ctx.playLiveChannel(ch);
            }
            return true;
          } else if (liveFocusArea.value === 'cat') {
            liveFocusArea.value = 'channel';
            return true;
          }
        } else if (e.action === 'BACK' || e.action === 'MENU') {
          showTvMainMenu.value = true;
          return true;
        }
        return false;
      }

      // B. 影视点播模式下的遥控交互
      if (ctx.currentNavMode.value === 'vod') {
        // B.1 播放器激活中
        if (ctx.activeVideo.value) {
          if (e.action === 'BACK') {
            ctx.closePlayer();
            return true;
          } else if (e.action === 'MENU') {
            showTvMainMenu.value = true;
            return true;
          }
          return false;
        }

        // B.2 弹窗打开中
        if (ctx.showLibraryModal.value) {
          if (e.action === 'BACK') {
            ctx.showLibraryModal.value = false;
            return true;
          }
          return false;
        }
        if (ctx.showSettingsModal.value) {
          if (e.action === 'BACK') {
            ctx.showSettingsModal.value = false;
            return true;
          }
          return false;
        }

        // B.3 主菜单打开中
        if (showTvMainMenu.value) {
          return false;
        }

        // B.4 影视点播海报网格方向键移动
        if (e.action === 'RIGHT') {
          focusedVodIndex.value = Math.min(focusedVodIndex.value + 1, ctx.videoList.value.length - 1);
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'LEFT') {
          focusedVodIndex.value = Math.max(focusedVodIndex.value - 1, 0);
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'DOWN') {
          const nextIdx = focusedVodIndex.value + 4;
          if (nextIdx >= ctx.videoList.value.length - 2) {
            ctx.loadNextPage();
          }
          focusedVodIndex.value = Math.min(nextIdx, ctx.videoList.value.length - 1);
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'UP') {
          focusedVodIndex.value = Math.max(focusedVodIndex.value - 4, 0);
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'OK') {
          const item = ctx.videoList.value[focusedVodIndex.value];
          if (item) {
            ctx.selectVideo(item);
          }
          return true;
        } else if (e.action === 'BACK' || e.action === 'MENU') {
          showTvMainMenu.value = true;
          return true;
        }
      }

      return false;
    });
  };

  return {
    // 状态
    isLiveFullscreen,
    liveFocusArea,
    focusedLiveChannelIndex,
    focusedLiveCatIndex,
    focusedLiveChannelEl,
    liveChannelsListRef,
    showTvOsd,
    showTvDrawer,
    showTvMainMenu,
    tvChannelNumberInput,
    focusedVodIndex,
    // 方法
    onSelectLiveChannel,
    selectLiveCategory,
    triggerTvOsd,
    playPrevChannel,
    playNextChannel,
    onTvSelectCategory,
    handleTvExitApp,
    setupTvRemoteKeys,
  };
}
