<template>
  <section
    class="iptv-root-layout live-immersion-page"
    :class="{
      'is-tv-fullscreen': isFullscreen,
      'is-electron': isElectron,
      'has-drawer-open': effectiveDrawerOpen
    }"
    @mousemove="onMouseMove"
  >
    <!-- TV 专版全屏遥控浮层 (换台 OSD、半透明频道列表抽屉、TV 大屏主菜单) -->
    <TvLiveOverlay
      :channels="filteredChannels"
      :currentChannel="currentChannel"
      :currentCategory="currentCategory"
      :categories="categories"
      :showOsd="showTvOsd"
      :showDrawer="showTvDrawer"
      :showMainMenu="showTvMainMenu"
      :channelNumberInput="tvChannelNumberInput"
      :favoritesCount="favoritesCount"
      :historyCount="historyCount"
      :isFullscreen="isFullscreen"
      :isFavorite="isFavorite"
      :needsSourceSetup="needsSourceSetup"
      @selectChannel="$emit('selectChannel', $event)"
      @selectCategory="$emit('onTvSelectCategory', $event)"
      @prevChannel="$emit('prevChannel')"
      @nextChannel="$emit('nextChannel')"
      @closeDrawer="$emit('closeTvDrawer')"
      @openDrawer="$emit('openTvDrawer')"
      @closeMainMenu="$emit('closeTvMainMenu')"
      @openMainMenu="$emit('openTvMainMenu')"
      @selectNavMode="onOverlaySelectNavMode"
      @openFavorites="$emit('openFavorites')"
      @openHistory="$emit('openHistory')"
      @openSettings="$emit('openSettings')"
      @exitFullscreen="$emit('exitFullscreen')"
      @exitApp="$emit('exitApp')"
      @toggleFavorite="$emit('toggleFavorite', $event)"
      @refreshStream="$emit('refreshStream', true)"
    />

    <!-- 左侧边缘悬停感应条（桌面端鼠标移到最左侧自动呼出频道列表，仿电视频道 App） -->
    <div
      v-if="!isTvDevice && !effectiveDrawerOpen"
      class="live-left-edge-sensor"
      @mouseenter="openDrawerFromEdge"
    ></div>

    <!-- 全视口沉浸播放舞台 -->
    <div
      class="iptv-main-stage live-stage-viewport"
      @click="handleStageClick"
      @touchstart.passive="handleTouchStart"
      @touchend.passive="handleTouchEnd"
    >
      <template v-if="hasActiveStream && !isP2pPlaying">
        <div class="iptv-player-container live-player-shell">
          <div class="iptv-player-frame live-player-canvas">
            <PlayerView              :key="currentChannel ? `${currentChannel.id}_${liveStreamVersion}` : 'none'"
              :videoUrl="streamUrl"
              :title="currentChannel?.name || ''"
              :epName="currentChannel?.name || ''"
              :sourceName="sourceName"
              :currentLineIdx="currentLineIndex"
              :reloadSeq="liveReloadSeq"
              :initialTime="0"
              :isLive="true"
              :liveCodec="currentChannel?.codec"
              :externalError="externalError"
              @close="onPlayerEscapeClose"
              @autoSwitchLine="$emit('autoSwitchLine', $event)"
              @refreshLiveStream="$emit('refreshStream', true)"
              @requestChannelSwitch="$emit('switchToH264')"
              @playbackOk="$emit('playbackOk')"
            />
          </div>
        </div>
      </template>

      <!-- P2P（tvbus）频道：原生视频覆盖层叠加在此占位框上，频道列表/换台/全屏沿用应用原有交互 -->
      <div v-else-if="hasActiveStream" class="iptv-player-container live-player-shell">
        <div class="iptv-player-frame live-player-canvas p2p-native-frame">
          <div class="p2p-native-placeholder">📡 P2P 引擎连接中...</div>
        </div>
      </div>

      <!-- 未选择频道 / 初始化连接待机画面 -->
      <div v-else class="iptv-standby-screen">
        <div class="iptv-standby-content">
          <div class="iptv-standby-icon">📺</div>
          <h2>
            {{ loadingChannels
              ? '正在同步 M3U 直播频道...'
              : loadError
                ? '直播源加载失败'
                : needsSourceSetup
                  ? '尚未加载到直播频道'
                  : '电视直播同步就绪' }}
          </h2>
          <p v-if="loadError" class="iptv-standby-error">{{ loadError }}</p>
          <p v-else-if="needsSourceSetup">
            请在设置中检查 M3U 播放列表地址（默认 https://freetv.us.ci/live.m3u），保存后即可自动刷新频道。
          </p>
          <p v-else>按遥控器菜单键或点击屏幕可打开频道列表与设置</p>
          <div class="standby-actions">
            <button
              v-if="filteredChannels.length > 0"
              class="iptv-play-first-btn"
              @click.stop="$emit('selectChannel', filteredChannels[0])"
            >
              ▶ 立即播放首选频道（{{ filteredChannels[0].name }}）
            </button>
            <button
              v-if="needsSourceSetup || loadError"
              class="iptv-config-source-btn"
              @click.stop="$emit('openSettings')"
            >
              ⚙ 配置直播源
            </button>
            <button class="standby-back-btn" @click.stop="$emit('switchToVod')">
              ← 返回影视点播
            </button>
          </div>
        </div>
      </div>

      <!-- 悬浮顶部 HUD（点击屏幕 / 鼠标移动呼出，4 秒无操作自动隐去） -->
      <transition name="hud-fade">
        <header
          v-if="showHud && !isTvFullscreenOnly"
          class="live-hud-top"
          @click.stop
          @mouseenter="pauseHudAutoHide"
          @mouseleave="scheduleHudAutoHide"
        >
          <div class="live-hud-top-left">
            <button
              class="live-hud-back-btn"
              @click="$emit('switchToVod')"
              title="返回影视点播"
            >
              <span>←</span>
              <span>影视点播</span>
            </button>

            <div class="live-hud-channel-badge" v-if="currentChannel">
              <span class="live-hud-num" v-if="currentChannelIndex >= 0">
                {{ String(currentChannelIndex + 1).padStart(3, '0') }}
              </span>
              <img
                v-if="currentChannel.logo"
                :src="currentChannel.logo"
                :alt="currentChannel.name"
                class="live-hud-logo"
                decoding="async"
                referrerpolicy="no-referrer"
                @error="onImageError"
              />
              <span class="live-hud-name">{{ currentChannel.name }}</span>
              <span class="live-hud-live-pill">LIVE</span>
              <span
                v-if="currentChannel.codec"
                class="live-hud-codec"
                :class="{ 'is-hevc': isHevcLabel(currentChannel.codec) }"
              >
                {{ currentChannel.codec }}
              </span>
            </div>
          </div>

          <div class="live-hud-top-right">
            <button
              v-if="currentChannel"
              class="live-hud-btn"
              :class="{ 'is-fav-active': isFavorite(currentChannel.id) }"
              @click="$emit('toggleFavorite', currentChannel.id)"
              :title="isFavorite(currentChannel.id) ? '移出常看收藏' : '加入常看收藏'"
            >
              {{ isFavorite(currentChannel.id) ? '★' : '☆' }}
              <span class="hud-btn-text">收藏</span>
            </button>
            <button
              v-if="currentChannel"
              class="live-hud-btn"
              @click="$emit('refreshStream', true)"
              title="刷新当前频道直链"
            >
              🔄 <span class="hud-btn-text">刷新</span>
            </button>
            <button
              class="live-hud-btn"
              @click="$emit('openSettings')"
              title="设置"
            >
              ⚙️ <span class="hud-btn-text">设置</span>
            </button>
            <button
              class="live-hud-btn"
              @click="$emit('toggleFullscreen')"
              :title="isFullscreen ? '退出全屏 (F / Esc)' : '全屏播放 (F)'"
            >
              {{ isFullscreen ? '🗗' : '⛶' }}
              <span class="hud-btn-text">{{ isFullscreen ? '退出全屏' : '全屏' }}</span>
            </button>
          </div>
        </header>
      </transition>

      <!-- 悬浮底部 OSD 栏：频道列表 + 节目信息（换台统一走频道列表/遥控上下台键） -->
      <transition name="hud-fade">
        <footer
          v-if="showHud && !isTvFullscreenOnly"
          class="live-hud-bottom"
          @click.stop
          @mouseenter="pauseHudAutoHide"
          @mouseleave="scheduleHudAutoHide"
        >
          <button
            class="live-drawer-trigger-btn"
            @click="toggleDrawer"
            title="打开频道分类列表"
          >
            <span>📋</span>
            <span>频道列表</span>
            <span class="trigger-count">{{ filteredChannels.length }}</span>
          </button>
          <div class="live-hud-program" v-if="currentChannel">
            <span class="program-cat">{{ currentChannel.category }}</span>
            <span class="program-intro">{{ currentChannel.intro || '实时光纤直播专线 · 极速高清' }}</span>
          </div>
        </footer>
      </transition>
    </div>

    <!-- 半透明左侧双栏选台抽屉（点击屏幕右侧遮罩关闭，桌面/手机/平板统一电视频道 App 体验） -->
    <transition name="live-drawer-fade">
      <div
        v-if="effectiveDrawerOpen"
        class="live-drawer-backdrop"
        @click.self="closeDrawer"
      >
        <aside
          class="iptv-sidebar live-drawer-panel"
          @click.stop
        >
          <!-- 抽屉顶部栏 -->
          <div class="live-drawer-topbar">
            <div class="live-drawer-brand">
              <span class="iptv-logo-icon">📺</span>
              <span class="iptv-title-text">电视频道</span>
              <span class="iptv-total-badge">{{ filteredChannels.length }} 台</span>
            </div>
            <div class="live-drawer-top-actions">
              <button
                class="iptv-refresh-btn"
                @click="$emit('refreshChannels')"
                title="重新同步最新直播源"
                :disabled="loadingChannels"
              >
                <span :class="{ 'spin-icon': loadingChannels }">🔄</span>
              </button>
              <button
                class="live-drawer-close"
                @click="closeDrawer"
                title="收起频道列表"
              >
                ✕
              </button>
            </div>
          </div>

          <!-- 搜索框 -->
          <div class="live-drawer-search">
            <span class="iptv-search-icon">🔍</span>
            <input
              type="text"
              :value="searchText"
              @input="$emit('update:searchText', ($event.target as HTMLInputElement).value)"
              placeholder="搜索台名、节目或分类..."
              class="iptv-search-input"
            />
            <button
              v-if="searchText"
              class="iptv-search-clear"
              @click="$emit('update:searchText', '')"
            >
              ✕
            </button>
          </div>

          <!-- 双栏主体：左侧分类栏 + 右侧频道列表（经典电视 App 选台风格） -->
          <div class="live-drawer-columns">
            <div class="iptv-categories live-drawer-cats">
              <button
                v-for="(cat, cIdx) in categories"
                :key="cat"
                class="iptv-cat-pill"
                :class="{
                  active: currentCategory === cat,
                  'is-tv-focused': isTvFocusActive && liveFocusArea === 'cat' && focusedLiveCatIndex === cIdx
                }"
                @click="$emit('selectCategory', cat, cIdx)"
              >
                <span>{{ cat }}</span>
              </button>
            </div>

            <div class="iptv-channel-list live-drawer-list">
              <div v-if="loadingChannels" class="iptv-loading-state">
                <div class="cyber-spinner-mini"></div>
                <span>正在拉取直播源...</span>
              </div>
              <div v-else-if="filteredChannels.length === 0" class="iptv-empty-state">
                <template v-if="currentCategory === '⭐ 常看'">
                  <span>暂无收藏的常看频道</span>
                  <span class="iptv-empty-sub">点击频道右侧的 ☆ 即可加入常看</span>
                </template>
                <template v-else-if="needsSourceSetup || loadError">
                  <span>{{ loadError ? '直播源加载失败' : '尚未加载到直播频道' }}</span>
                  <span class="iptv-empty-sub">{{ loadError || '请在设置中填写 M3U 播放列表地址' }}</span>
                  <button class="iptv-empty-config-btn" @click="$emit('openSettings')">⚙ 配置直播源</button>
                </template>
                <span v-else>未匹配到相关电视频道</span>
              </div>
              <div
                v-else
                v-for="(ch, idx) in filteredChannels"
                :key="ch.id"
                :ref="el => setFocusedEl(el, idx)"
                class="iptv-channel-item"
                :class="{
                  'is-active': currentChannel?.id === ch.id,
                  'is-switching': switchingChannelId === ch.id,
                  'is-tv-focused': isTvFocusActive && liveFocusArea === 'channel' && focusedLiveChannelIndex === idx
                }"
                @click="onPickChannel(ch, idx)"
              >
                <span class="iptv-item-index">{{ String(idx + 1).padStart(3, '0') }}</span>
                <div class="iptv-item-logo">
                  <img
                    v-if="ch.logo"
                    :src="ch.logo"
                    :alt="ch.name"
                    loading="lazy"
                    decoding="async"
                    referrerpolicy="no-referrer"
                    @error="onImageError"
                  />
                  <span v-else class="iptv-item-fallback">📺</span>
                </div>
                <div class="iptv-item-content">
                  <span class="iptv-item-name" :title="ch.name">{{ ch.name }}</span>
                  <div class="iptv-item-sub">
                    <span class="iptv-sub-cat">{{ ch.category }}</span>
                    <span class="iptv-sub-intro" v-if="ch.intro">{{ ch.intro }}</span>
                  </div>
                </div>
                <div class="iptv-item-status">
                  <span class="iptv-p2p-badge" v-if="ch.isP2p">P2P</span>
                  <span class="iptv-codec-badge" :class="{ 'is-hevc': isHevcLabel(ch.codec) }" v-if="ch.codec">{{ ch.codec }}</span>
                  <button
                    class="iptv-fav-star"
                    :class="{ 'is-starred': isFavorite(ch.id) }"
                    @click.stop="$emit('toggleFavorite', ch.id)"
                    :title="isFavorite(ch.id) ? '取消常看收藏' : '加入常看收藏'"
                  >
                    {{ isFavorite(ch.id) ? '★' : '☆' }}
                  </button>
                  <span class="iptv-switching-tag" v-if="switchingChannelId === ch.id">连接中...</span>
                  <div class="iptv-sound-wave" v-else-if="currentChannel?.id === ch.id">
                    <span></span><span></span><span></span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="live-drawer-footer">
            <span>点击频道即可切换 · 点击空白处收起列表</span>
          </div>
        </aside>
      </div>
    </transition>
  </section>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue';
