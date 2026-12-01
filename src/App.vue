<template>
  <div class="app-window" :class="{ 'is-electron': isElectron, 'mobile-sheet-open': showMobileLiveSheet }">
    <!-- 1. 原生桌面无边框标题栏与窗口控制条 (仅 PC 端显示) -->
    <TitleBar v-if="isElectron" />

    <!-- 2. 顶部导航与搜索栏 -->
    <header class="app-header glass-panel" :class="{ 'is-live-mode': currentNavMode === 'live' }">
      <!-- 点击返回首页 -->
      <div
        class="brand cursor-pointer"
        :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'brand' }"
        @click="goHome"
        title="点击返回首页"
      >
        <div class="logo-icon">🎬</div>
        <div class="logo-text">
          <h1>Nexus Player</h1>
        </div>
        <span class="logo-version" title="当前版本">v{{ appVersion }}</span>
      </div>

      <!-- 核心导航模式切换 -->
      <div class="nav-mode-tabs">
        <button 
          class="nav-tab-btn" 
          :class="{ active: currentNavMode === 'vod', 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'nav-vod' }" 
          @click="switchNavMode('vod')"
        >
          🎬 影视点播
        </button>
        <button 
          class="nav-tab-btn" 
          :class="{ active: currentNavMode === 'live', 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'nav-live' }" 
          @click="switchNavMode('live')"
        >
          📺 电视直播
          <span class="live-dot-badge">LIVE</span>
        </button>
      </div>

      <!-- 搜索栏 (仅影视点播模式下呈现，电视直播侧边栏自带独立搜索且避免平板与移动端宽度被挤占遮盖) -->
      <div
        v-if="currentNavMode === 'vod'"
        class="search-box"
        :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'search-input' }"
      >
        <span class="search-icon">🔍</span>
        <input
          ref="searchInputRef"
          v-model="searchKeyword"
          @input="searchKeyword = ($event.target as HTMLInputElement).value"
          @keydown.enter.prevent="handleEnterSearch"
          @keydown.up.prevent="searchInputRef?.blur()"
          @keydown.down.prevent="searchInputRef?.blur()"
          type="text"
          placeholder="搜索全网影视、动漫、纪录片..."
        />
        <button v-if="searchKeyword" class="clear-btn" @click="clearSearch">✕</button>
        <button
          class="search-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'search-btn' }"
          @click="doSearch(1)"
          :disabled="searching"
        >
          {{ searching ? '搜索中...' : '搜索' }}
        </button>
      </div>

      <div class="header-actions">
        <button
          class="icon-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'settings' }"
          @click="showSettingsModal = true"
          title="配置视频源"
        >⚙️ <span class="btn-label">设置</span></button>
        <button
          class="icon-btn fav-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'favorites' }"
          @click="openFavoritesModal"
          title="查看我的追番收藏"
        >
          ❤️ <span class="btn-label">追番</span> <span class="nav-badge">{{ favoritesCount }}</span>
        </button>
        <button
          class="icon-btn history-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'history' }"
          @click="openHistoryModal"
          title="查看观看历史记录"
        >
          🕒 <span class="btn-label">历史</span> <span class="nav-badge" v-if="historyCount > 0">{{ historyCount }}</span>
        </button>
        <button
          v-if="currentNavMode === 'vod'"
          class="icon-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'latest' }"
          @click="goHome"
          title="刷新全网最新更新"
        >✨ <span class="btn-label">最近更新</span></button>
      </div>
    </header>

    <!-- 3. 追番与历史记录抽屉弹窗 -->
    <UserLibraryModal
      :visible="showLibraryModal"
      :initialTab="libraryInitialTab"
      @close="showLibraryModal = false"
      @selectVideo="selectVideo"
      @continueHistory="continueFromHistory"
      @libraryChanged="favoritesVersion++; refreshLibraryCounts()"
    />

    <!-- 4. 设置与视频源弹窗 -->
    <SettingsModal
      :visible="showSettingsModal"
      @close="showSettingsModal = false"
      @saved="handleSettingsSaved"
    />

    <!-- 主体区域 -->
    <main class="app-body">
      <!-- 视频播放与选集区域 (仅在影视点播激活播放时呈现) -->
      <transition name="slide">
        <section v-if="activeVideo && currentNavMode === 'vod' && !isLivePlayback" class="active-player-section glass-panel">
          <div class="player-left" :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'player' }">
            <PlayerView
              :videoUrl="currentEpisodeUrl"
              :title="activeVideo.title"
              :epName="currentEpisodeName"
              :sourceName="currentLineName"
              :currentLineIdx="currentLineIndex"
              :initialTime="currentInitialTime"
              :isLive="isLivePlayback"
              :externalError="externalPlayerError"
              @close="closePlayer"
              @ended="playNextEpisode"
              @autoSwitchLine="handleAutoSwitchLine"
              @manualSwitchLine="handleManualLineRetry"
              @timeUpdate="handleTimeUpdate"
              @refreshLiveStream="handleRefreshLiveStream"
            />
          </div>

          <!-- 侧边栏：直播频道换台 或 点播剧集选择 -->
          <div class="player-right-panel">
            <div class="video-meta">
              <div class="meta-header">
                <div class="meta-title-box">
                  <h2>{{ activeVideo.title }}</h2>
                  <span class="playing-ep-badge" v-if="isLivePlayback">🔴 正在直播 · {{ currentEpisodeName }}</span>
                  <span class="playing-ep-badge" v-else-if="currentEpisodeName">▶ 正在播放：{{ currentEpisodeName }}</span>
                </div>
                <div class="meta-header-actions">
                  <button
                    v-if="!isLivePlayback"
                    class="fav-toggle-btn" 
                    :class="{ active: isCurrentFavorite }" 
                    @click="toggleFavorite"
                    :title="isCurrentFavorite ? '已追番 (点击取消)' : '点击追番'"
                  >
                    {{ isCurrentFavorite ? '💖 已追番' : '❤️ 追番' }}
                  </button>
                  <button 
                    v-else
                    class="fav-toggle-btn live-refresh-tag"
                    @click="handleRefreshLiveStream"
                    title="强制刷新当前频道直链"
                  >
                    🔄 刷新直链
                  </button>
                  <button
                    v-if="!isLivePlayback"
                    class="mobile-vod-back-btn"
                    @click="closePlayer"
                    title="返回列表"
                  >
                    ← 返回
                  </button>
                </div>
              </div>
              <div class="tags">
                <span class="tag tag-type">{{ activeVideo.type }}</span>
                <span class="tag" v-if="activeVideo.year">{{ activeVideo.year }}</span>
                <span class="tag" v-if="activeVideo.area">{{ activeVideo.area }}</span>
                <span class="tag tag-remarks" v-if="activeVideo.remarks">{{ activeVideo.remarks }}</span>
              </div>
              <p class="cast-line" v-if="activeVideo.director || activeVideo.actor">
                <span v-if="activeVideo.director">导演：{{ activeVideo.director }}</span>
                <span v-if="activeVideo.director && activeVideo.actor"> · </span>
                <span v-if="activeVideo.actor">主演：{{ activeVideo.actor }}</span>
              </p>
              <div class="desc-box" v-if="activeVideo.desc">
                <p class="desc" :class="{ 'is-expanded': isDescExpanded }" :title="activeVideo.desc">{{ activeVideo.desc }}</p>
                <button
                  v-if="activeVideo.desc.length > 48"
                  class="desc-toggle-btn"
                  @click="isDescExpanded = !isDescExpanded"
                >
                  {{ isDescExpanded ? '收起简介 ▴' : '展开全部 ▾' }}
                </button>
              </div>
            </div>

            <!-- 直播模式：电视频道快速换台列表 -->
            <div class="live-channel-picker" v-if="isLivePlayback">
              <div class="ep-header">
                <h3>📺 频道换台</h3>
                <span class="ep-count">共 {{ filteredLiveChannels.length }} 个频道</span>
              </div>
              <div class="live-sidebar-search">
                <input 
                  type="text" 
                  v-model="liveSidebarSearch" 
                  placeholder="搜索直播台换台..." 
                  class="live-side-input"
                />
              </div>
              <div class="live-sidebar-list">
                <button
                  v-for="ch in sidebarFilteredChannels"
                  :key="ch.id"
                  class="live-ch-btn"
                  :class="{ active: currentLiveChannel?.id === ch.id }"
                  @click="playLiveChannel(ch)"
                >
                  <img v-if="ch.logo" :src="ch.logo" class="live-ch-logo" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
                  <span class="live-ch-name" :title="ch.name">{{ ch.name }}</span>
                  <span class="live-ch-codec" :class="{ 'is-hevc': isHevcLabel(ch.codec) }" v-if="ch.codec">{{ ch.codec }}</span>
                </button>
              </div>
            </div>

            <!-- 点播模式：线路与剧集选择 -->
            <template v-else>
              <!-- 线路选择 -->
              <div class="line-selector" v-if="activeVideo.lines.length > 1">
                <label>选择播放线路：</label>
                <div class="line-tabs">
                  <button
                    v-for="(line, idx) in activeVideo.lines"
                    :key="idx"
                    :class="{
                      active: currentLineIndex === idx,
                      'is-tv-focused': isTvFocusActive && vodFocusArea === 'line' && focusedLineIndex === idx
                    }"
                    @click="switchLine(idx)"
                  >
                    {{ line.sourceName }}
                  </button>
                </div>
              </div>

              <!-- 剧集选集面板 (带多分组 Tab + 正倒序切换) -->
              <div class="episodes-selector">
                <div class="ep-header">
                  <div class="ep-header-left">
                    <h3>选集列表</h3>
                    <span class="ep-count">共 {{ currentEpisodes.length }} 集</span>
                  </div>
                  <button
                    v-if="currentEpisodes.length > 1"
                    class="ep-sort-btn"
                    @click="toggleEpisodesOrder"
                    :title="isEpisodesReversed ? '切换为正序 (1→N)' : '切换为倒序 (最新在前)'"
                  >
                    {{ isEpisodesReversed ? '⇅ 倒序' : '⇅ 正序' }}
                  </button>
                </div>

                <!-- 剧集较多时显示区间分段 (如 1-50, 51-100) -->
                <div class="ep-group-tabs" v-if="epGroups.length > 1">
                  <button
                    v-for="(grp, gIdx) in epGroups"
                    :key="gIdx"
                    :class="{
                      active: activeGroupIndex === gIdx,
                      'is-tv-focused': isTvFocusActive && vodFocusArea === 'group' && focusedGroupIndex === gIdx
                    }"
                    @click="activeGroupIndex = gIdx"
                  >
                    {{ grp.label }}
                  </button>
                </div>

                <!-- 当前区间的剧集按钮网格 -->
                <div class="episodes-grid">
                  <button
                    v-for="(ep, idx) in activeGroupEpisodes"
                    :key="ep.url + idx"
                    :class="{
                      active: currentEpisodeUrl === ep.url,
                      'is-tv-focused': isTvFocusActive && vodFocusArea === 'episode' && focusedEpisodeIndex === idx
                    }"
                    :title="ep.name"
                    @click="playEpisode(ep)"
                  >
                    <span class="ep-playing-mark" v-if="currentEpisodeUrl === ep.url">▶</span>
                    <span class="ep-btn-label">{{ ep.name }}</span>
                  </button>
                </div>
              </div>
            </template>
          </div>
        </section>
      </transition>

      <!-- 电视直播模式：专业 IPTV 经典布局 (左侧频道选择，右侧大屏播放) 与全屏沉浸模式 -->
      <section v-if="currentNavMode === 'live'" class="iptv-root-layout" :class="{ 'is-tv-fullscreen': isLiveFullscreen }">
        <!-- TV 专版全屏遥控浮层 (换台 OSD、半透明频道列表抽屉、TV 大屏主菜单) -->
        <TvLiveOverlay
          :channels="filteredLiveChannels"
          :currentChannel="currentLiveChannel"
          :currentCategory="selectedLiveCategory"
          :categories="liveCategories"
          :showOsd="showTvOsd"
          :showDrawer="showTvDrawer"
          :showMainMenu="showTvMainMenu"
          :channelNumberInput="tvChannelNumberInput"
          :favoritesCount="favoritesCount"
          :historyCount="historyCount"
          :isFullscreen="isLiveFullscreen"
          @selectChannel="playLiveChannel"
          @selectCategory="onTvSelectCategory"
          @prevChannel="playPrevChannel"
          @nextChannel="playNextChannel"
          @closeDrawer="showTvDrawer = false"
          @openDrawer="showTvDrawer = true"
          @closeMainMenu="showTvMainMenu = false"
          @openMainMenu="showTvMainMenu = true"
          @selectNavMode="switchNavMode"
          @openFavorites="openFavoritesModal"
          @openHistory="openHistoryModal"
          @openSettings="showSettingsModal = true"
          @exitFullscreen="isLiveFullscreen = false"
          @exitApp="forceExitApp"
        />

        <!-- 手机端频道选择遮罩（点击空白处关闭底部抽屉） -->
        <div
          v-if="showMobileLiveSheet"
          class="mobile-sheet-mask"
          @click="showMobileLiveSheet = false"
          @touchmove.prevent
        ></div>

        <!-- 左侧：IPTV 频道导航面板 (鼠标点击选择直播源 / 遥控器光标选台) -->
        <aside
          v-show="!isLiveFullscreen"
          class="iptv-sidebar glass-panel"
          :class="{ 'is-mobile-open': showMobileLiveSheet }"
        >
          <div class="iptv-sidebar-header">
            <div class="iptv-title-row">
              <div class="iptv-title-left">
                <span class="iptv-logo-icon">📺</span>
                <span class="iptv-title-text">电视直播</span>
              </div>
              <div class="iptv-title-actions">
                <span class="iptv-total-badge">{{ filteredLiveChannels.length }} 个频道</span>
                <button 
                  class="iptv-refresh-btn" 
                  @click="fetchLiveChannels(true)" 
                  title="重新同步最新直播源"
                  :disabled="loadingLiveChannels"
                >
                  <span :class="{ 'spin-icon': loadingLiveChannels }">🔄</span>
                </button>
                <button class="iptv-sheet-close" @click="showMobileLiveSheet = false" title="关闭选台">✕</button>
              </div>
            </div>

            <!-- 侧边栏搜索框 -->
            <div class="iptv-search-box">
              <span class="iptv-search-icon">🔍</span>
              <input
                type="text"
                v-model="liveSidebarSearch"
                placeholder="搜索直播台换台..."
                class="iptv-search-input"
              />
              <button 
                v-if="liveSidebarSearch" 
                class="iptv-search-clear" 
                @click="liveSidebarSearch = ''"
              >✕</button>
            </div>

            <!-- 侧边栏分类选择器：紧凑网格布局，全部分类完整可见 -->
            <div class="iptv-categories">
              <button
                v-for="(cat, cIdx) in liveCategories"
                :key="cat"
                class="iptv-cat-pill"
                :class="{ 
                  active: selectedLiveCategory === cat,
                  'is-tv-focused': isTvFocusActive && vodFocusArea !== 'header' && liveFocusArea === 'cat' && focusedLiveCatIndex === cIdx
                }"
                @click="selectLiveCategory(cat, cIdx)"
              >
                <span>{{ cat }}</span>
              </button>
            </div>
          </div>

          <!-- 频道垂直滚动列表 (支持鼠标直接点击播放，也支持遥控器上下键选择播放) -->
          <div class="iptv-channel-list">
            <div v-if="loadingLiveChannels" class="iptv-loading-state">
              <div class="cyber-spinner-mini"></div>
              <span>正在拉取高清直播源...</span>
            </div>
            <div v-else-if="filteredLiveChannels.length === 0" class="iptv-empty-state">
              <template v-if="selectedLiveCategory === '⭐ 常看'">
                <span>暂无收藏的常看频道</span>
                <span class="iptv-empty-sub">点击频道右侧的 ☆ 即可将常用台加入此处</span>
              </template>
              <span v-else>未匹配到相关电视频道</span>
            </div>
            <div
              v-else
              v-for="(ch, idx) in filteredLiveChannels"
              :key="ch.id"
              :ref="el => { if (idx === focusedLiveChannelIndex && liveFocusArea === 'channel') focusedLiveChannelEl = el }"
              class="iptv-channel-item"
              :class="{
                'is-active': currentLiveChannel?.id === ch.id,
                'is-switching': switchingChannelId === ch.id,
                'is-tv-focused': isTvFocusActive && vodFocusArea !== 'header' && liveFocusArea === 'channel' && focusedLiveChannelIndex === idx
              }"
              @click="selectLiveChannelFromList(ch, idx)"
            >
              <span class="iptv-item-index">{{ String(idx + 1).padStart(3, '0') }}</span>
              <div class="iptv-item-logo">
                <img v-if="ch.logo" :src="ch.logo" :alt="ch.name" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
                <span v-else class="iptv-item-fallback">📺</span>
              </div>
              <div class="iptv-item-content">
                <span class="iptv-item-name" :title="ch.name">{{ ch.name }}</span>
                <div class="iptv-item-sub">
                  <span class="iptv-sub-cat">{{ ch.category }}</span>
                  <span class="iptv-sub-intro" v-if="ch.intro">{{ ch.intro }}</span>
                </div>
              </div>
              <div class="iptv-item-status">
                <span class="iptv-codec-badge" :class="{ 'is-hevc': isHevcLabel(ch.codec) }" v-if="ch.codec">{{ ch.codec }}</span>
                <button
                  class="iptv-fav-star"
                  :class="{ 'is-starred': isLiveFavorite(ch.id) }"
                  @click.stop="toggleLiveFavorite(ch.id)"
                  :title="isLiveFavorite(ch.id) ? '取消常看收藏' : '加入常看收藏'"
                >
                  {{ isLiveFavorite(ch.id) ? '★' : '☆' }}
                </button>
                <span class="iptv-switching-tag" v-if="switchingChannelId === ch.id">连接中...</span>
                <div class="iptv-sound-wave" v-else-if="currentLiveChannel?.id === ch.id">
                  <span></span><span></span><span></span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        <!-- 右侧：电视播放舞台 -->
        <section class="iptv-main-stage">
          <!-- 正在播放频道 -->
          <template v-if="activeVideo && isLivePlayback">
          <div class="iptv-player-container">
            <div class="iptv-player-frame">
              <PlayerView
                :key="currentLiveChannel ? `${currentLiveChannel.id}_${liveStreamVersion}` : 'none'"
                :videoUrl="currentEpisodeUrl"
                :title="activeVideo.title"
                :epName="currentEpisodeName"
                :sourceName="currentLineName"
                :currentLineIdx="currentLineIndex"
                :reloadSeq="liveReloadSeq"
                :initialTime="currentInitialTime"
                :isLive="true"
                :liveCodec="currentLiveChannel?.codec"
                :externalError="externalPlayerError"
                @close="closeLivePlayer"
                @autoSwitchLine="handleAutoSwitchLine"
                @refreshLiveStream="handleRefreshLiveStream"
                @requestChannelSwitch="switchToH264Channel"
              />
            </div>

            <!-- 播放器下方详情与工具条 (非全屏时显示) -->
            <div class="iptv-channel-toolbar" v-if="!isLiveFullscreen && currentLiveChannel">
              <div class="iptv-current-brand">
                <div class="iptv-current-logo" v-if="currentLiveChannel.logo">
                  <img :src="currentLiveChannel.logo" :alt="currentLiveChannel.name" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
                </div>
                <div class="iptv-current-info">
                  <div class="iptv-current-title-row">
                    <h2>{{ currentLiveChannel.name }}</h2>
                    <span class="iptv-live-tag">LIVE 直播中</span>
                    <span class="iptv-cat-tag">{{ currentLiveChannel.category }}</span>
                    <span class="iptv-codec-tag" :class="{ 'is-hevc': isHevcLabel(currentLiveChannel.codec) }" v-if="currentLiveChannel.codec">{{ currentLiveChannel.codec }}</span>
                  </div>
                  <p class="iptv-current-desc">{{ currentLiveChannel.intro || '实时光纤直播专线 · 极速高清' }}</p>
                </div>
              </div>
              <div class="iptv-toolbar-actions">
                <button class="iptv-action-btn mobile-channel-btn" @click="showMobileLiveSheet = true">
                  📺 选台
                </button>
                <button class="iptv-action-btn iptv-step-btn" @click="playPrevChannel" title="上一台">
                  ◀ 上一台
                </button>
                <button class="iptv-action-btn iptv-step-btn" @click="playNextChannel" title="下一台">
                  下一台 ▶
                </button>
                <button
                  class="iptv-action-btn"
                  :class="{ 'is-fav-active': isLiveFavorite(currentLiveChannel.id) }"
                  @click="toggleLiveFavorite(currentLiveChannel.id)"
                  :title="isLiveFavorite(currentLiveChannel.id) ? '移出常看' : '收藏到常看'"
                >
                  {{ isLiveFavorite(currentLiveChannel.id) ? '★ 已收藏' : '☆ 收藏' }}
                </button>
                <button class="iptv-action-btn" @click="handleRefreshLiveStream" title="直链过期或画面卡顿？点击立即强制刷新直链">
                  🔄 刷新
                </button>
                <button class="iptv-action-btn fullscreen-btn" @click="isLiveFullscreen = true; showMobileLiveSheet = false" title="切换全屏沉浸播放 (F)">
                  ⛶ 全屏
                </button>
              </div>
            </div>
          </div>

          <!-- 手机 / 平板：播放器下方频道速选（填充竖屏空余空间，点一下直接换台） -->
          <div class="mobile-live-quick" v-if="!isLiveFullscreen && currentLiveChannel && quickLiveChannels.length > 0">
            <div class="mobile-quick-head">
              <span class="mobile-quick-title">📺 频道速选</span>
              <span class="mobile-quick-cat">{{ selectedLiveCategory }}</span>
              <button class="mobile-quick-all" @click="showMobileLiveSheet = true">全部频道 ›</button>
            </div>
            <div class="mobile-quick-grid">
              <button
                v-for="ch in quickLiveChannels"
                :key="`quick_${ch.id}`"
                class="mobile-quick-item"
                :class="{ 'is-active': currentLiveChannel?.id === ch.id }"
                @click="playLiveChannel(ch)"
              >
                <span class="mobile-quick-logo">
                  <img v-if="ch.logo" :src="ch.logo" :alt="ch.name" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
                  <span v-else class="mobile-quick-fallback">📺</span>
                </span>
                <span class="mobile-quick-name" :title="ch.name">{{ ch.name }}</span>
                <span class="mobile-quick-playing" v-if="currentLiveChannel?.id === ch.id">播放中</span>
              </button>
            </div>
          </div>
          </template>

          <!-- 未选择频道待机画面 -->
          <div v-else class="iptv-standby-screen glass-panel">
            <div class="iptv-standby-content">
              <div class="iptv-standby-icon">📺</div>
              <h2>电视直播同步就绪</h2>
              <p>支持央视各频、全国卫视、港澳台精选、国际欧美与影视体育专线</p>
              <button 
                v-if="filteredLiveChannels.length > 0" 
                class="iptv-play-first-btn" 
                @click="playLiveChannel(filteredLiveChannels[0])"
              >
                ▶ 立即播放首选频道（{{ filteredLiveChannels[0].name }}）
              </button>
            </div>
          </div>
        </section>
      </section>

      <section v-else class="video-catalog-section">
        <!-- 1. 首页精选推荐轮播横幅（桌面/手机/平板展示；TV 端直接露出分类与海报网格更高效） -->
        <div
          v-if="!isTvDevice && !searchKeyword.trim() && !loading && heroSlides.length > 0 && activeHeroSlide"
          class="home-hero-banner"
          @mouseenter="pauseHeroAutoplay"
          @mouseleave="resumeHeroAutoplay"
        >
          <div
            class="hero-backdrop"
            :style="{ backgroundImage: `url(${activeHeroSlide.cover})` }"
          ></div>
          <div class="hero-vignette"></div>

          <div class="hero-inner">
            <div class="hero-copy">
              <div class="hero-badges">
                <span class="hero-tag-hot">🔥 精选热播</span>
                <span class="hero-tag-meta" v-if="activeHeroSlide.type">{{ activeHeroSlide.type }}</span>
                <span class="hero-tag-meta" v-if="activeHeroSlide.year">{{ activeHeroSlide.year }}</span>
                <span class="hero-tag-meta" v-if="activeHeroSlide.remarks">{{ activeHeroSlide.remarks }}</span>
              </div>
              <h2 class="hero-title">{{ activeHeroSlide.title }}</h2>
              <p class="hero-desc">
                {{ activeHeroSlide.desc || (activeHeroSlide.actor ? '主演：' + activeHeroSlide.actor : '全网精选高清专线 · 点击立即开播') }}
              </p>
              <div class="hero-actions">
                <button class="hero-play-btn" @click="selectVideo(activeHeroSlide)">
                  <span>▶</span> 立即观看
                </button>
                <button
                  class="hero-fav-btn"
                  :class="{ active: isVideoFavorite(activeHeroSlide.id) }"
                  @click="toggleFavoriteForVideo(activeHeroSlide)"
                >
                  {{ isVideoFavorite(activeHeroSlide.id) ? '💖 已追番' : '❤️ 追番' }}
                </button>
              </div>
            </div>

            <div class="hero-poster-showcase" @click="selectVideo(activeHeroSlide)">
              <img :src="activeHeroSlide.cover" :alt="activeHeroSlide.title" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
              <div class="hero-poster-play">▶</div>
            </div>
          </div>

          <div class="hero-controls" v-if="heroSlides.length > 1">
            <button class="hero-arrow-btn" @click="prevHeroSlide" title="上一部">‹</button>
            <div class="hero-dots">
              <button
                v-for="(slide, sIdx) in heroSlides"
                :key="slide.id"
                class="hero-dot"
                :class="{ active: activeHeroIndex === sIdx }"
                @click="activeHeroIndex = sIdx"
                :title="slide.title"
              ></button>
            </div>
            <button class="hero-arrow-btn" @click="nextHeroSlide" title="下一部">›</button>
          </div>
        </div>

        <!-- 2. 「继续观看」横滑追剧条（基于真实观看历史） -->
        <div
          v-if="!searchKeyword.trim() && !loading && recentHistory.length > 0"
          class="continue-watch-section"
        >
          <div class="rail-header">
            <h3>🕒 继续观看</h3>
            <button class="rail-more-btn" @click="openHistoryModal">全部记录 ›</button>
          </div>
          <div class="continue-rail">
            <div
              v-for="h in recentHistory"
              :key="h.videoId + h.epUrl"
              class="continue-card glass-panel"
              @click="continueFromHistory(h)"
            >
              <div class="continue-thumb">
                <img :src="h.cover" :alt="h.videoTitle" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
                <div class="continue-play-pill">▶</div>
                <div class="continue-progress-track">
                  <div class="continue-progress-fill" :style="{ width: getHistoryPercent(h) + '%' }"></div>
                </div>
              </div>
              <div class="continue-info">
                <div class="continue-title" :title="h.videoTitle">{{ h.videoTitle }}</div>
                <div class="continue-sub">
                  <span>{{ h.epName }}</span>
                  <span v-if="h.duration > 0">· {{ getHistoryPercent(h) }}%</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 3. 频道分类筛选栏 & 列表标题 -->
        <div class="catalog-toolbar">
          <div class="section-title-bar">
            <h2>{{ currentSectionTitle }}</h2>
            <span class="result-count" v-if="displayedVideoList.length > 0">
              {{ !searchKeyword.trim() ? '已加载 ' + displayedVideoList.length + ' 部影片' : '共找到 ' + displayedVideoList.length + ' 部影片' }}
            </span>
          </div>

          <div v-if="!searchKeyword.trim() && vodCategories.length > 1" class="vod-cat-pills">
            <button
              v-for="cat in vodCategories"
              :key="cat"
              class="vod-cat-pill"
              :class="{
                active: selectedVodCategory === cat,
                'is-tv-focused': isTvFocusActive && vodFocusArea === 'vod-cat' && selectedVodCategory === cat
              }"
              @click="selectedVodCategory = cat"
            >
              {{ cat }}
            </button>
          </div>
        </div>

        <!-- Loading 动态加载全效动画区 -->
        <div v-if="loading" class="loading-full-wrapper">
          <div class="loading-modal-card glass-panel">
            <div class="cyber-spinner">
              <div class="ring ring-outer"></div>
              <div class="ring ring-inner"></div>
              <div class="center-icon">🎬</div>
            </div>
            <div class="loading-text">
              <h3>全网影视资源加载中...</h3>
              <p>正在连接 1080P 蓝光原画 CDN 节点拉取数据</p>
            </div>
          </div>

          <!-- 扫光骨架图网格 -->
          <div class="skeleton-grid">
            <div v-for="i in 10" :key="i" class="skeleton-card glass-panel">
              <div class="skeleton-cover shimmer"></div>
              <div class="skeleton-info">
                <div class="skeleton-line skeleton-title shimmer"></div>
                <div class="skeleton-line skeleton-sub shimmer"></div>
              </div>
            </div>
          </div>
        </div>

        <!-- 影片卡片网格 (最近更新模式启用瀑布流样式) -->
        <div
          v-else-if="displayedVideoList.length > 0"
          :class="['video-grid', { 'waterfall-mode': !searchKeyword.trim() }]"
        >
          <div
            v-for="(item, vIdx) in displayedVideoList"
            :key="item.id"
            class="video-card glass-panel"
            :class="{ 'is-tv-focused': isTvFocusActive && currentNavMode === 'vod' && !activeVideo && vodFocusArea === 'grid' && focusedVodIndex === vIdx }"
            @click="selectVideo(item)"
          >
            <div class="cover-wrapper">
              <img :src="item.cover" :alt="item.title" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="onImageError" />
              <div class="cover-vignette"></div>
              <div class="cover-overlay">
                <span class="play-icon-circle">▶</span>
              </div>
              <!-- 最新第几集 / 状态 Badge -->
              <span class="ep-badge" v-if="item.remarks">{{ item.remarks }}</span>
              <span class="type-badge" v-else>{{ item.type }}</span>
            </div>
            <div class="card-info">
              <h3 class="title" :title="item.title">{{ item.title }}</h3>
              <div class="card-meta">
                <span class="meta-type">{{ item.type }}</span>
                <span class="meta-time" v-if="item.year || item.updateTime">{{ item.year || item.updateTime }}</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 无数据空状态 -->
        <div v-else class="empty-state glass-panel">
          <div class="empty-icon">📺</div>
          <h3>{{ selectedVodCategory !== '全部' && !searchKeyword.trim() ? `「${selectedVodCategory}」分类暂无已加载影片` : '未找到相关影视资源' }}</h3>
          <p v-if="selectedVodCategory !== '全部' && !searchKeyword.trim()">
            <button class="empty-reset-btn" @click="selectedVodCategory = '全部'">查看全部影片</button>
          </p>
          <p v-else>尝试搜索其他关键词，或点击顶部品牌 Logo 返回首页。</p>
        </div>

        <!-- 滚动触底自动瀑布流加载指示栏 -->
        <div v-if="videoList.length > 0 && !searchKeyword.trim() && selectedVodCategory === '全部'" class="auto-load-bar">
          <div v-if="loadingMore" class="auto-load-spinner">
            <div class="audio-wave">
              <span></span>
              <span></span>
              <span></span>
              <span></span>
              <span></span>
            </div>
            <span>正在自动加载下一页精彩影片 (当前已加载至第 {{ currentPage }} 页)...</span>
          </div>
          <div v-else class="auto-load-tip">
            ⬇ 往下滚动自动瀑布流加载更多最新更新影片
          </div>
        </div>
      </section>
    </main>

    <!-- 全局悬浮提示 Toast -->
    <transition name="toast-fade">
      <div v-if="toastMessage" class="global-toast-banner glass-panel">
        <span class="toast-icon">ℹ️</span>
        <span class="toast-text">{{ toastMessage }}</span>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount, shallowRef, defineAsyncComponent } from 'vue';
