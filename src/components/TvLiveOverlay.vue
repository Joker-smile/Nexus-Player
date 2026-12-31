<template>
  <div class="tv-overlay-root">
    <!-- 0. 全屏悬浮操作条 (鼠标移动或触屏点击时呼出，4秒无操作淡出，兼容鼠标直接点击切换与切台) -->
    <transition name="osd-fade">
      <div 
        v-if="isFullscreen && showQuickControls" 
        class="tv-quick-bar glass-panel"
        @mouseenter="resetQuickControlsTimer"
      >
        <button class="quick-btn" @click="$emit('openDrawer')" title="点击呼出频道列表 (OK键)">
          📋 频道列表
        </button>
        <button class="quick-btn" @click="$emit('selectNavMode', 'vod')" title="切换到影视点播">
          🎬 影视点播
        </button>
        <button class="quick-btn" @click="$emit('openMainMenu')" title="打开大屏主菜单">
          ☰ 主菜单
        </button>
        <button class="quick-btn" @click="$emit('openSettings')" title="设置视频源">
          ⚙️ 设置
        </button>
        <button class="quick-btn close-fullscreen-btn" @click="$emit('exitFullscreen')" title="退出全屏 (Esc)">
          🗗 退出全屏
        </button>
      </div>
    </transition>

    <!-- 1. 换台 OSD 提示卡 (右上角，3秒自动淡出) -->
    <transition name="osd-fade">
      <div v-if="showOsd && displayChannel" class="tv-osd-card glass-panel">
        <div class="tv-osd-num">{{ String(displayIndex + 1).padStart(3, '0') }}</div>
        <div class="tv-osd-info">
          <div class="tv-osd-name-row">
            <img v-if="displayChannel.logo" :src="displayChannel.logo" class="tv-osd-logo" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
            <h2 class="tv-osd-name">{{ displayChannel.name }}</h2>
            <span class="tv-osd-live-tag">LIVE</span>
          </div>
          <div class="tv-osd-sub-row">
            <span class="tv-osd-cat">{{ displayChannel.category }}</span>
            <span class="tv-osd-codec" v-if="displayChannel.codec">{{ displayChannel.codec }}</span>
            <span class="tv-osd-tip">按 [OK / 菜单] 呼出频道列表 · 按 [返回] 退出全屏</span>
          </div>
        </div>
      </div>
    </transition>

    <!-- 2. 数字按键切台悬浮窗 (输入中) -->
    <transition name="osd-fade">
      <div v-if="channelNumberInput" class="tv-num-input-card glass-panel">
        <span class="tv-num-label">频道跳转：</span>
        <span class="tv-num-val">{{ channelNumberInput }}</span>
        <span class="tv-num-cursor">_</span>
      </div>
    </transition>

    <!-- 3. 半透明频道选择抽屉 (按 OK / 菜单键呼出) -->
    <transition name="drawer-slide">
      <div v-if="showDrawer" class="tv-drawer-mask" @click.self="$emit('closeDrawer')">
        <div class="tv-channel-drawer glass-panel">
          <div class="tv-drawer-header">
            <div class="tv-drawer-title-row">
              <span class="tv-drawer-icon">📺</span>
              <span class="tv-drawer-title">电视直播</span>
              <span class="tv-drawer-count">{{ filteredChannels.length }} 个频道</span>
              <button
                v-if="currentChannel"
                class="tv-drawer-menu-btn"
                :class="{ 'is-focused': focusArea === 'fav-btn' }"
                @click="$emit('toggleFavorite', currentChannel.id)"
                title="收藏/取消当前频道"
              >
                {{ isFavorite && isFavorite(currentChannel.id) ? '★ 已收藏' : '☆ 收藏' }}
              </button>
              <button
                class="tv-drawer-menu-btn"
                :class="{ 'is-focused': focusArea === 'menu-btn' }"
                @click="$emit('closeDrawer'); $emit('openMainMenu')"
                title="打开主菜单 (切换点播/设置/退出)"
              >
                ☰ 主菜单
              </button>
            </div>
            <!-- 分类切换导航 -->
            <div class="tv-drawer-categories">
              <button
                v-for="(cat, cIdx) in categories"
                :key="cat"
                class="tv-cat-btn"
                :class="{ 
                  active: currentCategory === cat,
                  'is-focused': focusArea === 'cat' && focusedCatIndex === cIdx
                }"
                @click="onSelectCategory(cat, cIdx)"
              >
                {{ cat }}
              </button>
            </div>
          </div>

          <!-- 频道滚动列表 -->
          <div class="tv-drawer-channel-list">
            <div v-if="filteredChannels.length === 0" class="tv-drawer-empty">
              <span class="tv-drawer-empty-icon">📡</span>
              <span class="tv-drawer-empty-title">{{ needsSourceSetup ? '直播源未加载到频道' : '当前分类暂无频道' }}</span>
              <span class="tv-drawer-empty-sub">{{ needsSourceSetup ? '按 OK 打开设置，检查 M3U 直播源地址' : '按 ◀/▶ 切换其他分类' }}</span>
            </div>
            <div
              v-for="(ch, idx) in filteredChannels"
              :key="ch.id"
              :ref="el => { if (idx === focusedChannelIndex && focusArea === 'channel') focusedChannelEl = el }"
              class="tv-drawer-item"
              :class="{
                'is-playing': currentChannel?.id === ch.id,
                'is-focused': focusArea === 'channel' && focusedChannelIndex === idx
              }"
              @click="onSelectChannel(ch, idx)"
            >
              <span class="tv-item-num">{{ String(idx + 1).padStart(3, '0') }}</span>
              <div class="tv-item-logo-box">
                <img v-if="ch.logo" :src="ch.logo" class="tv-item-logo" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
                <span v-else class="tv-item-fallback">📺</span>
              </div>
              <div class="tv-item-text">
                <div class="tv-item-name">{{ ch.name }}</div>
                <div class="tv-item-meta">
                  <span class="tv-meta-cat">{{ ch.category }}</span>
                  <span class="tv-meta-intro" v-if="ch.intro">{{ ch.intro }}</span>
                </div>
              </div>
              <span class="tv-item-codec" v-if="ch.codec">{{ ch.codec }}</span>
              <span class="tv-item-p2p" v-if="ch.isP2p">P2P</span>
              <div v-if="currentChannel?.id === ch.id" class="tv-item-playing-icon">▶</div>
            </div>
          </div>

          <div class="tv-drawer-footer">
            <span>[▲/▼] 选台 · [◀/▶] 切换分类 · [OK] 播放 · [返回] 关闭</span>
          </div>
        </div>
      </div>
    </transition>

    <!-- 4. TV 大屏全局主菜单抽屉 (按返回键/菜单键呼出) -->
    <transition name="menu-slide">
      <div v-if="showMainMenu" class="tv-main-menu-mask" @click.self="$emit('closeMainMenu')">
        <div class="tv-main-menu-card glass-panel">
          <div class="tv-menu-brand">
            <span class="tv-brand-icon">🎬</span>
            <div class="tv-brand-text">
              <h2>Nexus Player</h2>
              <span class="tv-edition-tag">TV 纯电视专版</span>
            </div>
          </div>

          <div class="tv-menu-items">
            <button
              v-for="(item, mIdx) in menuItems"
              :key="item.id"
              class="tv-menu-btn"
              :class="{ 'is-focused': focusedMenuIndex === mIdx }"
              @click="handleMenuItemClick(item.id)"
            >
              <span class="tv-menu-icon">{{ item.icon }}</span>
              <span class="tv-menu-label">{{ item.label }}</span>
              <span class="tv-menu-badge" v-if="item.badge">{{ item.badge }}</span>
            </button>
          </div>

          <div class="tv-menu-footer">
            <span class="tv-footer-tip">[▲/▼] 移动 · [OK] 确认 · [返回] 退出菜单</span>
          </div>
        </div>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import type { LiveChannel, LiveCategory } from '../types/live';
