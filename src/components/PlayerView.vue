<template>
  <div class="player-container">
    <!-- 顶部播放栏 (点播时显示，直播由 TV OSD 取代以获得 100% 全屏视觉) -->
    <div v-if="!isLive" class="player-header">
      <div class="left-actions">
        <button class="back-btn" @click="$emit('close')" title="返回列表 (Esc)">
          ← 返回列表
        </button>
        <div class="playing-info">
          <span class="playing-dot" :class="{ 'live-dot': isLive }"></span>
          <span class="playing-title">{{ title }}</span>
          <span class="live-tag" v-if="isLive">🔴 电视直播</span>
          <span class="playing-ep" v-else-if="epName"> - {{ epName }}</span>
          <span class="source-badge" v-if="sourceName">📡 {{ sourceName }}</span>
          <span class="quality-badge" :class="qualityClass">
            {{ currentQualityText }}
          </span>
        </div>
      </div>
      <div class="right-actions">
        <button v-if="isLive" class="refresh-live-btn" @click="handleManualRetry" title="直链过期或画面卡顿？点击立即强制刷新直链">
          🔄 强制刷新直链
        </button>
        <span class="shortcut-tip" title="快捷键: [空格] 暂停/播放 | [←/→] 快退/快进 15s | [↑/↓] 音量 | [F] 全屏">
          ⌨️ 快捷键支持
        </span>
        <button class="close-btn" @click="$emit('close')" title="关闭播放器 (Esc)">✕</button>
      </div>
    </div>

    <!-- 播放器主体 -->
    <div class="player-body">
      <!-- 错误/超时加载提示遮罩 -->
      <div v-if="errorMessage" class="player-error-mask">
        <div class="error-box glass-panel">
          <div class="error-icon">⚠️</div>
          <p class="error-msg">{{ errorMessage }}</p>
          <button
            v-if="isLive && codecBlocked"
            class="retry-btn codec-switch-btn"
            @click="$emit('requestChannelSwitch')"
          >
            🔀 切换到 H.264 频道
          </button>
          <button v-if="isLive && codecBlocked" class="dismiss-btn" @click="dismissCodecWarning">
            保留声音，继续收听
          </button>
          <button v-if="isLive" class="retry-btn live-refresh-btn" @click="handleManualRetry">
            🔄 立即强制刷新直链
          </button>
          <button v-else class="retry-btn" @click="$emit('autoSwitchLine')">
            🔄 切换备用线路
          </button>
        </div>
      </div>

      <!-- 自动续播浮层提示 -->
      <div v-if="resumeTip" class="resume-tip-banner">
        <span>⏩ {{ resumeTip }}</span>
      </div>

      <!-- 遥控快进/快退浮层提示 (电视大屏模式) -->
      <transition name="fade">
        <div v-if="seekTip" class="seek-tip-banner glass-panel">
          <span class="seek-icon">{{ seekTipDirection === 'forward' ? '⏩' : '⏪' }}</span>
          <span class="seek-text">{{ seekTip }}</span>
        </div>
      </transition>

      <div ref="artRef" class="artplayer-app"></div>

    </div>
    
    <!-- 投屏弹窗 -->
    <DlnaModal
      :show="showDlnaModal"
      :video-url="videoUrl"
      :video-title="title"
      @close="showDlnaModal = false"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, watch, computed } from 'vue';
import { Capacitor } from '@capacitor/core';
import Artplayer from 'artplayer';
import Hls from 'hls.js';
import DlnaModal from './DlnaModal.vue';
import { LiveTvService } from '../services/liveTvService';
import { lockLandscape, unlockOrientation, setImmersive } from '../services/screenOrientation';

const props = defineProps<{
  videoUrl: string;
  title: string;
  epName?: string;
  sourceName?: string;
  lines?: any[];
  currentLineIdx?: number;
  initialTime?: number;
  isLive?: boolean;
  liveChannelId?: number;
  liveCodec?: string;
}>();

const emit = defineEmits(['close', 'ended', 'autoSwitchLine', 'switchLine', 'timeUpdate', 'refreshLiveStream', 'requestChannelSwitch']);

const artRef = ref<HTMLDivElement | null>(null);
const currentQualityText = ref('加载中...');
const realHeight = ref(0);
const errorMessage = ref('');
const resumeTip = ref('');
const seekTip = ref('');
const seekTipDirection = ref<'forward' | 'backward'>('forward');
let seekTipTimer: any = null;
const showDlnaModal = ref(false);
const liveRetryCount = ref(0);

const isElectronEnv = typeof window !== 'undefined' && Boolean(window.electronAPI);
const isDevEnv = Boolean(import.meta.env.DEV);

// ===== 编解码能力检测（Android WebView 最常见的“只有声音没有画面”原因）=====
const codecBlocked = ref(false);
const detectedVideoCodec = ref('');
let codecWarningDismissed = false;

/** 判断编码标签是否为 HEVC/H.265（频道列表与 HLS manifest 中的写法都兼容） */
const isHevcCodec = (codec?: string): boolean =>
  Boolean(codec && /h\.?265|hevc|hvc1|hev1/i.test(codec));