import type { LiveChannel, LiveCategory } from '../types/live';
import { onImageError } from '../utils/image';
import { TvRemoteService } from '../services/tvRemoteService';
import TvLiveOverlay from './TvLiveOverlay.vue';

const PlayerView = defineAsyncComponent(() => import('./PlayerView.vue'));

const props = defineProps<{
  isElectron: boolean;
  hasActiveStream: boolean;
  streamUrl: string;
  sourceName: string;
  currentLineIndex: number;
  liveStreamVersion: number;
  liveReloadSeq: number;
  externalError: string;
  filteredChannels: LiveChannel[];
  currentChannel: LiveChannel | null;
  currentCategory: LiveCategory;
  categories: LiveCategory[];
  loadingChannels: boolean;
  switchingChannelId: number | null;
  isFavorite: (id: number) => boolean;
  isFullscreen: boolean;
  needsSourceSetup?: boolean;
  loadError?: string;
  isP2pPlaying?: boolean;
  p2pTapSeq?: number;
  isTvDevice: boolean;
  isTvFocusActive: boolean;
  liveFocusArea: 'channel' | 'cat' | 'spatial';
  focusedLiveChannelIndex: number;
  focusedLiveCatIndex: number;
  showTvOsd: boolean;
  showTvDrawer: boolean;
  showTvMainMenu: boolean;
  tvChannelNumberInput: string;
  favoritesCount: number;
  historyCount: number;
  searchText: string;
  showChannelDrawer: boolean;
}>();

