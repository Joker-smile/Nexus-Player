<template>
  <div v-if="visible" class="modal-overlay" @click.self="$emit('close')">
    <div class="modal-content glass-panel" :class="{ 'is-tv-keyboard-open': tvKeyboardOpen }">
      <div class="modal-header">
        <h2>⚙️ 播放源配置</h2>
        <button type="button" class="close-btn" @click="$emit('close')" aria-label="关闭">✕</button>
      </div>

      <div class="modal-body">
        <div v-if="!tvKeyboardOpen" class="warning-box">
          <strong>⚠️ 风险提示：</strong>
          <p>所有视频接口均来源于网络，开发者不对其合法性、安全性及稳定性负责。请谨慎使用不明来源的接口，仅作测试学习用途。</p>
        </div>

        <div class="live-source-section">
          <div class="section-title">📺 直播源地址（M3U 播放列表）</div>
          <div class="live-source-input-row">
            <input
              v-model="liveSourceUrl"
              type="url"
              class="live-source-input"
              placeholder="https://freetv.us.ci/live.m3u"
              :readonly="tvKeyboardOpen"
              @keydown.enter.prevent="saveSettings"
            />
            <button
              v-if="!tvKeyboardOpen && liveSourceUrl"
              type="button"
              class="clear-live-btn"
              @click="liveSourceUrl = ''"
            >清空</button>
          </div>
          <div v-if="!tvKeyboardOpen" class="live-source-actions">
            <button
              type="button"
              class="live-source-edit-btn"
              data-modal-autofocus
              @click="openTvKeyboard"
            >⌨️ 编辑地址</button>
            <button
              type="button"
              class="live-source-preset-btn"
              @click="useDefaultLiveSource"
            >✨ 恢复默认地址</button>
            <button
              type="button"
              class="live-source-preset-btn"
              @click="useHkTwLiveSource"
            >🇭🇰 港澳台优选</button>
          </div>
          <p v-if="formError" class="field-error">{{ formError }}</p>

          <!-- TV 遥控器屏幕键盘：D-pad 移动焦点，OK 输入字符，BACK 收起 -->
          <div v-if="tvKeyboardOpen" class="tv-url-keyboard">
            <div class="tv-url-toolbar">
              <button
                type="button"
                class="tv-url-tool"
                data-modal-back
                @click="closeTvKeyboard"
              >↩ 收起键盘</button>
              <button type="button" class="tv-url-tool" @click="removeLastChar">⌫ 删除</button>
              <button type="button" class="tv-url-tool" @click="liveSourceUrl = ''">清空</button>
              <button type="button" class="tv-url-tool is-primary" @click="closeTvKeyboard">✓ 完成</button>
            </div>
            <div class="tv-url-keyboard-body">
              <div
                v-for="(row, rowIdx) in TV_KEYBOARD_ROWS"
                :key="rowIdx"
                class="tv-url-row"
              >
                <button
                  v-for="key in row"
                  :key="key"
                  type="button"
                  class="tv-url-key"
                  :class="{ 'is-wide': key.length > 1 }"
                  :style="{ flexGrow: Math.max(1, key.length) }"
                  @click="appendTvKey(key)"
                >{{ key }}</button>
              </div>
            </div>
            <p class="tv-url-tip">方向键移动 · OK 输入 · 返回键收起键盘</p>
          </div>
        </div>

        <template v-if="!tvKeyboardOpen">
          <div class="section-title sources-title">🎬 点播视频源</div>
          <div class="sources-list">
            <div v-for="(source, index) in sources" :key="source.id" class="source-item">
              <div class="source-row">
                <input type="checkbox" class="source-checkbox" v-model="source.isActive" />
                <input type="text" class="source-name-input" v-model="source.name" placeholder="节点名称" />
                <button type="button" class="delete-btn" @click="removeSource(index)">删除</button>
              </div>
              <input
                type="text"
                class="source-url-input"
                v-model="source.url"
                placeholder="视频列表接口 URL（如 https://.../api.php/provide/vod/）"
              />
            </div>
          </div>
        </template>
      </div>

      <div v-if="!tvKeyboardOpen" class="modal-footer">
        <div class="modal-actions">
          <button type="button" class="add-btn" @click="addSource">
            <span class="btn-label-full">➕ 添加自定义接口</span>
            <span class="btn-label-short">➕ 自定义接口</span>
          </button>
          <button type="button" class="reset-btn" @click="resetToDefault">
            <span class="btn-label-full">重置为默认</span>
            <span class="btn-label-short">重置</span>
          </button>
          <button type="button" class="save-btn" @click="saveSettings">
            <span class="btn-label-full">保存并刷新</span>
            <span class="btn-label-short">保存</span>
          </button>
        </div>

        <div class="about-footer">
          <span class="app-version">Nexus Player v{{ appVersion }}</span>
          <div class="about-actions">
            <button type="button" class="update-btn" @click="$emit('openCacheManager')">
              <span class="btn-label-full">🗂 缓存管理</span>
              <span class="btn-label-short">🗂 缓存</span>
            </button>
            <button type="button" class="update-btn" @click="checkUpdate">检查更新</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import {
  DEFAULT_LIVE_SOURCE_URL,
  HK_TW_LIVE_SOURCE_URL,
  isValidLiveSourceUrl,
  SettingsService,
  type VideoSource,
} from '../services/settingsService';

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits(['close', 'saved', 'openCacheManager']);

