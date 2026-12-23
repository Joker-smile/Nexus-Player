const { app, BrowserWindow, shell, ipcMain, session } = require('electron');
const path = require('path');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { URL } = require('url');

// 注入 Chromium 底层高保真音频优化开关与 HEVC 硬件解码支持
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'AudioServiceOutOfProcess');
app.commandLine.appendSwitch('force-wave-audio');
// HEVC (H.265) 硬件解码与 GPU 渲染加速关键开关
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');

let mainWindow = null;
// 本地流代理一次性令牌：仅允许渲染进程通过 IPC 获取，防止同机其他程序滥用
const proxyToken = crypto.randomBytes(16).toString('hex');

function createWindow() {
  const iconPath = path.join(__dirname, '../build/icon.ico');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 980,
    minHeight: 640,
    title: 'Nexus Player PC Pro',
    icon: iconPath,
    backgroundColor: '#0b0f19',
    frame: false, // 启用桌面无边框现代窗口
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      devTools: !app.isPackaged,
      backgroundThrottling: false, // 最小化时保持音频/直播不降频
      webSecurity: false, // 允许播放任意第三方 .m3u8 跨域流
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('maximize', () => {
    mainWindow.webContents.send('window-maximized-change', true);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow.webContents.send('window-maximized-change', false);
  });

  // 区分开发模式与打包模式
  const isDev = !app.isPackaged;
  if (isDev) {
    // electron:dev 时优先连接 Vite；若开发服务器未启动则回退到已构建产物
    mainWindow.loadURL('http://localhost:5173').catch(() => {
      mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
    });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // 拦截外链并在系统默认浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https:') || url.startsWith('http:')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });
}

// 注册安全 IPC 通信响应
ipcMain.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-maximize', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
  }
});

ipcMain.on('window-close', () => {
  if (mainWindow) mainWindow.close();
});

ipcMain.handle('window-toggle-always-on-top', () => {
  if (mainWindow) {
    const isTop = mainWindow.isAlwaysOnTop();
    mainWindow.setAlwaysOnTop(!isTop);
    return !isTop;
  }
  return false;
});

ipcMain.handle('window-is-maximized', () => {
  return mainWindow ? mainWindow.isMaximized() : false;
});

// ==================== hd.rip 直播源代理与鉴权模块 ====================
// Cloudflare 会对 Node https / OkHttp 等非浏览器请求返回 403 JS Challenge。
// 这里使用独立持久化会话（persist:hdrip）的 Chromium 窗口完成验证，再复用该会话的
// Chromium 网络栈请求接口与 Cookie；隐藏窗口 9 秒内未自动通过时弹出可见窗口让用户
// 完成交互式验证，无需改动 hd.rip 的 Cloudflare 配置。
const HDRIP_ORIGIN = 'https://hd.rip';
const HDRIP_PARTITION = 'persist:hdrip';
const HDRIP_HIDDEN_TIMEOUT_MS = 9000;
const HDRIP_VISIBLE_TIMEOUT_MS = 180000;
const HDRIP_CHALLENGE_PATTERN = /just a moment|请稍候|attention required|verify you are human|checking your browser|正在验证|验证您是人类|确认您是真人|安全验证|challenge-platform|__cf_chl/i;
const HDRIP_BLOCKED_PATTERN = /you have been blocked|error 1020|access denied|sorry, you have been blocked|已被阻止|访问被拒绝|访问被阻断/i;

let hdripSessionUserAgent = '';
let hdripSessionCookie = '';
let hdripSessionInitialized = false;
let hdripVerifyPromise = null;
let hdripVerifyWindow = null;
let hdripVerifyWantsPrompt = false;

/** 使用当前 Chromium 的真实版本 UA（去掉 Electron/应用标识），避免 UA 与 TLS/Client Hints 不一致 */
function getHdripUserAgent() {
  if (hdripSessionUserAgent) return hdripSessionUserAgent;
  let ua = '';
  try {
    ua = session.defaultSession.getUserAgent() || '';
  } catch (e) {}
  ua = String(ua)
    .replace(/\s(?:Electron|pc-video-player|NexusPlayer)\/\S+/gi, '')
    .trim();
  hdripSessionUserAgent = ua || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
  return hdripSessionUserAgent;
}