const emit = defineEmits<{
  (e: 'selectChannel', channel: LiveChannel): void;
  (e: 'playbackOk'): void;
  (e: 'selectChannelFromList', channel: LiveChannel, idx: number): void;
  (e: 'selectCategory', cat: LiveCategory, idx: number): void;
  (e: 'onTvSelectCategory', cat: LiveCategory): void;
  (e: 'prevChannel'): void;
  (e: 'nextChannel'): void;
  (e: 'toggleFavorite', id: number): void;
  (e: 'refreshStream', manual: boolean): void;
  (e: 'autoSwitchLine', failedUrl?: string): void;
  (e: 'switchToH264'): void;
  (e: 'switchToVod'): void;
  (e: 'openSettings'): void;
  (e: 'openFavorites'): void;
  (e: 'openHistory'): void;
  (e: 'toggleFullscreen'): void;
  (e: 'exitFullscreen'): void;
  (e: 'exitApp'): void;
  (e: 'refreshChannels'): void;
  (e: 'update:searchText', value: string): void;
  (e: 'update:showChannelDrawer', visible: boolean): void;
  (e: 'closeTvDrawer'): void;
  (e: 'openTvDrawer'): void;
  (e: 'closeTvMainMenu'): void;
  (e: 'openTvMainMenu'): void;
  (e: 'focusedElChange', el: any): void;
}>();