import { TvRemoteService, type TvKeyEvent } from '../services/tvRemoteService';
import { onImageError } from '../utils/image';

const props = defineProps<{
  channels: LiveChannel[];
  currentChannel: LiveChannel | null;
  currentCategory: LiveCategory;
  categories: LiveCategory[];
  showOsd: boolean;
  showDrawer: boolean;
  showMainMenu: boolean;
  channelNumberInput: string;
  favoritesCount?: number;
  historyCount?: number;
  isFullscreen?: boolean;
  isFavorite?: (id: number) => boolean;
  /** 尚未配置直播源 / 直播源为空，需要引导用户进入设置 */
  needsSourceSetup?: boolean;
}>();

const emit = defineEmits<{
  (e: 'selectChannel', channel: LiveChannel): void;
  (e: 'selectCategory', category: LiveCategory): void;
  (e: 'prevChannel'): void;
  (e: 'nextChannel'): void;
  (e: 'closeDrawer'): void;
  (e: 'openDrawer'): void;
  (e: 'closeMainMenu'): void;
  (e: 'openMainMenu'): void;
  (e: 'selectNavMode', mode: 'vod' | 'live'): void;
  (e: 'openFavorites'): void;
  (e: 'openHistory'): void;
  (e: 'openSettings'): void;
  (e: 'exitFullscreen'): void;
  (e: 'exitApp'): void;
  (e: 'toggleFavorite', id: number): void;
  (e: 'refreshStream'): void;
}>();

