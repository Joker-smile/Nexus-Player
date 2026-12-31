<template>
  <div class="vod-player-page" :class="{ 'is-electron': isElectron }">
    <!-- 桌面端：极简独立播放页顶栏（替代首页大 Header，聚焦播放与选集） -->
    <header class="vod-page-topbar glass-panel">
      <div class="vod-topbar-left">
        <button class="vod-topbar-back" @click="$emit('close')" title="返回首页列表 (Esc)">
          <span class="back-arrow">←</span>
          <span>返回</span>
        </button>
        <div class="vod-topbar-title-group">
          <span class="vod-live-dot"></span>
          <h1 class="vod-topbar-title" :title="video.title">{{ video.title }}</h1>
          <span class="vod-topbar-ep" v-if="episodeName">· {{ episodeName }}</span>
          <span class="vod-topbar-source" v-if="sourceName">{{ sourceName }}</span>
        </div>
      </div>

      <div class="vod-topbar-actions">
        <button
          class="vod-topbar-btn"
          :class="{ active: isFavorite }"
          @click="$emit('toggleFavorite')"
          :title="isFavorite ? '取消追番' : '加入追番'"
        >
          {{ isFavorite ? '💖 已追番' : '❤️ 追番' }}
        </button>
        <button class="vod-topbar-btn" @click="openDlnaCast" title="DLNA 无线投屏">
          📺 投屏
        </button>
        <button class="vod-topbar-btn" @click="openCacheSheet" title="下载缓存剧集（腾讯视频式选集下载）">
          ⬇️ 缓存<span class="chip-dl-badge" v-if="videoDownloadingCount > 0">{{ videoDownloadingCount }}</span>
        </button>
        <button class="vod-topbar-btn" @click="$emit('openHistory')" title="观看历史">
          🕒 历史
        </button>
        <button class="vod-topbar-btn" @click="$emit('openSettings')" title="设置视频源">
          ⚙️ 设置
        </button>
      </div>
    </header>

    <!-- 核心播放与选集舞台：桌面左右分栏 / 手机顶部吸顶播放器 + 下方滚动详情 -->
    <section class="active-player-section vod-stage-card glass-panel">
      <div class="player-left" :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'player' }">
        <!-- 手机 / 平板端左上角悬浮返回按钮（仿腾讯视频 App，吸顶播放不迷路） -->
        <button class="vod-mobile-float-back" @click="$emit('close')" title="返回">
          <span class="float-back-arrow">‹</span>
          <span class="float-back-label">返回</span>
        </button>

        <PlayerView
          ref="playerRef"
          :videoUrl="videoUrl"
          :title="video.title"
          :epName="episodeName"
          :sourceName="sourceName"
          :currentLineIdx="currentLineIndex"
          :initialTime="initialTime"
          :isLive="false"
          :hideHeader="true"
          :externalError="externalError"
          @close="onPlayerClose"
          @ended="$emit('ended')"
          @autoSwitchLine="$emit('autoSwitchLine', $event)"
          @manualSwitchLine="$emit('manualSwitchLine')"
          @timeUpdate="$emit('timeUpdate', $event)"
        />
      </div>

      <!-- 桌面端右侧栏 / 手机端下方详情与选集流动区 -->
      <div class="player-right-panel vod-detail-panel">
        <div class="video-meta">
          <div class="meta-header">
            <div class="meta-title-box">
              <h2>{{ video.title }}</h2>
              <span class="playing-ep-badge" v-if="episodeName">▶ 正在播放：{{ episodeName }}</span>
            </div>
            <div class="meta-header-actions">
              <button
                class="fav-toggle-btn desktop-only-fav"
                :class="{ active: isFavorite }"
                @click="$emit('toggleFavorite')"
                :title="isFavorite ? '已追番 (点击取消)' : '点击追番'"
              >
                {{ isFavorite ? '💖 已追番' : '❤️ 追番' }}
              </button>
            </div>
          </div>

          <div class="tags">
            <span class="tag tag-type" v-if="video.type">{{ video.type }}</span>
            <span class="tag" v-if="video.year">{{ video.year }}</span>
            <span class="tag" v-if="video.area">{{ video.area }}</span>
            <span class="tag tag-remarks" v-if="video.remarks">{{ video.remarks }}</span>
          </div>

          <p class="cast-line" v-if="video.director || video.actor">
            <span v-if="video.director">导演：{{ video.director }}</span>
            <span v-if="video.director && video.actor"> · </span>
            <span v-if="video.actor">主演：{{ video.actor }}</span>
          </p>

          <div class="desc-box" v-if="video.desc">
            <p class="desc selectable" :class="{ 'is-expanded': isDescExpanded }" :title="video.desc">{{ video.desc }}</p>
            <button
              v-if="video.desc.length > 48"
              class="desc-toggle-btn"
              @click="isDescExpanded = !isDescExpanded"
            >
              {{ isDescExpanded ? '收起简介 ▴' : '展开全部 ▾' }}
            </button>
          </div>
        </div>

        <!-- 手机 / 平板端：腾讯视频风格快捷操作条 -->
        <div class="vod-mobile-actions">
          <button
            class="vod-action-chip"
            :class="{ active: isFavorite }"
            @click="$emit('toggleFavorite')"
          >
            <span class="chip-icon">{{ isFavorite ? '💖' : '❤️' }}</span>
            <span>{{ isFavorite ? '已追番' : '追番' }}</span>
          </button>
          <button
            class="vod-action-chip"
            :disabled="!hasNextEpisode"
            @click="$emit('ended')"
          >
            <span class="chip-icon">⏭</span>
            <span>下一集</span>
          </button>
          <button
            v-if="video.lines.length > 1"
            class="vod-action-chip"
            @click="cycleNextLine"
          >
            <span class="chip-icon">🔄</span>
            <span>换线路</span>
          </button>
          <button
            class="vod-action-chip"
            @click="openDlnaCast"
          >
            <span class="chip-icon">📺</span>
            <span>投屏</span>
          </button>
          <button
            class="vod-action-chip"
            @click="openCacheSheet"
          >
            <span class="chip-icon">⬇️</span>
            <span>{{ currentEpCacheLabel }}</span>
            <span class="chip-dl-badge" v-if="videoDownloadingCount > 0">{{ videoDownloadingCount }}</span>
          </button>
        </div>

        <!-- 线路选择 -->
        <div class="line-selector" v-if="video.lines.length > 1">
          <label>播放线路：</label>
          <div class="line-tabs">
            <button
              v-for="(line, idx) in video.lines"
              :key="idx"
              :class="{
                active: currentLineIndex === idx,
                'is-tv-focused': isTvFocusActive && vodFocusArea === 'line' && focusedLineIndex === idx
              }"
              @click="$emit('switchLine', idx)"
            >
              {{ line.sourceName }}
            </button>
          </div>
        </div>

        <!-- 手机 / 平板端：腾讯视频风格横向选集条 + 「全部选集」入口 -->
        <div class="vod-mobile-episodes" v-if="currentEpisodes.length > 0">
          <div class="ep-header">
            <div class="ep-header-left">
              <h3>选集</h3>
              <span class="ep-count">共 {{ currentEpisodes.length }} 集</span>
            </div>
            <div class="vod-mobile-ep-actions">
              <button
                v-if="currentEpisodes.length > 1"
                class="ep-sort-btn"
                @click="$emit('toggleEpisodesOrder')"
              >
                {{ isEpisodesReversed ? '⇅ 倒序' : '⇅ 正序' }}
              </button>
              <button
                class="vod-all-eps-btn"
                @click="$emit('update:showEpisodeSheet', true)"
              >
                全部选集 ›
              </button>
            </div>
          </div>

          <div ref="mobileRailRef" class="vod-ep-rail">
            <button
              v-for="(ep, idx) in orderedEpisodes"
              :key="'rail_' + ep.url + idx"
              class="vod-ep-rail-card"
              :class="{ active: episodeName === ep.name || videoUrl === ep.url }"
              @click="$emit('playEpisode', ep)"
            >
              <span class="rail-playing-dot" v-if="videoUrl === ep.url">▶</span>
              <span class="rail-ep-text">{{ ep.name }}</span>
              <span class="ep-cache-badge" v-if="epBadge(ep)" :class="'b-' + epBadge(ep)!.status">
                {{ epBadgeLabel(epBadge(ep)!) }}
              </span>
            </button>
          </div>
        </div>

        <!-- 桌面端 / TV 端：完整区间分段 + 剧集网格 -->
        <div class="episodes-selector vod-desktop-episodes">
          <div class="ep-header">
            <div class="ep-header-left">
              <h3>选集列表</h3>
              <span class="ep-count">共 {{ currentEpisodes.length }} 集</span>
            </div>
            <button
              v-if="currentEpisodes.length > 1"
              class="ep-sort-btn"
              @click="$emit('toggleEpisodesOrder')"
              :title="isEpisodesReversed ? '切换为正序 (1→N)' : '切换为倒序 (最新在前)'"
            >
              {{ isEpisodesReversed ? '⇅ 倒序' : '⇅ 正序' }}
            </button>
          </div>

          <div class="ep-group-tabs" v-if="epGroups.length > 1">
            <button
              v-for="(grp, gIdx) in epGroups"
              :key="gIdx"
              :class="{
                active: activeGroupIndex === gIdx,
                'is-tv-focused': isTvFocusActive && vodFocusArea === 'group' && focusedGroupIndex === gIdx
              }"
              @click="$emit('update:activeGroupIndex', gIdx)"
            >
              {{ grp.label }}
            </button>
          </div>

          <div class="episodes-grid">
            <button
              v-for="(ep, idx) in activeGroupEpisodes"
              :key="ep.url + idx"
              :class="{
                active: videoUrl === ep.url,
                'is-tv-focused': isTvFocusActive && vodFocusArea === 'episode' && focusedEpisodeIndex === idx
              }"
              :title="ep.name"
              @click="$emit('playEpisode', ep)"
            >
              <span class="ep-playing-mark" v-if="videoUrl === ep.url">▶</span>
              <span class="ep-btn-label">{{ ep.name }}</span>
              <span class="ep-cache-badge" v-if="epBadge(ep)" :class="'b-' + epBadge(ep)!.status">
                {{ epBadgeLabel(epBadge(ep)!) }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- 猜你喜欢 / 同类热播推荐 -->
    <section v-if="relatedVideos.length > 0" class="vod-related-section">
      <div class="vod-related-header">
        <h3>✨ 相关推荐</h3>
        <span class="vod-related-sub">为你精选同类热播影视 · 点击立即切换播放</span>
      </div>
      <div class="vod-related-grid">
        <div
          v-for="item in relatedVideos"
          :key="'rel_' + item.id"
          class="video-card glass-panel vod-related-card"
          @click="$emit('selectVideo', item)"
        >
          <div class="cover-wrapper">
            <img :src="item.cover" :alt="item.title" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
            <div class="cover-vignette"></div>
            <div class="cover-overlay">
              <span class="play-icon-circle">▶</span>
            </div>
            <span class="ep-badge" v-if="item.remarks">{{ item.remarks }}</span>
            <span class="type-badge" v-else>{{ item.type }}</span>
          </div>
          <div class="card-info">
            <h4 class="title" :title="item.title">{{ item.title }}</h4>
            <div class="card-meta">
              <span class="meta-type">{{ item.type }}</span>
              <span class="meta-time" v-if="item.year">{{ item.year }}</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 手机端：全部选集底部抽屉（腾讯视频风格区间分页全集列表） -->
    <transition name="sheet-fade">
      <div
        v-if="showEpisodeSheet"
        class="vod-ep-sheet-mask"
        @click.self="$emit('update:showEpisodeSheet', false)"
      >
        <div class="vod-ep-sheet glass-panel">
          <div class="vod-ep-sheet-head">
            <div class="vod-ep-sheet-title">
              <h3>全部选集</h3>
              <span class="ep-count">共 {{ currentEpisodes.length }} 集</span>
            </div>
            <div class="vod-ep-sheet-controls">
              <button
                v-if="currentEpisodes.length > 1"
                class="ep-sort-btn"
                @click="$emit('toggleEpisodesOrder')"
              >
                {{ isEpisodesReversed ? '⇅ 倒序' : '⇅ 正序' }}
              </button>
              <button class="vod-sheet-close" @click="$emit('update:showEpisodeSheet', false)" title="关闭">✕</button>
            </div>
          </div>

          <div class="ep-group-tabs" v-if="epGroups.length > 1">
            <button
              v-for="(grp, gIdx) in epGroups"
              :key="'sheet_grp_' + gIdx"
              :class="{ active: activeGroupIndex === gIdx }"
              @click="$emit('update:activeGroupIndex', gIdx)"
            >
              {{ grp.label }}
            </button>
          </div>

          <div class="vod-ep-sheet-grid">
            <button
              v-for="(ep, idx) in activeGroupEpisodes"
              :key="'sheet_ep_' + ep.url + idx"
              class="vod-sheet-ep-btn"
              :class="{ active: videoUrl === ep.url }"
              @click="selectEpisodeFromSheet(ep)"
            >
              <span class="ep-playing-mark" v-if="videoUrl === ep.url">▶</span>
              <span class="ep-btn-label">{{ ep.name }}</span>
              <span class="ep-cache-badge" v-if="epBadge(ep)" :class="'b-' + epBadge(ep)!.status">
                {{ epBadgeLabel(epBadge(ep)!) }}
              </span>
            </button>
          </div>
        </div>
      </div>
    </transition>

    <!-- 缓存选集抽屉（腾讯视频式：勾选集数 → 底部下载栏） -->
    <div
      v-if="showCacheSheet"
      class="modal-overlay cache-sheet-overlay"
      @click.self="closeCacheSheet"
    >
      <div class="cache-sheet glass-panel">
        <div class="cache-sheet-head">
          <h4>选择要缓存的剧集</h4>
          <button class="cache-sheet-close" data-close @click="closeCacheSheet">✕</button>
        </div>

        <!-- 线路切换（不同采集站的线路独立缓存） -->
        <div class="cache-sheet-lines" v-if="video.lines.length > 1">
          <button
            v-for="(ln, idx) in video.lines"
            :key="'csline_' + idx"
            class="cs-line-pill"
            :class="{ active: cacheLineIndex === idx }"
            @click="cacheLineIndex = idx"
          >
            {{ ln.sourceName }}
          </button>
        </div>

        <div class="cache-sheet-sub">
          <span>已缓存 <b class="cs-done">{{ doneCountInLine }}</b> 集 · 共 {{ sheetEpisodes.length }} 集</span>
          <button class="ep-sort-btn" @click="toggleSelectAll">
            {{ allSelectableSelected ? '取消全选' : '全选' }}
          </button>
        </div>

        <div class="cache-sheet-grid">
          <button
            v-for="ep in sheetEpisodes"
            :key="'cache_' + ep.url"
            class="cache-ep-cell"
            :class="{
              selected: selectedUrls.has(ep.url),
              done: isEpDone(ep),
              downloading: isEpDownloading(ep),
              unsupported: !isEpCacheable(ep)
            }"
            :disabled="isEpDone(ep) || isEpDownloading(ep) || !isEpCacheable(ep)"
            :title="isEpCacheable(ep) ? '' : '该集是网页播放页，无法缓存'"
            @click="toggleSelect(ep)"
          >
            <span class="cce-check" :class="{ on: selectedUrls.has(ep.url) || isEpDone(ep) }">
              {{ isEpDone(ep) || selectedUrls.has(ep.url) ? '✓' : '' }}
            </span>
            <span class="cce-name">{{ ep.name }}</span>
            <span class="cce-state" v-if="isEpDone(ep)">已缓存</span>
            <span class="cce-state" v-else-if="isEpDownloading(ep)">
              {{ Math.round((epCacheMeta(ep)?.progress || 0) * 100) }}%
            </span>
            <span class="cce-state unsupported" v-else-if="!isEpCacheable(ep)">不支持</span>
            <span class="cce-progress" v-if="isEpDownloading(ep)" aria-hidden="true">
              <i :style="{ width: Math.round((epCacheMeta(ep)?.progress || 0) * 100) + '%' }"></i>
            </span>
          </button>
        </div>

        <div class="cache-sheet-footer">
          <span class="cs-selected">已选 <b>{{ selectedCount }}</b> 集</span>
          <div class="cs-actions">
            <button class="cache-btn" data-close @click="closeCacheSheet">取消</button>
            <button class="cache-btn" @click="openManager">缓存管理</button>
            <button
              class="cache-btn primary"
              :disabled="selectedCount === 0"
              @click="downloadSelected"
            >
              下载（{{ selectedCount }}）
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, defineAsyncComponent } from 'vue';
import type { VideoDetail, VideoEpisode } from '../types/video';
import { onImageError } from '../utils/image';
import { isDirectVideoUrl } from '../utils/video';
import { DownloadCacheService, episodeNumber, type CachedEpisodeMeta } from '../services/downloadCacheService';

