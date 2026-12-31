<template>
  <div v-if="visible" class="modal-overlay" @click.self="$emit('close')">
    <div class="modal-content cache-modal glass-panel">
      <button class="close-btn" @click="$emit('close')">✕</button>

      <!-- ========= 第一层：按影片分组的缓存列表 ========= -->
      <template v-if="!expanded">
        <h3 class="modal-title">🗂 我的缓存</h3>
        <p class="cache-sub">已缓存剧集可离线播放 · 安卓端退出页面后仍在后台继续下载</p>

        <div class="cache-summary">
          <div class="cache-summary-stats">
            <span><b>{{ groups.length }}</b> 部影片</span>
            <span><b>{{ doneCount }}</b> 集已缓存</span>
            <span>占用 <b>{{ formatBytes(totalBytes) }}</b></span>
            <span v-if="activeCount > 0" class="cache-summary-progress">
              ↓ {{ activeCount }} 集缓存中 · {{ activeProgress }}%
            </span>
          </div>
          <div class="cache-summary-actions">
            <button
              v-if="DownloadCacheService.hasActiveTask()"
              class="cache-clear-all pause-all"
              @click="onPauseAll"
            >全部暂停</button>
            <button
              v-else-if="resumableCount > 0"
              class="cache-clear-all resume-all"
              @click="onResumeAll"
            >全部开始</button>
            <button class="cache-clear-all" @click="onClearAll" :disabled="groups.length === 0">清空全部</button>
          </div>
        </div>

        <div class="cache-list" v-if="groups.length > 0">
          <div
            v-for="g in groups"
            :key="g.id"
            class="cache-group"
            @click="expandedId = g.id"
          >
            <img
              v-if="g.cover"
              :src="g.cover"
              class="cache-group-cover"
              loading="lazy"
              decoding="async"
              referrerpolicy="no-referrer"
              @error="onImageError"
            />
            <div v-else class="cache-group-cover cache-group-cover-empty">🎬</div>

            <div class="cache-group-main">
              <div class="cache-group-title">{{ g.title }}</div>
              <div class="cache-group-meta">
                <span>{{ g.doneCount }}/{{ g.total }} 集已缓存</span>
                <span>{{ formatBytes(g.bytes) }}</span>
                <span v-if="g.downloadingCount > 0" class="ci-status st-downloading">
                  ↓ {{ g.downloadingCount }} 集缓存中
                </span>
                <span v-if="g.queuedCount > 0" class="ci-status st-queued">
                  ⏳ {{ g.queuedCount }} 集等待中
                </span>
                <span v-if="g.pausedCount > 0" class="ci-status st-paused">
                  ⏸ {{ g.pausedCount }} 集暂停
                </span>
              </div>
              <div class="cache-progress" v-if="g.downloadingCount > 0">
                <div class="cache-progress-bar">
                  <div class="cache-progress-fill" :style="{ width: groupProgress(g) + '%' }"></div>
                </div>
                <span class="cache-progress-text">{{ groupProgress(g) }}%</span>
              </div>
            </div>
            <span class="cache-group-arrow">›</span>
          </div>
        </div>

        <div v-else class="cache-empty">
          <span>暂无缓存视频</span>
          <span class="cache-empty-sub">在点播播放页点击「⬇️ 缓存」即可把剧集下载到本地</span>
        </div>
      </template>

      <!-- ========= 第二层：某部影片的缓存集数 ========= -->
      <template v-else>
        <button class="cache-back" @click="expandedId = null">‹ 返回缓存列表</button>
        <div class="cache-detail-head">
          <img
            v-if="expanded.cover"
            :src="expanded.cover"
            class="cache-detail-cover"
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            @error="onImageError"
          />
          <div v-else class="cache-detail-cover cache-group-cover-empty">🎬</div>
          <div class="cache-detail-info">
            <h3 class="cache-detail-title">{{ expanded.title }}</h3>
            <p class="cache-detail-sub">
              已缓存 {{ expanded.metas.length }} 集 · {{ formatBytes(expanded.bytes) }}
              <template v-if="expanded.downloadingCount > 0"> · {{ expanded.downloadingCount }} 集缓存中</template>
              <template v-if="expanded.queuedCount > 0"> · {{ expanded.queuedCount }} 集等待中</template>
            </p>
            <div class="cache-detail-ops">
              <button
                v-if="expanded.downloadingCount > 0 || expanded.queuedCount > 0"
                class="cache-btn"
                @click.stop="onPauseVideo(expanded)"
              >全部暂停</button>
              <button
                v-else-if="expanded.pausedCount > 0"
                class="cache-btn primary"
                @click.stop="onResumeVideo(expanded)"
              >全部继续</button>
              <button class="cache-btn danger" @click.stop="onRemoveVideo(expanded)">删除本片缓存</button>
            </div>
          </div>
        </div>

        <div class="cache-list">
          <div v-for="m in expanded.metas" :key="m.key" class="cache-item">
            <div class="cache-item-main">
              <div class="cache-item-title">
                <span class="ci-name">{{ m.episodeName }}</span>
                <span class="ci-ep" v-if="m.episodeName !== '第01集'">{{ m.lineName }}</span>
                <span class="ci-status" :class="'st-' + m.status">{{ statusLabel(m) }}</span>
              </div>
              <div class="cache-item-meta">
                <span class="ci-size">{{ formatBytes(m.downloadedBytes) }}</span>
                <span v-if="m.status === 'downloading'" class="ci-progress">
                  {{ Math.round((m.progress || 0) * 100) }}%
                  <template v-if="m.segmentCount > 0"> · {{ m.downloadedSegments }}/{{ m.segmentCount }} 分片</template>
                </span>
                <span v-else-if="m.status === 'queued'">等待开始…</span>
              </div>
              <div
                class="cache-progress"
                v-if="m.status === 'downloading' || (m.status !== 'done' && (m.progress || 0) > 0)"
              >
                <div class="cache-progress-bar">
                  <div
                    class="cache-progress-fill"
                    :class="{ paused: m.status !== 'downloading' }"
                    :style="{ width: Math.round((m.progress || 0) * 100) + '%' }"
                  ></div>
                </div>
                <span class="cache-progress-text">{{ Math.round((m.progress || 0) * 100) }}%</span>
              </div>
              <div class="cache-error" v-if="m.status === 'error'">{{ m.error }}</div>
            </div>
            <div class="cache-item-actions">
              <button
                v-if="m.status === 'done'"
                class="cache-btn primary"
                @click.stop="onPlay(m)"
              >▶ 播放</button>
              <button
                v-if="m.status === 'downloading'"
                class="cache-btn"
                @click.stop="onPause(m)"
              >暂停</button>
              <button
                v-else-if="m.status === 'paused' || m.status === 'error'"
                class="cache-btn"
                @click.stop="onResume(m)"
              >{{ m.status === 'error' ? '重试' : '继续' }}</button>
              <button class="cache-btn danger" @click.stop="onRemove(m)">删除</button>
            </div>
          </div>
        </div>
      </template>

      <div class="modal-actions">
        <button class="cache-close-btn" @click="$emit('close')">关闭</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { DownloadCacheService, formatBytes, type CachedEpisodeMeta } from '../services/downloadCacheService';