// 全屏快捷操作条状态与自动隐藏 (4秒无操作淡出)
const showQuickControls = ref(false);
let quickControlsTimer: any = null;

const resetQuickControlsTimer = () => {
  showQuickControls.value = true;
  if (quickControlsTimer) clearTimeout(quickControlsTimer);
  quickControlsTimer = setTimeout(() => {
    showQuickControls.value = false;
    quickControlsTimer = null;
  }, 4000);
};

const handleWindowMouseMove = () => {
  if (props.isFullscreen) {
    resetQuickControlsTimer();
  }
};

// 焦点管理状态
const focusArea = ref<'channel' | 'cat' | 'menu-btn' | 'fav-btn'>('channel');
const focusedChannelIndex = ref(0);
const focusedCatIndex = ref(0);
const focusedMenuIndex = ref(0);

const focusedChannelEl = ref<any>(null);

// 过滤后的频道列表（'⭐ 常看' 与 '全部' 已由父组件过滤好，直接透传）
const filteredChannels = computed(() => {
  if (props.currentCategory === '全部' || props.currentCategory === '⭐ 常看') return props.channels;
  if (props.currentCategory === '港澳台') {
    return props.channels.filter(c => c.category === '港澳台' || c.category === '台湾精选');
  }
  return props.channels.filter(c => c.category === props.currentCategory);
});

// 当前展示的 OSD 频道
const displayChannel = computed(() => props.currentChannel);
const displayIndex = computed(() => {
  if (!props.currentChannel) return 0;
  const idx = props.channels.findIndex(c => c.id === props.currentChannel?.id);
  return idx >= 0 ? idx : 0;
});

// 主菜单项定义
const menuItems = computed(() => {
  const ch = props.currentChannel;
  const isFav = Boolean(ch && props.isFavorite && props.isFavorite(ch.id));
  const items = [
    ...(props.needsSourceSetup
      ? [{ id: 'settings', label: '配置直播源', icon: '📡', badge: '需配置' }]
      : []),
    { id: 'drawer', label: '频道列表', icon: '📋', badge: String(filteredChannels.value.length) },
    ...(ch
      ? [
          { id: 'fav-live', label: isFav ? '取消常看收藏' : '收藏当前频道', icon: isFav ? '★' : '☆', badge: '' },
          { id: 'refresh-live', label: '刷新当前直链', icon: '🔄', badge: '' },
        ]
      : []),
    { id: 'vod', label: '影视点播', icon: '🎬', badge: '' },
    { id: 'fav', label: '追番收藏', icon: '❤️', badge: props.favoritesCount ? String(props.favoritesCount) : '' },
    { id: 'history', label: '观看历史', icon: '🕒', badge: props.historyCount ? String(props.historyCount) : '' },
    { id: 'settings', label: '系统设置', icon: '⚙️', badge: '' },
    { id: 'exit-fs', label: '退出全屏', icon: '🗗', badge: '' },
    { id: 'exit', label: '退出应用', icon: '🚪', badge: '' },
  ];
  return items;
});

const onSelectCategory = (cat: LiveCategory, idx: number) => {
  focusedCatIndex.value = idx;
  emit('selectCategory', cat);
};

const onSelectChannel = (ch: LiveChannel, idx: number) => {
  focusedChannelIndex.value = idx;
  emit('selectChannel', ch);
  emit('closeDrawer');
};

const handleMenuItemClick = (id: string) => {
  emit('closeMainMenu');
  if (id === 'drawer') {
    emit('openDrawer');
  } else if (id === 'fav-live' && props.currentChannel) {
    emit('toggleFavorite', props.currentChannel.id);
  } else if (id === 'refresh-live') {
    emit('refreshStream');
  } else if (id === 'vod') {
    emit('selectNavMode', 'vod');
  } else if (id === 'fav') {
    emit('openFavorites');
  } else if (id === 'history') {
    emit('openHistory');
  } else if (id === 'settings') {
    emit('openSettings');
  } else if (id === 'exit-fs') {
    emit('exitFullscreen');
  } else if (id === 'exit') {
    emit('exitApp');
  }
};

// 监听抽屉打开，自动将光标与视图定位到当前播放频道
watch(() => props.showDrawer, (val) => {
  if (val) {
    focusArea.value = 'channel';
    if (props.currentChannel) {
      const idx = filteredChannels.value.findIndex(c => c.id === props.currentChannel?.id);
      focusedChannelIndex.value = idx !== -1 ? idx : 0;
    } else {
      focusedChannelIndex.value = 0;
    }
    const catIdx = props.categories.findIndex(c => c === props.currentCategory);
    if (catIdx !== -1) {
      focusedCatIndex.value = catIdx;
    }
    nextTick(() => {
      scrollToFocusedChannel(true);
      setTimeout(() => scrollToFocusedChannel(true), 60);
    });
  }
});