const PlayerView = defineAsyncComponent(() => import('./PlayerView.vue'));

const props = defineProps<{
  isElectron: boolean;
  video: VideoDetail;
  videoUrl: string;
  episodeName: string;
  sourceName: string;
  currentLineIndex: number;
  initialTime: number;
  externalError: string;
  isFavorite: boolean;
  isTvFocusActive: boolean;
  vodFocusArea: string;
  focusedLineIndex: number;
  focusedGroupIndex: number;
  focusedEpisodeIndex: number;
  currentEpisodes: VideoEpisode[];
  orderedEpisodes: VideoEpisode[];
  activeGroupIndex: number;
  activeGroupEpisodes: VideoEpisode[];
  epGroups: { label: string; episodes: VideoEpisode[] }[];
  isEpisodesReversed: boolean;
  relatedVideos: VideoDetail[];
  showEpisodeSheet: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'ended'): void;
  (e: 'autoSwitchLine', failedUrl?: string): void;
  (e: 'manualSwitchLine'): void;
  (e: 'timeUpdate', payload: { currentTime: number; duration: number }): void;
  (e: 'toggleFavorite'): void;
  (e: 'switchLine', idx: number): void;
  (e: 'playEpisode', ep: VideoEpisode): void;
  (e: 'toggleEpisodesOrder'): void;
  (e: 'update:activeGroupIndex', idx: number): void;
  (e: 'update:showEpisodeSheet', visible: boolean): void;
  (e: 'selectVideo', video: VideoDetail): void;
  (e: 'openSettings'): void;
  (e: 'openHistory'): void;
  (e: 'openCacheManager'): void;
  (e: 'toast', message: string): void;
}>();

