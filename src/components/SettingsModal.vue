<template>
  <div v-if="visible" class="modal-overlay" @click.self="$emit('close')">
    <div class="modal-content glass-panel" :class="{ 'is-tv-keyboard-open': tvKeyboardOpen }">
      <div class="modal-header">
        <h2>⚙️ 播放源配置</h2>
        <button type="button" class="close-btn" @click="$emit('close')">✕</button>
      </div>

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
            placeholder="https://freetv.us.ci/tvbus.m3u"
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
        </div>
        <p class="field-hint">
          默认使用 {{ DEFAULT_LIVE_SOURCE_URL }}（FreeTV P2P 台标源，含港台等 P2P 频道，需设备支持 UDP 直连）；
          可填写其他 http(s) M3U 地址替换（直连源示例：https://freetv.us.ci/live.m3u），留空保存将恢复默认直播源。
          遥控器可按 OK 进入「编辑地址」。模拟器/受限网络下 P2P 频道可能无法播放，请改用直连源。
        </p>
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
            <div class="source-info">
              <input type="checkbox" v-model="source.isActive" />
              <div class="source-inputs">
                <input type="text" v-model="source.name" placeholder="节点名称" />
                <input type="text" v-model="source.url" placeholder="视频列表接口 (MacCMS API, 例如: https://cj.lziapi.com/api.php/provide/vod/)" />
              </div>
            </div>
            <button type="button" class="delete-btn" @click="removeSource(index)">删除</button>
          </div>
        </div>
      </template>

      <div class="modal-actions">
        <button v-if="!tvKeyboardOpen" type="button" class="add-btn" @click="addSource">➕ 添加自定义接口</button>
        <button v-if="!tvKeyboardOpen" type="button" class="reset-btn" @click="resetToDefault">重置为默认</button>
        <button type="button" class="save-btn" @click="saveSettings">保存并刷新</button>
      </div>

      <div v-if="!tvKeyboardOpen" class="about-footer">
        <span class="app-version">Nexus Player v{{ appVersion }}</span>
        <button type="button" class="update-btn" @click="$emit('openCacheManager')">🗂 缓存管理</button>
        <button type="button" class="update-btn" @click="checkUpdate">检查更新</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, nextTick } from 'vue';
import {
  DEFAULT_LIVE_SOURCE_URL,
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
};

const saveSettings = () => {
  formError.value = '';
  const liveUrl = liveSourceUrl.value.trim();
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
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0, 0, 0, 0.7);
  backdrop-filter: blur(8px);
  z-index: 100000;
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal-content {
  width: 90%;
  max-width: 600px;
  max-height: 85vh;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 24px;
  border-radius: var(--radius-lg);
}

.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
  flex-shrink: 0;
}

.modal-header h2 {
  margin: 0;
  font-size: 1.5rem;
  color: var(--text-main);
}

.close-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: 1.5rem;
  cursor: pointer;
  transition: color 0.2s;
}
.close-btn:hover {
  color: #fff;
}

.warning-box {
  background: rgba(239, 68, 68, 0.1);
  border-left: 4px solid #ef4444;
  padding: 12px 16px;
  margin-bottom: 20px;
  border-radius: 4px;
  flex-shrink: 0;
}
.warning-box strong {
  color: #ef4444;
  display: block;
  margin-bottom: 8px;
}
.warning-box p {
  margin: 0;
  font-size: 0.9rem;
  color: #fca5a5;
  line-height: 1.5;
}

.live-source-section {
  flex-shrink: 0;
  margin-bottom: 18px;
  padding: 12px;
  border-radius: var(--radius-md);
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.08);
}

.section-title {
  font-size: 0.92rem;
  font-weight: 700;
  color: var(--text-main);
  margin-bottom: 10px;
}

.sources-title {
  flex-shrink: 0;
}

.live-source-input-row {
  display: flex;
  align-items: stretch;
  gap: 8px;
}

.live-source-input {
  flex: 1;
  min-width: 0;
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #fff;
  padding: 9px 12px;
  border-radius: 4px;
  font-size: 0.9rem;
}
.live-source-input:focus {
  outline: none;
  border-color: var(--accent-primary);
}

