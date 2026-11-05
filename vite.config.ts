import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import path from 'path';
import { readFileSync } from 'fs';

const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));

// https://vitejs.dev/config/
export default defineConfig({
  base: './', // 设置相对路径，确保 Electron 与 Web 100% 正确加载静态资源
  define: {
    // 构建期注入版本号，设置页与关于信息无需额外请求
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    port: 5173,
    strictPort: false,
    cors: true
  },
  plugins: [
    vue(),
    {
      name: 'universal-proxy',
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const reqUrl = req.originalUrl || req.url || '';
          if (!reqUrl.startsWith('/api/proxy')) {
            return next();
          }

          try {
            let targetUrl: string | null = null;

            if (reqUrl.includes('?url=')) {
              targetUrl = decodeURIComponent(reqUrl.split('?url=')[1]);
            } else if (reqUrl.startsWith('/api/proxy/')) {
              let rest = reqUrl.slice('/api/proxy/'.length);
              if (rest.startsWith('http/')) targetUrl = 'http://' + rest.slice(5);
              else if (rest.startsWith('https/')) targetUrl = 'https://' + rest.slice(6);
              else if (rest.startsWith('http://')) targetUrl = rest;
              else if (rest.startsWith('https://')) targetUrl = rest;
            }

            if (!targetUrl) {
              return next();
            }

            // 彻底解决跨域：手动返回 CORS 头
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS,PUT,DELETE');
            res.setHeader('Access-Control-Allow-Headers', '*');

            // 如果是 OPTIONS 预检请求，直接返回 200
            if (req.method === 'OPTIONS') {
              res.statusCode = 200;
              res.end();
              return;
            }

            // 仅对 hd.rip 强制将 HTTPS 降级为 HTTP，绕过 WAF(Cloudflare) 对 Node fetch 指纹的拦截；
            // 其他公开源（iptv-org 等）保持原协议，避免误伤 https-only 站点
            if (/^https:\/\/(?:[^/]*\.)?hd\.rip(?:\/|$)/i.test(targetUrl)) {
              targetUrl = targetUrl.replace(/^https:/, 'http:');
            }

            const headers: Record<string, string> = {};
            if (req.headers['user-agent']) {
              headers['User-Agent'] = req.headers['user-agent'] as string;
            } else {
              headers['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
            }
            if (req.headers['range']) {
              headers['Range'] = req.headers['range'] as string;
            }

            const response = await fetch(targetUrl, {
              method: req.method,
              headers: headers
            });

            res.statusCode = response.status;
            const contentType = response.headers.get('content-type');
            if (contentType) {
              res.setHeader('Content-Type', contentType);
            }

            const arrayBuffer = await response.arrayBuffer();
            res.end(Buffer.from(arrayBuffer));
          } catch (e: any) {
            console.error('Universal Proxy Error:', e);
            res.statusCode = 500;
            res.end(JSON.stringify({ error: e.message || String(e) }));
          }
        });
      }
    }
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-vue': ['vue'],
          'vendor-player': ['artplayer', 'hls.js'],
        },
      },
    },
  },
});