const isDescExpanded = ref(false);
const playerRef = ref<{ openDlna?: () => void } | null>(null);
const mobileRailRef = ref<HTMLElement | null>(null);

const hasNextEpisode = computed(() => {
  const eps = props.currentEpisodes;
  const idx = eps.findIndex((e) => e.url === props.videoUrl);
  return idx !== -1 && idx < eps.length - 1;
});

const openDlnaCast = () => {
  playerRef.value?.openDlna?.();
};

const cycleNextLine = () => {
  if (props.video.lines.length <= 1) return;
  const nextIdx = (props.currentLineIndex + 1) % props.video.lines.length;
  emit('switchLine', nextIdx);
};

/* ---------------- 下载缓存（腾讯视频式选集抽屉） ---------------- */

const showCacheSheet = ref(false);
const selectedUrls = ref<Set<string>>(new Set());

const currentEpCache = computed<CachedEpisodeMeta | null>(() =>
  DownloadCacheService.getMeta(props.videoUrl)
);

const currentEpCacheLabel = computed(() => {
  const m = currentEpCache.value;
  if (!m) return '缓存';
  if (m.status === 'done') return '已缓存';
  if (m.status === 'downloading') return `缓存中 ${Math.round(m.progress * 100)}%`;
  if (m.status === 'queued') return '排队中';
  if (m.status === 'paused') return '已暂停';
  if (m.status === 'error') return '缓存失败';
  return '缓存';
});