.live-source-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.live-source-edit-btn,
.live-source-preset-btn {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.14);
  padding: 7px 12px;
  border-radius: 6px;
  font-size: 0.82rem;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;
}
.live-source-edit-btn:hover,
.live-source-preset-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}
.live-source-preset-btn {
  border-color: rgba(200, 147, 60, 0.45);
  color: #e7c37c;
}

.clear-live-btn {
  flex-shrink: 0;
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  border: none;
  padding: 0 12px;
  border-radius: 4px;
  font-size: 0.85rem;
  cursor: pointer;
  transition: background 0.2s;
}
.clear-live-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.field-hint {
  margin: 8px 0 0;
  font-size: 0.8rem;
  line-height: 1.5;
  color: var(--text-muted);
}

.field-error {
  margin: 8px 0 0;
  font-size: 0.82rem;
  color: #fca5a5;
}

/* TV 遥控器屏幕键盘 */
.tv-url-keyboard {
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
}

.tv-url-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}

.tv-url-tool {
  background: rgba(255, 255, 255, 0.1);
  color: #f3f4f6;
  border: 1px solid rgba(255, 255, 255, 0.14);
  padding: 6px 10px;
  border-radius: 6px;
  font-size: 0.78rem;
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
  gap: 6px;
}

.tv-url-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tv-url-key {
  min-width: 32px;
  height: 32px;
  padding: 0 7px;
  border-radius: 5px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(0, 0, 0, 0.32);
  color: #f3f4f6;
  font-size: 0.82rem;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.tv-url-key.is-wide {
  font-size: 0.74rem;
  font-family: inherit;
  padding: 0 9px;
}
.tv-url-key:hover {
  background: rgba(200, 147, 60, 0.22);
  border-color: rgba(200, 147, 60, 0.55);
}

.tv-url-tip {
  margin: 8px 0 0;
  font-size: 0.76rem;
  color: var(--text-muted);
  text-align: center;
}

.sources-list {
  flex: 1;
  min-height: 80px;
  max-height: 220px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin-bottom: 20px;
  padding-right: 8px;
}

.source-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: rgba(255, 255, 255, 0.05);
  padding: 12px;
  border-radius: var(--radius-md);
  gap: 12px;
}

.source-info {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: 1;
}

.source-info input[type="checkbox"] {
  width: 18px;
  height: 18px;
  cursor: pointer;
}

.source-inputs {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
}

.source-inputs input {
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #fff;
  padding: 8px 12px;
  border-radius: 4px;
  font-size: 0.9rem;
  width: 100%;
}
.source-inputs input:focus {
  outline: none;
  border-color: var(--accent-primary);
}

.delete-btn {
  background: rgba(239, 68, 68, 0.2);
  color: #fca5a5;
  border: none;
  padding: 8px 12px;
  border-radius: 4px;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: all 0.2s;
}
.delete-btn:hover {
  background: rgba(239, 68, 68, 0.4);
}

.modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  flex-shrink: 0;
}

.add-btn, .reset-btn, .save-btn {
  padding: 10px 16px;
  border-radius: var(--radius-md);
  font-weight: bold;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  border: none;
  transition: all 0.2s;
}

.add-btn {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
  margin-right: auto;
}
.add-btn:hover {
  background: rgba(255, 255, 255, 0.2);
}

.reset-btn {
  background: rgba(255, 255, 255, 0.1);
  color: #fff;
}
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

/* 关于与更新信息 */
.about-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--border-color);
}

.app-version {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.update-btn {
  padding: 7px 14px;
  border-radius: var(--radius-sm);
  border: 1px solid rgba(200, 147, 60, 0.4);
  background: rgba(200, 147, 60, 0.12);
  color: #d6a54c;
  font-size: 0.82rem;
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
  cursor: pointer;
  transition: background 0.2s, border-color 0.2s;
}

.update-btn:hover {
  background: rgba(200, 147, 60, 0.22);
  border-color: rgba(200, 147, 60, 0.65);
}
</style>