import type { VideoDetail, VideoEpisode, VideoSourceLine } from './types/video';
import { VideoService } from './services/videoService';
import { UserLibraryService, type WatchHistoryItem } from './services/userLibraryService';
import type { LiveChannel, LiveCategory } from './types/live';
import { LiveTvService } from './services/liveTvService';
import { onImageError } from './utils/image';
import { normalizeTitle } from './utils/text';
import { findNextPlayableLineIndex, findPreferredLineIndex, isDirectVideoUrl, normalizePlayUrl } from './utils/video';
import TitleBar from './components/TitleBar.vue';
import UserLibraryModal from './components/UserLibraryModal.vue';
import SettingsModal from './components/SettingsModal.vue';
import TvLiveOverlay from './components/TvLiveOverlay.vue';
import { TvRemoteService } from './services/tvRemoteService';
import { useTvRemote } from './composables/useTvRemote';
import { lockLandscape, unlockOrientation, setImmersive } from './services/screenOrientation';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

// 播放器内核（ArtPlayer + Hls.js）按需加载，避免拖慢首屏
const PlayerView = defineAsyncComponent(() => import('./components/PlayerView.vue'));

// 当前版本号（构建时由 vite.config.ts 从 package.json 注入）
const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

// 判断频道编码是否为 HEVC/H.265（用于在频道列表中用醒目颜色提示，避免选中后只有声音）
const isHevcLabel = (codec?: string) => /h\.?265|hevc|hvc1|hev1/i.test(codec || '');