const epCacheMeta = (ep: VideoEpisode): CachedEpisodeMeta | null =>
  DownloadCacheService.getMeta(ep.url);

/** 仅直链（m3u8/mp4/flv/ts）可缓存；share 网页播放页无法下载 */
const isEpCacheable = (ep: VideoEpisode): boolean => isDirectVideoUrl(ep.url);

/** 缓存抽屉内可切换线路（不同采集站线路独立缓存） */
const cacheLineIndex = ref(props.currentLineIndex);
watch(() => props.currentLineIndex, (idx) => {
  if (showCacheSheet.value) cacheLineIndex.value = idx;
});

const sheetEpisodes = computed<VideoEpisode[]>(
  () => props.video.lines?.[cacheLineIndex.value]?.episodes || []
);

const isEpDone = (ep: VideoEpisode): boolean => DownloadCacheService.isCached(ep.url);
const isEpDownloading = (ep: VideoEpisode): boolean => {
  const m = epCacheMeta(ep);
  return Boolean(m && (m.status === 'downloading' || m.status === 'queued'));
};

const doneCountInLine = computed(
  () => sheetEpisodes.value.filter(ep => isEpDone(ep)).length
);

/** 当前影片全部下载中/排队集数（缓存按钮角标，跨线路统计） */
const videoDownloadingCount = computed(() =>
  Object.values(DownloadCacheService.metas.value)
    .filter(m => m.videoId === props.video.id && (m.status === 'downloading' || m.status === 'queued'))
    .length
);

const selectableEps = computed(
  () => sheetEpisodes.value.filter(ep => !isEpDone(ep) && !isEpDownloading(ep) && isEpCacheable(ep))
);

const allSelectableSelected = computed(
  () => selectableEps.value.length > 0 &&
    selectableEps.value.every(ep => selectedUrls.value.has(ep.url))
);

const selectedCount = computed(() => selectedUrls.value.size);

const openCacheSheet = () => {
  cacheLineIndex.value = props.currentLineIndex;
  // 默认勾选当前正在播放的集（在所选线路中按集名/集序匹配）
  const urls = new Set<string>();
  const num = episodeNumber(props.episodeName);
  const target = sheetEpisodes.value.find(ep => ep.url === props.videoUrl) ||
    (num !== null ? sheetEpisodes.value.find(ep => episodeNumber(ep.name) === num) : undefined);
  if (target && !isEpDone(target) && !isEpDownloading(target) && isEpCacheable(target)) {
    urls.add(target.url);
  }
  selectedUrls.value = urls;
  showCacheSheet.value = true;
};

const closeCacheSheet = () => {
  showCacheSheet.value = false;
  selectedUrls.value = new Set();
};

const toggleSelect = (ep: VideoEpisode) => {
  const next = new Set(selectedUrls.value);
  if (next.has(ep.url)) next.delete(ep.url);
  else next.add(ep.url);
  selectedUrls.value = next;
};

const toggleSelectAll = () => {
  if (allSelectableSelected.value) {
    selectedUrls.value = new Set();
  } else {
    selectedUrls.value = new Set(selectableEps.value.map(ep => ep.url));
  }
};

const downloadSelected = () => {
  const line = props.video.lines?.[cacheLineIndex.value];
  const lineName = line?.sourceName || props.sourceName;
  const eps = sheetEpisodes.value.filter(ep => selectedUrls.value.has(ep.url));
  if (eps.length === 0) return;
  eps.forEach(ep => DownloadCacheService.enqueueEpisode(props.video, lineName, ep));
  const pending = eps.filter(ep => !DownloadCacheService.isCached(ep.url)).length;
  emit('toast', `⬇️ 已加入下载队列 ${pending} 集（等待中任务会依次缓存）`);
  closeCacheSheet();
};

const openManager = () => {
  showCacheSheet.value = false;
  emit('openCacheManager');
};

