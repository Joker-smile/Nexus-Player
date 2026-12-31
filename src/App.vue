<template>
  <div class="app-window" :class="{ 'is-electron': isElectron, 'mobile-sheet-open': showLiveChannelDrawer }">
    <!-- 1. 原生桌面无边框标题栏与窗口控制条 (仅 PC 端显示) -->
    <TitleBar v-if="isElectron" />

    <!-- 2. 顶部导航与搜索栏 (仅在首页发现视图呈现；点播独立播放页与沉浸直播页各自使用专用轻量化顶栏/浮层) -->
    <header
      v-show="currentNavMode === 'vod' && !isVodPlayerOpen"
      class="app-header glass-panel"
    >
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

      <!-- 搜索栏 -->
      <div
        class="search-box"
        :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'search-input' }"
      >
        <span class="search-icon">🔍</span>
        <input
          ref="searchInputRef"
          v-model="searchKeyword"
          @input="handleSearchInput"
          @compositionstart="handleSearchCompositionStart"
          @compositionend="handleSearchCompositionEnd"
          @focus="handleSearchFocus"
          @blur="handleSearchBlur"
          @keydown.enter="handleEnterSearch"
          @keydown.up="handleSearchKeydown($event, -1)"
          @keydown.down="handleSearchKeydown($event, 1)"
          @keydown.esc.prevent="closeSearchSuggestions"
          type="text"
          placeholder="搜索全网影视、动漫、纪录片..."
          autocomplete="off"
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

        <!-- 搜索历史与动态搜索提示 -->
        <div
          v-if="suggestionsVisible"
          class="search-suggest-panel"
          @mousedown.prevent
        >
          <template v-if="!searchKeyword.trim()">
            <template v-if="historySuggestionList.length > 0">
              <div class="suggest-section-header">
                <span>🕒 搜索历史</span>
                <button
                  type="button"
                  class="suggest-clear-btn"
                  @mousedown.prevent.stop="handleClearSearchHistory"
                >清空历史</button>
              </div>
              <div
                v-for="(item, idx) in historySuggestionList"
                :key="'history_' + item.text"
                class="suggest-row"
                :class="{ active: activeSuggestionIndex === idx }"
                @mousedown.prevent="applySuggestion(item.text)"
                @mouseenter="activeSuggestionIndex = idx"
              >
                <span class="suggest-icon">🕒</span>
                <span class="suggest-text">{{ item.text }}</span>
                <button
                  type="button"
                  class="suggest-delete-btn"
                  title="删除这条搜索历史"
                  @mousedown.prevent.stop="handleRemoveSearchHistory(item.text)"
                >✕</button>
              </div>
            </template>
            <template v-if="hotSuggestionList.length > 0 || hotSearchLoading">
              <div class="suggest-section-header">
                <span>🔥 热门搜索</span>
              </div>
              <div v-if="hotSearchLoading && hotSuggestionList.length === 0" class="suggest-loading-row">
                <span class="suggest-spinner"></span>
                <span>正在获取热门搜索...</span>
              </div>
              <div
                v-for="(item, idx) in hotSuggestionList"
                :key="'hot_' + item.text"
                class="suggest-row"
                :class="{ active: activeSuggestionIndex === historySuggestionList.length + idx }"
                @mousedown.prevent="applySuggestion(item.text)"
                @mouseenter="activeSuggestionIndex = historySuggestionList.length + idx"
              >
                <span class="suggest-icon">🔥</span>
                <span class="suggest-text">{{ item.text }}</span>
                <span v-if="item.badge" class="suggest-badge badge-hot">{{ item.badge }}</span>
              </div>
            </template>
          </template>

          <template v-else>
            <div v-if="remoteSuggestionLoading" class="suggest-loading-row">
              <span class="suggest-spinner"></span>
              <span>正在联想相关影片...</span>
            </div>
            <div
              v-for="(item, idx) in searchKeywordSuggestions"
              :key="item.kind + '_' + item.text"
              class="suggest-row"
              :class="{ active: activeSuggestionIndex === idx, 'is-search-action': item.kind === 'search' }"
              @mousedown.prevent="applySuggestion(item.text)"
              @mouseenter="activeSuggestionIndex = idx"
            >
              <span class="suggest-icon">{{
                item.kind === 'search' ? '🔍'
                  : item.kind === 'history' ? '🕒'
                  : item.kind === 'video' ? '🎬'
                  : '🔥'
              }}</span>
              <span v-if="item.kind === 'search'" class="suggest-text">
                搜索「<mark class="suggest-highlight">{{ item.text }}</mark>」
              </span>
              <template v-else>
                <span class="suggest-text">
                  <span
                    v-for="(seg, sIdx) in getHighlightSegments(item.text)"
                    :key="sIdx"
                  >
                    <mark v-if="seg.match" class="suggest-highlight">{{ seg.text }}</mark>
                    <template v-else>{{ seg.text }}</template>
                  </span>
                </span>
                <span
                  v-if="item.badge"
                  class="suggest-badge"
                  :class="'badge-' + item.kind"
                >{{ item.badge }}</span>
              </template>
            </div>
          </template>
        </div>
      </div>

      <div class="header-actions">
        <button
          class="icon-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'settings' }"
          @click="showSettingsModal = true"
          title="配置视频源"
          aria-label="配置视频源"
        >⚙️ <span class="btn-label">设置</span></button>
        <button
          class="icon-btn cache-entry-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'cache' }"
          @click="showCacheManagerModal = true"
          title="查看已缓存的视频（可离线播放）"
          aria-label="查看已缓存的视频"
        >
          🗂 <span class="btn-label">缓存</span>
          <span class="nav-badge cache-badge" v-if="cachedDoneCount > 0">{{ cachedDoneCount }}</span>
        </button>
        <button
          class="icon-btn fav-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'favorites' }"
          @click="openFavoritesModal"
          title="查看我的追番收藏"
          aria-label="查看我的追番收藏"
        >
          ❤️ <span class="btn-label">追番</span> <span class="nav-badge">{{ favoritesCount }}</span>
        </button>
        <button
          class="icon-btn history-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'history' }"
          @click="openHistoryModal"
          title="查看观看历史记录"
          aria-label="查看观看历史记录"
        >
          🕒 <span class="btn-label">历史</span> <span class="nav-badge" v-if="historyCount > 0">{{ historyCount }}</span>
        </button>
        <button
          class="icon-btn"
          :class="{ 'is-tv-focused': isTvFocusActive && vodFocusArea === 'header' && headerFocusKey === 'latest' }"
          @click="goHome"
          title="刷新全网最新更新"
          aria-label="刷新全网最新更新"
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
      @openCacheManager="showSettingsModal = false; showCacheManagerModal = true"
    />

    <!-- 5. 视频缓存管理弹窗 -->
    <CacheManagerModal
      :visible="showCacheManagerModal"
      @close="showCacheManagerModal = false"
      @toast="showToast"
      @playEpisode="playCachedEpisode"
    />

    <!-- 主体区域 -->
    <main class="app-body" :class="{ 'is-live-viewport': currentNavMode === 'live' }">
      <!-- 独立点播播放页（仿腾讯视频 App：独立页面 + 手机吸顶播放 + 相关推荐，返回恢复首页滚动位置） -->
      <VodPlayerPage
        v-if="isVodPlayerOpen && activeVideo"
        :isElectron="isElectron"
        :video="activeVideo"
        :videoUrl="currentEpisodeUrl"
        :episodeName="currentEpisodeName"
        :sourceName="currentLineName"
        :currentLineIndex="currentLineIndex"
        :initialTime="currentInitialTime"
        :externalError="externalPlayerError"
        :isFavorite="isCurrentFavorite"
        :isTvFocusActive="isTvFocusActive"
        :vodFocusArea="vodFocusArea"
        :focusedLineIndex="focusedLineIndex"
        :focusedGroupIndex="focusedGroupIndex"
        :focusedEpisodeIndex="focusedEpisodeIndex"
        :currentEpisodes="currentEpisodes"
        :orderedEpisodes="orderedEpisodes"
        :activeGroupIndex="activeGroupIndex"
        :activeGroupEpisodes="activeGroupEpisodes"
        :epGroups="epGroups"
        :isEpisodesReversed="isEpisodesReversed"
        :relatedVideos="relatedVideos"
        :showEpisodeSheet="showVodEpisodeSheet"
        @close="closePlayer"
        @ended="playNextEpisode"
        @autoSwitchLine="handleAutoSwitchLine"
        @manualSwitchLine="handleManualLineRetry"
        @timeUpdate="handleTimeUpdate"
        @toggleFavorite="toggleFavorite"
        @switchLine="switchLine"
        @playEpisode="playEpisode"
        @toggleEpisodesOrder="toggleEpisodesOrder"
        @update:activeGroupIndex="activeGroupIndex = $event"
        @update:showEpisodeSheet="showVodEpisodeSheet = $event"
        @selectVideo="selectVideo"
        @openSettings="showSettingsModal = true"
        @openHistory="openHistoryModal"
        @openCacheManager="showCacheManagerModal = true"
        @toast="showToast"
      />

      <!-- 独立沉浸电视直播页（仿电视频道 App：进入即满屏播放 + 点击呼出悬浮控条与半透明左侧双栏抽屉） -->
      <LivePlayerPage
        v-else-if="currentNavMode === 'live'"
        :isElectron="isElectron"
        :hasActiveStream="Boolean(activeVideo && isLivePlayback)"
        :streamUrl="currentEpisodeUrl"
        :sourceName="currentLineName"
        :currentLineIndex="currentLineIndex"
        :liveStreamVersion="liveStreamVersion"
        :liveReloadSeq="liveReloadSeq"
        :externalError="externalPlayerError"
        :filteredChannels="filteredLiveChannels"
        :currentChannel="currentLiveChannel"
        :currentCategory="selectedLiveCategory"
        :categories="liveCategories"
        :loadingChannels="loadingLiveChannels"
        :switchingChannelId="switchingChannelId"
        :isFavorite="isLiveFavorite"
        :isFullscreen="isLiveFullscreen"
        :needsSourceSetup="liveNeedsSourceSetup"
        :loadError="liveLoadError"
        :isP2pPlaying="isP2pNativePlaying"
        :p2pTapSeq="p2pTapSeq"
        :isTvDevice="isTvDevice"
        :isTvFocusActive="isTvFocusActive"
        :liveFocusArea="liveFocusArea"
        :focusedLiveChannelIndex="focusedLiveChannelIndex"
        :focusedLiveCatIndex="focusedLiveCatIndex"
        :showTvOsd="showTvOsd"
        :showTvDrawer="showTvDrawer"
        :showTvMainMenu="showTvMainMenu"
        :tvChannelNumberInput="tvChannelNumberInput"
        :favoritesCount="favoritesCount"
        :historyCount="historyCount"
        :searchText="liveSidebarSearch"
        :showChannelDrawer="showLiveChannelDrawer"
        @selectChannel="playLiveChannel"
        @selectChannelFromList="selectLiveChannelFromList"
        @selectCategory="selectLiveCategory"
        @onTvSelectCategory="onTvSelectCategory"
        @prevChannel="playPrevChannel"
        @nextChannel="playNextChannel"
        @toggleFavorite="toggleLiveFavorite"
        @refreshStream="handleRefreshLiveStream"
        @autoSwitchLine="handleAutoSwitchLine"
        @playbackOk="liveAutoSwitchAttempts = 0"
        @switchToH264="switchToH264Channel"
        @switchToVod="switchNavMode('vod')"
        @openSettings="showSettingsModal = true"
        @openFavorites="openFavoritesModal"
        @openHistory="openHistoryModal"
        @toggleFullscreen="isLiveFullscreen = !isLiveFullscreen; showLiveChannelDrawer = false"
        @exitFullscreen="isLiveFullscreen = false"
        @exitApp="forceExitApp"
        @refreshChannels="fetchLiveChannels(true)"
        @update:searchText="liveSidebarSearch = $event"
        @update:showChannelDrawer="showLiveChannelDrawer = $event"
        @closeTvDrawer="showTvDrawer = false"
        @openTvDrawer="showTvDrawer = true"
        @closeTvMainMenu="showTvMainMenu = false"
        @openTvMainMenu="showTvMainMenu = true"
        @focusedElChange="focusedLiveChannelEl = $event"
      />

      <section v-show="currentNavMode === 'vod' && !isVodPlayerOpen" class="video-catalog-section">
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
              <p class="hero-desc selectable">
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

        <!-- 搜索网络状态 / 渐进加载 / 重试提示 -->
        <div
          v-if="searchKeyword.trim() && (searching || searchStatusNotice)"
          class="search-status-bar glass-panel"
          :class="{ 'is-error': Boolean(searchError) && !searching }"
        >
          <span class="search-status-text">
            <template v-if="searching">
              {{
                displayedVideoList.length > 0
                  ? `已找到 ${displayedVideoList.length} 部影片，正在继续搜索更多视频源...`
                  : '正在搜索全网视频源，弱网环境下可能需要多等待几秒...'
              }}
            </template>
            <template v-else>{{ searchStatusNotice }}</template>
          </span>
          <button
            v-if="searching"
            class="search-retry-btn"
            @click="cancelSearch"
          >停止等待</button>
          <button
            v-else-if="searchError || searchPartialNotice"
            class="search-retry-btn"
            @click="retrySearch"
          >🔄 重新搜索</button>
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
            <div v-for="i in 12" :key="i" class="skeleton-card">
              <div class="skeleton-cover shimmer"></div>
              <div class="skeleton-info">
                <div class="skeleton-line skeleton-title shimmer"></div>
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
            class="video-card"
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
          <div class="empty-icon">{{ searchKeyword.trim() && searchError ? '📡' : '📺' }}</div>
          <h3>{{ emptyStateTitle }}</h3>
          <p v-if="selectedVodCategory !== '全部' && !searchKeyword.trim()">
            <button class="empty-reset-btn" @click="selectedVodCategory = '全部'">查看全部影片</button>
          </p>
          <p v-else-if="searchKeyword.trim() && searchError">{{ searchError }}</p>
          <p v-else-if="searchKeyword.trim() && searchPartialNotice">{{ searchPartialNotice }}</p>
          <p v-else>尝试搜索其他关键词，或点击顶部品牌 Logo 返回首页。</p>
          <button
            v-if="searchKeyword.trim() && !searching && (searchError || searchPartialNotice)"
            class="empty-retry-btn"
            @click="retrySearch"
          >🔄 重新搜索</button>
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
        <span class="toast-text selectable">{{ toastMessage }}</span>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onBeforeUnmount, shallowRef, defineAsyncComponent } from 'vue';