// 限流保护：hd.rip 对高频请求 play.php 的 IP 会返回 200 + 全零假签名（s=000...），
// 播放必然 403。触发后进入冷却期，冷却期内不再请求 hd.rip API，避免封禁延长。
const HDRIP_COOLDOWN_MS = 120000;
let hdripCooldownUntil = 0;
function hdripThrottled() {
  return Date.now() < hdripCooldownUntil;
}
function hdripMarkThrottled() {
  hdripCooldownUntil = Date.now() + HDRIP_COOLDOWN_MS;
}
/** 识别频控响应：429 / {"error":"too_many_requests"} / 全零假签名直链 */
function hdripIsThrottledPayload(statusCode, data) {
  if (statusCode === 429) return true;
  try {
    const json = JSON.parse(data);
    if (json && json.error === 'too_many_requests') return true;
    if (json && json.url && /[?&]s=0{16,}/.test(json.url)) return true;
  } catch (e) {}
  return false;
}

function hdripIsChallengeText(text) {
  return HDRIP_CHALLENGE_PATTERN.test(String(text || ''));
}

function hdripIsBlockedText(text) {
  return HDRIP_BLOCKED_PATTERN.test(String(text || ''));
}

/** 识别 Cloudflare 403/503 验证页（而非业务 JSON） */
function hdripIsChallengeResponse(res) {
  if (!res) return false;
  if (res.challenge) return true;
  const headers = res.headers;
  const getHeader = (name) => {
    if (!headers) return '';
    if (typeof headers.get === 'function') return headers.get(name) || '';
    return headers[name] || headers[name.toLowerCase()] || '';
  };
  const mitigated = String(getHeader('cf-mitigated')).toLowerCase();
  const contentType = String(getHeader('content-type')).toLowerCase();
  const dataText = String(res.data || '');
  if (hdripIsBlockedText(dataText)) return false;
  if (mitigated.includes('challenge')) return true;
  if (res.statusCode === 403 || res.statusCode === 503) {
    if (contentType.includes('text/html') && res.statusCode === 403) return true;
    if (hdripIsChallengeText(dataText)) return true;
  }
  return false;
}

function hdripIsBlockedResponse(res) {
  if (!res) return false;
  if (res.statusCode !== 403 && res.statusCode !== 503) return false;
  return hdripIsBlockedText(res.data);
}

function getHdripSession() {
  const ses = session.fromPartition(HDRIP_PARTITION);
  if (!hdripSessionInitialized) {
    hdripSessionInitialized = true;
    ses.setUserAgent(getHdripUserAgent());
    ses.cookies.on('changed', () => {
      void refreshHdripCookieHeader(ses);
    });
  }
  return ses;
}

async function refreshHdripCookieHeader(ses) {
  try {
    const target = ses || getHdripSession();
    const cookies = await target.cookies.get({ url: `${HDRIP_ORIGIN}/` });
    const nowSec = Date.now() / 1000;
    hdripSessionCookie = cookies
      .filter((c) => !c.expirationDate || c.expirationDate > nowSec)
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  } catch (e) {
    console.warn('[hd.rip] 同步会话 Cookie 失败:', e.message);
  }
  return hdripSessionCookie;
}

async function hdripCookieNames(ses) {
  try {
    const cookies = await (ses || getHdripSession()).cookies.get({ url: `${HDRIP_ORIGIN}/` });
    const nowSec = Date.now() / 1000;
    return new Set(
      cookies
        .filter((c) => !c.expirationDate || c.expirationDate > nowSec)
        .map((c) => c.name)
    );
  } catch (e) {
    return new Set();
  }
}

async function clearHdripAuthCookies(ses) {
  const target = ses || getHdripSession();
  for (const name of ['cf_clearance', 'hdrip_s']) {
    try {
      await target.cookies.remove(`${HDRIP_ORIGIN}/`, name);
    } catch (e) {}
  }
  await refreshHdripCookieHeader(target);
}

function hdripReadPageState(win) {
  return win.webContents.executeJavaScript(`(function(){
    try {
      var bodyText = (document.body && document.body.innerText) || '';
      return {
        title: document.title || '',
        text: bodyText.slice(0, 400),
        href: location.href || '',
        ready: document.readyState || ''
      };
    } catch (e) {
      return { title: '', text: '', href: '', ready: '' };
    }
  })()`).catch(() => ({ title: '', text: '', href: '', ready: '' }));
}

