<template>
  <div class="app-window" :class="{ 'is-electron': isElectron }">
    <!-- 1. 原生桌面无边框标题栏与窗口控制条 (仅 PC 端显示) -->
    <TitleBar v-if="isElectron" />

    <!-- 2. 顶部导航与搜索栏 -->
    <header class="app-header glass-panel">
      <!-- 点击返回首页 -->
      <div class="brand cursor-pointer" @click="goHome" title="点击返回首页">
        <div class="logo-icon">🎬</div>
        <div class="logo-text">
          <h1>Nexus Player</h1>
        </div>
      </div>

      <!-- 核心导航模式切换 -->
      <div class="nav-mode-tabs">
        <button 
          class="nav-tab-btn" 
          :class="{ active: currentNavMode === 'vod' }" 
          @click="switchNavMode('vod')"
        >
          🎬 影视点播
        </button>
        <button 
          class="nav-tab-btn" 
          :class="{ active: currentNavMode === 'live' }" 
          @click="switchNavMode('live')"
        >
          📺 电视直播
          <span class="live-dot-badge">LIVE</span>
        </button>
      </div>

      <!-- 搜索栏 (仅影视点播模式下呈现，电视直播侧边栏自带独立搜索且避免平板与移动端宽度被挤占遮盖) -->
      <div v-if="currentNavMode === 'vod'" class="search-box">
        <span class="search-icon">🔍</span>
        <input
          ref="searchInputRef"
          v-model="searchKeyword"
          @input="searchKeyword = ($event.target as HTMLInputElement).value"
          @keydown.enter.prevent="handleEnterSearch"
          type="text"
          placeholder="搜索全网影视、动漫、纪录片..."
        />
        <button v-if="searchKeyword" class="clear-btn" @click="clearSearch">✕</button>
        <button class="search-btn" @click="doSearch(1)" :disabled="searching">
          {{ searching ? '搜索中...' : '搜索' }}
        </button>
      </div>

      <div class="header-actions">
        <button class="icon-btn" @click="showSettingsModal = true" title="配置视频源">⚙️ 设置</button>
        <button class="icon-btn fav-btn" @click="openFavoritesModal" title="查看我的追番收藏">
          ❤️ 追番 <span class="nav-badge">{{ favoritesCount }}</span>
        </button>
        <button class="icon-btn history-btn" @click="openHistoryModal" title="查看观看历史记录">
          🕒 历史 <span class="nav-badge" v-if="historyCount > 0">{{ historyCount }}</span>
        </button>
        <button v-if="currentNavMode === 'vod'" class="icon-btn" @click="goHome" title="刷新全网最新更新">✨ 最近更新</button>
      </div>
    </header>

    <!-- 3. 追番与历史记录抽屉弹窗 -->
    <UserLibraryModal
      :visible="showLibraryModal"
      :initialTab="libraryInitialTab"
      @close="showLibraryModal = false"
      @selectVideo="selectVideo"
      @continueHistory="continueFromHistory"
      @libraryChanged="favoritesVersion++; refreshLibraryCounts()"
    />

    <!-- 4. 设置与视频源弹窗 -->
    <SettingsModal
      :visible="showSettingsModal"
      @close="showSettingsModal = false"
      @saved="handleSettingsSaved"
    />

    <!-- 主体区域 -->
    <main class="app-body">
      <!-- 视频播放与选集区域 (仅在影视点播激活播放时呈现) -->
      <transition name="slide">
        <section v-if="activeVideo && currentNavMode === 'vod'" class="active-player-section glass-panel">
          <div class="player-left">
            <PlayerView
              :videoUrl="currentEpisodeUrl"
              :title="activeVideo.title"
              :epName="currentEpisodeName"
              :sourceName="currentLineName"
              :lines="activeVideo.lines"
              :currentLineIdx="currentLineIndex"
              :initialTime="currentInitialTime"
              :isLive="isLivePlayback"
              :liveChannelId="currentLiveChannel?.id"
              @close="closePlayer"
              @ended="playNextEpisode"
              @autoSwitchLine="handleAutoSwitchLine"
              @switchLine="switchLine"
              @timeUpdate="handleTimeUpdate"
              @refreshLiveStream="handleRefreshLiveStream"
            />
          </div>

          <!-- 侧边栏：直播频道换台 或 点播剧集选择 -->
          <div class="player-right-panel">
            <div class="video-meta">
              <div class="meta-header">
                <div class="meta-title-box">
                  <h2>{{ activeVideo.title }}</h2>
                  <span class="playing-ep-badge" v-if="isLivePlayback">🔴 正在直播 · {{ currentEpisodeName }}</span>
                  <span class="playing-ep-badge" v-else-if="currentEpisodeName">▶ 正在播放：{{ currentEpisodeName }}</span>
                </div>
                <button 
                  v-if="!isLivePlayback"
                  class="fav-toggle-btn" 
                  :class="{ active: isCurrentFavorite }" 
                  @click="toggleFavorite"
                  :title="isCurrentFavorite ? '已追番 (点击取消)' : '点击追番'"
                >
                  {{ isCurrentFavorite ? '💖 已追番' : '❤️ 追番' }}
                </button>
                <button 
                  v-else
                  class="fav-toggle-btn live-refresh-tag"
                  @click="handleRefreshLiveStream"
                  title="强制刷新当前频道直链"
                >
                  🔄 刷新直链
                </button>
              </div>
              <div class="tags">
                <span class="tag">{{ activeVideo.type }}</span>
                <span class="tag" v-if="activeVideo.year">{{ activeVideo.year }}</span>
                <span class="tag" v-if="activeVideo.area">{{ activeVideo.area }}</span>
              </div>
              <p class="desc" :title="activeVideo.desc">{{ activeVideo.desc }}</p>
            </div>

            <!-- 直播模式：电视频道快速换台列表 -->
            <div class="live-channel-picker" v-if="isLivePlayback">
              <div class="ep-header">
                <h3>📺 频道换台</h3>
                <span class="ep-count">共 {{ filteredLiveChannels.length }} 个频道</span>
              </div>
              <div class="live-sidebar-search">
                <input 
                  type="text" 
                  v-model="liveSidebarSearch" 
                  placeholder="搜索直播台换台..." 
                  class="live-side-input"
                />
              </div>
              <div class="live-sidebar-list">
                <button
                  v-for="ch in sidebarFilteredChannels"
                  :key="ch.id"
                  class="live-ch-btn"
                  :class="{ active: currentLiveChannel?.id === ch.id }"
                  @click="playLiveChannel(ch)"
                >
                  <img v-if="ch.logo" :src="ch.logo" class="live-ch-logo" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
                  <span class="live-ch-name" :title="ch.name">{{ ch.name }}</span>
                  <span class="live-ch-codec" v-if="ch.codec">{{ ch.codec }}</span>
                </button>
              </div>
            </div>

            <!-- 点播模式：线路与剧集选择 -->
            <template v-else>
              <!-- 线路选择 -->
              <div class="line-selector" v-if="activeVideo.lines.length > 1">
                <label>选择播放线路：</label>
                <div class="line-tabs">
                  <button
                    v-for="(line, idx) in activeVideo.lines"
                    :key="idx"
                    :class="{ active: currentLineIndex === idx }"
                    @click="switchLine(idx)"
                  >
                    {{ line.sourceName }}
                  </button>
                </div>
              </div>

              <!-- 剧集选集面板 (带多分组 Tab) -->
              <div class="episodes-selector">
                <div class="ep-header">
                  <h3>选集列表</h3>
                  <span class="ep-count">共 {{ currentEpisodes.length }} 集</span>
                </div>

                <!-- 剧集较多时显示区间分段 (如 1-50, 51-100) -->
                <div class="ep-group-tabs" v-if="epGroups.length > 1">
                  <button
                    v-for="(grp, gIdx) in epGroups"
                    :key="gIdx"
                    :class="{ active: activeGroupIndex === gIdx }"
                    @click="activeGroupIndex = gIdx"
                  >
                    {{ grp.label }}
                  </button>
                </div>

                <!-- 当前区间的剧集按钮网格 -->
                <div class="episodes-grid">
                  <button
                    v-for="(ep, idx) in activeGroupEpisodes"
                    :key="idx"
                    :class="{ active: currentEpisodeUrl === ep.url }"
                    :title="ep.name"
                    @click="playEpisode(ep)"
                  >
                    {{ ep.name }}
                  </button>
                </div>
              </div>
            </template>
          </div>
        </section>
      </transition>

      <!-- 电视直播模式：专业 IPTV 经典布局 (左侧频道选择，右侧大屏播放) 与全屏沉浸模式 -->
      <section v-if="currentNavMode === 'live'" class="iptv-root-layout" :class="{ 'is-tv-fullscreen': isLiveFullscreen }">
        <!-- TV 专版全屏遥控浮层 (换台 OSD、半透明频道列表抽屉、TV 大屏主菜单) -->
        <TvLiveOverlay
          :channels="filteredLiveChannels"
          :currentChannel="currentLiveChannel"
          :currentCategory="selectedLiveCategory"
          :categories="liveCategories"
          :showOsd="showTvOsd"
          :showDrawer="showTvDrawer"
          :showMainMenu="showTvMainMenu"
          :channelNumberInput="tvChannelNumberInput"
          :favoritesCount="favoritesCount"
          :historyCount="historyCount"
          :isFullscreen="isLiveFullscreen"
          @selectChannel="playLiveChannel"
          @selectCategory="onTvSelectCategory"
          @prevChannel="playPrevChannel"
          @nextChannel="playNextChannel"
          @closeDrawer="showTvDrawer = false"
          @openDrawer="showTvDrawer = true"
          @closeMainMenu="showTvMainMenu = false"
          @openMainMenu="showTvMainMenu = true"
          @selectNavMode="switchNavMode"
          @openFavorites="openFavoritesModal"
          @openHistory="openHistoryModal"
          @openSettings="showSettingsModal = true"
          @exitFullscreen="isLiveFullscreen = false"
          @exitApp="handleTvExitApp"
        />

        <!-- 左侧：IPTV 频道导航面板 (鼠标点击选择直播源 / 遥控器光标选台) -->
        <aside v-show="!isLiveFullscreen" class="iptv-sidebar glass-panel">
          <div class="iptv-sidebar-header">
            <div class="iptv-title-row">
              <div class="iptv-title-left">
                <span class="iptv-logo-icon">📺</span>
                <span class="iptv-title-text">电视直播</span>
              </div>
              <div class="iptv-title-actions">
                <span class="iptv-total-badge">{{ filteredLiveChannels.length }} 个频道</span>
                <button 
                  class="iptv-refresh-btn" 
                  @click="fetchLiveChannels(true)" 
                  title="重新同步最新直播源"
                  :disabled="loadingLiveChannels"
                >
                  <span :class="{ 'spin-icon': loadingLiveChannels }">🔄</span>
                </button>
              </div>
            </div>

            <!-- 侧边栏搜索框 -->
            <div class="iptv-search-box">
              <span class="iptv-search-icon">🔍</span>
              <input
                type="text"
                v-model="liveSidebarSearch"
                placeholder="搜索直播台换台..."
                class="iptv-search-input"
              />
              <button 
                v-if="liveSidebarSearch" 
                class="iptv-search-clear" 
                @click="liveSidebarSearch = ''"
              >✕</button>
            </div>

            <!-- 侧边栏分类选择器：紧凑网格布局，全部分类完整可见 -->
            <div class="iptv-categories">
              <button
                v-for="(cat, cIdx) in liveCategories"
                :key="cat"
                class="iptv-cat-pill"
                :class="{ 
                  active: selectedLiveCategory === cat,
                  'is-tv-focused': liveFocusArea === 'cat' && focusedLiveCatIndex === cIdx
                }"
                @click="selectLiveCategory(cat, cIdx)"
              >
                <span>{{ cat }}</span>
              </button>
            </div>
          </div>

          <!-- 频道垂直滚动列表 (支持鼠标直接点击播放，也支持遥控器上下键选择播放) -->
          <div class="iptv-channel-list" ref="liveChannelsListRef">
            <div v-if="loadingLiveChannels" class="iptv-loading-state">
              <div class="cyber-spinner-mini"></div>
              <span>正在拉取高清直播源...</span>
            </div>
            <div v-else-if="filteredLiveChannels.length === 0" class="iptv-empty-state">
              <span>未匹配到相关电视频道</span>
            </div>
            <div
              v-else
              v-for="(ch, idx) in filteredLiveChannels"
              :key="ch.id"
              :ref="el => { if (idx === focusedLiveChannelIndex && liveFocusArea === 'channel') focusedLiveChannelEl = el }"
              class="iptv-channel-item"
              :class="{
                'is-active': currentLiveChannel?.id === ch.id,
                'is-switching': switchingChannelId === ch.id,
                'is-tv-focused': liveFocusArea === 'channel' && focusedLiveChannelIndex === idx
              }"
              @click="onSelectLiveChannel(ch, idx)"
            >
              <span class="iptv-item-index">{{ String(idx + 1).padStart(3, '0') }}</span>
              <div class="iptv-item-logo">
                <img v-if="ch.logo" :src="ch.logo" :alt="ch.name" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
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
                <span class="iptv-codec-badge" v-if="ch.codec">{{ ch.codec }}</span>
                <span class="iptv-switching-tag" v-if="switchingChannelId === ch.id">连接中...</span>
                <div class="iptv-sound-wave" v-else-if="currentLiveChannel?.id === ch.id">
                  <span></span><span></span><span></span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <!-- 右侧：电视播放舞台 -->
        <section class="iptv-main-stage">
          <!-- 正在播放频道 -->
          <div v-if="activeVideo && isLivePlayback" class="iptv-player-container">
            <div class="iptv-player-frame">
              <PlayerView
                :key="currentLiveChannel ? `${currentLiveChannel.id}_${liveStreamVersion}` : 'none'"
                :videoUrl="currentEpisodeUrl"
                :title="activeVideo.title"
                :epName="currentEpisodeName"
                :sourceName="currentLineName"
                :lines="activeVideo.lines"
                :currentLineIdx="currentLineIndex"
                :initialTime="currentInitialTime"
                :isLive="true"
                :liveChannelId="currentLiveChannel?.id"
                @close="closeLivePlayer"
                @autoSwitchLine="handleAutoSwitchLine"
                @switchLine="switchLine"
                @timeUpdate="handleTimeUpdate"
                @refreshLiveStream="handleRefreshLiveStream"
              />
            </div>

            <!-- 播放器下方详情与工具条 (非全屏时显示) -->
            <div class="iptv-channel-toolbar" v-if="!isLiveFullscreen && currentLiveChannel">
              <div class="iptv-current-info">
                <div class="iptv-current-title-row">
                  <h2>{{ currentLiveChannel.name }}</h2>
                  <span class="iptv-live-tag">LIVE 直播中</span>
                  <span class="iptv-cat-tag">{{ currentLiveChannel.category }}</span>
                  <span class="iptv-codec-tag" v-if="currentLiveChannel.codec">{{ currentLiveChannel.codec }}</span>
                </div>
                <p class="iptv-current-desc">{{ currentLiveChannel.intro || '实时光纤直播专线 · 极速高清' }}</p>
              </div>
              <div class="iptv-toolbar-actions">
                <button class="iptv-action-btn" @click="handleRefreshLiveStream" title="直链过期或画面卡顿？点击立即强制刷新直链">
                  🔄 刷新直链
                </button>
                <button class="iptv-action-btn fullscreen-btn" @click="isLiveFullscreen = true" title="切换全屏沉浸播放 (F)">
                  ⛶ 全屏播放
                </button>
              </div>
            </div>
          </div>

          <!-- 未选择频道待机画面 -->
          <div v-else class="iptv-standby-screen glass-panel">
            <div class="iptv-standby-content">
              <div class="iptv-standby-icon">📺</div>
              <h2>电视直播同步就绪</h2>
              <p>支持央视各频、全国卫视、港澳台精选、国际欧美与影视体育专线</p>
              <button 
                v-if="filteredLiveChannels.length > 0" 
                class="iptv-play-first-btn" 
                @click="playLiveChannel(filteredLiveChannels[0])"
              >
                ▶ 立即播放首选频道（{{ filteredLiveChannels[0].name }}）
              </button>
            </div>
          </div>
        </section>
      </section>

      <section v-else class="video-catalog-section">
        <div class="section-title-bar">
          <h2>{{ currentSectionTitle }}</h2>
          <span class="result-count" v-if="videoList.length > 0">
            {{ !searchKeyword.trim() ? '瀑布流已预加载 3 页 (共 ' + videoList.length + ' 部影片)' : '共找到 ' + videoList.length + ' 部影片' }}
          </span>
        </div>

        <!-- Loading 动态加载全效动画区 -->
        <div v-if="loading" class="loading-full-wrapper">
          <div class="loading-modal-card glass-panel">
            <div class="cyber-spinner">
              <div class="ring ring-outer"></div>
              <div class="ring ring-inner"></div>
              <div class="center-icon">🎬</div>
            </div>
            <div class="loading-text">
              <h3>全网影视资源加载中...</h3>
              <p>正在连接 1080P 蓝光原画 CDN 节点拉取数据</p>
            </div>
          </div>

          <!-- 扫光骨架图网格 -->
          <div class="skeleton-grid">
            <div v-for="i in 10" :key="i" class="skeleton-card glass-panel">
              <div class="skeleton-cover shimmer"></div>
              <div class="skeleton-info">
                <div class="skeleton-line skeleton-title shimmer"></div>
                <div class="skeleton-line skeleton-sub shimmer"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- 影片卡片网格 (最近更新模式启用瀑布流样式) -->
        <div
          v-else-if="videoList.length > 0"
          :class="['video-grid', { 'waterfall-mode': !searchKeyword.trim() }]"
        >
          <div
            v-for="(item, vIdx) in videoList"
            :key="item.id"
            class="video-card glass-panel"
            :class="{ 'is-tv-focused': currentNavMode === 'vod' && !activeVideo && focusedVodIndex === vIdx }"
            @click="selectVideo(item)"
          >
            <div class="cover-wrapper">
              <img :src="item.cover" :alt="item.title" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
              <div class="cover-overlay">
                <span class="play-icon">▶</span>
              </div>
              <!-- 最新第几集 / 状态 Badge -->
              <span class="ep-badge" v-if="item.remarks">{{ item.remarks }}</span>
              <span class="type-badge" v-else>{{ item.type }}</span>
            </div>
            <div class="card-info">
              <h3 class="title" :title="item.title">{{ item.title }}</h3>
              <!-- 增加更新时间显示 -->
              <div class="card-meta">
                <span class="meta-time" v-if="item.updateTime">🕒 {{ item.updateTime }}</span>
                <span class="meta-type">{{ item.type }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 无数据空状态 -->
        <div v-else class="empty-state glass-panel">
          <div class="empty-icon">📺</div>
          <h3>未找到相关影视资源</h3>
          <p>尝试搜索其他关键词，或点击顶部品牌 Logo 返回首页。</p>
        </div>

        <!-- 滚动触底自动瀑布流加载指示栏 -->
        <div v-if="videoList.length > 0 && !searchKeyword.trim()" class="auto-load-bar">
          <div v-if="loadingMore" class="auto-load-spinner">
            <div class="audio-wave">
              <span></span>
              <span></span>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <span>正在自动加载下一页精彩影片 (当前已加载至第 {{ currentPage }} 页)...</span>
          </div>
          <div v-else class="auto-load-tip">
            ⬇ 往下滚动自动瀑布流加载更多最新更新影片
          </div>
        </div>
      </section>
    </main>

    <!-- 全局悬浮提示 Toast -->
    <transition name="toast-fade">
      <div v-if="toastMessage" class="global-toast-banner glass-panel">
        <span class="toast-icon">ℹ️</span>
        <span class="toast-text">{{ toastMessage }}</span>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount, shallowRef, defineAsyncComponent } from 'vue';