watch(() => props.showMainMenu, (val) => {
  if (val) {
    focusedMenuIndex.value = 0;
  }
});

// 抽屉打开期间换台（遥控上下台 / 数字选台）时，抽屉光标跟随当前频道
watch(() => props.currentChannel?.id, () => {
  if (!props.showDrawer) return;
  const idx = filteredChannels.value.findIndex(c => c.id === props.currentChannel?.id);
  if (idx !== -1) {
    focusedChannelIndex.value = idx;
    nextTick(() => scrollToFocusedChannel());
  }
});

const scrollToFocusedChannel = (instant = false) => {
  if (focusedChannelEl.value && focusedChannelEl.value.scrollIntoView) {
    focusedChannelEl.value.scrollIntoView({ block: 'nearest', behavior: instant ? 'auto' : 'smooth' });
  }
};

// TV 遥控器核心导航逻辑
let unregisterTvRemote: (() => void) | null = null;

onMounted(() => {
  TvRemoteService.init();

  unregisterTvRemote = TvRemoteService.onKey((e: TvKeyEvent) => {
    // 1. 如果主菜单打开中
    if (props.showMainMenu) {
      if (e.action === 'UP') {
        focusedMenuIndex.value = (focusedMenuIndex.value - 1 + menuItems.value.length) % menuItems.value.length;
        return true;
      } else if (e.action === 'DOWN') {
        focusedMenuIndex.value = (focusedMenuIndex.value + 1) % menuItems.value.length;
        return true;
      } else if (e.action === 'OK') {
        const item = menuItems.value[focusedMenuIndex.value];
        if (item) {
          handleMenuItemClick(item.id);
        }
        return true;
      } else if (e.action === 'BACK' || e.action === 'MENU') {
        emit('closeMainMenu');
        return true;
      }
      return true;
    }

    // 2. 如果频道选择抽屉打开中
    if (props.showDrawer) {
      // 未配置直播源/源为空时，抽屉里按 OK 直接进入设置
      if (props.needsSourceSetup && e.action === 'OK') {
        emit('closeDrawer');
        emit('openSettings');
        return true;
      }
      if (e.action === 'MENU') {
        emit('closeDrawer');
        emit('openMainMenu');
        return true;
      }
      const isRepeat = Boolean(e.rawEvent?.repeat);
      if (focusArea.value === 'channel') {
        if (e.action === 'UP') {
          if (focusedChannelIndex.value > 0) {
            focusedChannelIndex.value--;
            nextTick(() => scrollToFocusedChannel(isRepeat));
          } else {
            // 到顶向上跳到分类行
            focusArea.value = 'cat';
          }
          return true;
        } else if (e.action === 'DOWN') {
          if (focusedChannelIndex.value < filteredChannels.value.length - 1) {
            focusedChannelIndex.value++;
            nextTick(() => scrollToFocusedChannel(isRepeat));
          }
          return true;
        } else if (e.action === 'LEFT') {
          // 切换到上一个分类
          const newCatIdx = (focusedCatIndex.value - 1 + props.categories.length) % props.categories.length;
          focusedCatIndex.value = newCatIdx;
          emit('selectCategory', props.categories[newCatIdx]);
          focusedChannelIndex.value = 0;
          return true;
        } else if (e.action === 'RIGHT') {
          // 切换到下一个分类
          const newCatIdx = (focusedCatIndex.value + 1) % props.categories.length;
          focusedCatIndex.value = newCatIdx;
          emit('selectCategory', props.categories[newCatIdx]);
          focusedChannelIndex.value = 0;
          return true;
        } else if (e.action === 'OK') {
          const ch = filteredChannels.value[focusedChannelIndex.value];
          if (ch) {
            onSelectChannel(ch, focusedChannelIndex.value);
          }
          return true;
        } else if (e.action === 'BACK') {
          emit('closeDrawer');
          return true;
        }
      } else if (focusArea.value === 'cat') {
        if (e.action === 'UP') {
          focusArea.value = 'menu-btn';
          return true;
        } else if (e.action === 'DOWN') {
          focusArea.value = 'channel';
          nextTick(() => scrollToFocusedChannel());
          return true;
        } else if (e.action === 'LEFT') {
          const newCatIdx = (focusedCatIndex.value - 1 + props.categories.length) % props.categories.length;
          focusedCatIndex.value = newCatIdx;
          emit('selectCategory', props.categories[newCatIdx]);
          return true;
        } else if (e.action === 'RIGHT') {
          const newCatIdx = (focusedCatIndex.value + 1) % props.categories.length;
          focusedCatIndex.value = newCatIdx;
          emit('selectCategory', props.categories[newCatIdx]);
          return true;
        } else if (e.action === 'OK') {
          focusArea.value = 'channel';
          return true;
        } else if (e.action === 'BACK') {
          emit('closeDrawer');
          return true;
        }
      } else if (focusArea.value === 'fav-btn') {
        if (e.action === 'DOWN') {
          focusArea.value = 'cat';
          return true;
        } else if (e.action === 'RIGHT') {
          focusArea.value = 'menu-btn';
          return true;
        } else if (e.action === 'OK' && props.currentChannel) {
          emit('toggleFavorite', props.currentChannel.id);
          return true;
        } else if (e.action === 'BACK') {
          emit('closeDrawer');
          return true;
        }
      } else if (focusArea.value === 'menu-btn') {
        if (e.action === 'DOWN') {
          focusArea.value = 'cat';
          return true;
        } else if (e.action === 'LEFT' && props.currentChannel) {
          focusArea.value = 'fav-btn';
          return true;
        } else if (e.action === 'OK') {
          emit('closeDrawer');
          emit('openMainMenu');
          return true;
        } else if (e.action === 'BACK') {
          emit('closeDrawer');
          return true;
        }
      }
      return true;
    }

    // 3. 全屏直播观看状态下 (抽屉未打开，且必须处于 isFullscreen 全屏沉浸模式时拦截)
    if (props.isFullscreen) {
      if (props.needsSourceSetup) {
        if (e.action === 'OK') {
          emit('openSettings');
          return true;
        } else if (e.action === 'MENU') {
          emit('openMainMenu');
          return true;
        } else if (e.action === 'BACK') {
          emit('exitFullscreen');
          return true;
        } else if (['UP', 'DOWN', 'LEFT', 'RIGHT'].includes(e.action)) {
          return true;
        }
        return false;
      }
      if (e.action === 'UP') {
        emit('prevChannel');
        return true;
      } else if (e.action === 'DOWN') {
        emit('nextChannel');
        return true;
      } else if (e.action === 'LEFT') {
        // 快速切换上一个分类首个台
        const curCatIdx = props.categories.indexOf(props.currentCategory);
        const prevCatIdx = (curCatIdx - 1 + props.categories.length) % props.categories.length;
        const targetCat = props.categories[prevCatIdx];
        emit('selectCategory', targetCat);
        return true;
      } else if (e.action === 'RIGHT') {
        // 快速切换下一个分类首个台
        const curCatIdx = props.categories.indexOf(props.currentCategory);
        const nextCatIdx = (curCatIdx + 1) % props.categories.length;
        const targetCat = props.categories[nextCatIdx];
        emit('selectCategory', targetCat);
        return true;
      } else if (e.action === 'OK' || e.action === 'MENU') {
        emit('openDrawer');
        return true;
      } else if (e.action === 'BACK') {
        emit('exitFullscreen');
        return true;
      }
    }

    return false;
  });

  window.addEventListener('mousemove', handleWindowMouseMove);
  window.addEventListener('touchstart', handleWindowMouseMove);
});