const LIVE_SOURCE_EXAMPLE = DEFAULT_LIVE_SOURCE_URL;
const TV_KEYBOARD_ROWS: string[][] = [
  ['https://', 'http://', 'www.', '.m3u', '.m3u8', '.com', '.cn', '.ci', '.tv', '.org', '.net'],
  ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'],
  ['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 's', 't'],
  ['u', 'v', 'w', 'x', 'y', 'z', '0', '1', '2', '3'],
  ['4', '5', '6', '7', '8', '9', '-', '_', '.', '/'],
  [':', '?', '=', '&', '%', '#', '~', '+'],
];

const sources = ref<VideoSource[]>([]);
const liveSourceUrl = ref('');
const formError = ref('');
const tvKeyboardOpen = ref(false);
const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

const RELEASES_URL = 'https://github.com/Joker-smile/Nexus-Player/releases/latest';

const checkUpdate = async () => {
  // 私有仓库的 Release API 需要鉴权，这里直接唤起系统浏览器打开最新发布页
  if (typeof window !== 'undefined' && window.electronAPI?.openExternal) {
    await window.electronAPI.openExternal(RELEASES_URL);
  } else if (typeof window !== 'undefined') {
    window.open(RELEASES_URL, '_blank', 'noopener,noreferrer');
  }
};

watch(() => props.visible, (newVal) => {
  tvKeyboardOpen.value = false;
  if (newVal) {
    sources.value = SettingsService.getSources();
    liveSourceUrl.value = SettingsService.getLiveSourceUrl();
    formError.value = '';
  }
});

const focusFirstTvKey = () => {
  if (typeof document === 'undefined') return;
  const firstKey = document.querySelector<HTMLElement>('.tv-url-keyboard .tv-url-key');
  if (firstKey) firstKey.focus({ preventScroll: true });
};

const openTvKeyboard = async () => {
  formError.value = '';
  tvKeyboardOpen.value = true;
  await nextTick();
  focusFirstTvKey();
};

const closeTvKeyboard = () => {
  tvKeyboardOpen.value = false;
  nextTick(() => {
    if (typeof document === 'undefined') return;
    const editBtn = document.querySelector<HTMLElement>('.live-source-edit-btn');
    if (editBtn) editBtn.focus({ preventScroll: true });
  });
};

const appendTvKey = (key: string) => {
  if (liveSourceUrl.value.length >= 512) return;
  liveSourceUrl.value = `${liveSourceUrl.value}${key}`;
  formError.value = '';
};

const removeLastChar = () => {
  liveSourceUrl.value = liveSourceUrl.value.slice(0, -1);
  formError.value = '';
};

const useDefaultLiveSource = () => {
  liveSourceUrl.value = LIVE_SOURCE_EXAMPLE;
  formError.value = '';
};

const useHkTwLiveSource = () => {
  liveSourceUrl.value = HK_TW_LIVE_SOURCE_URL;
  formError.value = '';
};

const addSource = () => {
  sources.value.push({
    id: `custom_${Date.now()}`,
    name: '新建接口',
    url: '',
    isActive: true,
  });
};

const removeSource = (index: number) => {
  sources.value.splice(index, 1);
};

const resetToDefault = () => {
  SettingsService.resetToDefault();
  sources.value = SettingsService.getSources();
  liveSourceUrl.value = SettingsService.getLiveSourceUrl();
  formError.value = '';
  tvKeyboardOpen.value = false;
  // 重置会同时清掉自定义直播源，立即触发刷新让设置马上生效
  emit('saved');
};

const saveSettings = () => {
  formError.value = '';
  let liveUrl = liveSourceUrl.value.trim();
  // 未填协议时自动补 https://（很多用户直接粘贴域名导致校验失败、保存"不起效"）
  if (liveUrl && !/^https?:\/\//i.test(liveUrl)) {
    liveUrl = `https://${liveUrl}`;
    liveSourceUrl.value = liveUrl;
  }
  if (liveUrl && !isValidLiveSourceUrl(liveUrl)) {
    formError.value = '直播源地址格式不正确，请输入以 http:// 或 https:// 开头的 M3U 链接';
    return;
  }

  // Filter out empty URLs
  const validSources = sources.value.filter(s => s.url.trim() !== '');
  SettingsService.saveSources(validSources);
  SettingsService.saveLiveSourceUrl(liveUrl);
  tvKeyboardOpen.value = false;
  emit('saved');
  emit('close');
};
</script>

<style scoped>
.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: var(--z-modal);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgba(0, 0, 0, 0.72);
  -webkit-backdrop-filter: blur(8px);
  backdrop-filter: blur(8px);
}