function hdripIsVerificationPassed(state, cookieNames) {
  if (!state || state.ready !== 'complete') return false;
  if (!/^https:\/\/hd\.rip(?:\/|$)/i.test(state.href || '')) return false;
  const combined = `${state.title || ''} ${state.text || ''} ${state.href || ''}`;
  if (hdripIsChallengeText(combined)) return false;
  return cookieNames.has('hdrip_s');
}

/** 使用隐藏/弹出 Chromium 窗口完成 Cloudflare 验证 */
function runHdripVerification(prompt) {
  return new Promise((resolve) => {
    const ses = getHdripSession();
    let settled = false;
    let hiddenPhase = true;
    let visibleAt = 0;
    let pollTimer = null;
    const startedAt = Date.now();
    hdripVerifyWantsPrompt = Boolean(prompt);

    const finish = async (success, error) => {
      if (settled) return;
      settled = true;
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (win && !win.isDestroyed()) {
        try {
          win.destroy();
        } catch (e) {}
      }
      if (hdripVerifyWindow === win) hdripVerifyWindow = null;
      hdripVerifyWantsPrompt = false;
      await refreshHdripCookieHeader(ses);
      resolve({ success, error });
    };

    const win = new BrowserWindow({
      width: 560,
      height: 760,
      title: 'hd.rip 安全验证',
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#0b0f19',
      webPreferences: {
        partition: HDRIP_PARTITION,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false
      }
    });
    hdripVerifyWindow = win;

    win.on('closed', () => {
      if (hdripVerifyWindow === win) hdripVerifyWindow = null;
      if (!settled) void finish(false, 'hd.rip 安全验证窗口已关闭');
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url) && !/^https?:\/\/(?:[^/]+\.)?hd\.rip(?:\/|$)/i.test(url)) {
        shell.openExternal(url);
      }
      return { action: 'deny' };
    });

    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame && errorCode !== -3 && !settled) {
        console.warn('[hd.rip] 验证页加载失败:', errorCode, errorDescription, validatedURL);
      }
    });

    const showPromptWindow = () => {
      if (!hiddenPhase || settled) return;
      hiddenPhase = false;
      visibleAt = Date.now();
      try {
        win.setAlwaysOnTop(true);
        win.show();
        win.focus();
        win.moveTop();
        win.setAlwaysOnTop(false);
      } catch (e) {}
    };

    const check = async () => {
      if (settled || win.isDestroyed()) return;
      if (hiddenPhase) {
        const state = await hdripReadPageState(win);
        const combined = `${state.title || ''} ${state.text || ''} ${state.href || ''}`;
        if (hdripIsBlockedText(combined)) {
          await finish(false, 'hd.rip 上游风控拦截（IP 可能被临时限制），请稍后重试');
          return;
        }
        const names = await hdripCookieNames(ses);
        if (hdripIsVerificationPassed(state, names)) {
          await finish(true);
          return;
        }
        if (Date.now() - startedAt >= HDRIP_HIDDEN_TIMEOUT_MS) {
          const canPrompt = Boolean(prompt) || hdripVerifyWantsPrompt;
          if (canPrompt) {
            showPromptWindow();
          } else {
            await finish(false, '需要完成 hd.rip 安全验证');
            return;
          }
        }
      } else {
        const state = await hdripReadPageState(win);
        const combined = `${state.title || ''} ${state.text || ''} ${state.href || ''}`;
        if (hdripIsBlockedText(combined)) {
          await finish(false, 'hd.rip 上游风控拦截（IP 可能被临时限制），请稍后重试');
          return;
        }
        const names = await hdripCookieNames(ses);
        if (hdripIsVerificationPassed(state, names)) {
          await finish(true);
          return;
        }
        if (Date.now() - visibleAt >= HDRIP_VISIBLE_TIMEOUT_MS) {
          await finish(false, 'hd.rip 安全验证超时');
          return;
        }
      }
    };

    pollTimer = setInterval(() => {
      void check();
    }, 500);

    win.loadURL(`${HDRIP_ORIGIN}/`).catch((e) => {
      if (!settled) void finish(false, e.message || '无法打开 hd.rip 验证页面');
    });
  });
}