onBeforeUnmount(() => {
  if (unregisterTvRemote) {
    unregisterTvRemote();
  }
  window.removeEventListener('mousemove', handleWindowMouseMove);
  window.removeEventListener('touchstart', handleWindowMouseMove);
  if (quickControlsTimer) {
    clearTimeout(quickControlsTimer);
  }
});
</script>

<style scoped>
.tv-overlay-root {
  pointer-events: none;
  position: fixed;
  inset: 0;
  z-index: var(--z-titlebar);
}

/* 全屏模式下的顶部悬浮快捷控制条 (鼠标/触控可见) */
.tv-quick-bar {
  position: absolute;
  top: 24px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 18px;
  background: rgba(20, 20, 20, 0.88);
  border: 1.5px solid rgba(255, 255, 255, 0.18);
  border-radius: 30px;
  backdrop-filter: blur(20px);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.65);
  z-index: var(--z-drawer);
  pointer-events: auto;
}

.quick-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 15px;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 600;
  color: #e6e9f0;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.12);
  cursor: pointer;
  transition: all 0.2s;
  white-space: nowrap;
}

.quick-btn:hover {
  background: rgba(200, 147, 60, 0.35);
  border-color: rgba(200, 147, 60, 0.6);
  color: #fff;
  transform: translateY(-1px);
}

.close-fullscreen-btn {
  background: rgba(239, 68, 68, 0.2) !important;
  border-color: rgba(239, 68, 68, 0.4) !important;
  color: #fca5a5 !important;
}

.close-fullscreen-btn:hover {
  background: rgba(239, 68, 68, 0.45) !important;
  color: #fff !important;
}