import type { VideoDetail, VideoEpisode, VideoSourceLine } from './types/video';
import { VideoService, type RemoteSuggestionItem, type HotSearchItem } from './services/videoService';
import { UserLibraryService, type WatchHistoryItem } from './services/userLibraryService';
import { SearchHistoryService } from './services/searchHistoryService';
import {
  buildSearchSuggestions,
  splitHighlight,
  type SearchSuggestion,
  type HighlightSegment,
} from './utils/searchSuggestions';
import { isImeComposingKeyEvent, isImeConfirmEnter } from './utils/ime';
import type { LiveChannel, LiveCategory } from './types/live';
import { LiveTvService } from './services/liveTvService';
import { TVBUS_UNSUPPORTED_MESSAGE, TvBusService, type TvBusEvent } from './services/tvBusService';
import { onImageError } from './utils/image';
import { normalizeTitle } from './utils/text';
import { clampScrollTop, getRelatedVideos } from './utils/recommend';
import { findNextPlayableLineIndex, findPreferredLineIndex, isDirectVideoUrl, normalizePlayUrl } from './utils/video';
import TitleBar from './components/TitleBar.vue';
import UserLibraryModal from './components/UserLibraryModal.vue';
import SettingsModal from './components/SettingsModal.vue';
import CacheManagerModal from './components/CacheManagerModal.vue';
import { DownloadCacheService } from './services/downloadCacheService';
import { TvRemoteService } from './services/tvRemoteService';
import { useTvRemote } from './composables/useTvRemote';
import { lockLandscape, unlockOrientation, setImmersive } from './services/screenOrientation';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