const isHevcLabel = (codec?: string) => /h\.?265|hevc|hvc1|hev1/i.test(codec || '');

const currentChannelIndex = computed(() => {
  if (!props.currentChannel) return -1;
  return props.filteredChannels.findIndex((c) => c.id === props.currentChannel?.id);
});

const isTvFullscreenOnly = computed(() => props.isTvDevice && props.isFullscreen);

// TV 非全屏态保持抽屉可见以衔接 useTvRemote 的上下左右焦点；非 TV 端由 showChannelDrawer 悬浮控制
const effectiveDrawerOpen = computed(() => {
  if (props.isTvDevice && !props.isFullscreen) return true;
  return props.showChannelDrawer;
});

// HUD 显隐管理：进入时展示 4 秒后淡出，点击屏幕/移动鼠标再次呼出
const hudVisible = ref(true);
let hudTimer: ReturnType<typeof setTimeout> | null = null;
let hudPinnedByHover = false;

const showHud = computed(() => hudVisible.value || !props.hasActiveStream);

const clearHudTimer = () => {
  if (hudTimer) {
    clearTimeout(hudTimer);
    hudTimer = null;
  }
};

const hasHudRemoteFocus = () =>
  typeof document !== 'undefined' &&
  Boolean(document.querySelector('.live-hud-top [data-tv-focused="true"], .live-hud-bottom [data-tv-focused="true"]'));

const scheduleHudAutoHide = () => {
  hudPinnedByHover = false;
  clearHudTimer();
  if (!props.hasActiveStream || effectiveDrawerOpen.value) return;
  hudTimer = setTimeout(() => {
    if (!hudPinnedByHover && !effectiveDrawerOpen.value && !hasHudRemoteFocus()) {
      hudVisible.value = false;
    }
    hudTimer = null;
  }, 4000);
};

const revealHud = () => {
  hudVisible.value = true;
  scheduleHudAutoHide();
};

const pauseHudAutoHide = () => {
  hudPinnedByHover = true;
  clearHudTimer();
};

let lastMouseRevealAt = 0;
const onMouseMove = () => {
  if (props.isTvDevice) return;
  const now = Date.now();
  if (now - lastMouseRevealAt < 250 && hudVisible.value) return;
  lastMouseRevealAt = now;
  revealHud();
};

const toggleDrawer = () => {
  const next = !props.showChannelDrawer;
  emit('update:showChannelDrawer', next);
  if (next) {
    hudVisible.value = true;
    clearHudTimer();
  } else {
    scheduleHudAutoHide();
  }
};

const openDrawerFromEdge = () => {
  if (!props.showChannelDrawer) {
    emit('update:showChannelDrawer', true);
    hudVisible.value = true;
    clearHudTimer();
  }
};

const closeDrawer = () => {
  emit('update:showChannelDrawer', false);
  scheduleHudAutoHide();
};

const onPlayerEscapeClose = () => {
  if (props.showChannelDrawer) {
    closeDrawer();
    return;
  }
  if (props.isFullscreen) {
    emit('exitFullscreen');
  }
};

const onOverlaySelectNavMode = (mode: 'vod' | 'live') => {
  if (mode === 'vod') {
    emit('switchToVod');
  }
};

const setFocusedEl = (el: any, idx: number) => {
  if (idx === props.focusedLiveChannelIndex && props.liveFocusArea === 'channel') {
    emit('focusedElChange', el);
  }
};