/**
 * 确保存在可用的 hd.rip 浏览器会话。
 * prompt=true 时，隐藏窗口未自动通过会弹出可见验证窗口等待用户完成。
 */
async function hdripEnsureVerified(options = {}) {
  const { prompt = true, force = false } = options;
  const ses = getHdripSession();
  await refreshHdripCookieHeader(ses);
  if (!force) {
    const names = await hdripCookieNames(ses);
    if (names.has('hdrip_s')) return { success: true };
  }
  if (hdripVerifyPromise) {
    if (prompt) hdripVerifyWantsPrompt = true;
    return hdripVerifyPromise;
  }
  if (force) await clearHdripAuthCookies(ses);
  hdripVerifyPromise = runHdripVerification(prompt).finally(() => {
    hdripVerifyPromise = null;
  });
  return hdripVerifyPromise;
}

/** 走 hd.rip 独立持久化会话的 Chromium 网络栈，自动携带 cf_clearance / hdrip_s */
async function hdripRequest(pathUrl, timeoutMs = 15000) {
  const fullUrl = pathUrl.startsWith('http') ? pathUrl : `${HDRIP_ORIGIN}${pathUrl}`;
  const ses = getHdripSession();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await refreshHdripCookieHeader(ses);
    const res = await ses.fetch(fullUrl, {
      method: 'GET',
      headers: {
        'Referer': `${HDRIP_ORIGIN}/`,
        'Accept': 'application/json, text/plain, */*',
        'Cache-Control': 'no-cache'
      },
      credentials: 'include',
      signal: controller.signal
    });
    const data = await res.text();
    await refreshHdripCookieHeader(ses);
    return {
      statusCode: res.status,
      data,
      headers: res.headers
    };
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('hd.rip 请求超时');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** API 请求包装：遇到 Cloudflare 拦截时强制刷新会话并只重试一次 */
async function hdripApiRequest(pathUrl, options = {}) {
  const { prompt = true } = options;
  const pre = await hdripEnsureVerified({ prompt, force: false });
  if (!pre.success) {
    return {
      statusCode: 403,
      data: '',
      challenge: true,
      verifyError: pre.error || 'hd.rip 安全验证未完成'
    };
  }
  let res = await hdripRequest(pathUrl);
  if (hdripIsChallengeResponse(res)) {
    console.warn('[hd.rip] 接口触发 Cloudflare 验证，刷新浏览器会话后重试');
    const verified = await hdripEnsureVerified({ prompt, force: true });
    if (!verified.success) {
      return { ...res, challenge: true, verifyError: verified.error || 'hd.rip 安全验证未通过' };
    }
    res = await hdripRequest(pathUrl);
  }
  return res;
}

ipcMain.handle('hdrip-init', async () => {
  try {
    const verified = await hdripEnsureVerified({ prompt: false, force: false });
    return {
      success: verified.success,
      verified: verified.success,
      needsVerification: !verified.success,
      cookie: hdripSessionCookie,
      error: verified.error
    };
  } catch (e) {
    console.error('[hd.rip] 初始化会话失败:', e);
    return { success: false, error: e.message };
  }
});

ipcMain.handle('hdrip-get-channels', async () => {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await hdripApiRequest(`${HDRIP_ORIGIN}/api/config.php`, { prompt: true });
      if (res.verifyError) {
        console.warn('[hd.rip] 获取频道列表前安全验证失败:', res.verifyError);
        if (hdripIsBlockedText(res.verifyError)) {
          return { success: false, blocked: true, error: res.verifyError };
        }
        return { success: false, challenge: true, needsVerification: true, error: res.verifyError };
      }
      if (hdripIsThrottledPayload(res.statusCode, res.data)) {
        hdripMarkThrottled();
        console.warn('[hd.rip] 频道列表请求触发频控，进入冷却');
        return { success: false, throttled: true, error: 'hd.rip 限流冷却中' };
      }
      if (hdripIsBlockedResponse(res)) {
        console.warn('[hd.rip] 频道列表被上游风控拦截');
        return { success: false, blocked: true, error: 'hd.rip 上游风控拦截（可能触发限流/封禁），请稍后重试' };
      }
      if (hdripIsChallengeResponse(res)) {
        console.warn('[hd.rip] 频道列表仍被 Cloudflare 拦截');
        return { success: false, challenge: true, needsVerification: true, error: 'hd.rip 安全验证未通过，请稍后重试' };
      }
      let json = null;
      try {
        json = JSON.parse(res.data);
      } catch (e) {}
      if (json && Array.isArray(json.channels) && json.channels.length > 0) {
        return { success: true, channels: json.channels };
      }
      console.warn(`[hd.rip] 获取频道列表响应异常 (尝试 ${attempt}/2):`, res.statusCode, String(res.data || '').slice(0, 120));
      if (attempt < 2) await new Promise(r => setTimeout(r, 300));
    } catch (e) {
      console.warn(`[hd.rip] 获取频道列表失败 (尝试 ${attempt}/2):`, e.message);
      if (attempt === 2) return { success: false, error: e.message };
      await new Promise(r => setTimeout(r, 300));
    }
  }
  return { success: false, error: '获取频道列表失败' };
});

