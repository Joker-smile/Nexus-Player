# 🎬 Nexus Player Pro - 现代全平台全网影视播放器 (Win / Mac / Android)

> **基于 Electron 29 + Vue 3 + Vite + ArtPlayer 5 + HLS.js + Capacitor 构建的高性能全平台桌面与移动端播放器。**

[![Version](https://img.shields.io/badge/version-1.0.4-6366f1.svg)](README.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Android-blue.svg)](README.md)
[![Electron](https://img.shields.io/badge/Electron-29.1.5-9061f9.svg)](README.md)
[![Vue](https://img.shields.io/badge/Vue-3.4-42b883.svg)](README.md)
[![License](https://img.shields.io/badge/license-MIT-green.svg)](README.md)

---

## 🖼️ 界面预览

![视频源配置效果图](assets/settings.png)

![主界面效果图](assets/home.jpg)

![播放界面效果图](assets/player.png)

## 📦 官方 Releases 下载与安装包说明
本项目已全面接入 GitHub Actions CI/CD 流水线，每次更新代码都会自动触发云端构建，并将最新产物推送到 [GitHub Releases 页面](https://github.com/Joker-smile/Nexus-Player/releases)。您可直接前往下载。

| Releases 产物名称 | 运行平台 | 特性说明与使用指南 |
| :--- | :--- | :--- |
| **`NexusPlayer-1.0.4-win-portable.exe`** | **Windows 64位** | **推荐！单文件绿色独立版**。单一 `.exe` 文件，随身 U 盘双击即开即用，纯绿色不写注册表。 |
| **`NexusPlayer-1.0.4-arm64.dmg`** / **`mac.zip`** | **macOS (Mac)** | 苹果 Mac 原生桌面端。因为是开源免签应用，**首次打开如果提示“文件已损坏”或“无法验证开发者”，请在应用图标上按住 `Control` 键并右键选择“打开”即可，或通过终端执行 `sudo xattr -rd com.apple.quarantine /Applications/NexusPlayer.app` 解除限制**。 |
| **`NexusPlayer-1.0.4.apk`** | **Android (安卓)** | **推荐！手机平板专用版本**。支持全局 16:9 横屏/竖屏完美自适应布局，隐藏重复元素，手感顺滑。Release 版本已启用 R8 代码压缩与资源裁剪，体积更小。 |

---

## 🔥 核心特色功能

### 1. ⚙️ 自定义视频源与解析接口配置 (灵活扩充)
- **自由增删节点**：支持在【⚙️ 设置】弹窗中随意添加、编辑、删除或启用/禁用第三方 CMS 采集接口及解析接口 (`parserUrl`)。
- **开箱即用内置源**：默认提供**量子专线 (💎)**、**光速专线 (✨)**、**非凡专线 (⚡)**，一键自由重置为默认初始化设置。
- **数据持久化**：用户配置通过 `SettingsService` 自动保存至 LocalStorage，跨平台随心配置。

### 2. 🌐 全链路 Web 跨域与 WAF 突破 (Universal Proxy & CORS Bypass)
- **WAF 防火墙智能降级**：本地 Vite 代理中间件支持自动将 API 请求从 `https://` 降级为 `http://`，彻底解决 Node.js 18+ 触发 Cloudflare 等防刷 TLS 指纹拦截 (`ECONNRESET` / `500`) 的难题。
- **HLS 视频流全局同源代理**：结合 `Hls.js` 拦截器，自动将 Web 网页端加载的所有 `.m3u8` 索引主文件及 `.ts` 二进制切片转化为本地代理路径 (`/api/proxy/http/...`)，彻底根治浏览器端的 CORS 跨域拦截与播放失败。

### 3. ❤️ 追番 (收藏) 与 🕒 观看记录面板
- **即时响应追番**：在影片详情侧边栏提供 `💖 已追番` / `❤️ 追番` 按钮，集成 Vue 3 响应式依赖，状态毫秒级即时切换。
- **看至百分比**：观看历史自动保存播放进度（如 `已看至 14:20 / 24:00 (75%)`）与上次观影时间。
- **⏩ 断点自动续播**：从追番或历史记录点击剧集，播放器**自动 seek 跳转到上次暂停/观看到的时间点**，并弹出浮层提醒。

### 4. 📱 手机端 16:9 黄金比例自适应 (格局清晰分明)
- **全局自适应布局**：在移动端/手机窄屏下自动切换为**上下单列布局**。
- **隐藏重复页头**：移动端自动隐去内部重复页头，播放器呈现标准的 **16:9 黄金比例**。
- **格局分明**：播放器顶部置顶，选集网格、线路 Tab、简介面板有序错落，绝不重叠挤压，手感顺滑。

### 5. 🪟 原生级无边框桌面交互 (Frameless Desktop UI)
- **精致无边框窗口**：开启 `frame: false`，结合现代 Glassmorphism 毛玻璃渐变设计。
- **自定义桌面标题栏 (`TitleBar.vue`)**：支持全屏按住拖拽、**双击空白处最大化/还原窗口**。
- **📌 窗口置顶 Toggle**：一键锁定播放窗口处于系统最前端，追剧办公两不误。

### 6. 🎵 终极音频引擎：零重音与高保真抗沙哑 (Anti-Echo & Pitch Preservation)
- **彻底消除重音/声音叠加**：拦截 HTML5 `<video>` 默认 `src` 竞态赋值，由 `Hls.js` 独占控制 `MediaSource`；建立原子级强力销毁机制。
- **彻底消除声音沙哑/破音**：调校 `Hls.js` 缓冲区参数（`maxBufferHole: 0.1`）、`maxAudioFramesDrift: 1`。

### 7. ⚡ 1.0.4 弱网播放与稳定性优化
- **点播弱网优化**：点播视频流并入本地代理链路（与直播同路），绕开 WebView 直连 CDN 的连接重置与防盗链 403；代理启用 keep-alive 连接池复用分片连接。
- **自动码率起播**：弱网从低档秒开、带宽充足自动升档，不再锁死最高码率导致超时切线。
- **弱网重试加强**：清单/分级重试 4 次、分片重试 6 次（指数退避），卡顿看门狗自动恢复加载，反复停滞才切备用线路。
- **首屏秒开**：最近更新列表采用 `stale-while-revalidate` 缓存（10 分钟 TTL），先渲染本地缓存再后台静默刷新。
- **按需加载播放器**：ArtPlayer + Hls.js 内核拆分为独立异步 chunk，首屏不再加载约 750 KB 的播放器代码。
- **多源并发**：首屏请求使用 `Promise.any` 取最快返回的数据源；多线路补全带 5 分钟缓存与并发去重。
- **搜索防竞态**：请求序号校验，慢请求不会覆盖新搜索结果；分页加载修复重复/跳过页码问题。
- **大列表流畅**：封面图 `loading="lazy"` + `referrerpolicy="no-referrer"` + 失败占位图，列表项启用 `content-visibility` 跳过屏外渲染。
- **历史写入节流**：观看进度每 5 秒最多落盘一次，直播不写历史，切换/退出时强制 flush。
- **安全加固**：Electron 移除全局 `disable-web-security`，启用 `sandbox`；本地流代理增加一次性 token 与 SSRF 内网拦截；证书错误仅对视频流域名放行。
- **工程质量**：`vue-tsc` 类型检查 + Vitest 单元测试纳入 CI 门禁，构建前必须通过。

---

## 📦 编译与开发命令指南

本项目使用 `pnpm` 作为包管理器，所有的编译和打包命令均已配置在 `package.json` 中。以下是开发与打包的完整命令清单：

### 🔧 1. 本地开发与调试
```bash
# 安装依赖
pnpm install

# 启动纯 Web 网页端开发服务器 (运行在浏览器)
pnpm run dev

# 启动 Electron 桌面端热更新开发环境 (独立窗口)
pnpm run electron:dev
```

### ✅ 1.1 质量检查 (提交前必跑)
```bash
# TypeScript / Vue 类型检查
pnpm run typecheck

# Vitest 单元测试 (单次运行)
pnpm run test:run

# 类型检查 + 生产构建
pnpm run build:check
```

### 🪟 2. 桌面端打包 (Windows / macOS)
```bash
# 自动清理进程并打包 Windows 独立免安装版 (.exe)
# 产物位置: release/NexusPlayer-1.0.4-win-portable.exe
pnpm run build:win

# 打包 macOS 客户端 (.dmg / .zip) - 需要在 Mac 系统环境运行
pnpm run build:mac

# 一键打包双平台绿色包 (如果当前为 Mac 系统)
pnpm run build:all
```
> **排错提示**：如果 Windows 打包时遇到 `Unable to commit changes` 红字报错，通常是因为后台有未关闭的 `NexusPlayer.exe` 进程或杀毒软件拦截。请在任务管理器中强制结束 `NexusPlayer.exe`，然后重新运行 `pnpm run build:win` 即可。

### 📱 3. 移动端打包 (Android APK)
项目中已内置移动端跨端框架 **Capacitor**。在编译 APK 前，必须先构建前端代码并同步到原生工程。

```bash
# 步骤 1：编译前端 Web 静态代码并同步至 Android 原生工程目录
pnpm run cap:sync

# 步骤 2：使用 Android Studio 直接打开原生工程进行调试 (可选)
pnpm run cap:open

# 步骤 3：命令行一键编译 APK 安装包 (Debug 可直接安装)
cd android
./gradlew assembleDebug

# 或编译启用 R8 压缩的 Release 版 (默认使用 debug 证书签名，可直接安装)
./gradlew assembleRelease
```
> 编译完成后，Android 安装包将生成于此路径：
> `android/app/build/outputs/apk/debug/NexusPlayer-1.0.4.apk`
> `android/app/build/outputs/apk/release/NexusPlayer-1.0.4.apk`

> **🔑 固定签名说明**：Release APK 使用仓库内置的固定证书 `android/keystore/nexus-release.jks`（alias: `nexus`），
> 保证本地与 GitHub Actions 构建的包签名一致，各版本之间可直接覆盖升级。
> 仓库为私有，随仓库分发是安全的；若需更换证书，请重新生成 keystore 并同步修改
> `android/app/build.gradle` 中 `signingConfigs.release` 的四项配置。
> ⚠️ 更换证书后，已安装的旧版本必须先卸载才能安装新版本。

---

## 📁 规范的项目结构

```
pc_player/
├── .github/
│   └── workflows/
│       └── build.yml      # GitHub Actions 跨平台 (Win/Mac) 云端自动打包工作流
├── android/               # Capacitor 安卓原生工程目录
│   └── app/build/outputs/apk/debug/
│       └── NexusPlayer-1.0.4.apk  # 编译打包生成的安卓 APK 安装包
├── build/                 # 应用品牌图标资源 (icon.ico / icon.png)
├── capacitor.config.json  # Capacitor 安卓 APK 移动端打包配置文件
├── electron/              # Electron 主进程与 IPC 层 (main.js / preload.js)
├── src/                   # Vue 3 前端渲染进程
│   ├── components/
│   │   ├── TitleBar.vue   # 现代桌面无边框标题栏 (Logo、拖拽、双击最大化、置顶)
│   │   ├── SettingsModal.vue # 用户自定义视频源与解析接口设置弹窗组件
│   │   ├── UserLibraryModal.vue # 追番与历史记录抽屉弹窗组件
│   │   └── PlayerView.vue # ArtPlayer 5 + Hls.js 播放器 (同源代理 / 断点自动续播)
│   ├── services/
│   │   ├── settingsService.ts   # 用户自定义视频源与解析接口 LocalStorage 持久化服务
│   │   ├── userLibraryService.ts # 追番与历史记录 LocalStorage 数据持久化服务
│   │   ├── liveTvService.ts     # 电视直播频道与直链服务 (直链缓存/并发去重)
│   │   └── videoService.ts # 跨平台数据请求 (CapacitorHttp 原生隔离) 与多源自动切线
│   ├── utils/               # 纯逻辑工具函数 (标题归一化/时间格式化/线路解析/分类)
│   │   └── __tests__/       # Vitest 单元测试
│   └── App.vue            # 主界面 (TitleBar、导航栏、追番侧边栏按钮、手机端全屏 16:9 自适应)
├── release/               # 桌面打包产物目录 (NexusPlayer-1.0.4-win-portable.exe)
├── vitest.config.ts       # 单元测试配置
├── package.json           # 依赖配置与构建脚本
└── README.md              # 本说明文档
```

---

## ⚖️ 免责与版权声明

本项目为开源学习项目，旨在探索和学习 Electron、Vue 3 及多平台打包技术。

**郑重声明**：
1. 本项目**不提供**任何影视视频的存储、服务器或上传服务。
2. 项目内部使用的所有数据和视频源均来自互联网公开的第三方 API 接口，与本项目及开发者无关。
3. 本项目仅供私下技术交流、学习和研究使用，下载后请在 24 小时内自行删除。
4. 任何涉及商业盈利目的的单位或个人，均不得随意传播或使用本项目，否则产生的一切法律后果由使用者自行承担，与本项目及开发者无关。
5. 若在使用过程中发现任何侵犯您权益的第三方资源，请直接联系对应资源的原始提供方（数据源网站）进行处理。