import type { VideoDetail, VideoEpisode } from './types/video';
import { VideoService } from './services/videoService';
import { UserLibraryService, type WatchHistoryItem } from './services/userLibraryService';
import type { LiveChannel, LiveCategory } from './types/live';
import { LiveTvService } from './services/liveTvService';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { onImageError } from './utils/image';
import TitleBar from './components/TitleBar.vue';
import UserLibraryModal from './components/UserLibraryModal.vue';
import SettingsModal from './components/SettingsModal.vue';
import TvLiveOverlay from './components/TvLiveOverlay.vue';
import { TvRemoteService, type TvKeyEvent } from './services/tvRemoteService';

// 播放器内核（ArtPlayer + Hls.js）按需加载，避免拖慢首屏
const PlayerView = defineAsyncComponent(() => import('./components/PlayerView.vue'));

// 响应式状态
const isElectron = ref(typeof window !== 'undefined' && Boolean(window.electronAPI));
const searchKeyword = ref('');
const videoList = shallowRef<VideoDetail[]>([]);
const loading = ref(false);
const loadingMore = ref(false);
const currentPage = ref(1);
const currentSectionTitle = ref('全网最近更新 (瀑布流预加载)');

// 导航主模式：影视点播 (vod) 或 电视直播 (live)
const savedNavMode = typeof localStorage !== 'undefined' ? localStorage.getItem('NEXUS_LAST_MODE') as ('vod' | 'live') | null : null;
const currentNavMode = ref<'vod' | 'live'>(savedNavMode || 'vod');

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
  playLiveChannel(ch);
};