/** 剧集徽标（选集网格 / 横向选集条 / 全部选集抽屉共用） */
const epBadge = (ep: VideoEpisode): CachedEpisodeMeta | null =>
  DownloadCacheService.getMeta(ep.url);

const epBadgeLabel = (m: CachedEpisodeMeta): string => {
  if (m.status === 'done') return '✓';
  if (m.status === 'downloading') return `${Math.round(m.progress * 100)}%`;
  if (m.status === 'queued') return '⏳';
  if (m.status === 'paused') return '⏸';
  return '!';
};

const selectEpisodeFromSheet = (ep: VideoEpisode) => {
  emit('playEpisode', ep);
  emit('update:showEpisodeSheet', false);
};

const onPlayerClose = () => {
  if (props.showEpisodeSheet) {
    emit('update:showEpisodeSheet', false);
    return;
  }
  emit('close');
};

// 切换影片时重置简介展开态
watch(() => props.video.id, () => {
  isDescExpanded.value = false;
});

// 横向选集条自动居中当前正在播放的集数
watch(() => props.videoUrl, () => {
  nextTick(() => {
    const rail = mobileRailRef.value;
    if (!rail) return;
    const activeBtn = rail.querySelector<HTMLElement>('.vod-ep-rail-card.active');
    if (activeBtn) {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  });
}, { immediate: true });
</script>

<style scoped>
.vod-player-page {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

/* 桌面端极简独立播放页顶栏 */
.vod-page-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 18px;
  margin-top: 12px;
  border-radius: var(--radius-lg);
  background: rgba(24, 25, 28, 0.88);
  border: 1px solid rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(16px);
}

.vod-topbar-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}

.vod-topbar-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 999px;
  background: rgba(200, 147, 60, 0.16);
  border: 1px solid rgba(200, 147, 60, 0.42);
  color: #f0d199;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: all 0.2s ease;
}

.vod-topbar-back:hover {
  background: linear-gradient(135deg, #c8933c, #b57e2a);
  color: #141414;
  border-color: transparent;
}

.vod-topbar-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.vod-live-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #22c55e;
  box-shadow: 0 0 8px #22c55e;
  flex-shrink: 0;
}

.vod-topbar-title {
  font-size: 15px;
  font-weight: 700;
  color: #fff;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.vod-topbar-ep {
  font-size: 13px;
  font-weight: 600;
  color: #e0bc7a;
  white-space: nowrap;
  flex-shrink: 0;
}

.vod-topbar-source {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #d6dae2;
  white-space: nowrap;
  flex-shrink: 0;
}

.vod-topbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.vod-topbar-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #e5e7eb;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.2s ease;
}

.vod-topbar-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

.vod-topbar-btn.active {
  background: linear-gradient(135deg, #c8933c, #b57e2a);
  color: #141414;
  border-color: transparent;
  font-weight: 600;
}

/* 桌面端舞台稍微放宽高度，沉浸感更强 */
.active-player-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(300px, 28vw, 380px);
  gap: 18px;
  height: clamp(480px, calc(100vh - 150px), 760px);
  padding: 16px;
  margin-bottom: 4px;
  overflow: hidden;
  position: relative;
  z-index: 10;
}

.player-left {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  position: relative;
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
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid rgba(255, 255, 255, 0.06);
  padding: 14px 16px;
  border-radius: 12px;
  flex-shrink: 0;
}

.meta-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}

.meta-title-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
  min-width: 0;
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
  font-size: 11.5px;
  font-weight: 600;
  color: #e0bc7a;
  background: rgba(214, 165, 76, 0.14);
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid rgba(214, 165, 76, 0.28);
  width: fit-content;
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.meta-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.fav-toggle-btn {
  background: rgba(255, 255, 255, 0.07);
  color: #e5e7eb;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  padding: 5px 12px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.fav-toggle-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

.fav-toggle-btn.active {
  background: var(--accent-gradient);
  color: #141414;
  border-color: transparent;
  box-shadow: 0 4px 12px rgba(200, 147, 60, 0.22);
}

.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}

.tag {
  font-size: 11px;
  background: rgba(255, 255, 255, 0.07);
  color: var(--text-muted);
  padding: 2px 8px;
  border-radius: 5px;
}

.tag-type {
  color: #e0bc7a;
  background: rgba(200, 147, 60, 0.14);
}

.tag-remarks {
  color: #86efac;
  background: rgba(34, 197, 94, 0.12);
}

.cast-line {
  font-size: 11.5px;
  color: #a8aeb8;
  margin-bottom: 6px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.desc-box {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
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

.desc.is-expanded {
  display: block;
  -webkit-line-clamp: unset;
  overflow: visible;
}

.desc-toggle-btn {
  background: transparent;
  color: #d6a54c;
  font-size: 11px;
  font-weight: 600;
  padding: 0;
  cursor: pointer;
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
  color: #cfd4dc;
  font-size: 12px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-color);
  cursor: pointer;
  white-space: nowrap;
}

.line-tabs button:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}

.line-tabs button.active {
  background: var(--accent-gradient);
  color: #141414;
  border-color: transparent;
  font-weight: 700;
}