.modal-content {
  width: min(560px, 100%);
  max-width: 100%;
  min-width: 0;
  max-height: 88vh;
  max-height: 88dvh;
  margin: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 16px;
  box-shadow: var(--shadow-main);
}

.modal-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.07);
}

.modal-header h2 {
  margin: 0;
  min-width: 0;
  font-size: 1.08rem;
  line-height: 1.3;
  color: var(--text-main);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.close-btn {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-muted);
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
  transition: background 0.2s, color 0.2s;
}
.close-btn:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}

.modal-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  overscroll-behavior: contain;
  padding: 12px 14px 6px;
}

.warning-box {
  padding: 8px 10px;
  margin-bottom: 10px;
  border-left: 3px solid #ef4444;
  border-radius: 6px;
  background: rgba(239, 68, 68, 0.08);
}
.warning-box strong {
  display: block;
  margin-bottom: 3px;
  color: #ef4444;
  font-size: 0.8rem;
}
.warning-box p {
  margin: 0;
  color: #fca5a5;
  font-size: 0.74rem;
  line-height: 1.5;
  word-break: break-word;
}

.live-source-section {
  margin-bottom: 12px;
  padding: 10px 12px 12px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.section-title {
  margin-bottom: 8px;
  color: var(--text-main);
  font-size: 0.86rem;
  font-weight: 700;
  line-height: 1.4;
}

.sources-title {
  margin-top: 2px;
  margin-bottom: 8px;
}

.live-source-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.live-source-input {
  flex: 1 1 auto;
  min-width: 0;
  width: 100%;
  height: 38px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.3);
  color: #fff;
  font-size: 0.82rem;
}
.live-source-input:focus {
  outline: none;
  border-color: var(--accent-primary);
}

.clear-live-btn {
  flex: 0 0 auto;
  height: 38px;
  padding: 0 12px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  font-size: 0.78rem;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s;
}
.clear-live-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

/* 两列等宽网格：窄屏也不会因固定最小宽度被迫折成上下两行 */
.live-source-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  gap: 8px;
  margin-top: 8px;
}

.live-source-edit-btn,
.live-source-preset-btn {
  flex: 1 1 0;
  min-width: 0;
  height: 36px;
  padding: 0 clamp(6px, 2vw, 10px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.09);
  color: #fff;
  font-size: clamp(0.7rem, 2.6vw, 0.78rem);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;
}
.live-source-edit-btn:hover,
.live-source-preset-btn:hover {
  background: rgba(255, 255, 255, 0.18);
}
.live-source-preset-btn {
  border-color: rgba(200, 147, 60, 0.45);
  color: #e7c37c;
}

.field-error {
  margin: 8px 0 0;
  font-size: 0.78rem;
  color: #fca5a5;
  line-height: 1.45;
  word-break: break-word;
}

/* TV 遥控器屏幕键盘 */
.tv-url-keyboard {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}

.tv-url-toolbar {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 8px;
}

.tv-url-tool {
  min-width: 0;
  height: 34px;
  padding: 0 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.1);
  color: #f3f4f6;
  font-size: 0.74rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.tv-url-tool.is-primary {
  background: linear-gradient(135deg, rgba(214, 165, 76, 0.95), rgba(185, 130, 42, 0.95));
  color: #141414;
  border-color: transparent;
  font-weight: 700;
}

