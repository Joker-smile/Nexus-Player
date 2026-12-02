# 点播独立播放页与沉浸式电视直播重构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将点播播放器拆分为仿腾讯视频 App 的独立播放页（保留首页滚动位置无损返回），将电视直播重构为仿电视频道 App 的全视口沉浸式直播页（悬浮控制条 + 半透明左侧双栏选台抽屉 + 手机滑屏切台）。

**Architecture:** 基于 Vue 3 + TypeScript 视图状态机，在 `App.vue` 顶层协调首页目录（`v-show` 保留状态与滚动位置）、`VodPlayerPage.vue`、`LivePlayerPage.vue` 三个互斥主视图；抽离 `src/utils/recommend.ts` 纯函数提供同类影片推荐，并扩展 `PlayerView.vue`、`TvRemoteService` 与 `useTvRemote` 的兼容性。

**Tech Stack:** Vue 3 (`<script setup lang="ts">`), TypeScript, Vite, Vitest, ArtPlayer + Hls.js, Capacitor Android, Electron.

**Spec:** `docs/superpowers/specs/2026-12-02-player-pages-redesign.md`

## Global Constraints

- 兼容桌面 Electron（保留 `<TitleBar v-if="isElectron" />` 38px 顶栏）、手机/平板 Android Capacitor（`<= 900px` 使用明确高度避免 WebView `aspect-ratio` 黑屏）及 Android TV 遥控焦点逻辑。
- 保留 `PlayerView.vue` 内部已有的两阶段看门狗、跨刷新重连计数、HEVC 检测与提示、点播多源后台补全与故障自动转移。
- 不引入 `vue-router`。

---

### Task 1: 同类相关推荐与滚动辅助纯函数 (`src/utils/recommend.ts`)

**Files:**
- Create: `src/utils/recommend.ts`
- Test: `src/utils/__tests__/recommend.test.ts`

**Interfaces:**
- Produces: `getRelatedVideos(currentVideo: VideoDetail | null, catalog: VideoDetail[], limit?: number): VideoDetail[]`
- Produces: `clampScrollTop(value: number): number`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import type { VideoDetail } from '../../types/video';
import { clampScrollTop, getRelatedVideos } from '../recommend';

const makeVideo = (id: string, type: string, area = '', title = `片名${id}`): VideoDetail => ({
  id,
  title,
  cover: `https://example.com/${id}.jpg`,
  type,
  year: '2026',
  area,
  actor: '',
  director: '',
  desc: '',
  remarks: '',
  updateTime: '',
  lines: [],
});

describe('getRelatedVideos', () => {
  it('excludes current video and prioritizes matching type and area', () => {
    const current = makeVideo('1', '国产剧', '中国大陆');
    const catalog = [
      current,
      makeVideo('2', '动作片', '美国'),
      makeVideo('3', '国产剧', '中国大陆'),
      makeVideo('4', '欧美剧', '美国'),
      makeVideo('5', '港台剧', '香港'),
    ];

    const result = getRelatedVideos(current, catalog, 3);
    expect(result.map(v => v.id)).toEqual(['3', '5', '4']);
  });

  it('fills remaining slots with other catalog items when type matches are fewer than limit', () => {
    const current = makeVideo('1', '纪录片', '英国');
    const catalog = [
      current,
      makeVideo('2', '动作片', '美国'),
      makeVideo('3', '喜剧片', '香港'),
    ];
    const result = getRelatedVideos(current, catalog, 4);
    expect(result.map(v => v.id)).toEqual(['2', '3']);
  });

  it('returns empty array when currentVideo is null', () => {
    expect(getRelatedVideos(null, [makeVideo('1', '动作片')])).toEqual([]);
  });
});