/* 1. 换台 OSD 提示卡 (右上角) */
.tv-osd-card {
  position: absolute;
  top: 32px;
  right: 36px;
  background: rgba(20, 20, 20, 0.9);
  backdrop-filter: blur(24px);
  border: 1.5px solid rgba(255, 255, 255, 0.18);
  border-radius: 18px;
  padding: 16px 26px;
  display: flex;
  align-items: center;
  gap: 20px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.7);
  color: #fff;
  min-width: 0;
  max-width: calc(100% - 24px);
  pointer-events: auto;
}

.tv-osd-num {
  font-size: 40px;
  font-weight: 900;
  color: #d6a54c;
  letter-spacing: 2px;
  text-shadow: 0 0 12px rgba(214, 165, 76, 0.6);
  border-right: 1.5px solid rgba(255, 255, 255, 0.15);
  padding-right: 20px;
  line-height: 1;
}

.tv-osd-info {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
}

.tv-osd-name-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.tv-osd-logo {
  width: 32px;
  height: 32px;
  object-fit: contain;
}

.tv-osd-name {
  font-size: 24px;
  font-weight: 700;
  color: #ffffff;
  margin: 0;
}

.tv-osd-live-tag {
  font-size: 11px;
  font-weight: 800;
  background: #ef4444;
  color: #fff;
  padding: 2px 7px;
  border-radius: 6px;
  letter-spacing: 1px;
}

.tv-osd-sub-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  color: #9aa0a8;
}

.tv-osd-cat {
  color: #c3c8d0;
  font-weight: 600;
}

.tv-osd-codec {
  background: rgba(255, 255, 255, 0.1);
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  color: #c8933c;
}

.tv-osd-tip {
  font-size: 11px;
  color: #6e747c;
  margin-left: auto;
}

/* 2. 数字按键选台卡 */
.tv-num-input-card {
  position: absolute;
  top: 36px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(20, 20, 20, 0.95);
  border: 2px solid #c8933c;
  box-shadow: 0 0 30px rgba(200, 147, 60, 0.5);
  border-radius: 16px;
  padding: 16px 36px;
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 28px;
  color: #fff;
  font-weight: 800;
}

.tv-num-val {
  color: #c8933c;
  letter-spacing: 4px;
  font-size: 36px;
}

.tv-num-cursor {
  animation: blink 0.8s infinite;
  color: #d6a54c;
}

/* 3. 半透明频道选择抽屉 (全屏左侧) */
.tv-drawer-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  pointer-events: auto;
  z-index: var(--z-drawer);
}

.tv-channel-drawer {
  width: 440px;
  height: 100vh;
  background: rgba(20, 20, 20, 0.92);
  backdrop-filter: blur(28px);
  border-right: 1.5px solid rgba(255, 255, 255, 0.14);
  box-shadow: 20px 0 50px rgba(0, 0, 0, 0.8);
  display: flex;
  flex-direction: column;
}

.tv-drawer-header {
  padding: 24px 20px 16px 20px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.tv-drawer-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.tv-drawer-icon {
  font-size: 24px;
}

.tv-drawer-title {
  font-size: 22px;
  font-weight: 800;
  color: #ffffff;
}

.tv-drawer-count {
  margin-left: auto;
  font-size: 12px;
  color: #10b981;
  background: rgba(16, 185, 129, 0.15);
  padding: 3px 10px;
  border-radius: 12px;
  font-weight: 600;
}

.tv-drawer-menu-btn {
  padding: 5px 10px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  color: #e6e9f0;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.2s ease;
}

.tv-drawer-menu-btn:hover,
.tv-drawer-menu-btn.is-focused {
  background: rgba(200, 147, 60, 0.35);
  border-color: #c8933c;
  color: #fff;
}

.tv-drawer-menu-btn.is-focused {
  outline: 3px solid #c8933c !important;
  box-shadow: 0 0 16px #c8933c !important;
  transform: scale(1.06);
}

.tv-drawer-categories {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;
}

.tv-drawer-categories::-webkit-scrollbar {
  display: none;
}

.tv-cat-btn {
  padding: 8px 16px;
  border-radius: 8px;
  font-size: 13px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.06);
  border: 1px solid rgba(255, 255, 255, 0.08);
  color: #9aa0a8;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.2s ease;
}

.tv-cat-btn.active {
  background: #c8933c;
  color: #141414;
  border-color: rgba(200, 147, 60, 0.8);
}

.tv-cat-btn.is-focused {
  outline: 3px solid #c8933c !important;
  box-shadow: 0 0 16px #c8933c !important;
  transform: scale(1.06);
  color: #fff;
}