/** 当前设备/WebView 是否具备 HEVC 视频解码能力 */
const canDecodeHevc = (): boolean => {
  try {
    const MS: any =
      typeof MediaSource !== 'undefined' ? MediaSource : (globalThis as any).ManagedMediaSource;
    if (!MS || typeof MS.isTypeSupported !== 'function') return false;
    return [
      'video/mp4; codecs="hvc1.1.6.L123.B0"',
      'video/mp4; codecs="hvc1.1.6.L93.B0"',
      'video/mp4; codecs="hev1.1.6.L123.B0"'
    ].some((mime) => MS.isTypeSupported(mime));
  } catch {
    return false;
  }
};

const codecLabel = (codec?: string): string => {
  const raw = (codec || '').trim();
  if (!raw) return '未知/不支持的编码';
  if (/^h\.?265$/i.test(raw) || /^(hevc|hvc1|hev1)/i.test(raw)) return `HEVC/H.265（${raw}）`;
  return raw;
};

/** 标记当前频道视频编码不可解码，展示可操作的提示而不是无声黑屏 */
const flagCodecUnsupported = (codec?: string) => {
  if (codec) detectedVideoCodec.value = codec;
  codecBlocked.value = true;
  if (codecWarningDismissed) return;
  errorMessage.value =
    `⚠️ 该频道视频编码为 ${codecLabel(detectedVideoCodec.value)}，当前设备的 WebView 不支持该编码，` +
    '所以只有声音、没有画面。请切换到标注「H.264」的频道，或点击下方按钮自动切换。';
};

const dismissCodecWarning = () => {
  codecWarningDismissed = true;
  errorMessage.value = '';
};

/**
 * Electron 桌面端把点播流并入本地 Node 代理（与直播同一条链路）：
 * 绕开 WebView 直连 CDN 的 ERR_CONNECTION_RESET / 防盗链 403，统一 UA/Referer 与超时控制。
 */
const resolveElectronStreamUrl = async (rawUrl: string): Promise<string> => {
  if (!isElectronEnv) return rawUrl;
  if (!rawUrl || rawUrl.includes('127.0.0.1:') || rawUrl.includes('localhost:')) return rawUrl;
  const api = window.electronAPI;
  if (!api) return rawUrl;
  try {
    const proxied = api.getStreamProxyUrl
      ? await api.getStreamProxyUrl(rawUrl)
      : api.getLiveStreamProxyUrl
        ? await api.getLiveStreamProxyUrl(rawUrl)
        : rawUrl;
    return proxied || rawUrl;
  } catch (e) {
    return rawUrl; // 代理不可用时回退直连
  }
};

const handleManualRetry = () => {
  liveRetryCount.value = 0;
  errorMessage.value = '正在重新拉取最新直链...';
  emit('refreshLiveStream');
};

let instance: Artplayer | null = null;
let hlsInstance: Hls | null = null;
let timeoutTimer: any = null;
let stallTimer: any = null;
let stallRecoverCount = 0;

// HTTPS 非标准端口兼容：极少数老线路只开放 http://host:999，
// 首次仍优先用 https 直连，失败后才降级重试一次（不再无条件改写端口协议）。
let currentSourceUrl = '';
let lastInitUrl = '';
let httpFallbackTried = false;

const tryHttpFallback = (): boolean => {
  if (props.isLive || httpFallbackTried) return false;
  if (!/^https:\/\/[^/]+:(?!443(?:\/|$))\d+/i.test(currentSourceUrl)) return false;
  httpFallbackTried = true;
  errorMessage.value = '当前线路 HTTPS 端口不可用，正在尝试 HTTP 兼容模式...';
  const fallbackUrl = currentSourceUrl.replace(/^https:/i, 'http:');
  setTimeout(() => initPlayer(fallbackUrl), 600);
  return true;
};

const clearStallTimer = () => {
  if (stallTimer) {
    clearTimeout(stallTimer);
    stallTimer = null;
  }
};

const qualityClass = computed(() => {
  if (realHeight.value >= 1080) return 'badge-fhd';
  if (realHeight.value >= 720) return 'badge-hd';
  if (realHeight.value > 0) return 'badge-sd';
  return 'badge-loading';
});

const getHonestQualityLabel = (h: number): string => {
  if (h >= 2160) return `🔥 4K 极清原画 (${h}P)`;
  if (h >= 1080) return `💎 1080P 蓝光全高清`;
  if (h >= 720) return `✨ 720P 高清`;
  if (h >= 480) return `📺 480P 标清`;
  if (h > 0) return `📱 ${h}P 移动低清`;
  return '🔍 解析清晰度中...';
};