// 独立播放页与沉浸直播页按需加载，保持首页冷启动极速渲染
const VodPlayerPage = defineAsyncComponent(() => import('./components/VodPlayerPage.vue'));
const LivePlayerPage = defineAsyncComponent(() => import('./components/LivePlayerPage.vue'));

// 当前版本号（构建时由 vite.config.ts 从 package.json 注入）
const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';

// 响应式状态
const isElectron = ref(typeof window !== 'undefined' && Boolean(window.electronAPI));
const searchKeyword = ref('');
const searchHistoryItems = ref<string[]>(SearchHistoryService.getHistory());
const suggestionsVisible = ref(false);
const activeSuggestionIndex = ref(-1);
const remoteSuggestionVideos = ref<RemoteSuggestionItem[]>([]);
const remoteSuggestionLoading = ref(false);
const hotSearchItems = ref<HotSearchItem[]>(VideoService.getCachedHotSearchKeywords(true));
const hotSearchLoading = ref(false);
const searchError = ref('');
const searchPartialNotice = ref('');
const lastSearchQuery = ref('');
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
const liveLoadError = ref('');
const selectedLiveCategory = ref<LiveCategory>('全部');
const liveCategories = ref<LiveCategory[]>(['全部', '⭐ 常看']);
// 保持分类数组引用不变，方便 TV 遥控 composable 直接读取最新分类；M3U 源按 group-title 动态生成分类
const syncLiveCategories = () => {
  const groups: LiveCategory[] = [];
  const seen = new Set<LiveCategory>(['全部', '⭐ 常看']);
  for (const channel of liveChannels.value) {
    const category = channel.category;
    if (category && !seen.has(category)) {
      seen.add(category);
      groups.push(category);
    }
  }
  const next: LiveCategory[] = ['全部', '⭐ 常看', ...groups];
  liveCategories.value.splice(0, liveCategories.value.length, ...next);
  if (!next.includes(selectedLiveCategory.value)) {
    selectedLiveCategory.value = '全部';
  }
};
const liveSourceConfigured = computed(() => LiveTvService.isCustomSourceConfigured());
const hasAnyLiveChannels = computed(() => liveChannels.value.length > 0);
const liveNeedsSourceSetup = computed(
  () => !loadingLiveChannels.value && liveChannels.value.length === 0
);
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
const isEpisodesReversed = ref(false);
const savedVodScrollTop = ref(0);
const showVodEpisodeSheet = ref(false);

const isVodPlayerOpen = computed(
  () => currentNavMode.value === 'vod' && Boolean(activeVideo.value) && !isLivePlayback.value
);

const relatedVideos = computed(() =>
  isVodPlayerOpen.value ? getRelatedVideos(activeVideo.value, videoList.value, 10) : []
);

// 追番与历史记录弹窗
const showLibraryModal = ref(false);
const libraryInitialTab = ref<'favorites' | 'history'>('favorites');

const showSettingsModal = ref(false);
const showCacheManagerModal = ref(false);

/** 已缓存集数（首页「缓存」入口角标） */
const cachedDoneCount = computed(
  () => Object.values(DownloadCacheService.metas.value).filter(m => m.status === 'done').length
);

/**
 * 从缓存管理弹窗直接播放已缓存剧集：
 * 还原最小 VideoDetail（单线路 = 已缓存线路），断网时跳过多源补全零延迟起播，
 * 在线时后台补全也不影响当前集（播放代次 + epUrl 反查保证线路不错位）。
 */
const playCachedEpisode = (meta: {
  key: string;
  videoId: string;
  videoTitle: string;
  cover?: string;
  episodeName: string;
  lineName: string;
}) => {
  showCacheManagerModal.value = false;
  const ep: VideoEpisode = { name: meta.episodeName || '缓存剧集', url: meta.key };
  const video: VideoDetail = {
    id: meta.videoId || `cached_${meta.key.slice(-16)}`,
    title: meta.videoTitle || '缓存视频',
    cover: meta.cover || '',
    type: '影视',
    year: '',
    area: '',
    actor: '',
    director: '',
    desc: '本地缓存视频 · 离线可播',
    remarks: '⚡ 已缓存',
    updateTime: '',
    lines: [{ sourceName: meta.lineName || '已缓存线路', episodes: [ep] }],
  };
  currentNavMode.value = 'vod';
  void selectVideo(video, { startEpisode: ep });
};