// ==================== 本地极速直播流代理服务 ====================
// 解决 Windows Chromium 访问外部 CDN 触发 ERR_CONNECTION_RESET 与 403 跨域阻断问题
let proxyPort = 0;
let proxyServer = null;

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '0.0.0.0' || host === '::1' || host === '::') return true;
  // 纯数字 / 十六进制形式（2130706433、0x7f000001）可能绕过 IPv4 点分检测
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true;

  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  // 禁止 IPv6 字面量，避免 SSRF 探测内网
  if (host.includes(':')) return true;
  return false;
}

function isSafeProxyTarget(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    return !isPrivateHost(u.hostname);
  } catch (e) {
    return false;
  }
}

// 本地代理的 keep-alive 连接池：点播动辄数百个分片，复用连接省去每个分片的 TCP/TLS 握手
const streamAgentHttp = new http.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 16 });
const streamAgentHttps = new https.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 16 });
// 公开 IPTV 源大量存在证书过期/域名不匹配，非 hd.rip 主机放宽校验；
// 访问 hd.rip 仍使用严格校验的 streamAgentHttps，避免会话 Cookie 遭中间人窃取。
const streamAgentHttpsInsecure = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 30000,
  maxSockets: 16,
  rejectUnauthorized: false
});

const MAX_STREAM_REDIRECTS = 4;