.tv-drawer-channel-list {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tv-drawer-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 36px 18px;
  text-align: center;
  color: #9aa0a8;
}

.tv-drawer-empty-icon {
  font-size: 34px;
}

.tv-drawer-empty-title {
  font-size: 15px;
  font-weight: 700;
  color: #e5e7eb;
}

.tv-drawer-empty-sub {
  font-size: 12px;
  line-height: 1.5;
  color: #9aa0a8;
}

.tv-item-p2p {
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

.tv-drawer-item {
  display: flex;
  align-items: center;
  padding: 10px 14px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.03);
  border: 1.5px solid transparent;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  gap: 12px;
}

.tv-drawer-item.is-playing {
  background: rgba(200, 147, 60, 0.2);
  border-color: rgba(200, 147, 60, 0.5);
}

.tv-drawer-item.is-focused {
  outline: 3.5px solid #c8933c !important;
  box-shadow: 0 0 24px rgba(200, 147, 60, 0.7) !important;
  background: rgba(200, 147, 60, 0.2) !important;
  transform: scale(1.03);
}

.tv-item-num {
  font-size: 15px;
  font-weight: 700;
  color: #6e747c;
  min-width: 28px;
}

.tv-drawer-item.is-focused .tv-item-num,
.tv-drawer-item.is-playing .tv-item-num {
  color: #d6a54c;
}

.tv-item-logo-box {
  width: 44px;
  height: 44px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.3);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  flex-shrink: 0;
  padding: 4px;
}