// 沉浸直播页左侧半透明选台抽屉
const showLiveChannelDrawer = ref(false);

const handleSettingsSaved = () => {
  VideoService.clearCache();
  loadLatestUpdates(1, true);

  // 直播源设置可能变化：清理旧源缓存并刷新频道，正在观看直播时自动切到新源首台
  const wasLiveMode = currentNavMode.value === 'live';
  LiveTvService.clearChannelsCache();
  liveChannels.value = [];
  selectedLiveCategory.value = '全部';
  switchingChannelId.value = null;
  if (isLivePlayback.value || currentLiveChannel.value) {
    closePlayer();
  }
  syncLiveCategories();
  void fetchLiveChannels(true).then(() => {
    const count = liveChannels.value.length;
    if (count > 0) {
      showToast(`📡 已切换直播源，加载 ${count} 个频道`, 2600);
    }
    // 自动起播只选直连频道，P2P 频道（引擎冷启动慢/受限网络不可用）留给用户手动选择
    const first = filteredLiveChannels.value.find(c => !c.isP2p);
    if (wasLiveMode && currentNavMode.value === 'live' && first) {
      playLiveChannel(first);
    }
  });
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
  // 系统开启「减少动态效果」时不自动轮播（手动切换仍可用）
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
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

// ---------- 搜索历史与动态提示 ----------
const searchSuggestionVideos = computed(() => VideoService.getSearchSuggestionIndex(videoList.value));

const historySuggestionList = computed<SearchSuggestion[]>(() =>
  searchHistoryItems.value.slice(0, 8).map(text => ({ text, kind: 'history', badge: '历史' }))
);

const hotSuggestionList = computed<SearchSuggestion[]>(() => {
  const historyKeys = new Set(searchHistoryItems.value.slice(0, 8).map(t => t.toLowerCase()));
  return hotSearchItems.value
    .filter(item => !historyKeys.has(item.keyword.toLowerCase()))
    .slice(0, 8)
    .map(item => ({ text: item.keyword, kind: 'hot' as const, badge: item.badge || '热门' }));
});

const searchKeywordSuggestions = computed<SearchSuggestion[]>(() =>
  buildSearchSuggestions({
    keyword: searchKeyword.value,
    history: searchHistoryItems.value,
    videos: searchSuggestionVideos.value,
    remoteVideos: remoteSuggestionVideos.value,
    hotKeywords: hotSearchItems.value,
    limit: 9,
  })
);

const activeSuggestionList = computed<SearchSuggestion[]>(() => {
  if (searchKeyword.value.trim()) return searchKeywordSuggestions.value;
  return [...historySuggestionList.value, ...hotSuggestionList.value];
});

const searchStatusNotice = computed(() => searchError.value || searchPartialNotice.value);

const emptyStateTitle = computed(() => {
  if (selectedVodCategory.value !== '全部' && !searchKeyword.value.trim()) {
    return `「${selectedVodCategory.value}」分类暂无已加载影片`;
  }
  if (searchKeyword.value.trim() && searchError.value) return '搜索失败，请检查网络连接';
  if (searchKeyword.value.trim() && searchPartialNotice.value) return '部分视频源响应异常';
  return '未找到相关影视资源';
});

const getHighlightSegments = (text: string): HighlightSegment[] =>
  splitHighlight(text, searchKeyword.value);

let suggestionDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let suggestionRequestSeq = 0;

const resetRemoteSuggestions = () => {
  suggestionRequestSeq++;
  if (suggestionDebounceTimer) {
    clearTimeout(suggestionDebounceTimer);
    suggestionDebounceTimer = null;
  }
  remoteSuggestionVideos.value = [];
  remoteSuggestionLoading.value = false;
};

// 防抖请求全网采集站实时联想（支持任意关键词），先到先展示
const scheduleRemoteSuggestions = (rawKeyword: string) => {
  const query = rawKeyword.trim();
  suggestionRequestSeq++;
  if (suggestionDebounceTimer) {
    clearTimeout(suggestionDebounceTimer);
    suggestionDebounceTimer = null;
  }
  const seq = suggestionRequestSeq;
  remoteSuggestionVideos.value = [];
  if (!query) {
    remoteSuggestionLoading.value = false;
    return;
  }
  remoteSuggestionLoading.value = true;
  suggestionDebounceTimer = setTimeout(async () => {
    suggestionDebounceTimer = null;
    try {
      const items = await VideoService.getRemoteSearchSuggestions(query, {
        timeoutMs: 3000,
        limit: 10,
        onPartial: (partial) => {
          if (seq !== suggestionRequestSeq) return;
          if (partial.length > 0) {
            remoteSuggestionVideos.value = partial;
            remoteSuggestionLoading.value = false;
          }
        },
      });
      if (seq !== suggestionRequestSeq) return;
      remoteSuggestionVideos.value = items;
    } catch (e) {
      console.warn('[搜索联想] 远端提示获取失败:', e);
    } finally {
      if (seq === suggestionRequestSeq) {
        remoteSuggestionLoading.value = false;
      }
    }
  }, 250);
};

let hotSearchRequestSeq = 0;
let hotSearchInflight = false;

// 热门搜索词来自视频源最近更新接口动态汇总，不再写死
const loadHotSearchKeywords = async (forceRefresh: boolean = false) => {
  if (hotSearchInflight) return;
  if (!forceRefresh) {
    const fresh = VideoService.getCachedHotSearchKeywords(false);
    if (fresh.length > 0) {
      hotSearchItems.value = fresh;
      return;
    }
  }
  const stale = VideoService.getCachedHotSearchKeywords(true);
  if (stale.length > 0 && hotSearchItems.value.length === 0) {
    hotSearchItems.value = stale;
  }
  if (hotSearchItems.value.length === 0) {
    hotSearchLoading.value = true;
  }
  hotSearchInflight = true;
  const seq = ++hotSearchRequestSeq;
  try {
    const items = await VideoService.getHotSearchKeywords({
      forceRefresh,
      timeoutMs: 5000,
      limit: 12,
      onPartial: (partial) => {
        if (seq !== hotSearchRequestSeq) return;
        if (partial.length > 0) {
          hotSearchItems.value = partial;
          hotSearchLoading.value = false;
        }
      },
    });
    if (seq !== hotSearchRequestSeq) return;
    if (items.length > 0) hotSearchItems.value = items;
  } catch (e) {
    console.warn('[热门搜索] 获取失败:', e);
  } finally {
    if (seq === hotSearchRequestSeq) {
      hotSearchLoading.value = false;
    }
    hotSearchInflight = false;
  }
};

const closeSearchSuggestions = () => {
  suggestionsVisible.value = false;
  activeSuggestionIndex.value = -1;
  resetRemoteSuggestions();
};

const handleSearchFocus = () => {
  searchHistoryItems.value = SearchHistoryService.getHistory();
  suggestionsVisible.value = true;
  activeSuggestionIndex.value = -1;
  void loadHotSearchKeywords();
  if (searchKeyword.value.trim()) {
    scheduleRemoteSuggestions(searchKeyword.value);
  }
};

// 输入法组合状态：拼音候选未提交前，不写回输入框、不发联想、不响应确认用的 Enter
let isSearchComposing = false;
let searchCompositionEndedAt = 0;

const handleSearchCompositionStart = () => {
  isSearchComposing = true;
};

const handleSearchCompositionEnd = () => {
  isSearchComposing = false;
  searchCompositionEndedAt = Date.now();
};

const handleSearchBlur = () => {
  // 失焦即结束输入法组合状态（安卓收起键盘会中断候选词提交）
  isSearchComposing = false;
  // 延迟关闭，保证鼠标点击提示项/删除按钮时事件先触发
  setTimeout(() => {
    suggestionsVisible.value = false;
    activeSuggestionIndex.value = -1;
  }, 120);
};

const handleSearchInput = (e: Event) => {
  if (isSearchComposing || (e as InputEvent)?.isComposing) {
    // 正在输入拼音/候选词：交给 v-model 自己的组合期保护，避免任何写回打断输入法
    return;
  }
  const value = (e.target as HTMLInputElement).value;
  searchKeyword.value = value;
  activeSuggestionIndex.value = -1;
  suggestionsVisible.value = true;
  scheduleRemoteSuggestions(value);
};

const handleSearchKeydown = (e: KeyboardEvent, delta: number) => {
  if (isImeComposingKeyEvent(e, isSearchComposing)) return;
  e.preventDefault();
  if (!suggestionsVisible.value || activeSuggestionList.value.length === 0) {
    searchInputRef.value?.blur();
    return;
  }
  const total = activeSuggestionList.value.length;
  let next = activeSuggestionIndex.value + delta;
  if (next < 0) next = total - 1;
  if (next >= total) next = 0;
  activeSuggestionIndex.value = next;
};

const applySuggestion = (keyword: string) => {
  const query = keyword.trim();
  if (!query) return;
  searchKeyword.value = query;
  if (searchInputRef.value) {
    searchInputRef.value.value = query;
    searchInputRef.value.blur();
  }
  closeSearchSuggestions();
  void doSearch(1);
};

const handleRemoveSearchHistory = (keyword: string) => {
  searchHistoryItems.value = SearchHistoryService.remove(keyword);
  activeSuggestionIndex.value = -1;
};

const handleClearSearchHistory = () => {
  SearchHistoryService.clear();
  searchHistoryItems.value = [];
  activeSuggestionIndex.value = -1;
};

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
    // 切换主模式时退出原生 P2P 播放
    if (isP2pNativePlaying.value) {
      isP2pNativePlaying.value = false;
      void TvBusService.stop();
    }
    // 切换主模式前先重置滚动记忆并清理当前播放会话
    savedVodScrollTop.value = 0;
    if (activeVideo.value) {
      closePlayer();
    }
    if (mode === 'vod') {
      isLivePlayback.value = false;
    }
    currentNavMode.value = mode;
    isLiveFullscreen.value = mode === 'live' && isTvDevice;
    showLiveChannelDrawer.value = false;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('NEXUS_LAST_MODE', mode);
    }
    searchKeyword.value = '';
    closeSearchSuggestions();
    searchError.value = '';
    searchPartialNotice.value = '';
    if (mode === 'live') {
      if (liveChannels.value.length === 0) {
        fetchLiveChannels().then(() => {
          const first = filteredLiveChannels.value.find(c => !c.isP2p);
          if (currentNavMode.value === 'live' && first && !activeVideo.value) {
            playLiveChannel(first);
          }
        });
      } else if (filteredLiveChannels.value.length > 0 && !activeVideo.value) {
        const first = filteredLiveChannels.value.find(c => !c.isP2p);
        if (first) {
          playLiveChannel(first);
        }
      }
    } else {
      if (videoList.value.length === 0) {
        loadLatestUpdates(1);
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
};

// 获取 M3U 直播频道列表
const fetchLiveChannels = async (forceRefresh: boolean = false) => {
  loadingLiveChannels.value = true;
  liveLoadError.value = '';
  try {
    const list = await LiveTvService.getChannels(forceRefresh);
    liveChannels.value = list;
  } catch (e: any) {
    console.error('获取直播频道列表失败:', e);
    liveChannels.value = [];
    liveLoadError.value = e?.message || '获取直播频道列表失败，请检查 M3U 直播源地址与网络';
    showLiveErrorToast(`⚠️ ${liveLoadError.value}`);
  } finally {
    loadingLiveChannels.value = false;
    syncLiveCategories();
  }
};

// 过滤后的直播频道列表
const filteredLiveChannels = computed(() => {
  let list = liveChannels.value;
  if (selectedLiveCategory.value === '⭐ 常看') {
    const favSet = new Set(favoriteLiveIds.value);
    list = list.filter(c => favSet.has(c.id));
  } else if (selectedLiveCategory.value !== '全部') {
    list = list.filter(c => c.category === selectedLiveCategory.value);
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

// 点击播放直播频道 (自动获取直链并在沉浸舞台即时呈现)
const liveBackupIndex = ref(0);
const playLiveChannel = async (channel: LiveChannel, backupIndex = 0) => {
  try {
    currentNavMode.value = 'live';
    isLivePlayback.value = true;
    switchingChannelId.value = channel.id;
    liveBackupIndex.value = backupIndex;

    // P2P（tvbus://）频道：原生视频覆盖层叠加在播放框位置，
    // 频道列表/换台/全屏等交互全部沿用应用原有 UI
    if (channel.isP2p) {
      if (!TvBusService.isSupported()) {
        switchingChannelId.value = null;
        showLiveErrorToast(`⚠️ ${TVBUS_UNSUPPORTED_MESSAGE}`);
        return;
      }
      // 与直连频道一致地渲染直播舞台（P2P 时播放框为原生视频占位）
      currentLiveChannel.value = channel;
      currentEpisodeName.value = channel.name;
      currentEpisodeUrl.value = channel.playUrl || '';
      externalPlayerError.value = '';
      activeVideo.value = {
        id: `live_${channel.id}`,
        title: channel.name,
        cover: channel.logo || '',
        type: `电视直播 · ${channel.category}`,
        year: '实时',
        area: channel.category,
        actor: '',
        director: '',
        desc: channel.intro || 'P2P 直播 · 原生引擎播放',
        remarks: 'P2P',
        updateTime: 'LIVE',
        lines: [
          {
            sourceName: 'P2P 引擎',
            episodes: [{ name: channel.name, url: channel.playUrl || '' }]
          }
        ]
      };
      currentLineIndex.value = 0;
      currentInitialTime.value = 0;
      liveReloadSeq.value = 0;
      liveStreamVersion.value++;
      isP2pNativePlaying.value = true;
      switchingChannelId.value = null;
      triggerTvOsd();
      await nextTick();
      const rect = getP2pOverlayRect();
      const result = await TvBusService.play(channel.playUrl || '', channel.name, rect || undefined);
      if (result.type === 'error') {
        isP2pNativePlaying.value = false;
        void TvBusService.stop();
        showLiveErrorToast(`⚠️ ${result.message || 'P2P 播放失败'}`);
      }
      savePlayingState();
      return;
    }

    const playUrls = LiveTvService.getChannelPlayUrls(channel);
    const selectedUrl = playUrls[backupIndex] || channel.playUrl || '';
    const playChannel = selectedUrl ? { ...channel, playUrl: selectedUrl } : channel;

    // 获取同款直链 (自动带防盗签名与自动鉴权握手；自定义 M3U 频道直接使用固定流地址)
    const streamUrl = await LiveTvService.getStreamUrl(channel.id, false, playChannel);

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

// 提示去重：避免连续点频道或自动刷新时错误提示刷屏
const showLiveErrorToast = (msg: string) => {
  showToast(msg, 3500);
};

// P2P（tvbus://）原生引擎播放状态与事件同步
const isP2pNativePlaying = ref(false);
// 原生视频被点击 → 通知 LivePlayerPage 切换 HUD
const p2pTapSeq = ref(0);
TvBusService.addListener((event: TvBusEvent) => {
  if (event.type === 'started') {
    isP2pNativePlaying.value = true;
  } else if (event.type === 'closed') {
    isP2pNativePlaying.value = false;
  } else if (event.type === 'tap') {
    p2pTapSeq.value++;
  } else if (event.type === 'error') {
    isP2pNativePlaying.value = false;
    void TvBusService.stop();
    if (event.message) showLiveErrorToast(`⚠️ ${event.message}`);
  }
});

/** 计算 P2P 播放框在屏幕上的位置（dp；与 WebView CSS 像素 1:1） */
const getP2pOverlayRect = () => {
  try {
    const el = document.querySelector<HTMLElement>('.p2p-native-frame');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return null;
    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
  } catch {
    return null;
  }
};

/** 同步原生覆盖层位置；hidden=true（抽屉/弹窗打开）时隐藏画面（声音继续） */
const updateP2pOverlayLayout = (hidden: boolean) => {
  if (hidden) {
    void TvBusService.layout({ x: 0, y: 0, w: 0, h: 0 });
    return;
  }
  const rect = getP2pOverlayRect();
  if (rect) {
    void TvBusService.layout(rect);
  }
};

// 当前设备无法解码 HEVC 时：自动切到同分类中最近的 H.264 频道；
// 同时也是直播起播失败的自动恢复路径（连续限次，防止在全是坏源的列表里无限跳台）
const liveAutoSwitchAttempts = ref(0);
const switchToH264Channel = () => {
  const list = filteredLiveChannels.value;
  if (!list.length || !currentLiveChannel.value) return;

  const current = currentLiveChannel.value;
  const playUrls = LiveTvService.getChannelPlayUrls(current);
  if (!current.isP2p && liveBackupIndex.value < playUrls.length - 1) {
    const nextIndex = liveBackupIndex.value + 1;
    showToast(`主线路不可用，正在尝试 [${current.name}] 备用线路 ${nextIndex + 1}/${playUrls.length}`, 2600);
    void playLiveChannel(current, nextIndex);
    return;
  }

  if (liveAutoSwitchAttempts.value >= 4) {
    liveAutoSwitchAttempts.value = 0;
    showLiveErrorToast('⚠️ 连续多个频道都无法播放，请检查直播源地址或网络后，点击「刷新」重试');
    return;
  }
  liveAutoSwitchAttempts.value++;
  const currentId = currentLiveChannel.value.id;
  const codec = currentLiveChannel.value.codec;
  const preferH264 = (c: LiveChannel) => !c.codec || !/h\.?265|hevc|hvc1|hev1/i.test(c.codec);
  // 自动换台只跳直连频道：P2P 频道引擎冷启动慢、受限网络下必然失败，
  // 自动循环会反复拉起原生全屏播放页，造成"闪屏/卡死"观感
  const autoEligible = (c: LiveChannel) => !c.isP2p;
  const start = Math.max(0, list.findIndex(c => c.id === currentId));
  let candidate: LiveChannel | null = null;
  if (codec && !preferH264(currentLiveChannel.value)) {
    // HEVC 被禁播场景：优先找 H.264 频道
    for (let step = 1; step <= list.length; step++) {
      const c = list[(start + step) % list.length];
      if (c.id !== currentId && preferH264(c) && autoEligible(c)) { candidate = c; break; }
    }
  }
  if (!candidate) {
    for (let step = 1; step <= list.length; step++) {
      const c = list[(start + step) % list.length];
      if (c.id !== currentId && autoEligible(c)) { candidate = c; break; }
    }
  }
  if (!candidate) {
    showToast('当前分类下没有可自动尝试的直连频道（P2P 频道请手动选择播放）', 3200);
    return;
  }
  showToast(`频道不可用，正在尝试其他频道：${candidate.name}`, 2600);
  playLiveChannel(candidate);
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
    const playUrls = LiveTvService.getChannelPlayUrls(targetChannel);
    const selectedUrl = playUrls[liveBackupIndex.value] || targetChannel.playUrl;
    const refreshChannel = selectedUrl ? { ...targetChannel, playUrl: selectedUrl } : targetChannel;
    const freshUrl = await LiveTvService.refreshStreamUrl(targetChannel.id, refreshChannel);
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
    // M3U 源播放地址固定，"刷新"只代表重新取到地址；真正是否可播由起播看门狗判定，不再虚报成功
    showToast(`已重新获取 [${targetChannel.name}] 直链，正在尝试播放...`, 2000);
  } catch (err: any) {
    console.error('[Live] 强制刷新直链失败:', err);
    const msg = err?.message || '刷新直链失败，请稍后重试';
    externalPlayerError.value = msg;
    showLiveErrorToast(`❌ ${msg}`);
  }
};

// 点击 Logo 一键返回首页
const goHome = () => {
  savedVodScrollTop.value = 0;
  closePlayer();
  searchKeyword.value = '';
  closeSearchSuggestions();
  searchError.value = '';
  searchPartialNotice.value = '';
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

  // 线路穷尽后的缓存兜底：同一集若有任意线路已缓存，直接切到缓存版本
  // （断网/全线失效场景下，已缓存内容仍能继续观看）
  if (activeVideo.value && currentEpisodeUrl.value) {
    const cachedMeta = DownloadCacheService.findCachedMetaForEpisode(
      activeVideo.value.id,
      currentEpisodeName.value,
      normalizePlayUrl(currentEpisodeUrl.value)
    );
    if (cachedMeta) {
      pendingAutoSwitch.value = false;
      externalPlayerError.value = '';
      console.log(`[Auto Failover]: 全部线路不可用，切换到已缓存线路 (${cachedMeta.lineName})`);
      playEpisode(
        { name: currentEpisodeName.value, url: cachedMeta.key },
        { keepFailoverState: true, resumeTime: lastPlaybackTime.value }
      );
      showToast(`⚡ 当前线路均不可用，已切换到已缓存内容（${cachedMeta.lineName}）继续播放`, 3000);
      return;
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

// 关闭播放器（退出独立播放页并恢复首页浏览位置）
const closePlayer = () => {
  const wasVodPlayer = isVodPlayerOpen.value;
  bumpPlayGeneration();
  lastPlaybackTime.value = 0;
  flushHistory();
  showVodEpisodeSheet.value = false;
  activeVideo.value = null;
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  currentInitialTime.value = 0;
  if (isP2pNativePlaying.value) {
    isP2pNativePlaying.value = false;
    void TvBusService.stop();
  }
  savePlayingState();

  if (wasVodPlayer) {
    const targetTop = savedVodScrollTop.value;
    nextTick(() => {
      requestAnimationFrame(() => {
        window.scrollTo({ top: targetTop, behavior: 'auto' });
      });
    });
  }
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
    searchError.value = '';
    searchPartialNotice.value = '';
    closeSearchSuggestions();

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

// 监听页面触底滚动（rAF 合并 + 被动监听，仅首页目录可见时生效）
const handleScroll = () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    if (currentNavMode.value !== 'vod' || isVodPlayerOpen.value) return;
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
const handleEnterSearch = (e: KeyboardEvent) => {
  // 输入法确认候选词的 Enter（安卓上常在 compositionend 之后派发）：不能当作搜索，
  // 否则 blur 会打断输入法提交，刚打的字就「自己消失」了
  if (isImeConfirmEnter(e, { isComposing: isSearchComposing, compositionEndedAt: searchCompositionEndedAt })) {
    return;
  }
  e.preventDefault();
  const target = e.target as HTMLElement;
  if (suggestionsVisible.value && activeSuggestionIndex.value >= 0) {
    const item = activeSuggestionList.value[activeSuggestionIndex.value];
    if (item) {
      if (target) target.blur();
      applySuggestion(item.text);
      return;
    }
  }
  if (target) target.blur(); // 软键盘收起
  closeSearchSuggestions();
  void doSearch(1);
};

// 显式清空搜索
const clearSearch = () => {
  searchKeyword.value = '';
  if (searchInputRef.value) searchInputRef.value.value = '';
  searchError.value = '';
  searchPartialNotice.value = '';
  activeSuggestionIndex.value = -1;
  loadLatestUpdates(1);
};

// 搜索视频（带请求序号，避免慢请求覆盖新结果）
const doSearch = async (page: number = 1, options: { forceRefresh?: boolean } = {}) => {
  const query = getQueryText();
  if (!query) return; // 避免软键盘 IME 输入法确认 Enter 导致的空关键词回跳首页

  const seq = ++searchSeq;
  closeSearchSuggestions();

  // 如果在播放页搜索，自动关闭播放器以展示搜索结果
  if (activeVideo.value) {
    closePlayer();
  }

  if (page === 1) {
    lastSearchQuery.value = query;
    searchKeyword.value = query;
    searchHistoryItems.value = SearchHistoryService.add(query);
    searching.value = true;
    loading.value = true;
    currentPage.value = 1;
    videoList.value = [];
    searchError.value = '';
    searchPartialNotice.value = '';
  } else {
    loadingMore.value = true;
  }
  currentSectionTitle.value = `"${query}" 的搜索结果`;

  try {
    const result = await VideoService.searchVideosDetailed(query, page, {
      forceRefresh: options.forceRefresh,
      onPartial: (progress) => {
        if (seq !== searchSeq || page !== 1) return;
        if (progress.items.length === 0) return;
        videoList.value = progress.items;
        // 任一源先返回结果就立即结束骨架屏，其余慢源继续在后台汇总
        loading.value = false;
        if (progress.partial) {
          searchPartialNotice.value = `已从 ${progress.succeededSources}/${progress.totalSources} 个视频源找到结果，正在继续搜索更多视频源...`;
        }
      },
    });
    if (seq !== searchSeq) return; // 已有更新的搜索请求，丢弃本次结果

    if (page === 1) {
      videoList.value = result.items;
      if (result.errorMessage) {
        if (result.items.length > 0) {
          searchPartialNotice.value = result.errorMessage;
          searchError.value = '';
        } else {
          searchError.value = result.errorMessage;
          searchPartialNotice.value = '';
        }
      } else if (result.partial) {
        searchPartialNotice.value = `部分视频源响应异常（${result.failedSources}/${result.totalSources} 个），结果可能不完整`;
        searchError.value = '';
      } else {
        searchError.value = '';
        searchPartialNotice.value = '';
      }
      if (result.items.length > 0) loading.value = false;
    } else {
      videoList.value = [...videoList.value, ...result.items];
      if (result.errorMessage) {
        showToast(result.errorMessage, 3000);
      }
    }
  } catch (err) {
    console.error('搜索异常:', err);
    if (seq === searchSeq) {
      if (page === 1) {
        searchError.value = '搜索请求异常，请稍后重试';
      } else {
        showToast('加载更多搜索结果失败，请稍后重试', 3000);
      }
    }
  } finally {
    if (seq === searchSeq) {
      searching.value = false;
      loading.value = false;
      loadingMore.value = false;
    }
  }
};

// 弱网下停止等待剩余慢源，保留已渐进展示的结果
const cancelSearch = () => {
  searchSeq++;
  searching.value = false;
  loading.value = false;
  loadingMore.value = false;
  if (videoList.value.length > 0) {
    searchPartialNotice.value = `已停止等待其余视频源，当前为部分搜索结果`;
    searchError.value = '';
  } else {
    searchPartialNotice.value = '已取消搜索，可点击重新搜索';
    searchError.value = '';
  }
};

// 弱网/失败后强制跳过缓存重新搜索
const retrySearch = () => {
  const query = (lastSearchQuery.value || searchKeyword.value || '').trim();
  if (!query) return;
  searchKeyword.value = query;
  if (searchInputRef.value) searchInputRef.value.value = query;
  void doSearch(1, { forceRefresh: true });
};

// 选中影片播放（进入独立点播播放页，并记忆首页原滚动位置）
// startEpisode：指定起播剧集（从缓存列表点播时使用，需跳过观看历史恢复）
const selectVideo = async (
  video: VideoDetail,
  options: { startEpisode?: VideoEpisode } = {}
) => {
  const startEpisode = options.startEpisode;
  if (!isVodPlayerOpen.value && currentNavMode.value === 'vod' && typeof window !== 'undefined') {
    const curTop = window.scrollY || document.documentElement.scrollTop || document.body.scrollTop || 0;
    savedVodScrollTop.value = clampScrollTop(curTop);
  }

  // 确保切到影视点播模式，并彻底重置直播播放状态
  currentNavMode.value = 'vod';
  isLivePlayback.value = false;
  currentLiveChannel.value = null;
  switchingChannelId.value = null;
  showVodEpisodeSheet.value = false;

  // 1. 立即切入独立播放页并置于页顶，实现零延迟响应
  isEpisodesReversed.value = false;
  activeVideo.value = video;
  nextTick(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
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

  if (startEpisode) {
    // 从缓存列表点播：严格播放用户点击的那一集，不读观看历史
    currentEpisodeName.value = startEpisode.name;
    currentEpisodeUrl.value = startEpisode.url;
    currentInitialTime.value = 0;
  } else if (lastProgress && hasSavedPlayableUrl && video.lines && video.lines.length > 0) {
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
      } else if (!startEpisode && lastProgress && hasSavedPlayableUrl) {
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
  showLiveChannelDrawer,
  showVodEpisodeSheet,
  openCacheManager: () => { showCacheManagerModal.value = true; },
  isElectron,
  filteredLiveChannels,
  currentLiveChannel,
  selectedLiveCategory,
  liveCategories: liveCategories.value,
  liveSourceConfigured,
  hasAnyLiveChannels,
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

// P2P 原生覆盖层布局联动：抽屉/TV 菜单/弹窗打开时隐藏画面（声音继续），关闭后恢复；
// 窗口尺寸变化时同步位置。（须在 useTvRemote 解构之后注册）
const anyLiveUiOverlayOpen = computed(() =>
  showLiveChannelDrawer.value ||
  showTvDrawer.value ||
  showTvMainMenu.value ||
  showSettingsModal.value ||
  showLibraryModal.value ||
  showCacheManagerModal.value
);
watch(anyLiveUiOverlayOpen, open => {
  if (isP2pNativePlaying.value) {
    nextTick(() => updateP2pOverlayLayout(open));
  }
});
if (typeof window !== 'undefined') {
  window.addEventListener('resize', () => {
    if (isP2pNativePlaying.value && !anyLiveUiOverlayOpen.value) {
      updateP2pOverlayLayout(false);
    }
  });
}

// 点击频道列表选择频道
const selectLiveChannelFromList = (ch: LiveChannel, idx: number) => {
  onSelectLiveChannel(ch, idx);
};

// 直播模式的全屏沉浸布局同样在移动端强制横屏，并隐藏 Android 系统栏
watch(isLiveFullscreen, (full) => {
  if (full) {
    showLiveChannelDrawer.value = false;
    setImmersive(true);
    lockLandscape();
  } else if (typeof document === 'undefined' || !document.fullscreenElement) {
    setImmersive(false);
    unlockOrientation();
  }
  // P2P 原生覆盖层位置随全屏状态变化同步
  if (isP2pNativePlaying.value) {
    nextTick(() => updateP2pOverlayLayout(false));
  }
});

let mobileBackListener: { remove: () => Promise<void> } | null = null;
let isUnmounted = false;

onMounted(() => {
  // 1. 初始化 TV 遥控器状态机与监听
  TvRemoteService.init();
  unregisterTvRemote = setupTvRemoteKeys();

  // 0. 初始化下载缓存服务（安卓：同步原生前台服务任务；桌面：IndexedDB）
  void DownloadCacheService.init();

  // TV 端开机直接进入沉浸全屏直播体验
  if (isTvDevice && currentNavMode.value === 'live') {
    isLiveFullscreen.value = true;
  }

  // 1.1 手机/平板端（非 TV）注册独立的 Capacitor 返回键处理
  if (Capacitor.isNativePlatform() && !isTvDevice) {
    CapApp.addListener('backButton', () => {
      const consumed = TvRemoteService.handleMobileBack({
        showLibraryModal,
        showSettingsModal,
        showMobileLiveSheet: showLiveChannelDrawer,
        showEpisodeSheet: showVodEpisodeSheet,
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

  // 1.5 后台预热接口热门搜索词（来自启用视频源的最近更新）
  void loadHotSearchKeywords();

  // 2. 启动即按 M3U 直播源自动拉取最新直播频道
  LiveTvService.initService();

  // 首屏缓存优先渲染，再后台静默刷新
  const cachedLatest = VideoService.getCachedLatestUpdates();
  if (cachedLatest.length > 0) {
    videoList.value = cachedLatest;
    currentPage.value = 1;
    loading.value = false;
  }

  const restored = isTvDevice ? false : restorePlayingState();
  if (restored && isLivePlayback.value && currentLiveChannel.value && !currentLiveChannel.value.isP2p) {
    // 会话恢复的直播直链可能带有旧端口或过期签名，启动时主动重新拉取有效直链；
    // P2P 频道不自动恢复（避免启动即拉起原生全屏页）
    playLiveChannel(currentLiveChannel.value);
  }
  fetchLiveChannels().then(() => {
    // 只有用户上次停留在直播模式时才自动播放首个频道，尊重“影视点播”偏好；
    // 自动起播只选直连频道，P2P 频道留给用户手动选择
    const first = filteredLiveChannels.value.find(c => !c.isP2p);
    if (
      !restored &&
      currentNavMode.value === 'live' &&
      first &&
      !activeVideo.value
    ) {
      playLiveChannel(first);
    }
  });

  loadLatestUpdates(1, true);
  refreshLibraryCounts();
  startHeroAutoplay();
  if (restored) {
    console.log('成功从本地恢复上次刷新前的播放界面！');
  }

  window.addEventListener('scroll', handleScroll, { passive: true });
  document.addEventListener('visibilitychange', handleVisibilityChange);
});

const handleVisibilityChange = () => {
  if (document.visibilityState === 'hidden') {
    flushHistory();
  }
};

onBeforeUnmount(() => {
  isUnmounted = true;
  resetRemoteSuggestions();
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
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  if (scrollRaf) {
    cancelAnimationFrame(scrollRaf);
    scrollRaf = 0;
  }
});
</script>

<style scoped src="./styles/app.css">
</style>