const sanitizeUrl = (rawUrl: string): string => {
  if (!rawUrl) return rawUrl;
  // 仅做去空格与 JSON 转义斜杠还原。
  // 不要在这里把 https://host:999 改成 http：现在多数采集站（光速/虎牙等）
  // 的 999 / 18443 端口只提供 HTTPS，降级成 HTTP 会直接 400，导致整条线路无法播放。
  return (rawUrl || '').replace(/\\\//g, '/').trim();
};

/**
 * 彻底销毁上一个播放实例与音频 context，防重音、防复音残留
 */
const destroyPlayer = () => {
  if (timeoutTimer) {
    clearTimeout(timeoutTimer);
    timeoutTimer = null;
  }
  clearStallTimer();
  stallRecoverCount = 0;

  // 1. 彻底停用并销毁 HLS 解码器与 TS 切片加载器
  if (hlsInstance) {
    try {
      hlsInstance.stopLoad();
      hlsInstance.detachMedia();
      hlsInstance.destroy();
    } catch (e) {
      console.warn('销毁 HLS 实例异常:', e);
    }
    hlsInstance = null;
  }

  // 2. 彻底暂停 HTML5 原生 <video> 标签，清空 src 并释放 Audio Context
  if (instance) {
    try {
      if (instance.video) {
        instance.video.pause();
        instance.video.removeAttribute('src');
        instance.video.load();
      }
      instance.destroy(true);
    } catch (e) {
      console.warn('销毁 Artplayer 实例异常:', e);
    }
    instance = null;
  }

  // 3. 强力清空 DOM 容器，确保没有隐藏的旧 <video> 元素播放声音
  if (artRef.value) {
    const oldVideos = artRef.value.querySelectorAll('video');
    oldVideos.forEach(v => {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
        v.remove();
      } catch (e) {}
    });
    artRef.value.innerHTML = '';
  }
};

