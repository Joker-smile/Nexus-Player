# 🎬 Nexus Player Pro - 现代全平台全网影视播放器 (Win / Mac / Android)

> **基于 Electron 45 + Vue 3 + Vite + ArtPlayer 5 + HLS.js + Capacitor 构建的高性能全平台桌面与移动端播放器。**

[![Version](https://img.shields.io/badge/version-1.0.14-6366f1.svg)](README.md)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Android-blue.svg)](README.md)
[![Electron](https://img.shields.io/badge/Electron-45.2.2-9061f9.svg)](README.md)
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
| **`NexusPlayer-1.0.14-win-portable.exe`** | **Windows 64位** | **推荐！单文件绿色独立版**。单一 `.exe` 文件，随身 U 盘双击即开即用，纯绿色不写注册表。 |
| **`NexusPlayer-1.0.14-arm64.dmg`** / **`mac.zip`** | **macOS (Mac)** | 苹果 Mac 原生桌面端。因为是开源免签应用，**首次打开如果提示“文件已损坏”或“无法验证开发者”，请在应用图标上按住 `Control` 键并右键选择“打开”即可，或通过终端执行 `sudo xattr -rd com.apple.quarantine /Applications/NexusPlayer.app` 解除限制**。 |
| **`NexusPlayer-1.0.14.apk`** | **Android (安卓)** | **推荐！手机平板专用版本**。支持全局 16:9 横屏/竖屏完美自适应布局，隐藏重复元素，手感顺滑。Release 版本已启用 R8 代码压缩与资源裁剪，体积更小。 |

---

## 🔥 核心特色功能

### 1. ⚙️ 自定义视频源配置 (灵活扩充)
- **自由增删节点**：支持在【⚙️ 设置】弹窗中随意添加、编辑、删除或启用/禁用第三方 CMS 采集接口。
- **开箱即用内置源**：默认提供**量子专线 (💎)**、**光速专线 (✨)**、**非凡专线 (⚡)**、**360 专线 (🎬)**、**虎牙专线 (🔥)** 五个采集源，一键自由重置为默认初始化设置。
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

### 7. 📺 电视直播工程化与多端交互

#### 📺 电视直播
- **直播收藏「⭐ 常看」**：TV 全屏与手机端都能把频道加入常看分类，收藏独立存储，不污染观看历史；旧版本误写入历史的直播记录会在读取时自动清洗。
- **遥控器完整支持**：方向键焦点导航、OK 确认、返回语义、菜单键、数字选台与 `CHANNEL_UP/DOWN` 上下台；OK/返回等按键忽略长按连发，避免误触。
- **hd.rip 主源**：握手与频道直链缓存、频控冷却识别、H.265 解码检测与一键切换 H.264 频道。

#### 🧱 工程质量与体验
- **App.vue 拆分**：TV 遥控交互抽离为 `useTvRemote` composable，样式外置到 `styles/app.css`。
- **应用内更新入口**：设置页显示当前版本并提供「检查更新」，一键唤起系统浏览器打开最新 Release 页面。
- **Electron 45 升级**：桌面端运行时从 Electron 29 升级到 45.2.2，获得新版 Chromium 安全修复与更好的视频解码支持。
- **测试覆盖**：Vitest 单元测试覆盖线路解析、故障转移、历史/收藏持久化与遥控返回语义。

#### ⚡ 弱网播放与稳定性（1.0.4 延续）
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

### 8. 📺 1.0.6 电视遥控全链路与移动端选台

- **TV 开机直达直播**：Android TV / 电视盒子启动默认进入电视直播，手机与桌面端仍记住上次模式。
- **遥控全链路导航**：点播播放器 `↑` 直达顶部栏、`↓`/`OK` 进入选集；直播全屏 `↑/↓` 换台、`←/→` 切分类、`OK` 呼出频道列表；弹窗内焦点循环、`OK` 确认、返回键关闭，焦点高亮兼容老旧电视 WebView。
- **手机端选台抽屉**：播放器工具条新增「📺 选台」按钮，底部抽屉分类横滑、频道列表内滚、点台即播即收，小屏换台不再下滑翻页。
- **响应式布局**：TV/小横屏顶部栏允许换行，手机端头部三行网格，TV 浮层（换台 OSD / 快捷条 / 主菜单）在窄屏自动紧凑化。
- **CI 直传 Release**：三端安装包直传 GitHub Releases，弃用 Actions artifact 存储。

### 9. 📱 1.0.7 全屏沉浸与平板自适应

- **全屏隐藏系统栏**：直播 / 点播全屏时通过原生沉浸模式隐藏 Android 状态栏与底部导航手势条，退出全屏自动恢复；全屏切台重建播放器也不会误恢复。
- **平板播放器铺满**：竖屏平板（≤900px）直播改为单列布局，播放器按 16:9 自适应并铺满可用宽度，消除右侧空白。
- **顶部栏对齐**：直播模式去掉空的搜索行，搜索框铺满整行；平板显示品牌名，品牌与模式切换按钮垂直居中。
- **平板选台抽屉**：底部选台抽屉断点扩展至 900px，竖屏平板同样免下滑换台。

### 10. 🩺 1.0.8 版本徽标与 HEVC 直播提示

- **品牌版本徽标**：顶部 “Nexus Player” 旁常驻显示 `vX.Y.Z`，手机端隐藏品牌文字时仍保留，装错包一眼可见。
- **HEVC 直播无声有画排查**：读取 HLS manifest 真实视频编码并检测设备解码能力；H.265 频道无法解码时给出明确提示、实际编码串，以及「一键切换 H.264 频道」和「保留声音继续收听」两个选项。
- **6 秒兜底检测**：即使 manifest 编码标记不准确，播放 6 秒后仍无视频画面也会触发提示，且不会被后续分片加载事件覆盖。
- **频道列表编码标识**：H.265 频道徽标改为红色高亮，选台前即可避开设备不支持的编码。

### 11. 🖥️ 1.0.9 直播窗口内黑屏修复（1.0.7 回归）

- **问题现象**：1.0.7 / 1.0.8 在华为平板等 Android WebView 上，窗口内直播只有声音、画面全黑；进入全屏后画面立即正常。
- **根本原因**：1.0.7 把直播播放框从固定高度改成 `height: auto + aspect-ratio: 16 / 9`，部分 WebView 不会把 `aspect-ratio` 推导出的高度当作百分比基准，于是播放器容器 `height: 100%` 解析为 0，视频渲染区高度为 0；全屏使用显式 `height: 100vh`，所以正常。
- **修复方式**：直播播放框改用确定高度 `height: 56.25vw`（与点播播放区同一套 16:9 方案，保留 `min-height: 200px` / `max-height: 60vh`），直播播放器容器再以绝对定位铺满播放框，彻底绕开百分比高度链；桌面端、TV 全屏与遥控焦点逻辑不受影响。

### 12. 📱 1.0.10 手机端顶部栏重设计 + 频道速选

- **顶部栏两行化**：第一行「🎬 Nexus Player + 版本徽标 + 圆形图标操作按钮」，第二行「影视点播 / 电视直播」等宽分段按钮（不再折行），点播模式追加整行搜索框；<350px 超窄屏品牌只留图标 + 版本号。
- **频道速选网格**：直播播放器下方新增当前分类频道快捷入口（手机 2 列 × 6 个、平板 3-4 列），正在播放频道固定第一并带标记，点一下直接换台，「全部频道 ›」打开原有选台抽屉。
- **自动填满剩余高度**：速选卡片自动填满窗口剩余高度（行高 44-90px 自适应，最高 560px），竖屏和平板自由窗口底部不再留大片空白；桌面与 TV 端不显示。

### 13. 🛠️ 1.0.11 点播全线无法播放修复 + 采集源扩充

- **默认线路改为直链优先**：采集站现在普遍同时下发 `share/xxx` 网页播放页与 `.m3u8` 直链两条线路，旧逻辑固定选第 2 条，线路顺序一变就落到 HTML 页导致“无法播放”。现在自动选择第一条带真实视频直链的线路，并跳过 `.m3u8` 以外的地址。
- **跨源补全不再被误判**：`ensureMultiLineVideo` 原先只要线路数 ≥ 2 就认为已有多源备份，实际“网页页 + 直链”属于同一采集站。现改为按独立采集源数量判断，并始终跨源补全，单源失效时可自动切到其他源。
- **修复 HTTPS 端口被强制降级**：不再把 `https://host:999` / `:18443` 一律改写为 HTTP。光速、虎牙等源在这些端口只提供 HTTPS，降级后返回 400 会让线路永久卡死；现在先走 HTTPS，仅在网络错误时回退一次 HTTP。
- **故障转移只走可播线路**：自动切线与手动换线都会跳过 `share` 网页页与空线路，避免在失效线路上循环空转。
- **历史记录兼容**：若历史记录里保存的是已失效的 `share` 网页地址，不再直接续播，而是自动改用当前可播放的直链线路。
- **新增两个内置源**：360 资源（单条 m3u8 直链，已实测分片 200 / CORS 正常）与虎牙资源（1080P，HTTPS 直链），老用户升级后自动追加，不覆盖已有自定义配置。

### 14. ⚡ 1.0.12 秒级自动换源 + 三端交互打磨

- **坏线路秒级切走（原 21 秒）**：播放列表 404 / 连接失败约 1-2 秒即切备用线路（不再原地重试后无响应地干等）；域名挂起等慢故障由两阶段看门狗兜底——播放列表 9 秒没通就切，出流后再给 12 秒弱网缓冲。等待期间播放器显示具体原因（「未能加载播放列表…」/「无法连接…」/「加载超时…」）。
- **多源补全不再被慢源拖死**：每个采集源独立超时（后台补全 7s / 播放失败强制补全 4.5s），任一采集站挂起不影响整体切源。
- **消除「切到好线又被切走」**：失败通知携带线路 URL，迟到的失败请求自动忽略；换片/换线/换集递增播放代次，过期的补全结果直接丢弃。
- **续播定位更准**：历史续播优先按播放地址反查线路与剧集（补全多源后线路顺序变化不再错位）；换线后从当前秒数继续播放，不再从头开始。
- **遥控器细节**：桌面浏览器按字母键不再误触遥控动作（b/r/u 键码冲突）；OK/返回/菜单/播放暂停/换台忽略长按连发；播放出错遮罩出现时按 OK 直接切源或刷新直链。
- **文本与首页体验**：简介自动解码 `&nbsp;` 等 HTML 实体并去标签；首页瀑布流翻页按归一化标题去重，不再出现重复海报。
- **直播「⭐ 常看」**：收藏频道独立存储，不再写入观看历史；观看历史双层过滤直播记录。
- **代码清理**：移除无运行时作用的 `parserUrl` 解析接口配置、死代码与无用文件（详见 CHANGELOG）。

### 15. 🎮 1.0.14 直播上下台光标跟随

- **遥控上下台后列表光标不跟随**：按 `CHANNEL_UP/DOWN` 换台时播放已切到新频道，但左侧频道列表的焦点仍停在旧频道。现在当前频道变化后，列表光标同步移动并自动滚动到可见位置；全屏选台抽屉打开时同样跟随。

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
# 产物位置: release/NexusPlayer-1.0.14-win-portable.exe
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

# 或编译启用 R8 压缩的 Release 版 (使用仓库内置固定发布证书签名，可直接覆盖升级)
./gradlew assembleRelease
```
> 编译完成后，Android 安装包将生成于此路径：
> `android/app/build/outputs/apk/debug/NexusPlayer-1.0.14.apk`
> `android/app/build/outputs/apk/release/NexusPlayer-1.0.14.apk`

> **🔑 固定签名说明**：Release APK 使用仓库内置的固定证书 `android/keystore/nexus-release.jks`（alias: `nexus`），
> 保证本地与 GitHub Actions 构建的包签名一致，各版本之间可直接覆盖升级。
> 证书口令不再硬编码在构建脚本中：优先读取 `android/keystore.properties`（已 gitignore），
> 其次读取 `NEXUS_KEYSTORE_PASSWORD` / `NEXUS_KEY_PASSWORD` / `NEXUS_KEY_ALIAS` 环境变量。
> 可复制 `android/keystore.properties.example` 作为模板；CI 可通过仓库 Secrets 注入。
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
│       └── NexusPlayer-1.0.14.apk  # 编译打包生成的安卓 APK 安装包
├── build/                 # 应用品牌图标资源 (icon.ico / icon.png)
├── capacitor.config.json  # Capacitor 安卓 APK 移动端打包配置文件
├── electron/              # Electron 主进程与 IPC 层 (main.js / preload.js)
├── src/                   # Vue 3 前端渲染进程
│   ├── components/
│   │   ├── TitleBar.vue   # 现代桌面无边框标题栏 (Logo、拖拽、双击最大化、置顶)
│   │   ├── SettingsModal.vue # 用户自定义视频源设置 + 版本信息与检查更新
│   │   ├── UserLibraryModal.vue # 追番与历史记录抽屉弹窗组件
│   │   └── PlayerView.vue # ArtPlayer 5 + Hls.js 播放器 (同源代理 / 断点自动续播)
│   ├── composables/
│   │   └── useTvRemote.ts # TV 遥控状态机 (全屏/焦点/数字选台/返回语义)
│   ├── services/
│   │   ├── settingsService.ts   # 用户自定义视频源 LocalStorage 持久化服务
│   │   ├── userLibraryService.ts # 追番与历史记录 LocalStorage 数据持久化服务
│   │   ├── liveTvService.ts     # 电视直播服务 (hd.rip 主源：握手/直链缓存/频控冷却)
│   │   ├── tvRemoteService.ts   # 遥控按键映射与手机返回键语义
│   │   └── videoService.ts # 跨平台数据请求 (CapacitorHttp 原生隔离) 与多源自动切线
│   ├── styles/
│   │   └── app.css        # 主界面样式 (腾讯视频风格深灰 + 金色主题)
│   ├── utils/               # 纯逻辑工具函数 (标题归一化/时间格式化/线路解析/分类)
│   │   └── __tests__/     # Vitest 单元测试
│   └── App.vue            # 主界面 (TitleBar、导航栏、追番侧边栏按钮、手机端全屏 16:9 自适应)
├── CHANGELOG.md           # 版本更新日志
├── release/               # 桌面打包产物目录 (NexusPlayer-1.0.14-win-portable.exe)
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