const onPickChannel = (ch: LiveChannel, idx: number) => {
  emit('selectChannelFromList', ch, idx);
  // 手机/桌面在非 TV 模式选完频道后延迟一拍保留抽屉或轻触切换：电视频道 App 通常允许继续看或点空白关闭，小屏自动收起更顺畅
  if (!props.isTvDevice && typeof window !== 'undefined' && window.innerWidth <= 900) {
    closeDrawer();
  }
};

// 点击舞台空白/视频区域呼出或隐藏悬浮 HUD（避免拦截错误遮罩或控件按钮）
const isInteractiveTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('.player-error-mask, button, input, .live-hud-top, .live-hud-bottom, .live-drawer-panel')
  );
};

let lastTouchEndAt = 0;
const handleStageClick = (e: MouseEvent) => {
  if (Date.now() - lastTouchEndAt < 450) return;
  if (isInteractiveTarget(e.target)) return;
  if (effectiveDrawerOpen.value && !props.isTvDevice) {
    closeDrawer();
    return;
  }
  if (hudVisible.value) {
    hudVisible.value = false;
    clearHudTimer();
  } else {
    revealHud();
  }
};

// 手机端触屏手势：轻点切换 HUD 显隐（上下台功能已移除，换台统一走频道列表）
let touchStartX = 0;
let touchStartY = 0;
let touchStartedOnControl = false;

const handleTouchStart = (e: TouchEvent) => {
  touchStartedOnControl = isInteractiveTarget(e.target);
  if (touchStartedOnControl || effectiveDrawerOpen.value || e.touches.length !== 1) return;
  touchStartX = e.touches[0].clientX;
  touchStartY = e.touches[0].clientY;
};

const handleTouchEnd = (e: TouchEvent) => {
  lastTouchEndAt = Date.now();
  if (touchStartedOnControl || effectiveDrawerOpen.value || e.changedTouches.length !== 1) return;
  const absX = Math.abs(e.changedTouches[0].clientX - touchStartX);
  const absY = Math.abs(e.changedTouches[0].clientY - touchStartY);

  // 轻点切换 HUD
  if (absX < 14 && absY < 14) {
    if (hudVisible.value) {
      hudVisible.value = false;
      clearHudTimer();
    } else {
      revealHud();
    }
  }
};

const scrollActiveChannelCenter = () => {
  const activeItem = document.querySelector<HTMLElement>('.live-drawer-list .iptv-channel-item.is-active');
  if (activeItem) {
    activeItem.scrollIntoView({ behavior: 'auto', block: 'center' });
  }
};

// 抽屉打开时自动滚动当前播放频道到中间位置（兼容滑入动画延迟）
watch(effectiveDrawerOpen, (open) => {
  if (open) {
    nextTick(() => {
      scrollActiveChannelCenter();
      setTimeout(scrollActiveChannelCenter, 60);
    });
  }
});

// 换台时短暂亮起 HUD 让用户确认台名
watch(() => props.currentChannel?.id, () => {  if (props.currentChannel) {
    revealHud();
  }
});

// P2P 原生视频被点击：与点击播放器一致，切换 HUD 显隐
watch(() => props.p2pTapSeq, () => {
  if (!props.hasActiveStream || effectiveDrawerOpen.value) return;
  if (hudVisible.value) {
    hudVisible.value = false;
    clearHudTimer();
  } else {
    revealHud();
  }
});

let unregisterRemoteHudWake: (() => void) | null = null;

onMounted(() => {
  revealHud();
  unregisterRemoteHudWake = TvRemoteService.onKey((e) => {
    if (!effectiveDrawerOpen.value && !props.isFullscreen) {
      if (e.action === 'BACK' && hudVisible.value && !hasHudRemoteFocus()) {
        return false;
      }
      if (['UP', 'DOWN', 'LEFT', 'RIGHT', 'OK', 'MENU'].includes(e.action)) {
        revealHud();
      }
    }
    return false;
  });
});

onBeforeUnmount(() => {
  if (unregisterRemoteHudWake) {
    unregisterRemoteHudWake();
    unregisterRemoteHudWake = null;
  }
  clearHudTimer();
});
</script>

<style scoped>
.live-immersion-page {
  position: relative;
  width: 100%;
  /* 旧 WebView 不支持 dvh 时回退 100vh，避免高度链塌陷成黑屏有声没影 */
  height: 100vh;
  height: 100dvh;
  min-height: 360px;
  background: #000;
  overflow: hidden;
}

.live-immersion-page.is-electron {
  height: calc(100vh - 38px);
}

.live-immersion-page.is-tv-fullscreen {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  z-index: var(--z-titlebar);
}

.live-left-edge-sensor {
  position: absolute;
  top: 70px;
  bottom: 70px;
  left: 0;
  width: 20px;
  z-index: 35;
}

.live-stage-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
}

.live-player-shell,
.live-player-canvas {
  width: 100%;
  height: 100%;
}

.live-player-canvas :deep(.player-container) {
  border-radius: 0;
  border: none;
  box-shadow: none;
}