const selectLiveCategory = (cat: LiveCategory, idx?: number) => {
  selectedLiveCategory.value = cat;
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
  const list = filteredLiveChannels.value;
  if (list.length === 0) return;
  let idx = list.findIndex(c => c.id === currentLiveChannel.value?.id);
  if (idx <= 0) {
    idx = list.length - 1;
  } else {
    idx--;
  }
  playLiveChannel(list[idx]);
};

const playNextChannel = () => {
  const list = filteredLiveChannels.value;
  if (list.length === 0) return;
  let idx = list.findIndex(c => c.id === currentLiveChannel.value?.id);
  if (idx < 0 || idx >= list.length - 1) {
    idx = 0;
  } else {
    idx++;
  }
  playLiveChannel(list[idx]);
};

const onTvSelectCategory = (cat: LiveCategory) => {
  selectedLiveCategory.value = cat;
  nextTick(() => {
    if (filteredLiveChannels.value.length > 0) {
      playLiveChannel(filteredLiveChannels.value[0]);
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
    if (!isNaN(targetNum) && targetNum >= 1 && targetNum <= filteredLiveChannels.value.length) {
      playLiveChannel(filteredLiveChannels.value[targetNum - 1]);
    } else {
      showToast(`⚠️ 未找到编号为 ${targetNum} 的频道`);
    }
  }, 1400);
};

let lastBackTime = 0;
const handleTvExitApp = () => {
  flushHistory();
  const now = Date.now();
  if (now - lastBackTime < 2500) {
    if (Capacitor.isNativePlatform()) {
      CapacitorApp.exitApp();
    } else if (isElectron.value) {
      window.close();
    }
  } else {
    lastBackTime = now;
    showToast('⚠️ 再按一次退出 Nexus Player', 2500);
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

// 电视直播状态
const liveChannels = shallowRef<LiveChannel[]>([]);
const loadingLiveChannels = ref(false);
const selectedLiveCategory = ref<LiveCategory>('全部');
const liveCategories: LiveCategory[] = [
  '全部', 
  '港澳台', 
  '台湾精选', 
  '新闻资讯', 
  '影视综合', 
  '体育赛事', 
  '少儿动画', 
  '纪录探索', 
  '新马东南亚', 
  '国际欧美'
];
const currentLiveChannel = ref<LiveChannel | null>(null);
const switchingChannelId = ref<number | null>(null);
const isLivePlayback = ref(false);
const liveSidebarSearch = ref('');
const liveStreamVersion = ref(0);

// 全局浮层提示 Toast 状态与触发方法
const toastMessage = ref('');
let toastTimer: any = null;
const showToast = (msg: string, duration: number = 3500) => {
  toastMessage.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMessage.value = '';
    toastTimer = null;
  }, duration);
};

// 当前正在播放的影片与线路集数状态
const activeVideo = ref<VideoDetail | null>(null);
const currentLineIndex = ref(0);
const currentEpisodeName = ref('');
const currentEpisodeUrl = ref('');
const currentInitialTime = ref(0);

// 追番与历史记录弹窗
const showLibraryModal = ref(false);
const libraryInitialTab = ref<'favorites' | 'history'>('favorites');

const showSettingsModal = ref(false);

const handleSettingsSaved = () => {
  VideoService.clearCache();
  loadLatestUpdates(1, true);
};

const favoritesCount = ref(0);
const historyCount = ref(0);
const favoritesVersion = ref(0);

const refreshLibraryCounts = () => {
  favoritesCount.value = UserLibraryService.getFavorites().length;
  historyCount.value = UserLibraryService.getHistory().length;
};

const isCurrentFavorite = computed(() => {
  // 依赖 favoritesVersion 激活 Vue 响应式依赖追踪
  favoritesVersion.value;
  if (!activeVideo.value) return false;
  return UserLibraryService.isFavorite(activeVideo.value.id);
});

const toggleFavorite = () => {
  if (!activeVideo.value) return;
  UserLibraryService.toggleFavorite(activeVideo.value);
  favoritesVersion.value++;
  refreshLibraryCounts();
};

const openFavoritesModal = () => {
  libraryInitialTab.value = 'favorites';
  showLibraryModal.value = true;
};

const openHistoryModal = () => {
  libraryInitialTab.value = 'history';
  showLibraryModal.value = true;
};

// 观看历史节流写入：每 5 秒最多落盘一次，直播不写入历史
const HISTORY_SAVE_INTERVAL = 5000;
let historySaveTimer: ReturnType<typeof setTimeout> | null = null;
let lastHistorySaveAt = 0;
let pendingHistory: Omit<WatchHistoryItem, 'updatedAt'> | null = null;

const persistPendingHistory = () => {
  if (!pendingHistory) return;
  UserLibraryService.saveWatchHistory(pendingHistory);
  pendingHistory = null;
  lastHistorySaveAt = Date.now();
  refreshLibraryCounts();
};

const flushHistory = () => {
  if (historySaveTimer) {
    clearTimeout(historySaveTimer);
    historySaveTimer = null;
  }
  persistPendingHistory();
};

const handleTimeUpdate = (data: { currentTime: number; duration: number }) => {
  if (!activeVideo.value || !currentEpisodeUrl.value || isLivePlayback.value) return;

  pendingHistory = {
    videoId: activeVideo.value.id,
    videoTitle: activeVideo.value.title,
    cover: activeVideo.value.cover,
    type: activeVideo.value.type,
    lineIdx: currentLineIndex.value,
    lineName: currentLineName.value,
    epName: currentEpisodeName.value,
    epUrl: currentEpisodeUrl.value,
    currentTime: data.currentTime,
    duration: data.duration,
  };

  const elapsed = Date.now() - lastHistorySaveAt;
  if (elapsed >= HISTORY_SAVE_INTERVAL) {
    if (historySaveTimer) {
      clearTimeout(historySaveTimer);
      historySaveTimer = null;
    }
    persistPendingHistory();
  } else if (!historySaveTimer) {
    historySaveTimer = setTimeout(() => {
      historySaveTimer = null;
      persistPendingHistory();
    }, HISTORY_SAVE_INTERVAL - elapsed);
  }
};

const continueFromHistory = (historyItem: WatchHistoryItem) => {
  // 查找影片对象
  const targetVideo = videoList.value.find(v => v.id === historyItem.videoId) || {
    id: historyItem.videoId,
    title: historyItem.videoTitle,
    cover: historyItem.cover,
    type: historyItem.type,
    year: '',
    area: '',
    actor: '',
    director: '',
    desc: '从观看历史中恢复播放',
    remarks: '',
    updateTime: '',
    lines: [
      {
        sourceName: historyItem.lineName || '默认线路',
        episodes: [{ name: historyItem.epName, url: historyItem.epUrl }]
      }
    ]
  };

  // 走完整的全网多线路节点补全逻辑，而非强塞假对象
  selectVideo(targetVideo as VideoDetail);
};

// 剧集分组
const activeGroupIndex = ref(0);
const GROUP_SIZE = 50;

// 追踪已尝试的线路索引，防止死循环无限切换
const triedLineIndices = ref<Set<number>>(new Set());

// 导航模式切换
const switchNavMode = (mode: 'vod' | 'live') => {
  if (currentNavMode.value !== mode) {
    // 播放视频源切换直播源就关闭点播，播放直播源切换到视频源就关闭直播
    if (activeVideo.value) {
      closePlayer();
    }
    currentNavMode.value = mode;
    isLiveFullscreen.value = false;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('NEXUS_LAST_MODE', mode);
    }
    searchKeyword.value = '';
    if (mode === 'live') {
      if (liveChannels.value.length === 0) {
        fetchLiveChannels().then(() => {
          if (filteredLiveChannels.value.length > 0 && !activeVideo.value) {
            playLiveChannel(filteredLiveChannels.value[0]);
          }
        });
      } else if (filteredLiveChannels.value.length > 0 && !activeVideo.value) {
        playLiveChannel(filteredLiveChannels.value[0]);
      }
    } else {
      if (videoList.value.length === 0) {
        loadLatestUpdates(1);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

// 获取直播频道列表
const fetchLiveChannels = async (forceRefresh: boolean = false) => {
  loadingLiveChannels.value = true;
  try {
    const list = await LiveTvService.getChannels(forceRefresh);
    liveChannels.value = list;
  } catch (e) {
    console.error('获取直播频道列表失败:', e);
  } finally {
    loadingLiveChannels.value = false;
  }
};


// 过滤后的直播频道列表
const filteredLiveChannels = computed(() => {
  let list = liveChannels.value;
  if (selectedLiveCategory.value !== '全部') {
    if (selectedLiveCategory.value === '港澳台') {
      list = list.filter(c => c.category === '港澳台' || c.category === '台湾精选');
    } else {
      list = list.filter(c => c.category === selectedLiveCategory.value);
    }
  }

  const kw = (liveSidebarSearch.value || searchKeyword.value).trim().toLowerCase();
  if (kw) {
    list = list.filter(c => 
      c.name.toLowerCase().includes(kw) || 
      (c.intro && c.intro.toLowerCase().includes(kw)) ||
      c.category.toLowerCase().includes(kw)
    );
  }
  return list;
});

// 侧边栏换台过滤列表
const sidebarFilteredChannels = computed(() => {
  const kw = liveSidebarSearch.value.trim().toLowerCase();
  if (!kw) return filteredLiveChannels.value;
  return filteredLiveChannels.value.filter(c => 
    c.name.toLowerCase().includes(kw) || 
    (c.intro && c.intro.toLowerCase().includes(kw))
  );
});

// 点击播放直播频道 (自动获取直链并在右侧播放窗口即时呈现)
const playLiveChannel = async (channel: LiveChannel) => {
  try {
    currentNavMode.value = 'live';
    isLivePlayback.value = true;
    switchingChannelId.value = channel.id;

    // 无论桌面端还是移动端，点击频道立即平滑对齐播放窗口
    nextTick(() => {
      const targetEl = document.querySelector('.iptv-main-stage') || document.querySelector('.iptv-player-container');
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    // 获取同款直链 (自动带防盗签名与自动鉴权握手)
    const streamUrl = await LiveTvService.getStreamUrl(channel.id);

    // 确保当前选中的依然是此频道（防快速连点乱序）
    if (switchingChannelId.value === channel.id) {
      switchingChannelId.value = null;
      currentLiveChannel.value = channel;
      currentEpisodeName.value = channel.name;
      currentEpisodeUrl.value = streamUrl;
      activeVideo.value = {
        id: `live_${channel.id}`,
        title: channel.name,
        cover: channel.logo || '',
        type: `电视直播 · ${channel.category}`,
        year: '实时',
        area: channel.category,
        actor: '',
        director: '',
        desc: channel.intro || '实时光纤直播专线 · 自动刷新防过期',
        remarks: channel.codec || '1080P 原画',
        updateTime: 'LIVE',
        lines: [
          {
            sourceName: '极速直链',
            episodes: [{ name: channel.name, url: streamUrl }]
          }
        ]
      };
      currentLineIndex.value = 0;
      currentInitialTime.value = 0;
      liveStreamVersion.value++;
      savePlayingState();
      triggerTvOsd();
    }
  } catch (err: any) {
    console.warn('播放直播频道暂时不可用:', err);
    switchingChannelId.value = null;
    showToast(`⚠️ 频道 [${channel.name}] 连接超时，请切换其他频道或重试`);
  }
};

const closeLivePlayer = () => {
  flushHistory();
  activeVideo.value = null;
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  currentEpisodeUrl.value = '';
  savePlayingState();
};

// 自动或手动强制刷新频道直链
const handleRefreshLiveStream = async () => {
  if (!currentLiveChannel.value) return;
  console.log('[Live] 触发强制刷新频道直链:', currentLiveChannel.value.name);
  showToast(`正在刷新 [${currentLiveChannel.value.name}] 直链...`, 2000);
  try {
    const freshUrl = await LiveTvService.refreshStreamUrl(currentLiveChannel.value.id);
    currentEpisodeUrl.value = freshUrl;
    liveStreamVersion.value++;
    if (activeVideo.value && activeVideo.value.lines[0]?.episodes[0]) {
      activeVideo.value.lines[0].episodes[0].url = freshUrl;
    }
    showToast(`✅ 直链刷新成功`, 2000);
  } catch (err: any) {
    console.error('[Live] 强制刷新直链失败:', err);
    showToast(`❌ 刷新直链失败，请稍后重试`, 3000);
  }
};

// 点击 Logo 一键返回首页
const goHome = () => {
  closePlayer();
  searchKeyword.value = '';
  if (currentNavMode.value === 'vod') {
    loadLatestUpdates(1);
  } else {
    selectedLiveCategory.value = '全部';
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

// 自动线路故障转移（当某条线路超时时自动切到下一线路）
const handleAutoSwitchLine = () => {
  if (!activeVideo.value || activeVideo.value.lines.length === 0) return;
  triedLineIndices.value.add(currentLineIndex.value);

  let nextLineIndex = -1;
  for (let i = 0; i < activeVideo.value.lines.length; i++) {
    const candidate = (currentLineIndex.value + 1 + i) % activeVideo.value.lines.length;
    if (!triedLineIndices.value.has(candidate)) {
      nextLineIndex = candidate;
      break;
    }
  }

  if (nextLineIndex !== -1) {
    console.log(`[Auto Failover]: 线路 ${currentLineIndex.value + 1} 响应超时，自动切至线路 ${nextLineIndex + 1}`);
    switchLine(nextLineIndex);
  } else {
    console.warn(`[Auto Failover]: 备用线路已遍历，重新轮询第 1 条线路...`);
    triedLineIndices.value.clear();
    switchLine(0);
  }
};

// 播放状态持久化存储 (防止刷新 F5 重置回首页)
const savePlayingState = () => {
  if (typeof sessionStorage === 'undefined') return;

  if (activeVideo.value) {
    const line = activeVideo.value.lines[currentLineIndex.value] || activeVideo.value.lines[0];
    const state = {
      // 只保存当前线路，避免把整部剧集树写进 sessionStorage 造成配额压力
      video: {
        id: activeVideo.value.id,
        title: activeVideo.value.title,
        cover: activeVideo.value.cover,
        type: activeVideo.value.type,
        year: activeVideo.value.year,
        area: activeVideo.value.area,
        actor: activeVideo.value.actor,
        director: activeVideo.value.director,
        desc: activeVideo.value.desc,
        remarks: activeVideo.value.remarks,
        updateTime: activeVideo.value.updateTime,
        lines: line ? [{
          sourceName: line.sourceName,
          parserUrl: line.parserUrl,
          episodes: line.episodes,
        }] : [],
      },
      lineIdx: 0,
      epName: currentEpisodeName.value,
      epUrl: currentEpisodeUrl.value,
      initialTime: currentInitialTime.value,
      isLive: isLivePlayback.value,
      liveChannel: currentLiveChannel.value,
    };

    try {
      sessionStorage.setItem('NEXUS_PLAYING_STATE', JSON.stringify(state));
    } catch (e) {
      console.warn('保存播放状态失败:', e);
    }

    // 使用 replaceState 避免每切一集都污染浏览器/系统返回栈
    try {
      const hash = `#play=${encodeURIComponent(activeVideo.value.id)}&ep=${encodeURIComponent(currentEpisodeName.value)}`;
      history.replaceState(null, document.title, `${location.pathname}${location.search}${hash}`);
    } catch (e) {}
  } else {
    try {
      sessionStorage.removeItem('NEXUS_PLAYING_STATE');
    } catch (e) {}
    if (location.hash.startsWith('#play=')) {
      try {
        history.replaceState(null, document.title, `${location.pathname}${location.search}`);
      } catch (e) {}
    }
  }
};

// 恢复上次播放状态
const restorePlayingState = (): boolean => {
  if (typeof sessionStorage === 'undefined') return false;
  const raw = sessionStorage.getItem('NEXUS_PLAYING_STATE');
  if (raw) {
    try {
      const state = JSON.parse(raw);
      if (state && state.video) {
        activeVideo.value = state.video;
        const lineCount = Array.isArray(state.video.lines) ? state.video.lines.length : 0;
        currentLineIndex.value = Math.min(Math.max(0, state.lineIdx || 0), Math.max(0, lineCount - 1));
        currentEpisodeName.value = state.epName || '';
        currentEpisodeUrl.value = state.epUrl || '';
        currentInitialTime.value = state.initialTime || 0;
        if (state.isLive) {
          isLivePlayback.value = true;
          currentLiveChannel.value = state.liveChannel || null;
          currentNavMode.value = 'live';
        } else {
          isLivePlayback.value = false;
          currentLiveChannel.value = null;
          currentNavMode.value = 'vod';
        }
        return true;
      }
    } catch (e) {
      console.warn('恢复播放状态异常:', e);
    }
  }
  return false;
};

// 关闭播放器
const closePlayer = () => {
  flushHistory();
  activeVideo.value = null;
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  currentInitialTime.value = 0;
  savePlayingState();
};

// 计算属性：当前选中的线路名称
const currentLineName = computed(() => {
  if (!activeVideo.value || activeVideo.value.lines.length === 0) return '';
  const line = activeVideo.value.lines[currentLineIndex.value] || activeVideo.value.lines[0];
  return line ? line.sourceName : '';
});

// 计算属性：当前线路下的剧集
const currentEpisodes = computed(() => {
  if (!activeVideo.value || activeVideo.value.lines.length === 0) return [];
  const line = activeVideo.value.lines[currentLineIndex.value] || activeVideo.value.lines[0];
  return line.episodes || [];
});

// 计算属性：剧集分组
const epGroups = computed(() => {
  const eps = currentEpisodes.value;
  if (eps.length === 0) return [];

  const groups: { label: string; episodes: VideoEpisode[] }[] = [];
  for (let i = 0; i < eps.length; i += GROUP_SIZE) {
    const end = Math.min(i + GROUP_SIZE, eps.length);
    groups.push({
      label: `${i + 1}-${end}`,
      episodes: eps.slice(i, end),
    });
  }
  return groups;
});

// 当前选中分组下的剧集按钮列表
const activeGroupEpisodes = computed(() => {
  if (epGroups.value.length === 0) return [];
  const grp = epGroups.value[activeGroupIndex.value] || epGroups.value[0];
  return grp ? grp.episodes : [];
});

// 监听剧集切换，自动调整选中的分组
watch(currentEpisodeUrl, (newUrl) => {
  if (!newUrl) return;
  const eps = currentEpisodes.value;
  const targetIdx = eps.findIndex(e => e.url === newUrl);
  if (targetIdx !== -1) {
    const targetGroup = Math.floor(targetIdx / GROUP_SIZE);
    activeGroupIndex.value = targetGroup;
  }
});

// 加载全网最近实时更新
let searchSeq = 0;
let scrollRaf = 0;

const loadLatestUpdates = async (page: number = 1, forceRefresh: boolean = false) => {
  if (page === 1) {
    searchSeq++; // 使仍在进行中的旧搜索失效
    const hasCachedHome =
      videoList.value.length > 0 &&
      !searchKeyword.value.trim() &&
      currentSectionTitle.value === '全网最近更新';

    if (!hasCachedHome) {
      loading.value = true;
      videoList.value = [];
    }
    currentPage.value = 1;
    currentSectionTitle.value = '全网最近更新';
    searchKeyword.value = '';

    try {
      const items = await VideoService.getLatestUpdates(1, forceRefresh);
      if (items.length > 0 || !hasCachedHome) {
        videoList.value = items;
      }
    } catch (err) {
      console.error('获取最新更新失败:', err);
    } finally {
      loading.value = false;
    }
  } else {
    loadingMore.value = true;
    try {
      const items = await VideoService.getLatestUpdates(page);
      videoList.value = [...videoList.value, ...items];
    } catch (err) {
      console.error('加载下一页更新失败:', err);
    } finally {
      loadingMore.value = false;
    }
  }
};

// 瀑布流触底自动加载下一页
const loadNextPage = () => {
  if (loading.value || loadingMore.value) return;
  if (!searchKeyword.value.trim()) {
    currentPage.value += 1;
    loadLatestUpdates(currentPage.value);
  }
};

// 监听页面触底滚动（rAF 合并 + 被动监听）
const handleScroll = () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    if (loading.value || loadingMore.value) return;
    if (searchKeyword.value.trim()) return;

    const scrollHeight = document.documentElement.scrollHeight;
    const scrollTop = document.documentElement.scrollTop || document.body.scrollTop;
    const clientHeight = document.documentElement.clientHeight;

    if (scrollTop + clientHeight >= scrollHeight - 350) {
      loadNextPage();
    }
  });
};

const searchInputRef = ref<HTMLInputElement | null>(null);
const searching = ref(false);

const getQueryText = (): string => {
  const domVal = searchInputRef.value ? searchInputRef.value.value : '';
  const val = domVal || searchKeyword.value || '';
  const trimmed = val.trim();
  if (trimmed) {
    searchKeyword.value = trimmed;
  }
  return trimmed;
};

// 软键盘/键盘回车搜索
const handleEnterSearch = (e: Event) => {
  const target = e.target as HTMLElement;
  if (target) target.blur(); // 软键盘收起
  doSearch(1);
};

// 显式清空搜索
const clearSearch = () => {
  searchKeyword.value = '';
  if (searchInputRef.value) searchInputRef.value.value = '';
  loadLatestUpdates(1);
};

// 搜索视频（带请求序号，避免慢请求覆盖新结果）
const doSearch = async (page: number = 1) => {
  const query = getQueryText();
  if (!query) return; // 避免软键盘 IME 输入法确认 Enter 导致的空关键词回跳首页

  const seq = ++searchSeq;

  // 如果在播放页搜索，自动关闭播放器以展示搜索结果
  if (activeVideo.value) {
    closePlayer();
  }

  if (page === 1) {
    searching.value = true;
    loading.value = true;
    currentPage.value = 1;
    videoList.value = [];
  } else {
    loadingMore.value = true;
  }
  currentSectionTitle.value = `"${query}" 的搜索结果`;

  try {
    const items = await VideoService.searchVideos(query, page);
    if (seq !== searchSeq) return; // 已有更新的搜索请求，丢弃本次结果

    if (page === 1) {
      videoList.value = items;
    } else {
      videoList.value = [...videoList.value, ...items];
    }
  } catch (err) {
    console.error('搜索异常:', err);
  } finally {
    if (seq === searchSeq) {
      searching.value = false;
      loading.value = false;
      loadingMore.value = false;
    }
  }
};

// 选中影片播放
const selectVideo = async (video: VideoDetail) => {
  // 确保切到影视点播模式，并彻底重置直播播放状态
  currentNavMode.value = 'vod';
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  switchingChannelId.value = null;

  // 1. 立即弹出面板并自动跳到播放窗口，实现零延迟响应交互
  activeVideo.value = video;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  nextTick(() => {
    const playerEl = document.querySelector('.active-player-section');
    if (playerEl) {
      playerEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  
  // 初始化默认线路 index (通常外部只带有默认线路)
  let defaultIdx = 0;
  if (video.lines && video.lines.length > 1) {
    defaultIdx = 1;
  }
  currentLineIndex.value = defaultIdx;
  activeGroupIndex.value = 0;
  triedLineIndices.value.clear();

  // 检查是否有历史播放记录，优先续播上一次看过的集数与秒数
  const lastProgress = UserLibraryService.getProgress(video.id);

  if (lastProgress && video.lines && video.lines.length > 0) {
    currentLineIndex.value = lastProgress.lineIdx || 0;
    currentEpisodeName.value = lastProgress.epName;
    currentEpisodeUrl.value = lastProgress.epUrl;
    currentInitialTime.value = lastProgress.currentTime;
  } else if (video.lines && video.lines.length > 0 && video.lines[defaultIdx].episodes.length > 0) {
    const firstEp = video.lines[defaultIdx].episodes[0];
    currentEpisodeName.value = firstEp.name;
    currentEpisodeUrl.value = firstEp.url;
    currentInitialTime.value = 0;
  } else {
    currentEpisodeName.value = '';
    currentEpisodeUrl.value = '';
    currentInitialTime.value = 0;
  }

  savePlayingState();
  window.scrollTo({ top: 0, behavior: 'smooth' });

  // 2. 后台异步静默拉取并补全全网备用专线 (量子 + 光速 + 非凡多源保障)
  try {
    const fullVideo = await VideoService.ensureMultiLineVideo(video);
    
    // 只有当用户没有切出当前视频时才进行无缝替换
    if (activeVideo.value && activeVideo.value.id === video.id) {
      activeVideo.value = fullVideo;
      
      // 如果这不是从历史记录进来的，并且刚刚只显示了 1 条默认线路，现在拿到了多条高质量专线，自动无缝切到专线 (如 index 1)
      if (!lastProgress && fullVideo.lines.length > 1 && currentLineIndex.value === 0) {
        currentLineIndex.value = 1;
        if (fullVideo.lines[1].episodes.length > 0) {
          currentEpisodeName.value = fullVideo.lines[1].episodes[0].name;
          currentEpisodeUrl.value = fullVideo.lines[1].episodes[0].url;
        }
      } else if (lastProgress) {
        // 如果是从历史记录进来的，防止原先的线路超界
        if (currentLineIndex.value >= fullVideo.lines.length) {
          currentLineIndex.value = 0;
        }
      }
    }
  } catch (err) {
    console.error('后台加载多线路失败：', err);
  }
};

// 切换线路
const switchLine = (lineIdx: number) => {
  const currentEpNameStr = currentEpisodeName.value;
  currentLineIndex.value = lineIdx;
  
  const eps = currentEpisodes.value;
  if (eps.length > 0) {
    // 1. 先尝试完全同名匹配
    let sameEp = eps.find(e => e.name === currentEpNameStr);
    
    // 2. 如果没找到，尝试提取数字进行匹配 (例如 "第01集" 匹配 "第1集")
    if (!sameEp) {
      const currentNumStr = currentEpNameStr.replace(/[^0-9]/g, '');
      if (currentNumStr) {
        const currentNum = parseInt(currentNumStr, 10);
        sameEp = eps.find(e => {
          const numStr = e.name.replace(/[^0-9]/g, '');
          return numStr ? parseInt(numStr, 10) === currentNum : false;
        });
      }
    }

    if (sameEp) {
      playEpisode(sameEp);
    } else {
      activeGroupIndex.value = 0;
      playEpisode(eps[0]);
    }
  }
};

// 播放具体某集
const playEpisode = (ep: VideoEpisode) => {
  currentEpisodeName.value = ep.name;
  currentEpisodeUrl.value = ep.url;
  
  // 检查具体此集是否有播放历史
  const progress = UserLibraryService.getProgress(activeVideo.value?.id || '', ep.url);
  if (progress) {
    currentInitialTime.value = progress.currentTime;
  } else {
    currentInitialTime.value = 0;
  }

  savePlayingState();
};

// 自动连播下一集
const playNextEpisode = () => {
  const eps = currentEpisodes.value;
  const currentIdx = eps.findIndex(e => e.url === currentEpisodeUrl.value);
  if (currentIdx !== -1 && currentIdx < eps.length - 1) {
    const nextEp = eps[currentIdx + 1];
    console.log('自动播放下一集:', nextEp.name);
    playEpisode(nextEp);
  }
};

let unregisterTvRemote: (() => void) | null = null;

onMounted(() => {
  // 1. 初始化 TV 遥控器状态机与监听
  TvRemoteService.init();

  unregisterTvRemote = TvRemoteService.onKey((e: TvKeyEvent) => {
    // A. 直播模式下的遥控交互
    if (currentNavMode.value === 'live') {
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
          if (filteredLiveChannels.value.length > 0) {
            focusedLiveChannelIndex.value = Math.min(focusedLiveChannelIndex.value + 1, filteredLiveChannels.value.length - 1);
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
          const curIdx = liveCategories.indexOf(selectedLiveCategory.value);
          if (curIdx > 0) {
            selectLiveCategory(liveCategories[curIdx - 1], curIdx - 1);
          }
          return true;
        }
      } else if (e.action === 'RIGHT') {
        if (liveFocusArea.value === 'cat') {
          const curIdx = liveCategories.indexOf(selectedLiveCategory.value);
          if (curIdx < liveCategories.length - 1) {
            selectLiveCategory(liveCategories[curIdx + 1], curIdx + 1);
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
          const ch = filteredLiveChannels.value[focusedLiveChannelIndex.value];
          if (ch) {
            playLiveChannel(ch);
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
    if (currentNavMode.value === 'vod') {
      // B.1 播放器激活中
      if (activeVideo.value) {
        if (e.action === 'BACK') {
          closePlayer();
          return true;
        } else if (e.action === 'MENU') {
          showTvMainMenu.value = true;
          return true;
        }
        return false;
      }

      // B.2 弹窗打开中
      if (showLibraryModal.value) {
        if (e.action === 'BACK') {
          showLibraryModal.value = false;
          return true;
        }
        return false;
      }
      if (showSettingsModal.value) {
        if (e.action === 'BACK') {
          showSettingsModal.value = false;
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
        focusedVodIndex.value = Math.min(focusedVodIndex.value + 1, videoList.value.length - 1);
        scrollToFocusedVod();
        return true;
      } else if (e.action === 'LEFT') {
        focusedVodIndex.value = Math.max(focusedVodIndex.value - 1, 0);
        scrollToFocusedVod();
        return true;
      } else if (e.action === 'DOWN') {
        const nextIdx = focusedVodIndex.value + 4;
        if (nextIdx >= videoList.value.length - 2) {
          loadNextPage();
        }
        focusedVodIndex.value = Math.min(nextIdx, videoList.value.length - 1);
        scrollToFocusedVod();
        return true;
      } else if (e.action === 'UP') {
        focusedVodIndex.value = Math.max(focusedVodIndex.value - 4, 0);
        scrollToFocusedVod();
        return true;
      } else if (e.action === 'OK') {
        const item = videoList.value[focusedVodIndex.value];
        if (item) {
          selectVideo(item);
        }
        return true;
      } else if (e.action === 'BACK' || e.action === 'MENU') {
        showTvMainMenu.value = true;
        return true;
      }
    }

    return false;
  });

  // 2. 启动即握手 hd.rip 并自动拉取最新直播频道与直链
  LiveTvService.initService();

  // 首屏缓存优先渲染，再后台静默刷新
  const cachedLatest = VideoService.getCachedLatestUpdates();
  if (cachedLatest.length > 0) {
    videoList.value = cachedLatest;
    currentPage.value = 1;
    loading.value = false;
  }

  const restored = restorePlayingState();
  fetchLiveChannels().then(() => {
    // 只有用户上次停留在直播模式时才自动播放首个频道，尊重“影视点播”偏好
    if (
      !restored &&
      currentNavMode.value === 'live' &&
      filteredLiveChannels.value.length > 0 &&
      !activeVideo.value
    ) {
      playLiveChannel(filteredLiveChannels.value[0]);
    }
  });

  loadLatestUpdates(1, true);
  refreshLibraryCounts();
  if (restored) {
    console.log('成功从本地恢复上次刷新前的播放界面！');
  }

  window.addEventListener('scroll', handleScroll, { passive: true });
  document.addEventListener('visibilitychange', handleVisibilityChange);
});

const handleVisibilityChange = () => {
  if (document.visibilityState === 'hidden') {
    flushHistory();
  }
};

onBeforeUnmount(() => {
  flushHistory();
  if (unregisterTvRemote) {
    unregisterTvRemote();
  }
  window.removeEventListener('scroll', handleScroll);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  if (scrollRaf) {
    cancelAnimationFrame(scrollRaf);
    scrollRaf = 0;
  }
});
</script>

<style scoped>
.app-window {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: #141414;
}

.app-header {
  height: 60px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: nowrap;
  position: sticky;
  top: 0;
  z-index: 100;
  border-radius: 0 0 var(--radius-md) var(--radius-md);
  margin-bottom: 20px;
}

.is-electron .app-header {
  top: 38px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.brand.cursor-pointer {
  cursor: pointer;
  transition: transform 0.25s ease, opacity 0.25s ease;
}

.brand.cursor-pointer:hover {
  transform: scale(1.04);
  opacity: 0.9;
}

.logo-icon {
  font-size: 26px;
  background: var(--accent-gradient);
  -webkit-background-clip: text;
  -webkit-text-fill-color: transparent;
}

.logo-text h1 {
  font-size: 17px;
  font-weight: 700;
  letter-spacing: -0.5px;
}

.version-tag {
  font-size: 10px;
  color: var(--accent-primary);
  background: rgba(200, 147, 60, 0.15);
  padding: 2px 6px;
  border-radius: 4px;
  font-weight: 600;
}

.search-box {
  display: flex;
  align-items: center;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 20px;
  padding: 4px 6px 4px 16px;
  flex: 1;
  max-width: 480px;
  min-width: 140px;
  transition: all 0.3s ease;
  position: relative;
  flex-shrink: 1;
}

.search-box:focus-within {
  background: rgba(255, 255, 255, 0.09);
  border-color: var(--accent-primary);
  box-shadow: 0 0 0 3px rgba(200, 147, 60, 0.12);
}

.search-icon {
  font-size: 14px;
  margin-right: 8px;
  opacity: 0.6;
}

.search-box input {
  flex: 1;
  background: transparent;
  color: var(--text-main);
  font-size: 13px;
  border: none;
  outline: none;
}

.clear-btn {
  background: transparent;
  color: var(--text-muted);
  font-size: 14px;
  padding: 0 6px;
  cursor: pointer;
}

.search-btn {
  height: 28px;
  padding: 0 14px;
  background: var(--accent-gradient);
  color: #141414;
  font-weight: 600;
  font-size: 12px;
  border-radius: 14px;
  cursor: pointer;
  white-space: nowrap;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  min-width: 68px;
}

.search-btn:hover {
  opacity: 0.9;
  transform: scale(1.02);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: nowrap;
}

.header-actions .icon-btn {
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-main);
  padding: 6px 14px;
  border-radius: 18px;
  font-size: 12px;
  font-weight: 500;
  border: 1px solid var(--border-color);
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 6px;
}

.header-actions .icon-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

.nav-badge {
  font-size: 10px;
  background: var(--accent-primary);
  color: #fff;
  padding: 1px 6px;
  border-radius: 10px;
  font-weight: 700;
}

.meta-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}

.meta-header h2 {
  font-size: 16px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex: 1;
}

.fav-toggle-btn {
  background: rgba(255, 255, 255, 0.08);
  color: #eef0f4;
  font-size: 13px;
  font-weight: 600;
  padding: 6px 16px;
  height: 32px;
  border-radius: 16px;
  border: 1px solid var(--border-color);
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  transition: all 0.25s ease;
}

.fav-toggle-btn:hover {
  background: rgba(138, 71, 38, 0.25);
  color: #d6a54c;
  border-color: rgba(200, 147, 60, 0.5);
}

.fav-toggle-btn.active {
  background: #c8933c;
  color: #141414;
  border-color: transparent;
  box-shadow: 0 4px 12px rgba(200, 147, 60, 0.22);
}

.app-body {
  flex: 1;
  max-width: 1440px;
  width: 100%;
  margin: 0 auto;
  padding: 0 24px 40px;
}

/* 嵌入式播放器界面 */
.active-player-section {
  display: grid;
  grid-template-columns: 1fr 380px;
  gap: 20px;
  /* 动态适应大屏幕、带鱼屏与横屏平板的高度 */
  height: clamp(450px, calc(100vh - 160px), 720px);
  padding: 16px;
  margin-bottom: 30px;
  overflow: hidden;
  position: relative;
  z-index: 10;
}

.player-left {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.player-right-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  min-height: 0;
  overflow: hidden;
}

.video-meta {
  background: rgba(255, 255, 255, 0.03);
  padding: 12px 16px;
  border-radius: var(--radius-sm);
  flex-shrink: 0;
}

.meta-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.meta-title-box {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-width: 220px;
}

.meta-title-box h2 {
  font-size: 16px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.playing-ep-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  color: #d6a54c;
  background: rgba(214, 165, 76, 0.15);
  padding: 2px 8px;
  border-radius: 10px;
  border: 1px solid rgba(214, 165, 76, 0.3);
  width: fit-content;
}

.back-link-btn {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-muted);
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 12px;
  cursor: pointer;
}

.back-link-btn:hover {
  background: rgba(255, 255, 255, 0.16);
  color: var(--text-main);
}

.tags {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}

.tag {
  font-size: 11px;
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-muted);
  padding: 2px 8px;
  border-radius: 4px;
}

.desc {
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.line-selector {
  flex-shrink: 0;
}

.line-selector label {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 6px;
  display: block;
}

.line-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.line-tabs button {
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-muted);
  font-size: 12px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  cursor: pointer;
}

.line-tabs button.active {
  background: var(--accent-primary);
  color: #fff;
  border-color: var(--accent-primary);
  font-weight: 600;
}

.episodes-selector {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: rgba(255, 255, 255, 0.02);
  padding: 12px;
  border-radius: var(--radius-sm);
  overflow: hidden;
  min-height: 0;
}

.ep-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  flex-shrink: 0;
}

.ep-header h3 {
  font-size: 14px;
}

.ep-count {
  font-size: 11px;
  color: var(--text-muted);
}

.ep-group-tabs {
  display: flex;
  gap: 6px;
  margin-bottom: 10px;
  overflow-x: auto;
  padding-bottom: 4px;
  flex-shrink: 0;
}

.ep-group-tabs button {
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-muted);
  font-size: 11px;
  height: 28px;
  padding: 0 10px;
  border-radius: 6px;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--border-color);
}

.ep-group-tabs button.active {
  background: rgba(200, 147, 60, 0.3);
  color: #e0bc7a;
  border: 1px solid rgba(200, 147, 60, 0.5);
}

.episodes-grid {
  flex: 1;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
  grid-auto-rows: 34px;
  gap: 8px;
  overflow-y: auto;
  padding-right: 6px;
  align-content: start;
}

.episodes-grid button {
  height: 34px;
  min-height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(255, 255, 255, 0.05);
  color: var(--text-muted);
  font-size: 12px;
  line-height: 1;
  padding: 0 4px;
  border-radius: 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border: 1px solid var(--border-color);
  cursor: pointer;
  box-sizing: border-box;
}

.episodes-grid button:hover {
  background: rgba(255, 255, 255, 0.1);
  color: var(--text-main);
}

.episodes-grid button.active {
  background: var(--accent-gradient);
  color: #141414;
  font-weight: 600;
  border-color: transparent;
}

/* 视频列表与搜索 */
.section-title-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}

.section-title-bar h2 {
  font-size: 20px;
  font-weight: 700;
}

.result-count {
  font-size: 13px;
  color: var(--text-muted);
}

.video-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 20px;
}

.video-card {
  border-radius: var(--radius-md);
  overflow: hidden;
  cursor: pointer;
  transition: all 0.3s ease;
  display: flex;
  flex-direction: column;
  content-visibility: auto;
  contain-intrinsic-size: auto 340px;
}

.video-card:hover {
  transform: translateY(-4px);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.45);
  border-color: rgba(200, 147, 60, 0.35);
}

.cover-wrapper {
  position: relative;
  aspect-ratio: 3 / 4;
  overflow: hidden;
  background: #1f2022;
}

.cover-wrapper img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 0.4s ease;
}

.video-card:hover .cover-wrapper img {
  transform: scale(1.08);
}

.cover-overlay {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.3s;
}

.video-card:hover .cover-overlay {
  opacity: 1;
}

.play-icon {
  font-size: 36px;
  color: #fff;
  filter: drop-shadow(0 4px 10px rgba(0,0,0,0.5));
}

.ep-badge, .type-badge {
  position: absolute;
  bottom: 8px;
  right: 8px;
  font-size: 11px;
  background: rgba(20, 20, 20, 0.85);
  color: #e0bc7a;
  padding: 2px 8px;
  border-radius: 4px;
  backdrop-filter: blur(4px);
}

.card-info {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.card-info .title {
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-muted);
}

/* 骨架屏 & 加载动画 */
.loading-full-wrapper {
  display: flex;
  flex-direction: column;
  gap: 30px;
}

.loading-modal-card {
  padding: 40px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  text-align: center;
}

.cyber-spinner {
  position: relative;
  width: 70px;
  height: 70px;
}

.ring {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  border: 3px solid transparent;
}

.ring-outer {
  border-top-color: var(--accent-primary);
  border-right-color: var(--accent-primary);
  animation: spin 1.2s cubic-bezier(0.5, 0, 0.5, 1) infinite;
}

.ring-inner {
  inset: 10px;
  border-bottom-color: #8a4726;
  border-left-color: #8a4726;
  animation: spin-reverse 0.9s cubic-bezier(0.5, 0, 0.5, 1) infinite;
}

.center-icon {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
}

@keyframes spin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}

@keyframes spin-reverse {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(-360deg); }
}

.loading-text h3 {
  font-size: 16px;
  margin-bottom: 6px;
}

.loading-text p {
  font-size: 13px;
  color: var(--text-muted);
}

.skeleton-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 20px;
}