const loadHlsStream = (video: HTMLVideoElement, rawUrl: string) => {
  // 开启 Pitch 原生防变声，锁死 1.0 音频输出保真
  video.preservesPitch = true;
  if ('webkitPreservesPitch' in video) {
    (video as any).webkitPreservesPitch = true;
  }
  if ('mozPreservesPitch' in video) {
    (video as any).mozPreservesPitch = true;
  }

  const onLoadedMetadata = () => {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    if (!codecBlocked.value) errorMessage.value = '';
    realHeight.value = video.videoHeight;
    currentQualityText.value = getHonestQualityLabel(video.videoHeight);
  };
  video.removeEventListener('loadedmetadata', onLoadedMetadata);
  video.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });

  const onPlaying = () => {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    clearStallTimer();
    stallRecoverCount = 0;
    if (!codecBlocked.value) errorMessage.value = '';
    if (video.videoHeight > 0) {
      realHeight.value = video.videoHeight;
      currentQualityText.value = getHonestQualityLabel(video.videoHeight);
    }
  };
  video.removeEventListener('playing', onPlaying);
  video.addEventListener('playing', onPlaying);

  // 播放中卡顿看门狗：缓冲停滞超 15s 先让 Hls.js 自救重连，反复停滞才切备用线路
  const onWaiting = () => {
    if (props.isLive) return; // 直播已有 refreshLiveStream 机制
    clearStallTimer();
    stallTimer = setTimeout(() => {
      stallRecoverCount++;
      if (stallRecoverCount <= 2) {
        console.warn('[StallWatchdog] 缓冲停滞，尝试恢复 HLS 加载');
        try {
          hlsInstance?.startLoad();
        } catch (e) {}
      } else {
        errorMessage.value = '当前线路网络持续不佳，正在切换备用线路...';
        emit('autoSwitchLine');
      }
    }, 15000);
  };
  video.removeEventListener('waiting', onWaiting);
  video.addEventListener('waiting', onWaiting);

  // 检测纯音频无画面情况 (部分 HEVC 频道设备无硬件解码)
  if (props.isLive) {
    setTimeout(() => {
      if (video && !video.paused && video.readyState >= 3 && video.videoHeight === 0) {
        const activeLevel = hlsInstance?.levels?.[Math.max(0, hlsInstance.currentLevel || 0)];
        const codec =
          detectedVideoCodec.value ||
          (activeLevel as any)?.videoCodec ||
          (activeLevel as any)?.attrs?.CODECS ||
          props.liveCodec ||
          '';
        // 真实播放后仍无视频画面，说明设备解码失败（编码标签可能不准），直接标记
        flagCodecUnsupported(codec);
      }
    }, 6000);
  }

  if (Hls.isSupported()) {
    if (hlsInstance) {
      try {
        hlsInstance.stopLoad();
        hlsInstance.detachMedia();
        hlsInstance.destroy();
      } catch (e) {}
      hlsInstance = null;
    }

    const isLive = Boolean(props.isLive);
    // 移动端主线程解复用更稳定，桌面端启用 Worker 降低主线程压力
    const isMobileDevice = Capacitor.isNativePlatform() ||
      (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent));

    // 精细化调校 Hls.js：稳定缓冲防 404；弱网加大重试退避，避免轻微抖动直接 fatal 触发切线
    hlsInstance = new Hls({
      enableWorker: !isMobileDevice,
      lowLatencyMode: false, // IPTV 为标准切片流，关闭低延迟以获得最平滑缓冲
      backBufferLength: isLive ? 60 : 30,
      maxBufferLength: isLive ? 40 : 30,
      maxMaxBufferLength: isLive ? 60 : 60,
      maxBufferSize: (isMobileDevice ? 30 : 60) * 1000 * 1000,
      liveSyncDurationCount: isLive ? 2 : 3, // 缓冲 2 个分片快速起播，杜绝 40s 长时间等待转圈
      liveMaxLatencyDurationCount: isLive ? 6 : 8,
      startFragPrefetch: true,
      maxBufferHole: 0.5, // 容忍 0.5 秒空隙自动跳过，防止转圈卡死
      highBufferWatchdogPeriod: 2,
      nudgeMaxRetry: 10,
      nudgeOffset: 0.2,
      maxAudioFramesDrift: 1,
      // --- 弱网容错：更多重试次数 + 退避延迟 ---
      manifestLoadingTimeOut: 15000,
      manifestLoadingMaxRetry: 4,
      manifestLoadingRetryDelay: 800,
      levelLoadingTimeOut: 15000,
      levelLoadingMaxRetry: 4,
      levelLoadingRetryDelay: 800,
      fragLoadingTimeOut: isMobileDevice ? 25000 : 30000,
      fragLoadingMaxRetry: 6,
      fragLoadingRetryDelay: 1000,
      // --- 自动码率（ABR）：弱网从低档快速起播，带宽充足自动升档 ---
      abrEwmaDefaultEstimate: 1000000, // 初始带宽估计 1Mbps，不再默认抢占最高码率
      abrBandWidthUpFactor: 0.8,
      xhrSetup: function (xhr: XMLHttpRequest, reqUrl: string) {
        let targetUrl = reqUrl;

        // Web 开发调试代理支持
        if (!isElectronEnv && !Capacitor.isNativePlatform() && isDevEnv && !targetUrl.includes('/api/proxy') && !targetUrl.includes('localhost:') && !targetUrl.includes('127.0.0.1')) {
          if (targetUrl.startsWith('http://')) {
            targetUrl = `/api/proxy/http/${targetUrl.slice(7)}`;
          } else if (targetUrl.startsWith('https://')) {
            targetUrl = `/api/proxy/https/${targetUrl.slice(8)}`;
          }
        }

        if (targetUrl !== reqUrl) {
          xhr.open('GET', targetUrl, true);
        }
      }
    });

    const masterQuery = (rawUrl.includes('?') && !rawUrl.includes('127.0.0.1:')) ? rawUrl.slice(rawUrl.indexOf('?')) : '';

    const appendMasterDetails = (details: any) => {
      if (!masterQuery || !details) return;
      if (Array.isArray(details.fragments)) {
        details.fragments.forEach((frag: any) => {
          if (frag && frag.url && !frag.url.includes('?')) {
            frag.url += masterQuery;
          }
          if (frag && frag.relurl && !frag.relurl.includes('?')) {
            frag.relurl += masterQuery;
          }
        });
      }
      if (details.initSegment) {
        const init = details.initSegment;
        if (init.url && !init.url.includes('?')) init.url += masterQuery;
        if (init.relurl && !init.relurl.includes('?')) init.relurl += masterQuery;
      }
    };

    hlsInstance.on(Hls.Events.LEVEL_LOADED, function (_, data) {
      if (data?.details) {
        appendMasterDetails(data.details);
      }
    });

    hlsInstance.on(Hls.Events.LEVEL_UPDATED, function (_, data) {
      if (data?.details) {
        appendMasterDetails(data.details);
      }
    });

    let finalUrl = rawUrl;
    if (!isElectronEnv && !Capacitor.isNativePlatform() && isDevEnv && !finalUrl.includes('/api/proxy') && !finalUrl.includes('localhost:') && !finalUrl.includes('127.0.0.1')) {
      if (finalUrl.startsWith('http://')) {
        finalUrl = `/api/proxy/http/${finalUrl.slice(7)}`;
      } else if (finalUrl.startsWith('https://')) {
        finalUrl = `/api/proxy/https/${finalUrl.slice(8)}`;
      }
    }

    // 挂载 HLS 媒体流（Electron 桌面端点播并入本地代理链路，异步解析代理地址）
    const hlsRef = hlsInstance;
    if (isElectronEnv) {
      resolveElectronStreamUrl(finalUrl).then(proxiedUrl => {
        // 期间播放器已被销毁或重建（快速切集）时丢弃过期回调
        if (!hlsInstance || hlsInstance !== hlsRef) return;
        hlsInstance.loadSource(proxiedUrl);
        hlsInstance.attachMedia(video);
      });
    } else {
      hlsInstance.loadSource(finalUrl);
      hlsInstance.attachMedia(video);
    }

    hlsInstance.on(Hls.Events.MANIFEST_PARSED, function (_, data) {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (!codecBlocked.value) errorMessage.value = '';
      liveRetryCount.value = 0;

      if (props.isLive) {
        // 读取 manifest 中真实的视频编码：HEVC 且设备不支持时立即提示（而不是等 6 秒黑屏）
        const levels = (data?.levels || []) as any[];
        const videoLevels = levels.filter((l: any) => l?.videoCodec);
        const manifestCodec =
          videoLevels[0]?.videoCodec || levels[0]?.attrs?.CODECS || props.liveCodec || '';
        if (manifestCodec) detectedVideoCodec.value = manifestCodec;
        const hevcOnly =
          videoLevels.length > 0 && videoLevels.every((l: any) => isHevcCodec(l.videoCodec));
        if ((hevcOnly || (videoLevels.length === 0 && isHevcCodec(manifestCodec))) && !canDecodeHevc()) {
          flagCodecUnsupported(manifestCodec);
        }
      }

      if (data.levels && data.levels.length > 1) {
        // 自动码率：不再锁死最高档，弱网从低档快速起播，带宽充足时自动升档
        hlsInstance!.currentLevel = -1;
      }

      if (props.isLive) {
        video.play().catch(() => {});
      }
    });

    hlsInstance.on(Hls.Events.FRAG_LOADED, function () {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (!codecBlocked.value) errorMessage.value = '';
      liveRetryCount.value = 0;
    });

    hlsInstance.on(Hls.Events.ERROR, function (_, data) {
      if (data.fatal) {
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          console.warn('HLS 媒体解密/解码异常，尝试自动恢复:', data.details);
          hlsInstance?.recoverMediaError();
        } else if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          if (props.isLive) {
            // 直播网络错误限次重试，避免失效源无限转圈不出错误提示
            if (liveRetryCount.value < 2) {
              liveRetryCount.value++;
              console.warn(`HLS 网络连接异常，第 ${liveRetryCount.value}/2 次重连:`, data.details);
              errorMessage.value = `直播流连接不稳定 (正在重连 ${liveRetryCount.value}/2)...`;
              if (timeoutTimer) clearTimeout(timeoutTimer);
              setTimeout(() => {
                hlsInstance?.startLoad();
              }, 1200);
            } else {
              console.warn('HLS 网络致命异常，停止重试:', data.details);
              errorMessage.value = LiveTvService.isHdripThrottled()
                ? 'hd.rip 直播源限流冷却中，请稍后重试或切换其他频道。'
                : '直播源连接中断，请点击下方「刷新直链」或切换其他频道。';
              if (timeoutTimer) clearTimeout(timeoutTimer);
            }
          } else {
            // 端口协议不匹配时（https:999 实际只开 http）先尝试一次 HTTP 降级
            if (tryHttpFallback()) return;
            console.warn('HLS 网络连接异常，尝试重连:', data.details);
            hlsInstance?.startLoad();
          }
        } else {
          console.warn('HLS 遇到致命异常:', data.details);
          if (props.isLive) {
            if (liveRetryCount.value < 2) {
              liveRetryCount.value++;
              errorMessage.value = `直播直链加载异常 (正在重连 ${liveRetryCount.value}/2)...`;
              if (timeoutTimer) clearTimeout(timeoutTimer);
              setTimeout(() => {
                emit('refreshLiveStream');
              }, 1500);
            } else {
              errorMessage.value = '直播源连接中断，请点击下方按钮重新获取直链或切换其他频道。';
              if (timeoutTimer) clearTimeout(timeoutTimer);
            }
          } else {
            errorMessage.value = '当前线路失效或无响应，自动为您切至备用线路...';
            if (timeoutTimer) clearTimeout(timeoutTimer);
            setTimeout(() => {
              emit('autoSwitchLine');
            }, 1200);
          }
        }
      }
    });
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = rawUrl;
    video.play().catch(() => {});
  }
};