/** 向目标地址发起代理请求，自动跟随 3xx 跳转（Node 原生不跟随） */
async function pipeUpstream(req, res, targetUrl, redirectsLeft) {
  if (!isSafeProxyTarget(targetUrl)) {
    if (!res.headersSent) res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('Target not allowed');
  }

  const u = new URL(targetUrl);
  const isHdripHost = /(^|\.)hd\.rip$/i.test(u.hostname);
  const headers = {
    'User-Agent': isHdripHost
      ? getHdripUserAgent()
      : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    'Accept': '*/*',
    // 防盗链 CDN 通常要求 Referer 与资源自身同源；hd.rip 直链固定为其站点
    'Referer': isHdripHost ? 'https://hd.rip/' : `${u.protocol}//${u.host}/`
  };
  // 透传 Range，可用性探测只需分片首包，避免下载完整视频分片
  if (req.headers.range) headers['Range'] = req.headers.range;
  if (req.headers['if-range']) headers['If-Range'] = req.headers['if-range'];
  if (isHdripHost) {
    // 每次从独立会话实时读取完整 Cookie（含 cf_clearance / hdrip_s），而不是只缓存 hdrip_s
    const cookie = await refreshHdripCookieHeader(getHdripSession());
    if (cookie) headers['Cookie'] = cookie;
  }

  const client = u.protocol === 'https:' ? https : http;
  const agent = u.protocol === 'https:'
    ? (isHdripHost ? streamAgentHttps : streamAgentHttpsInsecure)
    : streamAgentHttp;

  const proxyReq = client.request({
    hostname: u.hostname,
    port: u.port || (u.protocol === 'https:' ? 443 : 80),
    path: u.pathname + u.search,
    method: req.method,
    headers,
    timeout: 15000,
    agent
  }, (remoteRes) => {
    const status = remoteRes.statusCode || 502;

    // 跟随重定向：iptv-org 等公开源大量使用 301/302，直接透传会让
    // Hls.js 跳去外部域并因缺少 CORS 头而卡死
    if (status >= 300 && status < 400 && remoteRes.headers.location) {
      remoteRes.resume();
      if (redirectsLeft <= 0) {
        if (!res.headersSent) res.writeHead(508, { 'Content-Type': 'text/plain' });
        return res.end('Too many redirects');
      }
      let nextUrl;
      try {
        nextUrl = new URL(remoteRes.headers.location, targetUrl).toString();
      } catch (e) {
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
        return res.end('Bad redirect location');
      }
      void pipeUpstream(req, res, nextUrl, redirectsLeft - 1).catch((err) => {
        console.warn('[StreamProxy] 重定向代理异常:', err.message);
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
        if (!res.writableEnded) res.end('Proxy error');
      });
      return;
    }

    const contentType = String(remoteRes.headers['content-type'] || '').toLowerCase();
    const isM3u8 = targetUrl.includes('.m3u8') || contentType.includes('mpegurl');

    if (isM3u8 && status === 200) {
      let body = '';
      remoteRes.setEncoding('utf8');
      remoteRes.on('data', chunk => body += chunk);
      remoteRes.on('end', () => {
        const query = u.search;
        const wrapSubUrl = (rawRef) => {
          let resolved = rawRef;
          try {
            resolved = new URL(rawRef, targetUrl).toString();
          } catch (e) {}
          if (query && !resolved.includes('?')) {
            resolved += query;
          }
          return `http://127.0.0.1:${proxyPort}/live?url=${encodeURIComponent(resolved)}&token=${proxyToken}`;
        };

        const rewritten = body.split('\n').map(line => {
          const trimmed = line.trim();
          if (!trimmed) return line;
          if (trimmed.startsWith('#')) {
            return line.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="${wrapSubUrl(uri)}"`);
          }
          return wrapSubUrl(trimmed);
        }).join('\n');

        if (!res.writableEnded) {
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl',
            'Content-Length': Buffer.byteLength(rewritten),
            'Access-Control-Allow-Origin': '*'
          });
          res.end(rewritten);
        }
      });
    } else {
      // 直接透传音视频分片二进制流
      const respHeaders = { ...remoteRes.headers, 'access-control-allow-origin': '*' };
      res.writeHead(status, respHeaders);
      // 客户端提前断开（如探测只读首包）时释放上游连接
      res.on('close', () => {
        if (!remoteRes.complete) remoteRes.destroy();
      });
      remoteRes.pipe(res);
    }
  });

  proxyReq.on('error', (err) => {
    console.warn('[StreamProxy] 代理请求异常:', err.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
    }
    if (!res.writableEnded) {
      res.end('Proxy error: ' + err.message);
    }
  });

  proxyReq.on('timeout', () => {
    proxyReq.destroy();
    if (!res.headersSent) {
      res.writeHead(504, { 'Content-Type': 'text/plain' });
    }
    if (!res.writableEnded) {
      res.end('Proxy timeout');
    }
  });

  // 首个请求透传客户端请求体；重定向后的新请求没有请求体
  if (redirectsLeft === MAX_STREAM_REDIRECTS) {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
}

function startLocalStreamProxy() {
  if (proxyServer) return;
  proxyServer = http.createServer((req, res) => {
    // 跨域全放行，允许本地 Chromium 无阻碍请求
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', '*');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    try {
      const parsedReqUrl = new URL(req.url, `http://127.0.0.1:${proxyPort}`);
      if (parsedReqUrl.searchParams.get('token') !== proxyToken) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        return res.end('Forbidden');
      }

      const targetUrl = parsedReqUrl.searchParams.get('url');
      if (!targetUrl) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        return res.end('Missing url parameter');
      }

      void pipeUpstream(req, res, targetUrl, MAX_STREAM_REDIRECTS).catch((err) => {
        console.warn('[StreamProxy] 代理异常:', err.message);
        if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
        if (!res.writableEnded) res.end('Proxy error');
      });
    } catch (e) {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
      }
      res.end('Internal error: ' + e.message);
    }
  });

  proxyServer.listen(0, '127.0.0.1', () => {
    proxyPort = proxyServer.address().port;
    console.log(`[StreamProxy] 本地极速直播流代理已启动: http://127.0.0.1:${proxyPort}`);
  });
}

function buildProxyUrl(rawUrl) {
  if (!rawUrl || !proxyPort) return rawUrl;
  if (rawUrl.includes('127.0.0.1:')) return rawUrl;
  if (!isSafeProxyTarget(rawUrl)) return rawUrl;
  return `http://127.0.0.1:${proxyPort}/live?url=${encodeURIComponent(rawUrl)}&token=${proxyToken}`;
}

// 直播直链代理（直播链路使用）
ipcMain.handle('hdrip-proxy-url', (_event, rawUrl) => buildProxyUrl(rawUrl));
// 通用视频流代理接口（点播 m3u8/ts 复用同一本地代理，绕开 WebView 直连 CDN 的 RESET/403）
ipcMain.handle('stream-proxy-url', (_event, rawUrl) => buildProxyUrl(rawUrl));

// 允许打开项目 Release 页面（私有仓库需登录态，不暴露 token）
ipcMain.handle('open-external', (_event, url) => {
  try {
    const parsed = new URL(String(url));
    const allowed = parsed.protocol === 'https:' && (
      parsed.hostname === 'github.com' ||
      parsed.hostname === 'objects.githubusercontent.com'
    );
    if (!allowed) return { success: false, error: 'URL not allowed' };
    shell.openExternal(parsed.toString());
    return { success: true };
  } catch (e) {
    return { success: false, error: String(e) };
  }
});

ipcMain.handle('hdrip-get-stream', async (_event, channelId) => {
  // 冷却期内直接快速失败，不再打 API（渲染层会走缓存/备用源容灾）
  if (hdripThrottled()) {
    return { success: false, throttled: true, error: 'hd.rip 限流冷却中，请稍后再试' };
  }
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await hdripApiRequest(`${HDRIP_ORIGIN}/api/play.php?id=${encodeURIComponent(channelId)}`, { prompt: true });
      if (res.verifyError) {
        console.warn(`[hd.rip] 频道 ${channelId} 安全验证失败:`, res.verifyError);
        if (hdripIsBlockedText(res.verifyError)) {
          return { success: false, blocked: true, error: res.verifyError };
        }
        return { success: false, challenge: true, needsVerification: true, error: res.verifyError };
      }

      // 频控假签名：立即冷却并返回，不重试（重试只会加重封禁）
      if (hdripIsThrottledPayload(res.statusCode, res.data)) {
        hdripMarkThrottled();
        console.warn(`[hd.rip] 触发频控（频道 ${channelId}），进入 ${HDRIP_COOLDOWN_MS / 1000}s 冷却`);
        return { success: false, throttled: true, error: 'hd.rip 限流冷却中，请稍后再试' };
      }
      if (hdripIsBlockedResponse(res)) {
        console.warn(`[hd.rip] 频道 ${channelId} 被上游风控拦截`);
        return { success: false, blocked: true, error: 'hd.rip 上游风控拦截（可能触发限流/封禁），请稍后重试' };
      }
      if (hdripIsChallengeResponse(res)) {
        console.warn(`[hd.rip] 频道 ${channelId} 仍被 Cloudflare 拦截`);
        return { success: false, challenge: true, needsVerification: true, error: 'hd.rip 安全验证未通过，请稍后重试' };
      }

      let json = null;
      try {
        json = JSON.parse(res.data);
      } catch (e) {}

      // 如果返回了包含 url 的有效直链数据
      if (json && json.url) {
        const proxiedUrl = (proxyPort && isSafeProxyTarget(json.url))
          ? `http://127.0.0.1:${proxyPort}/live?url=${encodeURIComponent(json.url)}&token=${proxyToken}`
          : json.url;
        return {
          success: true,
          data: {
            ...json,
            rawUrl: json.url,
            url: proxiedUrl
          }
        };
      }

      console.warn(`[hd.rip] 频道 ${channelId} 直链未就绪 (尝试 ${attempt}/2):`, res.statusCode, String(res.data || '').slice(0, 120));
      if (attempt < 2) await new Promise(r => setTimeout(r, 300));
    } catch (e) {
      console.warn(`[hd.rip] 频道 ${channelId} 请求异常 (尝试 ${attempt}/2):`, e.message);
      if (attempt === 2) {
        return { success: false, error: e.message };
      }
      await new Promise(r => setTimeout(r, 300));
    }
  }
  return { success: false, error: '获取频道直链失败，请重试' };
});