.tv-url-keyboard-body {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.tv-url-row {
  display: flex;
  flex-wrap: nowrap;
  gap: 4px;
}

.tv-url-key {
  flex: 1 1 0;
  min-width: 0;
  height: 34px;
  padding: 0 2px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(0, 0, 0, 0.32);
  color: #f3f4f6;
  font-size: 0.8rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  white-space: nowrap;
  overflow: hidden;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.tv-url-key.is-wide {
  font-size: 0.64rem;
  font-family: inherit;
}
.tv-url-key:hover {
  background: rgba(200, 147, 60, 0.22);
  border-color: rgba(200, 147, 60, 0.55);
}

.tv-url-tip {
  margin: 8px 0 0;
  font-size: 0.72rem;
  color: var(--text-muted);
  text-align: center;
}

.sources-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-bottom: 2px;
}

.source-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 10px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.06);
}

.source-row {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.source-checkbox {
  width: 18px;
  height: 18px;
  margin: 0;
  cursor: pointer;
  accent-color: var(--accent-primary);
}

.source-name-input,
.source-url-input {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 7px;
  background: rgba(0, 0, 0, 0.3);
  color: #fff;
  font-size: 0.8rem;
}
.source-url-input {
  font-size: 0.74rem;
  color: #cfd4dc;
}
.source-name-input:focus,
.source-url-input:focus {
  outline: none;
  border-color: var(--accent-primary);
}

.delete-btn {
  flex: 0 0 auto;
  height: 34px;
  padding: 0 clamp(8px, 2vw, 10px);
  border: none;
  border-radius: 7px;
  background: rgba(239, 68, 68, 0.18);
  color: #fca5a5;
  font-size: 0.76rem;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s;
}
.delete-btn:hover {
  background: rgba(239, 68, 68, 0.38);
}

/* 固定底部操作区 */
.modal-footer {
  flex-shrink: 0;
  padding: 10px 14px max(12px, env(safe-area-inset-bottom, 12px));
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  background: rgba(14, 16, 20, 0.6);
}

.btn-label-short {
  display: none;
}

/* 主操作始终同一行，按钮按剩余宽度自适应，避免换行或挤出弹窗 */
.modal-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: stretch;
  gap: clamp(6px, 1.6vw, 8px);
  min-width: 0;
}

.add-btn,
.reset-btn,
.save-btn {
  flex: 1 1 0;
  min-width: 0;
  height: 40px;
  padding: 0 clamp(4px, 1.4vw, 10px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: none;
  border-radius: 10px;
  font-size: clamp(0.68rem, 2.5vw, 0.8rem);
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition: background 0.2s, opacity 0.2s;
}

.add-btn {
  flex-grow: 1.35;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.reset-btn {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
.add-btn:hover,
.reset-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.save-btn {
  background: var(--accent-gradient);
  color: #141414;
}
.save-btn:hover {
  opacity: 0.9;
}

.about-footer {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);
}

.app-version {
  min-width: 0;
  flex: 1 1 auto;
  font-size: clamp(0.64rem, 2.4vw, 0.72rem);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.about-actions {
  display: flex;
  flex-wrap: nowrap;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
  min-width: 0;
}

.update-btn {
  flex: 0 0 auto;
  height: 32px;
  padding: 0 clamp(6px, 1.8vw, 10px);
  border-radius: 8px;
  border: 1px solid rgba(200, 147, 60, 0.4);
  background: rgba(200, 147, 60, 0.12);
  color: #d6a54c;
  font-size: clamp(0.64rem, 2.3vw, 0.72rem);
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;
}
.update-btn:hover {
  background: rgba(200, 147, 60, 0.22);
  border-color: rgba(200, 147, 60, 0.65);
}

@media (min-width: 560px) {
  .tv-url-toolbar {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

@media (max-width: 420px) {
  .btn-label-full {
    display: none;
  }
  .btn-label-short {
    display: inline;
  }
  .modal-actions {
    gap: 6px;
  }
  .add-btn,
  .reset-btn,
  .save-btn {
    height: 38px;
  }
}

/* 超窄屏（360dp 及以下）进一步收紧内边距，保证内容不贴边 */
@media (max-width: 360px) {
  .modal-overlay {
    padding: 8px;
  }
  .modal-header {
    padding: 10px 12px 8px;
  }
  .modal-body {
    padding: 10px 10px 4px;
  }
  .modal-footer {
    padding: 8px 10px max(10px, env(safe-area-inset-bottom, 10px));
  }
  .live-source-section {
    padding: 9px 10px 10px;
  }
  .source-item {
    padding: 8px;
  }
}
</style>
