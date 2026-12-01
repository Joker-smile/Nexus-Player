import { ref, computed, nextTick, watch, type Ref, type ComputedRef } from 'vue';
import type { LiveChannel, LiveCategory } from '../types/live';
import type { VideoDetail, VideoEpisode } from '../types/video';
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
  videoList: Ref<VideoDetail[]> | ComputedRef<VideoDetail[]>;
  showLibraryModal: Ref<boolean>;
  showSettingsModal: Ref<boolean>;
  isElectron: Ref<boolean>;
  filteredLiveChannels: ComputedRef<LiveChannel[]>;
  currentLiveChannel: Ref<LiveChannel | null>;
  selectedLiveCategory: Ref<LiveCategory>;
  liveCategories: LiveCategory[];
  currentLineIndex: Ref<number>;
  currentEpisodeUrl: Ref<string>;
  currentEpisodes: ComputedRef<VideoEpisode[]>;
  activeGroupIndex: Ref<number>;
  activeGroupEpisodes: ComputedRef<VideoEpisode[]>;
  epGroups: ComputedRef<{ label: string; episodes: VideoEpisode[] }[]>;
  searchInputRef: Ref<HTMLInputElement | null>;
  searchKeyword: Ref<string>;
  vodCategories?: ComputedRef<string[]>;
  selectedVodCategory?: Ref<string>;
  switchNavMode: (mode: 'vod' | 'live') => void;
  playLiveChannel: (channel: LiveChannel) => void;
  closePlayer: () => void;
  selectVideo: (video: VideoDetail) => void;
  switchLine: (lineIdx: number) => void;
  playEpisode: (ep: VideoEpisode) => void;
  goHome: () => void;
  doSearch: (page?: number) => void;
  openFavoritesModal: () => void;
  openHistoryModal: () => void;
  loadNextPage: () => void;
  flushHistory: () => void;
  showToast: (msg: string, duration?: number) => void;
}