app.whenReady().then(() => {
  // 初始化 hd.rip 独立持久化会话并同步已有 Cookie
  const hdripSes = getHdripSession();
  void refreshHdripCookieHeader(hdripSes);
  // 启动本地直播流加速代理服务
  startLocalStreamProxy();
  // 自动保留与补齐 hd.rip 切片防盗链签名参数，杜绝 TS 分片 404
  let lastHdripStreamQuery = '';
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['*://hd.rip/*'] },
    (details, callback) => {
      try {
        if (details.url.includes('/stream/') && details.url.includes('.m3u8') && details.url.includes('?')) {
          lastHdripStreamQuery = details.url.slice(details.url.indexOf('?'));
        } else if (
          details.url.includes('/stream/') &&
          (details.url.endsWith('.ts') || details.url.includes('.ts?') || details.url.endsWith('.m4s')) &&
          !details.url.includes('?') &&
          lastHdripStreamQuery
        ) {
          return callback({ redirectURL: details.url + lastHdripStreamQuery });
        }
      } catch (e) {}
      callback({});
    }
  );

  // 拦截全局 HTTP/HTTPS 请求，伪造/修改 Header 绕过视频 CDN 防盗链
  session.defaultSession.webRequest.onBeforeSendHeaders(
    { urls: ['*://*/*'] },
    (details, callback) => {
      const { requestHeaders } = details;
      
      // 删除会导致跨域失败和触发防盗链的 Origin 字段
      if (requestHeaders['Origin']) delete requestHeaders['Origin'];
      if (requestHeaders['origin']) delete requestHeaders['origin'];

      // 删除本地开发环境的 Referer，部分视频源会阻断包含 localhost 的 Referer
      if (requestHeaders['Referer'] && requestHeaders['Referer'].includes('localhost')) {
        delete requestHeaders['Referer'];
      }
      if (requestHeaders['referer'] && requestHeaders['referer'].includes('localhost')) {
        delete requestHeaders['referer'];
      }

      // 如果是 hd.rip 站内直链，强制补充 Referer；Cookie 由 hd.rip 独立会话负责，不能覆盖
      if (/^https?:\/\/(?:[^/]+\.)?hd\.rip(?:\/|$)/i.test(details.url)) {
        requestHeaders['Referer'] = 'https://hd.rip/';
      }

      // 伪装浏览器 User-Agent，防止部分 CDN 屏蔽包含 Electron 标志的请求
      requestHeaders['User-Agent'] = getHdripUserAgent();
      
      callback({ cancel: false, requestHeaders });
    }
  );

  // 暴力注入响应头，彻底解决由于服务端不配合导致的 CORS 拦截问题
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ['*://*/*'] },
    (details, callback) => {
      const { responseHeaders } = details;
      
      // 强制写入跨域允许头
      if (responseHeaders) {
        responseHeaders['Access-Control-Allow-Origin'] = ['*'];
        responseHeaders['Access-Control-Allow-Methods'] = ['GET, POST, OPTIONS, PUT, DELETE'];
        responseHeaders['Access-Control-Allow-Headers'] = ['*'];
        responseHeaders['Access-Control-Expose-Headers'] = ['*'];
      }
      
      callback({ cancel: false, responseHeaders });
    }
  );

  // 仅对视频流/直播域名放行不受信任证书，避免全局信任所有 HTTPS 站点
  app.on('certificate-error', (event, webContents, url, error, certificate, callback) => {
    event.preventDefault();
    const isHdripHost = /^https:\/\/([^/]+\.)?hd\.rip\//i.test(url);
    const isStreamResource = /\.(m3u8|ts|mp4|m4s|flv|mkv|mp3|aac)(\?|#|$)/i.test(url);
    callback(isHdripHost || isStreamResource);
  });

  createWindow();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