.skeleton-card {
  border-radius: var(--radius-md);
  overflow: hidden;
  height: 320px;
  display: flex;
  flex-direction: column;
}

.skeleton-cover {
  flex: 1;
  background: rgba(255, 255, 255, 0.05);
}

.skeleton-info {
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.skeleton-line {
  height: 14px;
  background: rgba(255, 255, 255, 0.05);
  border-radius: 4px;
}

.skeleton-title {
  width: 70%;
}

.skeleton-sub {
  width: 40%;
}

.shimmer {
  position: relative;
  overflow: hidden;
}

.shimmer::after {
  position: absolute;
  inset: 0;
  transform: translateX(-100%);
  background: linear-gradient(
    90deg,
    rgba(255, 255, 255, 0) 0,
    rgba(255, 255, 255, 0.06) 50%,
    rgba(255, 255, 255, 0) 100%
  );
  animation: shimmer 1.8s infinite;
  content: '';
}

@keyframes shimmer {
  100% {
    transform: translateX(100%);
  }
}

.empty-state {
  padding: 60px;
  text-align: center;
}

.empty-icon {
  font-size: 48px;
  margin-bottom: 12px;
}

.empty-state h3 {
  font-size: 18px;
  margin-bottom: 8px;
}

.empty-state p {
  color: var(--text-muted);
  font-size: 14px;
}

.auto-load-bar {
  margin-top: 30px;
  padding: 20px;
  text-align: center;
}

.auto-load-spinner {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 12px;
  font-size: 13px;
  color: var(--text-muted);
}

.audio-wave {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 16px;
}

.audio-wave span {
  width: 3px;
  background: var(--accent-primary);
  animation: wave 1s ease-in-out infinite;
}

.audio-wave span:nth-child(1) { height: 40%; animation-delay: 0.1s; }
.audio-wave span:nth-child(2) { height: 80%; animation-delay: 0.2s; }
.audio-wave span:nth-child(3) { height: 100%; animation-delay: 0.3s; }
.audio-wave span:nth-child(4) { height: 60%; animation-delay: 0.4s; }
.audio-wave span:nth-child(5) { height: 30%; animation-delay: 0.5s; }

@keyframes wave {
  0%, 100% { transform: scaleY(0.4); }
  50% { transform: scaleY(1); }
}

.auto-load-tip {
  font-size: 13px;
  color: var(--text-muted);
  opacity: 0.6;
}

/* 📱 移动端 / 手机端 全屏响应式兼容量身适配 (格局清晰分明，绝不折叠重叠) */
@media (max-width: 900px) {
  .app-header {
    height: auto;
    padding: 10px 14px;
    flex-direction: column;
    gap: 10px;
    position: relative;
    top: 0;
  }

  .brand {
    width: 100%;
    justify-content: space-between;
  }

  .search-box {
    width: 100%;
    height: 38px;
  }

  .header-actions {
    width: 100%;
    justify-content: space-between;
    overflow-x: auto;
    padding-bottom: 2px;
  }

  .header-actions .icon-btn {
    flex: 1;
    justify-content: center;
    white-space: nowrap;
    padding: 6px 10px;
    font-size: 11px;
  }

  .app-body {
    padding: 0 12px 30px;
  }

  /* 移动端/竖屏平板播放区域：由 2 列横排切为上下单列布局，格局清晰分明 */
  .active-player-section {
    grid-template-columns: 1fr;
    height: auto;
    max-height: none;
    padding: 10px;
    gap: 14px;
  }

  .player-left {
    height: 56.25vw; /* 严格维持 16:9 原生影视比例 */
    /* 移除死板的 280px 限制，改为基于视口高度，让平板也能铺满横向享受大屏 */
    max-height: 55vh; 
    min-height: 200px;
    width: 100%;
    position: relative;
    overflow: hidden;
    border-radius: 12px;
  }

  .player-right-panel {
    height: auto;
    width: 100%;
  }

  .video-meta h2 {
    font-size: 15px;
  }

  .fav-toggle-btn {
    padding: 4px 12px;
    height: 28px;
    font-size: 11px;
  }

  .episodes-selector {
    height: 260px;
  }

  .episodes-grid {
    grid-template-columns: repeat(auto-fill, minmax(68px, 1fr));
    grid-auto-rows: 32px;
    gap: 6px;
  }

  .episodes-grid button {
    height: 32px;
    min-height: 32px;
    font-size: 11px;
  }

  .video-grid {
    grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
    gap: 12px;
  }

  .card-info {
    padding: 8px;
  }

  .card-info .title {
    font-size: 13px;
  }

  .section-title-bar h2 {
    font-size: 16px;
  }
}

/* 针对极限小尺寸手机 (如 iPhone SE) 或折叠屏外屏的补充微调 */
@media (max-width: 480px) {
  .player-left {
    max-height: 260px;
  }
  .episodes-selector {
    height: 220px;
  }
  .video-grid {
    grid-template-columns: repeat(2, 1fr); /* 手机端强制两列，封面更大气 */
    gap: 10px;
  }
}

/* ==================== 电视直播导航与分类组件 ==================== */
.nav-mode-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  background: rgba(20, 20, 20, 0.6);
  padding: 4px;
  border-radius: 20px;
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.nav-tab-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border-radius: 16px;
  font-size: 13px;
  font-weight: 600;
  color: #9aa0a8;
  background: transparent;
  border: none;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.nav-tab-btn:hover {
  color: #ffffff;
  background: rgba(255, 255, 255, 0.06);
}

.nav-tab-btn.active {
  color: #141414;
  background: #c8933c;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
}

.live-dot-badge {
  background: #ef4444;
  color: #fff;
  font-size: 9px;
  font-weight: 800;
  padding: 1px 5px;
  border-radius: 8px;
  letter-spacing: 0.5px;
  animation: pulseLive 1.5s infinite;
}

.sync-live-btn {
  background: rgba(200, 147, 60, 0.15) !important;
  border-color: rgba(200, 147, 60, 0.3) !important;
  color: #e0bc7a !important;
}

.sync-live-btn:hover {
  background: rgba(200, 147, 60, 0.35) !important;
  color: #fff !important;
}

/* ==================== 电视直播 IPTV 经典双视窗与全屏模式 ==================== */
.iptv-root-layout {
  display: flex;
  gap: 20px;
  width: 100%;
  min-height: calc(100vh - 120px);
  position: relative;
  align-items: flex-start;
}

.iptv-root-layout.is-tv-fullscreen {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  margin: 0;
  padding: 0;
  z-index: 9999;
  background: #000;
  overflow: hidden;
}

.iptv-root-layout.is-tv-fullscreen .iptv-sidebar {
  display: none !important;
}

/* 左侧：IPTV 频道导航面板 */
.iptv-sidebar {
  width: 360px;
  min-width: 320px;
  max-width: 380px;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg);
  overflow: hidden;
  height: calc(100vh - 110px);
  position: sticky;
  top: 80px;
  background: rgba(26, 27, 29, 0.75);
  backdrop-filter: blur(16px);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.iptv-sidebar-header {
  padding: 14px 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  display: flex;
  flex-direction: column;
  gap: 12px;
  background: rgba(20, 20, 20, 0.6);
}

.iptv-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.iptv-title-left {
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
  color: #ffffff;
}

.iptv-total-badge {
  font-size: 11px;
  color: #10b981;
  background: rgba(16, 185, 129, 0.15);
  border: 1px solid rgba(16, 185, 129, 0.3);
  padding: 2px 8px;
  border-radius: 10px;
  font-weight: 600;
}

/* 侧边栏搜索框 */
.iptv-search-box {
  display: flex;
  align-items: center;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  padding: 6px 10px;
  gap: 8px;
}

.iptv-search-icon {
  font-size: 12px;
  opacity: 0.6;
}

.iptv-search-input {
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  color: #eef0f4;
  font-size: 13px;
}

.iptv-search-clear {
  background: none;
  border: none;
  color: #9aa0a8;
  cursor: pointer;
  font-size: 12px;
  padding: 2px 6px;
}

/* 侧边栏分类选择器：紧凑网格布局，全部分类完整可见，无横向遮挡 */
.iptv-categories {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
  max-height: 125px;
  overflow-y: auto;
  padding-right: 2px;
}

@media (max-width: 360px) {
  .iptv-categories {
    grid-template-columns: repeat(3, 1fr);
  }
}

.iptv-categories::-webkit-scrollbar {
  width: 4px;
}

.iptv-categories::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.15);
  border-radius: 4px;
}