export function useTvRemote(ctx: TvRemoteContext) {
  // TV 全屏与焦点管理状态
  const isTvFocusActive = ref(TvRemoteService.isTvDevice());
  const isLiveFullscreen = ref(false);
  const liveFocusArea = ref<'channel' | 'cat'>('channel');
  const focusedLiveChannelIndex = ref(0);
  const focusedLiveCatIndex = ref(0);
  const focusedLiveChannelEl = ref<any>(null);

  // TV 专版遥控状态与抽屉管理
  const showTvOsd = ref(false);
  let tvOsdTimer: any = null;
  const showTvDrawer = ref(false);
  const showTvMainMenu = ref(false);
  const tvChannelNumberInput = ref('');
  let tvNumInputTimer: any = null;
  const focusedVodIndex = ref(0);

  // 影视点播焦点区域：顶部栏 / 频道分类 / 海报网格 / 播放器 / 线路 / 剧集分组 / 剧集网格
  const vodFocusArea = ref<'header' | 'vod-cat' | 'grid' | 'player' | 'line' | 'group' | 'episode'>('grid');
  // 电视端默认进入直播，顶部栏焦点也直接落在“电视直播”上
  const headerFocusKey = ref(ctx.currentNavMode.value === 'live' ? 'nav-live' : 'nav-vod');
  const focusedLineIndex = ref(0);
  const focusedGroupIndex = ref(0);
  const focusedEpisodeIndex = ref(0);

  // 顶部栏可聚焦项顺序（直播模式下隐藏搜索与“最近更新”）
  const headerFocusKeys = computed<string[]>(() => {
    const keys = ['brand', 'nav-vod', 'nav-live'];
    if (ctx.currentNavMode.value === 'vod') {
      keys.push('search-input', 'search-btn');
    }
    keys.push('settings', 'favorites', 'history');
    if (ctx.currentNavMode.value === 'vod') {
      keys.push('latest');
    }
    return keys;
  });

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

  /** 进入分类区域时，把焦点同步到当前选中的分类 */
  const syncLiveCategoryFocus = () => {
    const idx = ctx.liveCategories.indexOf(ctx.selectedLiveCategory.value);
    focusedLiveCatIndex.value = idx >= 0 ? idx : 0;
  };

  /** 进入频道列表时，把焦点同步到当前正在播放的频道 */
  const syncLiveChannelFocus = () => {
    const list = ctx.filteredLiveChannels.value;
    const idx = list.findIndex(c => c.id === ctx.currentLiveChannel.value?.id);
    if (idx >= 0) focusedLiveChannelIndex.value = idx;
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
    focusedLiveChannelIndex.value = idx;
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
    focusedLiveChannelIndex.value = idx;
    ctx.playLiveChannel(list[idx]);
  };

  const onTvSelectCategory = (cat: LiveCategory) => {
    ctx.selectedLiveCategory.value = cat;
    nextTick(() => {
      if (ctx.filteredLiveChannels.value.length > 0) {
        focusedLiveChannelIndex.value = 0;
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
  /**
   * 弹窗内的遥控焦点管理：把方向键映射为原生焦点切换，
   * 让追番 / 历史 / 设置弹窗也能用遥控器操作，而不是只能按返回关闭。
   */
  const isElementVisible = (el: HTMLElement): boolean => {
    if (!el.getClientRects().length) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none';
  };

  const getVisibleModalOverlay = (): HTMLElement | null => {
    if (typeof document === 'undefined') return null;
    return Array.from(document.querySelectorAll<HTMLElement>('.modal-overlay'))
      .find(isElementVisible) || null;
  };

  /**
   * 是否有任何弹窗处于打开状态（设置 / 追番历史 / 投屏等）。
   * 即使弹窗状态不在 App 的上下文中，也要消费方向键，避免遥控操作穿透到播放器。
   */
  const hasVisibleModal = (): boolean => {
    if (ctx.showLibraryModal.value || ctx.showSettingsModal.value) return true;
    return getVisibleModalOverlay() !== null;
  };

  const getModalFocusables = (): HTMLElement[] => {
    if (typeof document === 'undefined') return [];
    // 注意：position: fixed 的遮罩层 offsetParent 为 null，不能用 offsetParent 判断可见性
    const overlay = getVisibleModalOverlay();
    if (!overlay) return [];
    // 电视遥控器没有键盘，输入框/下拉框无法操作；跳过它们，避免焦点困在表单里
    const isTv = TvRemoteService.isTvDevice();
    const selector = isTv
      ? 'button:not([disabled]), [role="button"], [tabindex]:not([tabindex="-1"])'
      : 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(overlay.querySelectorAll<HTMLElement>(selector)).filter(isElementVisible);
  };

  const focusModalElement = (el?: HTMLElement | null) => {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const focusFirstModalElement = () => {
    const list = getModalFocusables();
    if (list.length > 0) focusModalElement(list[0]);
  };

  const moveModalFocus = (delta: number) => {
    const list = getModalFocusables();
    if (list.length === 0) return;
    const current = list.indexOf(document.activeElement as HTMLElement);
    const next = current === -1
      ? (delta > 0 ? 0 : list.length - 1)
      : (current + delta + list.length) % list.length;
    focusModalElement(list[next]);
  };

  // 弹窗打开后自动把原生焦点放到第一个可操作项，遥控器立即生效。
  // 用定时器而不是 requestAnimationFrame：电视 WebView / 后台标签页可能暂停 rAF，
  // 导致焦点永远停在 BODY，遥控器按键全部失效。
  watch([ctx.showLibraryModal, ctx.showSettingsModal], ([lib, settings]) => {
    if (!lib && !settings) return;
    nextTick(() => {
      focusFirstModalElement();
      setTimeout(focusFirstModalElement, 80);
      setTimeout(() => {
        // 若首项在电视上不可聚焦（例如纯展示元素），兜底落到关闭按钮
        if (document.activeElement === document.body) focusFirstModalElement();
      }, 240);
    });
  });

  const forceExitApp = () => {
    ctx.flushHistory();
    if (Capacitor.isNativePlatform()) {
      CapacitorApp.exitApp();
    } else if (ctx.isElectron.value) {
      window.close();
    }
  };

  const handleTvExitApp = () => {
    ctx.flushHistory();
    const now = Date.now();
    if (now - lastBackTime < 2500) {
      forceExitApp();
    } else {
      lastBackTime = now;
      const tip = ctx.currentNavMode.value === 'live'
        ? '⚠️ 再按一次返回退出（按菜单键或 ▲ 至顶栏切换）'
        : '⚠️ 再按一次退出 Nexus Player';
      ctx.showToast(tip, 2500);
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

  const getGridColumnCount = (selector: string, fallback = 4): number => {
    const grid = document.querySelector(selector) as HTMLElement | null;
    if (!grid) return fallback;
    const template = getComputedStyle(grid).gridTemplateColumns;
    const cols = template.split(' ').filter(Boolean).length;
    return cols > 0 ? cols : fallback;
  };

  const scrollHeaderFocusIntoView = () => {
    nextTick(() => {
      const el = document.querySelector('.app-header .is-tv-focused');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
      }
    });
  };

  const scrollFocusedLineIntoView = () => {
    nextTick(() => {
      const el = document.querySelector('.line-tabs button.is-tv-focused');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    });
  };

  const scrollFocusedGroupIntoView = () => {
    nextTick(() => {
      const el = document.querySelector('.ep-group-tabs button.is-tv-focused');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    });
  };

  const scrollFocusedEpisodeIntoView = () => {
    nextTick(() => {
      const el = document.querySelector('.episodes-grid button.is-tv-focused');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    });
  };

  const scrollVodCatIntoView = () => {
    nextTick(() => {
      const el = document.querySelector('.vod-cat-pill.is-tv-focused');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    });
  };

  const hasVodCatBar = (): boolean =>
    !ctx.searchKeyword.value.trim() && Boolean(ctx.vodCategories && ctx.vodCategories.value.length > 1);

  const moveHeaderFocus = (delta: number) => {
    const keys = headerFocusKeys.value;
    if (keys.length === 0) return;
    const currentIdx = keys.indexOf(headerFocusKey.value);
    const base = currentIdx === -1 ? 0 : currentIdx;
    headerFocusKey.value = keys[Math.min(Math.max(base + delta, 0), keys.length - 1)];
    scrollHeaderFocusIntoView();
  };

  const activateHeaderFocus = () => {
    switch (headerFocusKey.value) {
      case 'brand':
        ctx.goHome();
        break;
      case 'nav-vod':
        ctx.switchNavMode('vod');
        break;
      case 'nav-live':
        ctx.switchNavMode('live');
        break;
      case 'search-input':
        nextTick(() => ctx.searchInputRef.value?.focus());
        break;
      case 'search-btn':
        ctx.doSearch(1);
        break;
      case 'settings':
        ctx.showSettingsModal.value = true;
        break;
      case 'favorites':
        ctx.openFavoritesModal();
        break;
      case 'history':
        ctx.openHistoryModal();
        break;
      case 'latest':
        ctx.goHome();
        break;
    }
  };

  /** 将剧集焦点同步到当前正在播放的线路 / 分组 / 剧集 */
  const syncEpisodeFocus = () => {
    const url = ctx.currentEpisodeUrl.value;
    const groups = ctx.epGroups.value;

    focusedLineIndex.value = ctx.currentLineIndex.value;

    if (groups.length === 0) {
      focusedGroupIndex.value = 0;
      focusedEpisodeIndex.value = 0;
      return;
    }

    let groupIdx = groups.findIndex(g => g.episodes.some(ep => ep.url === url));
    if (groupIdx === -1) {
      groupIdx = Math.min(ctx.activeGroupIndex.value, groups.length - 1);
    }
    ctx.activeGroupIndex.value = groupIdx;
    focusedGroupIndex.value = groupIdx;

    const episodes = groups[groupIdx]?.episodes || [];
    const epIdx = episodes.findIndex(ep => ep.url === url);
    focusedEpisodeIndex.value = epIdx >= 0 ? epIdx : 0;
  };

  // 进入点播播放器时默认把焦点放在播放器上，返回列表时回到海报网格
  watch(() => ctx.activeVideo.value?.id, (id) => {
    if (id && ctx.currentNavMode.value === 'vod') {
      vodFocusArea.value = 'player';
      nextTick(syncEpisodeFocus);
    } else if (!id) {
      vodFocusArea.value = 'grid';
    }
  });

  // 切换导航模式后修正顶部栏焦点项，避免指向已隐藏的按钮
  watch(() => ctx.currentNavMode.value, (mode) => {
    if (!ctx.activeVideo.value) {
      vodFocusArea.value = 'grid';
    }
    if (!headerFocusKeys.value.includes(headerFocusKey.value)) {
      headerFocusKey.value = mode === 'live' ? 'nav-live' : 'nav-vod';
    }
    if (mode !== 'live') {
      // 离开直播模式时关闭直播浮层，避免再次进入时残留不可见菜单
      showTvMainMenu.value = false;
      showTvDrawer.value = false;
    }
  });

  // 列表刷新后收敛海报焦点，避免越界
  watch(() => ctx.videoList.value.length, (len) => {
    focusedVodIndex.value = len > 0 ? Math.min(focusedVodIndex.value, len - 1) : 0;
  });

  // 切换线路后同步线路/剧集焦点
  watch(() => ctx.currentLineIndex.value, (idx) => {
    if (vodFocusArea.value !== 'line') {
      focusedLineIndex.value = idx;
    }
  });

  // 直播分类/搜索过滤后收敛频道焦点，避免越界
  watch(() => ctx.filteredLiveChannels.value.length, (len) => {
    focusedLiveChannelIndex.value = len > 0 ? Math.min(focusedLiveChannelIndex.value, len - 1) : 0;
  });

  // 换台（遥控上下台 / 数字选台 / 快捷换台）后，左侧频道列表的光标跟随当前频道，
  // 避免「已经换了台，左侧高亮还停在旧频道」。
  watch(() => ctx.currentLiveChannel.value?.id, (id) => {
    if (!id) return;
    const idx = ctx.filteredLiveChannels.value.findIndex(c => c.id === id);
    if (idx < 0) return;
    const wasSameIndex = focusedLiveChannelIndex.value === idx;
    focusedLiveChannelIndex.value = idx;
    if (!wasSameIndex && liveFocusArea.value === 'channel') {
      scrollFocusedLiveChannelIntoView();
    }
  });

  // 进入直播全屏后顶部栏被完全遮挡，重置顶部栏焦点避免按键被隐藏区域拦截
  watch(isLiveFullscreen, (full) => {
    if (full) {
      vodFocusArea.value = 'grid';
    }
  });

  // 切换剧集分组后同步分组焦点与剧集索引
  watch(() => ctx.activeGroupIndex.value, (idx) => {
    if (vodFocusArea.value !== 'group') {
      focusedGroupIndex.value = idx;
    }
    const len = ctx.activeGroupEpisodes.value.length;
    focusedEpisodeIndex.value = len > 0 ? Math.min(focusedEpisodeIndex.value, len - 1) : 0;
  });

  /** 注册遥控按键监听，返回注销函数 */
  const setupTvRemoteKeys = (): (() => void) => {
    const onPointerDown = () => {
      if (!TvRemoteService.isTvDevice()) {
        isTvFocusActive.value = false;
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pointerdown', onPointerDown, { passive: true });
    }

    const unregisterKey = TvRemoteService.onKey((e: TvKeyEvent) => {
      if (['UP', 'DOWN', 'LEFT', 'RIGHT', 'OK', 'MENU'].includes(e.action)) {
        isTvFocusActive.value = true;
      }
      // 0. 弹窗打开时：方向键在弹窗内移动焦点，OK 触发点击，返回关闭。
      //    所有按键都在这里消费，避免遥控操作穿透到播放器（画面乱跳 / 误调音量）。
      if (hasVisibleModal()) {
        if (e.action === 'BACK') {
          if (ctx.showLibraryModal.value || ctx.showSettingsModal.value) {
            ctx.showLibraryModal.value = false;
            ctx.showSettingsModal.value = false;
          } else {
            // 其他弹窗（如投屏）不在 App 上下文中，直接点击它的关闭按钮
            const overlay = getVisibleModalOverlay();
            const closeBtn = overlay?.querySelector<HTMLElement>(
              '.close-modal-btn, .close-btn, .modal-close, [data-close]'
            );
            if (closeBtn) closeBtn.click();
          }
          return true;
        }
        if (e.action === 'LEFT' || e.action === 'UP') {
          moveModalFocus(-1);
          return true;
        }
        if (e.action === 'RIGHT' || e.action === 'DOWN') {
          moveModalFocus(1);
          return true;
        }
        if (e.action === 'OK') {
          const active = document.activeElement as HTMLElement | null;
          // 输入框在电视上不弹出软键盘，OK 直接跳过，避免误触
          if (active && active.tagName !== 'INPUT' && active.tagName !== 'TEXTAREA') {
            active.click();
          }
          return true;
        }
        return true;
      }

      // 0.1 直播主菜单打开时，所有按键交给主菜单组件处理
      if (ctx.currentNavMode.value === 'live' && showTvMainMenu.value) {
        return false;
      }

      // 0.2 顶部栏焦点（点播/直播共用，从海报网格或直播分类向上进入）
      if (vodFocusArea.value === 'header') {
        if (e.action === 'LEFT') {
          moveHeaderFocus(-1);
          return true;
        }
        if (e.action === 'RIGHT') {
          moveHeaderFocus(1);
          return true;
        }
        if (e.action === 'DOWN') {
          if (ctx.currentNavMode.value === 'live') {
            vodFocusArea.value = 'grid';
            liveFocusArea.value = 'cat';
            syncLiveCategoryFocus();
          } else if (ctx.activeVideo.value) {
            // 正在点播时，顶部栏正下方就是播放器，优先回到播放器
            vodFocusArea.value = 'player';
            nextTick(() => {
              document.querySelector('.player-left')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
          } else if (hasVodCatBar()) {
            vodFocusArea.value = 'vod-cat';
            scrollVodCatIntoView();
          } else {
            vodFocusArea.value = 'grid';
            scrollToFocusedVod();
          }
          return true;
        }
        if (e.action === 'OK') {
          activateHeaderFocus();
          return true;
        }
        if (e.action === 'BACK' || e.action === 'MENU') {
          if (ctx.currentNavMode.value === 'live') {
            vodFocusArea.value = 'grid';
            liveFocusArea.value = 'cat';
            syncLiveCategoryFocus();
          } else {
            // 点播模式没有独立主菜单，返回海报网格
            vodFocusArea.value = 'grid';
            scrollToFocusedVod();
          }
          return true;
        }
        if (e.action === 'UP') {
          return true;
        }
        return false;
      }

      // A. 直播模式下的遥控交互
      if (ctx.currentNavMode.value === 'live') {
        if (e.action === 'NUM' && e.num !== undefined) {
          handleTvNumberInput(e.num);
          return true;
        }
        if (e.action === 'CHANNEL_UP') {
          playPrevChannel();
          return true;
        }
        if (e.action === 'CHANNEL_DOWN') {
          playNextChannel();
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

        const catCols = getGridColumnCount('.iptv-categories', 4);
        const catLen = ctx.liveCategories.length;

        if (e.action === 'DOWN') {
          if (liveFocusArea.value === 'channel') {
            if (ctx.filteredLiveChannels.value.length > 0) {
              focusedLiveChannelIndex.value = Math.min(focusedLiveChannelIndex.value + 1, ctx.filteredLiveChannels.value.length - 1);
              scrollFocusedLiveChannelIntoView();
            }
            return true;
          } else if (liveFocusArea.value === 'cat') {
            const curIdx = ctx.liveCategories.indexOf(ctx.selectedLiveCategory.value);
            const nextCatIdx = curIdx + catCols;
            if (nextCatIdx < catLen) {
              selectLiveCategory(ctx.liveCategories[nextCatIdx], nextCatIdx);
            } else {
              liveFocusArea.value = 'channel';
              syncLiveChannelFocus();
              scrollFocusedLiveChannelIntoView();
            }
            return true;
          }
        } else if (e.action === 'UP') {
          if (liveFocusArea.value === 'channel') {
            if (focusedLiveChannelIndex.value > 0) {
              focusedLiveChannelIndex.value--;
              scrollFocusedLiveChannelIntoView();
            } else {
              liveFocusArea.value = 'cat';
              syncLiveCategoryFocus();
            }
            return true;
          } else if (liveFocusArea.value === 'cat') {
            const curIdx = ctx.liveCategories.indexOf(ctx.selectedLiveCategory.value);
            const prevCatIdx = curIdx - catCols;
            if (prevCatIdx >= 0) {
              selectLiveCategory(ctx.liveCategories[prevCatIdx], prevCatIdx);
            } else {
              // 顶行分类继续向上进入顶部栏
              vodFocusArea.value = 'header';
              headerFocusKey.value = 'nav-live';
              scrollHeaderFocusIntoView();
            }
            return true;
          }
        } else if (e.action === 'LEFT') {
          if (liveFocusArea.value === 'channel') {
            liveFocusArea.value = 'cat';
            syncLiveCategoryFocus();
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
            if (curIdx < catLen - 1) {
              selectLiveCategory(ctx.liveCategories[curIdx + 1], curIdx + 1);
            } else {
              liveFocusArea.value = 'channel';
              syncLiveChannelFocus();
              scrollFocusedLiveChannelIntoView();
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
            syncLiveChannelFocus();
            scrollFocusedLiveChannelIntoView();
            return true;
          }
        } else if (e.action === 'BACK') {
          handleTvExitApp();
          return true;
        } else if (e.action === 'MENU') {
          showTvMainMenu.value = true;
          return true;
        }
        return false;
      }

      // B. 影视点播模式下的遥控交互
      if (ctx.currentNavMode.value === 'vod') {
        // B.1 播放器激活中：播放器 / 线路 / 分组 / 剧集 多焦点区域
        if (ctx.activeVideo.value) {
          const area = vodFocusArea.value;

          if (e.action === 'MENU') {
            // 点播模式暂无独立菜单，避免弹出不可见菜单后遥控失灵
            return true;
          }

          if (e.action === 'BACK') {
            // 选集/线路/分组焦点下先退回播放器，再按一次才关闭
            if (area !== 'player') {
              vodFocusArea.value = 'player';
              return true;
            }
            // 全屏状态下先退出全屏，避免直接关闭整个播放器
            if (typeof document !== 'undefined' && document.fullscreenElement) {
              document.exitFullscreen().catch(() => {});
              return true;
            }
            ctx.closePlayer();
            return true;
          }

          // 播放器焦点：左右键交给 PlayerView 快进/快退，上下键用于返回顶部栏与进入选集
          if (area === 'player') {
            const isNativeFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenElement);

            if (e.action === 'UP') {
              // 全屏时仍由播放器处理音量，避免全屏状态下误跳出
              if (isNativeFullscreen) return false;
              vodFocusArea.value = 'header';
              if (!headerFocusKeys.value.includes(headerFocusKey.value)) {
                headerFocusKey.value = 'nav-vod';
              }
              scrollHeaderFocusIntoView();
              return true;
            }

            if (e.action === 'OK') {
              // 错误遮罩出现时（所有源都失败 / 直播超时），遥控器 OK 直接触发遮罩上的
              // 第一个操作按钮，避免用户无法用遥控器切源或刷新直链。
              const maskBtn = document.querySelector<HTMLElement>('.player-error-mask .retry-btn');
              if (maskBtn) {
                maskBtn.click();
                return true;
              }
              if (isNativeFullscreen) {
                // 全屏观影时按 OK 切换暂停/播放，不打断沉浸体验
                const videoEl = document.querySelector<HTMLVideoElement>('.player-left video');
                if (videoEl) {
                  if (videoEl.paused) {
                    videoEl.play().catch(() => {});
                  } else {
                    videoEl.pause();
                  }
                }
                return true;
              }
              // 非全屏时按 OK 进入播放器全屏
              const fsBtn = document.querySelector<HTMLElement>('.player-left .art-icon-fullscreen');
              if (fsBtn) {
                fsBtn.click();
                return true;
              }
            }

            if (e.action === 'DOWN' && !isNativeFullscreen) {
              syncEpisodeFocus();
              if (ctx.activeVideo.value.lines.length > 1) {
                vodFocusArea.value = 'line';
                scrollFocusedLineIntoView();
                return true;
              }
              if (ctx.epGroups.value.length > 1) {
                vodFocusArea.value = 'group';
                scrollFocusedGroupIntoView();
                return true;
              }
              if (ctx.activeGroupEpisodes.value.length > 0) {
                vodFocusArea.value = 'episode';
                scrollFocusedEpisodeIntoView();
                return true;
              }
            }
            return false;
          }

          // 线路选择焦点
          if (area === 'line') {
            const lineCount = ctx.activeVideo.value.lines.length;
            if (e.action === 'LEFT' || e.action === 'RIGHT') {
              const delta = e.action === 'LEFT' ? -1 : 1;
              focusedLineIndex.value = Math.min(Math.max(focusedLineIndex.value + delta, 0), Math.max(lineCount - 1, 0));
              scrollFocusedLineIntoView();
              return true;
            }
            if (e.action === 'UP') {
              vodFocusArea.value = 'player';
              return true;
            }
            if (e.action === 'DOWN') {
              if (ctx.epGroups.value.length > 1) {
                focusedGroupIndex.value = ctx.activeGroupIndex.value;
                vodFocusArea.value = 'group';
                scrollFocusedGroupIntoView();
              } else {
                // 收敛到当前分组的合法范围，避免索引越界导致无焦点可选中
                const epCount = ctx.activeGroupEpisodes.value.length;
                focusedEpisodeIndex.value = Math.min(focusedEpisodeIndex.value, Math.max(epCount - 1, 0));
                vodFocusArea.value = 'episode';
                scrollFocusedEpisodeIntoView();
              }
              return true;
            }
            if (e.action === 'OK') {
              if (focusedLineIndex.value !== ctx.currentLineIndex.value) {
                ctx.switchLine(focusedLineIndex.value);
                nextTick(syncEpisodeFocus);
              }
              return true;
            }
            return false;
          }

          // 剧集区间分组焦点
          if (area === 'group') {
            const groupCount = ctx.epGroups.value.length;
            if (e.action === 'LEFT' || e.action === 'RIGHT') {
              const delta = e.action === 'LEFT' ? -1 : 1;
              focusedGroupIndex.value = Math.min(Math.max(focusedGroupIndex.value + delta, 0), Math.max(groupCount - 1, 0));
              ctx.activeGroupIndex.value = focusedGroupIndex.value;
              focusedEpisodeIndex.value = 0;
              scrollFocusedGroupIntoView();
              return true;
            }
            if (e.action === 'UP') {
              if (ctx.activeVideo.value.lines.length > 1) {
                vodFocusArea.value = 'line';
                scrollFocusedLineIntoView();
              } else {
                vodFocusArea.value = 'player';
              }
              return true;
            }
            if (e.action === 'DOWN') {
              vodFocusArea.value = 'episode';
              focusedEpisodeIndex.value = 0;
              scrollFocusedEpisodeIntoView();
              return true;
            }
            if (e.action === 'OK') {
              ctx.activeGroupIndex.value = focusedGroupIndex.value;
              focusedEpisodeIndex.value = 0;
              vodFocusArea.value = 'episode';
              scrollFocusedEpisodeIntoView();
              return true;
            }
            return false;
          }

          // 剧集网格焦点
          if (area === 'episode') {
            const episodes = ctx.activeGroupEpisodes.value;
            if (episodes.length === 0) {
              vodFocusArea.value = 'player';
              return true;
            }
            const cols = getGridColumnCount('.episodes-grid', 6);
            const lastIdx = episodes.length - 1;

            if (e.action === 'LEFT') {
              focusedEpisodeIndex.value = Math.max(focusedEpisodeIndex.value - 1, 0);
              scrollFocusedEpisodeIntoView();
              return true;
            }
            if (e.action === 'RIGHT') {
              focusedEpisodeIndex.value = Math.min(focusedEpisodeIndex.value + 1, lastIdx);
              scrollFocusedEpisodeIntoView();
              return true;
            }
            if (e.action === 'UP') {
              const prev = focusedEpisodeIndex.value - cols;
              if (prev >= 0) {
                focusedEpisodeIndex.value = prev;
                scrollFocusedEpisodeIntoView();
              } else if (ctx.epGroups.value.length > 1) {
                focusedGroupIndex.value = ctx.activeGroupIndex.value;
                vodFocusArea.value = 'group';
                scrollFocusedGroupIntoView();
              } else if (ctx.activeVideo.value.lines.length > 1) {
                vodFocusArea.value = 'line';
                scrollFocusedLineIntoView();
              } else {
                vodFocusArea.value = 'player';
              }
              return true;
            }
            if (e.action === 'DOWN') {
              const next = focusedEpisodeIndex.value + cols;
              if (next <= lastIdx) {
                focusedEpisodeIndex.value = next;
                scrollFocusedEpisodeIntoView();
              } else if (focusedEpisodeIndex.value < lastIdx) {
                focusedEpisodeIndex.value = lastIdx;
                scrollFocusedEpisodeIntoView();
              }
              return true;
            }
            if (e.action === 'OK') {
              const ep = episodes[focusedEpisodeIndex.value];
              if (ep) {
                ctx.playEpisode(ep);
                vodFocusArea.value = 'player';
              }
              return true;
            }
            return false;
          }

          return false;
        }

        // B.2 频道分类胶囊栏焦点
        if (vodFocusArea.value === 'vod-cat' && hasVodCatBar() && ctx.vodCategories && ctx.selectedVodCategory) {
          const cats = ctx.vodCategories.value;
          const curCatIdx = Math.max(0, cats.indexOf(ctx.selectedVodCategory.value));
          if (e.action === 'LEFT') {
            ctx.selectedVodCategory.value = cats[Math.max(0, curCatIdx - 1)];
            scrollVodCatIntoView();
            return true;
          }
          if (e.action === 'RIGHT') {
            ctx.selectedVodCategory.value = cats[Math.min(cats.length - 1, curCatIdx + 1)];
            scrollVodCatIntoView();
            return true;
          }
          if (e.action === 'DOWN' || e.action === 'OK') {
            vodFocusArea.value = 'grid';
            focusedVodIndex.value = 0;
            scrollToFocusedVod();
            return true;
          }
          if (e.action === 'UP') {
            vodFocusArea.value = 'header';
            if (!headerFocusKeys.value.includes(headerFocusKey.value)) {
              headerFocusKey.value = 'nav-vod';
            }
            scrollHeaderFocusIntoView();
            return true;
          }
          if (e.action === 'BACK') {
            if (ctx.selectedVodCategory.value !== '全部') {
              ctx.selectedVodCategory.value = '全部';
              scrollVodCatIntoView();
            } else {
              vodFocusArea.value = 'grid';
              scrollToFocusedVod();
            }
            return true;
          }
          return true;
        }

        // B.3 影视点播海报网格方向键移动（动态列数，适配不同电视分辨率）
        const cols = getGridColumnCount('.video-grid', 4);
        if (e.action === 'RIGHT') {
          focusedVodIndex.value = Math.min(focusedVodIndex.value + 1, ctx.videoList.value.length - 1);
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'LEFT') {
          focusedVodIndex.value = Math.max(focusedVodIndex.value - 1, 0);
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'DOWN') {
          const nextIdx = focusedVodIndex.value + cols;
          if (nextIdx >= ctx.videoList.value.length - 2) {
            ctx.loadNextPage();
          }
          focusedVodIndex.value = Math.min(nextIdx, ctx.videoList.value.length - 1);
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'UP') {
          const prevIdx = focusedVodIndex.value - cols;
          if (prevIdx < 0) {
            // 第一行继续向上 → 有分类胶囊栏时先进入分类，否则进入顶部栏
            if (hasVodCatBar()) {
              vodFocusArea.value = 'vod-cat';
              scrollVodCatIntoView();
            } else {
              vodFocusArea.value = 'header';
              if (!headerFocusKeys.value.includes(headerFocusKey.value)) {
                headerFocusKey.value = 'nav-vod';
              }
              scrollHeaderFocusIntoView();
            }
            return true;
          }
          focusedVodIndex.value = prevIdx;
          scrollToFocusedVod();
          return true;
        } else if (e.action === 'OK') {
          const item = ctx.videoList.value[focusedVodIndex.value];
          if (item) {
            ctx.selectVideo(item);
          }
          return true;
        } else if (e.action === 'BACK') {
          // 搜索结果页先返回首页；首页再次按返回则触发“双击退出应用”
          if (ctx.searchKeyword.value.trim()) {
            ctx.goHome();
          } else {
            handleTvExitApp();
          }
          return true;
        } else if (e.action === 'MENU') {
          return true;
        }
      }

      return false;
    });

    return () => {
      unregisterKey();
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointerdown', onPointerDown);
      }
    };
  };

  return {
    // 状态
    isTvFocusActive,
    isLiveFullscreen,
    liveFocusArea,
    focusedLiveChannelIndex,
    focusedLiveCatIndex,
    focusedLiveChannelEl,
    showTvOsd,
    showTvDrawer,
    showTvMainMenu,
    tvChannelNumberInput,
    focusedVodIndex,
    vodFocusArea,
    headerFocusKey,
    focusedLineIndex,
    focusedGroupIndex,
    focusedEpisodeIndex,
    // 方法
    onSelectLiveChannel,
    selectLiveCategory,
    triggerTvOsd,
    playPrevChannel,
    playNextChannel,
    onTvSelectCategory,
    forceExitApp,
    setupTvRemoteKeys,
  };
}