/* 待机画面 */
.iptv-standby-screen {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(circle at center, rgba(200, 147, 60, 0.1) 0%, #090a0d 72%);
  padding: 24px;
  text-align: center;
}

.iptv-standby-content {
  max-width: 460px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.iptv-standby-icon {
  font-size: 52px;
}

.iptv-standby-content h2 {
  font-size: 22px;
  font-weight: 700;
  color: #fff;
}

.iptv-standby-content p {
  font-size: 13.5px;
  color: var(--text-muted);
  line-height: 1.5;
}

.iptv-standby-error {
  color: #fca5a5 !important;
  word-break: break-word;
}

/* P2P 原生视频覆盖层占位框（原生画面叠加其上） */
.p2p-native-frame {
  background: #000;
}

.p2p-native-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: #9aa0a8;
  background: #000;
}

.iptv-p2p-badge {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(120, 90, 220, 0.25);
  border: 1px solid rgba(150, 120, 240, 0.55);
  color: #cdb6ff;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.4px;
}

.standby-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
  margin-top: 6px;
}

.iptv-play-first-btn {
  height: 40px;
  padding: 0 20px;
  border-radius: 999px;
  background: var(--accent-gradient);
  color: #141414;
  font-size: 13.5px;
  font-weight: 700;
  cursor: pointer;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.iptv-config-source-btn {
  height: 40px;
  padding: 0 18px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(214, 165, 76, 0.95), rgba(185, 130, 42, 0.95));
  color: #141414;
  font-size: 13.5px;
  font-weight: 700;
  border: none;
  cursor: pointer;
}

.standby-back-btn {
  height: 40px;
  padding: 0 18px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #e5e7eb;
  font-size: 13px;
  cursor: pointer;
}

/* 顶部悬浮 HUD：单行不换行，左（返回+台标）右（操作按钮）自适应压缩 */
.live-hud-top {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 75;
  padding: max(14px, env(safe-area-inset-top, 14px)) 18px 24px;
  background: linear-gradient(to bottom, rgba(8, 9, 12, 0.88) 0%, rgba(8, 9, 12, 0.45) 60%, transparent 100%);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 12px;
  pointer-events: none;
  overflow: hidden;
}

.live-hud-top-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  flex: 1;
  pointer-events: auto;
}

.live-hud-back-btn {
  height: 34px;
  padding: 0 13px;
  border-radius: 999px;
  background: rgba(20, 22, 26, 0.72);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #f3f4f6;
  font-size: 12.5px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.live-hud-back-btn:hover {
  background: rgba(200, 147, 60, 0.25);
  border-color: rgba(200, 147, 60, 0.6);
  color: #f6d799;
}

.live-hud-channel-badge {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
  overflow: hidden;
}

.live-hud-num {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 14px;
  font-weight: 700;
  color: #e0bc7a;
  flex-shrink: 0;
}

.live-hud-logo {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  object-fit: contain;
  background: rgba(255, 255, 255, 0.08);
  padding: 2px;
  flex-shrink: 0;
}

.live-hud-name {
  font-size: 15px;
  font-weight: 700;
  color: #fff;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.live-hud-live-pill {
  font-size: 10px;
  font-weight: 800;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(239, 68, 68, 0.22);
  color: #f87171;
  border: 1px solid rgba(239, 68, 68, 0.45);
  flex-shrink: 0;
}

.live-hud-codec {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.1);
  color: #d1d5db;
  flex-shrink: 0;
}

.live-hud-codec.is-hevc {
  background: rgba(245, 158, 11, 0.22);
  color: #fbbf24;
  border: 1px solid rgba(245, 158, 11, 0.45);
}

.live-hud-top-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  pointer-events: auto;
}

.live-hud-btn {
  height: 34px;
  padding: 0 12px;
  border-radius: 999px;
  background: rgba(20, 22, 26, 0.72);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  color: #e5e7eb;
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.live-hud-btn:hover {
  background: rgba(255, 255, 255, 0.16);
}

.live-hud-btn.is-fav-active {
  background: rgba(200, 147, 60, 0.24);
  border-color: rgba(200, 147, 60, 0.55);
  color: #f6d799;
}

/* 底部悬浮 OSD 控制条：ArtPlayer 底部控制条实测约 46px，抬升到 66px 留出呼吸空隙，
   确保「频道列表 / 上一台 / 下一台」与播放器自带的暂停/音量/设置/画中画/全屏按钮互不遮挡 */
.live-hud-bottom {
  position: absolute;
  left: 16px;
  right: 16px;
  bottom: calc(66px + env(safe-area-inset-bottom, 0px));
  z-index: 75;
  padding: 0;
  background: transparent;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 0;
  pointer-events: none;
}

.live-drawer-trigger-btn {
  pointer-events: auto;
  height: 36px;
  padding: 0 14px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(214, 165, 76, 0.94), rgba(185, 130, 42, 0.94));
  color: #141414;
  font-size: 13px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
}

.trigger-count {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(20, 20, 20, 0.2);
}

.live-hud-program {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: min(460px, 50vw);
  overflow: hidden;
  margin-left: 10px;
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(14, 16, 20, 0.78);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(255, 255, 255, 0.12);
  pointer-events: auto;
}

.program-cat {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 6px;
  background: rgba(200, 147, 60, 0.18);
  color: #e0bc7a;
  white-space: nowrap;
  flex-shrink: 0;
}