// 应用内直播 CSS 全屏（区别于 ArtPlayer 原生全屏）
const isAppFullscreen = () =>
  typeof document !== 'undefined' && Boolean(document.querySelector('.iptv-root-layout.is-tv-fullscreen'));

const initPlayer = (url: string) => {
  if (!artRef.value || !url) return;

  const targetUrl = sanitizeUrl(url);
  currentSourceUrl = targetUrl;
  if (targetUrl !== lastInitUrl) {
    lastInitUrl = targetUrl;
    httpFallbackTried = false;
  }

  // 强力销毁旧实例，重新建立干净独立的媒体管线，杜绝 MediaSource 复用造成的死锁与无限转圈
  destroyPlayer();
  errorMessage.value = '';
  realHeight.value = 0;
  currentQualityText.value = props.isLive ? '正在连接直播频道...' : '正在加载高清视频...';

  timeoutTimer = setTimeout(() => {
    if (realHeight.value === 0 && !errorMessage.value) {
      if (props.isLive) {
        if (liveRetryCount.value < 2) {
          liveRetryCount.value++;
          errorMessage.value = `直播流网络响应较慢 (正在重连 ${liveRetryCount.value}/2)...`;
          setTimeout(() => {
            emit('refreshLiveStream');
          }, 1500);
        } else {
          errorMessage.value = '直播流响应超时，请点击下方「刷新直链」或切换其他频道。';
        }
      } else {
        errorMessage.value = '当前线路网络响应超时，正在为你无缝切至备用线路...';
        setTimeout(() => {
          emit('autoSwitchLine');
        }, 1200);
      }
    }
  }, props.isLive ? 12000 : 20000); // 弱网下点播起播放宽到 20s，交给重试与 ABR 先自救

  try {
    const savedVolume = parseFloat(localStorage.getItem('NEXUS_PLAYER_VOLUME') || '0.8');

    const option: any = {
      container: artRef.value,
      url: targetUrl,
      type: 'm3u8',
      title: `${props.title} ${props.epName || ''}`,
      autoplay: true,
      volume: savedVolume,
      isLive: Boolean(props.isLive),
      fullscreen: true,
      fullscreenWeb: Capacitor.getPlatform() !== 'android',
      pip: Capacitor.getPlatform() !== 'android',
      setting: true,
      flip: true,
      playbackRate: true,
      aspectRatio: true,
      // 关闭 ArtPlayer 自带的“横竖屏互切”，由播放器全屏事件统一锁定横屏
      autoOrientation: false,
      theme: '#c8933c',
      controls: props.isLive ? [] : [
        {
          position: 'left',
          index: 11,
          html: `<svg class="art-icon" viewBox="0 0 24 24" style="width: 20px; height: 20px; fill: #fff;"><path d="M5 4l10 8-10 8V4z"></path><path d="M16 4h2v16h-2z"></path></svg>`,
          tooltip: '播放下一集',
          style: {
            cursor: 'pointer',
            marginLeft: '5px',
            display: 'flex',
            alignItems: 'center'
          },
          click: function () {
            emit('ended');
          },
        }
      ],
      layers: Capacitor.isNativePlatform() ? [
        {
          html: `<div class="cast-layer-btn">
                   <span class="cast-icon">📺</span> <span class="cast-text">投屏</span>
                 </div>`,
          style: {
            position: 'absolute',
            top: '15px',
            right: '15px',
            zIndex: 99
          },
          click: function () {
            if (instance) {
              instance.pause();
            }
            showDlnaModal.value = true;
          }
        }
      ] : [],
      customType: {
        m3u8: function (video: HTMLVideoElement, videoUrl: string) {
          loadHlsStream(video, videoUrl);
        },
      },
    };

    instance = new Artplayer(option);

    // 移动端 / Android：进入全屏时强制横屏并隐藏系统栏，退出时恢复
    const syncFullscreenMode = (isFullscreen: boolean) => {
      const stillFull = isFullscreen || isAppFullscreen();
      setImmersive(stillFull);
      if (stillFull) {
        lockLandscape();
      } else {
        unlockOrientation();
      }
    };

    instance.on('fullscreen', syncFullscreenMode);
    instance.on('fullscreenWeb', syncFullscreenMode);

    let hasSeekedInitial = false;
    instance.on('ready', () => {
      if (props.initialTime && props.initialTime > 5 && !hasSeekedInitial) {
        hasSeekedInitial = true;
        instance!.seek = props.initialTime;
        const m = Math.floor(props.initialTime / 60);
        const s = Math.floor(props.initialTime % 60);
        const timeStr = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
        resumeTip.value = `已为您自动续播至 ${timeStr}`;
        setTimeout(() => {
          resumeTip.value = '';
        }, 4500);
      }
    });

    instance.on('video:timeupdate', () => {
      if (instance && instance.currentTime > 0) {
        emit('timeUpdate', {
          currentTime: instance.currentTime,
          duration: instance.duration || 0,
        });
      }
    });

    instance.on('video:volumechange', () => {
      if (instance) {
        localStorage.setItem('NEXUS_PLAYER_VOLUME', String(instance.volume));
      }
    });

    instance.on('video:ended', () => {
      emit('ended');
    });

    instance.on('error', () => {
      errorMessage.value = '资源加载失败，自动切换线路...';
      setTimeout(() => {
        emit('autoSwitchLine');
      }, 1200);
    });

  } catch (err) {
    console.error('初始化播放器异常:', err);
  }
};