.iptv-cat-pill {
  padding: 6px 2px;
  border-radius: 6px;
  font-size: 11px;
  color: #9aa0a8;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.06);
  cursor: pointer;
  transition: all 0.2s;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  white-space: nowrap;
}

.iptv-cat-pill:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  border-color: rgba(200, 147, 60, 0.4);
}

.iptv-cat-pill.active {
  background: #c8933c;
  color: #141414;
  border-color: rgba(200, 147, 60, 0.8);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);
  font-weight: 600;
}

.iptv-cat-count {
  font-size: 9px;
  opacity: 0.8;
  background: rgba(0, 0, 0, 0.25);
  padding: 1px 3px;
  border-radius: 4px;
}

.iptv-switching-tag {
  font-size: 10px;
  color: #c8933c;
  background: rgba(200, 147, 60, 0.15);
  border: 1px solid rgba(200, 147, 60, 0.3);
  padding: 1px 5px;
  border-radius: 4px;
  margin-left: 6px;
  font-weight: 500;
}

.iptv-channel-item.is-switching {
  border-color: rgba(200, 147, 60, 0.5);
  background: rgba(200, 147, 60, 0.1);
}

/* 频道垂直滚动列表 */
.iptv-channel-list {
  flex: 1;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.iptv-loading-state,
.iptv-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 40px 16px;
  color: #9aa0a8;
  font-size: 13px;
}

