import { ref, computed, nextTick, watch, type Ref, type ComputedRef } from 'vue';
import type { LiveChannel, LiveCategory } from '../types/live';
import type { VideoDetail, VideoEpisode } from '../types/video';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { TvRemoteService, type TvKeyEvent } from '../services/tvRemoteService';
import { collectVisibleFocusables, findNextSpatialElement, findNextSpatialElementRowAware, type NavDirection } from '../utils/spatialNav';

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
  openCacheManager?: () => void;
  showLiveChannelDrawer?: Ref<boolean>;
  showVodEpisodeSheet?: Ref<boolean>;
  isElectron: Ref<boolean>;
  filteredLiveChannels: ComputedRef<LiveChannel[]>;
  currentLiveChannel: Ref<LiveChannel | null>;
  selectedLiveCategory: Ref<LiveCategory>;
  liveCategories: LiveCategory[];
  /** 当前是否已配置 M3U 直播源 */
  liveSourceConfigured?: Ref<boolean>;
  /** 当前直播源是否包含任意频道（用于区分「源为空/未配置」与「分类筛选为空」） */
  hasAnyLiveChannels?: Ref<boolean>;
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
  const liveFocusArea = ref<'channel' | 'cat' | 'spatial'>('channel');
  const focusedLiveChannelIndex = ref(0);
  const focusedLiveCatIndex = ref(0);
  const focusedLiveChannelEl = ref<any>(null);

  // 通用 DOM 空间焦点（覆盖播放页顶栏/简介/排序/相关推荐、首页轮播/继续观看、直播 HUD/抽屉按钮）
  const spatialFocusedEl = ref<HTMLElement | null>(null);
  const clearSpatialFocus = () => {
    if (spatialFocusedEl.value) {
      spatialFocusedEl.value.removeAttribute('data-tv-focused');
      spatialFocusedEl.value = null;
    }
  };
  const setSpatialFocus = (el: HTMLElement | null) => {
    clearSpatialFocus();
    if (!el) return;
    el.setAttribute('data-tv-focused', 'true');
    spatialFocusedEl.value = el;
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  };

  // TV 专版遥控状态与抽屉管理
  const showTvOsd = ref(false);
  let tvOsdTimer: any = null;
  const showTvDrawer = ref(false);
  const showTvMainMenu = ref(false);
  const tvChannelNumberInput = ref('');
  let tvNumInputTimer: any = null;
  const focusedVodIndex = ref(0);

  // 影视点播焦点区域：顶部栏 / 首页轮播与继续观看 / 频道分类 / 海报网格 / 播放器 / 线路 / 剧集分组 / 剧集网格 / 播放页空间按钮
  const vodFocusArea = ref<
    'header' | 'home-spatial' | 'vod-cat' | 'grid' | 'player' | 'line' | 'group' | 'episode' | 'vod-spatial'
  >('grid');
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
    keys.push('settings', 'cache', 'favorites', 'history');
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
    if (list.length > 0) {
      const preferred = list.find(el => el.hasAttribute('data-modal-autofocus'));
      focusModalElement(preferred || list[0]);
    }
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
      case 'cache':
        ctx.openCacheManager?.();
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
    clearSpatialFocus();
    if (id && ctx.currentNavMode.value === 'vod') {
      vodFocusArea.value = 'player';
      nextTick(syncEpisodeFocus);
    } else if (!id) {
      vodFocusArea.value = 'grid';
    }
  });

  // 切换导航模式后修正焦点项，避免指向已隐藏的按钮
  watch(() => ctx.currentNavMode.value, (mode) => {
    clearSpatialFocus();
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

  // 进入直播全屏或打开/关闭抽屉时同步焦点并定位到当前播放频道
  watch(isLiveFullscreen, (full) => {
    clearSpatialFocus();
    if (full) {
      vodFocusArea.value = 'grid';
    } else if (ctx.currentNavMode.value === 'live') {
      liveFocusArea.value = 'channel';
      syncLiveChannelFocus();
      scrollFocusedLiveChannelIntoView();
    }
  });

  if (ctx.showLiveChannelDrawer) {
    watch(ctx.showLiveChannelDrawer, (open) => {
      clearSpatialFocus();
      if (open) {
        liveFocusArea.value = 'channel';
        syncLiveChannelFocus();
        nextTick(() => {
          scrollFocusedLiveChannelIntoView();
          setTimeout(scrollFocusedLiveChannelIntoView, 60);
        });
      }
    });
  }

  if (ctx.showVodEpisodeSheet) {
    watch(ctx.showVodEpisodeSheet, (open) => {
      clearSpatialFocus();
      if (open) {
        nextTick(() => {
          const sheet = document.querySelector('.vod-ep-sheet');
          const items = collectVisibleFocusables(sheet);
          const active = items.find(el => el.classList.contains('active')) || items[0] || null;
          setSpatialFocus(active);
        });
      }
    });
  }

  // 切换剧集分组后同步分组焦点与剧集索引
  watch(() => ctx.activeGroupIndex.value, (idx) => {
    if (vodFocusArea.value !== 'group') {
      focusedGroupIndex.value = idx;
    }
    const len = ctx.activeGroupEpisodes.value.length;
    focusedEpisodeIndex.value = len > 0 ? Math.min(focusedEpisodeIndex.value, len - 1) : 0;
  });

  const openLiveChannelDrawerAndFocusCurrent = () => {
    clearSpatialFocus();
    if (ctx.showLiveChannelDrawer) {
      ctx.showLiveChannelDrawer.value = true;
    }
    liveFocusArea.value = 'channel';
    syncLiveChannelFocus();
    nextTick(() => {
      scrollFocusedLiveChannelIntoView();
      setTimeout(scrollFocusedLiveChannelIntoView, 60);
    });
  };

  const getHomeExtraFocusables = (): HTMLElement[] =>
    collectVisibleFocusables(
      document.querySelector('.video-catalog-section'),
      '.home-hero-banner button, .home-hero-banner .hero-poster-showcase, .continue-watch-section button, .continue-watch-section .continue-card'
    );

  const getVodSpatialFocusables = (): HTMLElement[] =>
    collectVisibleFocusables(
      document.querySelector('.vod-player-page'),
      '.vod-page-topbar button, .vod-mobile-float-back, .desktop-only-fav, .desc-toggle-btn, .vod-mobile-actions button:not([disabled]), .line-tabs button, .ep-sort-btn, .vod-all-eps-btn, .vod-ep-rail-card, .ep-group-tabs button, .episodes-grid button, .vod-related-card'
    );

  const enterVodSpatialAt = (selector: string, pickLast = false): boolean => {
    const items = collectVisibleFocusables(document.querySelector('.vod-player-page'), selector);
    if (items.length === 0) return false;
    vodFocusArea.value = 'vod-spatial';
    setSpatialFocus(pickLast ? items[items.length - 1] : items[0]);
    return true;
  };

  const enterHomeSpatial = (pickLast = false): boolean => {
    const items = getHomeExtraFocusables();
    if (items.length === 0) return false;
    vodFocusArea.value = 'home-spatial';
    setSpatialFocus(pickLast ? items[items.length - 1] : items[0]);
    return true;
  };

  /** 注册遥控按键监听，返回注销函数 */
  const setupTvRemoteKeys = (): (() => void) => {
    const onPointerDown = () => {
      clearSpatialFocus();
      // 触摸/鼠标操作时一律隐藏遥控焦点框：
      // 模拟器/部分盒子会被误判为 TV 设备，若不隐藏，点第 1 集后
      // 遥控焦点仍停在第 2 集，看起来像「两集同时被选中」。
      // 之后只要按遥控方向键，焦点框会重新出现（见下方 onKey）。
      isTvFocusActive.value = false;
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
          // 弹窗内存在子层级（例如 TV 屏幕键盘）时，先返回上一层而不是直接关闭整个设置
          const overlay = getVisibleModalOverlay();
          const modalBack = overlay?.querySelector<HTMLElement>('[data-modal-back]');
          if (modalBack && isElementVisible(modalBack)) {
            modalBack.click();
            return true;
          }
          if (ctx.showLibraryModal.value || ctx.showSettingsModal.value) {
            ctx.showLibraryModal.value = false;
            ctx.showSettingsModal.value = false;
          } else {
            // 其他弹窗（如投屏）不在 App 上下文中，直接点击它的关闭按钮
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

      // 0.2 顶部栏焦点（点播首页）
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
            vodFocusArea.value = 'player';
            nextTick(() => {
              document.querySelector('.player-left')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            });
          } else if (enterHomeSpatial(false)) {
            return true;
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

        // A.1 全屏直播模式（TvLiveOverlay 全权接管 OK / MENU / 抽屉 / 主菜单 / 上下台）
        if (isLiveFullscreen.value) {
          // 未配置直播源 / 直播源为空：给遥控器一个直达设置的入口
          if (!ctx.hasAnyLiveChannels?.value) {
            if (e.action === 'OK') {
              ctx.showSettingsModal.value = true;
              return true;
            }
            if (e.action === 'MENU') {
              showTvMainMenu.value = true;
              return true;
            }
            if (e.action === 'BACK') {
              isLiveFullscreen.value = false;
              return true;
            }
            if (['UP', 'DOWN', 'LEFT', 'RIGHT'].includes(e.action)) {
              return true;
            }
          }
          if (e.action === 'BACK') {
            if (showTvDrawer.value) {
              showTvDrawer.value = false;
              return true;
            }
            if (showTvMainMenu.value) {
              showTvMainMenu.value = false;
              return true;
            }
            isLiveFullscreen.value = false;
            return true;
          }
          return false;
        }

        // A.2 沉浸直播页（非全屏或桌面/手机态）
        if (showTvMainMenu.value) {
          return false;
        }

        const isDrawerOpen =
          Boolean(document.querySelector('.live-drawer-panel')) ||
          Boolean(ctx.showLiveChannelDrawer?.value);

        // A.2.1 抽屉收起时：OK 或 MENU 呼出频道选择并聚焦到当前正在播放的频道；方向键操控全部 HUD 按钮
        if (!isDrawerOpen) {
          if (e.action === 'MENU') {
            openLiveChannelDrawerAndFocusCurrent();
            return true;
          }
          if (e.action === 'OK') {
            if (spatialFocusedEl.value && document.body.contains(spatialFocusedEl.value)) {
              const target = spatialFocusedEl.value;
              clearSpatialFocus();
              target.click();
              return true;
            }
            openLiveChannelDrawerAndFocusCurrent();
            return true;
          }
          if (['UP', 'DOWN', 'LEFT', 'RIGHT'].includes(e.action)) {
            const dir = e.action as NavDirection;
            // HUD 可能已自动淡出：先在直播页上派发一次 mousemove 呼出悬浮控条，
            // 再等一帧收集按钮，保证「任意方向键都能进入按钮区」而不是按了没反应。
            document.querySelector('.live-immersion-page')?.dispatchEvent(
              new MouseEvent('mousemove', { bubbles: true })
            );
            nextTick(() => {
              // 可达范围 = 顶部/底部悬浮 HUD 按钮 + ArtPlayer 底部控制条按钮（暂停/音量/设置/画中画/全屏），
              // 确保画面上所有可见的操作按钮都能用遥控器到达。
              // 横向移动用「同行优先」：避免被斜上方另一行按钮截胡，导致同行按钮永远到不了
              const hudBtns = collectVisibleFocusables(
                document.querySelector('.live-immersion-page'),
                '.live-hud-top button, .live-hud-bottom button, .art-bottom .art-control'
              );
              if (hudBtns.length === 0) return;
              const next = spatialFocusedEl.value
                ? findNextSpatialElementRowAware(spatialFocusedEl.value, hudBtns, dir)
                : (dir === 'LEFT' || dir === 'UP' ? hudBtns[hudBtns.length - 1] : hudBtns[0]);
              if (next) {
                setSpatialFocus(next);
              }
            });
            return true;
          }
          if (e.action === 'BACK') {
            if (spatialFocusedEl.value) {
              clearSpatialFocus();
              return true;
            }
            handleTvExitApp();
            return true;
          }
          return false;
        }

        // A.2.2 左侧半透明双栏抽屉打开中：全按钮可达（顶栏刷新/关闭、搜索框、分类、频道、收藏星标）
        const catCols = getGridColumnCount('.iptv-categories', 1);
        const catLen = ctx.liveCategories.length;

        if (liveFocusArea.value === 'spatial') {
          const isStarFocused = Boolean(spatialFocusedEl.value?.classList.contains('iptv-fav-star'));
          const drawerTopSelector = TvRemoteService.isTvDevice()
            ? '.live-drawer-topbar button'
            : '.live-drawer-topbar button, .live-drawer-search input';
          const drawerTopItems = collectVisibleFocusables(
            document.querySelector('.live-drawer-panel'),
            drawerTopSelector
          );

          if (e.action === 'OK') {
            const el = spatialFocusedEl.value;
            if (el) {
              if (el.tagName === 'INPUT') {
                el.focus();
              } else {
                el.click();
              }
            }
            return true;
          }
          if (e.action === 'BACK') {
            clearSpatialFocus();
            liveFocusArea.value = 'channel';
            return true;
          }
          if (isStarFocused) {
            if (e.action === 'LEFT') {
              clearSpatialFocus();
              liveFocusArea.value = 'channel';
              return true;
            }
            if (e.action === 'RIGHT') {
              if (TvRemoteService.isTvDevice()) {
                clearSpatialFocus();
                isLiveFullscreen.value = true;
              }
              return true;
            }
            if (e.action === 'UP') {
              if (focusedLiveChannelIndex.value > 0) {
                focusedLiveChannelIndex.value--;
                scrollFocusedLiveChannelIntoView();
                nextTick(() => {
                  const star = document.querySelectorAll<HTMLElement>('.live-drawer-list .iptv-channel-item')[focusedLiveChannelIndex.value]
                    ?.querySelector<HTMLElement>('.iptv-fav-star');
                  if (star) setSpatialFocus(star);
                });
              } else if (drawerTopItems.length > 0) {
                setSpatialFocus(drawerTopItems[0]);
              }
              return true;
            }
            if (e.action === 'DOWN') {
              if (focusedLiveChannelIndex.value < ctx.filteredLiveChannels.value.length - 1) {
                focusedLiveChannelIndex.value++;
                scrollFocusedLiveChannelIntoView();
                nextTick(() => {
                  const star = document.querySelectorAll<HTMLElement>('.live-drawer-list .iptv-channel-item')[focusedLiveChannelIndex.value]
                    ?.querySelector<HTMLElement>('.iptv-fav-star');
                  if (star) setSpatialFocus(star);
                });
              }
              return true;
            }
          } else {
            // 抽屉顶栏按钮（🔄 同步源 / ✕ 关闭 / 搜索框）
            if (e.action === 'LEFT' || e.action === 'RIGHT') {
              const next = findNextSpatialElement(spatialFocusedEl.value, drawerTopItems, e.action);
              if (next) setSpatialFocus(next);
              return true;
            }
            if (e.action === 'UP') {
              if (spatialFocusedEl.value?.classList.contains('iptv-search-input')) {
                const topBtns = collectVisibleFocusables(document.querySelector('.live-drawer-topbar'), 'button');
                if (topBtns.length > 0) {
                  setSpatialFocus(topBtns[0]);
                  return true;
                }
              }
              if (TvRemoteService.isTvDevice()) {
                clearSpatialFocus();
                showTvMainMenu.value = true;
              }
              return true;
            }
            if (e.action === 'DOWN') {
              const next = findNextSpatialElement(spatialFocusedEl.value, drawerTopItems, 'DOWN');
              if (next) {
                setSpatialFocus(next);
                return true;
              }
              clearSpatialFocus();
              liveFocusArea.value = 'channel';
              syncLiveChannelFocus();
              scrollFocusedLiveChannelIntoView();
              return true;
            }
          }
          return true;
        }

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
              const topItems = collectVisibleFocusables(
                document.querySelector('.live-drawer-panel'),
                TvRemoteService.isTvDevice() ? '.live-drawer-topbar button' : '.live-drawer-search input, .live-drawer-topbar button'
              );
              if (topItems.length > 0) {
                liveFocusArea.value = 'spatial';
                setSpatialFocus(topItems[topItems.length - 1]);
              } else {
                liveFocusArea.value = 'cat';
                syncLiveCategoryFocus();
              }
            }
            return true;
          } else if (liveFocusArea.value === 'cat') {
            const curIdx = ctx.liveCategories.indexOf(ctx.selectedLiveCategory.value);
            const prevCatIdx = curIdx - catCols;
            if (prevCatIdx >= 0) {
              selectLiveCategory(ctx.liveCategories[prevCatIdx], prevCatIdx);
            } else {
              const topItems = collectVisibleFocusables(document.querySelector('.live-drawer-topbar'), 'button');
              if (topItems.length > 0) {
                liveFocusArea.value = 'spatial';
                setSpatialFocus(topItems[0]);
              } else {
                showTvMainMenu.value = true;
              }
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
            const channelEls = document.querySelectorAll<HTMLElement>('.live-drawer-list .iptv-channel-item');
            const starBtn = channelEls[focusedLiveChannelIndex.value]?.querySelector<HTMLElement>('.iptv-fav-star');
            if (starBtn) {
              liveFocusArea.value = 'spatial';
              setSpatialFocus(starBtn);
            } else if (TvRemoteService.isTvDevice()) {
              isLiveFullscreen.value = true;
            }
            return true;
          }
        } else if (e.action === 'OK') {
          if (liveFocusArea.value === 'channel') {
            const ch = ctx.filteredLiveChannels.value[focusedLiveChannelIndex.value];
            if (ch) {
              ctx.playLiveChannel(ch);
            } else if (!ctx.hasAnyLiveChannels?.value) {
              // 未配置直播源 / 源为空：抽屉内按 OK 直接进入直播源设置
              ctx.showSettingsModal.value = true;
            }
            return true;
          } else if (liveFocusArea.value === 'cat') {
            liveFocusArea.value = 'channel';
            syncLiveChannelFocus();
            scrollFocusedLiveChannelIntoView();
            return true;
          }
        } else if (e.action === 'BACK') {
          if (!TvRemoteService.isTvDevice() && ctx.showLiveChannelDrawer?.value) {
            ctx.showLiveChannelDrawer.value = false;
            return true;
          }
          handleTvExitApp();
          return true;
        } else if (e.action === 'MENU') {
          if (TvRemoteService.isTvDevice()) {
            showTvMainMenu.value = true;
          } else if (ctx.showLiveChannelDrawer) {
            ctx.showLiveChannelDrawer.value = false;
          }
          return true;
        }
        return false;
      }

      // B. 影视点播模式下的遥控交互
      if (ctx.currentNavMode.value === 'vod') {
        // B.0 点播全部选集底部抽屉打开时：将遥控焦点限制在抽屉内
        if (ctx.showVodEpisodeSheet?.value) {
          const sheet = document.querySelector('.vod-ep-sheet');
          const items = collectVisibleFocusables(sheet);
          if (e.action === 'BACK') {
            clearSpatialFocus();
            ctx.showVodEpisodeSheet.value = false;
            return true;
          }
          if (['UP', 'DOWN', 'LEFT', 'RIGHT'].includes(e.action)) {
            const next = findNextSpatialElement(spatialFocusedEl.value, items, e.action as NavDirection);
            if (next) setSpatialFocus(next);
            return true;
          }
          if (e.action === 'OK') {
            spatialFocusedEl.value?.click();
            return true;
          }
          return true;
        }

        // B.1 独立点播播放页：播放器 / 线路 / 分组 / 剧集 / 顶栏与简介相关推荐空间按钮
        if (ctx.activeVideo.value) {
          const area = vodFocusArea.value;

          if (e.action === 'MENU') {
            return true;
          }

          if (e.action === 'BACK') {
            if (area !== 'player') {
              clearSpatialFocus();
              vodFocusArea.value = 'player';
              return true;
            }
            if (typeof document !== 'undefined' && document.fullscreenElement) {
              document.exitFullscreen().catch(() => {});
              return true;
            }
            ctx.closePlayer();
            return true;
          }

          // 空间焦点（覆盖播放页顶栏按钮、追番/简介展开/正倒序、移动端横滑选集、下方相关推荐卡片）
          if (area === 'vod-spatial') {
            const items = getVodSpatialFocusables();
            if (['UP', 'DOWN', 'LEFT', 'RIGHT'].includes(e.action)) {
              const dir = e.action as NavDirection;
              const next = findNextSpatialElement(spatialFocusedEl.value, items, dir);
              if (next) {
                setSpatialFocus(next);
                return true;
              }
              const cur = spatialFocusedEl.value;
              // 顶部栏向下或右侧栏向左离开边缘时，回到播放器焦点
              if (
                (dir === 'DOWN' && cur?.closest('.vod-page-topbar, .vod-mobile-float-back')) ||
                (dir === 'LEFT' && cur?.closest('.vod-detail-panel'))
              ) {
                clearSpatialFocus();
                vodFocusArea.value = 'player';
                document.querySelector('.player-left')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return true;
              }
              // 相关推荐向上回到选集区或播放器
              if (dir === 'UP' && cur?.closest('.vod-related-section')) {
                clearSpatialFocus();
                if (ctx.activeGroupEpisodes.value.length > 0 && collectVisibleFocusables(document.querySelector('.episodes-grid')).length > 0) {
                  vodFocusArea.value = 'episode';
                  scrollFocusedEpisodeIntoView();
                } else {
                  vodFocusArea.value = 'player';
                }
                return true;
              }
              return true;
            }
            if (e.action === 'OK') {
              spatialFocusedEl.value?.click();
              return true;
            }
            return false;
          }

          // 播放器焦点：左右键交给 PlayerView 快进/快退，上下键访问独立顶栏与下方/右侧操作区
          if (area === 'player') {
            const isNativeFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenElement);

            if (e.action === 'UP') {
              if (isNativeFullscreen) return false;
              if (enterVodSpatialAt('.vod-page-topbar button, .vod-mobile-float-back')) {
                return true;
              }
              return false;
            }

            if (e.action === 'OK') {
              const maskBtn = document.querySelector<HTMLElement>('.player-error-mask .retry-btn');
              if (maskBtn) {
                maskBtn.click();
                return true;
              }
              if (isNativeFullscreen) {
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
              const fsBtn = document.querySelector<HTMLElement>('.player-left .art-icon-fullscreen');
              if (fsBtn) {
                fsBtn.click();
                return true;
              }
            }

            if (e.action === 'DOWN' && !isNativeFullscreen) {
              syncEpisodeFocus();
              if (
                ctx.activeVideo.value.lines.length > 1 &&
                collectVisibleFocusables(document.querySelector('.line-tabs')).length > 0
              ) {
                vodFocusArea.value = 'line';
                scrollFocusedLineIntoView();
                return true;
              }
              if (
                ctx.epGroups.value.length > 1 &&
                collectVisibleFocusables(document.querySelector('.ep-group-tabs')).length > 0
              ) {
                vodFocusArea.value = 'group';
                scrollFocusedGroupIntoView();
                return true;
              }
              if (
                ctx.activeGroupEpisodes.value.length > 0 &&
                collectVisibleFocusables(document.querySelector('.episodes-grid')).length > 0
              ) {
                vodFocusArea.value = 'episode';
                scrollFocusedEpisodeIntoView();
                return true;
              }
              if (enterVodSpatialAt('.vod-detail-panel button, .vod-ep-rail-card, .vod-related-card')) {
                return true;
              }
            }
            return false;
          }

          // 线路选择焦点
          if (area === 'line') {
            const lineCount = ctx.activeVideo.value.lines.length;
            if (e.action === 'LEFT') {
              if (focusedLineIndex.value > 0) {
                focusedLineIndex.value--;
                scrollFocusedLineIntoView();
              } else {
                vodFocusArea.value = 'player';
              }
              return true;
            }
            if (e.action === 'RIGHT') {
              focusedLineIndex.value = Math.min(focusedLineIndex.value + 1, Math.max(lineCount - 1, 0));
              scrollFocusedLineIntoView();
              return true;
            }
            if (e.action === 'UP') {
              if (enterVodSpatialAt('.vod-detail-panel .desc-toggle-btn, .vod-detail-panel .desktop-only-fav, .vod-detail-panel .vod-action-chip, .vod-page-topbar button', true)) {
                return true;
              }
              vodFocusArea.value = 'player';
              return true;
            }
            if (e.action === 'DOWN') {
              if (
                ctx.epGroups.value.length > 1 &&
                collectVisibleFocusables(document.querySelector('.ep-group-tabs')).length > 0
              ) {
                focusedGroupIndex.value = ctx.activeGroupIndex.value;
                vodFocusArea.value = 'group';
                scrollFocusedGroupIntoView();
              } else if (collectVisibleFocusables(document.querySelector('.episodes-grid')).length > 0) {
                const epCount = ctx.activeGroupEpisodes.value.length;
                focusedEpisodeIndex.value = Math.min(focusedEpisodeIndex.value, Math.max(epCount - 1, 0));
                vodFocusArea.value = 'episode';
                scrollFocusedEpisodeIntoView();
              } else if (enterVodSpatialAt('.ep-sort-btn, .vod-all-eps-btn, .vod-ep-rail-card, .vod-related-card')) {
                return true;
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
            if (e.action === 'LEFT') {
              if (focusedGroupIndex.value > 0) {
                focusedGroupIndex.value--;
                ctx.activeGroupIndex.value = focusedGroupIndex.value;
                focusedEpisodeIndex.value = 0;
                scrollFocusedGroupIntoView();
              } else {
                vodFocusArea.value = 'player';
              }
              return true;
            }
            if (e.action === 'RIGHT') {
              focusedGroupIndex.value = Math.min(focusedGroupIndex.value + 1, Math.max(groupCount - 1, 0));
              ctx.activeGroupIndex.value = focusedGroupIndex.value;
              focusedEpisodeIndex.value = 0;
              scrollFocusedGroupIntoView();
              return true;
            }
            if (e.action === 'UP') {
              if (enterVodSpatialAt('.vod-desktop-episodes .ep-sort-btn')) {
                return true;
              }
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
              if (focusedEpisodeIndex.value % cols === 0) {
                vodFocusArea.value = 'player';
              } else {
                focusedEpisodeIndex.value = Math.max(focusedEpisodeIndex.value - 1, 0);
                scrollFocusedEpisodeIntoView();
              }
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
              } else if (enterVodSpatialAt('.vod-desktop-episodes .ep-sort-btn')) {
                return true;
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
              } else if (!enterVodSpatialAt('.vod-related-card')) {
                if (focusedEpisodeIndex.value < lastIdx) {
                  focusedEpisodeIndex.value = lastIdx;
                  scrollFocusedEpisodeIntoView();
                }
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

        // B.1.5 首页轮播横幅与「继续观看」空间焦点
        if (vodFocusArea.value === 'home-spatial') {
          const items = getHomeExtraFocusables();
          if (['UP', 'DOWN', 'LEFT', 'RIGHT'].includes(e.action)) {
            const dir = e.action as NavDirection;
            const next = findNextSpatialElement(spatialFocusedEl.value, items, dir);
            if (next) {
              setSpatialFocus(next);
              return true;
            }
            if (dir === 'UP') {
              clearSpatialFocus();
              vodFocusArea.value = 'header';
              if (!headerFocusKeys.value.includes(headerFocusKey.value)) {
                headerFocusKey.value = 'nav-vod';
              }
              scrollHeaderFocusIntoView();
              return true;
            }
            if (dir === 'DOWN') {
              clearSpatialFocus();
              if (hasVodCatBar()) {
                vodFocusArea.value = 'vod-cat';
                scrollVodCatIntoView();
              } else {
                vodFocusArea.value = 'grid';
                scrollToFocusedVod();
              }
              return true;
            }
            return true;
          }
          if (e.action === 'OK') {
            spatialFocusedEl.value?.click();
            return true;
          }
          if (e.action === 'BACK') {
            clearSpatialFocus();
            vodFocusArea.value = 'grid';
            scrollToFocusedVod();
            return true;
          }
          return true;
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
            if (enterHomeSpatial(true)) {
              return true;
            }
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
            // 第一行继续向上 → 分类栏 -> 轮播/继续观看 -> 顶部栏
            if (hasVodCatBar()) {
              vodFocusArea.value = 'vod-cat';
              scrollVodCatIntoView();
            } else if (enterHomeSpatial(true)) {
              return true;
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
      clearSpatialFocus();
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