const formatTimeStr = (sec: number): string => {
  const safeSec = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const m = Math.floor(safeSec / 60);
  const s = Math.floor(safeSec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

const showSeekTip = (
  direction: 'forward' | 'backward',
  delta: number,
  targetTime?: number,
  hideDelayMs = 1500,
) => {
  if (!instance) return;
  seekTipDirection.value = direction;
  const cur = formatTimeStr(targetTime ?? instance.currentTime);
  const dur = formatTimeStr(instance.duration || 0);
  seekTip.value = `${direction === 'forward' ? '快进' : '快退'} ${delta}s (${cur} / ${dur})`;
  if (seekTipTimer) clearTimeout(seekTipTimer);
  seekTipTimer = setTimeout(() => {
    seekTip.value = '';
    seekTipTimer = null;
  }, hideDelayMs);
};

// 键盘快捷键监听
const handleKeyDown = (e: KeyboardEvent) => {
  const target = e.target as HTMLElement;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
    return;
  }

  if (!instance) return;

  switch (e.key) {
    case ' ':
    case 'MediaPlayPause':
    case 'MediaPlay':
    case 'MediaPause':
      e.preventDefault();
      instance.toggle();
      break;
    case 'ArrowLeft':
      if (!props.isLive) {
        e.preventDefault();
        instance.seek = Math.max(0, instance.currentTime - 15);
        showSeekTip('backward', 15);
      }
      break;
    case 'ArrowRight':
      if (!props.isLive) {
        e.preventDefault();
        instance.seek = Math.min(instance.duration, instance.currentTime + 15);
        showSeekTip('forward', 15);
      }
      break;
    case 'ArrowUp':
      e.preventDefault();
      instance.volume = Math.min(1, instance.volume + 0.1);
      break;
    case 'ArrowDown':
      e.preventDefault();
      instance.volume = Math.max(0, instance.volume - 0.1);
      break;
    case 'f':
    case 'F':
      e.preventDefault();
      instance.fullscreen = !instance.fullscreen;
      break;
    case 'Escape':
      if (instance.fullscreen) {
        instance.fullscreen = false;
      } else {
        emit('close');
      }
      break;
  }
};

watch([() => props.videoUrl, () => props.currentLineIdx], ([newUrl]) => {
  if (newUrl) {
    initPlayer(newUrl as string);
  } else {
    destroyPlayer();
  }
});

// 触摸手势：水平滑动快进/快退 (仅非直播模式)
let touchStartX = 0;
let touchStartY = 0;
let touchStartTime = 0;
let isSeeking = false;
let pendingSeekTime: number | null = null;

const handleTouchStart = (e: TouchEvent) => {
  if (props.isLive || !instance) return;
  const touch = e.touches[0];
  if (!touch) return;
  touchStartX = touch.clientX;
  touchStartY = touch.clientY;
  touchStartTime = Number.isFinite(instance.currentTime) ? instance.currentTime : 0;
  isSeeking = false;
  pendingSeekTime = null;
};

const handleTouchMove = (e: TouchEvent) => {
  if (props.isLive || !instance) return;
  const touch = e.touches[0];
  if (!touch) return;
  const dx = touch.clientX - touchStartX;
  const dy = touch.clientY - touchStartY;

  // 只处理水平滑动（偏移量大于垂直方向的 2 倍）
  if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy) * 2) {
    isSeeking = true;
    // 每 150px 滑动对应 15 秒
    const seekDelta = (dx / 150) * 15;
    const duration = Number.isFinite(instance.duration) ? instance.duration : 0;
    const targetTime = Math.max(0, Math.min(duration, touchStartTime + seekDelta));
    pendingSeekTime = targetTime;

    showSeekTip(
      seekDelta > 0 ? 'forward' : 'backward',
      Math.abs(Math.round(seekDelta)),
      targetTime,
      2000,
    );
  }
};