.program-intro {
  font-size: 12px;
  color: #cbd5e1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 滑屏换台轻提示已随上下台功能移除 */

/* 半透明左侧双栏选台抽屉 */
.live-drawer-backdrop {
  position: absolute;
  inset: 0;
  z-index: 85;
  background: rgba(0, 0, 0, 0.34);
  display: flex;
  align-items: stretch;
  justify-content: flex-start;
}

.live-drawer-panel {
  width: min(460px, 90vw);
  height: 100%;
  background: rgba(14, 16, 20, 0.88);
  backdrop-filter: blur(22px);
  -webkit-backdrop-filter: blur(22px);
  border-right: 1px solid rgba(255, 255, 255, 0.12);
  display: flex;
  flex-direction: column;
  padding-top: env(safe-area-inset-top, 0px);
  padding-bottom: env(safe-area-inset-bottom, 0px);
  box-shadow: 16px 0 40px rgba(0, 0, 0, 0.65);
}

.live-drawer-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 14px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
}

.live-drawer-brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.iptv-logo-icon {
  font-size: 18px;
}

.iptv-title-text {
  font-size: 16px;
  font-weight: 700;
  color: #fff;
}

.iptv-total-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(200, 147, 60, 0.18);
  color: #e0bc7a;
}

.live-drawer-top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.iptv-refresh-btn,
.live-drawer-close {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #e5e7eb;
  font-size: 13px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.spin-icon {
  display: inline-block;
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.live-drawer-search {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 12px;
  padding: 0 12px;
  height: 36px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
}

.iptv-search-icon {
  font-size: 13px;
  opacity: 0.75;
}

.iptv-search-input {
  flex: 1;
  min-width: 0;
  background: transparent;
  color: #fff;
  font-size: 13px;
}

.iptv-search-clear {
  background: transparent;
  color: #9aa0a8;
  font-size: 12px;
  cursor: pointer;
}

/* 双栏布局：左分类列 + 右频道列表 */
.live-drawer-columns {
  flex: 1;
  min-height: 0;
  display: flex;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
}

.live-drawer-cats {
  width: 108px;
  flex-shrink: 0;
  border-right: 1px solid rgba(255, 255, 255, 0.08);
  overflow-y: auto;
  padding: 8px 6px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  background: rgba(0, 0, 0, 0.22);
}

.iptv-cat-pill {
  width: 100%;
  padding: 9px 8px;
  border-radius: 9px;
  background: transparent;
  color: #b4bac4;
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  border: 1px solid transparent;
  transition: all 0.18s ease;
}

.iptv-cat-pill:hover {
  background: rgba(255, 255, 255, 0.06);
  color: #fff;
}

.iptv-cat-pill.active {
  background: rgba(200, 147, 60, 0.2);
  border-color: rgba(200, 147, 60, 0.5);
  color: #f6d799;
  font-weight: 700;
}

.iptv-cat-pill.is-tv-focused {
  outline: 2px solid #c8933c;
  color: #fff;
}

.live-drawer-list {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.iptv-loading-state,
.iptv-empty-state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 28px 12px;
  color: #9aa0a8;
  font-size: 13px;
  text-align: center;
}

.cyber-spinner-mini {
  width: 24px;
  height: 24px;
  border: 2.5px solid rgba(200, 147, 60, 0.2);
  border-top-color: #c8933c;
  border-radius: 50%;
  animation: spin 0.9s linear infinite;
}

.iptv-empty-sub {
  font-size: 11.5px;
  color: #6e747c;
  word-break: break-word;
}

.iptv-empty-config-btn {
  margin-top: 4px;
  padding: 8px 14px;
  border-radius: 999px;
  border: none;
  background: linear-gradient(135deg, rgba(214, 165, 76, 0.95), rgba(185, 130, 42, 0.95));
  color: #141414;
  font-size: 12.5px;
  font-weight: 700;
  cursor: pointer;
}

.iptv-channel-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 9px 10px;
  border-radius: 10px;
  cursor: pointer;
  border: 1px solid transparent;
  transition: background 0.18s ease;
}

.iptv-channel-item:hover {
  background: rgba(255, 255, 255, 0.06);
}

.iptv-channel-item.is-active {
  background: rgba(200, 147, 60, 0.16);
  border-color: rgba(200, 147, 60, 0.45);
}

.iptv-channel-item.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: #c8933c;
}

.iptv-channel-item.is-tv-focused {
  outline: 2px solid #c8933c;
  background: rgba(200, 147, 60, 0.22);
}

.iptv-item-index {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: #7c828d;
  width: 26px;
  flex-shrink: 0;
}

.iptv-item-logo {
  width: 30px;
  height: 30px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.07);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
}

.iptv-item-logo img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.iptv-item-fallback {
  font-size: 14px;
}

.iptv-item-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.iptv-item-name {
  font-size: 13px;
  font-weight: 600;
  color: #f3f4f6;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.iptv-item-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10.5px;
  color: #8a909a;
  overflow: hidden;
}

.iptv-sub-cat {
  flex-shrink: 0;
}

