/**
 * GroveRead (栖页) — Dedicated Forest Paper-Book Reading Viewport
 * Exposes window.GroveRead.ReaderView
 *
 * Public API:
 *   - mount(containerEl, callbacks)
 *   - open(bookMeta, bookSession, settings) -> Promise<void>
 *   - close() -> Promise<void>
 *   - applySettings(settings)
 *   - refreshTodayRing(todayMinutes, goalMinutes, syncedToGrove)
 *   - showGoalBanner(todayMinutes)
 *   - isOpen() -> boolean
 */
(function (global) {
  'use strict';

  var GroveRead = (global.GroveRead = global.GroveRead || {});

  /* ---------- Fallback Constants (aligned with GroveRead.Models) ---------- */
  var FALLBACK_THEMES = {
    paper: { id: 'paper', name: '米纸', bg: '#f7f3ea', fg: '#2a352c', sub: '#606e62', panel: '#fffdf8', accent: '#4e805b' },
    parchment: { id: 'parchment', name: '羊皮纸', bg: '#efe4cc', fg: '#352a1e', sub: '#6e5e4b', panel: '#f8f0df', accent: '#9c6c32' },
    bamboo: { id: 'bamboo', name: '护眼竹绿', bg: '#e4efe6', fg: '#213528', sub: '#526b59', panel: '#f1f8f2', accent: '#3e7450' },
    dusk: { id: 'dusk', name: '暖昏纸墨', bg: '#2d2824', fg: '#e2d7c8', sub: '#a89c8d', panel: '#38322c', accent: '#d9a252' },
    night: { id: 'night', name: '星夜深墨', bg: '#161d24', fg: '#cfd8df', sub: '#8394a1', panel: '#1e2832', accent: '#7cb58c' }
  };

  var FALLBACK_FONTS = {
    serif: { id: 'serif', name: '书卷宋体', css: '"Songti SC","STSong","Noto Serif SC","SimSun",Georgia,serif' },
    sans: { id: 'sans', name: '清雅黑体', css: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",-apple-system,sans-serif' },
    kai: { id: 'kai', name: '楷韵仿宋', css: '"Kaiti SC","STKaiti","KaiTi","FangSong",serif' },
    system: { id: 'system', name: '系统默认', css: '-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif' }
  };

  var FALLBACK_HL_COLORS = {
    ginkgo: { id: 'ginkgo', name: '银杏黄', bg: 'rgba(235, 184, 68, 0.34)', border: '#d9a028' },
    bamboo: { id: 'bamboo', name: '竹叶青', bg: 'rgba(99, 178, 137, 0.30)', border: '#45966c' },
    sakura: { id: 'sakura', name: '樱花绯', bg: 'rgba(238, 152, 170, 0.32)', border: '#d16c84' },
    sky: { id: 'sky', name: '晴空蓝', bg: 'rgba(116, 175, 214, 0.30)', border: '#4d8db8' }
  };

  var FALLBACK_SETTINGS = {
    appName: '栖页',
    theme: 'paper',
    fontFamily: 'serif',
    fontSize: 18,
    lineHeight: 1.85,
    margin: 'medium',
    pageMode: 'paginated',
    dualPageOnWide: true,
    indentFirstLine: true,
    dailyGoalMinutes: 20,
    shelfSort: 'recent'
  };

  var RING_RADIUS = 8.6;
  var RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  /* ---------- Utilities ---------- */
  function getModels() {
    return GroveRead.Models || {};
  }

  function getThemes() {
    return getModels().THEMES || FALLBACK_THEMES;
  }

  function getFonts() {
    return getModels().FONT_FAMILIES || FALLBACK_FONTS;
  }

  function getHighlightColors() {
    return getModels().HIGHLIGHT_COLORS || FALLBACK_HL_COLORS;
  }

  function getDefaultSettings() {
    return Object.assign({}, FALLBACK_SETTINGS, getModels().DEFAULT_SETTINGS || {});
  }

  function makeId(prefix) {
    if (getModels().uuid) {
      return getModels().uuid(prefix || 'id');
    }
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clamp(num, min, max) {
    return Math.max(min, Math.min(max, num));
  }

  function formatShortTime(isoStr) {
    if (!isoStr) return '';
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    return m + '-' + day + ' ' + hh + ':' + mm;
  }

  function safeCssEscape(id) {
    if (global.CSS && typeof global.CSS.escape === 'function') {
      return global.CSS.escape(id);
    }
    return String(id).replace(/([^\w-])/g, '\\$1');
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).catch(function () {
        return legacyCopy(text);
      });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {
      // ignore fallback failure
    }
  }

  /* ---------- Internal State ---------- */
  var state = {
    mounted: false,
    open: false,
    closing: false,
    containerEl: null,
    callbacks: {},
    bookMeta: null,
    bookSession: null,
    settings: getDefaultSettings(),

    chapterIndex: 0,
    chapterCount: 1,
    currentChapter: null,
    chapterPlainText: '',

    // Pagination metrics
    pageIndex: 0,
    totalPages: 1,
    pageStep: 0,
    isDual: false,

    // Scroll metrics
    scrollRatio: 0,

    // Book data caches
    bookmarks: [],
    highlights: [],

    // UI state
    chromeVisible: true,
    typoOpen: false,
    drawerOpen: false,
    drawerTab: 'toc',
    searchQuery: '',
    searchResults: [],
    searchLoading: false,

    // Selection / Highlight popover state
    popoverMode: null, // 'selection' | 'highlight' | null
    pendingSelection: null, // { startOffset, endOffset, text, prefix, suffix, rect }
    activeHighlightId: null,
    editingNote: false,
    lastHighlightColor: 'ginkgo',

    // Today ring cache
    todayMinutes: 0,
    goalMinutes: 20,
    syncedToGrove: false,

    // Timers & guards
    lastActivityPing: 0,
    progressSaveTimer: null,
    resizeTimer: null,
    selectionTimer: null,
    searchDebounceTimer: null,
    flashClearTimer: null,
    imgRelayoutTimer: null,
    suppressNextClick: false,
    renderSeq: 0,

    // Touch swipe state
    touch: {
      active: false,
      horizontal: false,
      startX: 0,
      startY: 0,
      dx: 0,
      startTime: 0
    }
  };

  // DOM refs populated on mount
  var dom = {};

  // Bound document/window handlers for clean attach/detach
  var boundHandlers = {
    keydown: null,
    resize: null,
    selectionchange: null,
    docPointerDown: null
  };

  /* ---------- Activity & Toast Helpers ---------- */
  function notifyToast(msg, type) {
    if (state.callbacks && typeof state.callbacks.onToast === 'function') {
      state.callbacks.onToast(msg, type || 'info');
    }
  }

  function pingActivity() {
    if (!state.open) return;
    var now = Date.now();
    if (now - state.lastActivityPing < 800) return;
    state.lastActivityPing = now;
    if (GroveRead.Timer && typeof GroveRead.Timer.recordActivity === 'function') {
      try {
        GroveRead.Timer.recordActivity();
      } catch (e) {
        // ignore timer errors
      }
    }
  }

  /* ---------- Shell Template ---------- */
  function buildShellHtml() {
    var themes = getThemes();
    var fonts = getFonts();

    var themeOrder = ['paper', 'parchment', 'bamboo', 'dusk', 'night'];
    var themeSwatchesHtml = themeOrder.map(function (key) {
      var t = themes[key] || FALLBACK_THEMES[key];
      return (
        '<button type="button" class="reader-theme-swatch" data-theme-id="' + escapeHtml(t.id) + '" aria-label="' + escapeHtml(t.name) + '">' +
          '<span class="reader-theme-circle" style="background:' + escapeHtml(t.bg) + ';color:' + escapeHtml(t.fg) + ';">文</span>' +
          '<span class="reader-theme-name">' + escapeHtml(t.name) + '</span>' +
        '</button>'
      );
    }).join('');

    var fontOrder = ['serif', 'sans', 'kai', 'system'];
    var fontChipsHtml = fontOrder.map(function (key) {
      var f = fonts[key] || FALLBACK_FONTS[key];
      return (
        '<button type="button" class="reader-chip-btn" data-font-id="' + escapeHtml(f.id) + '" style="font-family:' + escapeHtml(f.css) + ';">' +
          escapeHtml(f.name) +
        '</button>'
      );
    }).join('');

    return (
      /* Top Floating Glass Bar */
      '<header class="reader-topbar" role="banner">' +
        '<div class="reader-top-left">' +
          '<button type="button" class="reader-back-btn" id="r-back-btn" aria-label="返回书架" title="返回书架">' +
            '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<polyline points="15 18 9 12 15 6"></polyline>' +
            '</svg>' +
            '<span class="reader-back-text">书架</span>' +
          '</button>' +
          '<div class="reader-title-group">' +
            '<div class="reader-book-title" id="r-book-title"></div>' +
            '<div class="reader-chapter-title" id="r-chapter-title"></div>' +
          '</div>' +
        '</div>' +
        '<div class="reader-top-right">' +
          '<button type="button" class="reader-ring-pill" id="r-today-ring-btn" title="查看并同步今日阅读到森屿">' +
            '<svg class="reader-ring-svg" viewBox="0 0 22 22" aria-hidden="true">' +
              '<circle class="reader-ring-track" cx="11" cy="11" r="' + RING_RADIUS + '"></circle>' +
              '<circle class="reader-ring-progress" id="r-ring-progress" cx="11" cy="11" r="' + RING_RADIUS + '" ' +
                'stroke-dasharray="' + RING_CIRCUMFERENCE.toFixed(2) + '" ' +
                'stroke-dashoffset="' + RING_CIRCUMFERENCE.toFixed(2) + '"></circle>' +
            '</svg>' +
            '<span class="reader-ring-label" id="r-ring-label">0/20分</span>' +
            '<span class="reader-ring-sync-dot" aria-hidden="true"></span>' +
          '</button>' +
          '<button type="button" class="reader-icon-btn" id="r-bookmark-btn" aria-label="添加或取消书签" title="书签">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<path id="r-bookmark-path" d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>' +
            '</svg>' +
          '</button>' +
          '<button type="button" class="reader-icon-btn" id="r-drawer-btn" aria-label="目录、笔记与搜索" title="目录 / 笔记 / 搜索">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
              '<line x1="4" y1="6" x2="20" y2="6"></line>' +
              '<line x1="4" y1="12" x2="20" y2="12"></line>' +
              '<line x1="4" y1="18" x2="14" y2="18"></line>' +
            '</svg>' +
          '</button>' +
          '<button type="button" class="reader-icon-btn" id="r-typo-btn" aria-label="排版与主题设置" title="字体与主题">Aa</button>' +
        '</div>' +
      '</header>' +

      /* 20-Min Goal Gentle Banner */
      '<div class="reader-goal-banner" id="r-goal-banner" role="status" aria-live="polite">' +
        '<div class="reader-goal-banner-main">' +
          '<span class="reader-goal-leaf" aria-hidden="true">' +
            '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
              '<path d="M12 22v-7"></path>' +
              '<path d="M12 15C7 15 4 11 5 6c3 1 5 2 7 5 2-3 4-4 7-5 1 5-2 9-7 9z"></path>' +
            '</svg>' +
          '</span>' +
          '<div class="reader-goal-text" id="r-goal-text">今日已阅读 20 分钟，达成每日阅读目标！</div>' +
        '</div>' +
        '<div class="reader-goal-actions">' +
          '<button type="button" class="reader-goal-cta" id="r-goal-sync-btn">同步到森屿</button>' +
          '<button type="button" class="reader-goal-dismiss" id="r-goal-dismiss-btn" aria-label="稍后再说" title="关闭">×</button>' +
        '</div>' +
      '</div>' +

      /* Reading Stage */
      '<main class="reader-stage" id="r-stage">' +
        '<div class="reader-spine-shadow" aria-hidden="true"></div>' +
        '<div class="reader-running-header" aria-hidden="true">' +
          '<span class="reader-running-ellipsis" id="r-run-book"></span>' +
          '<span class="reader-running-ellipsis" id="r-run-chapter"></span>' +
        '</div>' +
        '<div class="reader-scroll-nav" id="r-scroll-prev-wrap">' +
          '<button type="button" class="reader-scroll-nav-btn" id="r-scroll-prev-btn">← 上一章</button>' +
        '</div>' +
        '<div class="reader-viewport" id="r-viewport">' +
          '<article class="reader-content" id="r-content" tabindex="0"></article>' +
        '</div>' +
        '<div class="reader-scroll-nav" id="r-scroll-next-wrap">' +
          '<button type="button" class="reader-scroll-nav-btn" id="r-scroll-next-btn">下一章 →</button>' +
        '</div>' +
        '<div class="reader-running-footer" aria-hidden="true">' +
          '<span id="r-run-page">第 1 / 1 页</span>' +
          '<span id="r-run-percent">0%</span>' +
        '</div>' +
      '</main>' +

      /* Bottom Floating Dock */
      '<footer class="reader-bottombar" role="contentinfo">' +
        '<div class="reader-dock-meta">' +
          '<span class="reader-dock-chapter-preview" id="r-dock-chapter"></span>' +
          '<span class="reader-dock-readout" id="r-dock-readout">第 1 / 1 页 · 0%</span>' +
        '</div>' +
        '<div class="reader-dock-controls">' +
          '<button type="button" class="reader-chapter-btn" id="r-prev-chapter-btn">上一章</button>' +
          '<input type="range" class="reader-progress-slider" id="r-progress-slider" min="0" max="0" step="1" value="0" aria-label="阅读进度滑块" />' +
          '<button type="button" class="reader-chapter-btn" id="r-next-chapter-btn">下一章</button>' +
        '</div>' +
      '</footer>' +

      /* Floating Typography & Theme Panel */
      '<section class="reader-typo-panel" id="r-typo-panel" aria-label="排版与主题设置">' +
        '<div class="reader-typo-header">' +
          '<span class="reader-typo-title">阅读排版与纸色</span>' +
          '<button type="button" class="reader-typo-close" id="r-typo-close" aria-label="关闭排版面板">×</button>' +
        '</div>' +
        '<div class="reader-typo-section">' +
          '<div class="reader-typo-label"><span>纸张主题</span></div>' +
          '<div class="reader-theme-grid" id="r-theme-grid">' + themeSwatchesHtml + '</div>' +
        '</div>' +
        '<div class="reader-typo-section">' +
          '<div class="reader-typo-label"><span>字体风格</span></div>' +
          '<div class="reader-chip-grid" id="r-font-grid">' + fontChipsHtml + '</div>' +
        '</div>' +
        '<div class="reader-typo-section">' +
          '<div class="reader-typo-label"><span>字号</span><span class="reader-typo-value" id="r-font-size-val">18px</span></div>' +
          '<div class="reader-stepper-row">' +
            '<button type="button" class="reader-step-btn" id="r-font-dec" aria-label="减小字号">A-</button>' +
            '<input type="range" class="reader-step-slider" id="r-font-size-slider" min="14" max="28" step="1" value="18" aria-label="字号大小" />' +
            '<button type="button" class="reader-step-btn" id="r-font-inc" aria-label="增大字号">A+</button>' +
          '</div>' +
        '</div>' +
        '<div class="reader-typo-section">' +
          '<div class="reader-typo-label"><span>行距</span><span class="reader-typo-value" id="r-line-height-val">1.85</span></div>' +
          '<div class="reader-stepper-row">' +
            '<button type="button" class="reader-step-btn" id="r-lh-dec" aria-label="减小行距">-</button>' +
            '<input type="range" class="reader-step-slider" id="r-lh-slider" min="1.5" max="2.2" step="0.05" value="1.85" aria-label="行距" />' +
            '<button type="button" class="reader-step-btn" id="r-lh-inc" aria-label="增大行距">+</button>' +
          '</div>' +
        '</div>' +
        '<div class="reader-typo-section">' +
          '<div class="reader-typo-label"><span>页边距</span></div>' +
          '<div class="reader-chip-row-3" id="r-margin-group">' +
            '<button type="button" class="reader-chip-btn" data-margin="narrow">较窄</button>' +
            '<button type="button" class="reader-chip-btn" data-margin="medium">适中</button>' +
            '<button type="button" class="reader-chip-btn" data-margin="wide">宽裕</button>' +
          '</div>' +
        '</div>' +
        '<div class="reader-typo-section">' +
          '<div class="reader-typo-label"><span>翻页方式</span></div>' +
          '<div class="reader-chip-grid" id="r-mode-group">' +
            '<button type="button" class="reader-chip-btn" data-mode="paginated">左右分页</button>' +
            '<button type="button" class="reader-chip-btn" data-mode="scroll">上下滚动</button>' +
          '</div>' +
        '</div>' +
        '<div class="reader-typo-section">' +
          '<div class="reader-toggle-row">' +
            '<div class="reader-toggle-info">' +
              '<span class="reader-toggle-title">段首缩进两字</span>' +
              '<span class="reader-toggle-sub">中文出版书籍常规排版</span>' +
            '</div>' +
            '<button type="button" class="reader-switch" id="r-indent-toggle" role="switch" aria-checked="true" aria-label="段首缩进两字"></button>' +
          '</div>' +
          '<div class="reader-toggle-row">' +
            '<div class="reader-toggle-info">' +
              '<span class="reader-toggle-title">宽屏双栏摊开书页</span>' +
              '<span class="reader-toggle-sub">iPad 横屏 / 桌面 (≥900px) 生效</span>' +
            '</div>' +
            '<button type="button" class="reader-switch" id="r-dual-toggle" role="switch" aria-checked="true" aria-label="宽屏双栏摊开书页"></button>' +
          '</div>' +
        '</div>' +
      '</section>' +

      /* Floating Selection / Highlight Popover */
      '<div class="reader-popover" id="r-popover" role="dialog" aria-label="划线与批注"></div>' +

      /* Slide-Over Drawer */
      '<div class="reader-drawer-backdrop" id="r-drawer-backdrop"></div>' +
      '<aside class="reader-drawer" id="r-drawer" aria-label="目录、书签、笔记与搜索">' +
        '<div class="reader-drawer-header">' +
          '<div class="reader-drawer-book-info">' +
            '<div class="reader-drawer-book-title" id="r-drawer-book-title"></div>' +
            '<div class="reader-drawer-book-sub" id="r-drawer-book-sub"></div>' +
          '</div>' +
          '<button type="button" class="reader-drawer-close" id="r-drawer-close" aria-label="关闭侧边栏">×</button>' +
        '</div>' +
        '<nav class="reader-drawer-tabs" role="tablist">' +
          '<button type="button" class="reader-drawer-tab active" data-tab="toc" role="tab">目录</button>' +
          '<button type="button" class="reader-drawer-tab" data-tab="bookmarks" role="tab">书签</button>' +
          '<button type="button" class="reader-drawer-tab" data-tab="highlights" role="tab">划线笔记</button>' +
          '<button type="button" class="reader-drawer-tab" data-tab="search" role="tab">全书搜索</button>' +
        '</nav>' +
        '<div class="reader-drawer-body" id="r-drawer-body"></div>' +
      '</aside>'
    );
  }

  /* ---------- Mount & Static Event Wiring ---------- */
  function cacheDomRefs(root) {
    dom.root = root;
    dom.backBtn = root.querySelector('#r-back-btn');
    dom.bookTitle = root.querySelector('#r-book-title');
    dom.chapterTitle = root.querySelector('#r-chapter-title');
    dom.todayRingBtn = root.querySelector('#r-today-ring-btn');
    dom.ringProgress = root.querySelector('#r-ring-progress');
    dom.ringLabel = root.querySelector('#r-ring-label');
    dom.bookmarkBtn = root.querySelector('#r-bookmark-btn');
    dom.bookmarkPath = root.querySelector('#r-bookmark-path');
    dom.drawerBtn = root.querySelector('#r-drawer-btn');
    dom.typoBtn = root.querySelector('#r-typo-btn');

    dom.goalBanner = root.querySelector('#r-goal-banner');
    dom.goalText = root.querySelector('#r-goal-text');
    dom.goalSyncBtn = root.querySelector('#r-goal-sync-btn');
    dom.goalDismissBtn = root.querySelector('#r-goal-dismiss-btn');

    dom.stage = root.querySelector('#r-stage');
    dom.viewport = root.querySelector('#r-viewport');
    dom.content = root.querySelector('#r-content');
    dom.scrollPrevWrap = root.querySelector('#r-scroll-prev-wrap');
    dom.scrollPrevBtn = root.querySelector('#r-scroll-prev-btn');
    dom.scrollNextWrap = root.querySelector('#r-scroll-next-wrap');
    dom.scrollNextBtn = root.querySelector('#r-scroll-next-btn');

    dom.runBook = root.querySelector('#r-run-book');
    dom.runChapter = root.querySelector('#r-run-chapter');
    dom.runPage = root.querySelector('#r-run-page');
    dom.runPercent = root.querySelector('#r-run-percent');

    dom.dockChapter = root.querySelector('#r-dock-chapter');
    dom.dockReadout = root.querySelector('#r-dock-readout');
    dom.prevChapterBtn = root.querySelector('#r-prev-chapter-btn');
    dom.nextChapterBtn = root.querySelector('#r-next-chapter-btn');
    dom.progressSlider = root.querySelector('#r-progress-slider');

    dom.typoPanel = root.querySelector('#r-typo-panel');
    dom.typoClose = root.querySelector('#r-typo-close');
    dom.themeGrid = root.querySelector('#r-theme-grid');
    dom.fontGrid = root.querySelector('#r-font-grid');
    dom.fontSizeVal = root.querySelector('#r-font-size-val');
    dom.fontDec = root.querySelector('#r-font-dec');
    dom.fontInc = root.querySelector('#r-font-inc');
    dom.fontSizeSlider = root.querySelector('#r-font-size-slider');
    dom.lhVal = root.querySelector('#r-line-height-val');
    dom.lhDec = root.querySelector('#r-lh-dec');
    dom.lhInc = root.querySelector('#r-lh-inc');
    dom.lhSlider = root.querySelector('#r-lh-slider');
    dom.marginGroup = root.querySelector('#r-margin-group');
    dom.modeGroup = root.querySelector('#r-mode-group');
    dom.indentToggle = root.querySelector('#r-indent-toggle');
    dom.dualToggle = root.querySelector('#r-dual-toggle');

    dom.popover = root.querySelector('#r-popover');

    dom.drawerBackdrop = root.querySelector('#r-drawer-backdrop');
    dom.drawer = root.querySelector('#r-drawer');
    dom.drawerBookTitle = root.querySelector('#r-drawer-book-title');
    dom.drawerBookSub = root.querySelector('#r-drawer-book-sub');
    dom.drawerClose = root.querySelector('#r-drawer-close');
    dom.drawerTabs = root.querySelectorAll('.reader-drawer-tab');
    dom.drawerBody = root.querySelector('#r-drawer-body');
  }

  function wireStaticListeners() {
    // Top bar
    dom.backBtn.addEventListener('click', function () {
      var cb = state.callbacks && state.callbacks.onExit;
      close().then(function () {
        if (typeof cb === 'function') cb();
      });
    });

    dom.todayRingBtn.addEventListener('click', function () {
      pingActivity();
      if (state.callbacks && typeof state.callbacks.onOpenGroveSyncModal === 'function') {
        state.callbacks.onOpenGroveSyncModal();
      }
    });

    dom.bookmarkBtn.addEventListener('click', function () {
      pingActivity();
      toggleCurrentBookmark();
    });

    dom.drawerBtn.addEventListener('click', function () {
      pingActivity();
      closeTypoPanel();
      closePopover();
      openDrawer(state.drawerTab || 'toc');
    });

    dom.typoBtn.addEventListener('click', function () {
      pingActivity();
      closePopover();
      if (state.typoOpen) {
        closeTypoPanel();
      } else {
        closeDrawer();
        openTypoPanel();
      }
    });

    // Goal banner
    dom.goalSyncBtn.addEventListener('click', function () {
      hideGoalBanner();
      if (state.callbacks && typeof state.callbacks.onOpenGroveSyncModal === 'function') {
        state.callbacks.onOpenGroveSyncModal();
      }
    });

    dom.goalDismissBtn.addEventListener('click', function () {
      hideGoalBanner();
    });

    // Bottom dock
    dom.prevChapterBtn.addEventListener('click', function () {
      pingActivity();
      if (state.chapterIndex > 0) {
        goToChapter(state.chapterIndex - 1, { ratio: 0 });
      }
    });

    dom.nextChapterBtn.addEventListener('click', function () {
      pingActivity();
      if (state.chapterIndex < state.chapterCount - 1) {
        goToChapter(state.chapterIndex + 1, { ratio: 0 });
      }
    });

    dom.progressSlider.addEventListener('input', function () {
      pingActivity();
      var val = parseInt(dom.progressSlider.value, 10) || 0;
      if (state.chapterCount > 1) {
        var title = getChapterTitleByIndex(val);
        dom.dockChapter.textContent = title;
        dom.dockReadout.textContent = '第 ' + (val + 1) + ' / ' + state.chapterCount + ' 章';
      } else if (state.settings.pageMode === 'paginated') {
        goToPage(val, { animate: false, save: false });
      } else {
        var ratio = clamp(val / 100, 0, 1);
        setScrollByRatio(ratio);
      }
    });

    dom.progressSlider.addEventListener('change', function () {
      pingActivity();
      var val = parseInt(dom.progressSlider.value, 10) || 0;
      if (state.chapterCount > 1) {
        if (val !== state.chapterIndex) {
          goToChapter(val, { ratio: 0 });
        } else {
          updateProgressIndicators();
        }
      } else if (state.settings.pageMode === 'paginated') {
        goToPage(val, { animate: false, save: true });
      } else {
        setScrollByRatio(clamp(val / 100, 0, 1));
        scheduleSaveProgress(true);
      }
    });

    // Scroll mode chapter buttons
    dom.scrollPrevBtn.addEventListener('click', function () {
      pingActivity();
      if (state.chapterIndex > 0) {
        goToChapter(state.chapterIndex - 1, { ratio: 0 });
      }
    });

    dom.scrollNextBtn.addEventListener('click', function () {
      pingActivity();
      if (state.chapterIndex < state.chapterCount - 1) {
        goToChapter(state.chapterIndex + 1, { ratio: 0 });
      } else {
        // Finished book — return to shelf
        var cb = state.callbacks && state.callbacks.onExit;
        close().then(function () {
          if (typeof cb === 'function') cb();
        });
      }
    });

    // Typography panel controls
    dom.typoClose.addEventListener('click', closeTypoPanel);

    dom.themeGrid.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-theme-id]');
      if (!btn) return;
      updateSettingAndNotify({ theme: btn.getAttribute('data-theme-id') });
    });

    dom.fontGrid.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-font-id]');
      if (!btn) return;
      updateSettingAndNotify({ fontFamily: btn.getAttribute('data-font-id') });
    });

    dom.fontDec.addEventListener('click', function () {
      var next = clamp((state.settings.fontSize || 18) - 1, 14, 28);
      updateSettingAndNotify({ fontSize: next });
    });

    dom.fontInc.addEventListener('click', function () {
      var next = clamp((state.settings.fontSize || 18) + 1, 14, 28);
      updateSettingAndNotify({ fontSize: next });
    });

    dom.fontSizeSlider.addEventListener('input', function () {
      var next = clamp(parseInt(dom.fontSizeSlider.value, 10) || 18, 14, 28);
      updateSettingAndNotify({ fontSize: next });
    });

    dom.lhDec.addEventListener('click', function () {
      var next = clamp(+((state.settings.lineHeight || 1.85) - 0.05).toFixed(2), 1.5, 2.2);
      updateSettingAndNotify({ lineHeight: next });
    });

    dom.lhInc.addEventListener('click', function () {
      var next = clamp(+((state.settings.lineHeight || 1.85) + 0.05).toFixed(2), 1.5, 2.2);
      updateSettingAndNotify({ lineHeight: next });
    });

    dom.lhSlider.addEventListener('input', function () {
      var next = clamp(+(parseFloat(dom.lhSlider.value) || 1.85).toFixed(2), 1.5, 2.2);
      updateSettingAndNotify({ lineHeight: next });
    });

    dom.marginGroup.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-margin]');
      if (!btn) return;
      updateSettingAndNotify({ margin: btn.getAttribute('data-margin') });
    });

    dom.modeGroup.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-mode]');
      if (!btn) return;
      updateSettingAndNotify({ pageMode: btn.getAttribute('data-mode') });
    });

    dom.indentToggle.addEventListener('click', function () {
      updateSettingAndNotify({ indentFirstLine: !state.settings.indentFirstLine });
    });

    dom.dualToggle.addEventListener('click', function () {
      updateSettingAndNotify({ dualPageOnWide: !state.settings.dualPageOnWide });
    });

    // Drawer controls
    dom.drawerBackdrop.addEventListener('click', closeDrawer);
    dom.drawerClose.addEventListener('click', closeDrawer);

    Array.prototype.forEach.call(dom.drawerTabs, function (tabBtn) {
      tabBtn.addEventListener('click', function () {
        pingActivity();
        switchDrawerTab(tabBtn.getAttribute('data-tab'));
      });
    });

    // Stage click zones, highlight click, internal EPUB links
    dom.content.addEventListener('click', handleContentClick);
    dom.stage.addEventListener('click', handleStageClick);

    // Prevent browser from silently scrolling overflow:hidden viewport horizontally
    dom.viewport.addEventListener('scroll', function () {
      if (state.settings.pageMode === 'paginated' && dom.viewport.scrollLeft !== 0) {
        dom.viewport.scrollLeft = 0;
      }
    });

    // Scroll mode tracking
    dom.stage.addEventListener('scroll', handleStageScroll, { passive: true });

    // Touch swipe in paginated mode
    dom.stage.addEventListener('touchstart', handleTouchStart, { passive: true });
    dom.stage.addEventListener('touchmove', handleTouchMove, { passive: false });
    dom.stage.addEventListener('touchend', handleTouchEnd, { passive: true });
    dom.stage.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    // Text selection triggers (mouse & touch)
    dom.content.addEventListener('mouseup', function () {
      pingActivity();
      scheduleSelectionInspect(30);
    });

    dom.content.addEventListener('touchend', function () {
      pingActivity();
      scheduleSelectionInspect(180);
    });

    // Popover delegation
    dom.popover.addEventListener('click', handlePopoverClick);
    dom.popover.addEventListener('mousedown', function (e) {
      // Keep selection intact when clicking popover buttons (not textarea)
      if (e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'INPUT') {
        e.preventDefault();
      }
    });
  }

  /* ---------- Global Listeners (attached while open) ---------- */
  function attachGlobalListeners() {
    detachGlobalListeners();

    boundHandlers.keydown = function (e) {
      if (!state.open) return;

      // Do not intercept keys while an app-level modal (e.g. GroveDay sync modal) is open above the reader
      if (document.querySelector('.modal-backdrop:not(.hidden)')) {
        return;
      }

      // Ignore when typing in inputs/textareas (except Escape)
      var tag = e.target && e.target.tagName;
      var inField = tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable);

      if (e.key === 'Escape') {
        if (state.popoverMode) {
          e.preventDefault();
          closePopover();
          return;
        }
        if (state.typoOpen) {
          e.preventDefault();
          closeTypoPanel();
          return;
        }
        if (state.drawerOpen) {
          e.preventDefault();
          closeDrawer();
          return;
        }
        if (dom.goalBanner.classList.contains('visible')) {
          e.preventDefault();
          hideGoalBanner();
          return;
        }
        if (!inField && state.chromeVisible) {
          e.preventDefault();
          setChromeVisible(false);
        }
        return;
      }

      if (inField) return;

      // If another global modal above the reader is open, do not hijack keys
      var targetNode = e.target instanceof Node ? e.target : null;
      if (targetNode && !dom.root.contains(targetNode) && targetNode !== document.body && targetNode !== document.documentElement && targetNode !== document) {
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
        e.preventDefault();
        pingActivity();
        if (state.settings.pageMode === 'paginated') {
          nextPage();
        } else {
          dom.stage.scrollBy({ top: Math.round(dom.stage.clientHeight * 0.85), behavior: 'smooth' });
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
        e.preventDefault();
        pingActivity();
        if (state.settings.pageMode === 'paginated') {
          prevPage();
        } else {
          dom.stage.scrollBy({ top: -Math.round(dom.stage.clientHeight * 0.85), behavior: 'smooth' });
        }
      }
    };

    boundHandlers.resize = function () {
      if (!state.open) return;
      clearTimeout(state.resizeTimer);
      state.resizeTimer = setTimeout(function () {
        if (!state.open) return;
        closePopover();
        recalcLayoutPreservingPosition();
      }, 120);
    };

    boundHandlers.selectionchange = function () {
      if (!state.open) return;
      if (state.editingNote) return;
      scheduleSelectionInspect(220);
    };

    boundHandlers.docPointerDown = function (e) {
      if (!state.open) return;
      var targetNode = e.target instanceof Node ? e.target : null;
      if (!targetNode) return;
      if (targetNode.closest && targetNode.closest('.modal-backdrop')) return;
      // Close typo panel when clicking outside typo panel & Aa button
      if (state.typoOpen && !dom.typoPanel.contains(targetNode) && !dom.typoBtn.contains(targetNode)) {
        closeTypoPanel();
        state.suppressNextClick = true;
        setTimeout(function () { state.suppressNextClick = false; }, 160);
      }
      // Close popover when clicking outside popover and not on a highlight
      if (state.popoverMode && !dom.popover.contains(targetNode)) {
        var clickedHl = targetNode.closest && targetNode.closest('mark.reader-hl');
        if (!clickedHl) {
          closePopover();
          state.suppressNextClick = true;
          setTimeout(function () { state.suppressNextClick = false; }, 160);
        }
      }
    };

    global.addEventListener('keydown', boundHandlers.keydown);
    global.addEventListener('resize', boundHandlers.resize);
    global.addEventListener('orientationchange', boundHandlers.resize);
    document.addEventListener('selectionchange', boundHandlers.selectionchange);
    document.addEventListener('mousedown', boundHandlers.docPointerDown, true);
    document.addEventListener('touchstart', boundHandlers.docPointerDown, { capture: true, passive: true });
  }

  function detachGlobalListeners() {
    if (boundHandlers.keydown) global.removeEventListener('keydown', boundHandlers.keydown);
    if (boundHandlers.resize) {
      global.removeEventListener('resize', boundHandlers.resize);
      global.removeEventListener('orientationchange', boundHandlers.resize);
    }
    if (boundHandlers.selectionchange) document.removeEventListener('selectionchange', boundHandlers.selectionchange);
    if (boundHandlers.docPointerDown) {
      document.removeEventListener('mousedown', boundHandlers.docPointerDown, true);
      document.removeEventListener('touchstart', boundHandlers.docPointerDown, true);
    }
    boundHandlers.keydown = null;
    boundHandlers.resize = null;
    boundHandlers.selectionchange = null;
    boundHandlers.docPointerDown = null;
  }

  /* ---------- Chrome & Overlay Controls ---------- */
  function setChromeVisible(visible) {
    state.chromeVisible = Boolean(visible);
    if (!dom.root) return;
    dom.root.classList.toggle('reader-chrome-hidden', !state.chromeVisible);
    if (!state.chromeVisible) {
      closeTypoPanel();
    }
  }

  function openTypoPanel() {
    state.typoOpen = true;
    setChromeVisible(true);
    syncTypoControlsUI();
    dom.typoPanel.classList.add('open');
    dom.typoBtn.classList.add('active');
  }

  function closeTypoPanel() {
    state.typoOpen = false;
    if (dom.typoPanel) dom.typoPanel.classList.remove('open');
    if (dom.typoBtn) dom.typoBtn.classList.remove('active');
  }

  function openDrawer(tabName) {
    state.drawerOpen = true;
    dom.drawerBackdrop.classList.add('open');
    dom.drawer.classList.add('open');
    dom.drawerBtn.classList.add('active');
    switchDrawerTab(tabName || state.drawerTab || 'toc');
  }

  function closeDrawer() {
    state.drawerOpen = false;
    if (dom.drawerBackdrop) dom.drawerBackdrop.classList.remove('open');
    if (dom.drawer) dom.drawer.classList.remove('open');
    if (dom.drawerBtn) dom.drawerBtn.classList.remove('active');
  }

  function hideGoalBanner() {
    if (dom.goalBanner) dom.goalBanner.classList.remove('visible');
  }

  /* ---------- Settings Application ---------- */
  function updateSettingAndNotify(patch) {
    pingActivity();
    var merged = Object.assign({}, state.settings, patch, {
      updatedAt: new Date().toISOString()
    });
    applySettings(merged);
    if (GroveRead.Storage && typeof GroveRead.Storage.saveSettings === 'function') {
      Promise.resolve(GroveRead.Storage.saveSettings(state.settings)).catch(function () {});
    }
    if (state.callbacks && typeof state.callbacks.onSettingsChange === 'function') {
      state.callbacks.onSettingsChange(Object.assign({}, state.settings));
    }
  }

  function syncTypoControlsUI() {
    if (!dom.root) return;
    var s = state.settings;

    Array.prototype.forEach.call(dom.themeGrid.querySelectorAll('[data-theme-id]'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-theme-id') === s.theme);
    });

    Array.prototype.forEach.call(dom.fontGrid.querySelectorAll('[data-font-id]'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-font-id') === s.fontFamily);
    });

    dom.fontSizeVal.textContent = s.fontSize + 'px';
    dom.fontSizeSlider.value = String(s.fontSize);
    dom.fontDec.disabled = s.fontSize <= 14;
    dom.fontInc.disabled = s.fontSize >= 28;

    dom.lhVal.textContent = Number(s.lineHeight).toFixed(2);
    dom.lhSlider.value = String(s.lineHeight);
    dom.lhDec.disabled = s.lineHeight <= 1.5;
    dom.lhInc.disabled = s.lineHeight >= 2.2;

    Array.prototype.forEach.call(dom.marginGroup.querySelectorAll('[data-margin]'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-margin') === s.margin);
    });

    Array.prototype.forEach.call(dom.modeGroup.querySelectorAll('[data-mode]'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-mode') === s.pageMode);
    });

    dom.indentToggle.setAttribute('aria-checked', s.indentFirstLine ? 'true' : 'false');
    dom.dualToggle.setAttribute('aria-checked', s.dualPageOnWide ? 'true' : 'false');
  }

  function applySettings(newSettings) {
    var prevRatio = state.open ? getCurrentChapterRatio() : 0;
    var defaults = getDefaultSettings();
    var merged = Object.assign({}, defaults, state.settings, newSettings || {});

    // Validate & clamp settings
    var themes = getThemes();
    if (!themes[merged.theme]) merged.theme = 'paper';
    var fonts = getFonts();
    if (!fonts[merged.fontFamily]) merged.fontFamily = 'serif';
    merged.fontSize = clamp(Math.round(Number(merged.fontSize) || 18), 14, 28);
    merged.lineHeight = clamp(+(Number(merged.lineHeight) || 1.85).toFixed(2), 1.5, 2.2);
    if (['narrow', 'medium', 'wide'].indexOf(merged.margin) === -1) merged.margin = 'medium';
    if (merged.pageMode !== 'scroll' && merged.pageMode !== 'paginated') merged.pageMode = 'paginated';
    merged.dualPageOnWide = Boolean(merged.dualPageOnWide);
    merged.indentFirstLine = Boolean(merged.indentFirstLine);

    state.settings = merged;

    if (!dom.root) return;

    dom.root.setAttribute('data-reader-theme', merged.theme);
    dom.root.setAttribute('data-reader-margin', merged.margin);
    dom.root.classList.toggle('reader-mode-paginated', merged.pageMode === 'paginated');
    dom.root.classList.toggle('reader-mode-scroll', merged.pageMode === 'scroll');
    dom.root.classList.toggle('reader-indent', merged.indentFirstLine);

    var fontDef = fonts[merged.fontFamily] || FALLBACK_FONTS.serif;
    dom.root.style.setProperty('--r-font-family', fontDef.css);
    dom.root.style.setProperty('--r-font-size', merged.fontSize + 'px');
    dom.root.style.setProperty('--r-line-height', String(merged.lineHeight));

    syncTypoControlsUI();

    if (merged.dailyGoalMinutes && merged.dailyGoalMinutes !== state.goalMinutes) {
      refreshTodayRing(state.todayMinutes, merged.dailyGoalMinutes, state.syncedToGrove);
    }

    if (state.open) {
      closePopover();
      if (merged.pageMode === 'paginated') {
        requestAnimationFrame(function () {
          if (!state.open) return;
          layoutPagination({ ratio: prevRatio, animate: false });
          updateProgressIndicators();
          updateBookmarkIconState();
        });
      } else {
        clearPaginationInlineStyles();
        dom.root.classList.remove('reader-dual-page');
        state.isDual = false;
        state.pageIndex = 0;
        state.totalPages = 1;
        requestAnimationFrame(function () {
          if (!state.open) return;
          setScrollByRatio(prevRatio);
          updateProgressIndicators();
          updateBookmarkIconState();
        });
      }
    }
  }

  /* ---------- Pagination & Scroll Layout Engine ---------- */
  function clearPaginationInlineStyles() {
    if (!dom.content) return;
    dom.content.style.width = '';
    dom.content.style.height = '';
    dom.content.style.columnCount = '';
    dom.content.style.webkitColumnCount = '';
    dom.content.style.columnWidth = '';
    dom.content.style.webkitColumnWidth = '';
    dom.content.style.columnGap = '';
    dom.content.style.webkitColumnGap = '';
    dom.content.style.transform = '';
    dom.content.classList.remove('no-transition');
  }

  function layoutPagination(options) {
    options = options || {};
    if (!state.open || state.settings.pageMode !== 'paginated' || !dom.viewport || !dom.content) {
      return;
    }

    var W = Math.floor(dom.viewport.clientWidth);
    var H = Math.floor(dom.viewport.clientHeight);
    if (W < 80 || H < 80) {
      requestAnimationFrame(function () {
        if (state.open && state.settings.pageMode === 'paginated') {
          layoutPagination(options);
        }
      });
      return;
    }

    var isDual = Boolean(state.settings.dualPageOnWide) && global.innerWidth >= 900;
    state.isDual = isDual;
    dom.root.classList.toggle('reader-dual-page', isDual);
    dom.root.style.setProperty('--r-viewport-h', H + 'px');

    var colGap;
    var colWidth;
    if (isDual) {
      colGap = (W % 2 === 0) ? 64 : 65;
      colWidth = (W - colGap) / 2;
      dom.content.style.width = W + 'px';
      dom.content.style.height = H + 'px';
      dom.content.style.columnCount = '2';
      dom.content.style.webkitColumnCount = '2';
      dom.content.style.columnWidth = Math.max(120, colWidth - 1) + 'px';
      dom.content.style.webkitColumnWidth = Math.max(120, colWidth - 1) + 'px';
      dom.content.style.columnGap = colGap + 'px';
      dom.content.style.webkitColumnGap = colGap + 'px';
    } else {
      colGap = global.innerWidth <= 600 ? 32 : 48;
      colWidth = W;
      dom.content.style.width = W + 'px';
      dom.content.style.height = H + 'px';
      dom.content.style.columnCount = '1';
      dom.content.style.webkitColumnCount = '1';
      dom.content.style.columnWidth = colWidth + 'px';
      dom.content.style.webkitColumnWidth = colWidth + 'px';
      dom.content.style.columnGap = colGap + 'px';
      dom.content.style.webkitColumnGap = colGap + 'px';
    }

    var step = W + colGap;
    state.pageStep = step;
    dom.viewport.scrollLeft = 0;

    // Force layout flush and measure horizontal column extent
    var scrollW = dom.content.scrollWidth;
    var totalPages = Math.max(1, Math.ceil((scrollW - 4) / step));
    state.totalPages = totalPages;

    var targetPage = state.pageIndex;
    if (options.goToEnd) {
      targetPage = totalPages - 1;
    } else if (typeof options.pageIndex === 'number' && !isNaN(options.pageIndex)) {
      targetPage = clamp(Math.round(options.pageIndex), 0, totalPages - 1);
    } else if (typeof options.ratio === 'number' && !isNaN(options.ratio)) {
      targetPage = totalPages <= 1 ? 0 : clamp(Math.round(options.ratio * (totalPages - 1)), 0, totalPages - 1);
    } else {
      targetPage = clamp(state.pageIndex, 0, totalPages - 1);
    }

    goToPage(targetPage, { animate: Boolean(options.animate), save: false });
  }

  function recalcLayoutPreservingPosition() {
    if (!state.open) return;
    var ratio = getCurrentChapterRatio();
    if (state.settings.pageMode === 'paginated') {
      layoutPagination({ ratio: ratio, animate: false });
      updateProgressIndicators();
    } else {
      setScrollByRatio(ratio);
      updateProgressIndicators();
    }
  }

  function goToPage(pageIdx, opts) {
    opts = opts || {};
    if (state.settings.pageMode !== 'paginated') return;
    var target = clamp(Math.round(pageIdx), 0, Math.max(0, state.totalPages - 1));
    state.pageIndex = target;

    var offset = -target * state.pageStep;
    dom.viewport.scrollLeft = 0;

    if (opts.animate === false) {
      dom.content.classList.add('no-transition');
      dom.content.style.transform = 'translate3d(' + offset + 'px, 0, 0)';
      // Force reflow before re-enabling transition
      void dom.content.offsetWidth;
      dom.content.classList.remove('no-transition');
    } else {
      dom.content.classList.remove('no-transition');
      dom.content.style.transform = 'translate3d(' + offset + 'px, 0, 0)';
    }

    closePopover();
    updateProgressIndicators();
    updateBookmarkIconState();
    if (opts.save !== false) {
      scheduleSaveProgress(false);
    }
  }

  function nextPage() {
    if (!state.open) return;
    if (state.pageIndex < state.totalPages - 1) {
      goToPage(state.pageIndex + 1, { animate: true, save: true });
    } else if (state.chapterIndex < state.chapterCount - 1) {
      goToChapter(state.chapterIndex + 1, { ratio: 0 });
    } else {
      notifyToast('已是全书最后一页', 'info');
    }
  }

  function prevPage() {
    if (!state.open) return;
    if (state.pageIndex > 0) {
      goToPage(state.pageIndex - 1, { animate: true, save: true });
    } else if (state.chapterIndex > 0) {
      goToChapter(state.chapterIndex - 1, { goToEnd: true });
    } else {
      notifyToast('已是全书第一页', 'info');
    }
  }

  function setScrollByRatio(ratio) {
    if (!dom.stage) return;
    var maxScroll = Math.max(0, dom.stage.scrollHeight - dom.stage.clientHeight);
    var r = clamp(Number(ratio) || 0, 0, 1);
    state.scrollRatio = r;
    dom.stage.scrollTop = Math.round(r * maxScroll);
  }

  function handleStageScroll() {
    if (!state.open || state.settings.pageMode !== 'scroll') return;
    pingActivity();
    var maxScroll = Math.max(1, dom.stage.scrollHeight - dom.stage.clientHeight);
    state.scrollRatio = clamp(dom.stage.scrollTop / maxScroll, 0, 1);
    updateProgressIndicators();
    updateBookmarkIconState();
    scheduleSaveProgress(false);
  }

  /* ---------- Progress & Metadata Calculation ---------- */
  function getCurrentChapterRatio() {
    if (state.settings.pageMode === 'paginated') {
      if (state.totalPages <= 1) return 0;
      return clamp(state.pageIndex / (state.totalPages - 1), 0, 1);
    }
    return clamp(state.scrollRatio, 0, 1);
  }

  function computeBookPercent() {
    var totalCh = Math.max(1, state.chapterCount);
    var inChFrac;
    if (state.settings.pageMode === 'paginated') {
      if (state.totalPages <= 1) {
        inChFrac = state.chapterIndex === totalCh - 1 ? 1 : 0;
      } else {
        inChFrac = state.pageIndex / (state.totalPages - 1);
      }
    } else {
      inChFrac = state.scrollRatio;
      if (state.chapterIndex === totalCh - 1 && (dom.stage.scrollHeight <= dom.stage.clientHeight + 8 || inChFrac >= 0.96)) {
        inChFrac = 1;
      }
    }
    if (state.bookSession && typeof state.bookSession.computeBookPercent === 'function') {
      var weighted = state.bookSession.computeBookPercent(state.chapterIndex, inChFrac);
      if (typeof weighted === 'number' && !isNaN(weighted)) {
        return clamp(Math.round(weighted), 0, 100);
      }
    }
    var raw = (state.chapterIndex + inChFrac) / totalCh;
    return clamp(Math.round(raw * 100), 0, 100);
  }

  function computeExcerpt(ratio) {
    var text = (state.chapterPlainText || '').replace(/\s+/g, ' ').trim();
    if (!text) return getCurrentChapterTitle();
    var start = clamp(Math.floor(ratio * Math.max(0, text.length - 40)), 0, Math.max(0, text.length - 1));
    var snippet = text.slice(start, start + 42).trim();
    return snippet + (start + 42 < text.length ? '…' : '');
  }

  function buildProgressSnapshot() {
    var ratio = getCurrentChapterRatio();
    var plainLen = (state.chapterPlainText || '').length;
    return {
      chapterIndex: state.chapterIndex,
      ratio: Number(ratio.toFixed(4)),
      pageIndex: state.settings.pageMode === 'paginated' ? state.pageIndex : 0,
      charOffset: Math.round(ratio * plainLen),
      excerpt: computeExcerpt(ratio),
      percent: computeBookPercent(),
      updatedAt: new Date().toISOString()
    };
  }

  function persistProgressNow() {
    if (!state.open || !state.bookMeta) return Promise.resolve(null);
    clearTimeout(state.progressSaveTimer);
    state.progressSaveTimer = null;

    var progress = buildProgressSnapshot();
    var bookId = state.bookMeta.id;
    state.bookMeta.progress = progress;
    state.bookMeta.lastOpenedAt = progress.updatedAt;

    var tasks = [];
    if (GroveRead.Storage && typeof GroveRead.Storage.updateBookProgress === 'function') {
      tasks.push(Promise.resolve(GroveRead.Storage.updateBookProgress(bookId, progress)).catch(function () {}));
    }
    if (state.callbacks && typeof state.callbacks.onProgressChange === 'function') {
      try {
        tasks.push(Promise.resolve(state.callbacks.onProgressChange(bookId, progress)).catch(function () {}));
      } catch (e) {
        // ignore callback errors
      }
    }
    return Promise.all(tasks).then(function () { return progress; });
  }

  function scheduleSaveProgress(immediate) {
    clearTimeout(state.progressSaveTimer);
    if (immediate) {
      persistProgressNow();
      return;
    }
    state.progressSaveTimer = setTimeout(function () {
      persistProgressNow();
    }, 600);
  }

  function getChapterTitleByIndex(idx) {
    if (state.bookSession && Array.isArray(state.bookSession.toc)) {
      for (var i = 0; i < state.bookSession.toc.length; i++) {
        var item = state.bookSession.toc[i];
        if (item && item.chapterIndex === idx && (item.title || item.label)) {
          return item.title || item.label;
        }
      }
    }
    if (idx === state.chapterIndex && state.currentChapter && state.currentChapter.title) {
      return state.currentChapter.title;
    }
    return '第 ' + (idx + 1) + ' 章';
  }

  function getCurrentChapterTitle() {
    if (state.currentChapter && state.currentChapter.title) {
      return state.currentChapter.title;
    }
    return getChapterTitleByIndex(state.chapterIndex);
  }

  function updateProgressIndicators() {
    if (!dom.root || !state.bookMeta) return;
    var chTitle = getCurrentChapterTitle();
    var percent = computeBookPercent();

    dom.chapterTitle.textContent = chTitle;
    dom.runChapter.textContent = chTitle;
    dom.dockChapter.textContent = chTitle;

    if (state.settings.pageMode === 'paginated') {
      var pageStr = '第 ' + (state.pageIndex + 1) + ' / ' + state.totalPages + ' 页';
      dom.runPage.textContent = pageStr;
      dom.runPercent.textContent = percent + '%';
      dom.dockReadout.textContent = pageStr + ' · 第 ' + (state.chapterIndex + 1) + '/' + state.chapterCount + ' 章 · ' + percent + '%';
    } else {
      var chStr = '第 ' + (state.chapterIndex + 1) + ' / ' + state.chapterCount + ' 章';
      dom.runPage.textContent = chStr;
      dom.runPercent.textContent = percent + '%';
      dom.dockReadout.textContent = '滚动 · ' + chStr + ' · ' + percent + '%';
    }

    // Slider bounds & value
    if (state.chapterCount > 1) {
      dom.progressSlider.min = '0';
      dom.progressSlider.max = String(state.chapterCount - 1);
      dom.progressSlider.value = String(state.chapterIndex);
    } else if (state.settings.pageMode === 'paginated') {
      dom.progressSlider.min = '0';
      dom.progressSlider.max = String(Math.max(0, state.totalPages - 1));
      dom.progressSlider.value = String(state.pageIndex);
    } else {
      dom.progressSlider.min = '0';
      dom.progressSlider.max = '100';
      dom.progressSlider.value = String(Math.round(state.scrollRatio * 100));
    }

    dom.prevChapterBtn.disabled = state.chapterIndex <= 0;
    dom.nextChapterBtn.disabled = state.chapterIndex >= state.chapterCount - 1;

    // Scroll mode top/bottom chapter nav buttons
    if (state.chapterIndex > 0) {
      dom.scrollPrevWrap.classList.remove('is-empty');
      dom.scrollPrevBtn.textContent = '← 上一章：' + getChapterTitleByIndex(state.chapterIndex - 1);
    } else {
      dom.scrollPrevWrap.classList.add('is-empty');
    }

    dom.scrollNextWrap.classList.remove('is-empty');
    if (state.chapterIndex < state.chapterCount - 1) {
      dom.scrollNextBtn.textContent = '下一章：' + getChapterTitleByIndex(state.chapterIndex + 1) + ' →';
    } else {
      dom.scrollNextBtn.textContent = '已读完本书 · 返回书架';
    }
  }

  /* ---------- Chapter Loading & Rendering ---------- */
  function goToChapter(index, options) {
    options = options || {};
    if (!state.open || !state.bookSession) return Promise.resolve();

    var targetIdx = clamp(Math.floor(index), 0, Math.max(0, state.chapterCount - 1));
    var seq = ++state.renderSeq;

    closePopover();
    clearSearchFlash();

    state.chapterIndex = targetIdx;
    dom.content.innerHTML = '<div class="reader-chapter-loading">正在翻开章节…</div>';

    return Promise.resolve(state.bookSession.getChapter(targetIdx)).then(function (chapter) {
      if (!state.open || seq !== state.renderSeq) return;

      chapter = chapter || { index: targetIdx, title: '第 ' + (targetIdx + 1) + ' 章', html: '', plainText: '' };
      state.currentChapter = chapter;

      var html = chapter.html || '';
      if (!html.trim()) {
        html = '<p class="no-indent">（本章节暂无正文内容）</p>';
      }
      dom.content.innerHTML = html;

      // Capture exact TreeWalker plainText matching highlight offsets
      state.chapterPlainText = collectTextNodes(dom.content).fullText || chapter.plainText || '';

      // Restore highlights for this chapter
      applyChapterHighlights();

      // Re-layout when inline images finish loading
      var imgs = dom.content.querySelectorAll('img');
      Array.prototype.forEach.call(imgs, function (img) {
        if (!img.complete) {
          img.addEventListener('load', function () {
            if (!state.open || seq !== state.renderSeq) return;
            clearTimeout(state.imgRelayoutTimer);
            state.imgRelayoutTimer = setTimeout(function () {
              if (state.open && seq === state.renderSeq) {
                recalcLayoutPreservingPosition();
              }
            }, 80);
          }, { once: true });
        }
      });

      // Layout & position restoration
      return new Promise(function (resolve) {
        requestAnimationFrame(function () {
          if (!state.open || seq !== state.renderSeq) {
            resolve();
            return;
          }

          if (state.settings.pageMode === 'paginated') {
            layoutPagination({
              ratio: options.ratio,
              pageIndex: options.pageIndex,
              goToEnd: options.goToEnd,
              animate: false
            });
          } else {
            clearPaginationInlineStyles();
            dom.root.classList.remove('reader-dual-page');
            state.isDual = false;
            state.pageIndex = 0;
            state.totalPages = 1;
            setScrollByRatio(options.goToEnd ? 1 : (options.ratio || 0));
          }

          // Optional fragment or highlight or search jump
          if (options.fragment) {
            scrollToFragment(options.fragment);
          } else if (options.highlightId) {
            jumpToHighlightInCurrentChapter(options.highlightId);
          } else if (options.searchHit) {
            jumpToSearchHitInCurrentChapter(options.searchHit);
          }

          updateProgressIndicators();
          updateBookmarkIconState();
          if (state.drawerOpen && state.drawerTab === 'toc') {
            renderDrawerTab('toc');
          }

          if (options.save !== false) {
            persistProgressNow();
          }
          resolve();
        });
      });
    }).catch(function (err) {
      if (!state.open || seq !== state.renderSeq) return;
      dom.content.innerHTML = '<div class="reader-chapter-loading">章节加载失败：' + escapeHtml((err && err.message) || '未知错误') + '</div>';
    });
  }

  function scrollToElementInReader(el) {
    if (!el || !dom.content.contains(el)) return;
    if (state.settings.pageMode === 'paginated') {
      var contentRect = dom.content.getBoundingClientRect();
      var targetRect = el.getBoundingClientRect();
      var offsetInContent = targetRect.left - contentRect.left;
      if (state.pageStep > 0) {
        var page = clamp(Math.floor((offsetInContent + 2) / state.pageStep), 0, Math.max(0, state.totalPages - 1));
        goToPage(page, { animate: false, save: true });
      }
    } else {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function scrollToFragment(fragment) {
    if (!fragment) return;
    var clean = String(fragment).replace(/^#/, '');
    if (!clean) return;
    var target = null;
    try {
      target = dom.content.querySelector('#' + safeCssEscape(clean)) ||
               dom.content.querySelector('[name="' + safeCssEscape(clean) + '"]');
    } catch (e) {
      target = document.getElementById(clean);
    }
    if (target && dom.content.contains(target)) {
      scrollToElementInReader(target);
    }
  }

  /* ---------- Stage Click Zones & Touch Swipe ---------- */
  function handleContentClick(e) {
    if (!state.open) return;

    // 1. Internal EPUB link
    var link = e.target && e.target.closest ? e.target.closest('a[data-epub-href]') : null;
    if (link && dom.content.contains(link)) {
      e.preventDefault();
      e.stopPropagation();
      pingActivity();
      var href = link.getAttribute('data-epub-href');
      if (href && state.bookSession && typeof state.bookSession.resolveInternalLink === 'function') {
        Promise.resolve(state.bookSession.resolveInternalLink(state.chapterIndex, href)).then(function (resolved) {
          if (resolved == null) return;
          var chIdx = typeof resolved === 'number' ? resolved : resolved.chapterIndex;
          var frag = typeof resolved === 'object' ? (resolved.fragment || resolved.hash || '') : '';
          if (typeof chIdx === 'number' && !isNaN(chIdx)) {
            if (chIdx === state.chapterIndex && frag) {
              scrollToFragment(frag);
            } else {
              goToChapter(chIdx, { ratio: 0, fragment: frag });
            }
          }
        }).catch(function () {});
      }
      return;
    }

    // 2. External link — let browser handle without turning page
    var extLink = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (extLink && dom.content.contains(extLink)) {
      e.stopPropagation();
      return;
    }

    // 3. Existing highlight click -> open edit/delete popover
    var mark = e.target && e.target.closest ? e.target.closest('mark.reader-hl[data-hl-id]') : null;
    if (mark && dom.content.contains(mark)) {
      var sel = global.getSelection ? global.getSelection() : null;
      if (sel && !sel.isCollapsed && sel.toString().trim()) {
        return; // user is actively selecting text over a highlight
      }
      e.stopPropagation();
      pingActivity();
      var hlId = mark.getAttribute('data-hl-id');
      openExistingHighlightPopover(hlId, mark.getBoundingClientRect());
    }
  }

  function handleStageClick(e) {
    if (!state.open) return;
    if (state.suppressNextClick) {
      state.suppressNextClick = false;
      return;
    }

    // Ignore clicks on buttons, links, inputs, highlights, scroll-nav
    if (e.target && e.target.closest && e.target.closest('button, a, input, textarea, mark.reader-hl, .reader-scroll-nav')) {
      return;
    }

    // Ignore if user has active text selection
    var sel = global.getSelection ? global.getSelection() : null;
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
      return;
    }

    // If popover or typo panel or drawer open, close it cleanly without page flip
    if (state.popoverMode) {
      closePopover();
      return;
    }
    if (state.typoOpen) {
      closeTypoPanel();
      return;
    }
    if (state.drawerOpen) {
      closeDrawer();
      return;
    }

    pingActivity();

    var rect = dom.stage.getBoundingClientRect();
    if (!rect.width) return;
    var relX = (e.clientX - rect.left) / rect.width;

    if (relX >= 0.30 && relX <= 0.70) {
      setChromeVisible(!state.chromeVisible);
      return;
    }

    if (state.settings.pageMode === 'paginated') {
      if (relX < 0.30) {
        prevPage();
      } else {
        nextPage();
      }
    } else {
      // In scroll mode, side tap toggles chrome subtly too
      setChromeVisible(!state.chromeVisible);
    }
  }

  function handleTouchStart(e) {
    if (!state.open || state.settings.pageMode !== 'paginated') return;
    if (!e.touches || e.touches.length !== 1) return;
    if (state.drawerOpen || state.typoOpen || state.popoverMode) return;

    var sel = global.getSelection ? global.getSelection() : null;
    if (sel && !sel.isCollapsed) return;

    var t = e.touches[0];
    state.touch.active = true;
    state.touch.horizontal = false;
    state.touch.startX = t.clientX;
    state.touch.startY = t.clientY;
    state.touch.dx = 0;
    state.touch.startTime = Date.now();
  }

  function handleTouchMove(e) {
    if (!state.touch.active || !e.touches || e.touches.length !== 1) return;
    var t = e.touches[0];
    var dx = t.clientX - state.touch.startX;
    var dy = t.clientY - state.touch.startY;

    if (!state.touch.horizontal) {
      if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        state.touch.horizontal = true;
        dom.content.classList.add('no-transition');
      } else if (Math.abs(dy) > 14) {
        state.touch.active = false;
        return;
      }
    }

    if (state.touch.horizontal) {
      e.preventDefault();
      state.touch.dx = dx;
      var baseOffset = -state.pageIndex * state.pageStep;
      var damp = 0.55;
      if ((state.pageIndex === 0 && state.chapterIndex === 0 && dx > 0) ||
          (state.pageIndex >= state.totalPages - 1 && state.chapterIndex >= state.chapterCount - 1 && dx < 0)) {
        damp = 0.2;
      }
      dom.content.style.transform = 'translate3d(' + (baseOffset + dx * damp) + 'px, 0, 0)';
    }
  }

  function handleTouchEnd() {
    if (!state.touch.active) return;
    var wasHorizontal = state.touch.horizontal;
    var dx = state.touch.dx;
    var elapsed = Date.now() - state.touch.startTime;

    state.touch.active = false;
    state.touch.horizontal = false;
    state.touch.dx = 0;

    if (!wasHorizontal) return;

    dom.content.classList.remove('no-transition');
    state.suppressNextClick = true;
    setTimeout(function () { state.suppressNextClick = false; }, 220);
    pingActivity();

    var isQuickFlick = Math.abs(dx) > 26 && elapsed < 260;
    if (dx < -48 || (dx < -26 && isQuickFlick)) {
      nextPage();
    } else if (dx > 48 || (dx > 26 && isQuickFlick)) {
      prevPage();
    } else {
      // Snap back cleanly
      goToPage(state.pageIndex, { animate: true, save: false });
    }
  }

  function handleTouchCancel() {
    if (!state.touch.active) return;
    state.touch.active = false;
    state.touch.horizontal = false;
    state.touch.dx = 0;
    dom.content.classList.remove('no-transition');
    goToPage(state.pageIndex, { animate: true, save: false });
  }

  /* ---------- TreeWalker Text Offset & Highlight Engine ---------- */
  function collectTextNodes(rootEl) {
    var nodes = [];
    var fullText = '';
    var walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT, null);
    var node;
    while ((node = walker.nextNode())) {
      var val = node.nodeValue || '';
      if (!val.length) continue;
      var start = fullText.length;
      fullText += val;
      nodes.push({ node: node, start: start, end: fullText.length, text: val });
    }
    return { nodes: nodes, fullText: fullText };
  }

  function unwrapMarksByClass(className) {
    if (!dom.content) return;
    var marks = dom.content.querySelectorAll('mark.' + className);
    if (!marks.length) return;
    Array.prototype.forEach.call(marks, function (mark) {
      var parent = mark.parentNode;
      if (!parent) return;
      while (mark.firstChild) {
        parent.insertBefore(mark.firstChild, mark);
      }
      parent.removeChild(mark);
    });
    dom.content.normalize();
  }

  function resolveHighlightRange(fullText, hl) {
    var text = hl.text || '';
    if (!text) return null;

    // 1. Exact offset match
    if (typeof hl.startOffset === 'number' && typeof hl.endOffset === 'number' &&
        hl.startOffset >= 0 && hl.endOffset > hl.startOffset && hl.endOffset <= fullText.length) {
      if (fullText.slice(hl.startOffset, hl.endOffset) === text) {
        return { start: hl.startOffset, end: hl.endOffset };
      }
    }

    // 2. Quote + prefix + suffix fallback match (handles minor DOM or cross-device differences)
    var candidates = [];
    var searchFrom = 0;
    while (searchFrom <= fullText.length) {
      var found = fullText.indexOf(text, searchFrom);
      if (found === -1) break;
      candidates.push(found);
      searchFrom = found + 1;
      if (candidates.length > 60) break;
    }

    if (candidates.length === 1) {
      return { start: candidates[0], end: candidates[0] + text.length };
    }

    if (candidates.length > 1) {
      var prefix = hl.prefix || '';
      var suffix = hl.suffix || '';
      var bestIdx = candidates[0];
      var bestScore = -1;

      for (var i = 0; i < candidates.length; i++) {
        var pos = candidates[i];
        var score = 0;
        if (prefix) {
          var actualPre = fullText.slice(Math.max(0, pos - prefix.length), pos);
          for (var p = 1; p <= Math.min(actualPre.length, prefix.length); p++) {
            if (actualPre[actualPre.length - p] === prefix[prefix.length - p]) score += 2;
            else break;
          }
        }
        if (suffix) {
          var actualSuf = fullText.slice(pos + text.length, pos + text.length + suffix.length);
          for (var s = 0; s < Math.min(actualSuf.length, suffix.length); s++) {
            if (actualSuf[s] === suffix[s]) score += 2;
            else break;
          }
        }
        if (typeof hl.startOffset === 'number') {
          score -= Math.min(20, Math.abs(pos - hl.startOffset) / 100);
        }
        if (score > bestScore) {
          bestScore = score;
          bestIdx = pos;
        }
      }
      return { start: bestIdx, end: bestIdx + text.length };
    }

    // 3. Trimmed quote fallback
    var trimmed = text.trim();
    if (trimmed && trimmed !== text) {
      var idx = fullText.indexOf(trimmed);
      if (idx !== -1) {
        return { start: idx, end: idx + trimmed.length };
      }
    }

    return null;
  }

  function wrapTextOffsetRange(startOffset, endOffset, createMarkFn) {
    var collected = collectTextNodes(dom.content);
    var slices = [];
    for (var i = 0; i < collected.nodes.length; i++) {
      var entry = collected.nodes[i];
      if (entry.end <= startOffset) continue;
      if (entry.start >= endOffset) break;
      var localStart = Math.max(0, startOffset - entry.start);
      var localEnd = Math.min(entry.text.length, endOffset - entry.start);
      if (localEnd > localStart) {
        slices.push({ node: entry.node, localStart: localStart, localEnd: localEnd });
      }
    }

    var createdMarks = [];
    // Wrap in reverse order so splitting earlier nodes doesn't disturb remaining nodes
    for (var j = slices.length - 1; j >= 0; j--) {
      var slice = slices[j];
      var textNode = slice.node;
      if (!textNode.parentNode) continue;

      // Avoid nesting highlight mark directly inside identical highlight mark
      var parentMark = textNode.parentNode.closest ? textNode.parentNode.closest('mark.reader-hl') : null;
      if (parentMark) continue;

      var targetNode = textNode;
      if (slice.localEnd < targetNode.nodeValue.length) {
        targetNode.splitText(slice.localEnd);
      }
      if (slice.localStart > 0) {
        targetNode = targetNode.splitText(slice.localStart);
      }

      var mark = createMarkFn(j === slices.length - 1);
      targetNode.parentNode.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      createdMarks.push(mark);
    }
    return createdMarks.reverse();
  }

  function applyChapterHighlights() {
    if (!dom.content || !state.bookMeta) return;
    unwrapMarksByClass('reader-hl');

    var chapterHls = state.highlights.filter(function (hl) {
      return hl && hl.chapterIndex === state.chapterIndex;
    }).sort(function (a, b) {
      return (a.startOffset || 0) - (b.startOffset || 0);
    });

    if (!chapterHls.length) return;

    var fullText = collectTextNodes(dom.content).fullText;
    for (var i = 0; i < chapterHls.length; i++) {
      var hl = chapterHls[i];
      var resolved = resolveHighlightRange(fullText, hl);
      if (!resolved) continue;

      (function (item) {
        var colorKey = getHighlightColors()[item.color] ? item.color : 'ginkgo';
        wrapTextOffsetRange(resolved.start, resolved.end, function (isLast) {
          var mark = document.createElement('mark');
          mark.className = 'reader-hl reader-hl-' + colorKey;
          mark.setAttribute('data-hl-id', item.id);
          mark.setAttribute('data-has-note', item.note && item.note.trim() ? '1' : '0');
          if (isLast) mark.setAttribute('data-hl-last', '1');
          return mark;
        });
      })(hl);
    }
  }

  function jumpToHighlightInCurrentChapter(hlId) {
    if (!hlId || !dom.content) return;
    var mark = dom.content.querySelector('mark.reader-hl[data-hl-id="' + safeCssEscape(hlId) + '"]');
    if (!mark) return;
    scrollToElementInReader(mark);
    mark.classList.add('reader-hl-pulse');
    setTimeout(function () {
      if (mark) mark.classList.remove('reader-hl-pulse');
    }, 2000);
  }

  function clearSearchFlash() {
    clearTimeout(state.flashClearTimer);
    state.flashClearTimer = null;
    unwrapMarksByClass('reader-search-flash');
  }

  function jumpToSearchHitInCurrentChapter(hit) {
    if (!hit || !dom.content) return;
    clearSearchFlash();

    var fullText = collectTextNodes(dom.content).fullText;
    var query = (hit.query || state.searchQuery || '').trim();
    if (!query || !fullText) return;

    var lowerFull = fullText.toLowerCase();
    var lowerQuery = query.toLowerCase();
    var approxOffset = typeof hit.offset === 'number' ? hit.offset
      : (typeof hit.charOffset === 'number' ? hit.charOffset
      : (typeof hit.matchIndex === 'number' ? hit.matchIndex
      : (typeof hit.index === 'number' ? hit.index : -1)));

    var foundPos = -1;
    if (approxOffset >= 0) {
      // Check exact or nearest occurrence around approxOffset
      if (lowerFull.slice(approxOffset, approxOffset + lowerQuery.length) === lowerQuery) {
        foundPos = approxOffset;
      } else {
        var windowStart = Math.max(0, approxOffset - 80);
        foundPos = lowerFull.indexOf(lowerQuery, windowStart);
      }
    }
    if (foundPos === -1) {
      foundPos = lowerFull.indexOf(lowerQuery);
    }
    if (foundPos === -1) return;

    var marks = wrapTextOffsetRange(foundPos, foundPos + query.length, function () {
      var m = document.createElement('mark');
      m.className = 'reader-search-flash';
      return m;
    });

    if (marks.length) {
      scrollToElementInReader(marks[0]);
      state.flashClearTimer = setTimeout(function () {
        clearSearchFlash();
      }, 3200);
    }
  }

  /* ---------- Text Selection & Highlight Popovers ---------- */
  function scheduleSelectionInspect(delayMs) {
    clearTimeout(state.selectionTimer);
    state.selectionTimer = setTimeout(inspectActiveSelection, delayMs);
  }

  function domPointToOffset(rootEl, container, offset) {
    try {
      var range = document.createRange();
      range.selectNodeContents(rootEl);
      range.setEnd(container, offset);
      return range.toString().length;
    } catch (e) {
      return -1;
    }
  }

  function inspectActiveSelection() {
    if (!state.open || state.editingNote || state.drawerOpen || state.typoOpen) return;
    var sel = global.getSelection ? global.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      if (state.popoverMode === 'selection') closePopover();
      return;
    }

    var range = sel.getRangeAt(0);
    if (!dom.content.contains(range.startContainer) || !dom.content.contains(range.endContainer)) {
      if (state.popoverMode === 'selection') closePopover();
      return;
    }

    var rawText = sel.toString();
    if (!rawText || !rawText.trim()) {
      if (state.popoverMode === 'selection') closePopover();
      return;
    }

    var startOffset = domPointToOffset(dom.content, range.startContainer, range.startOffset);
    var endOffset = domPointToOffset(dom.content, range.endContainer, range.endOffset);
    if (startOffset < 0 || endOffset <= startOffset) {
      return;
    }

    var fullText = collectTextNodes(dom.content).fullText;
    var exactText = fullText.slice(startOffset, endOffset) || rawText;
    if (!exactText.trim()) return;

    var rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      var rects = range.getClientRects();
      if (rects && rects.length) rect = rects[0];
    }
    if (!rect) return;

    state.pendingSelection = {
      startOffset: startOffset,
      endOffset: endOffset,
      text: exactText,
      prefix: fullText.slice(Math.max(0, startOffset - 24), startOffset),
      suffix: fullText.slice(endOffset, Math.min(fullText.length, endOffset + 24)),
      rect: rect
    };

    openSelectionPopover(rect);
  }

  function positionPopoverNearRect(rect) {
    if (!dom.popover || !rect) return;
    dom.popover.classList.add('open');

    var popW = dom.popover.offsetWidth || 280;
    var popH = dom.popover.offsetHeight || 56;
    var vw = global.innerWidth;
    var vh = global.innerHeight;

    var left = rect.left + rect.width / 2 - popW / 2;
    left = clamp(left, 10, Math.max(10, vw - popW - 10));

    var top = rect.top - popH - 12;
    if (top < 56) {
      top = rect.bottom + 12;
    }
    if (top + popH > vh - 16) {
      top = Math.max(56, vh - popH - 16);
    }

    dom.popover.style.left = Math.round(left) + 'px';
    dom.popover.style.top = Math.round(top) + 'px';
  }

  function renderColorDotsHtml(activeColor) {
    var order = ['ginkgo', 'bamboo', 'sakura', 'sky'];
    var map = getHighlightColors();
    return order.map(function (c) {
      var info = map[c] || FALLBACK_HL_COLORS[c];
      return (
        '<button type="button" class="reader-hl-dot-btn' + (activeColor === c ? ' active' : '') + '" ' +
          'data-pop-color="' + c + '" data-color="' + c + '" title="' + escapeHtml(info.name) + '" aria-label="' + escapeHtml(info.name) + '">' +
        '</button>'
      );
    }).join('');
  }

  function openSelectionPopover(rect) {
    state.popoverMode = 'selection';
    state.activeHighlightId = null;
    state.editingNote = false;

    dom.popover.innerHTML =
      '<div class="reader-pop-row">' +
        '<div class="reader-pop-colors">' + renderColorDotsHtml('') + '</div>' +
        '<button type="button" class="reader-pop-action" data-pop-act="note-new">写批注</button>' +
        '<button type="button" class="reader-pop-action" data-pop-act="copy-sel">复制</button>' +
      '</div>';

    positionPopoverNearRect(rect);
  }

  function openExistingHighlightPopover(hlId, rect, startInEditMode) {
    var hl = findHighlightById(hlId);
    if (!hl) return;

    state.popoverMode = 'highlight';
    state.activeHighlightId = hlId;
    state.pendingSelection = null;
    state.editingNote = Boolean(startInEditMode);

    var noteHtml = '';
    if (state.editingNote) {
      noteHtml =
        '<div class="reader-pop-editor">' +
          '<textarea class="reader-pop-textarea" id="r-pop-note-input" placeholder="写下此刻的想法与批注…">' + escapeHtml(hl.note || '') + '</textarea>' +
          '<div class="reader-pop-editor-actions">' +
            '<button type="button" class="reader-pop-action" data-pop-act="note-cancel">取消</button>' +
            '<button type="button" class="reader-pop-save" data-pop-act="note-save">保存批注</button>' +
          '</div>' +
        '</div>';
    } else if (hl.note && hl.note.trim()) {
      noteHtml = '<div class="reader-pop-note-display">' + escapeHtml(hl.note) + '</div>';
    }

    dom.popover.innerHTML =
      '<div class="reader-pop-row">' +
        '<div class="reader-pop-colors">' + renderColorDotsHtml(hl.color || 'ginkgo') + '</div>' +
        '<button type="button" class="reader-pop-action" data-pop-act="note-edit">' + (hl.note && hl.note.trim() ? '编辑批注' : '写批注') + '</button>' +
        '<button type="button" class="reader-pop-action" data-pop-act="copy-hl">复制</button>' +
        '<button type="button" class="reader-pop-action danger" data-pop-act="delete-hl">删除</button>' +
      '</div>' +
      noteHtml;

    positionPopoverNearRect(rect);

    if (state.editingNote) {
      var ta = dom.popover.querySelector('#r-pop-note-input');
      if (ta) {
        setTimeout(function () {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }, 20);
      }
    }
  }

  function closePopover() {
    state.popoverMode = null;
    state.pendingSelection = null;
    state.activeHighlightId = null;
    state.editingNote = false;
    if (dom.popover) {
      dom.popover.classList.remove('open');
      dom.popover.innerHTML = '';
    }
  }

  function findHighlightById(id) {
    for (var i = 0; i < state.highlights.length; i++) {
      if (state.highlights[i] && state.highlights[i].id === id) return state.highlights[i];
    }
    return null;
  }

  function createHighlightFromSelection(color, openNoteAfter) {
    if (!state.pendingSelection || !state.bookMeta) return;
    var selInfo = state.pendingSelection;
    var now = new Date().toISOString();
    var chosenColor = getHighlightColors()[color] ? color : state.lastHighlightColor || 'ginkgo';
    state.lastHighlightColor = chosenColor;

    var hl = {
      id: makeId('hl'),
      bookId: state.bookMeta.id,
      chapterIndex: state.chapterIndex,
      chapterTitle: getCurrentChapterTitle(),
      startOffset: selInfo.startOffset,
      endOffset: selInfo.endOffset,
      text: selInfo.text,
      prefix: selInfo.prefix,
      suffix: selInfo.suffix,
      color: chosenColor,
      note: '',
      createdAt: now,
      updatedAt: now
    };

    state.highlights.push(hl);
    if (global.getSelection) {
      try { global.getSelection().removeAllRanges(); } catch (e) {}
    }

    saveHighlightToStorage(hl).then(function () {
      applyChapterHighlights();
      if (state.drawerOpen && state.drawerTab === 'highlights') {
        renderDrawerTab('highlights');
      }
      if (openNoteAfter) {
        var mark = dom.content.querySelector('mark.reader-hl[data-hl-id="' + safeCssEscape(hl.id) + '"]');
        openExistingHighlightPopover(hl.id, mark ? mark.getBoundingClientRect() : selInfo.rect, true);
      } else {
        closePopover();
        notifyToast('已添加划线', 'success');
      }
    });
  }

  function saveHighlightToStorage(hl) {
    var p = (GroveRead.Storage && typeof GroveRead.Storage.saveHighlight === 'function')
      ? Promise.resolve(GroveRead.Storage.saveHighlight(hl))
      : Promise.resolve();

    return p.then(function () {
      if (state.callbacks && typeof state.callbacks.onHighlightChange === 'function') {
        state.callbacks.onHighlightChange(state.bookMeta ? state.bookMeta.id : hl.bookId);
      }
    }).catch(function () {});
  }

  function deleteHighlightById(hlId) {
    state.highlights = state.highlights.filter(function (h) { return h && h.id !== hlId; });
    var p = (GroveRead.Storage && typeof GroveRead.Storage.deleteHighlight === 'function')
      ? Promise.resolve(GroveRead.Storage.deleteHighlight(hlId))
      : Promise.resolve();

    return p.then(function () {
      applyChapterHighlights();
      if (state.drawerOpen && state.drawerTab === 'highlights') {
        renderDrawerTab('highlights');
      }
      if (state.callbacks && typeof state.callbacks.onHighlightChange === 'function') {
        state.callbacks.onHighlightChange(state.bookMeta ? state.bookMeta.id : '');
      }
    }).catch(function () {});
  }

  function handlePopoverClick(e) {
    e.stopPropagation();
    pingActivity();

    var colorBtn = e.target.closest('[data-pop-color]');
    if (colorBtn) {
      var color = colorBtn.getAttribute('data-pop-color');
      if (state.popoverMode === 'selection') {
        createHighlightFromSelection(color, false);
      } else if (state.popoverMode === 'highlight' && state.activeHighlightId) {
        var hl = findHighlightById(state.activeHighlightId);
        if (hl) {
          hl.color = color;
          hl.updatedAt = new Date().toISOString();
          state.lastHighlightColor = color;
          saveHighlightToStorage(hl).then(function () {
            applyChapterHighlights();
            var mark = dom.content.querySelector('mark.reader-hl[data-hl-id="' + safeCssEscape(hl.id) + '"]');
            if (mark) openExistingHighlightPopover(hl.id, mark.getBoundingClientRect(), state.editingNote);
            if (state.drawerOpen && state.drawerTab === 'highlights') renderDrawerTab('highlights');
          });
        }
      }
      return;
    }

    var actBtn = e.target.closest('[data-pop-act]');
    if (!actBtn) return;
    var act = actBtn.getAttribute('data-pop-act');

    if (act === 'note-new') {
      createHighlightFromSelection(state.lastHighlightColor || 'ginkgo', true);
    } else if (act === 'copy-sel') {
      var txt = state.pendingSelection ? state.pendingSelection.text : '';
      if (txt) {
        copyToClipboard(txt).then(function () {
          notifyToast('已复制选中文字', 'success');
        });
      }
      if (global.getSelection) {
        try { global.getSelection().removeAllRanges(); } catch (err) {}
      }
      closePopover();
    } else if (act === 'note-edit') {
      var mark = dom.content.querySelector('mark.reader-hl[data-hl-id="' + safeCssEscape(state.activeHighlightId) + '"]');
      openExistingHighlightPopover(state.activeHighlightId, mark ? mark.getBoundingClientRect() : dom.popover.getBoundingClientRect(), true);
    } else if (act === 'note-cancel') {
      var markC = dom.content.querySelector('mark.reader-hl[data-hl-id="' + safeCssEscape(state.activeHighlightId) + '"]');
      openExistingHighlightPopover(state.activeHighlightId, markC ? markC.getBoundingClientRect() : dom.popover.getBoundingClientRect(), false);
    } else if (act === 'note-save') {
      var hlEdit = findHighlightById(state.activeHighlightId);
      var ta = dom.popover.querySelector('#r-pop-note-input');
      if (hlEdit && ta) {
        hlEdit.note = ta.value.trim();
        hlEdit.updatedAt = new Date().toISOString();
        saveHighlightToStorage(hlEdit).then(function () {
          applyChapterHighlights();
          closePopover();
          if (state.drawerOpen && state.drawerTab === 'highlights') renderDrawerTab('highlights');
          notifyToast('批注已保存', 'success');
        });
      }
    } else if (act === 'copy-hl') {
      var hlCopy = findHighlightById(state.activeHighlightId);
      if (hlCopy && hlCopy.text) {
        copyToClipboard(hlCopy.text).then(function () {
          notifyToast('已复制划线内容', 'success');
        });
      }
      closePopover();
    } else if (act === 'delete-hl') {
      var delId = state.activeHighlightId;
      closePopover();
      deleteHighlightById(delId).then(function () {
        notifyToast('已删除划线', 'info');
      });
    }
  }

  /* ---------- Bookmarks ---------- */
  function findMatchingBookmarkForCurrentPosition() {
    var ratio = getCurrentChapterRatio();
    for (var i = 0; i < state.bookmarks.length; i++) {
      var bm = state.bookmarks[i];
      if (!bm || bm.chapterIndex !== state.chapterIndex) continue;
      if (state.settings.pageMode === 'paginated') {
        if (bm.pageIndex === state.pageIndex || Math.abs((bm.ratio || 0) - ratio) <= 0.06) {
          return bm;
        }
      } else {
        if (Math.abs((bm.ratio || 0) - ratio) <= 0.08) {
          return bm;
        }
      }
    }
    return null;
  }

  function updateBookmarkIconState() {
    if (!dom.bookmarkBtn || !dom.bookmarkPath) return;
    var existing = findMatchingBookmarkForCurrentPosition();
    dom.bookmarkBtn.classList.toggle('bookmarked', Boolean(existing));
    dom.bookmarkPath.setAttribute('fill', existing ? 'currentColor' : 'none');
  }

  function toggleCurrentBookmark() {
    if (!state.open || !state.bookMeta) return;
    var existing = findMatchingBookmarkForCurrentPosition();
    if (existing) {
      deleteBookmarkById(existing.id).then(function () {
        notifyToast('已取消此处书签', 'info');
      });
      return;
    }

    var now = new Date().toISOString();
    var ratio = getCurrentChapterRatio();
    var bm = {
      id: makeId('bm'),
      bookId: state.bookMeta.id,
      chapterIndex: state.chapterIndex,
      chapterTitle: getCurrentChapterTitle(),
      ratio: Number(ratio.toFixed(4)),
      pageIndex: state.settings.pageMode === 'paginated' ? state.pageIndex : 0,
      excerpt: computeExcerpt(ratio),
      createdAt: now,
      updatedAt: now
    };

    state.bookmarks.unshift(bm);
    var p = (GroveRead.Storage && typeof GroveRead.Storage.saveBookmark === 'function')
      ? Promise.resolve(GroveRead.Storage.saveBookmark(bm))
      : Promise.resolve();

    p.then(function () {
      updateBookmarkIconState();
      if (state.drawerOpen && state.drawerTab === 'bookmarks') {
        renderDrawerTab('bookmarks');
      }
      if (state.callbacks && typeof state.callbacks.onBookmarkChange === 'function') {
        state.callbacks.onBookmarkChange(state.bookMeta.id);
      }
      notifyToast('已添加书签', 'success');
    }).catch(function () {});
  }

  function deleteBookmarkById(id) {
    state.bookmarks = state.bookmarks.filter(function (b) { return b && b.id !== id; });
    var p = (GroveRead.Storage && typeof GroveRead.Storage.deleteBookmark === 'function')
      ? Promise.resolve(GroveRead.Storage.deleteBookmark(id))
      : Promise.resolve();

    return p.then(function () {
      updateBookmarkIconState();
      if (state.drawerOpen && state.drawerTab === 'bookmarks') {
        renderDrawerTab('bookmarks');
      }
      if (state.callbacks && typeof state.callbacks.onBookmarkChange === 'function') {
        state.callbacks.onBookmarkChange(state.bookMeta ? state.bookMeta.id : '');
      }
    }).catch(function () {});
  }

  /* ---------- Slide-Over Drawer (4 Tabs) ---------- */
  function switchDrawerTab(tabName) {
    state.drawerTab = tabName || 'toc';
    Array.prototype.forEach.call(dom.drawerTabs, function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === state.drawerTab);
    });
    renderDrawerTab(state.drawerTab);
  }

  function renderDrawerTab(tab) {
    if (!dom.drawerBody || !state.bookMeta) return;

    if (tab === 'toc') {
      renderTocTab();
    } else if (tab === 'bookmarks') {
      renderBookmarksTab();
    } else if (tab === 'highlights') {
      renderHighlightsTab();
    } else if (tab === 'search') {
      renderSearchTab();
    }
  }

  function renderTocTab() {
    var toc = (state.bookSession && Array.isArray(state.bookSession.toc) && state.bookSession.toc.length)
      ? state.bookSession.toc
      : null;

    var items = [];
    if (toc) {
      items = toc;
    } else {
      for (var i = 0; i < state.chapterCount; i++) {
        items.push({ title: '第 ' + (i + 1) + ' 章', chapterIndex: i, level: 0 });
      }
    }

    if (!items.length) {
      dom.drawerBody.innerHTML = '<div class="reader-drawer-empty">本书暂无目录信息</div>';
      return;
    }

    var html = '<div class="reader-toc-list">' + items.map(function (item, idx) {
      var chIdx = typeof item.chapterIndex === 'number' ? item.chapterIndex : idx;
      var level = clamp(Number(item.level) || 0, 0, 3);
      var label = item.title || item.label || ('第 ' + (chIdx + 1) + ' 章');
      var frag = item.fragment || item.hash || '';
      var isActive = chIdx === state.chapterIndex;
      return (
        '<button type="button" class="reader-toc-item reader-toc-level-' + level + (isActive ? ' active' : '') + '" ' +
          'data-toc-ch="' + chIdx + '" data-toc-frag="' + escapeHtml(frag) + '">' +
          '<span class="reader-toc-item-label">' + escapeHtml(label) + '</span>' +
        '</button>'
      );
    }).join('') + '</div>';

    dom.drawerBody.innerHTML = html;

    // Bind jump clicks
    dom.drawerBody.querySelector('.reader-toc-list').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-toc-ch]');
      if (!btn) return;
      pingActivity();
      var ch = parseInt(btn.getAttribute('data-toc-ch'), 10) || 0;
      var frag = btn.getAttribute('data-toc-frag') || '';
      closeDrawer();
      goToChapter(ch, { ratio: 0, fragment: frag });
    });

    // Scroll active item smoothly into center
    var activeItem = dom.drawerBody.querySelector('.reader-toc-item.active');
    if (activeItem && typeof activeItem.scrollIntoView === 'function') {
      setTimeout(function () {
        try { activeItem.scrollIntoView({ block: 'center' }); } catch (e) {}
      }, 30);
    }
  }

  function renderBookmarksTab() {
    var list = state.bookmarks.slice().sort(function (a, b) {
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

    var toolbar =
      '<div class="reader-drawer-toolbar">' +
        '<span class="reader-drawer-count">共 ' + list.length + ' 个书签</span>' +
        '<button type="button" class="reader-drawer-primary-btn" id="r-add-bm-inline">+ 标记当前页</button>' +
      '</div>';

    if (!list.length) {
      dom.drawerBody.innerHTML = toolbar + '<div class="reader-drawer-empty">还没有书签。<br/>点击右上角书签图标即可随时记下当前位置。</div>';
    } else {
      var cards = list.map(function (bm) {
        var chTitle = bm.chapterTitle || getChapterTitleByIndex(bm.chapterIndex || 0);
        var pct = Math.round(((bm.ratio || 0)) * 100);
        return (
          '<div class="reader-item-card" data-bm-id="' + escapeHtml(bm.id) + '">' +
            '<div class="reader-item-top">' +
              '<div class="reader-item-meta"><span class="reader-item-chapter">' + escapeHtml(chTitle) + '</span><span>· ' + pct + '%</span></div>' +
            '</div>' +
            (bm.excerpt ? '<div class="reader-item-quote">' + escapeHtml(bm.excerpt) + '</div>' : '') +
            '<div class="reader-item-footer">' +
              '<span class="reader-item-time">' + escapeHtml(formatShortTime(bm.createdAt)) + '</span>' +
              '<div class="reader-item-btns">' +
                '<button type="button" class="reader-mini-btn" data-bm-jump="' + escapeHtml(bm.id) + '">跳转</button>' +
                '<button type="button" class="reader-mini-btn danger" data-bm-del="' + escapeHtml(bm.id) + '">删除</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        );
      }).join('');
      dom.drawerBody.innerHTML = toolbar + '<div class="reader-card-list">' + cards + '</div>';
    }

    var addBtn = dom.drawerBody.querySelector('#r-add-bm-inline');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        pingActivity();
        if (!findMatchingBookmarkForCurrentPosition()) {
          toggleCurrentBookmark();
        } else {
          notifyToast('当前位置已存在书签', 'info');
        }
      });
    }

    var cardList = dom.drawerBody.querySelector('.reader-card-list');
    if (cardList) {
      cardList.addEventListener('click', handleBookmarkDrawerClick);
    }
  }

  function handleBookmarkDrawerClick(e) {
    if (state.drawerTab !== 'bookmarks') return;
    var jumpBtn = e.target.closest('[data-bm-jump]');
    if (jumpBtn) {
      var id = jumpBtn.getAttribute('data-bm-jump');
      var bm = state.bookmarks.find(function (b) { return b && b.id === id; });
      if (bm) {
        pingActivity();
        closeDrawer();
        goToChapter(bm.chapterIndex || 0, { ratio: bm.ratio || 0 });
      }
      return;
    }
    var delBtn = e.target.closest('[data-bm-del]');
    if (delBtn) {
      var delId = delBtn.getAttribute('data-bm-del');
      pingActivity();
      deleteBookmarkById(delId).then(function () {
        notifyToast('已删除书签', 'info');
      });
    }
  }

  function renderHighlightsTab() {
    var list = state.highlights.slice().sort(function (a, b) {
      if ((a.chapterIndex || 0) !== (b.chapterIndex || 0)) {
        return (a.chapterIndex || 0) - (b.chapterIndex || 0);
      }
      return (a.startOffset || 0) - (b.startOffset || 0);
    });

    var toolbar =
      '<div class="reader-drawer-toolbar">' +
        '<span class="reader-drawer-count">共 ' + list.length + ' 条划线与笔记</span>' +
        '<button type="button" class="reader-drawer-primary-btn" id="r-export-md-btn">导出 Markdown 笔记</button>' +
      '</div>';

    if (!list.length) {
      dom.drawerBody.innerHTML = toolbar + '<div class="reader-drawer-empty">还没有划线或批注。<br/>选中正文文字即可用森系色标划线并记录批注。</div>';
    } else {
      var cards = list.map(function (hl) {
        var chTitle = hl.chapterTitle || getChapterTitleByIndex(hl.chapterIndex || 0);
        var color = getHighlightColors()[hl.color] ? hl.color : 'ginkgo';
        return (
          '<div class="reader-item-card" data-hl-card="' + escapeHtml(hl.id) + '">' +
            '<div class="reader-item-top">' +
              '<div class="reader-item-meta">' +
                '<span class="reader-color-dot" data-color="' + color + '"></span>' +
                '<span class="reader-item-chapter">' + escapeHtml(chTitle) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="reader-item-quote">' + escapeHtml(hl.text || '') + '</div>' +
            (hl.note && hl.note.trim() ? '<div class="reader-item-note">' + escapeHtml(hl.note) + '</div>' : '') +
            '<div class="reader-item-footer">' +
              '<span class="reader-item-time">' + escapeHtml(formatShortTime(hl.updatedAt || hl.createdAt)) + '</span>' +
              '<div class="reader-item-btns">' +
                '<button type="button" class="reader-mini-btn" data-hl-jump="' + escapeHtml(hl.id) + '">跳转</button>' +
                '<button type="button" class="reader-mini-btn danger" data-hl-del="' + escapeHtml(hl.id) + '">删除</button>' +
              '</div>' +
            '</div>' +
          '</div>'
        );
      }).join('');
      dom.drawerBody.innerHTML = toolbar + '<div class="reader-card-list">' + cards + '</div>';
    }

    var exportBtn = dom.drawerBody.querySelector('#r-export-md-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', exportCurrentBookNotesMarkdown);
    }

    var cardList = dom.drawerBody.querySelector('.reader-card-list');
    if (cardList) {
      cardList.addEventListener('click', function (e) {
        var jumpBtn = e.target.closest('[data-hl-jump]');
        if (jumpBtn) {
          var id = jumpBtn.getAttribute('data-hl-jump');
          var hl = findHighlightById(id);
          if (hl) {
            pingActivity();
            closeDrawer();
            if (hl.chapterIndex === state.chapterIndex) {
              jumpToHighlightInCurrentChapter(hl.id);
            } else {
              goToChapter(hl.chapterIndex || 0, { ratio: 0, highlightId: hl.id });
            }
          }
          return;
        }
        var delBtn = e.target.closest('[data-hl-del]');
        if (delBtn) {
          var delId = delBtn.getAttribute('data-hl-del');
          pingActivity();
          deleteHighlightById(delId).then(function () {
            notifyToast('已删除划线', 'info');
          });
        }
      });
    }
  }

  function exportCurrentBookNotesMarkdown() {
    if (!state.bookMeta) return;
    pingActivity();

    var getMdPromise;
    if (GroveRead.Storage && typeof GroveRead.Storage.exportBookNotesMarkdown === 'function') {
      getMdPromise = Promise.resolve(GroveRead.Storage.exportBookNotesMarkdown(state.bookMeta.id));
    } else {
      var lines = ['# 《' + (state.bookMeta.title || '未命名书籍') + '》阅读笔记', ''];
      state.highlights.forEach(function (hl) {
        lines.push('## ' + (hl.chapterTitle || getChapterTitleByIndex(hl.chapterIndex || 0)));
        lines.push('> ' + (hl.text || ''));
        if (hl.note) lines.push('', hl.note);
        lines.push('');
      });
      getMdPromise = Promise.resolve(lines.join('\n'));
    }

    getMdPromise.then(function (markdown) {
      var content = typeof markdown === 'string' ? markdown : '';
      var safeTitle = (state.bookMeta.title || 'groveread-notes').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 60);
      var blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = safeTitle + '-阅读笔记.md';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      notifyToast('已导出 Markdown 笔记', 'success');
    }).catch(function () {
      notifyToast('导出笔记失败', 'error');
    });
  }

  function renderSearchTab() {
    dom.drawerBody.innerHTML =
      '<form class="reader-search-form" id="r-search-form">' +
        '<input type="search" class="reader-search-input" id="r-search-input" placeholder="输入关键词搜索全书…" value="' + escapeHtml(state.searchQuery) + '" />' +
        '<button type="submit" class="reader-search-btn">搜索</button>' +
      '</form>' +
      '<div id="r-search-results"></div>';

    var form = dom.drawerBody.querySelector('#r-search-form');
    var input = dom.drawerBody.querySelector('#r-search-input');

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      runFullBookSearch(input.value);
    });

    input.addEventListener('input', function () {
      clearTimeout(state.searchDebounceTimer);
      var val = input.value;
      state.searchDebounceTimer = setTimeout(function () {
        runFullBookSearch(val);
      }, 300);
    });

    renderSearchResultsArea();

    setTimeout(function () {
      if (state.drawerOpen && state.drawerTab === 'search' && input) {
        input.focus();
      }
    }, 60);
  }

  function runFullBookSearch(rawQuery) {
    var query = String(rawQuery || '').trim();
    state.searchQuery = query;
    if (!query) {
      state.searchResults = [];
      state.searchLoading = false;
      renderSearchResultsArea();
      return;
    }

    if (!state.bookSession || typeof state.bookSession.searchAll !== 'function') {
      state.searchResults = [];
      state.searchLoading = false;
      renderSearchResultsArea();
      return;
    }

    pingActivity();
    state.searchLoading = true;
    renderSearchResultsArea();

    Promise.resolve(state.bookSession.searchAll(query, 60)).then(function (results) {
      if (state.searchQuery !== query) return;
      state.searchResults = Array.isArray(results) ? results : [];
      state.searchLoading = false;
      renderSearchResultsArea();
    }).catch(function () {
      if (state.searchQuery !== query) return;
      state.searchResults = [];
      state.searchLoading = false;
      renderSearchResultsArea();
    });
  }

  function highlightSnippetHtml(snippet, query) {
    var safeText = escapeHtml(snippet || '');
    var q = (query || '').trim();
    if (!q) return safeText;
    var safeQ = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return safeText.replace(new RegExp(safeQ, 'gi'), function (m) {
        return '<mark>' + m + '</mark>';
      });
    } catch (e) {
      return safeText;
    }
  }

  function renderSearchResultsArea() {
    var area = dom.drawerBody && dom.drawerBody.querySelector('#r-search-results');
    if (!area) return;

    if (!state.searchQuery) {
      area.innerHTML = '<div class="reader-drawer-empty">输入任意词句，实时检索全书章节并直达对应段落。</div>';
      return;
    }

    if (state.searchLoading) {
      area.innerHTML = '<div class="reader-drawer-empty">正在检索全书…</div>';
      return;
    }

    if (!state.searchResults.length) {
      area.innerHTML = '<div class="reader-drawer-empty">未找到包含「' + escapeHtml(state.searchQuery) + '」的内容</div>';
      return;
    }

    var countHtml = '<div class="reader-drawer-toolbar"><span class="reader-drawer-count">找到 ' + state.searchResults.length + ' 处匹配</span></div>';
    var itemsHtml = state.searchResults.map(function (hit, idx) {
      var chTitle = hit.chapterTitle || getChapterTitleByIndex(hit.chapterIndex || 0);
      var snippet = hit.snippet || hit.excerpt || hit.text || '';
      return (
        '<button type="button" class="reader-search-result" data-hit-idx="' + idx + '">' +
          '<span class="reader-search-chapter">' + escapeHtml(chTitle) + '</span>' +
          '<span class="reader-search-snippet">' + highlightSnippetHtml(snippet, state.searchQuery) + '</span>' +
        '</button>'
      );
    }).join('');

    area.innerHTML = countHtml + '<div class="reader-card-list">' + itemsHtml + '</div>';

    area.querySelector('.reader-card-list').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-hit-idx]');
      if (!btn) return;
      var idx = parseInt(btn.getAttribute('data-hit-idx'), 10);
      var hit = state.searchResults[idx];
      if (!hit) return;
      pingActivity();
      closeDrawer();
      var hitPayload = Object.assign({}, hit, { query: state.searchQuery });
      if ((hit.chapterIndex || 0) === state.chapterIndex) {
        jumpToSearchHitInCurrentChapter(hitPayload);
      } else {
        goToChapter(hit.chapterIndex || 0, { ratio: 0, searchHit: hitPayload });
      }
    });
  }

  /* ---------- Public API Methods ---------- */
  function mount(containerEl, callbacks) {
    if (!containerEl) {
      throw new Error('ReaderView.mount requires a valid containerEl');
    }
    state.containerEl = containerEl;
    state.callbacks = callbacks || {};
    containerEl.innerHTML = buildShellHtml();
    cacheDomRefs(containerEl);
    wireStaticListeners();
    state.mounted = true;
    applySettings(state.settings);
  }

  function open(bookMeta, bookSession, settings) {
    if (!state.mounted || !dom.root) {
      return Promise.reject(new Error('ReaderView must be mounted before open()'));
    }

    var prep = state.open ? close() : Promise.resolve();

    return prep.then(function () {
      state.open = true;
      state.bookMeta = Object.assign({}, bookMeta);
      state.bookSession = bookSession;
      state.chapterCount = Math.max(
        1,
        (bookSession && typeof bookSession.getChapterCount === 'function' ? bookSession.getChapterCount() : 0) ||
        bookMeta.chapterCount ||
        (bookSession && Array.isArray(bookSession.toc) ? bookSession.toc.length : 1)
      );
      state.searchQuery = '';
      state.searchResults = [];
      state.searchLoading = false;
      state.bookmarks = [];
      state.highlights = [];

      // Populate titles
      var bookTitle = bookMeta.title || (bookSession && bookSession.title) || '未命名书籍';
      var author = bookMeta.author || (bookSession && bookSession.author) || '';
      dom.bookTitle.textContent = bookTitle;
      dom.runBook.textContent = bookTitle;
      dom.drawerBookTitle.textContent = bookTitle;
      dom.drawerBookSub.textContent = (author ? author + ' · ' : '') + '共 ' + state.chapterCount + ' 章';

      // Show reader container & initial chrome
      dom.root.classList.remove('hidden');
      dom.root.setAttribute('aria-hidden', 'false');
      setChromeVisible(true);
      closeTypoPanel();
      closeDrawer();
      closePopover();
      hideGoalBanner();

      // Apply settings before rendering chapter
      applySettings(settings || state.settings);

      attachGlobalListeners();

      // Load bookmarks, highlights, and freshest book progress from Storage
      var loadBookmarksP = (GroveRead.Storage && typeof GroveRead.Storage.getBookmarks === 'function')
        ? Promise.resolve(GroveRead.Storage.getBookmarks(bookMeta.id)).catch(function () { return []; })
        : Promise.resolve([]);
      var loadHighlightsP = (GroveRead.Storage && typeof GroveRead.Storage.getHighlights === 'function')
        ? Promise.resolve(GroveRead.Storage.getHighlights(bookMeta.id)).catch(function () { return []; })
        : Promise.resolve([]);
      var loadFreshBookP = (GroveRead.Storage && typeof GroveRead.Storage.getBook === 'function')
        ? Promise.resolve(GroveRead.Storage.getBook(bookMeta.id)).catch(function () { return null; })
        : Promise.resolve(null);

      return Promise.all([loadBookmarksP, loadHighlightsP, loadFreshBookP]).then(function (res) {
        if (!state.open) return;
        state.bookmarks = Array.isArray(res[0]) ? res[0] : [];
        state.highlights = Array.isArray(res[1]) ? res[1] : [];

        var freshBook = res[2];
        var savedProgress = (freshBook && freshBook.progress) || bookMeta.progress || {};
        var chIdx = clamp(Number(savedProgress.chapterIndex) || 0, 0, Math.max(0, state.chapterCount - 1));
        var ratio = clamp(Number(savedProgress.ratio) || 0, 0, 1);

        // Refresh today ring from Timer / Storage if available
        if (GroveRead.Timer && typeof GroveRead.Timer.getTodayMinutes === 'function') {
          var mins = GroveRead.Timer.getTodayMinutes();
          var goal = (state.settings && state.settings.dailyGoalMinutes) || state.goalMinutes || 20;
          refreshTodayRing(mins, goal, state.syncedToGrove);
        }

        pingActivity();

        return goToChapter(chIdx, {
          ratio: ratio,
          pageIndex: (ratio === 0 && typeof savedProgress.pageIndex === 'number') ? savedProgress.pageIndex : undefined,
          save: true
        });
      });
    });
  }

  function close() {
    if (!state.open || state.closing) {
      return Promise.resolve();
    }
    state.closing = true;

    clearTimeout(state.progressSaveTimer);
    clearTimeout(state.resizeTimer);
    clearTimeout(state.selectionTimer);
    clearTimeout(state.searchDebounceTimer);
    clearTimeout(state.flashClearTimer);
    clearTimeout(state.imgRelayoutTimer);

    // Save final progress while chapter state is still intact
    var saveP = persistProgressNow();

    closePopover();
    closeTypoPanel();
    closeDrawer();
    hideGoalBanner();
    detachGlobalListeners();

    var session = state.bookSession;
    state.open = false;
    state.bookMeta = null;
    state.bookSession = null;
    state.currentChapter = null;
    state.chapterPlainText = '';
    state.bookmarks = [];
    state.highlights = [];

    if (dom.content) {
      dom.content.innerHTML = '';
      clearPaginationInlineStyles();
    }
    if (dom.root) {
      dom.root.classList.add('hidden');
      dom.root.setAttribute('aria-hidden', 'true');
    }

    if (session && typeof session.dispose === 'function') {
      try {
        session.dispose();
      } catch (e) {
        // ignore dispose errors
      }
    }

    return Promise.resolve(saveP).then(function () {
      state.closing = false;
    }, function () {
      state.closing = false;
    });
  }

  function refreshTodayRing(todayMinutes, goalMinutes, syncedToGrove) {
    var mins = Math.max(0, Math.floor(Number(todayMinutes) || 0));
    var goal = Math.max(1, Math.round(Number(goalMinutes) || (state.settings && state.settings.dailyGoalMinutes) || 20));
    var synced = Boolean(syncedToGrove);

    state.todayMinutes = mins;
    state.goalMinutes = goal;
    state.syncedToGrove = synced;

    if (!dom.todayRingBtn || !dom.ringProgress || !dom.ringLabel) return;

    var ratio = clamp(mins / goal, 0, 1);
    var dashOffset = RING_CIRCUMFERENCE * (1 - ratio);
    var reached = mins >= goal;

    dom.ringProgress.style.strokeDashoffset = dashOffset.toFixed(2);
    dom.todayRingBtn.classList.toggle('goal-reached', reached);
    dom.todayRingBtn.classList.toggle('is-synced', synced);

    if (synced) {
      dom.ringLabel.textContent = mins + '分 已同步';
      dom.todayRingBtn.title = '今日已读 ' + mins + ' 分钟（已同步到森屿），点击可更新同步';
    } else if (reached) {
      dom.ringLabel.textContent = mins + '/' + goal + '分 ✓';
      dom.todayRingBtn.title = '今日已达标 ' + mins + ' 分钟！点击手动同步到森屿';
    } else {
      dom.ringLabel.textContent = mins + '/' + goal + '分';
      dom.todayRingBtn.title = '今日已专注阅读 ' + mins + ' / ' + goal + ' 分钟，点击查看同步到森屿';
    }
  }

  function showGoalBanner(todayMinutes) {
    if (!state.open || !dom.goalBanner || !dom.goalText) return;
    var mins = Math.max(1, Math.round(Number(todayMinutes) || state.todayMinutes || 20));
    var goal = (state.settings && state.settings.dailyGoalMinutes) || state.goalMinutes || 20;
    dom.goalText.innerHTML = '今日已专注阅读 <strong>' + mins + ' 分钟</strong>，达成 ' + goal + ' 分钟阅读目标！';
    dom.goalBanner.classList.add('visible');
  }

  function isOpen() {
    return Boolean(state.open);
  }

  /* ---------- Export ---------- */
  GroveRead.ReaderView = {
    mount: mount,
    open: open,
    close: close,
    applySettings: applySettings,
    refreshTodayRing: refreshTodayRing,
    showGoalBanner: showGoalBanner,
    isOpen: isOpen
  };
})(window);