const handleTouchEnd = () => {
  if (props.isLive || !instance || !isSeeking) {
    isSeeking = false;
    pendingSeekTime = null;
    return;
  }
  if (pendingSeekTime !== null) {
    instance.seek = pendingSeekTime;
  }
  isSeeking = false;
  pendingSeekTime = null;
};

onMounted(() => {
  if (props.videoUrl) {
    initPlayer(props.videoUrl);
  }
  window.addEventListener('keydown', handleKeyDown);
  // 播放器触摸手势
  if (artRef.value) {
    artRef.value.addEventListener('touchstart', handleTouchStart, { passive: true });
    artRef.value.addEventListener('touchmove', handleTouchMove, { passive: true });
    artRef.value.addEventListener('touchend', handleTouchEnd, { passive: true });
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleKeyDown);
  if (artRef.value) {
    artRef.value.removeEventListener('touchstart', handleTouchStart);
    artRef.value.removeEventListener('touchmove', handleTouchMove);
    artRef.value.removeEventListener('touchend', handleTouchEnd);
  }
  destroyPlayer();
  // 切台时 PlayerView 会重建：若仍处于应用内全屏，不要提前恢复系统栏/方向
  if (!isAppFullscreen() && !(typeof document !== 'undefined' && document.fullscreenElement)) {
    setImmersive(false);
    unlockOrientation();
  }
});
</script>

<style scoped>
.player-container {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: #000;
  border-radius: var(--radius-md);
  overflow: hidden;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.8);
  border: 1px solid var(--border-color);
  position: relative;
}

.player-header {
  height: 48px;
  background: rgba(20, 20, 20, 0.95);
  padding: 0 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--border-color);
  z-index: 10;
}

@media screen and (max-width: 768px) {
  :deep([data-name="volume"]) {
    display: none !important;
  }
  :deep([data-name="time"]) {
    margin: 0 5px !important;
  }
}

.left-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.right-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.shortcut-tip {
  font-size: 11px;
  color: var(--text-muted);
  background: rgba(255, 255, 255, 0.05);
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid var(--border-color);
  cursor: help;
}

.back-btn {
  background: rgba(200, 147, 60, 0.2);
  color: #e0bc7a;
  border: 1px solid rgba(200, 147, 60, 0.4);
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
}

.back-btn:hover {
  background: var(--accent-primary);
  color: #141414;
}

.playing-info {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
}

.playing-dot {
  width: 8px;
  height: 8px;
  background-color: #22c55e;
  border-radius: 50%;
  box-shadow: 0 0 10px #22c55e;
  animation: pulse 2s infinite;
}

@keyframes pulse {
  0% { transform: scale(0.95); opacity: 0.8; }
  50% { transform: scale(1.2); opacity: 1; }
  100% { transform: scale(0.95); opacity: 0.8; }
}

.playing-title {
  font-weight: 600;
  color: var(--text-main);
}

.playing-ep {
  color: var(--accent-primary);
  font-weight: 500;
}

.source-badge {
  font-size: 11px;
  background: rgba(200, 147, 60, 0.25);
  color: #f0dfc2;
  border: 1px solid rgba(200, 147, 60, 0.4);
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 600;
}

.quality-badge {
  font-size: 10px;
  padding: 2px 8px;
  border-radius: 4px;
  font-weight: 600;
}

.badge-fhd {
  background: rgba(34, 197, 94, 0.2);
  color: #4ade80;
  border: 1px solid rgba(34, 197, 94, 0.4);
}