.episodes-selector {
  flex: 1;
  display: flex;
  flex-direction: column;
  background: rgba(255, 255, 255, 0.025);
  border: 1px solid rgba(255, 255, 255, 0.06);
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

.ep-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.ep-header h3 {
  font-size: 14px;
}

.ep-count {
  font-size: 11px;
  color: var(--text-muted);
}

.ep-sort-btn {
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #cfd4dc;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}

/* 剧集缓存徽标：✓ 已缓存 / 百分比下载中 */
.ep-cache-badge {
  position: absolute;
  top: 3px;
  right: 4px;
  font-size: 9.5px;
  line-height: 1;
  padding: 2px 5px;
  border-radius: 999px;
  font-weight: 700;
  pointer-events: none;
}

.ep-cache-badge.b-done {
  background: rgba(34, 197, 94, 0.85);
  color: #06280f;
}

.ep-cache-badge.b-downloading {
  background: rgba(200, 147, 60, 0.9);
  color: #141414;
}

.ep-cache-badge.b-paused,
.ep-cache-badge.b-error {
  background: rgba(255, 255, 255, 0.16);
  color: #eef0f4;
}

.ep-sort-btn:hover {
  background: rgba(200, 147, 60, 0.22);
  border-color: rgba(200, 147, 60, 0.45);
  color: #fff;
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
  position: relative;
  min-width: 0;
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

.ep-playing-mark {
  font-size: 9px;
  margin-right: 3px;
  flex-shrink: 0;
}

.ep-btn-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* TV 遥控焦点框 */
.player-left.is-tv-focused {
  outline: 3px solid #c8933c !important;
  outline-offset: -3px;
  border-radius: var(--radius-md);
  box-shadow: 0 0 24px rgba(200, 147, 60, 0.45) !important;
}

.line-tabs button.is-tv-focused,
.ep-group-tabs button.is-tv-focused,
.episodes-grid button.is-tv-focused {
  outline: 2px solid #c8933c !important;
  outline-offset: 1px;
  box-shadow: 0 0 14px rgba(200, 147, 60, 0.6) !important;
  color: #fff !important;
  background: rgba(200, 147, 60, 0.25) !important;
}

.episodes-grid button.active.is-tv-focused {
  background: var(--accent-gradient) !important;
  color: #141414 !important;
}

/* 推荐卡片样式 */
.video-card {
  border-radius: var(--radius-md);
  overflow: hidden;
  cursor: pointer;
  transition: all 0.3s ease;
  display: flex;
  flex-direction: column;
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
  transform: scale(1.06);
}

.cover-vignette {
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, rgba(14, 14, 16, 0.88) 0%, rgba(14, 14, 16, 0.15) 45%, transparent 70%);
  pointer-events: none;
}

.cover-overlay {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.25s ease;
}

.video-card:hover .cover-overlay {
  opacity: 1;
}

.play-icon-circle {
  width: 42px;
  height: 42px;
  border-radius: 50%;
  background: rgba(200, 147, 60, 0.92);
  color: #141414;
  font-size: 16px;
  padding-left: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
}

.ep-badge, .type-badge {
  position: absolute;
  bottom: 8px;
  right: 8px;
  max-width: calc(100% - 16px);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  font-weight: 600;
  background: rgba(16, 16, 18, 0.84);
  color: #e6c27a;
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.card-info {
  padding: 9px 10px 11px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-muted);
}

/* 手机端悬浮返回按钮与移动专有控件默认在桌面隐藏 */
.vod-mobile-float-back,
.vod-mobile-actions,
.vod-mobile-episodes {
  display: none;
}

/* 相关推荐区域 */
.vod-related-section {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-bottom: 24px;
}

.vod-related-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.vod-related-header h3 {
  font-size: 17px;
  font-weight: 700;
  color: #fff;
  margin: 0;
}

.vod-related-sub {
  font-size: 12.5px;
  color: var(--text-muted);
}

.vod-related-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(165px, 1fr));
  gap: 16px;
}

.vod-related-card .title {
  margin: 0 0 6px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 手机端全部选集底部抽屉 */
.vod-ep-sheet-mask {
  position: fixed;
  inset: 0;
  z-index: var(--z-sticky-player);
  background: rgba(0, 0, 0, 0.68);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: flex-end;
  justify-content: center;
}

.vod-ep-sheet {
  width: 100%;
  max-width: 640px;
  max-height: 72vh;
  background: rgba(20, 21, 24, 0.98);
  border-top: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 18px 18px 0 0;
  padding: 16px 16px calc(20px + env(safe-area-inset-bottom, 0px));
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: hidden;
}

.vod-ep-sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.vod-ep-sheet-title {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

.vod-ep-sheet-title h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: #fff;
}

.vod-ep-sheet-controls {
  display: flex;
  align-items: center;
  gap: 8px;
}

.vod-sheet-close {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #e5e7eb;
  font-size: 14px;
  cursor: pointer;
}

.vod-ep-sheet-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
  gap: 8px;
  overflow-y: auto;
  padding-right: 4px;
}

.vod-sheet-ep-btn {
  position: relative;
  min-width: 0;
  height: 40px;
  padding: 0 8px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #d1d5db;
  font-size: 12.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
}

.vod-sheet-ep-btn.active {
  background: rgba(200, 147, 60, 0.22);
  border-color: rgba(200, 147, 60, 0.65);
  color: #f6d799;
  font-weight: 700;
}

.vod-ep-sheet::before {
  content: '';
  display: block;
  width: 36px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  margin: -4px auto 2px;
  flex-shrink: 0;
}

/* 抽屉动画 */
.sheet-fade-enter-active,
.sheet-fade-leave-active {
  transition: opacity 0.22s ease;
}
.sheet-fade-enter-from,
.sheet-fade-leave-to {
  opacity: 0;
}