// 响应式状态
const isElectron = ref(typeof window !== 'undefined' && Boolean(window.electronAPI));
const searchKeyword = ref('');
const videoList = shallowRef<VideoDetail[]>([]);
const loading = ref(false);
const loadingMore = ref(false);
const currentPage = ref(1);
const currentSectionTitle = ref('全网最近更新 (瀑布流预加载)');

// 导航主模式：影视点播 (vod) 或 电视直播 (live)
// 电视端（Android TV / 电视盒子）开机默认进入电视直播，手机与桌面端沿用上次模式
const isTvDevice = TvRemoteService.isTvDevice();
const savedNavMode = typeof localStorage !== 'undefined' ? localStorage.getItem('NEXUS_LAST_MODE') as ('vod' | 'live') | null : null;
const currentNavMode = ref<'vod' | 'live'>(isTvDevice ? 'live' : (savedNavMode || 'vod'));

// 电视直播状态
const liveChannels = shallowRef<LiveChannel[]>([]);
const loadingLiveChannels = ref(false);
const selectedLiveCategory = ref<LiveCategory>('全部');
const liveCategories: LiveCategory[] = [
  '全部',
  '⭐ 常看',
  '港澳台',
  '台湾精选',
  '新闻资讯',
  '影视综合',
  '体育赛事',
  '少儿动画',
  '纪录探索',
  '新马东南亚',
  '国际欧美'
];
const LIVE_FAV_STORAGE_KEY = 'NEXUS_FAVORITE_LIVE_IDS';
const loadFavoriteLiveIds = (): number[] => {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(LIVE_FAV_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'number') : [];
  } catch {
    return [];
  }
};
const favoriteLiveIds = ref<number[]>(loadFavoriteLiveIds());
const isLiveFavorite = (id: number) => favoriteLiveIds.value.includes(id);
const toggleLiveFavorite = (id: number) => {
  const idx = favoriteLiveIds.value.indexOf(id);
  if (idx >= 0) {
    favoriteLiveIds.value.splice(idx, 1);
  } else {
    favoriteLiveIds.value.unshift(id);
  }
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LIVE_FAV_STORAGE_KEY, JSON.stringify(favoriteLiveIds.value));
    } catch {}
  }
};