.badge-hd {
  background: rgba(200, 147, 60, 0.2);
  color: #d6a54c;
  border: 1px solid rgba(200, 147, 60, 0.4);
}

.badge-sd {
  background: rgba(245, 158, 11, 0.2);
  color: #fbbf24;
  border: 1px solid rgba(245, 158, 11, 0.4);
}

.badge-loading {
  background: rgba(255, 255, 255, 0.08);
  color: var(--text-muted);
  border: 1px solid var(--border-color);
}

.close-btn {
  background: transparent;
  color: var(--text-muted);
  font-size: 16px;
  padding: 4px 8px;
  border-radius: 4px;
  cursor: pointer;
}

.close-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ef4444;
}

.player-body {
  flex: 1;
  width: 100%;
  height: calc(100% - 48px);
  position: relative;
}

.artplayer-app {
  width: 100%;
  height: 100%;
}


.cast-layer-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  background: rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
  padding: 6px 12px;
  border-radius: 20px;
  border: 1px solid rgba(255,255,255,0.1);
  color: #fff;
  cursor: pointer;
  transition: all 0.2s;
  pointer-events: auto;
}

.cast-layer-btn:hover {
  background: rgba(200, 147, 60, 0.7);
  border-color: rgba(200, 147, 60, 1);
}

.cast-layer-btn .cast-icon {
  font-size: 16px;
}

.cast-layer-btn .cast-text {
  font-size: 13px;
  font-weight: 600;
}

@media (max-width: 900px) {
  .player-header {
    display: none !important;
  }
}

/* 直播窗口内（.iptv-player-frame）：用绝对定位铺满父容器，
   不再依赖“父容器高度 -> height:100%”的百分比链。
   华为平板等旧版 Android WebView 在父容器高度来自 aspect-ratio 时会把
   这条链算成 0，导致直播只有声音没有画面。点播区域（.player-left）不在此列。 */
.iptv-player-frame .player-container {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  height: auto;
  border: none;
  border-radius: 0;
  box-shadow: none;
}

.player-error-mask {
  position: absolute;
  inset: 0;
  z-index: 50;
  background: rgba(0, 0, 0, 0.85);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
}

.error-box {
  padding: 24px 32px;
  border-radius: var(--radius-md);
  text-align: center;
  max-width: 400px;
}

.error-icon {
  font-size: 36px;
  margin-bottom: 12px;
}

.error-msg {
  font-size: 14px;
  color: #e6e9f0;
  margin-bottom: 16px;
  line-height: 1.5;
}

.retry-btn {
  background: var(--accent-gradient);
  color: #141414;
  padding: 8px 18px;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.codec-switch-btn {
  display: block;
  margin: 0 auto 8px;
}

.dismiss-btn {
  display: block;
  margin: 0 auto 14px;
  padding: 4px 10px;
  background: transparent;
  border: none;
  color: var(--text-muted);
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.resume-tip-banner {
  position: absolute;
  top: 16px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 60;
  background: rgba(200, 147, 60, 0.95);
  color: #141414;
  padding: 8px 20px;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 600;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(8px);
  animation: slideDown 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes slideDown {
  from { transform: translate(-50%, -20px); opacity: 0; }
  to { transform: translate(-50%, 0); opacity: 1; }
}

.live-dot {
  background: #ef4444 !important;
  box-shadow: 0 0 10px #ef4444 !important;
  animation: pulseLive 1.5s infinite;
}

@keyframes pulseLive {
  0% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.3); opacity: 0.6; }
  100% { transform: scale(1); opacity: 1; }
}

.live-tag {
  background: rgba(239, 68, 68, 0.2);
  color: #f87171;
  border: 1px solid rgba(239, 68, 68, 0.4);
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 11px;
  font-weight: 700;
  margin-left: 6px;
}

.refresh-live-btn {
  background: rgba(200, 147, 60, 0.2);
  color: #e0bc7a;
  border: 1px solid rgba(200, 147, 60, 0.4);
  padding: 4px 12px;
  border-radius: 14px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  margin-right: 12px;
  transition: all 0.2s;
}

.refresh-live-btn:hover {
  background: rgba(200, 147, 60, 0.5);
  color: #fff;
  border-color: #d6a54c;
}

.live-refresh-btn {
  background: linear-gradient(135deg, #ef4444, #f59e0b) !important;
}

/* 电视大屏遥控快进/快退浮层 */
.seek-tip-banner {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  background: rgba(20, 20, 20, 0.92);
  border: 1.5px solid rgba(255, 255, 255, 0.2);
  padding: 16px 32px;
  border-radius: 18px;
  display: flex;
  align-items: center;
  gap: 14px;
  color: #fff;
  font-size: 20px;
  font-weight: 700;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.85);
  z-index: 99;
  pointer-events: none;
  backdrop-filter: blur(16px);
}

.seek-icon {
  font-size: 26px;
}

@media (max-width: 600px) {
  .seek-tip-banner {
    padding: 10px 18px;
    font-size: 14px;
    gap: 8px;
    border-radius: 12px;
    white-space: nowrap;
  }

  .seek-icon {
    font-size: 18px;
  }
}
</style>