.tv-item-logo {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.tv-item-fallback {
  font-size: 22px;
}

.tv-item-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.tv-item-name {
  font-size: 16px;
  font-weight: 700;
  color: #eef0f4;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tv-item-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: #6e747c;
}

.tv-meta-cat {
  color: #9aa0a8;
}

.tv-meta-intro {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tv-item-codec {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: #c3c8d0;
  font-weight: 600;
}

.tv-item-playing-icon {
  font-size: 14px;
  color: #10b981;
}

.tv-drawer-footer {
  padding: 12px 16px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  font-size: 12px;
  color: #6e747c;
  text-align: center;
  background: rgba(20, 20, 20, 0.7);
}

/* 4. TV 大屏全局主菜单 */
.tv-main-menu-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(12px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: var(--z-drawer-top);
  pointer-events: auto;
}

.tv-main-menu-card {
  width: 480px;
  background: rgba(20, 20, 20, 0.95);
  border: 1.5px solid rgba(255, 255, 255, 0.16);
  border-radius: 24px;
  box-shadow: 0 25px 60px rgba(0, 0, 0, 0.85);
  padding: 32px 28px;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.tv-menu-brand {
  display: flex;
  align-items: center;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.tv-brand-icon {
  font-size: 36px;
}

.tv-brand-text h2 {
  font-size: 24px;
  font-weight: 800;
  margin: 0;
  color: #ffffff;
}

.tv-edition-tag {
  font-size: 12px;
  color: #c8933c;
  background: rgba(200, 147, 60, 0.15);
  padding: 2px 8px;
  border-radius: 6px;
  font-weight: 600;
}

.tv-menu-items {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.tv-menu-btn {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 14px 20px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  border: 2px solid transparent;
  color: #e6e9f0;
  font-size: 18px;
  font-weight: 700;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.tv-menu-btn.is-focused {
  outline: 3.5px solid #c8933c !important;
  box-shadow: 0 0 24px rgba(200, 147, 60, 0.7) !important;
  background: rgba(200, 147, 60, 0.25) !important;
  color: #fff;
  transform: scale(1.04);
}

.tv-menu-icon {
  font-size: 24px;
}

.tv-menu-badge {
  margin-left: auto;
  font-size: 11px;
  background: #c8933c;
  color: #fff;
  padding: 2px 8px;
  border-radius: 10px;
  font-weight: 800;
}

.tv-menu-footer {
  text-align: center;
  font-size: 13px;
  color: #6e747c;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  padding-top: 14px;
}

/* ==================== 手机端自适应 (<=768px) ====================
   TV 端大字号/大卡片在手机竖屏上过于臃肿：OSD 改为底部紧凑横条，
   快捷条换行收缩，TV 抽屉与主菜单限制宽度。仅按屏幕宽度生效，
   不改变任何遥控焦点逻辑。 */
@media (max-width: 768px) {
  /* 换台 OSD：底部紧凑横条 */
  .tv-osd-card {
    top: auto;
    left: 12px;
    right: 12px;
    bottom: calc(18px + env(safe-area-inset-bottom, 0px));
    min-width: 0;
    padding: 10px 12px;
    gap: 10px;
    border-radius: 12px;
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.6);
  }

  .tv-osd-num {
    font-size: 22px;
    letter-spacing: 1px;
    padding-right: 10px;
  }

  .tv-osd-info {
    gap: 3px;
  }

  .tv-osd-name-row {
    gap: 8px;
  }

  .tv-osd-logo {
    width: 20px;
    height: 20px;
  }

  .tv-osd-name {
    font-size: 15px;
  }

  .tv-osd-live-tag {
    font-size: 9px;
    padding: 1px 5px;
  }

  .tv-osd-sub-row {
    font-size: 11px;
    gap: 6px;
  }

  .tv-osd-codec {
    font-size: 9px;
    padding: 1px 4px;
  }

  .tv-osd-tip {
    display: none;
  }

  /* 全屏快捷条：换行收缩，适配窄屏 */
  .tv-quick-bar {
    top: max(10px, env(safe-area-inset-top, 0px));
    left: 10px;
    right: 10px;
    transform: none;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    padding: 7px 10px;
    border-radius: 14px;
  }

  .quick-btn {
    padding: 5px 9px;
    gap: 4px;
    font-size: 11px;
    border-radius: 12px;
  }

  /* 数字选台卡 */
  .tv-num-input-card {
    top: 14px;
    padding: 9px 18px;
    gap: 6px;
    font-size: 17px;
    border-radius: 12px;
  }

  .tv-num-val {
    font-size: 22px;
    letter-spacing: 2px;
  }

  /* 频道抽屉：限制宽度，纵向铺满 */
  .tv-channel-drawer {
    width: min(86vw, 360px);
    height: 100dvh;
  }

  .tv-drawer-header {
    padding: 16px 12px 10px;
    gap: 10px;
  }

  .tv-drawer-title-row {
    gap: 8px;
  }

  .tv-drawer-icon {
    font-size: 18px;
  }

  .tv-drawer-title {
    font-size: 17px;
  }

  .tv-drawer-count {
    font-size: 10px;
    padding: 2px 7px;
  }

  .tv-cat-btn {
    padding: 6px 11px;
    border-radius: 7px;
    font-size: 12px;
  }

  .tv-drawer-channel-list {
    padding: 8px 10px;
    gap: 5px;
  }

  .tv-drawer-item {
    padding: 6px 8px;
    gap: 8px;
    border-radius: 8px;
  }

  .tv-item-num {
    font-size: 12px;
    min-width: 22px;
  }

  .tv-item-logo-box {
    width: 34px;
    height: 34px;
    border-radius: 6px;
    padding: 3px;
  }

  .tv-item-fallback {
    font-size: 16px;
  }

  .tv-item-name {
    font-size: 13px;
  }

  .tv-item-meta {
    font-size: 10.5px;
    gap: 5px;
  }

  .tv-item-codec {
    display: none;
  }

  .tv-drawer-footer {
    padding: 9px 12px;
    font-size: 11px;
  }

  /* 大屏主菜单：限制宽度 */
  .tv-main-menu-card {
    width: calc(100vw - 32px);
    max-width: 380px;
    padding: 20px 16px;
    gap: 14px;
    border-radius: 18px;
  }

  .tv-menu-brand {
    gap: 12px;
    padding-bottom: 12px;
  }

  .tv-brand-icon {
    font-size: 28px;
  }

  .tv-brand-text h2 {
    font-size: 19px;
  }

  .tv-edition-tag {
    font-size: 11px;
  }

  .tv-menu-items {
    gap: 8px;
  }

  .tv-menu-btn {
    gap: 12px;
    padding: 10px 14px;
    border-radius: 10px;
    font-size: 15px;
  }

  .tv-menu-icon {
    font-size: 20px;
  }

  .tv-menu-footer {
    font-size: 11px;
    padding-top: 10px;
  }
}

/* 动画过渡 */
.osd-fade-enter-active,
.osd-fade-leave-active {
  transition: opacity 0.35s ease, transform 0.35s ease;
}

.osd-fade-enter-from,
.osd-fade-leave-to {
  opacity: 0;
  transform: translateY(-15px);
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition: opacity 0.3s ease;
}

.drawer-slide-enter-active .tv-channel-drawer,
.drawer-slide-leave-active .tv-channel-drawer {
  transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  opacity: 0;
}

.drawer-slide-enter-from .tv-channel-drawer,
.drawer-slide-leave-to .tv-channel-drawer {
  transform: translateX(-100%);
}

.menu-slide-enter-active,
.menu-slide-leave-active {
  transition: opacity 0.25s ease, transform 0.25s ease;
}

.menu-slide-enter-from,
.menu-slide-leave-to {
  opacity: 0;
  transform: scale(0.94);
}

@keyframes blink {
  0%, 100% { opacity: 1; }
  50% { opacity: 0; }
}
</style>