const currentLiveChannel = ref<LiveChannel | null>(null);
const switchingChannelId = ref<number | null>(null);
const isLivePlayback = ref(false);
const liveSidebarSearch = ref('');
const liveStreamVersion = ref(0);
const liveReloadSeq = ref(0);

// 全局浮层提示 Toast 状态与触发方法
const toastMessage = ref('');
let toastTimer: any = null;
const showToast = (msg: string, duration: number = 3500) => {
  // 相同内容 15 秒内只弹一次，避免连点频道时提示刷屏
  if (msg === toastMessage.value && toastTimer) return;
  toastMessage.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMessage.value = '';
    toastTimer = null;
  }, duration);
};

// 当前正在播放的影片与线路集数状态
const activeVideo = ref<VideoDetail | null>(null);
const currentLineIndex = ref(0);
const currentEpisodeName = ref('');
const currentEpisodeUrl = ref('');
const currentInitialTime = ref(0);
const isDescExpanded = ref(false);
const isEpisodesReversed = ref(false);

// 追番与历史记录弹窗
const showLibraryModal = ref(false);
const libraryInitialTab = ref<'favorites' | 'history'>('favorites');

const showSettingsModal = ref(false);

// 手机端直播选台底部抽屉（仅小屏 UI，与 TV 遥控焦点逻辑互不影响）
const showMobileLiveSheet = ref(false);

const handleSettingsSaved = () => {
  VideoService.clearCache();
  loadLatestUpdates(1, true);
};

const favoritesCount = ref(0);
const historyCount = ref(0);
const favoritesVersion = ref(0);

const refreshLibraryCounts = () => {
  favoritesCount.value = UserLibraryService.getFavorites().length;
  historyCount.value = UserLibraryService.getHistory().length;
};

const isCurrentFavorite = computed(() => {
  // 依赖 favoritesVersion 激活 Vue 响应式依赖追踪
  favoritesVersion.value;
  if (!activeVideo.value) return false;
  return UserLibraryService.isFavorite(activeVideo.value.id);
});

const isVideoFavorite = (videoId: string) => {
  favoritesVersion.value;
  return UserLibraryService.isFavorite(videoId);
};

const toggleFavorite = () => {
  if (!activeVideo.value) return;
  UserLibraryService.toggleFavorite(activeVideo.value);
  favoritesVersion.value++;
  refreshLibraryCounts();
};

const toggleFavoriteForVideo = (video: VideoDetail) => {
  UserLibraryService.toggleFavorite(video);
  favoritesVersion.value++;
  refreshLibraryCounts();
};

// 首页「继续观看」横滑列表（依赖 historyCount / favoritesVersion 实现动态同步）
const recentHistory = computed(() => {
  historyCount.value;
  favoritesVersion.value;
  return UserLibraryService.getHistory().slice(0, 10);
});

const getHistoryPercent = (item: WatchHistoryItem): number => {
  if (!item.duration || item.duration <= 0) return 0;
  return Math.min(100, Math.max(2, Math.round((item.currentTime / item.duration) * 100)));
};

// 首页精选推荐轮播（取前 5 部有封面的最新更新影片）
const heroSlides = computed(() =>
  videoList.value.filter(v => Boolean(v.cover)).slice(0, 5)
);
const activeHeroIndex = ref(0);
const activeHeroSlide = computed(() => {
  const list = heroSlides.value;
  if (list.length === 0) return null;
  return list[activeHeroIndex.value % list.length] || list[0];
});
let heroAutoplayTimer: ReturnType<typeof setInterval> | null = null;
const isHeroPaused = ref(false);

const nextHeroSlide = () => {
  if (heroSlides.value.length <= 1) return;
  activeHeroIndex.value = (activeHeroIndex.value + 1) % heroSlides.value.length;
};

const prevHeroSlide = () => {
  const len = heroSlides.value.length;
  if (len <= 1) return;
  activeHeroIndex.value = (activeHeroIndex.value - 1 + len) % len;
};

const pauseHeroAutoplay = () => {
  isHeroPaused.value = true;
};

const resumeHeroAutoplay = () => {
  isHeroPaused.value = false;
};

const startHeroAutoplay = () => {
  if (heroAutoplayTimer) clearInterval(heroAutoplayTimer);
  heroAutoplayTimer = setInterval(() => {
    if (!isHeroPaused.value && currentNavMode.value === 'vod' && !activeVideo.value && !searchKeyword.value.trim() && heroSlides.value.length > 1) {
      nextHeroSlide();
    }
  }, 6000);
};

// 首页频道分类筛选
type VodFilterCategory = '全部' | '剧集' | '电影' | '动漫' | '综艺' | '纪录片';
const VOD_CATEGORY_RULES: { label: Exclude<VodFilterCategory, '全部'>; pattern: RegExp }[] = [
  { label: '剧集', pattern: /剧|连续|国产|港|台|欧美|日|韩|泰|海外/ },
  { label: '电影', pattern: /电影|动作|喜剧|爱情|科幻|恐怖|剧情|战争|悬疑|惊悚|犯罪|片$/ },
  { label: '动漫', pattern: /动漫|动画|番剧|里番/ },
  { label: '综艺', pattern: /综艺|真人秀|脱口秀/ },
  { label: '纪录片', pattern: /纪录/ },
];
const selectedVodCategory = ref<VodFilterCategory>('全部');

const matchVodCategory = (typeText: string, cat: VodFilterCategory): boolean => {
  if (cat === '全部') return true;
  const rule = VOD_CATEGORY_RULES.find(r => r.label === cat);
  return rule ? rule.pattern.test(typeText || '') : true;
};

const vodCategories = computed<VodFilterCategory[]>(() => {
  const list = videoList.value;
  const cats: VodFilterCategory[] = ['全部'];
  for (const rule of VOD_CATEGORY_RULES) {
    if (list.some(item => rule.pattern.test(item.type || ''))) {
      cats.push(rule.label);
    }
  }
  return cats;
});

const displayedVideoList = computed(() => {
  if (searchKeyword.value.trim() || selectedVodCategory.value === '全部') {
    return videoList.value;
  }
  return videoList.value.filter(item => matchVodCategory(item.type, selectedVodCategory.value));
});

watch(vodCategories, (cats) => {
  if (!cats.includes(selectedVodCategory.value)) {
    selectedVodCategory.value = '全部';
  }
});

const openFavoritesModal = () => {
  libraryInitialTab.value = 'favorites';
  showLibraryModal.value = true;
};