import { onImageError } from '../utils/image';

const props = defineProps<{ visible: boolean }>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'toast', message: string): void;
  (e: 'playEpisode', meta: CachedEpisodeMeta): void;
}>();

// 每次打开都回到影片列表层
watch(() => props.visible, (v) => {
  if (v) expandedId.value = null;
});

interface CacheGroup {
  id: string;
  title: string;
  cover: string;
  metas: CachedEpisodeMeta[];
  total: number;
  doneCount: number;
  downloadingCount: number;
  queuedCount: number;
  pausedCount: number;
  bytes: number;
  lastUpdated: number;
}

const expandedId = ref<string | null>(null);
const expanded = computed<CacheGroup | null>(
  () => groups.value.find(g => g.id === expandedId.value) || null
);

const groups = computed<CacheGroup[]>(() => {
  const map = new Map<string, CacheGroup>();
  const list = Object.values(DownloadCacheService.metas.value);
  for (const m of list) {
    const id = m.videoId || m.videoTitle;
    let g = map.get(id);
    if (!g) {
      g = {
        id,
        title: m.videoTitle || '未知影片',
        cover: m.cover || '',
        metas: [],
        total: 0,
        doneCount: 0,
        downloadingCount: 0,
        queuedCount: 0,
        pausedCount: 0,
        bytes: 0,
        lastUpdated: 0,
      };
      map.set(id, g);
    }
    g.metas.push(m);
    g.bytes += m.downloadedBytes || 0;
    g.lastUpdated = Math.max(g.lastUpdated, m.updatedAt);
    if (m.status === 'done') g.doneCount++;
    if (m.status === 'downloading') g.downloadingCount++;
    if (m.status === 'queued') g.queuedCount++;
    if (m.status === 'paused' || m.status === 'error') g.pausedCount++;
  }
  const arr = [...map.values()];
  arr.forEach(g => {
    g.metas.sort(sortEpisodes);
    g.total = g.metas.length;
  });
  // 有下载中的影片排最前，其余按最近更新时间
  arr.sort((a, b) => {
    if ((b.downloadingCount > 0) !== (a.downloadingCount > 0)) {
      return (b.downloadingCount > 0 ? 1 : 0) - (a.downloadingCount > 0 ? 1 : 0);
    }
    return b.lastUpdated - a.lastUpdated;
  });
  return arr;
});

