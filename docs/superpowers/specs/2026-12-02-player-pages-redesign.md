# 点播独立播放页与沉浸式电视直播重构设计文档

## 1. 背景与目标

当前项目将点播播放器直接嵌在首页目录列表顶部，点击卡片时强行将页面滚回顶部（`window.scrollTo({ top: 0 })`），返回后原瀑布流浏览位置丢失；电视直播模式常驻全局大顶栏与固定侧边栏（手机端还占用大块底部速选网格），与专业视频/电视频道 App 的体验差距较大。

本次重构面向 **桌面端 (Electron/Web)、手机/平板端 (Android Capacitor) 与 TV 端** 统一升级：
1. **三视图隔离与首页滚动位置记忆**：首页发现页、点播独立播放页、沉浸电视直播页彼此独立，从点播首页进入播放页时保留首页 DOM/状态与滚动位置，返回首页精准恢复原滚动位置。
2. **点播独立播放页（参考腾讯视频 App）**：
   - 隐藏首页大顶栏与首页目录；
   - 手机/平板竖屏：顶部 16:9 吸顶播放器 + 下方独立滚动区（片名/标签/可展开简介、追番/下一集/换源/投屏操作条、横向线路胶囊、横向滑动选集条 + 「全部选集」底部抽屉、同类相关推荐）；
   - 桌面/宽屏：极简播放顶栏 + 左大屏右选集沉浸舞台 + 下方同类相关推荐网格。
3. **沉浸式电视直播页（参考电视频道 App，如电视家/央视频）**：
   - 切换直播即隐藏首页大顶栏与固定侧栏，进入全视口沉浸式电视播放舞台；
   - 点击画面/左边缘悬停/快捷按钮/遥控 OK 键呼出**半透明左侧双栏选台抽屉**（分类 + 搜索 + 频道列表 + 常看收藏）与**顶部/底部精简悬浮控制条**（返回点播、上一台/下一台、收藏、刷新直链、设置、全屏）；
   - 手机端支持在播放舞台上下滑动快速切台，TV 端完整保留遥控方向键、数字选台与 OSD 提示。

## 2. 架构与模块划分

采用 **组件拆分 + 视图状态机**（不引入 `vue-router`，保持与 Electron、Capacitor Android 返回键、`useTvRemote` 及多源异步补全的零摩擦协同）：

1. **`src/utils/recommend.ts`**（纯函数工具，易单测）：
   - `getRelatedVideos(currentVideo, catalog, limit = 10)`：排除当前影片，按同类型/关键词优先排序，不足时从最新片库补齐。
   - `normalizeScrollPosition(value)` / 滚动与返回状态辅助。
2. **`src/components/VodPlayerPage.vue`**（独立点播播放页）：
   - 接收当前影片 `activeVideo`、播放状态（`currentEpisodeUrl`, `currentEpisodeName`, `currentLineIndex`, `currentInitialTime`, `externalPlayerError`）、`isFavorite`、`relatedVideos`、TV 遥控焦点状态（`isTvFocusActive`, `vodFocusArea`, `focusedLineIndex`, `focusedGroupIndex`, `focusedEpisodeIndex`）。
   - 内部集成 `PlayerView`（传入 `:hideHeader="true"`，避免双顶栏），提供：
     - 桌面端极简播放页顶栏（`← 返回`、片名/集数/线路、追番、历史、设置）；
     - 手机/平板端顶部吸顶播放器 + 左上角悬浮 `← 返回` 按钮；
     - 详情/简介抽屉、快捷操作栏（追番、下一集、切换线路、DLNA 投屏）、线路切换、横向滑动选集条 + 「全部选集」底部弹出面板（保留 50 集分段与正/倒序切换）、下方「同类热播推荐」。
3. **`src/components/LivePlayerPage.vue`**（独立沉浸直播页）：
   - 整合全视口直播舞台与悬浮交互，替代原来 [App.vue](file:///d:/wwwroot/pc_player/src/App.vue) 中的固定侧边栏与移动端底部速选网格：
     - 主舞台铺满可用视口（非 Electron 占 `100dvh`，Electron 占 `calc(100vh - 38px)`；全屏态 `position: fixed; inset: 0`）；
     - 集成 `PlayerView`（`isLive: true`）与 `TvLiveOverlay`（TV 遥控 OSD / 抽屉 / 主菜单）；
     - 悬浮 HUD 控制层（点击画面或鼠标移动呼出，4 秒无操作自动淡出）：
       - 顶部浮条：`← 影视点播`、台号/台标/频道名/`LIVE`/编码标签、`★ 收藏`、`🔄 刷新`、`⚙️ 设置`、`⛶ 全屏`；
       - 底部浮条：`📋 频道列表`、`◀ 上一台`、`下一台 ▶`、频道简介；
     - 半透明左侧滑出双栏选台抽屉（桌面鼠标靠左/点击与手机点击共用，自动屏蔽干扰操作）：左侧分类栏 + 右侧搜索与频道列表，选台即播，点击遮罩关闭；
     - 手机端竖直滑屏切台手势（上滑下一台 / 下滑上一台，带切换方向提示，避开抽屉与弹窗打开态）。
4. **`src/components/PlayerView.vue`**：
   - 新增可选 prop `hideHeader?: boolean`，独立播放页外层自行渲染统一顶栏或悬浮返回键时隐藏内部 `.player-header`；
   - `defineExpose({ openDlna })` 允许外部操作栏直接打开投屏弹窗。
5. **`src/services/tvRemoteService.ts` & `src/composables/useTvRemote.ts`**：
   - `handleMobileBack` 支持优先关闭点播页「全部选集」抽屉 / 直播半透明选台抽屉，再退出全屏，再关闭点播页返回首页（恢复滚动位置）。
   - `useTvRemote` 适配新组件 class/DOM（保持 `.player-left`、`.iptv-root-layout`、线路/区间/集数 TV 焦点标记兼容）。
6. **`src/App.vue`**：
   - 作为顶层视图协调器：
     - 仅在 `currentNavMode === 'vod' && !activeVideo` 时显示 `.app-header` 和首页目录（用 `v-show` 保留目录 DOM 与分页数据）；
     - 进入/退出点播播放页时保存与恢复 `savedVodScrollTop`；
     - 挂载 `VodPlayerPage` 与 `LivePlayerPage`；
     - 保留 `VideoService`、`LiveTvService`、`UserLibraryService`、会话持久化及全局 Toast/Modal。

## 3. 错误处理与稳定性保障

- **播放内核零退化**：不修改 `PlayerView.vue` 内两阶段看门狗、跨刷新重连计数、HEVC 检测提示、Hls.js 自适应逻辑。
- **异步防串台**：点播切换推荐影片时继续递增 `playGeneration` 并中止旧补全回写；直播切台保留 `switchingChannelId` 校验。
- **Android WebView 兼容**：手机端 `VodPlayerPage` 吸顶播放器与 `LivePlayerPage` 舞台使用明确的实高/视口高度，不依赖旧版 WebView 支持不佳的 `aspect-ratio` 百分比推算。

## 4. 验证标准

1. **单元测试**：覆盖 `getRelatedVideos` 相关推荐筛选逻辑、`TvRemoteService.handleMobileBack` 新增抽屉与播放页返回优先级。
2. **类型检查**：`pnpm typecheck` 通过（0 错误）。
3. **测试套件**：`pnpm test:run` 全部通过。
4. **生产构建**：`pnpm build` 成功生成 `dist/`。