const openHistoryModal = () => {
  libraryInitialTab.value = 'history';
  showLibraryModal.value = true;
};

// 观看历史节流写入：每 5 秒最多落盘一次，直播不写入历史
const HISTORY_SAVE_INTERVAL = 5000;
let historySaveTimer: ReturnType<typeof setTimeout> | null = null;
let lastHistorySaveAt = 0;
let pendingHistory: Omit<WatchHistoryItem, 'updatedAt'> | null = null;

const persistPendingHistory = () => {
  if (!pendingHistory) return;
  UserLibraryService.saveWatchHistory(pendingHistory);
  pendingHistory = null;
  lastHistorySaveAt = Date.now();
  refreshLibraryCounts();
};

const flushHistory = () => {
  if (historySaveTimer) {
    clearTimeout(historySaveTimer);
    historySaveTimer = null;
  }
  persistPendingHistory();
};

const handleTimeUpdate = (data: { currentTime: number; duration: number }) => {
  if (
    !activeVideo.value ||
    !currentEpisodeUrl.value ||
    isLivePlayback.value ||
    activeVideo.value.id.startsWith('live_')
  ) return;

  pendingHistory = {
    videoId: activeVideo.value.id,
    videoTitle: activeVideo.value.title,
    cover: activeVideo.value.cover,
    type: activeVideo.value.type,
    lineIdx: currentLineIndex.value,
    lineName: currentLineName.value,
    epName: currentEpisodeName.value,
    epUrl: currentEpisodeUrl.value,
    currentTime: data.currentTime,
    duration: data.duration,
  };
  lastPlaybackTime.value = data.currentTime;

  const elapsed = Date.now() - lastHistorySaveAt;
  if (elapsed >= HISTORY_SAVE_INTERVAL) {
    if (historySaveTimer) {
      clearTimeout(historySaveTimer);
      historySaveTimer = null;
    }
    persistPendingHistory();
  } else if (!historySaveTimer) {
    historySaveTimer = setTimeout(() => {
      historySaveTimer = null;
      persistPendingHistory();
    }, HISTORY_SAVE_INTERVAL - elapsed);
  }
};

const continueFromHistory = (historyItem: WatchHistoryItem) => {
  // 查找影片对象
  const targetVideo = videoList.value.find(v => v.id === historyItem.videoId) || {
    id: historyItem.videoId,
    title: historyItem.videoTitle,
    cover: historyItem.cover,
    type: historyItem.type,
    year: '',
    area: '',
    actor: '',
    director: '',
    desc: '从观看历史中恢复播放',
    remarks: '',
    updateTime: '',
    lines: [
      {
        sourceName: historyItem.lineName || '默认线路',
        episodes: [{ name: historyItem.epName, url: historyItem.epUrl }]
      }
    ]
  };

  // 走完整的全网多线路节点补全逻辑，而非强塞假对象
  selectVideo(targetVideo as VideoDetail);
};

// 剧集分组
const activeGroupIndex = ref(0);
const GROUP_SIZE = 50;

// 追踪已尝试的线路索引，防止死循环无限切换
const triedLineIndices = ref<Set<number>>(new Set());
// 最近一次播放进度（秒）：自动/手动切线时用于无缝续播到同一位置
const lastPlaybackTime = ref(0);

// 按播放地址反查线路与剧集：历史记录中的 lineIdx 可能因后台补全多源而重排，
// 以 epUrl 为准最可靠，lineIdx 只作为兜底。
const findLineIndexByEpisodeUrl = (lines: VideoSourceLine[] | undefined, url: string): number => {
  const target = normalizePlayUrl(url || '');
  if (!target || !Array.isArray(lines)) return -1;
  return lines.findIndex(line => (line.episodes || []).some(ep => normalizePlayUrl(ep.url) === target));
};

const findEpisodeByUrl = (
  line: VideoSourceLine | undefined,
  url: string
): VideoEpisode | undefined => {
  const target = normalizePlayUrl(url || '');
  if (!target || !line) return undefined;
  return (line.episodes || []).find(ep => normalizePlayUrl(ep.url) === target);
};