/** 按集数名称中的数字排序（第01集 → 1），没有数字退回字符串排序 */
const sortEpisodes = (a: CachedEpisodeMeta, b: CachedEpisodeMeta): number => {
  const na = firstNumber(a.episodeName);
  const nb = firstNumber(b.episodeName);
  if (na !== null && nb !== null) return na - nb;
  return (a.episodeName || '').localeCompare(b.episodeName || '', 'zh-Hans-CN');
};

const firstNumber = (name: string): number | null => {
  const m = (name || '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
};

const doneCount = computed(() => groups.value.reduce((sum, g) => sum + g.doneCount, 0));
const totalBytes = computed(() => groups.value.reduce((sum, g) => sum + g.bytes, 0));

const activeMetas = computed(() =>
  Object.values(DownloadCacheService.metas.value).filter(m => m.status === 'downloading')
);
const activeCount = computed(() => activeMetas.value.length);
const activeProgress = computed(() => {
  if (activeMetas.value.length === 0) return 0;
  const sum = activeMetas.value.reduce((acc, m) => acc + (m.progress || 0), 0);
  return Math.round((sum / activeMetas.value.length) * 100);
});

const groupProgress = (g: CacheGroup): number => {
  const downloading = g.metas.filter(m => m.status === 'downloading');
  if (downloading.length === 0) return 0;
  const p = downloading.reduce((sum, m) => sum + (m.progress || 0), 0) / downloading.length;
  return Math.round(p * 100);
};

const statusLabel = (m: CachedEpisodeMeta): string => {
  switch (m.status) {
    case 'done': return '✓ 已缓存';
    case 'downloading': return '↓ 正在缓存';
    case 'queued': return '⏳ 等待中';
    case 'paused': return '⏸ 已暂停';
    case 'error': return '⚠ 失败';
    default: return m.status;
  }
};

const resumableCount = computed(
  () => Object.values(DownloadCacheService.metas.value)
    .filter(m => m.status === 'paused' || m.status === 'error').length
);

const onPauseAll = () => {
  DownloadCacheService.pauseAll();
  emit('toast', '已暂停全部下载任务');
};

const onResumeAll = () => {
  DownloadCacheService.resumeAll();
  emit('toast', '已开始全部下载任务');
};

const onPauseVideo = (g: CacheGroup) => {
  DownloadCacheService.pauseVideo(g.id);
  emit('toast', `已暂停「${g.title}」的全部下载`);
};

const onResumeVideo = (g: CacheGroup) => {
  DownloadCacheService.resumeVideo(g.id);
  emit('toast', `已继续「${g.title}」的下载`);
};

const onRemoveVideo = async (g: CacheGroup) => {
  if (!confirm(`确定删除「${g.title}」的全部 ${g.metas.length} 集缓存吗？`)) return;
  await DownloadCacheService.removeVideo(g.id);
  expandedId.value = null;
  emit('toast', '已删除本片全部缓存');
};

const onPause = (m: CachedEpisodeMeta) => {
  DownloadCacheService.pauseEpisode(m.key);
};

const onResume = (m: CachedEpisodeMeta) => {
  DownloadCacheService.resumeEpisode(m.key);
  emit('toast', `继续缓存「${m.videoTitle} ${m.episodeName}」`);
};

const onRemove = async (m: CachedEpisodeMeta) => {
  await DownloadCacheService.removeEpisode(m.key);
  emit('toast', '已删除该集缓存');
};

const onClearAll = async () => {
  if (!confirm('确定清空全部缓存视频吗？')) return;
  await DownloadCacheService.clearAll();
  expandedId.value = null;
  emit('toast', '已清空全部缓存');
};

const onPlay = (m: CachedEpisodeMeta) => {
  emit('playEpisode', m);
};
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background: rgba(10, 10, 12, 0.72);
  backdrop-filter: blur(8px);
  z-index: var(--z-overlay);
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal-content {
  width: min(680px, 94vw);
  max-height: 84vh;
  display: flex;
  flex-direction: column;
  padding: 22px 24px;
  border-radius: var(--radius-lg);
  position: relative;
  overflow: hidden;
}

.close-btn {
  position: absolute;
  top: 14px;
  right: 16px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  font-size: 17px;
  cursor: pointer;
}

.modal-title {
  margin: 0 0 6px;
  font-size: 18px;
}

.cache-sub {
  margin: 0 0 14px;
  font-size: 12px;
  color: var(--text-muted);
}

.cache-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 14px;
  font-size: 12.5px;
  color: #cfd3da;
  padding: 10px 14px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  margin-bottom: 12px;
}