/* ==================== 手机 / 平板竖屏：仿腾讯视频 App 吸顶独立播放页 ==================== */
@media (max-width: 900px) {
  .vod-player-page {
    gap: 0;
  }

  /* 隐藏桌面顶栏，释放首屏宝贵高度 */
  .vod-page-topbar,
  .desktop-only-fav,
  .vod-desktop-episodes {
    display: none !important;
  }

  .vod-stage-card {
    display: flex !important;
    flex-direction: column;
    height: auto !important;
    padding: 0 !important;
    margin: 0 -12px 14px !important;
    border-radius: 0 !important;
    border-left: none !important;
    border-right: none !important;
    border-top: none !important;
    overflow: visible !important;
    background: transparent !important;
    box-shadow: none !important;
    gap: 0 !important;
  }

  /* 顶部 16:9 吸顶播放器（兼容 Android WebView 与横屏窄高度） */
  .vod-stage-card .player-left {
    position: sticky;
    top: 0;
    z-index: 40;
    width: 100%;
    height: min(56.25vw, 56vh) !important;
    min-height: 196px;
    background: #000;
    flex-shrink: 0;
    border-radius: 0;
  }

  .vod-stage-card .player-left :deep(.player-container) {
    border-radius: 0;
    border: none;
    box-shadow: 0 6px 22px rgba(0, 0, 0, 0.6);
  }

  /* 手机端悬浮返回按钮 */
  .vod-mobile-float-back {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    position: absolute;
    top: max(10px, env(safe-area-inset-top, 10px));
    left: 10px;
    z-index: 35;
    height: 28px;
    padding: 0 10px 0 7px;
    border-radius: 999px;
    background: rgba(12, 12, 16, 0.58);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #fff;
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .float-back-arrow {
    font-size: 16px;
    line-height: 1;
    margin-top: -1px;
  }

  /* 下方详情流动区 */
  .vod-detail-panel {
    padding: 10px 12px 4px;
    gap: 10px;
    height: auto !important;
    overflow: visible !important;
  }

  .vod-detail-panel .video-meta {
    padding: 11px 12px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.032);
  }

  .vod-detail-panel .meta-header {
    margin-bottom: 6px;
  }

  .vod-detail-panel .meta-title-box h2 {
    font-size: 15.5px;
    line-height: 1.32;
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .vod-detail-panel .playing-ep-badge {
    font-size: 11px;
    padding: 2px 8px;
  }

  .vod-detail-panel .tags {
    gap: 5px;
    margin-bottom: 6px;
  }

  .vod-detail-panel .tag {
    font-size: 10.5px;
    padding: 1px 7px;
  }

  .vod-detail-panel .cast-line {
    font-size: 11px;
    margin-bottom: 4px;
  }

  .vod-detail-panel .desc {
    font-size: 11.5px;
  }

  /* 腾讯视频风格单行等宽图标+文字快捷操作条 */
  .vod-mobile-actions {
    display: flex;
    align-items: stretch;
    gap: 6px;
  }

  .vod-action-chip {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-height: 48px;
    padding: 6px 4px;
    border-radius: 10px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.07);
    color: #e5e7eb;
    font-size: 10.5px;
    font-weight: 500;
    line-height: 1.2;
    white-space: nowrap;
    cursor: pointer;
  }

  .vod-action-chip span:not(.chip-icon):not(.chip-dl-badge) {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .vod-action-chip.active {
    background: rgba(216, 162, 67, 0.16);
    border-color: rgba(216, 162, 67, 0.5);
    color: #f6d799;
    font-weight: 600;
  }

  .vod-action-chip:disabled {
    opacity: 0.38;
    cursor: not-allowed;
  }

  .chip-icon {
    font-size: 15px;
    line-height: 1;
  }

  /* 移动端播放线路改单行横向滚动 */
  .vod-detail-panel .line-selector label {
    font-size: 11.5px;
    margin-bottom: 5px;
  }

  .vod-detail-panel .line-tabs {
    flex-wrap: nowrap;
    overflow-x: auto;
    gap: 6px;
    padding-bottom: 2px;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }

  .vod-detail-panel .line-tabs::-webkit-scrollbar {
    display: none;
  }

  .vod-detail-panel .line-tabs button {
    flex-shrink: 0;
    border-radius: 999px;
    padding: 5px 12px;
    font-size: 11.5px;
  }

  /* 横向滑动选集条 */
  .vod-mobile-episodes {
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: rgba(255, 255, 255, 0.032);
    border: 1px solid rgba(255, 255, 255, 0.07);
    border-radius: 10px;
    padding: 10px 11px;
  }

  .vod-mobile-episodes .ep-header {
    margin-bottom: 0;
  }

  .vod-mobile-episodes .ep-header h3 {
    font-size: 13.5px;
  }

  .vod-mobile-ep-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .vod-all-eps-btn {
    background: transparent;
    border: none;
    color: #e0bc7a;
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    padding: 2px 4px;
  }

  .vod-ep-rail {
    display: flex;
    gap: 7px;
    overflow-x: auto;
    padding-bottom: 2px;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }

  .vod-ep-rail::-webkit-scrollbar {
    display: none;
  }

  .vod-ep-rail-card {
    position: relative;
    flex: 0 0 auto;
    min-width: 68px;
    max-width: 144px;
    height: 38px;
    padding: 0 11px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: #d6dae2;
    font-size: 12px;
    font-weight: 500;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    cursor: pointer;
    white-space: nowrap;
  }

  .vod-ep-rail-card.active {
    background: rgba(216, 162, 67, 0.18);
    border-color: rgba(216, 162, 67, 0.65);
    color: #f6d799;
    font-weight: 700;
  }

  .rail-playing-dot {
    font-size: 9.5px;
    color: #e0bc7a;
  }

  .rail-ep-text {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .vod-ep-sheet {
    max-width: 100%;
    border-radius: 18px 18px 0 0;
    padding: 14px 12px calc(14px + env(safe-area-inset-bottom, 0px));
  }

  .vod-ep-sheet-title h3 {
    font-size: 15px;
  }

  .vod-sheet-ep-btn {
    height: 36px;
    font-size: 12px;
  }

  .vod-related-section {
    padding: 2px 0 24px;
    gap: 10px;
  }

  .vod-related-header {
    gap: 4px 10px;
  }

  .vod-related-header h3 {
    font-size: 15px;
  }

  .vod-related-sub {
    font-size: 11px;
  }

  .vod-related-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px 9px;
  }

  .vod-related-card .cover-wrapper {
    border-radius: 8px;
  }

  .vod-related-card .ep-badge,
  .vod-related-card .type-badge {
    bottom: 4px;
    right: 6px;
    left: 6px;
    font-size: 10px;
  }

  .vod-related-card .card-info {
    padding: 5px 1px 0;
  }

  .vod-related-card .title {
    font-size: 12.5px;
  }

  .vod-related-card .card-meta {
    display: none;
  }
}

@media (max-width: 540px) {
  .vod-stage-card {
    margin: 0 -10px 12px !important;
  }

  .vod-detail-panel {
    padding: 10px 10px 4px;
  }

  .vod-related-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px 8px;
  }

  .vod-related-card .play-icon-circle {
    width: 34px;
    height: 34px;
    font-size: 13px;
  }

  .vod-related-card .ep-badge,
  .vod-related-card .type-badge {
    bottom: 4px;
    right: 5px;
    left: 5px;
    font-size: 10px;
  }

  .vod-related-card .title {
    font-size: 12px;
    line-height: 1.3;
  }
}