// 导航模式切换
const switchNavMode = (mode: 'vod' | 'live') => {
  if (currentNavMode.value !== mode) {
    // 取消未完成的直播切台请求，防止异步返回后误切入播放状态
    switchingChannelId.value = null;
    // 播放视频源切换直播源就关闭点播，播放直播源切换到视频源就关闭直播
    if (activeVideo.value) {
      closePlayer();
    }
    if (mode === 'vod') {
      isLivePlayback.value = false;
    }
    currentNavMode.value = mode;
    isLiveFullscreen.value = false;
    showMobileLiveSheet.value = false;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('NEXUS_LAST_MODE', mode);
    }
    searchKeyword.value = '';
    if (mode === 'live') {
      if (liveChannels.value.length === 0) {
        fetchLiveChannels().then(() => {
          if (currentNavMode.value === 'live' && filteredLiveChannels.value.length > 0 && !activeVideo.value) {
            playLiveChannel(filteredLiveChannels.value[0]);
          }
        });
      } else if (filteredLiveChannels.value.length > 0 && !activeVideo.value) {
        playLiveChannel(filteredLiveChannels.value[0]);
      }
    } else {
      if (videoList.value.length === 0) {
        loadLatestUpdates(1);
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
};

// 获取直播频道列表
const fetchLiveChannels = async (forceRefresh: boolean = false) => {
  loadingLiveChannels.value = true;
  try {
    const list = await LiveTvService.getChannels(forceRefresh);
    liveChannels.value = list;
  } catch (e) {
    console.error('获取直播频道列表失败:', e);
  } finally {
    loadingLiveChannels.value = false;
  }
};

// 过滤后的直播频道列表
const filteredLiveChannels = computed(() => {
  let list = liveChannels.value;
  if (selectedLiveCategory.value === '⭐ 常看') {
    const favSet = new Set(favoriteLiveIds.value);
    list = list.filter(c => favSet.has(c.id));
  } else if (selectedLiveCategory.value !== '全部') {
    if (selectedLiveCategory.value === '港澳台') {
      list = list.filter(c => c.category === '港澳台' || c.category === '台湾精选');
    } else {
      list = list.filter(c => c.category === selectedLiveCategory.value);
    }
  }

  const kw = (liveSidebarSearch.value || searchKeyword.value).trim().toLowerCase();
  if (kw) {
    list = list.filter(c => 
      c.name.toLowerCase().includes(kw) || 
      (c.intro && c.intro.toLowerCase().includes(kw)) ||
      c.category.toLowerCase().includes(kw)
    );
  }
  return list;
});

// 侧边栏换台过滤列表
const sidebarFilteredChannels = computed(() => {
  const kw = liveSidebarSearch.value.trim().toLowerCase();
  if (!kw) return filteredLiveChannels.value;
  return filteredLiveChannels.value.filter(c => 
    c.name.toLowerCase().includes(kw) || 
    (c.intro && c.intro.toLowerCase().includes(kw))
  );
});

// 手机 / 平板端“频道速选”网格：当前分类下最多 12 个频道，正在播放的频道固定排第一。
// 列数随窗口宽度变化（2/3/4 列），行数保持在 4-6 行，避免拉伸过高或页面溢出。
const quickChannelCount = ref(12);
const updateQuickChannelCount = () => {
  const w = typeof window !== 'undefined' ? window.innerWidth : 900;
  // <600px：2 列 × 6 行；600-799px：3 列 × 4 行；>=800px：4 列 × 5 行
  quickChannelCount.value = w >= 800 ? 20 : 12;
};
const quickLiveChannels = computed(() => {
  const list = filteredLiveChannels.value;
  const current = currentLiveChannel.value;
  const count = quickChannelCount.value;
  if (!current) return list.slice(0, count);
  return [current, ...list.filter(ch => ch.id !== current.id)].slice(0, count);
});

// 点击播放直播频道 (自动获取直链并在右侧播放窗口即时呈现)
const playLiveChannel = async (channel: LiveChannel) => {
  try {
    currentNavMode.value = 'live';
    isLivePlayback.value = true;
    switchingChannelId.value = channel.id;

    // 无论桌面端还是移动端，点击频道立即平滑对齐播放窗口
    nextTick(() => {
      const targetEl = document.querySelector('.iptv-main-stage') || document.querySelector('.iptv-player-container');
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    // 获取同款直链 (自动带防盗签名与自动鉴权握手)
    const streamUrl = await LiveTvService.getStreamUrl(channel.id);

    // 确保当前依然停留在直播模式且未切换至其他频道（防异步返回错位）
    if (switchingChannelId.value === channel.id && currentNavMode.value === 'live') {
      switchingChannelId.value = null;
      externalPlayerError.value = '';
      currentLiveChannel.value = channel;
      currentEpisodeName.value = channel.name;
      currentEpisodeUrl.value = streamUrl;
      activeVideo.value = {
        id: `live_${channel.id}`,
        title: channel.name,
        cover: channel.logo || '',
        type: `电视直播 · ${channel.category}`,
        year: '实时',
        area: channel.category,
        actor: '',
        director: '',
        desc: channel.intro || '实时光纤直播专线 · 自动刷新防过期',
        remarks: channel.codec || '1080P 原画',
        updateTime: 'LIVE',
        lines: [
          {
            sourceName: '极速直链',
            episodes: [{ name: channel.name, url: streamUrl }]
          }
        ]
      };
      currentLineIndex.value = 0;
      currentInitialTime.value = 0;
      liveReloadSeq.value = 0;
      liveStreamVersion.value++;
      savePlayingState();
      triggerTvOsd();
    }
  } catch (err: any) {
    console.warn('播放直播频道暂时不可用:', err);
    switchingChannelId.value = null;
    showLiveErrorToast(`⚠️ ${err?.message || `频道 [${channel.name}] 连接超时，请切换其他频道或重试`}`);
  }
};

const closeLivePlayer = () => {
  bumpPlayGeneration();
  lastPlaybackTime.value = 0;
  flushHistory();
  activeVideo.value = null;
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  currentEpisodeUrl.value = '';
  savePlayingState();
};

// hd.rip 限流提示去重：每个冷却期（约 2 分钟）只弹一次，避免每次点频道都刷屏
let lastHdripThrottleToastAt = 0;
const showLiveErrorToast = (msg: string) => {
  const now = Date.now();
  if (msg.includes('限流')) {
    if (now - lastHdripThrottleToastAt < 110000) return;
    lastHdripThrottleToastAt = now;
  }
  showToast(msg, 3500);
};

// 当前设备无法解码 HEVC 时：自动切到同分类中最近的 H.264 频道
const switchToH264Channel = () => {
  const list = filteredLiveChannels.value;
  if (!list.length) return;
  const currentId = currentLiveChannel.value?.id;
  const isH264 = (codec?: string) => !codec || !/h\.?265|hevc|hvc1|hev1/i.test(codec);
  const start = Math.max(0, list.findIndex(c => c.id === currentId));
  for (let step = 1; step <= list.length; step++) {
    const candidate = list[(start + step) % list.length];
    if (candidate.id !== currentId && isH264(candidate.codec)) {
      showToast(`已切换到 H.264 频道：${candidate.name}`, 2500);
      playLiveChannel(candidate);
      return;
    }
  }
  showToast('当前分类下没有可用的 H.264 频道，请切换其他分类再试', 3000);
};

// 自动或手动强制刷新频道直链
let lastLiveRefreshAt = 0;
const handleRefreshLiveStream = async (manualOrEvent?: boolean | Event) => {
  const targetChannel = currentLiveChannel.value;
  if (!targetChannel) return;
  const isManual =
    manualOrEvent === true ||
    (typeof Event !== 'undefined' && manualOrEvent instanceof Event);
  // 3 秒冷却仅限看门狗/异常自动重连，避免叠在一起连续触发；用户手动点击刷新立即执行
  if (!isManual && Date.now() - lastLiveRefreshAt < 3000) return;
  lastLiveRefreshAt = Date.now();
  console.log('[Live] 触发强制刷新频道直链:', targetChannel.name, isManual ? '(手动)' : '(自动)');
  showToast(`正在刷新 [${targetChannel.name}] 直链...`, 2000);
  try {
    const freshUrl = await LiveTvService.refreshStreamUrl(targetChannel.id);
    if (currentLiveChannel.value?.id !== targetChannel.id || currentNavMode.value !== 'live') {
      return;
    }
    externalPlayerError.value = '';
    currentEpisodeUrl.value = freshUrl;
    if (activeVideo.value && activeVideo.value.lines[0]?.episodes[0]) {
      activeVideo.value.lines[0].episodes[0].url = freshUrl;
    }
    // 即使新直链与旧字符串相同，也通过 liveReloadSeq 原地重建播放器管线；
    // 同时不递增 liveStreamVersion，保留组件内的 liveRetryCount 防止无限重连。
    liveReloadSeq.value++;
    savePlayingState();
    showToast(`✅ 直链刷新成功`, 2000);
  } catch (err: any) {
    console.error('[Live] 强制刷新直链失败:', err);
    const msg = err?.message || '刷新直链失败，请稍后重试';
    externalPlayerError.value = msg;
    showLiveErrorToast(`❌ ${msg}`);
  }
};

// 点击 Logo 一键返回首页
const goHome = () => {
  closePlayer();
  searchKeyword.value = '';
  selectedVodCategory.value = '全部';
  if (currentNavMode.value === 'vod') {
    loadLatestUpdates(1);
  } else {
    selectedLiveCategory.value = '全部';
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
};

const externalPlayerError = ref('');
const failedLineUrls = ref<Set<string>>(new Set());
const pendingAutoSwitch = ref(false);
const multiLineForceQueried = ref(false);
// 播放代次：每次换片 / 换线 / 换集都自增。异步补全源返回后若代次已变化，直接丢弃结果，
// 避免「刚切到可用线路又被上一轮失败请求切走」。
const playGeneration = ref(0);
const bumpPlayGeneration = () => {
  playGeneration.value++;
};

// 自动线路故障转移（当某条线路超时/报错/无法播放时自动切到下一可用源）
// failedUrl 由播放器透传：若当前播放地址已不是失败的那条，说明线路已切换，忽略这次迟到的请求。
const handleAutoSwitchLine = async (failedUrl?: string) => {
  if (!activeVideo.value || activeVideo.value.lines.length === 0) return;
  if (
    failedUrl &&
    currentEpisodeUrl.value &&
    normalizePlayUrl(currentEpisodeUrl.value) !== normalizePlayUrl(failedUrl)
  ) {
    return; // 迟到的失败通知，当前线路已经变了
  }
  const generation = playGeneration.value;
  const videoId = activeVideo.value.id;
  const lines = activeVideo.value.lines;
  triedLineIndices.value.add(currentLineIndex.value);
  if (currentEpisodeUrl.value) {
    failedLineUrls.value.add(normalizePlayUrl(currentEpisodeUrl.value));
  }

  const nextLineIndex = findNextPlayableLineIndex(
    lines,
    currentLineIndex.value,
    triedLineIndices.value,
    currentEpisodeName.value,
    failedLineUrls.value
  );

  if (nextLineIndex !== -1) {
    pendingAutoSwitch.value = false;
    externalPlayerError.value = '';
    console.log(`[Auto Failover]: 线路 ${currentLineIndex.value + 1} 无法播放，自动切至线路 ${nextLineIndex + 1} (${lines[nextLineIndex].sourceName})`);
    switchLine(nextLineIndex, { auto: true });
    showToast(`🔄 已自动切换至备用线路：${lines[nextLineIndex].sourceName}`, 2500);
    return;
  }

  // 当前已有线路都试完了，但可能还没拉取全网所有开启的备用源：强制再全网搜索补全一次
  if (!multiLineForceQueried.value) {
    multiLineForceQueried.value = true;
    pendingAutoSwitch.value = true;
    try {
      const fullVideo = await VideoService.ensureMultiLineVideo(activeVideo.value, true);
      if (
        generation !== playGeneration.value ||
        !activeVideo.value ||
        activeVideo.value.id !== videoId ||
        isLivePlayback.value
      ) return;
      activeVideo.value = fullVideo;
      const retryIdx = findNextPlayableLineIndex(
        fullVideo.lines,
        currentLineIndex.value,
        triedLineIndices.value,
        currentEpisodeName.value,
        failedLineUrls.value
      );
      if (retryIdx !== -1) {
        pendingAutoSwitch.value = false;
        externalPlayerError.value = '';
        console.log(`[Auto Failover]: 补全全网源后自动切至线路 ${retryIdx + 1} (${fullVideo.lines[retryIdx].sourceName})`);
        switchLine(retryIdx, { auto: true });
        showToast(`🔄 已自动切换至备用线路：${fullVideo.lines[retryIdx].sourceName}`, 2500);
        return;
      }
    } catch (e) {
      console.warn('[Auto Failover] 拉取全网备用源失败:', e);
    }
  }

  if (generation !== playGeneration.value) return;
  pendingAutoSwitch.value = false;
  externalPlayerError.value = '当前影片的所有可用视频源均暂时无法播放，请尝试手动切线或稍后重试';
  showToast('⚠️ 所有备用视频源均暂时无法播放', 3000);
  console.warn('[Auto Failover]: 已尝试全部可用线路，均无法播放');
};

// 错误遮罩上的「切换备用线路」：用户手动触发时允许重新走一遍全部线路与全网补全
const handleManualLineRetry = () => {
  if (!activeVideo.value || activeVideo.value.lines.length === 0) return;
  bumpPlayGeneration();
  triedLineIndices.value = new Set([currentLineIndex.value]);
  failedLineUrls.value.clear();
  multiLineForceQueried.value = false;
  pendingAutoSwitch.value = false;
  externalPlayerError.value = '';
  void handleAutoSwitchLine();
};

// 播放状态持久化存储 (防止刷新 F5 重置回首页)
const savePlayingState = () => {
  if (typeof sessionStorage === 'undefined') return;

  if (activeVideo.value) {
    const line = activeVideo.value.lines[currentLineIndex.value] || activeVideo.value.lines[0];
    const state = {
      // 只保存当前线路，避免把整部剧集树写进 sessionStorage 造成配额压力
      video: {
        id: activeVideo.value.id,
        title: activeVideo.value.title,
        cover: activeVideo.value.cover,
        type: activeVideo.value.type,
        year: activeVideo.value.year,
        area: activeVideo.value.area,
        actor: activeVideo.value.actor,
        director: activeVideo.value.director,
        desc: activeVideo.value.desc,
        remarks: activeVideo.value.remarks,
        updateTime: activeVideo.value.updateTime,
        lines: line ? [{
          sourceName: line.sourceName,
          episodes: line.episodes,
        }] : [],
      },
      lineIdx: 0,
      epName: currentEpisodeName.value,
      epUrl: currentEpisodeUrl.value,
      initialTime: currentInitialTime.value,
      isLive: isLivePlayback.value,
      liveChannel: currentLiveChannel.value,
    };

    try {
      sessionStorage.setItem('NEXUS_PLAYING_STATE', JSON.stringify(state));
    } catch (e) {
      console.warn('保存播放状态失败:', e);
    }

    // 使用 replaceState 避免每切一集都污染浏览器/系统返回栈
    try {
      const hash = `#play=${encodeURIComponent(activeVideo.value.id)}&ep=${encodeURIComponent(currentEpisodeName.value)}`;
      history.replaceState(null, document.title, `${location.pathname}${location.search}${hash}`);
    } catch (e) {}
  } else {
    try {
      sessionStorage.removeItem('NEXUS_PLAYING_STATE');
    } catch (e) {}
    if (location.hash.startsWith('#play=')) {
      try {
        history.replaceState(null, document.title, `${location.pathname}${location.search}`);
      } catch (e) {}
    }
  }
};

// 恢复上次播放状态
const restorePlayingState = (): boolean => {
  if (typeof sessionStorage === 'undefined') return false;
  const raw = sessionStorage.getItem('NEXUS_PLAYING_STATE');
  if (raw) {
    try {
      const state = JSON.parse(raw);
      if (state && state.video) {
        activeVideo.value = state.video;
        const lineCount = Array.isArray(state.video.lines) ? state.video.lines.length : 0;
        currentLineIndex.value = Math.min(Math.max(0, state.lineIdx || 0), Math.max(0, lineCount - 1));
        currentEpisodeName.value = state.epName || '';
        currentEpisodeUrl.value = state.epUrl || '';
        currentInitialTime.value = state.initialTime || 0;
        if (state.isLive) {
          isLivePlayback.value = true;
          currentLiveChannel.value = state.liveChannel || null;
          currentNavMode.value = 'live';
        } else {
          isLivePlayback.value = false;
          currentLiveChannel.value = null;
          currentNavMode.value = 'vod';
        }
        return true;
      }
    } catch (e) {
      console.warn('恢复播放状态异常:', e);
    }
  }
  return false;
};

// 关闭播放器
const closePlayer = () => {
  bumpPlayGeneration();
  lastPlaybackTime.value = 0;
  flushHistory();
  activeVideo.value = null;
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  currentInitialTime.value = 0;
  savePlayingState();
};

// 计算属性：当前选中的线路名称
const currentLineName = computed(() => {
  if (!activeVideo.value || activeVideo.value.lines.length === 0) return '';
  const line = activeVideo.value.lines[currentLineIndex.value] || activeVideo.value.lines[0];
  return line ? line.sourceName : '';
});

// 计算属性：当前线路下的剧集
const currentEpisodes = computed(() => {
  if (!activeVideo.value || activeVideo.value.lines.length === 0) return [];
  const line = activeVideo.value.lines[currentLineIndex.value] || activeVideo.value.lines[0];
  return line.episodes || [];
});

// 展示用剧集列表（支持正倒序切换；自动连播 playNextEpisode 仍按 currentEpisodes 正序推进）
const orderedEpisodes = computed(() => {
  const eps = currentEpisodes.value;
  return isEpisodesReversed.value ? [...eps].reverse() : eps;
});

const toggleEpisodesOrder = () => {
  isEpisodesReversed.value = !isEpisodesReversed.value;
  const eps = orderedEpisodes.value;
  const targetIdx = eps.findIndex(e => e.url === currentEpisodeUrl.value);
  activeGroupIndex.value = targetIdx !== -1 ? Math.floor(targetIdx / GROUP_SIZE) : 0;
};

// 计算属性：剧集分组
const epGroups = computed(() => {
  const eps = orderedEpisodes.value;
  const total = eps.length;
  if (total === 0) return [];

  const groups: { label: string; episodes: VideoEpisode[] }[] = [];
  for (let i = 0; i < total; i += GROUP_SIZE) {
    const end = Math.min(i + GROUP_SIZE, total);
    const label = isEpisodesReversed.value
      ? `${total - i}-${total - end + 1}`
      : `${i + 1}-${end}`;
    groups.push({
      label,
      episodes: eps.slice(i, end),
    });
  }
  return groups;
});

// 当前选中分组下的剧集按钮列表
const activeGroupEpisodes = computed(() => {
  if (epGroups.value.length === 0) return [];
  const grp = epGroups.value[activeGroupIndex.value] || epGroups.value[0];
  return grp ? grp.episodes : [];
});

// 监听剧集切换，自动调整选中的分组
watch(currentEpisodeUrl, (newUrl) => {
  if (!newUrl) return;
  const eps = orderedEpisodes.value;
  const targetIdx = eps.findIndex(e => e.url === newUrl);
  if (targetIdx !== -1) {
    const targetGroup = Math.floor(targetIdx / GROUP_SIZE);
    activeGroupIndex.value = targetGroup;
  }
});

// 加载全网最近实时更新
let searchSeq = 0;
let scrollRaf = 0;

const loadLatestUpdates = async (page: number = 1, forceRefresh: boolean = false) => {
  if (page === 1) {
    searchSeq++; // 使仍在进行中的旧搜索失效
    const hasCachedHome =
      videoList.value.length > 0 &&
      !searchKeyword.value.trim() &&
      currentSectionTitle.value === '全网最近更新';

    if (!hasCachedHome) {
      loading.value = true;
      videoList.value = [];
    }
    currentPage.value = 1;
    currentSectionTitle.value = '全网最近更新';
    searchKeyword.value = '';

    try {
      const items = await VideoService.getLatestUpdates(1, forceRefresh);
      if (items.length > 0 || !hasCachedHome) {
        videoList.value = items;
      }
    } catch (err) {
      console.error('获取最新更新失败:', err);
    } finally {
      loading.value = false;
    }
  } else {
    loadingMore.value = true;
    try {
      // 每页只取一个源的最快结果，翻页时可能碰到同一部影片来自不同采集站。
      // 按归一化标题去重，避免首页瀑布流出现重复海报。
      let targetPage = page;
      let fresh: VideoDetail[] = [];
      for (let attempt = 0; attempt < 3; attempt++) {
        const items = await VideoService.getLatestUpdates(targetPage);
        const seen = new Set(videoList.value.map(v => normalizeTitle(v.title)));
        fresh = items.filter(item => {
          const key = normalizeTitle(item.title);
          if (!key || seen.has(key)) return false;
          seen.add(key);
          return true;
        });
        if (fresh.length > 0 || items.length === 0) {
          currentPage.value = targetPage;
          break;
        }
        targetPage++;
      }
      if (fresh.length > 0) {
        videoList.value = [...videoList.value, ...fresh];
      }
    } catch (err) {
      console.error('加载下一页更新失败:', err);
    } finally {
      loadingMore.value = false;
    }
  }
};

// 瀑布流触底自动加载下一页
const loadNextPage = () => {
  if (loading.value || loadingMore.value) return;
  if (!searchKeyword.value.trim()) {
    currentPage.value += 1;
    loadLatestUpdates(currentPage.value);
  }
};

// 监听页面触底滚动（rAF 合并 + 被动监听）
const handleScroll = () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    if (loading.value || loadingMore.value) return;
    if (searchKeyword.value.trim()) return;

    const scrollHeight = document.documentElement.scrollHeight;
    const scrollTop = document.documentElement.scrollTop || document.body.scrollTop;
    const clientHeight = document.documentElement.clientHeight;

    if (scrollTop + clientHeight >= scrollHeight - 350) {
      loadNextPage();
    }
  });
};

const searchInputRef = ref<HTMLInputElement | null>(null);
const searching = ref(false);

const getQueryText = (): string => {
  const domVal = searchInputRef.value ? searchInputRef.value.value : '';
  const val = domVal || searchKeyword.value || '';
  const trimmed = val.trim();
  if (trimmed) {
    searchKeyword.value = trimmed;
  }
  return trimmed;
};

// 软键盘/键盘回车搜索
const handleEnterSearch = (e: Event) => {
  const target = e.target as HTMLElement;
  if (target) target.blur(); // 软键盘收起
  doSearch(1);
};

// 显式清空搜索
const clearSearch = () => {
  searchKeyword.value = '';
  if (searchInputRef.value) searchInputRef.value.value = '';
  loadLatestUpdates(1);
};

// 搜索视频（带请求序号，避免慢请求覆盖新结果）
const doSearch = async (page: number = 1) => {
  const query = getQueryText();
  if (!query) return; // 避免软键盘 IME 输入法确认 Enter 导致的空关键词回跳首页

  const seq = ++searchSeq;

  // 如果在播放页搜索，自动关闭播放器以展示搜索结果
  if (activeVideo.value) {
    closePlayer();
  }

  if (page === 1) {
    searching.value = true;
    loading.value = true;
    currentPage.value = 1;
    videoList.value = [];
  } else {
    loadingMore.value = true;
  }
  currentSectionTitle.value = `"${query}" 的搜索结果`;

  try {
    const items = await VideoService.searchVideos(query, page);
    if (seq !== searchSeq) return; // 已有更新的搜索请求，丢弃本次结果

    if (page === 1) {
      videoList.value = items;
    } else {
      videoList.value = [...videoList.value, ...items];
    }
  } catch (err) {
    console.error('搜索异常:', err);
  } finally {
    if (seq === searchSeq) {
      searching.value = false;
      loading.value = false;
      loadingMore.value = false;
    }
  }
};

// 选中影片播放
const selectVideo = async (video: VideoDetail) => {
  // 确保切到影视点播模式，并彻底重置直播播放状态
  currentNavMode.value = 'vod';
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  switchingChannelId.value = null;

  // 1. 立即弹出面板并自动跳到播放窗口，实现零延迟响应交互
  isDescExpanded.value = false;
  isEpisodesReversed.value = false;
  activeVideo.value = video;
  window.scrollTo({ top: 0, behavior: 'smooth' });
  nextTick(() => {
    const playerEl = document.querySelector('.active-player-section');
    if (playerEl) {
      playerEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  
  // 初始化默认线路：优先选择带 m3u8 直链的线路。
  // 采集站现在常把「网页播放页」排在第一条，固定选 index 1 会随线路顺序变化而失效。
  const preferredIdx = findPreferredLineIndex(video.lines);
  currentLineIndex.value = preferredIdx;
  activeGroupIndex.value = 0;
  triedLineIndices.value.clear();
  failedLineUrls.value.clear();
  externalPlayerError.value = '';
  pendingAutoSwitch.value = false;
  multiLineForceQueried.value = false;
  lastPlaybackTime.value = 0;
  bumpPlayGeneration();

  // 检查是否有历史播放记录，优先续播上一次看过的集数与秒数
  const lastProgress = UserLibraryService.getProgress(video.id);
  // 旧历史可能记录了已失效的网页播放页，这种记录不能直接续播
  const hasSavedPlayableUrl = Boolean(lastProgress && isDirectVideoUrl(lastProgress.epUrl || ''));
  const savedUrl = lastProgress?.epUrl || '';

  if (lastProgress && hasSavedPlayableUrl && video.lines && video.lines.length > 0) {
    // 以播放地址反查线路，避免补全源重排后 lineIdx 指向了别的线路
    const savedLineIdx = findLineIndexByEpisodeUrl(video.lines, savedUrl);
    currentLineIndex.value = savedLineIdx !== -1
      ? savedLineIdx
      : Math.min(Math.max(0, lastProgress.lineIdx || 0), Math.max(0, video.lines.length - 1));
    const savedEp = findEpisodeByUrl(video.lines[currentLineIndex.value], savedUrl);
    currentEpisodeName.value = savedEp?.name || lastProgress.epName;
    currentEpisodeUrl.value = savedEp?.url || lastProgress.epUrl;
    currentInitialTime.value = lastProgress.currentTime;
  } else if (video.lines && video.lines.length > 0 && video.lines[preferredIdx]?.episodes.length > 0) {
    const firstEp = video.lines[preferredIdx].episodes[0];
    currentEpisodeName.value = firstEp.name;
    currentEpisodeUrl.value = firstEp.url;
    currentInitialTime.value = 0;
  } else {
    currentEpisodeName.value = '';
    currentEpisodeUrl.value = '';
    currentInitialTime.value = 0;
  }

  savePlayingState();
  window.scrollTo({ top: 0, behavior: 'smooth' });

  // 2. 后台异步静默拉取并补全全网备用专线 (量子 + 光速 + 非凡多源保障)
  const requestGeneration = playGeneration.value;
  try {
    const fullVideo = await VideoService.ensureMultiLineVideo(video);

    // 只有当用户没有切出当前视频、且期间没有换片/换集时才进行无缝替换
    if (
      requestGeneration === playGeneration.value &&
      activeVideo.value &&
      activeVideo.value.id === video.id
    ) {
      activeVideo.value = fullVideo;

      // 当前播放地址不是直链（或是已失效的网页播放页）时，自动切到补全后的直链线路
      if (!isDirectVideoUrl(currentEpisodeUrl.value)) {
        const nextPreferredIdx = findPreferredLineIndex(fullVideo.lines);
        const nextLine = fullVideo.lines[nextPreferredIdx];
        if (nextLine && nextLine.episodes.length > 0) {
          currentLineIndex.value = nextPreferredIdx;
          currentEpisodeName.value = nextLine.episodes[0].name;
          currentEpisodeUrl.value = nextLine.episodes[0].url;
          currentInitialTime.value = 0;
        }
      } else if (lastProgress && hasSavedPlayableUrl) {
        // 补全多源后线路顺序可能变化：优先按播放地址重新定位，找不到再按索引兜底
        const savedLineIdx = findLineIndexByEpisodeUrl(fullVideo.lines, savedUrl);
        if (savedLineIdx !== -1) {
          currentLineIndex.value = savedLineIdx;
          const savedEp = findEpisodeByUrl(fullVideo.lines[savedLineIdx], savedUrl);
          if (savedEp) {
            currentEpisodeName.value = savedEp.name;
            currentEpisodeUrl.value = savedEp.url;
          }
        } else if (currentLineIndex.value >= fullVideo.lines.length) {
          currentLineIndex.value = 0;
        }
      }

      savePlayingState();

      // 若后台补全前当前初始线路已经加载失败，立即接力切到新拉取到的备用线路
      if (pendingAutoSwitch.value) {
        pendingAutoSwitch.value = false;
        void handleAutoSwitchLine();
      }
    }
  } catch (err) {
    console.error('后台加载多线路失败：', err);
  }
};

// 切换线路
const switchLine = (lineIdx: number, options: { auto?: boolean } = {}) => {
  externalPlayerError.value = '';
  pendingAutoSwitch.value = false;
  const previousLineIdx = currentLineIndex.value;
  const currentEpNameStr = currentEpisodeName.value;
  currentLineIndex.value = lineIdx;
  bumpPlayGeneration();

  // 用户手动切源：重新给全部线路一次机会（自动换源则保留已试记录，避免来回弹跳）
  if (!options.auto) {
    triedLineIndices.value = new Set([lineIdx]);
    failedLineUrls.value.clear();
    multiLineForceQueried.value = false;
  }

  const eps = currentEpisodes.value;
  if (eps.length === 0) {
    // 该线路没有可用剧集（例如采集站下发的网页播放页），保持原线路
    currentLineIndex.value = previousLineIdx;
    if (!options.auto) triedLineIndices.value = new Set([previousLineIdx]);
    return;
  }

  if (eps.length > 0) {
    // 1. 先尝试完全同名匹配
    let sameEp = eps.find(e => e.name === currentEpNameStr);
    
    // 2. 如果没找到，尝试提取数字进行匹配 (例如 "第01集" 匹配 "第1集")
    if (!sameEp) {
      const currentNumStr = currentEpNameStr.replace(/[^0-9]/g, '');
      if (currentNumStr) {
        const currentNum = parseInt(currentNumStr, 10);
        sameEp = eps.find(e => {
          const numStr = e.name.replace(/[^0-9]/g, '');
          return numStr ? parseInt(numStr, 10) === currentNum : false;
        });
      }
    }

    // 切线后从当前播放位置继续，避免「换个源就从头开始」
    const resumeTime = lastPlaybackTime.value;
    if (sameEp) {
      playEpisode(sameEp, { keepFailoverState: Boolean(options.auto), resumeTime });
    } else {
      activeGroupIndex.value = 0;
      const firstDirect = eps.find(e => isDirectVideoUrl(e.url)) || eps[0];
      playEpisode(firstDirect, { keepFailoverState: Boolean(options.auto), resumeTime });
    }
  }
};

// 播放具体某集
const playEpisode = (
  ep: VideoEpisode,
  options: { keepFailoverState?: boolean; resumeTime?: number } = {}
) => {
  externalPlayerError.value = '';
  pendingAutoSwitch.value = false;
  bumpPlayGeneration();
  currentEpisodeName.value = ep.name;
  currentEpisodeUrl.value = ep.url;

  // 换集 / 手动切源时重置故障转移记录；自动换源必须保留，否则会在坏线之间来回跳
  if (!options.keepFailoverState) {
    triedLineIndices.value = new Set([currentLineIndex.value]);
    failedLineUrls.value.clear();
    multiLineForceQueried.value = false;
    lastPlaybackTime.value = 0;
  }

  // 检查具体此集是否有播放历史
  const progress = UserLibraryService.getProgress(activeVideo.value?.id || '', ep.url);
  if (progress) {
    currentInitialTime.value = progress.currentTime;
  } else {
    currentInitialTime.value = options.resumeTime && options.resumeTime > 3 ? options.resumeTime : 0;
  }

  savePlayingState();
};

// 自动连播下一集
const playNextEpisode = () => {
  const eps = currentEpisodes.value;
  const currentIdx = eps.findIndex(e => e.url === currentEpisodeUrl.value);
  if (currentIdx !== -1 && currentIdx < eps.length - 1) {
    const nextEp = eps[currentIdx + 1];
    console.log('自动播放下一集:', nextEp.name);
    playEpisode(nextEp);
  }
};

let unregisterTvRemote: (() => void) | null = null;

// ===== TV 遥控交互（抽离至 useTvRemote composable）=====
const {
  isTvFocusActive,
  isLiveFullscreen,
  liveFocusArea,
  focusedLiveChannelIndex,
  focusedLiveCatIndex,
  focusedLiveChannelEl,
  showTvOsd,
  showTvDrawer,
  showTvMainMenu,
  tvChannelNumberInput,
  focusedVodIndex,
  vodFocusArea,
  headerFocusKey,
  focusedLineIndex,
  focusedGroupIndex,
  focusedEpisodeIndex,
  onSelectLiveChannel,
  selectLiveCategory,
  triggerTvOsd,
  playPrevChannel,
  playNextChannel,
  onTvSelectCategory,
  forceExitApp,
  setupTvRemoteKeys,
} = useTvRemote({
  currentNavMode,
  activeVideo,
  videoList: displayedVideoList,
  showLibraryModal,
  showSettingsModal,
  isElectron,
  filteredLiveChannels,
  currentLiveChannel,
  selectedLiveCategory,
  liveCategories,
  currentLineIndex,
  currentEpisodeUrl,
  currentEpisodes,
  activeGroupIndex,
  activeGroupEpisodes,
  epGroups,
  searchInputRef,
  searchKeyword,
  vodCategories,
  selectedVodCategory,
  switchNavMode,
  playLiveChannel,
  closePlayer,
  selectVideo,
  switchLine,
  playEpisode,
  goHome,
  doSearch,
  openFavoritesModal,
  openHistoryModal,
  loadNextPage,
  flushHistory,
  showToast,
});

// 手机端点击频道后关闭底部选台抽屉，再交给原有播放逻辑
const selectLiveChannelFromList = (ch: LiveChannel, idx: number) => {
  onSelectLiveChannel(ch, idx);
  showMobileLiveSheet.value = false;
};

// 直播模式的全屏沉浸布局同样在移动端强制横屏，并隐藏 Android 系统栏
watch(isLiveFullscreen, (full) => {
  if (full) {
    showMobileLiveSheet.value = false;
    setImmersive(true);
    lockLandscape();
  } else if (typeof document === 'undefined' || !document.fullscreenElement) {
    setImmersive(false);
    unlockOrientation();
  }
});

let mobileBackListener: { remove: () => Promise<void> } | null = null;
let isUnmounted = false;

onMounted(() => {
  // 1. 初始化 TV 遥控器状态机与监听
  TvRemoteService.init();
  unregisterTvRemote = setupTvRemoteKeys();

  // 1.1 手机/平板端（非 TV）注册独立的 Capacitor 返回键处理
  if (Capacitor.isNativePlatform() && !isTvDevice) {
    CapApp.addListener('backButton', () => {
      const consumed = TvRemoteService.handleMobileBack({
        showLibraryModal,
        showSettingsModal,
        showMobileLiveSheet,
        isLiveFullscreen,
        activeVideo,
        isLivePlayback,
        searchKeyword,
        closePlayer,
        goHome,
        showToast,
        flushHistory,
      });
      if (!consumed) {
        CapApp.exitApp();
      }
    }).then((handle) => {
      if (isUnmounted) {
        handle.remove();
      } else {
        mobileBackListener = handle;
      }
    });
  }

  // 2. 启动即握手 hd.rip 并自动拉取最新直播频道与直链
  LiveTvService.initService();

  // 首屏缓存优先渲染，再后台静默刷新
  const cachedLatest = VideoService.getCachedLatestUpdates();
  if (cachedLatest.length > 0) {
    videoList.value = cachedLatest;
    currentPage.value = 1;
    loading.value = false;
  }

  const restored = isTvDevice ? false : restorePlayingState();
  if (restored && isLivePlayback.value && currentLiveChannel.value) {
    // 会话恢复的直播直链可能带有旧端口或过期签名，启动时主动重新拉取有效直链
    playLiveChannel(currentLiveChannel.value);
  }
  fetchLiveChannels().then(() => {
    // 只有用户上次停留在直播模式时才自动播放首个频道，尊重“影视点播”偏好
    if (
      !restored &&
      currentNavMode.value === 'live' &&
      filteredLiveChannels.value.length > 0 &&
      !activeVideo.value
    ) {
      playLiveChannel(filteredLiveChannels.value[0]);
    }
  });

  loadLatestUpdates(1, true);
  refreshLibraryCounts();
  startHeroAutoplay();
  if (restored) {
    console.log('成功从本地恢复上次刷新前的播放界面！');
  }

  window.addEventListener('scroll', handleScroll, { passive: true });
  window.addEventListener('resize', updateQuickChannelCount);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  updateQuickChannelCount();
});

const handleVisibilityChange = () => {
  if (document.visibilityState === 'hidden') {
    flushHistory();
  }
};

onBeforeUnmount(() => {
  isUnmounted = true;
  flushHistory();
  setImmersive(false);
  if (heroAutoplayTimer) {
    clearInterval(heroAutoplayTimer);
    heroAutoplayTimer = null;
  }
  if (unregisterTvRemote) {
    unregisterTvRemote();
  }
  if (mobileBackListener) {
    mobileBackListener.remove();
    mobileBackListener = null;
  }
  window.removeEventListener('scroll', handleScroll);
  window.removeEventListener('resize', updateQuickChannelCount);
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  if (scrollRaf) {
    cancelAnimationFrame(scrollRaf);
    scrollRaf = 0;
  }
});
</script>

<style scoped src="./styles/app.css">
</style>