.cache-summary-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  flex: 1;
  min-width: 0;
}

.cache-summary-stats span {
  white-space: nowrap;
}

.cache-summary-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.cache-clear-all {
  background: rgba(239, 68, 68, 0.14);
  color: #f87171;
  border: 1px solid rgba(239, 68, 68, 0.4);
  padding: 5px 12px;
  border-radius: 999px;
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
}

.cache-clear-all:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.cache-clear-all.pause-all {
  background: rgba(255, 255, 255, 0.08);
  color: #eef0f4;
  border-color: rgba(255, 255, 255, 0.16);
}

.cache-clear-all.resume-all {
  background: rgba(34, 197, 94, 0.14);
  color: #4ade80;
  border-color: rgba(34, 197, 94, 0.4);
}

.cache-detail-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  flex-wrap: wrap;
}

.cache-list {
  overflow-y: auto;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 4px;
}

/* ---- 分组行 ---- */
.cache-group {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.cache-group:hover {
  background: rgba(200, 147, 60, 0.1);
  border-color: rgba(200, 147, 60, 0.35);
}

.cache-group-cover {
  width: 56px;
  height: 74px;
  border-radius: 8px;
  object-fit: cover;
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.06);
}

.cache-group-cover-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
}

.cache-group-main {
  flex: 1;
  min-width: 0;
}

.cache-group-title {
  font-size: 14px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cache-group-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--text-muted);
  flex-wrap: wrap;
}