describe('clampScrollTop', () => {
  it('normalizes negative and non-finite scroll positions to 0', () => {
    expect(clampScrollTop(-20)).toBe(0);
    expect(clampScrollTop(Number.NaN)).toBe(0);
    expect(clampScrollTop(420.6)).toBe(421);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:run src/utils/__tests__/recommend.test.ts`
Expected: FAIL because `src/utils/recommend.ts` does not exist.

- [ ] **Step 3: Write minimal implementation**

Create `src/utils/recommend.ts` with `getRelatedVideos` (scoring exact type, coarse category group like 剧/电影/动漫/综艺/纪录, same area, then order in catalog) and `clampScrollTop`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test:run src/utils/__tests__/recommend.test.ts`
Expected: PASS.

---

### Task 2: 扩展 `PlayerView.vue` 与 `TvRemoteService.handleMobileBack`

**Files:**
- Modify: `src/components/PlayerView.vue`
- Modify: `src/services/tvRemoteService.ts`
- Test: `src/services/__tests__/tvRemoteService.test.ts`

**Interfaces:**
- Consumes: `PlayerView.vue` props & `showDlnaModal`
- Produces: `PlayerView` prop `hideHeader?: boolean` + `defineExpose({ openDlna })`
- Produces: `TvRemoteService.handleMobileBack` supports `showEpisodeSheet?: { value: boolean }`

- [ ] **Step 1: Write failing test for `handleMobileBack` closing `showEpisodeSheet` first**

Add test case in `src/services/__tests__/tvRemoteService.test.ts`:
```ts
  it('点播全集抽屉打开时先关闭抽屉再关闭播放器', () => {
    const ctx = createContext({
      showEpisodeSheet: { value: true },
      isLivePlayback: { value: false },
      activeVideo: { value: { id: 'vod_1' } },
    });

    const consumed = TvRemoteService.handleMobileBack(ctx);

    expect(consumed).toBe(true);
    expect(ctx.showEpisodeSheet.value).toBe(false);
    expect(ctx.closePlayer).not.toHaveBeenCalled();
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm test:run src/services/__tests__/tvRemoteService.test.ts`
Expected: FAIL because `showEpisodeSheet` is not handled yet.

- [ ] **Step 3: Update `TvRemoteService.handleMobileBack` and `PlayerView.vue`**

1. In `src/services/tvRemoteService.ts`:
   - Add `showEpisodeSheet?: { value: boolean }` to `handleMobileBack` context.
   - Check `if (context.showEpisodeSheet?.value)` right after modal/live sheet checks (before closing player), set it to `false` and return `true`.
2. In `src/components/PlayerView.vue`:
   - Add optional prop `hideHeader?: boolean` (`v-if="!isLive && !hideHeader"` on `.player-header`, and adjust `.player-body` height via `:class="{ 'no-header': isLive || hideHeader }"` -> `height: 100%`).
   - Add `defineExpose({ openDlna: () => { if (instance) instance.pause(); showDlnaModal.value = true; } })`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm test:run src/services/__tests__/tvRemoteService.test.ts`
Expected: PASS (7 tests).

---

### Task 3: 创建独立点播播放页 `VodPlayerPage.vue`（仿腾讯视频 App）

**Files:**
- Create: `src/components/VodPlayerPage.vue`

**Interfaces:**
- Consumes: `PlayerView.vue`, `VideoDetail`, `VideoEpisode`
- Produces: `VodPlayerPage.vue` with props:
  - `video: VideoDetail`
  - `videoUrl: string`
  - `episodeName: string`
  - `sourceName: string`
  - `currentLineIndex: number`
  - `initialTime: number`
  - `externalError: string`
  - `isFavorite: boolean`
  - `isTvFocusActive: boolean`
  - `vodFocusArea: string`
  - `focusedLineIndex: number`
  - `focusedGroupIndex: number`
  - `focusedEpisodeIndex: number`
  - `activeGroupIndex: number`
  - `isEpisodesReversed: boolean`
  - `relatedVideos: VideoDetail[]`
  - `showEpisodeSheet: boolean`
- Emits: `close`, `ended`, `autoSwitchLine`, `manualSwitchLine`, `timeUpdate`, `toggleFavorite`, `switchLine`, `playEpisode`, `toggleEpisodesOrder`, `update:activeGroupIndex`, `update:showEpisodeSheet`, `selectVideo`, `openSettings`, `openHistory`, `openFavorites`.

- [ ] **Step 1: Implement `VodPlayerPage.vue` template & script**

Structure:
- **Desktop (`> 900px`)**:
  - Compact top bar (`← 返回首页`, title, current episode, source badge, `❤️ 追番`, `🕒 历史`, `⚙️ 设置`).
  - Theatre split layout (`.vod-stage-grid`): left `.player-left` (`PlayerView` with `:hideHeader="true"`), right `.player-right-panel` (video meta, expandable desc, line selector, group tabs, episode grid with TV focus classes preserved).
  - Below stage: `.vod-related-section` ("相关推荐 · 猜你喜欢") grid of poster cards clicking `@click="$emit('selectVideo', item)"`.
- **Mobile / Tablet (`<= 900px`, Tencent Video App style)**:
  - Sticky 16:9 top player wrapper (`.vod-sticky-player`) with explicit `56.25vw` height (`min-height: 205px; max-height: 60vh`), floating top-left translucent `←` back button + subtle title pill.
  - Scrollable details sheet below:
    - Title + remarks/year/area/type tags + expandable `简介 ▾` drawer (director, actor, desc).
    - Quick action row: `追番` / `下一集` / `换线路` / `投屏` (calls `playerRef.value?.openDlna()`).
    - Horizontal line pills (when `video.lines.length > 1`).
    - Episode header (`选集 · 共 N 集` + `⇅ 正序/倒序` + `全部集数 ›`) + horizontal scrollable episode cards rail (auto-scrolls active episode into view).
    - Related recommendations section below.
    - Bottom modal/sheet (`v-if="showEpisodeSheet"`) showing full interval tabs (`1-50`, `51-100`, ...) + episode grid, closing on mask click or episode select.

- [ ] **Step 2: Verify TypeScript compilation on `VodPlayerPage.vue`**

Run: `pnpm typecheck`
Expected: PASS (or verify after Task 4/5 integration).

---

### Task 4: 创建沉浸式电视直播页 `LivePlayerPage.vue`（仿电视频道 App）

**Files:**
- Create: `src/components/LivePlayerPage.vue`
- Modify: `src/components/TvLiveOverlay.vue` (if needed, ensure clean coexistence)

**Interfaces:**
- Consumes: `PlayerView.vue`, `TvLiveOverlay.vue`, `LiveChannel`, `LiveCategory`
- Produces: `LivePlayerPage.vue` with props:
  - `channels: LiveChannel[]`
  - `filteredChannels: LiveChannel[]`
  - `currentChannel: LiveChannel | null`
  - `currentCategory: LiveCategory`
  - `categories: LiveCategory[]`
  - `streamUrl: string`
  - `sourceName: string`
  - `currentLineIndex: number`
  - `liveStreamVersion: number`
  - `liveReloadSeq: number`
  - `externalError: string`
  - `loadingChannels: boolean`
  - `switchingChannelId: number | null`
  - `isFavorite: (id: number) => boolean`
  - `isFullscreen: boolean`
  - `isTvDevice: boolean`
  - `isTvFocusActive: boolean`
  - `liveFocusArea: 'channel' | 'cat'`
  - `focusedLiveChannelIndex: number`
  - `focusedLiveCatIndex: number`
  - `showTvOsd: boolean`
  - `showTvDrawer: boolean`
  - `showTvMainMenu: boolean`
  - `tvChannelNumberInput: string`
  - `favoritesCount: number`
  - `historyCount: number`
  - `searchText: string`
  - `showChannelDrawer: boolean`
- Emits: `selectChannel`, `selectCategory`, `prevChannel`, `nextChannel`, `toggleFavorite`, `refreshStream`, `autoSwitchLine`, `switchToH264`, `switchToVod`, `openSettings`, `openFavorites`, `openHistory`, `toggleFullscreen`, `exitFullscreen`, `exitApp`, `refreshChannels`, `update:searchText`, `update:showChannelDrawer`, `closeTvDrawer`, `openTvDrawer`, `closeTvMainMenu`, `openTvMainMenu`, `focusedElChange`.

- [ ] **Step 1: Implement `LivePlayerPage.vue`**

Key features:
- Root wrapper `.iptv-root-layout` (adds `.is-tv-fullscreen` when `isFullscreen`, keeping `PlayerView`'s `isAppFullscreen()` working).
- Full-viewport stage `.live-immersion-stage` occupying full available height (`calc(100dvh - 38px)` in Electron, `100dvh` otherwise; `100vh` in fullscreen).
- Single tap / mouse movement reveals translucent HUD (auto-hides after 4s unless drawer is open):
  - **Top HUD**: `← 影视点播` button, current channel number + logo + name + `LIVE` badge + category + codec badge, and action pills (`★ 收藏`, `🔄 刷新`, `⚙️ 设置`, `⛶ 全屏`).
  - **Bottom HUD**: `📋 频道列表` button, `◀ 上一台`, `下一台 ▶`, and channel intro text.
  - **Left edge hover trigger** (desktop) + tap `📋 频道列表` opens the translucent two-column channel drawer (left category rail + right search input + channel list with index, logo, codec, favorite star, active wave indicator).
- **Mobile vertical swipe gesture** on `.live-gesture-layer` (when drawer/modals are closed): swipe up -> `nextChannel`, swipe down -> `prevChannel`, with brief floating swipe feedback.
- Standby / loading state when no channel is selected yet (`播放首选频道` button).
- Embeds `TvLiveOverlay` for TV remote mode (`isTvDevice` / TV OSD / TV drawer / TV main menu).

---

### Task 5: 重构 `App.vue`、更新 `useTvRemote.ts` 与样式并完成全量验证

**Files:**
- Modify: `src/App.vue`
- Modify: `src/composables/useTvRemote.ts`
- Modify: `src/styles/app.css`

- [ ] **Step 1: Update `App.vue` to coordinate 3 clean views & scroll memory**
  - Add `savedVodScrollTop = ref(0)` and `showVodEpisodeSheet = ref(false)` and `showLiveChannelDrawer = ref(false)`.
  - Hide `.app-header` and `.video-catalog-section` whenever `(currentNavMode === 'vod' && activeVideo && !isLivePlayback)` or `currentNavMode === 'live'`. Use `v-show` on `.video-catalog-section` (inside `currentNavMode === 'vod'`) so catalog scroll & pagination DOM remain intact!
  - In `selectVideo()`: capture `savedVodScrollTop.value = clampScrollTop(window.scrollY || document.documentElement.scrollTop || 0)` BEFORE setting `activeVideo.value = video`, then scroll to `0` (`instant`) for the new playback page.
  - In `closePlayer()`: clear playback state and restore `window.scrollTo({ top: savedVodScrollTop.value, behavior: 'instant' })` inside `nextTick` + `requestAnimationFrame`.
  - Compute `relatedVideos` via `getRelatedVideos(activeVideo.value, videoList.value, 10)`.
  - Wire `VodPlayerPage` when `currentNavMode === 'vod' && activeVideo && !isLivePlayback`.
  - Wire `LivePlayerPage` when `currentNavMode === 'live'`.
  - Pass `showEpisodeSheet: showVodEpisodeSheet` and `showMobileLiveSheet: showLiveChannelDrawer` into `TvRemoteService.handleMobileBack`.
  - Handle `handleScroll` only when on the VOD catalog view (`currentNavMode === 'vod' && !activeVideo.value`).

- [ ] **Step 2: Update `useTvRemote.ts` & `src/styles/app.css`**
  - Verify `useTvRemote` focus queries (`.player-left`, `.iptv-root-layout`, `.iptv-channel-item`) align with `VodPlayerPage` and `LivePlayerPage`.
  - Clean up unused old inline player/IPTV sidebar CSS conflicts in `src/styles/app.css` while preserving all catalog, header, hero, continue-watch, and toast styles.

- [ ] **Step 3: Run typecheck, unit tests, and production build**
  - Run `pnpm typecheck`
  - Run `pnpm test:run`
  - Run `pnpm build`
  - Verify 0 errors and all tests pass.