.iptv-sub-intro {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.iptv-item-status {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.iptv-codec-badge {
  font-size: 9.5px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: #cbd5e1;
}

.iptv-codec-badge.is-hevc {
  background: rgba(245, 158, 11, 0.22);
  color: #fbbf24;
}

.iptv-fav-star {
  background: transparent;
  color: #7c828d;
  font-size: 15px;
  line-height: 1;
  padding: 2px;
  cursor: pointer;
}

.iptv-fav-star.is-starred {
  color: #f6c453;
}

.iptv-switching-tag {
  font-size: 10px;
  color: #e0bc7a;
}

.iptv-sound-wave {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}

.iptv-sound-wave span {
  width: 2.5px;
  background: #c8933c;
  border-radius: 2px;
  animation: waveBar 0.8s ease-in-out infinite alternate;
}

.iptv-sound-wave span:nth-child(2) {
  animation-delay: 0.2s;
}

.iptv-sound-wave span:nth-child(3) {
  animation-delay: 0.4s;
}

@keyframes waveBar {
  from { height: 4px; }
  to { height: 12px; }
}

.live-drawer-footer {
  padding: 8px 14px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 11px;
  color: #7e8591;
  text-align: center;
}

/* 动画 */
.hud-fade-enter-active,
.hud-fade-leave-active {
  transition: opacity 0.24s ease;
}

.hud-fade-enter-from,
.hud-fade-leave-to {
  opacity: 0;
}

.live-drawer-fade-enter-active,
.live-drawer-fade-leave-active {
  transition: opacity 0.22s ease;
}

.live-drawer-fade-enter-active .live-drawer-panel,
.live-drawer-fade-leave-active .live-drawer-panel {
  transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

.live-drawer-fade-enter-from,
.live-drawer-fade-leave-to {
  opacity: 0;
}

.live-drawer-fade-enter-from .live-drawer-panel,
.live-drawer-fade-leave-to .live-drawer-panel {
  transform: translateX(-100%);
}

/* 平板/中屏（≤1024px）自适应：图标按钮 + 徽标收纳，保证单行不折叠不越界 */
@media (max-width: 1024px) {
  .live-hud-top {
    padding: max(10px, env(safe-area-inset-top, 10px)) 12px 18px;
    gap: 8px;
  }

  .live-hud-top-left {
    gap: 8px;
  }

  .live-hud-back-btn {
    height: 32px;
    padding: 0 11px;
    font-size: 12px;
  }

  .live-hud-channel-badge {
    gap: 6px;
  }

  .live-hud-logo {
    width: 22px;
    height: 22px;
  }

  .live-hud-name {
    font-size: 13.5px;
    flex: 1 1 auto;
    min-width: 0;
    max-width: none;
  }

  /* 徽标收纳，优先保台名 */
  .live-hud-live-pill,
  .live-hud-codec {
    display: none;
  }

  /* 操作按钮统一为等宽圆形图标按钮，不换行不挤压 */
  .live-hud-btn {
    width: 36px;
    height: 36px;
    padding: 0;
    font-size: 15px;
  }

  .hud-btn-text {
    display: none;
  }

  .live-hud-bottom {
    left: 12px;
    right: 12px;
    bottom: calc(62px + env(safe-area-inset-bottom, 0px));
  }

  .live-drawer-trigger-btn {
    height: 34px;
    padding: 0 12px;
    font-size: 12.5px;
  }

  .live-hud-program {
    max-width: min(360px, 44vw);
    padding: 4px 10px;
  }

  .program-intro {
    max-width: 40vw;
  }

  .iptv-play-first-btn,
  .iptv-config-source-btn,
  .standby-back-btn {
    height: 38px;
    font-size: 12.5px;
    padding: 0 16px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

/* 手机窄屏 HUD 紧凑化：优先保证「返回点播」与四个操作按钮完整可点 */
@media (max-width: 680px) {
  .live-hud-top {
    padding: max(8px, env(safe-area-inset-top, 8px)) 10px 12px;
    gap: 8px;
  }

  .live-hud-top-left {
    gap: 6px;
  }

  .live-hud-back-btn {
    padding: 0 10px;
    font-size: 12px;
  }

  .live-hud-channel-badge {
    gap: 6px;
  }

  /* 窄屏收纳：LIVE 徽标与编码标签隐藏，台名超宽省略 */
  .live-hud-live-pill,
  .live-hud-codec {
    display: none;
  }

  .live-hud-name {
    font-size: 13.5px;
    flex: 1 1 auto;
    min-width: 0;
    max-width: none;
  }

  .live-hud-btn {
    height: 30px;
    padding: 0 8px;
    font-size: 11.5px;
  }

  .hud-btn-text,
  .live-hud-program {
    display: none;
  }

  .live-hud-bottom {
    left: 12px;
    right: 12px;
    bottom: calc(62px + env(safe-area-inset-bottom, 0px));
    padding: 0;
  }

  .iptv-standby-content h2 {
    font-size: 18px;
  }

  .iptv-standby-content p {
    font-size: 12.5px;
  }

  .iptv-play-first-btn,
  .standby-back-btn {
    height: 36px;
    font-size: 12.5px;
    padding: 0 15px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .live-drawer-cats {
    width: 82px;
  }

  .iptv-cat-pill {
    font-size: 11.5px;
    padding: 8px 6px;
  }

  .iptv-channel-item {
    padding: 8px;
    gap: 7px;
  }

  .iptv-item-name {
    font-size: 12.5px;
  }
}

@media (max-width: 400px) {
  .live-drawer-trigger-btn,
  .live-step-btn {
    height: 32px;
    padding: 0 10px;
    font-size: 11.5px;
    gap: 5px;
  }
}
</style>