.cache-group-arrow {
  font-size: 20px;
  color: var(--text-muted);
  flex-shrink: 0;
}

/* ---- 详情头 ---- */
.cache-back {
  align-self: flex-start;
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: #cfd4dc;
  font-size: 12px;
  padding: 4px 12px;
  border-radius: 999px;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  margin-bottom: 10px;
}

.cache-back:hover {
  color: #fff;
  border-color: rgba(200, 147, 60, 0.5);
}

.cache-detail-head {
  display: flex;
  gap: 14px;
  align-items: center;
  margin-bottom: 12px;
  flex-shrink: 0;
}

.cache-detail-info {
  flex: 1;
  min-width: 0;
}

.cache-detail-cover {
  width: 56px;
  height: 74px;
  border-radius: 8px;
  object-fit: cover;
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.06);
}

.cache-detail-title {
  margin: 0 0 4px;
  font-size: 16px;
}

.cache-detail-sub {
  margin: 0;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.55;
  word-break: break-word;
}

/* ---- 剧集行 ---- */
.cache-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
}

.cache-item-main {
  flex: 1;
  min-width: 0;
}

.cache-item-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 8px;
  min-width: 0;
}

.ci-name {
  font-size: 13.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ci-ep {
  font-size: 12px;
  color: #d6a54c;
  white-space: nowrap;
  flex-shrink: 0;
}

.ci-status {
  font-size: 11.5px;
  white-space: nowrap;
  flex-shrink: 0;
}

.cache-item-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--text-muted);
}

.ci-size {
  color: #cfd3da;
}

.ci-status.st-done { color: #4ade80; }
.ci-status.st-downloading { color: #d6a54c; }
.ci-status.st-queued { color: #9aa0a8; }
.ci-status.st-paused { color: #9aa0a8; }
.ci-status.st-error { color: #f87171; }

.cache-progress {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.cache-progress-text {
  font-size: 11px;
  color: #d6a54c;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
  min-width: 30px;
  text-align: right;
}

.cache-summary-progress {
  color: #d6a54c;
  font-variant-numeric: tabular-nums;
}

.ci-progress {
  color: #d6a54c;
  font-variant-numeric: tabular-nums;
}

.cache-progress-bar {
  flex: 1;
  max-width: 260px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.1);
  overflow: hidden;
}

.cache-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--accent-gradient);
  transition: width 0.4s ease;
}

.cache-progress-fill.paused {
  background: rgba(154, 160, 168, 0.75);
}

.cache-error {
  margin-top: 4px;
  font-size: 11.5px;
  color: #f87171;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cache-item-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-shrink: 0;
}

.cache-btn {
  background: rgba(255, 255, 255, 0.08);
  color: #eef0f4;
  border: 1px solid rgba(255, 255, 255, 0.14);
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}

.cache-btn.primary {
  background: var(--accent-gradient);
  color: #141414;
  border-color: transparent;
  font-weight: 700;
}

.cache-btn.danger {
  color: #f87171;
  border-color: rgba(239, 68, 68, 0.35);
}

.cache-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: var(--text-muted);
  font-size: 13px;
  padding: 40px 0;
}

.cache-empty-sub {
  font-size: 11.5px;
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.cache-close-btn {
  background: var(--accent-gradient);
  color: #141414;
  border: none;
  padding: 8px 22px;
  border-radius: 999px;
  font-weight: 700;
  font-size: 13px;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
}

@media (max-width: 680px) {
  .modal-content {
    width: 95vw;
    max-height: 88vh;
    padding: 16px 14px;
  }

  .cache-summary {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 10px 12px;
  }

  .cache-summary-actions {
    width: 100%;
  }

  .cache-summary-actions .cache-clear-all {
    flex: 1;
    text-align: center;
  }

  .cache-item {
    flex-direction: column;
    align-items: stretch;
  }
  .cache-item-actions {
    flex-direction: row;
  }
  .cache-btn {
    flex: 1;
    text-align: center;
  }
}
</style>
