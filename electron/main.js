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

// ==================== 本地极速直播流代理服务 ====================
// 解决 Windows Chromium 访问外部 CDN 触发 ERR_CONNECTION_RESET 与 403 跨域阻断问题
let proxyPort = 0;
let proxyServer = null;

/** 使用当前 Chromium 的真实版本 UA（去掉 Electron/应用标识），避免部分 CDN 拦截 */
function getBrowserUserAgent() {
  let ua = '';
  try {
    ua = session.defaultSession.getUserAgent() || '';
  } catch (e) {}
  ua = String(ua)
    .replace(/\s(?:Electron|pc-video-player|NexusPlayer)\/\S+/gi, '')
    .trim();
  return ua || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
}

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

const MAX_STREAM_REDIRECTS = 4;

/** 向目标地址发起代理请求，自动跟随 3xx 跳转（Node 原生不跟随） */
async function pipeUpstream(req, res, targetUrl, redirectsLeft) {
  if (!isSafeProxyTarget(targetUrl)) {
    if (!res.headersSent) res.writeHead(403, { 'Content-Type': 'text/plain' });
    return res.end('Target not allowed');
  }

  const u = new URL(targetUrl);
  const headers = {
    'User-Agent': getBrowserUserAgent(),
    'Accept': '*/*',
    // 防盗链 CDN 通常要求 Referer 与资源自身同源
    'Referer': `${u.protocol}//${u.host}/`
  };
  // 透传 Range，可用性探测只需分片首包，避免下载完整视频分片
  if (req.headers.range) headers['Range'] = req.headers.range;
  if (req.headers['if-range']) headers['If-Range'] = req.headers['if-range'];

  const client = u.protocol === 'https:' ? https : http;
  const agent = u.protocol === 'https:' ? streamAgentHttps : streamAgentHttp;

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

app.whenReady().then(() => {
  // 启动本地直播流加速代理服务
  startLocalStreamProxy();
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

      // 伪装浏览器 User-Agent，防止部分 CDN 屏蔽包含 Electron 标志的请求
      requestHeaders['User-Agent'] = getBrowserUserAgent();
      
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
    const isStreamResource = /\.(m3u8|ts|mp4|m4s|flv|mkv|mp3|aac)(\?|#|$)/i.test(url);
    callback(isStreamResource);
  });

  createWindow();

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', function () {
  if (process.platform !== 'darwin') app.quit();
});