@media (min-width: 901px) and (max-width: 1280px) {
  .vod-page-topbar {
    height: 48px;
    padding: 0 12px;
  }

  .vod-topbar-back,
  .vod-topbar-btn {
    height: 30px;
    padding: 0 10px;
    font-size: 12px;
  }

  .active-player-section {
    grid-template-columns: minmax(0, 1fr) clamp(260px, 28vw, 310px);
    height: calc(100vh - 108px);
    min-height: 360px;
    padding: 12px;
    gap: 12px;
  }
}

/* ---------------- 缓存选集抽屉（腾讯视频式） ---------------- */
.cache-sheet-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-overlay);
  background: rgba(10, 10, 12, 0.72);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
}

.cache-sheet {
  width: min(680px, 94vw);
  max-height: 82vh;
  display: flex;
  flex-direction: column;
  padding: 18px 20px 14px;
  border-radius: var(--radius-lg);
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6);
}

.cache-sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
}

.cache-sheet-head h4 {
  margin: 0;
  font-size: 16px;
}

.cache-sheet-close {
  background: transparent;
  border: none;
  color: var(--text-muted);
  font-size: 16px;
  cursor: pointer;
}

.cache-sheet-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 12px;
}

/* 线路切换 pills */
.cache-sheet-lines {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 8px;
  margin-bottom: 4px;
  flex-shrink: 0;
}

.cs-line-pill {
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.055);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #cfd4dc;
  font-size: 11.5px;
  font-weight: 600;
  padding: 4px 12px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
}

.cs-line-pill.active {
  background: rgba(200, 147, 60, 0.2);
  border-color: rgba(200, 147, 60, 0.55);
  color: #f6d799;
}

.cache-ep-cell.unsupported {
  opacity: 0.38;
  cursor: not-allowed;
}

.cce-state.unsupported {
  color: #f87171;
}

.cs-done {
  color: #4ade80;
}

.cache-sheet-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 8px;
  align-content: start;
  padding-right: 4px;
}

.cache-ep-cell {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 42px;
  padding: 0 8px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.055);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #d1d5db;
  font-size: 12px;
  cursor: pointer;
  min-width: 0;
}

.cache-ep-cell:hover:not(:disabled) {
  border-color: rgba(200, 147, 60, 0.45);
}

.cache-ep-cell.selected {
  background: rgba(200, 147, 60, 0.14);
  border-color: rgba(200, 147, 60, 0.55);
  color: #f6d799;
}

.cache-ep-cell.done {
  opacity: 0.55;
  cursor: default;
}

.cache-ep-cell.downloading {
  cursor: default;
  border-color: rgba(200, 147, 60, 0.3);
}

/* 下载中的集数：底部细进度条（与百分比文字配合） */
.cce-progress {
  position: absolute;
  left: 6px;
  right: 6px;
  bottom: 3px;
  height: 2.5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.12);
  overflow: hidden;
  pointer-events: none;
}

.cce-progress i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--accent-gradient);
  transition: width 0.3s ease;
}

.cce-check {
  width: 15px;
  height: 15px;
  border-radius: 4.5px;
  border: 1.5px solid rgba(255, 255, 255, 0.26);
  background: rgba(255, 255, 255, 0.04);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1;
  flex-shrink: 0;
  transition: background 0.12s, border-color 0.12s;
}

.cce-check.on {
  background: var(--accent-gradient);
  border-color: transparent;
  color: #141414;
}

.cache-ep-cell.done .cce-check {
  background: rgba(34, 197, 94, 0.9);
  border-color: transparent;
  color: #06280f;
}

.cce-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}

.cce-state {
  font-size: 10.5px;
  color: #d6a54c;
  flex-shrink: 0;
}

.cache-ep-cell.done .cce-state {
  color: #4ade80;
}

.cache-sheet-footer {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 12px;
  margin-top: 4px;
  border-top: 1px solid rgba(255, 255, 255, 0.08);
}

.cs-selected {
  font-size: 12.5px;
  color: #cfd3da;
  white-space: nowrap;
}

.cs-selected b {
  color: #d6a54c;
}

.cs-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
}

.cache-btn {
  background: rgba(255, 255, 255, 0.08);
  color: #eef0f4;
  border: 1px solid rgba(255, 255, 255, 0.14);
  padding: 7px 16px;
  border-radius: 999px;
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
}

.cache-btn.primary {
  background: var(--accent-gradient);
  color: #141414;
  border-color: transparent;
  font-weight: 700;
}

.cache-btn.primary:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 缓存按钮角标（下载中/排队数量） */
.chip-dl-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  margin-left: 4px;
  border-radius: 999px;
  background: rgba(34, 197, 94, 0.9);
  color: #06280f;
  font-size: 10px;
  font-weight: 700;
  vertical-align: middle;
}

.vod-action-chip .chip-dl-badge {
  position: absolute;
  top: 3px;
  right: 4px;
  margin-left: 0;
  min-width: 14px;
  height: 14px;
  padding: 0 3px;
  font-size: 9px;
  line-height: 14px;
}

.vod-action-chip {
  position: relative;
}

@media (max-width: 680px) {
  .cache-sheet-overlay {
    align-items: flex-end;
  }

  .cache-sheet {
    width: 100%;
    max-height: 78vh;
    border-radius: 18px 18px 0 0;
    padding: 14px 12px calc(14px + env(safe-area-inset-bottom, 0px));
  }

  .cache-sheet-head h4 {
    font-size: 15px;
  }

  .cache-sheet-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 7px;
  }

  .cache-ep-cell {
    height: 38px;
    padding: 0 7px;
    font-size: 11.5px;
    gap: 5px;
  }

  .cache-sheet-footer {
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 10px;
  }

  .cs-actions {
    gap: 6px;
  }

  .cache-btn {
    padding: 6px 11px;
    font-size: 11.5px;
    flex-shrink: 0;
    white-space: nowrap;
  }
}
</style>