.cyber-spinner-mini {
  width: 24px;
  height: 24px;
  border: 2px solid rgba(200, 147, 60, 0.2);
  border-top-color: #c8933c;
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

.iptv-channel-item {
  display: flex;
  align-items: center;
  padding: 8px 12px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.02);
  border: 1px solid transparent;
  cursor: pointer;
  transition: all 0.2s;
  gap: 10px;
  /* 跳过屏幕外频道的布局与绘制，长频道列表滚动更顺滑 */
  content-visibility: auto;
  contain-intrinsic-size: auto 64px;
}

.iptv-channel-item:hover {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.1);
}

.iptv-channel-item.is-active {
  background: rgba(200, 147, 60, 0.18);
  border-color: rgba(200, 147, 60, 0.5);
  box-shadow: 0 2px 10px rgba(200, 147, 60, 0.15);
}

.iptv-item-index {
  font-size: 12px;
  font-weight: 700;
  color: #6e747c;
  min-width: 22px;
}

.iptv-channel-item.is-active .iptv-item-index {
  color: #d6a54c;
}

.iptv-item-logo {
  width: 38px;
  height: 38px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.3);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
  padding: 3px;
}

.iptv-item-logo img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.iptv-item-fallback {
  font-size: 18px;
}

.iptv-item-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.iptv-item-name {
  font-size: 13.5px;
  font-weight: 600;
  color: #e6e9f0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.iptv-channel-item.is-active .iptv-item-name {
  color: #fff;
  font-weight: 700;
}

