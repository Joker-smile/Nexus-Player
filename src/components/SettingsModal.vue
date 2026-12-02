<template>
  <div v-if="visible" class="modal-overlay" @click.self="$emit('close')">
    <div class="modal-content glass-panel">
      <div class="modal-header">
        <h2>⚙️ 视频源配置</h2>
        <button class="close-btn" @click="$emit('close')">✕</button>
      </div>

      <div class="warning-box">
        <strong>⚠️ 风险提示：</strong>
        <p>所有视频接口均来源于网络，开发者不对其合法性、安全性及稳定性负责。请谨慎使用不明来源的接口，仅作测试学习用途。</p>
      </div>

      <div class="sources-list">
        <div v-for="(source, index) in sources" :key="source.id" class="source-item">
          <div class="source-info">
            <input type="checkbox" v-model="source.isActive" />
            <div class="source-inputs">
              <input type="text" v-model="source.name" placeholder="节点名称" />
              <input type="text" v-model="source.url" placeholder="视频列表接口 (MacCMS API, 例如: https://cj.lziapi.com/api.php/provide/vod/)" />
            </div>
          </div>
          <button class="delete-btn" @click="removeSource(index)">删除</button>
        </div>
      </div>

      <div class="modal-actions">
        <button class="add-btn" @click="addSource">➕ 添加自定义接口</button>
        <button class="reset-btn" @click="resetToDefault">重置为默认</button>
        <button class="save-btn" @click="saveSettings">保存并刷新</button>
      </div>

      <div class="about-footer">
        <span class="app-version">Nexus Player v{{ appVersion }}</span>
        <button class="update-btn" @click="$emit('openCacheManager')">🗂 缓存管理</button>
        <button class="update-btn" @click="checkUpdate">检查更新</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { SettingsService, VideoSource } from '../services/settingsService';

const props = defineProps<{
  visible: boolean;
}>();

const emit = defineEmits(['close', 'saved', 'openCacheManager']);

const sources = ref<VideoSource[]>([]);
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
  if (newVal) {
    sources.value = SettingsService.getSources();
  }
});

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
};

const saveSettings = () => {
  // Filter out empty URLs
  const validSources = sources.value.filter(s => s.url.trim() !== '');
  SettingsService.saveSources(validSources);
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
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
}

.modal-content {
  width: 90%;
  max-width: 600px;
  max-height: 85vh;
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

.sources-list {
  flex: 1;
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

/* 关于与更新入口 */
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
  border-color: rgba(200, 147, 60, 0.7);
}

@media (max-width: 600px) {
  .modal-content {
    width: 95%;
    max-height: 90vh;
    padding: 16px 14px;
  }

  .modal-header {
    margin-bottom: 12px;
  }

  .modal-header h2 {
    font-size: 1.15rem;
  }

  .warning-box {
    padding: 10px 12px;
    margin-bottom: 14px;
  }

  .warning-box p {
    font-size: 0.8rem;
  }

  .source-item {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding: 10px;
  }

  .source-info {
    align-items: flex-start;
  }

  .source-info input[type="checkbox"] {
    margin-top: 8px;
    flex-shrink: 0;
  }

  .delete-btn {
    align-self: flex-end;
    padding: 6px 14px;
    font-size: 0.82rem;
  }

  .modal-actions {
    flex-wrap: wrap;
    justify-content: stretch;
    gap: 8px;
  }

  .add-btn {
    flex: 1 1 100%;
    margin-right: 0;
    text-align: center;
  }

  .reset-btn,
  .save-btn {
    flex: 1 1 calc(50% - 4px);
    text-align: center;
  }

  .about-footer {
    flex-wrap: wrap;
    gap: 8px;
  }

  .app-version {
    flex: 1 1 100%;
  }

  .update-btn {
    flex: 1;
    text-align: center;
  }
}
</style>