.iptv-item-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: #6e747c;
}

.iptv-sub-cat {
  color: #9aa0a8;
}

.iptv-sub-intro {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 130px;
}

.iptv-item-status {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.iptv-codec-badge {
  font-size: 10px;
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: #c3c8d0;
  font-weight: 600;
}

/* 正在播放的动态跳动音频波形动画 */
.iptv-sound-wave {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 14px;
}

.iptv-sound-wave span {
  width: 3px;
  background: #10b981;
  border-radius: 2px;
  animation: soundWave 0.8s infinite ease-in-out alternate;
}

.iptv-sound-wave span:nth-child(1) { height: 6px; animation-delay: 0.1s; }
.iptv-sound-wave span:nth-child(2) { height: 14px; animation-delay: 0.3s; }
.iptv-sound-wave span:nth-child(3) { height: 10px; animation-delay: 0.2s; }

@keyframes soundWave {
  0% { height: 4px; }
  100% { height: 14px; }
}

/* 右侧：主播放舞台 */
.iptv-main-stage {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.iptv-player-container {
  width: 100%;
  border-radius: var(--radius-lg);
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #000;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.iptv-player-frame {
  width: 100%;
  height: calc(100vh - 240px);
  min-height: 480px;
  background: #000;
  position: relative;
  overflow: hidden;
}

/* 全屏状态下主舞台铺满 100vw x 100vh */
.iptv-root-layout.is-tv-fullscreen .iptv-main-stage,
.iptv-root-layout.is-tv-fullscreen .iptv-player-container,
.iptv-root-layout.is-tv-fullscreen .iptv-player-frame {
  width: 100vw;
  height: 100vh;
  min-height: 100vh;
  border-radius: 0;
  border: none;
}

/* TV 遥控器与键盘焦点高亮外发光 */
.iptv-channel-item.is-tv-focused {
  outline: 3px solid #c8933c !important;
  box-shadow: 0 0 20px rgba(200, 147, 60, 0.6) !important;
  background: rgba(200, 147, 60, 0.15) !important;
  transform: translateX(4px);
}

.iptv-cat-pill.is-tv-focused {
  outline: 2px solid #c8933c !important;
  box-shadow: 0 0 15px rgba(200, 147, 60, 0.5) !important;
  color: #fff !important;
}

.video-card.is-tv-focused {
  outline: 4px solid #c8933c !important;
  box-shadow: 0 0 35px rgba(200, 147, 60, 0.75), 0 16px 40px rgba(0, 0, 0, 0.85) !important;
  transform: scale(1.06) translateY(-8px) !important;
  border-color: rgba(200, 147, 60, 0.9) !important;
  z-index: 20;
}

/* 播放器下方详情与工具条 */
.iptv-channel-toolbar {
  padding: 16px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  background: rgba(20, 20, 20, 0.5);
  border-top: 1px solid rgba(255, 255, 255, 0.06);
  flex-wrap: wrap;
}

.iptv-current-info {
  flex: 1;
  min-width: 200px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.iptv-current-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.iptv-current-title-row h2 {
  font-size: 20px;
  font-weight: 700;
  color: #fff;
  margin: 0;
}

.iptv-live-tag {
  font-size: 11px;
  background: #ef4444;
  color: #fff;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 4px;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.iptv-cat-tag {
  font-size: 11px;
  background: rgba(200, 147, 60, 0.15);
  border: 1px solid rgba(200, 147, 60, 0.3);
  color: #e0bc7a;
  padding: 2px 8px;
  border-radius: 4px;
}

.iptv-codec-tag {
  font-size: 11px;
  background: rgba(255, 255, 255, 0.08);
  color: #9aa0a8;
  padding: 2px 6px;
  border-radius: 4px;
}

.iptv-current-desc {
  font-size: 13px;
  color: #9aa0a8;
  margin: 0;
}

.iptv-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.iptv-action-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  color: #c3c8d0;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  cursor: pointer;
  transition: all 0.2s;
}

.iptv-action-btn:hover {
  background: rgba(200, 147, 60, 0.25);
  border-color: rgba(200, 147, 60, 0.5);
  color: #fff;
}

/* 待机画面 */
.iptv-standby-screen {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 460px;
  border-radius: var(--radius-lg);
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(26, 27, 29, 0.6);
  text-align: center;
  padding: 40px;
}

.iptv-standby-content {
  max-width: 420px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.iptv-standby-icon {
  font-size: 56px;
  margin-bottom: 6px;
}

.iptv-standby-content h2 {
  font-size: 20px;
  font-weight: 700;
  color: #eef0f4;
  margin: 0;
}

.iptv-standby-content p {
  font-size: 14px;
  color: #6e747c;
  margin: 0;
  line-height: 1.5;
}

.iptv-play-first-btn {
  margin-top: 10px;
  padding: 12px 24px;
  border-radius: 24px;
  font-size: 14px;
  font-weight: 600;
  color: #141414;
  background: #c8933c;
  border: none;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
  transition: all 0.2s;
}

.iptv-play-first-btn:hover {
  transform: translateY(-2px);
  background: #d6a54c;
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.4);
}

.live-dot-mini {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #10b981;
}

.live-dot-mini.active {
  background: #ef4444;
  box-shadow: 0 0 8px #ef4444;
  animation: pulseLive 1.5s infinite;
}

/* 平板与移动端头部防重叠防挤压适配 */
@media (max-width: 900px) {
  .app-header {
    padding: 0 12px;
    gap: 8px;
  }
  .brand .logo-text {
    display: none;
  }
  .header-actions .icon-btn {
    padding: 6px 10px;
    font-size: 11px;
  }
}

/* 移动端 / 竖屏适配 */
@media (max-width: 768px) {
  .iptv-root-layout {
    flex-direction: column;
    min-height: auto;
  }

  .iptv-main-stage {
    order: 1;
  }

  .iptv-sidebar {
    order: 2;
    width: 100%;
    max-width: none;
    height: 480px;
    position: static;
  }
}

/* 全局悬浮提示 Toast */
.global-toast-banner {
  position: fixed;
  bottom: 35px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 99999;
  background: rgba(20, 20, 20, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.16);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.6);
  padding: 10px 22px;
  border-radius: 30px;
  display: flex;
  align-items: center;
  gap: 10px;
  color: #ffffff;
  font-size: 13.5px;
  pointer-events: none;
  backdrop-filter: blur(16px);
}

.toast-fade-enter-active,
.toast-fade-leave-active {
  transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}

.toast-fade-enter-from,
.toast-fade-leave-to {
  opacity: 0;
  transform: translate(-50%, 15px);
}
</style>
