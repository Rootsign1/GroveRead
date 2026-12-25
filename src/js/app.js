(function () {
  'use strict';

  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const RING_CIRCUMFERENCE = 2 * Math.PI * 10; // r = 10 -> ~62.83185
  const GOAL_BANNER_DISMISSED_KEY = 'groveread_goal_banner_dismissed_v1';

  const state = {
    initialized: false,
    books: [],
    readingLogs: [],
    settings: null,
    filter: 'all',
    searchQuery: '',
    sort: 'recent',
    activeBookId: null,
    activeSession: null,
    downloadingIds: new Set(),
    uploadingIds: new Set(),
    statsMonthKey: '',
    activeMenuBookId: null,
    pendingBackupMode: 'merge',
    gdPreview: null,
    gdEditingConfig: false,
    dragDepth: 0
  };

  const dom = {};

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatSyncTime(iso) {
    if (!iso) return '尚未同步';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '刚刚';
      const pad = (n) => (n < 10 ? '0' + n : '' + n);
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch (e) {
      return '刚刚';
    }
  }

  function sanitizeFilename(name) {
    return String(name || '未命名')
      .replace(/[\\/:*?"<>|]/g, '_')
      .trim()
      .slice(0, 80) || '未命名';
  }

  function triggerDownload(content, fileName, mimeType) {
    const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function isBookFinished(book) {
    const pct = Number(book && book.progress && book.progress.percent) || 0;
    return pct >= 99;
  }

  function isBookReading(book) {
    if (isBookFinished(book)) return false;
    const pct = Number(book && book.progress && book.progress.percent) || 0;
    return pct > 0 || Boolean(book && book.lastOpenedAt);
  }

  function isBookCloudOnly(book) {
    return Boolean(book && !book.localCached && book.cloudPath);
  }

  function getCoverThemeIndex(seedStr) {
    const h = GroveRead.Models && typeof GroveRead.Models.hashString === 'function'
      ? GroveRead.Models.hashString(String(seedStr || 'book'))
      : 0.3;
    return Math.min(5, Math.max(0, Math.floor(h * 6)));
  }

  function getGoalMinutes() {
    const def = (GroveRead.Models && GroveRead.Models.DEFAULT_SETTINGS && GroveRead.Models.DEFAULT_SETTINGS.dailyGoalMinutes) || 20;
    const val = Number(state.settings && state.settings.dailyGoalMinutes);
    return Number.isFinite(val) && val > 0 ? val : def;
  }

  function getTodayDateStr() {
    return GroveRead.Models && typeof GroveRead.Models.todayStr === 'function'
      ? GroveRead.Models.todayStr()
      : new Date().toISOString().slice(0, 10);
  }

  function getTodayLogFromState() {
    const today = getTodayDateStr();
    return state.readingLogs.find((l) => l && l.date === today) || null;
  }

  function getTodayLiveStats() {
    const todayLog = getTodayLogFromState();
    const storedSeconds = todayLog ? (Number(todayLog.seconds) || 0) : 0;
    const timerSeconds = (GroveRead.Timer && typeof GroveRead.Timer.getTodaySeconds === 'function')
      ? GroveRead.Timer.getTodaySeconds()
      : 0;
    const todaySeconds = Math.max(storedSeconds, timerSeconds);
    const todayMinutes = Math.floor(todaySeconds / 60);
    const goalMinutes = getGoalMinutes();
    const syncedMinutes = todayLog ? Math.max(0, Math.round(Number(todayLog.groveSyncedMinutes) || 0)) : 0;
    const syncedToGrove = syncedMinutes > 0;
    const bookTitles = [];
    if (todayLog && Array.isArray(todayLog.books)) {
      todayLog.books.forEach((b) => {
        if (b && b.title && !bookTitles.includes(b.title)) {
          bookTitles.push(b.title);
        }
      });
    }
    if (state.activeBookId) {
      const activeBook = state.books.find((b) => b.id === state.activeBookId);
      if (activeBook && activeBook.title && !bookTitles.includes(activeBook.title)) {
        bookTitles.push(activeBook.title);
      }
    }

    return {
      date: getTodayDateStr(),
      todaySeconds,
      todayMinutes,
      goalMinutes,
      goalReached: todaySeconds >= goalMinutes * 60,
      syncedMinutes,
      syncedToGrove,
      bookTitles
    };
  }

  // ==================== Toast Notifications ====================

  function showToast(message, type) {
    const container = dom.toastContainer || $('toast-container');
    if (!container || !message) return;

    const item = document.createElement('div');
    item.className = 'toast-item' + (type ? ` toast-${type}` : '');
    item.textContent = String(message);
    container.appendChild(item);

    // Keep at most 3 stacked toasts
    while (container.children.length > 3) {
      container.removeChild(container.firstChild);
    }

    const duration = type === 'error' ? 4200 : 2800;
    setTimeout(() => {
      item.classList.add('toast-leaving');
      setTimeout(() => {
        if (item.parentNode) item.parentNode.removeChild(item);
      }, 220);
    }, duration);
  }

  // ==================== Service Worker ====================

  function registerServiceWorker() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const proto = window.location && window.location.protocol;
    const host = window.location && window.location.hostname;
    const isSecure = proto === 'https:' || host === 'localhost' || host === '127.0.0.1';
    if (!isSecure) return;

    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('[GroveRead] Service Worker registration skipped:', err);
    });
  }

  // ==================== Modal Management ====================

  function getOpenModals() {
    return Array.from(document.querySelectorAll('.modal-backdrop:not(.hidden)'));
  }

  function openModal(modalId) {
    closeBookMenu();
    const el = $(modalId);
    if (!el) return;
    el.classList.remove('hidden');
    document.body.classList.add('modal-open');
  }

  function closeModal(modalId) {
    const el = $(modalId);
    if (el) el.classList.add('hidden');
    if (getOpenModals().length === 0) {
      document.body.classList.remove('modal-open');
    }
  }

  function closeTopModal() {
    const open = getOpenModals();
    if (open.length === 0) return false;
    const top = open[open.length - 1];
    closeModal(top.id);
    return true;
  }

  // ==================== Data Loading ====================

  async function reloadLibrary() {
    const [books, logs, settings] = await Promise.all([
      GroveRead.Storage.getAllBooks(),
      GroveRead.Storage.getAllReadingLogs(),
      GroveRead.Storage.getSettings()
    ]);

    state.books = Array.isArray(books) ? books : [];
    state.readingLogs = Array.isArray(logs) ? logs : [];
    state.settings = Object.assign(
      {},
      (GroveRead.Models && GroveRead.Models.DEFAULT_SETTINGS) || {},
      settings || {}
    );

    if (state.settings.shelfSort && ['recent', 'added', 'title', 'progress'].includes(state.settings.shelfSort)) {
      state.sort = state.settings.shelfSort;
      if (dom.sortSelect) dom.sortSelect.value = state.sort;
    }

    if (GroveRead.Timer && typeof GroveRead.Timer.refreshFromStorage === 'function') {
      await GroveRead.Timer.refreshFromStorage();
    }

    renderShelf();
    refreshTodayRing();
    updateShelfGoalBanner();
  }

  // ==================== Today's 20-min Ring & Banner ====================

  function refreshTodayRing(overrideMinutes, overrideGoal) {
    const live = getTodayLiveStats();
    const minutes = overrideMinutes != null ? Math.max(0, Math.floor(Number(overrideMinutes) || 0)) : live.todayMinutes;
    const goal = overrideGoal != null ? Math.max(1, Number(overrideGoal) || 20) : live.goalMinutes;
    const ratio = Math.min(1, Math.max(0, (live.todaySeconds > minutes * 60 ? live.todaySeconds / (goal * 60) : minutes / goal)));
    const offset = RING_CIRCUMFERENCE * (1 - ratio);
    const reached = minutes >= goal;

    if (dom.headerRingFg) {
      dom.headerRingFg.setAttribute('stroke-dasharray', RING_CIRCUMFERENCE.toFixed(2));
      dom.headerRingFg.setAttribute('stroke-dashoffset', offset.toFixed(2));
    }
    if (dom.headerRingText) {
      dom.headerRingText.textContent = reached ? `${minutes}分` : `${minutes}/${goal}分`;
    }
    if (dom.btnGroveRing) {
      dom.btnGroveRing.classList.toggle('goal-reached', reached);
      dom.btnGroveRing.classList.toggle('synced-today', live.syncedToGrove);
      dom.btnGroveRing.title = live.syncedToGrove
        ? `今日阅读 ${minutes} 分钟（已同步 ${live.syncedMinutes} 分钟到森屿）· 点击再次查看或更新`
        : `今日阅读 ${minutes}/${goal} 分钟 · 点击手动同步到森屿（GroveDay）`;
    }
    if (dom.headerRingSynced) {
      dom.headerRingSynced.classList.toggle('hidden', !live.syncedToGrove);
    }

    if (GroveRead.ReaderView && typeof GroveRead.ReaderView.refreshTodayRing === 'function') {
      try {
        GroveRead.ReaderView.refreshTodayRing(minutes, goal, live.syncedToGrove);
      } catch (e) {}
    }
  }

  function isGoalBannerDismissedToday() {
    try {
      return localStorage.getItem(GOAL_BANNER_DISMISSED_KEY) === getTodayDateStr();
    } catch (e) {
      return false;
    }
  }

  function dismissGoalBannerToday() {
    try {
      localStorage.setItem(GOAL_BANNER_DISMISSED_KEY, getTodayDateStr());
    } catch (e) {}
    if (dom.shelfGoalBanner) {
      dom.shelfGoalBanner.classList.add('hidden');
    }
  }

  function updateShelfGoalBanner() {
    if (!dom.shelfGoalBanner) return;
    const live = getTodayLiveStats();
    const shouldShow = live.goalReached
      && !isGoalBannerDismissedToday()
      && live.syncedMinutes < live.todayMinutes;

    if (shouldShow) {
      if (dom.shelfGoalText) {
        dom.shelfGoalText.textContent = live.syncedToGrove
          ? `今日有效阅读已达 ${live.todayMinutes} 分钟（森屿已记录 ${live.syncedMinutes} 分钟），可手动更新到森屿。`
          : `今日已静心阅读 ${live.todayMinutes} 分钟，达成 ${live.goalMinutes} 分钟目标！可手动同步到森屿种下银杏树。`;
      }
      dom.shelfGoalBanner.classList.remove('hidden');
    } else {
      dom.shelfGoalBanner.classList.add('hidden');
    }
  }

  // ==================== Header Cloud Sync Pill ====================

  function refreshHeaderSyncPill() {
    const gistState = GroveRead.GistSync ? GroveRead.GistSync.getState() : { configured: false, status: 'disconnected' };
    const repoState = GroveRead.RepoSync ? GroveRead.RepoSync.getState() : { configured: false, status: 'disconnected' };

    let dotClass = 'dot-local';
    let label = '云同步';

    if (gistState.status === 'syncing' || repoState.status === 'syncing') {
      dotClass = 'dot-syncing';
      label = '同步中…';
    } else if (gistState.status === 'error' || repoState.status === 'error') {
      dotClass = 'dot-error';
      label = '同步异常';
    } else if (gistState.configured && (gistState.status === 'synced' || gistState.status === 'idle')) {
      dotClass = 'dot-synced';
      label = repoState.configured ? '双云已连' : '已同步';
    } else if (repoState.configured) {
      dotClass = 'dot-synced';
      label = '私有书库';
    } else if (gistState.status === 'offline' || repoState.status === 'offline') {
      dotClass = 'dot-local';
      label = '离线本地';
    }

    if (dom.headerSyncDot) {
      dom.headerSyncDot.className = `sync-dot ${dotClass}`;
    }
    if (dom.headerSyncText) {
      dom.headerSyncText.textContent = label;
    }
  }

  // ==================== Bookshelf Rendering ====================

  function getFilteredAndSortedBooks() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = state.books.slice();

    if (state.filter === 'reading') {
      list = list.filter(isBookReading);
    } else if (state.filter === 'finished') {
      list = list.filter(isBookFinished);
    } else if (state.filter === 'cloud') {
      list = list.filter(isBookCloudOnly);
    }

    if (q) {
      list = list.filter((b) => {
        const title = String(b.title || '').toLowerCase();
        const author = String(b.author || '').toLowerCase();
        const fname = String(b.fileName || '').toLowerCase();
        return title.includes(q) || author.includes(q) || fname.includes(q);
      });
    }

    list.sort((a, b) => {
      if (state.sort === 'added') {
        return String(b.addedAt || '').localeCompare(String(a.addedAt || ''));
      }
      if (state.sort === 'title') {
        return String(a.title || '').localeCompare(String(b.title || ''), 'zh-CN');
      }
      if (state.sort === 'progress') {
        const pa = Number(a.progress && a.progress.percent) || 0;
        const pb = Number(b.progress && b.progress.percent) || 0;
        if (pb !== pa) return pb - pa;
        return String(b.lastOpenedAt || b.addedAt || '').localeCompare(String(a.lastOpenedAt || a.addedAt || ''));
      }
      // Default: 'recent'
      const ta = a.lastOpenedAt || a.addedAt || a.updatedAt || '';
      const tb = b.lastOpenedAt || b.addedAt || b.updatedAt || '';
      return String(tb).localeCompare(String(ta));
    });

    return list;
  }

  function updateFilterCounts() {
    const counts = {
      all: state.books.length,
      reading: state.books.filter(isBookReading).length,
      finished: state.books.filter(isBookFinished).length,
      cloud: state.books.filter(isBookCloudOnly).length
    };
    Object.keys(counts).forEach((key) => {
      const badge = document.querySelector(`[data-count="${key}"]`);
      if (badge) badge.textContent = String(counts[key]);
    });
  }

  function buildBookCardHtml(book) {
    const id = escapeHtml(book.id);
    const title = escapeHtml(book.title || '未命名书籍');
    const author = escapeHtml(book.author || '未知作者');
    const format = escapeHtml(String(book.format || 'epub').toUpperCase());
    const pct = Math.max(0, Math.min(100, Math.round(Number(book.progress && book.progress.percent) || 0)));
    const finished = isBookFinished(book);
    const pctLabel = finished ? '已读完' : (pct > 0 ? `${pct}%` : '未开始');

    let cloudBadgeClass = 'cloud-local';
    let cloudBadgeText = '本地已缓存';
    if (book.localCached && book.cloudPath) {
      cloudBadgeClass = 'cloud-synced';
      cloudBadgeText = '已上传私有库';
    } else if (!book.localCached && book.cloudPath) {
      cloudBadgeClass = 'cloud-remote';
      cloudBadgeText = '云端待下载';
    } else if (!book.localCached) {
      cloudBadgeClass = 'cloud-local';
      cloudBadgeText = '仅记录';
    }

    const themeIdx = getCoverThemeIndex(book.id || book.title);
    const coverHtml = book.coverDataUrl
      ? `<img class="book-cover-img" src="${escapeHtml(book.coverDataUrl)}" alt="${title}" loading="lazy">`
      : `<div class="book-cover-fallback cover-theme-${themeIdx}">
           <span class="cover-frame" aria-hidden="true"></span>
           <div class="cover-title">${title}</div>
           <div class="cover-footer">
             <span class="cover-author">${author}</span>
             <span class="cover-leaf" aria-hidden="true">🍂</span>
           </div>
         </div>`;

    const isDownloading = state.downloadingIds.has(book.id);
    const isUploading = state.uploadingIds.has(book.id);
    const busyOverlayHtml = isDownloading
      ? `<div class="book-download-overlay"><span class="spinner"></span><span>下载中…</span></div>`
      : (isUploading
        ? `<div class="book-download-overlay"><span class="spinner"></span><span>上传私有库…</span></div>`
        : '');

    return `
      <article class="book-card" data-book-id="${id}" tabindex="0" role="button" aria-label="打开《${title}》">
        <div class="book-cover-wrap">
          ${coverHtml}
          <span class="book-badge-format">${format}</span>
          <span class="book-badge-cloud ${cloudBadgeClass}">${cloudBadgeText}</span>
          ${busyOverlayHtml}
        </div>
        <div class="book-card-body">
          <div class="book-title-row">
            <h3 class="book-title" title="${title}">${title}</h3>
            <button type="button" class="book-menu-btn" data-menu-book-id="${id}" aria-label="更多操作：${title}" title="更多操作">⋯</button>
          </div>
          <div class="book-author" title="${author}">${author}</div>
          <div class="book-progress-row">
            <div class="book-progress-track" aria-hidden="true">
              <div class="book-progress-fill${finished ? ' is-finished' : ''}" style="width:${pct}%"></div>
            </div>
            <span class="book-progress-pct">${pctLabel}</span>
          </div>
        </div>
      </article>
    `;
  }

  function renderShelf() {
    updateFilterCounts();

    const hasAnyBooks = state.books.length > 0;
    if (dom.emptyShelfState) dom.emptyShelfState.classList.toggle('hidden', hasAnyBooks);
    if (dom.shelfToolbar) dom.shelfToolbar.classList.toggle('hidden', !hasAnyBooks);

    if (!hasAnyBooks) {
      if (dom.bookshelfGrid) {
        dom.bookshelfGrid.innerHTML = '';
        dom.bookshelfGrid.classList.add('hidden');
      }
      if (dom.shelfNoMatch) dom.shelfNoMatch.classList.add('hidden');
      return;
    }

    const filtered = getFilteredAndSortedBooks();
    if (filtered.length === 0) {
      if (dom.bookshelfGrid) {
        dom.bookshelfGrid.innerHTML = '';
        dom.bookshelfGrid.classList.add('hidden');
      }
      if (dom.shelfNoMatch) dom.shelfNoMatch.classList.remove('hidden');
      return;
    }

    if (dom.shelfNoMatch) dom.shelfNoMatch.classList.add('hidden');
    if (dom.bookshelfGrid) {
      dom.bookshelfGrid.classList.remove('hidden');
      dom.bookshelfGrid.innerHTML = filtered.map(buildBookCardHtml).join('');
    }
  }

  // ==================== Floating Book Action Menu ====================

  function closeBookMenu() {
    state.activeMenuBookId = null;
    if (dom.bookActionMenu) {
      dom.bookActionMenu.classList.add('hidden');
      dom.bookActionMenu.innerHTML = '';
    }
  }

  function openBookMenu(bookId, anchorEl) {
    const book = state.books.find((b) => b.id === bookId);
    if (!book || !dom.bookActionMenu) return;

    if (state.activeMenuBookId === bookId && !dom.bookActionMenu.classList.contains('hidden')) {
      closeBookMenu();
      return;
    }

    state.activeMenuBookId = bookId;
    const cloudOnly = isBookCloudOnly(book);
    const items = [];

    items.push(`<button type="button" class="book-action-item" data-action="open" role="menuitem">📖 ${cloudOnly ? '下载并打开阅读' : '打开阅读'}</button>`);

    if (book.localCached) {
      const uploadLabel = book.cloudPath ? '重新上传到私有书库' : '上传到私有书库';
      items.push(`<button type="button" class="book-action-item" data-action="upload" role="menuitem">☁️ ${uploadLabel}</button>`);
    }

    if (cloudOnly) {
      items.push(`<button type="button" class="book-action-item" data-action="download" role="menuitem">⬇️ 下载到本地离线缓存</button>`);
    }

    items.push(`<button type="button" class="book-action-item" data-action="export-notes" role="menuitem">📝 导出笔记 (Markdown)</button>`);
    items.push('<div class="book-action-divider" role="separator"></div>');
    items.push('<button type="button" class="book-action-item is-danger" data-action="delete" role="menuitem">🗑️ 删除书籍</button>');

    dom.bookActionMenu.innerHTML = items.join('');
    dom.bookActionMenu.classList.remove('hidden');

    // Position cleanly within viewport bounds
    const rect = anchorEl.getBoundingClientRect();
    const menuRect = dom.bookActionMenu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.right - menuRect.width;
    if (left < 10) left = Math.min(rect.left, vw - menuRect.width - 10);
    if (left + menuRect.width > vw - 10) left = vw - menuRect.width - 10;

    let top = rect.bottom + 6;
    if (top + menuRect.height > vh - 12) {
      top = Math.max(12, rect.top - menuRect.height - 6);
    }

    dom.bookActionMenu.style.left = `${Math.max(8, left)}px`;
    dom.bookActionMenu.style.top = `${Math.max(8, top)}px`;
  }

  async function handleBookMenuAction(action, bookId) {
    closeBookMenu();
    const book = state.books.find((b) => b.id === bookId);
    if (!book) return;

    if (action === 'open') {
      await openBookById(bookId);
    } else if (action === 'upload') {
      await uploadBookToPrivateRepo(bookId);
    } else if (action === 'download') {
      await downloadBookFromPrivateRepo(bookId, false);
    } else if (action === 'export-notes') {
      await exportBookNotes(bookId);
    } else if (action === 'delete') {
      await deleteBookFlow(bookId);
    }
  }

  // ==================== Book Import, Upload, Download, Delete ====================

  async function importFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return [];

    const importedMetas = [];
    const maxBytes = (GroveRead.Models && GroveRead.Models.MAX_CLOUD_BOOK_BYTES) || (20 * 1024 * 1024);
    let skippedCount = 0;

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const fmt = GroveRead.BookEngine.detectFormat(file.name);
      if (!fmt) {
        skippedCount += 1;
        showToast(`跳过不支持的文件「${file.name}」（仅支持 EPUB / TXT / Markdown）`, 'warn');
        continue;
      }

      try {
        const buffer = await file.arrayBuffer();
        const { meta, session } = await GroveRead.BookEngine.importBookBuffer(buffer, file.name);
        if (session && typeof session.dispose === 'function') {
          session.dispose();
        }

        const existing = await GroveRead.Storage.getBook(meta.id);
        const now = new Date().toISOString();
        const mergedMeta = existing
          ? Object.assign({}, existing, {
              title: existing.isCloudStub ? meta.title : (existing.title || meta.title),
              author: existing.isCloudStub ? meta.author : (existing.author || meta.author),
              format: meta.format,
              fileName: meta.fileName,
              fileSize: meta.fileSize,
              coverDataUrl: existing.coverDataUrl || meta.coverDataUrl,
              chapterCount: meta.chapterCount,
              totalChars: meta.totalChars,
              language: meta.language || existing.language || '',
              localCached: true,
              isCloudStub: false,
              updatedAt: now
            })
          : meta;

        const savedMeta = await GroveRead.Storage.saveBook(mergedMeta);
        await GroveRead.Storage.saveBookFile(savedMeta.id, buffer, file.name, file.type || '');
        importedMetas.push({ meta: savedMeta, buffer });
      } catch (err) {
        console.error('[GroveRead] Import failed:', file.name, err);
        showToast(`导入「${file.name}」失败：${(err && err.message) || '文件解析异常'}`, 'error');
      }
    }

    if (importedMetas.length > 0) {
      await reloadLibrary();

      if (importedMetas.length === 1) {
        showToast(`已导入《${importedMetas[0].meta.title}》`, 'success');
      } else {
        showToast(`成功导入 ${importedMetas.length} 本电子书`, 'success');
      }

      if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
        GroveRead.GistSync.scheduleSync();
      }

      // Auto-upload to verified Private GitHub Repo SEQUENTIALLY (avoids GitHub branch HTTP 409 race)
      if (GroveRead.RepoSync && GroveRead.RepoSync.isConfigured()) {
        (async () => {
          let uploadedAny = false;
          for (let i = 0; i < importedMetas.length; i++) {
            const item = importedMetas[i];
            if (item.buffer.byteLength > maxBytes) {
              showToast(`《${item.meta.title}》超过 20 MB，仅保留本机离线阅读，进度与笔记仍可同步。`, 'warn');
              continue;
            }
            if (!item.meta.cloudPath) {
              const ok = await uploadBookBufferSilent(item.meta, item.buffer).catch(() => false);
              if (ok) uploadedAny = true;
            }
          }
          if (uploadedAny && GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
            GroveRead.GistSync.syncNow('auto').catch(() => {});
          }
        })();
      }
    } else if (skippedCount === 0) {
      showToast('未导入任何电子书。', 'warn');
    }

    return importedMetas.map((x) => x.meta);
  }

  async function uploadBookBufferSilent(bookMeta, buffer) {
    state.uploadingIds.add(bookMeta.id);
    renderShelf();
    try {
      const res = await GroveRead.RepoSync.uploadBook(bookMeta, buffer);
      const latest = await GroveRead.Storage.getBook(bookMeta.id);
      if (latest) {
        latest.cloudPath = res.path;
        latest.cloudSha = res.sha || '';
        latest.cloudSyncedAt = new Date().toISOString();
        await GroveRead.Storage.saveBook(latest);
      }
      showToast(`《${bookMeta.title}》已安全上传到私有书库`, 'success');
      if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
        GroveRead.GistSync.scheduleSync();
      }
      return true;
    } catch (err) {
      showToast(`私有书库上传未完成：${(err && err.message) || '请稍后重试'}`, 'error');
      return false;
    } finally {
      state.uploadingIds.delete(bookMeta.id);
      await reloadLibrary();
    }
  }

  async function uploadBookToPrivateRepo(bookId) {
    const book = await GroveRead.Storage.getBook(bookId);
    if (!book) return;

    if (!GroveRead.RepoSync || !GroveRead.RepoSync.isConfigured()) {
      showToast('请先在云同步设置中连接您的私有 GitHub 电子书仓库。', 'warn');
      openSyncModal('repo');
      return;
    }

    const fileRec = await GroveRead.Storage.getBookFile(bookId);
    const buffer = fileRec && (fileRec.buffer || fileRec.data);
    if (!buffer || buffer.byteLength === 0) {
      showToast('本机缺少该书缓存文件，无法上传。', 'error');
      return;
    }

    const maxBytes = (GroveRead.Models && GroveRead.Models.MAX_CLOUD_BOOK_BYTES) || (20 * 1024 * 1024);
    if (buffer.byteLength > maxBytes) {
      showToast('该电子书超过 20 MB，仅保留在本机离线阅读，阅读进度与笔记仍会通过 Gist 正常同步。', 'warn');
      return;
    }

    await uploadBookBufferSilent(book, buffer);
  }

  async function downloadBookFromPrivateRepo(bookId, openAfterDownload, allowProbe) {
    const book = await GroveRead.Storage.getBook(bookId);
    if (!book || (!book.cloudPath && !allowProbe)) return null;

    if (!GroveRead.RepoSync || !GroveRead.RepoSync.isConfigured()) {
      showToast('该书仅在云端，请先连接您的私有 GitHub 电子书仓库后再下载。', 'warn');
      openSyncModal('repo');
      return null;
    }

    if (state.downloadingIds.has(bookId)) return null;
    state.downloadingIds.add(bookId);
    renderShelf();

    try {
      const buffer = await GroveRead.RepoSync.downloadBook(book);
      const fileName = book.fileName || `${book.id}.${book.format || 'epub'}`;
      await GroveRead.Storage.saveBookFile(book.id, buffer, fileName, '');

      // Enrich stub metadata if this book was discovered from Repo before Gist sync
      const latest = await GroveRead.Storage.getBook(bookId);
      if (latest) {
        if (latest.isCloudStub) {
          try {
            const parsed = await GroveRead.BookEngine.importBookBuffer(buffer, fileName);
            if (parsed.session && typeof parsed.session.dispose === 'function') {
              parsed.session.dispose();
            }
            latest.title = parsed.meta.title || latest.title;
            latest.author = parsed.meta.author || latest.author;
            latest.coverDataUrl = latest.coverDataUrl || parsed.meta.coverDataUrl;
            latest.chapterCount = parsed.meta.chapterCount;
            latest.totalChars = parsed.meta.totalChars;
            latest.isCloudStub = false;
          } catch (e) {}
        }
        if (!latest.cloudPath) {
          latest.cloudPath = `books/${latest.id}.${latest.format || 'epub'}`;
          latest.cloudSyncedAt = new Date().toISOString();
        }
        latest.localCached = true;
        await GroveRead.Storage.saveBook(latest);
      }

      showToast(`《${book.title}》已下载到本地离线缓存`, 'success');
      state.downloadingIds.delete(bookId);
      await reloadLibrary();

      if (openAfterDownload) {
        await openBookById(bookId);
      }
      return buffer;
    } catch (err) {
      state.downloadingIds.delete(bookId);
      renderShelf();
      showToast(`下载失败：${(err && err.message) || '无法连接私有书库'}`, 'error');
      return null;
    }
  }

  async function exportBookNotes(bookId) {
    const book = state.books.find((b) => b.id === bookId);
    try {
      const md = await GroveRead.Storage.exportBookNotesMarkdown(bookId);
      const fname = `${sanitizeFilename(book ? book.title : '阅读笔记')}-阅读笔记.md`;
      triggerDownload(md, fname, 'text/markdown;charset=utf-8');
      showToast('已导出 Markdown 阅读笔记', 'success');
    } catch (err) {
      showToast(`导出笔记失败：${(err && err.message) || '未知错误'}`, 'error');
    }
  }

  async function deleteBookFlow(bookId) {
    const book = state.books.find((b) => b.id === bookId);
    if (!book) return;

    const confirmed = window.confirm(`确定要从书架删除《${book.title}》吗？\n删除后将同时移除本地缓存及该书的书签与划线笔记。`);
    if (!confirmed) return;

    let alsoDeleteCloud = false;
    if (book.cloudPath && GroveRead.RepoSync && GroveRead.RepoSync.isConfigured()) {
      alsoDeleteCloud = window.confirm(`《${book.title}》已上传至私有书库，是否也一并从 GitHub 私有仓库中删除该电子书文件？\n（点“取消”仅从本机书架移除）`);
    }

    try {
      if (alsoDeleteCloud) {
        try {
          await GroveRead.RepoSync.deleteBook(book);
        } catch (cloudErr) {
          showToast(`私有书库文件删除失败（将继续删除本地记录）：${cloudErr.message}`, 'warn');
        }
      }

      await GroveRead.Storage.deleteBook(bookId);
      await reloadLibrary();
      if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
        GroveRead.GistSync.scheduleSync();
      }
      showToast(`已删除《${book.title}》`);
    } catch (err) {
      showToast(`删除失败：${(err && err.message) || '请稍后重试'}`, 'error');
    }
  }

  // ==================== Opening & Closing Reader ====================

  async function openBookById(bookId) {
    if (!bookId) return;
    if (state.downloadingIds.has(bookId)) return;

    const book = await GroveRead.Storage.getBook(bookId);
    if (!book) {
      showToast('未找到该书籍记录。', 'error');
      return;
    }

    let fileRec = await GroveRead.Storage.getBookFile(bookId);
    let buffer = fileRec && (fileRec.buffer || fileRec.data);

    // Cloud-only book -> download directly from Private Repo, cache, and open!
    if (!buffer || buffer.byteLength === 0) {
      if (book.cloudPath) {
        buffer = await downloadBookFromPrivateRepo(bookId, false);
        if (!buffer) return;
      } else if (GroveRead.RepoSync && GroveRead.RepoSync.isConfigured()) {
        // Probe deterministic path books/<id>.<ext> in case Gist hasn't synced cloudPath yet
        buffer = await downloadBookFromPrivateRepo(bookId, false, true);
        if (!buffer) return;
      } else {
        showToast('该书仅通过 Gist 同步了书目与进度，本机尚无电子书文件。请在原设备与本机绑定同一个「私有电子书库」同步书本体，或在本机重新导入该书。', 'warn');
        return;
      }
    }

    try {
      const freshBook = (await GroveRead.Storage.getBook(bookId)) || book;
      const session = await GroveRead.BookEngine.openBook(freshBook, buffer);

      freshBook.lastOpenedAt = new Date().toISOString();
      freshBook.localCached = true;
      await GroveRead.Storage.saveBook(freshBook);

      state.activeBookId = freshBook.id;
      state.activeSession = session;

      closeBookMenu();
      document.body.classList.add('reader-open');
      if (dom.shelfView) dom.shelfView.classList.add('hidden');
      if (dom.readerView) dom.readerView.classList.remove('hidden');

      if (GroveRead.ReaderView && typeof GroveRead.ReaderView.open === 'function') {
        await GroveRead.ReaderView.open(freshBook, session, state.settings);
      }

      if (GroveRead.Timer && typeof GroveRead.Timer.start === 'function') {
        GroveRead.Timer.start(freshBook.id, freshBook.title);
      }

      refreshTodayRing();

      if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
        GroveRead.GistSync.scheduleSync();
      }
    } catch (err) {
      console.error('[GroveRead] Failed to open book:', err);
      document.body.classList.remove('reader-open');
      if (dom.readerView) dom.readerView.classList.add('hidden');
      if (dom.shelfView) dom.shelfView.classList.remove('hidden');
      state.activeBookId = null;
      state.activeSession = null;
      showToast(`打开书籍失败：${(err && err.message) || '文件格式解析出错'}`, 'error');
    }
  }

  async function closeReader() {
    if (GroveRead.Timer && typeof GroveRead.Timer.stop === 'function') {
      await GroveRead.Timer.stop();
    }

    if (GroveRead.ReaderView && typeof GroveRead.ReaderView.isOpen === 'function' && GroveRead.ReaderView.isOpen()) {
      await GroveRead.ReaderView.close();
    } else if (state.activeSession && typeof state.activeSession.dispose === 'function') {
      try { state.activeSession.dispose(); } catch (e) {}
    }

    state.activeBookId = null;
    state.activeSession = null;

    document.body.classList.remove('reader-open');
    if (dom.readerView) dom.readerView.classList.add('hidden');
    if (dom.shelfView) dom.shelfView.classList.remove('hidden');

    await reloadLibrary();

    if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
      GroveRead.GistSync.scheduleSync();
    }
  }

  // ==================== Modal 1: GroveDay Manual Sync ====================

  function updateGdReuseVisibility() {
    const reuse = Boolean(dom.gdReuseGist && dom.gdReuseGist.checked);
    const gistReady = Boolean(GroveRead.GistSync && GroveRead.GistSync.isConfigured());

    if (dom.gdReuseHint) {
      if (reuse && gistReady) {
        dom.gdReuseHint.textContent = '已检测到栖页 GitHub Gist 密钥，保存后将直接复用该密钥读取森屿记录。';
      } else if (reuse && !gistReady) {
        dom.gdReuseHint.textContent = '栖页尚未连接 Gist，可直接填写下方森屿独立密钥，或先在「云同步」连接 Gist。';
      } else {
        dom.gdReuseHint.textContent = '将使用下方填写的独立 GitHub 密钥访问森屿私有 Gist。';
      }
    }

    if (dom.gdIndependentTokenRow) {
      dom.gdIndependentTokenRow.classList.toggle('hidden', reuse && gistReady);
    }
  }

  function updateGdGrowthPreview() {
    const raw = Number(dom.gdSyncMinutes ? dom.gdSyncMinutes.value : 0);
    const mins = Number.isFinite(raw) ? Math.max(0, Math.round(raw)) : 0;
    const threshold = (state.gdPreview && state.gdPreview.threshold) || getGoalMinutes();
    const card = dom.gdGrowthPreview;
    if (!card) return;

    card.classList.remove('growth-ginkgo', 'growth-sprout', 'growth-empty');

    if (mins >= threshold) {
      const level = (GroveRead.Models && typeof GroveRead.Models.computeGroveDayGrowthLevel === 'function')
        ? GroveRead.Models.computeGroveDayGrowthLevel(mins, threshold)
        : 1.0;
      card.classList.add('growth-ginkgo');
      if (dom.gdGrowthIcon) dom.gdGrowthIcon.textContent = '🌳';
      if (dom.gdGrowthTitle) dom.gdGrowthTitle.textContent = '将在森屿长成一棵「银杏树」';
      if (dom.gdGrowthSub) {
        dom.gdGrowthSub.textContent = `达到 ${threshold} 分钟目标（生长系数 ×${level.toFixed(2)}），森屿今日林地将点亮完整银杏树。`;
      }
    } else if (mins > 0) {
      card.classList.add('growth-sprout');
      if (dom.gdGrowthIcon) dom.gdGrowthIcon.textContent = '🌱';
      if (dom.gdGrowthTitle) dom.gdGrowthTitle.textContent = '将在森屿记录一株「破土嫩芽」';
      if (dom.gdGrowthSub) {
        dom.gdGrowthSub.textContent = `距 ${threshold} 分钟银杏树目标还差 ${threshold - mins} 分钟，也会珍藏你今天的阅读足迹。`;
      }
    } else {
      card.classList.add('growth-empty');
      if (dom.gdGrowthIcon) dom.gdGrowthIcon.textContent = '🍃';
      if (dom.gdGrowthTitle) dom.gdGrowthTitle.textContent = '请填写大于 0 的阅读分钟数';
      if (dom.gdGrowthSub) dom.gdGrowthSub.textContent = `达到 ${threshold} 分钟可种下银杏树，未满则记录破土嫩芽。`;
    }

    if (dom.btnGdConfirmSync) {
      dom.btnGdConfirmSync.disabled = mins <= 0;
    }
  }

  function renderGdSetupForm(allowCancel) {
    const cfg = GroveRead.GroveDayBridge ? GroveRead.GroveDayBridge.getConfig() : {};
    if (dom.gdReuseGist) dom.gdReuseGist.checked = cfg.reuseGistToken !== false;
    if (dom.gdTokenInput) dom.gdTokenInput.value = cfg.token || '';
    if (dom.gdPassphraseInput) dom.gdPassphraseInput.value = cfg.passphrase || '';
    if (dom.gdSetupError) dom.gdSetupError.classList.add('hidden');
    if (dom.btnGdCancelEdit) dom.btnGdCancelEdit.classList.toggle('hidden', !allowCancel);

    updateGdReuseVisibility();

    if (dom.gdSetupSection) dom.gdSetupSection.classList.remove('hidden');
    if (dom.gdSyncSection) dom.gdSyncSection.classList.add('hidden');
    state.gdEditingConfig = true;
  }

  async function loadGroveDayPreview() {
    if (!GroveRead.GroveDayBridge) return;
    state.gdEditingConfig = false;
    state.gdPreview = null;

    if (dom.gdSetupSection) dom.gdSetupSection.classList.add('hidden');
    if (dom.gdSyncSection) dom.gdSyncSection.classList.remove('hidden');
    if (dom.gdPreviewLoading) dom.gdPreviewLoading.classList.remove('hidden');
    if (dom.gdPreviewError) dom.gdPreviewError.classList.add('hidden');
    if (dom.gdSyncError) dom.gdSyncError.classList.add('hidden');
    if (dom.gdPreviewContent) dom.gdPreviewContent.classList.add('hidden');
    if (dom.btnGdConfirmSync) dom.btnGdConfirmSync.disabled = true;

    const live = getTodayLiveStats();

    try {
      const preview = await GroveRead.GroveDayBridge.previewTodaySync({
        date: live.date,
        readerMinutes: live.todayMinutes,
        bookTitles: live.bookTitles
      });
      state.gdPreview = preview;

      if (dom.gdPreviewLoading) dom.gdPreviewLoading.classList.add('hidden');
      if (dom.gdPreviewContent) dom.gdPreviewContent.classList.remove('hidden');

      if (dom.gdExistingRecordBox) {
        if (preview.hasExistingEntry) {
          const statusText = preview.existingEntry && preview.existingEntry.status === 'completed'
            ? '银杏树（已达标）'
            : '破土嫩芽';
          const noteText = preview.existingNote ? ` · 原备注：“${escapeHtml(preview.existingNote)}”` : '';
          dom.gdExistingRecordBox.innerHTML = `森屿今日现有记录：<strong>${preview.existingMinutes} 分钟</strong>（${statusText}）${noteText}`;
        } else {
          dom.gdExistingRecordBox.innerHTML = '森屿今日尚无「阅读」记录，本次确认后将为今天种下全新记录。';
        }
      }

      const defaultMinutes = preview.suggestedMinutes > 0
        ? preview.suggestedMinutes
        : (live.todayMinutes > 0 ? live.todayMinutes : 0);

      if (dom.gdSyncMinutes) {
        dom.gdSyncMinutes.value = defaultMinutes > 0 ? String(defaultMinutes) : '';
      }
      if (dom.gdMinutesHint) {
        dom.gdMinutesHint.textContent = preview.hasExistingEntry
          ? `默认取栖页（${live.todayMinutes}分）与森屿（${preview.existingMinutes}分）较大值`
          : `默认填入栖页今日时长（${live.todayMinutes}分），可按需微调`;
      }
      if (dom.gdSyncNote) {
        dom.gdSyncNote.value = preview.suggestedNote || '';
      }

      updateGdGrowthPreview();
    } catch (err) {
      if (dom.gdPreviewLoading) dom.gdPreviewLoading.classList.add('hidden');
      if (dom.gdPreviewError) {
        dom.gdPreviewError.textContent = (err && err.message) || '读取森屿记录失败，请检查密钥与加密暗号。';
        dom.gdPreviewError.classList.remove('hidden');
      }
      if (dom.btnGdConfirmSync) dom.btnGdConfirmSync.disabled = true;
    }
  }

  async function openGroveDayModal() {
    // Flush any live timer seconds first so minutes & book list are up-to-date
    if (GroveRead.Timer && typeof GroveRead.Timer.flush === 'function') {
      await GroveRead.Timer.flush();
    }
    state.readingLogs = await GroveRead.Storage.getAllReadingLogs();

    const live = getTodayLiveStats();
    if (dom.gdTodayMinutesVal) dom.gdTodayMinutesVal.textContent = String(live.todayMinutes);
    if (dom.gdGoalMinutesVal) dom.gdGoalMinutesVal.textContent = String(live.goalMinutes);

    if (dom.gdTodayBooksRow) {
      if (live.bookTitles.length > 0) {
        dom.gdTodayBooksRow.innerHTML = live.bookTitles
          .map((t) => `<span class="gd-book-chip">《${escapeHtml(t)}》</span>`)
          .join('');
      } else {
        dom.gdTodayBooksRow.innerHTML = '<span class="gd-book-chip">今日尚未打开书目</span>';
      }
    }

    if (dom.gdSyncedStatusBadge) {
      if (live.syncedToGrove) {
        dom.gdSyncedStatusBadge.className = 'sync-badge badge-synced';
        dom.gdSyncedStatusBadge.textContent = `今日已同步 ${live.syncedMinutes} 分钟`;
      } else {
        dom.gdSyncedStatusBadge.className = 'sync-badge badge-local';
        dom.gdSyncedStatusBadge.textContent = '今日未同步';
      }
    }

    openModal('modal-groveday');

    if (GroveRead.GroveDayBridge && GroveRead.GroveDayBridge.isConfigured()) {
      await loadGroveDayPreview();
    } else {
      renderGdSetupForm(false);
    }
  }

  async function handleGdSaveAndPreview() {
    if (!GroveRead.GroveDayBridge) return;
    const reuseGistToken = Boolean(dom.gdReuseGist && dom.gdReuseGist.checked);
    const token = (dom.gdTokenInput ? dom.gdTokenInput.value : '').trim();
    const passphrase = (dom.gdPassphraseInput ? dom.gdPassphraseInput.value : '').trim();
    const gistReady = Boolean(GroveRead.GistSync && GroveRead.GistSync.isConfigured());

    if ((!reuseGistToken || !gistReady) && !token) {
      if (dom.gdSetupError) {
        dom.gdSetupError.textContent = '请填写具备 gist 权限的 GitHub 密钥，或先在「云同步」中连接栖页 Gist。';
        dom.gdSetupError.classList.remove('hidden');
      }
      return;
    }

    if (dom.gdSetupError) dom.gdSetupError.classList.add('hidden');
    GroveRead.GroveDayBridge.saveConfig({ reuseGistToken, token, passphrase });
    refreshSyncModalUI();
    await loadGroveDayPreview();
  }

  async function handleGdConfirmSync() {
    if (!GroveRead.GroveDayBridge) return;
    const minutes = Math.round(Number(dom.gdSyncMinutes ? dom.gdSyncMinutes.value : 0));
    const note = dom.gdSyncNote ? dom.gdSyncNote.value.trim() : '';

    if (!Number.isFinite(minutes) || minutes <= 0) {
      if (dom.gdSyncError) {
        dom.gdSyncError.textContent = '请输入大于 0 的阅读分钟数。';
        dom.gdSyncError.classList.remove('hidden');
      }
      return;
    }

    if (dom.gdSyncError) dom.gdSyncError.classList.add('hidden');
    if (dom.btnGdConfirmSync) {
      dom.btnGdConfirmSync.disabled = true;
      dom.btnGdConfirmSync.textContent = '正在同步到森屿…';
    }

    try {
      const result = await GroveRead.GroveDayBridge.syncTodayToGroveDay({
        date: getTodayDateStr(),
        minutes,
        note
      });

      state.readingLogs = await GroveRead.Storage.getAllReadingLogs();
      refreshTodayRing();
      updateShelfGoalBanner();
      refreshSyncModalUI();

      if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
        GroveRead.GistSync.scheduleSync();
      }

      const treeMsg = result.status === 'completed'
        ? `已同步 ${result.syncedMinutes} 分钟到森屿，成功种下银杏树！`
        : `已同步 ${result.syncedMinutes} 分钟到森屿（破土嫩芽）`;
      showToast(treeMsg, 'success');
      closeModal('modal-groveday');
    } catch (err) {
      if (dom.gdSyncError) {
        dom.gdSyncError.textContent = (err && err.message) || '同步到森屿失败，请稍后重试。';
        dom.gdSyncError.classList.remove('hidden');
      }
    } finally {
      if (dom.btnGdConfirmSync) {
        dom.btnGdConfirmSync.disabled = false;
        dom.btnGdConfirmSync.textContent = '确认同步到森屿';
      }
    }
  }

  // ==================== Modal 2: Cloud Sync & Private Repo & Backup ====================

  function switchSyncTab(tabName) {
    const tabs = document.querySelectorAll('[data-sync-tab]');
    tabs.forEach((btn) => {
      const active = btn.getAttribute('data-sync-tab') === tabName;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    ['gist', 'repo', 'backup'].forEach((name) => {
      const pane = $(`sync-tab-${name}`);
      if (pane) pane.classList.toggle('hidden', name !== tabName);
    });
  }

  function applyBadgeStatus(el, configured, status, connectedLabel) {
    if (!el) return;
    el.className = 'sync-badge';
    if (!configured && status !== 'error' && status !== 'syncing') {
      el.classList.add('badge-local');
      el.textContent = '未连接';
    } else if (status === 'syncing') {
      el.classList.add('badge-syncing');
      el.textContent = '同步中…';
    } else if (status === 'error') {
      el.classList.add('badge-error');
      el.textContent = '异常';
    } else if (status === 'offline') {
      el.classList.add('badge-local');
      el.textContent = '离线';
    } else {
      el.classList.add('badge-synced');
      el.textContent = connectedLabel || '已连接';
    }
  }

  function refreshSyncModalUI() {
    // Tab A: Gist
    if (GroveRead.GistSync) {
      const gs = GroveRead.GistSync.getState();
      const gc = GroveRead.GistSync.getConfig();
      applyBadgeStatus(dom.gistStatusBadge, gs.configured, gs.status, gs.encrypted ? '已加密同步' : '已同步');

      if (dom.gistConnectedBox) {
        dom.gistConnectedBox.classList.toggle('hidden', !gs.configured);
      }
      if (dom.gistMetaLine) {
        const userPart = gs.username ? `@${gs.username}` : '私有 Gist';
        dom.gistMetaLine.textContent = `${userPart}${gs.encrypted ? ' · AES-256-GCM 端到端加密' : ' · 私有存储'}`;
      }
      if (dom.gistMetaSub) {
        dom.gistMetaSub.textContent = `上次同步：${formatSyncTime(gs.lastSyncedAt)}`;
      }
      if (dom.gistOpenLink) {
        if (gs.gistUrl) {
          dom.gistOpenLink.href = gs.gistUrl;
          dom.gistOpenLink.classList.remove('hidden');
        } else {
          dom.gistOpenLink.classList.add('hidden');
        }
      }
      if (dom.gistTokenInput && document.activeElement !== dom.gistTokenInput) {
        dom.gistTokenInput.value = gc.token || '';
      }
      if (dom.gistPassphraseInput && document.activeElement !== dom.gistPassphraseInput) {
        dom.gistPassphraseInput.value = gc.passphrase || '';
      }
      if (dom.btnGistConnect) {
        dom.btnGistConnect.textContent = gs.configured ? '保存并重新连接' : '连接并同步';
      }
      if (dom.btnGistSyncNow) dom.btnGistSyncNow.classList.toggle('hidden', !gs.configured);
      if (dom.btnGistDisconnect) dom.btnGistDisconnect.classList.toggle('hidden', !gs.configured);
      if (dom.gistErrorBox) {
        if (gs.lastError) {
          dom.gistErrorBox.textContent = gs.lastError;
          dom.gistErrorBox.classList.remove('hidden');
        } else {
          dom.gistErrorBox.classList.add('hidden');
        }
      }
    }

    // Tab B: Private Repo
    if (GroveRead.RepoSync) {
      const rs = GroveRead.RepoSync.getState();
      const rc = GroveRead.RepoSync.getConfig();
      applyBadgeStatus(dom.repoStatusBadge, rs.configured, rs.status, '已校验 Private');

      if (dom.repoConnectedBox) {
        dom.repoConnectedBox.classList.toggle('hidden', !rs.configured);
      }
      if (dom.repoMetaLine) {
        dom.repoMetaLine.textContent = `${rs.fullName} @ ${rs.branch}`;
      }
      if (dom.repoMetaSub) {
        dom.repoMetaSub.textContent = `已通过 Private 安全校验 · 上次操作：${formatSyncTime(rs.lastSyncedAt)}`;
      }
      if (dom.repoSlugInput && document.activeElement !== dom.repoSlugInput && rc.owner && rc.repo) {
        dom.repoSlugInput.value = `${rc.owner}/${rc.repo}`;
      }
      if (dom.repoBranchInput && document.activeElement !== dom.repoBranchInput) {
        dom.repoBranchInput.value = rc.branch || 'main';
      }
      if (dom.repoTokenInput && document.activeElement !== dom.repoTokenInput) {
        dom.repoTokenInput.value = rc.token || '';
      }
      if (dom.btnRepoConnect) {
        dom.btnRepoConnect.textContent = rs.configured ? '更新并重新校验' : '校验并连接私有仓库';
      }
      if (dom.btnRepoVerify) dom.btnRepoVerify.classList.toggle('hidden', !rs.configured);
      if (dom.btnRepoListSync) dom.btnRepoListSync.classList.toggle('hidden', !rs.configured);
      if (dom.btnRepoDisconnect) dom.btnRepoDisconnect.classList.toggle('hidden', !rs.configured);
      if (dom.repoErrorBox) {
        if (rs.lastError) {
          dom.repoErrorBox.textContent = rs.lastError;
          dom.repoErrorBox.classList.remove('hidden');
        } else {
          dom.repoErrorBox.classList.add('hidden');
        }
      }
    }

    // Tab C: GroveDay Bridge
    if (GroveRead.GroveDayBridge) {
      const gds = GroveRead.GroveDayBridge.getState();
      const gdc = GroveRead.GroveDayBridge.getConfig();
      applyBadgeStatus(dom.tabGdBadge, gds.configured, gds.status, '已配置');

      if (dom.tabGdReuseGist) dom.tabGdReuseGist.checked = gdc.reuseGistToken !== false;
      if (dom.tabGdTokenInput && document.activeElement !== dom.tabGdTokenInput) {
        dom.tabGdTokenInput.value = gdc.token || '';
      }
      if (dom.tabGdPassphraseInput && document.activeElement !== dom.tabGdPassphraseInput) {
        dom.tabGdPassphraseInput.value = gdc.passphrase || '';
      }
      if (dom.tabGdTokenRow) {
        const gistReady = Boolean(GroveRead.GistSync && GroveRead.GistSync.isConfigured());
        dom.tabGdTokenRow.classList.toggle('hidden', gdc.reuseGistToken !== false && gistReady);
      }
    }

    refreshHeaderSyncPill();
  }

  function openSyncModal(defaultTab) {
    refreshSyncModalUI();
    switchSyncTab(defaultTab || 'gist');
    openModal('modal-sync');
  }

  async function handleGistConnect() {
    if (!GroveRead.GistSync) return;
    const token = (dom.gistTokenInput ? dom.gistTokenInput.value : '').trim();
    const passphrase = (dom.gistPassphraseInput ? dom.gistPassphraseInput.value : '').trim();
    if (!token) {
      showToast('请先填写 GitHub Personal Access Token（需勾选 gist 权限）', 'warn');
      return;
    }

    if (dom.btnGistConnect) dom.btnGistConnect.disabled = true;
    try {
      await GroveRead.GistSync.connect({ token, passphrase });
      await reloadLibrary();
      refreshSyncModalUI();
      showToast('GitHub 私有 Gist 同步已连接', 'success');
    } catch (err) {
      refreshSyncModalUI();
      showToast((err && err.message) || 'Gist 连接失败', 'error');
    } finally {
      if (dom.btnGistConnect) dom.btnGistConnect.disabled = false;
    }
  }

  async function handleGistSyncNow() {
    if (!GroveRead.GistSync) return;
    if (dom.btnGistSyncNow) dom.btnGistSyncNow.disabled = true;
    try {
      await GroveRead.GistSync.syncNow('manual');
      await reloadLibrary();
      refreshSyncModalUI();
      showToast('已完成双向进度与笔记同步', 'success');
    } catch (err) {
      refreshSyncModalUI();
      showToast((err && err.message) || '同步失败', 'error');
    } finally {
      if (dom.btnGistSyncNow) dom.btnGistSyncNow.disabled = false;
    }
  }

  function handleGistDisconnect() {
    if (!GroveRead.GistSync) return;
    if (!window.confirm('确定断开 GitHub Gist 云同步吗？本地书籍和笔记不会丢失。')) return;
    GroveRead.GistSync.disconnect();
    refreshSyncModalUI();
    showToast('已断开 Gist 云同步');
  }

  async function handleRepoConnect() {
    if (!GroveRead.RepoSync) return;
    const slug = (dom.repoSlugInput ? dom.repoSlugInput.value : '').trim();
    const branch = (dom.repoBranchInput ? dom.repoBranchInput.value : '').trim() || 'main';
    const token = (dom.repoTokenInput ? dom.repoTokenInput.value : '').trim();

    const parts = slug.split('/').map((s) => s.trim()).filter(Boolean);
    if (parts.length !== 2) {
      if (dom.repoErrorBox) {
        dom.repoErrorBox.textContent = '请按 owner/repo 格式填写您的私有仓库（例如 yourname/my-private-books）。';
        dom.repoErrorBox.classList.remove('hidden');
      }
      return;
    }

    if (dom.btnRepoConnect) dom.btnRepoConnect.disabled = true;
    try {
      await GroveRead.RepoSync.connect({
        owner: parts[0],
        repo: parts[1],
        branch,
        token
      });
      refreshSyncModalUI();
      showToast('已通过 Private 安全校验并连接私有书库！正在同步书库列表…', 'success');

      // 1. Reconcile remote books already in the Private Repo
      try {
        await handleRepoListSync();
      } catch (e) {}

      // 2. Auto-upload any locally cached books (<=20MB) not yet uploaded to the Private Repo
      const maxBytes = (GroveRead.Models && GroveRead.Models.MAX_CLOUD_BOOK_BYTES) || (20 * 1024 * 1024);
      const currentBooks = await GroveRead.Storage.getAllBooks();
      let uploadedAny = false;
      for (let i = 0; i < currentBooks.length; i++) {
        const b = currentBooks[i];
        if (!b || b.cloudPath) continue;
        const fileRec = await GroveRead.Storage.getBookFile(b.id);
        const buf = fileRec && (fileRec.buffer || fileRec.data);
        if (!buf || buf.byteLength === 0 || buf.byteLength > maxBytes) continue;
        const ok = await uploadBookBufferSilent(b, buf).catch(() => false);
        if (ok) uploadedAny = true;
      }
      if (uploadedAny && GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
        GroveRead.GistSync.syncNow('auto').catch(() => {});
      }
    } catch (err) {
      refreshSyncModalUI();
      showToast((err && err.message) || '连接私有仓库失败', 'error');
    } finally {
      if (dom.btnRepoConnect) dom.btnRepoConnect.disabled = false;
    }
  }

  async function handleRepoVerify() {
    if (!GroveRead.RepoSync) return;
    if (dom.btnRepoVerify) dom.btnRepoVerify.disabled = true;
    try {
      const info = await GroveRead.RepoSync.verifyPrivateRepo();
      refreshSyncModalUI();
      showToast(`安全校验通过：${info.fullName} 为 Private 私有仓库`, 'success');
    } catch (err) {
      refreshSyncModalUI();
      showToast((err && err.message) || '私有仓库校验未通过', 'error');
    } finally {
      if (dom.btnRepoVerify) dom.btnRepoVerify.disabled = false;
    }
  }

  async function handleRepoListSync() {
    if (!GroveRead.RepoSync) return;
    if (dom.btnRepoListSync) dom.btnRepoListSync.disabled = true;
    try {
      const remoteList = await GroveRead.RepoSync.listRemoteBooks();
      const existingBooks = await GroveRead.Storage.getAllBooks();
      const now = new Date().toISOString();
      let matchedOrAdded = 0;

      for (let i = 0; i < remoteList.length; i++) {
        const item = remoteList[i];
        const m = String(item.name || '').match(/^(.+)\.(epub|txt|md)$/i);
        if (!m) continue;
        const remoteId = m[1];
        const ext = m[2].toLowerCase();

        const found = existingBooks.find((b) => b.id === remoteId || b.cloudPath === item.path);
        if (found) {
          if (found.cloudPath !== item.path || found.cloudSha !== item.sha) {
            found.cloudPath = item.path;
            found.cloudSha = item.sha || '';
            found.cloudSyncedAt = now;
            await GroveRead.Storage.saveBook(found);
            matchedOrAdded += 1;
          }
        } else {
          // Discover cloud-only ebook even before Gist sync
          await GroveRead.Storage.saveBook({
            id: remoteId,
            title: item.name,
            author: '云端私有书库',
            format: ext,
            fileName: item.name,
            fileSize: item.size || 0,
            coverDataUrl: '',
            chapterCount: 0,
            totalChars: 0,
            addedAt: now,
            lastOpenedAt: null,
            updatedAt: now,
            localCached: false,
            cloudPath: item.path,
            cloudSha: item.sha || '',
            cloudSyncedAt: now,
            isCloudStub: true
          });
          matchedOrAdded += 1;
        }
      }

      await reloadLibrary();
      refreshSyncModalUI();
      showToast(`私有书库共发现 ${remoteList.length} 本电子书${matchedOrAdded ? `，已更新 ${matchedOrAdded} 条记录` : ''}`, 'success');
    } catch (err) {
      refreshSyncModalUI();
      showToast((err && err.message) || '拉取私有书库列表失败', 'error');
    } finally {
      if (dom.btnRepoListSync) dom.btnRepoListSync.disabled = false;
    }
  }

  function handleRepoDisconnect() {
    if (!GroveRead.RepoSync) return;
    if (!window.confirm('确定断开私有电子书库连接吗？已缓存到本地的电子书仍可离线阅读。')) return;
    GroveRead.RepoSync.disconnect();
    refreshSyncModalUI();
    showToast('已断开私有电子书库连接');
  }

  function handleTabGdSave() {
    if (!GroveRead.GroveDayBridge) return;
    const reuseGistToken = Boolean(dom.tabGdReuseGist && dom.tabGdReuseGist.checked);
    const token = (dom.tabGdTokenInput ? dom.tabGdTokenInput.value : '').trim();
    const passphrase = (dom.tabGdPassphraseInput ? dom.tabGdPassphraseInput.value : '').trim();

    GroveRead.GroveDayBridge.saveConfig({ reuseGistToken, token, passphrase });
    refreshSyncModalUI();
    showToast('森屿联动配置已保存', 'success');
  }

  async function handleExportBackup() {
    try {
      const jsonText = await GroveRead.Storage.exportFullBackupJson();
      const fname = `groveread-backup-${getTodayDateStr()}.json`;
      triggerDownload(jsonText, fname, 'application/json;charset=utf-8');
      showToast('已导出本地 JSON 完整备份', 'success');
    } catch (err) {
      showToast(`导出备份失败：${(err && err.message) || '未知错误'}`, 'error');
    }
  }

  function triggerBackupImport(mode) {
    state.pendingBackupMode = mode === 'replace' ? 'replace' : 'merge';
    if (mode === 'replace') {
      const ok = window.confirm('覆盖导入会用备份文件替换当前设备上的所有书架记录、划线笔记与阅读日志（本地已缓存的电子书二进制文件仍保留）。确定继续？');
      if (!ok) return;
    }
    if (dom.backupFileInput) {
      dom.backupFileInput.value = '';
      dom.backupFileInput.click();
    }
  }

  async function handleBackupFileSelected(file) {
    if (!file) return;
    try {
      const text = await file.text();
      await GroveRead.Storage.importBackupPayload(text, state.pendingBackupMode);
      await reloadLibrary();
      if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
        GroveRead.GistSync.scheduleSync();
      }
      showToast(state.pendingBackupMode === 'replace' ? '已覆盖恢复本地备份' : '已合并导入本地备份', 'success');
    } catch (err) {
      showToast(`导入备份失败：${(err && err.message) || '文件格式不正确'}`, 'error');
    }
  }

  // ==================== Modal 3: Reading Stats ====================

  function shiftMonthKey(monthKey, deltaMonths) {
    const parts = String(monthKey).split('-').map(Number);
    const d = new Date(parts[0] || new Date().getFullYear(), (parts[1] || 1) - 1 + deltaMonths, 1, 12, 0, 0, 0);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  }

  function render14DayChart(days, goalMinutes) {
    if (!dom.stats14dChart) return;
    const width = 540;
    const height = 176;
    const padLeft = 30;
    const padRight = 14;
    const padTop = 22;
    const padBottom = 30;
    const chartW = width - padLeft - padRight;
    const chartH = height - padTop - padBottom;

    const maxMinutes = Math.max(goalMinutes * 1.35, 30, ...days.map((d) => d.minutes));
    const goalY = padTop + chartH * (1 - goalMinutes / maxMinutes);
    const colW = chartW / Math.max(1, days.length);
    const barW = Math.min(22, Math.max(10, colW * 0.54));

    const parts = [];
    parts.push(`<svg class="trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="近14天每日阅读分钟数">`);

    // Baseline
    parts.push(`<line x1="${padLeft}" y1="${padTop + chartH}" x2="${width - padRight}" y2="${padTop + chartH}" stroke="rgba(74,102,78,0.18)" stroke-width="1"/>`);

    // Dashed 20-min goal reference line
    parts.push(`<line x1="${padLeft}" y1="${goalY.toFixed(1)}" x2="${width - padRight}" y2="${goalY.toFixed(1)}" stroke="#b88240" stroke-width="1.2" stroke-dasharray="4 4"/>`);
    parts.push(`<text x="${padLeft - 4}" y="${(goalY + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#9c6825" font-weight="600">${goalMinutes}</text>`);
    parts.push(`<text x="${padLeft - 4}" y="${(padTop + chartH + 3).toFixed(1)}" text-anchor="end" font-size="10" fill="#8a968b">0</text>`);

    days.forEach((d, idx) => {
      const cx = padLeft + idx * colW + colW / 2;
      const barH = d.minutes > 0 ? Math.max(3, (d.minutes / maxMinutes) * chartH) : 2;
      const x = cx - barW / 2;
      const y = padTop + chartH - barH;
      const fill = d.reached ? '#4e805b' : (d.minutes > 0 ? '#9cc29e' : 'rgba(74,102,78,0.11)');

      parts.push(`<g>`);
      parts.push(`<title>${escapeHtml(d.date)}：${d.minutes} 分钟${d.reached ? '（已达标）' : ''}</title>`);
      parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${fill}"/>`);
      if (d.minutes > 0) {
        parts.push(`<text x="${cx.toFixed(1)}" y="${Math.max(12, y - 5).toFixed(1)}" text-anchor="middle" font-size="9.5" fill="${d.reached ? '#2a3b2e' : '#5f6f62'}" font-weight="${d.reached ? '700' : '500'}">${d.minutes}</text>`);
      }
      // Show every 2nd label + last day so X-axis stays uncluttered
      if (idx % 2 === 1 || idx === days.length - 1 || idx === 0) {
        parts.push(`<text x="${cx.toFixed(1)}" y="${height - 10}" text-anchor="middle" font-size="10" fill="#8a968b">${escapeHtml(d.label)}</text>`);
      }
      parts.push(`</g>`);
    });

    parts.push('</svg>');
    dom.stats14dChart.innerHTML = parts.join('');
  }

  function renderStatsCalendar() {
    if (!GroveRead.Stats || !dom.statsCalGrid) return;
    const goalMinutes = getGoalMinutes();
    const today = getTodayDateStr();
    const hm = GroveRead.Stats.buildMonthHeatmap(state.readingLogs, state.statsMonthKey, goalMinutes);

    if (dom.statsCalLabel) dom.statsCalLabel.textContent = hm.label;

    const cells = [];
    for (let i = 0; i < hm.firstWeekday; i++) {
      cells.push('<div class="cal-cell empty" aria-hidden="true"></div>');
    }
    hm.days.forEach((day) => {
      const classes = ['cal-cell'];
      if (day.level > 0) classes.push(`lvl-${day.level}`);
      if (day.date === today) classes.push('is-today');
      const tip = `${day.date}：阅读 ${day.minutes} 分钟`;
      const minSub = day.minutes > 0 ? `<span class="cal-cell-min">${day.minutes}m</span>` : '';
      cells.push(`<div class="${classes.join(' ')}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}"><span>${day.day}</span>${minSub}</div>`);
    });

    dom.statsCalGrid.innerHTML = cells.join('');
  }

  async function openStatsModal() {
    if (GroveRead.Timer && typeof GroveRead.Timer.flush === 'function') {
      await GroveRead.Timer.flush();
    }
    state.readingLogs = await GroveRead.Storage.getAllReadingLogs();
    state.books = await GroveRead.Storage.getAllBooks();

    const goalMinutes = getGoalMinutes();
    const summary = GroveRead.Stats.computeSummary(state.readingLogs, state.books, goalMinutes);
    const live = getTodayLiveStats();
    const todayMins = Math.max(summary.todayMinutes, live.todayMinutes);

    if (dom.kpiTodayVal) dom.kpiTodayVal.textContent = `${todayMins} 分钟`;
    if (dom.kpiTodaySub) {
      dom.kpiTodaySub.textContent = todayMins >= goalMinutes
        ? `目标 ${goalMinutes} 分钟 · 已达标`
        : `目标 ${goalMinutes} 分钟 · 还差 ${Math.max(0, goalMinutes - todayMins)} 分钟`;
    }
    if (dom.kpiStreakVal) dom.kpiStreakVal.textContent = `${summary.currentStreak} 天`;
    if (dom.kpiStreakSub) dom.kpiStreakSub.textContent = `历史最长 ${summary.longestStreak} 天`;
    if (dom.kpiTotalVal) {
      dom.kpiTotalVal.textContent = GroveRead.Models.formatDurationCN(summary.totalMinutes);
    }
    if (dom.kpiBooksVal) dom.kpiBooksVal.textContent = `${summary.totalBooks} 本`;
    if (dom.kpiBooksSub) dom.kpiBooksSub.textContent = `已读完 ${summary.finishedBooks} 本`;
    if (dom.statsChartGoal) dom.statsChartGoal.textContent = String(goalMinutes);

    state.statsMonthKey = GroveRead.Models.getMonthKey(getTodayDateStr());
    renderStatsCalendar();

    const days14 = GroveRead.Stats.buildRecent14Days(state.readingLogs, goalMinutes);
    render14DayChart(days14, goalMinutes);

    openModal('modal-stats');
  }

  // ==================== Modal 4: Guide Modal ====================

  function openGuideModal() {
    openModal('modal-guide');
  }

  // ==================== DOM Caching & Event Wiring ====================

  function cacheDom() {
    dom.shelfView = $('shelf-view');
    dom.readerView = $('reader-view');
    dom.toastContainer = $('toast-container');

    dom.btnGroveRing = $('btn-grove-ring');
    dom.headerRingFg = $('header-ring-fg');
    dom.headerRingText = $('header-ring-text');
    dom.headerRingSynced = $('header-ring-synced');

    dom.btnSyncPill = $('btn-sync-pill');
    dom.headerSyncDot = $('header-sync-dot');
    dom.headerSyncText = $('header-sync-text');

    dom.btnStatsModal = $('btn-stats-modal');
    dom.btnGuideModal = $('btn-guide-modal');
    dom.btnImportBooks = $('btn-import-books');
    dom.bookFileInput = $('book-file-input');

    dom.shelfGoalBanner = $('shelf-goal-banner');
    dom.shelfGoalText = $('shelf-goal-text');
    dom.btnBannerSyncGrove = $('btn-banner-sync-grove');
    dom.btnBannerDismiss = $('btn-banner-dismiss');

    dom.shelfToolbar = $('shelf-toolbar');
    dom.searchInput = $('shelf-search-input');
    dom.btnClearSearch = $('btn-clear-search');
    dom.filterPills = $('shelf-filter-pills');
    dom.sortSelect = $('shelf-sort-select');

    dom.bookshelfGrid = $('bookshelf-grid');
    dom.shelfNoMatch = $('shelf-no-match');
    dom.btnResetFilters = $('btn-reset-filters');
    dom.emptyShelfState = $('empty-shelf-state');
    dom.btnEmptyImport = $('btn-empty-import');
    dom.btnEmptyGuide = $('btn-empty-guide');
    dom.btnEmptySync = $('btn-empty-sync');

    dom.dropOverlay = $('drop-overlay');
    dom.bookActionMenu = $('book-action-menu');

    // GroveDay Modal
    dom.gdTodayMinutesVal = $('gd-today-minutes-val');
    dom.gdGoalMinutesVal = $('gd-goal-minutes-val');
    dom.gdTodayBooksRow = $('gd-today-books-row');
    dom.gdSyncedStatusBadge = $('gd-synced-status-badge');
    dom.gdSetupSection = $('groveday-setup-section');
    dom.gdSyncSection = $('groveday-sync-section');
    dom.gdReuseGist = $('gd-reuse-gist');
    dom.gdReuseHint = $('gd-reuse-hint');
    dom.gdIndependentTokenRow = $('gd-independent-token-row');
    dom.gdTokenInput = $('gd-token-input');
    dom.gdPassphraseInput = $('gd-passphrase-input');
    dom.gdSetupError = $('gd-setup-error');
    dom.btnGdCancelEdit = $('btn-gd-cancel-edit');
    dom.btnGdSavePreview = $('btn-gd-save-preview');
    dom.gdPreviewLoading = $('gd-preview-loading');
    dom.gdPreviewError = $('gd-preview-error');
    dom.gdPreviewContent = $('gd-preview-content');
    dom.gdExistingRecordBox = $('gd-existing-record-box');
    dom.gdSyncMinutes = $('gd-sync-minutes');
    dom.gdMinutesHint = $('gd-minutes-hint');
    dom.gdGrowthPreview = $('gd-growth-preview');
    dom.gdGrowthIcon = $('gd-growth-icon');
    dom.gdGrowthTitle = $('gd-growth-title');
    dom.gdGrowthSub = $('gd-growth-sub');
    dom.gdSyncNote = $('gd-sync-note');
    dom.gdSyncError = $('gd-sync-error');
    dom.btnGdEditConfig = $('btn-gd-edit-config');
    dom.btnGdRefreshPreview = $('btn-gd-refresh-preview');
    dom.btnGdConfirmSync = $('btn-gd-confirm-sync');

    // Sync Modal
    dom.gistStatusBadge = $('gist-status-badge');
    dom.gistConnectedBox = $('gist-connected-box');
    dom.gistMetaLine = $('gist-meta-line');
    dom.gistMetaSub = $('gist-meta-sub');
    dom.gistOpenLink = $('gist-open-link');
    dom.gistTokenInput = $('gist-token-input');
    dom.gistPassphraseInput = $('gist-passphrase-input');
    dom.gistErrorBox = $('gist-error-box');
    dom.btnGistConnect = $('btn-gist-connect');
    dom.btnGistSyncNow = $('btn-gist-sync-now');
    dom.btnGistDisconnect = $('btn-gist-disconnect');

    dom.repoStatusBadge = $('repo-status-badge');
    dom.repoConnectedBox = $('repo-connected-box');
    dom.repoMetaLine = $('repo-meta-line');
    dom.repoMetaSub = $('repo-meta-sub');
    dom.repoSlugInput = $('repo-slug-input');
    dom.repoBranchInput = $('repo-branch-input');
    dom.repoTokenInput = $('repo-token-input');
    dom.repoErrorBox = $('repo-error-box');
    dom.btnRepoConnect = $('btn-repo-connect');
    dom.btnRepoVerify = $('btn-repo-verify');
    dom.btnRepoListSync = $('btn-repo-list-sync');
    dom.btnRepoDisconnect = $('btn-repo-disconnect');

    dom.tabGdBadge = $('tab-gd-badge');
    dom.tabGdReuseGist = $('tab-gd-reuse-gist');
    dom.tabGdTokenRow = $('tab-gd-token-row');
    dom.tabGdTokenInput = $('tab-gd-token-input');
    dom.tabGdPassphraseInput = $('tab-gd-passphrase-input');
    dom.btnTabGdSave = $('btn-tab-gd-save');
    dom.btnTabGdOpenSync = $('btn-tab-gd-open-sync');
    dom.btnBackupExport = $('btn-backup-export');
    dom.btnBackupImportMerge = $('btn-backup-import-merge');
    dom.btnBackupImportReplace = $('btn-backup-import-replace');
    dom.backupFileInput = $('backup-file-input');

    // Stats Modal
    dom.kpiTodayVal = $('kpi-today-val');
    dom.kpiTodaySub = $('kpi-today-sub');
    dom.kpiStreakVal = $('kpi-streak-val');
    dom.kpiStreakSub = $('kpi-streak-sub');
    dom.kpiTotalVal = $('kpi-total-val');
    dom.kpiBooksVal = $('kpi-books-val');
    dom.kpiBooksSub = $('kpi-books-sub');
    dom.btnCalPrev = $('btn-cal-prev');
    dom.btnCalNext = $('btn-cal-next');
    dom.statsCalLabel = $('stats-cal-label');
    dom.statsCalGrid = $('stats-cal-grid');
    dom.statsChartGoal = $('stats-chart-goal');
    dom.stats14dChart = $('stats-14d-chart');

    // Guide Modal
    dom.btnGuideImportNow = $('btn-guide-import-now');
  }

  function triggerFilePicker() {
    if (!dom.bookFileInput) return;
    dom.bookFileInput.value = '';
    dom.bookFileInput.click();
  }

  function bindEvents() {
    // Header Actions
    if (dom.btnGroveRing) dom.btnGroveRing.addEventListener('click', () => openGroveDayModal());
    if (dom.btnSyncPill) dom.btnSyncPill.addEventListener('click', () => openSyncModal('gist'));
    if (dom.btnStatsModal) dom.btnStatsModal.addEventListener('click', () => openStatsModal());
    if (dom.btnGuideModal) dom.btnGuideModal.addEventListener('click', () => openGuideModal());
    if (dom.btnImportBooks) dom.btnImportBooks.addEventListener('click', triggerFilePicker);

    if (dom.bookFileInput) {
      dom.bookFileInput.addEventListener('change', (e) => {
        if (e.target && e.target.files && e.target.files.length > 0) {
          importFiles(e.target.files);
        }
      });
    }

    // Shelf Goal Banner
    if (dom.btnBannerSyncGrove) dom.btnBannerSyncGrove.addEventListener('click', () => openGroveDayModal());
    if (dom.btnBannerDismiss) dom.btnBannerDismiss.addEventListener('click', dismissGoalBannerToday);

    // Empty State CTAs
    if (dom.btnEmptyImport) dom.btnEmptyImport.addEventListener('click', triggerFilePicker);
    if (dom.btnEmptyGuide) dom.btnEmptyGuide.addEventListener('click', () => openGuideModal());
    if (dom.btnEmptySync) dom.btnEmptySync.addEventListener('click', () => openSyncModal('gist'));

    // Guide Modal Import CTA
    if (dom.btnGuideImportNow) {
      dom.btnGuideImportNow.addEventListener('click', () => {
        closeModal('modal-guide');
        triggerFilePicker();
      });
    }

    // Toolbar Search, Filter, Sort
    if (dom.searchInput) {
      dom.searchInput.addEventListener('input', () => {
        state.searchQuery = dom.searchInput.value || '';
        if (dom.btnClearSearch) {
          dom.btnClearSearch.classList.toggle('hidden', state.searchQuery.length === 0);
        }
        renderShelf();
      });
    }
    if (dom.btnClearSearch) {
      dom.btnClearSearch.addEventListener('click', () => {
        state.searchQuery = '';
        if (dom.searchInput) dom.searchInput.value = '';
        dom.btnClearSearch.classList.add('hidden');
        renderShelf();
      });
    }
    if (dom.filterPills) {
      dom.filterPills.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-filter]');
        if (!pill) return;
        state.filter = pill.getAttribute('data-filter') || 'all';
        dom.filterPills.querySelectorAll('[data-filter]').forEach((btn) => {
          const active = btn === pill;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        renderShelf();
      });
    }
    if (dom.sortSelect) {
      dom.sortSelect.addEventListener('change', async () => {
        state.sort = dom.sortSelect.value || 'recent';
        renderShelf();
        if (state.settings) {
          state.settings.shelfSort = state.sort;
          try {
            await GroveRead.Storage.saveSettings(state.settings);
          } catch (e) {}
        }
      });
    }
    if (dom.btnResetFilters) {
      dom.btnResetFilters.addEventListener('click', () => {
        state.filter = 'all';
        state.searchQuery = '';
        if (dom.searchInput) dom.searchInput.value = '';
        if (dom.btnClearSearch) dom.btnClearSearch.classList.add('hidden');
        if (dom.filterPills) {
          dom.filterPills.querySelectorAll('[data-filter]').forEach((btn) => {
            const active = btn.getAttribute('data-filter') === 'all';
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', active ? 'true' : 'false');
          });
        }
        renderShelf();
      });
    }

    // Bookshelf Card Clicks & Action Menu
    if (dom.bookshelfGrid) {
      dom.bookshelfGrid.addEventListener('click', (e) => {
        const menuBtn = e.target.closest('[data-menu-book-id]');
        if (menuBtn) {
          e.stopPropagation();
          openBookMenu(menuBtn.getAttribute('data-menu-book-id'), menuBtn);
          return;
        }
        const card = e.target.closest('.book-card[data-book-id]');
        if (card) {
          closeBookMenu();
          openBookById(card.getAttribute('data-book-id'));
        }
      });

      dom.bookshelfGrid.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const card = e.target.closest('.book-card[data-book-id]');
        if (!card || e.target.closest('[data-menu-book-id]')) return;
        e.preventDefault();
        openBookById(card.getAttribute('data-book-id'));
      });
    }

    if (dom.bookActionMenu) {
      dom.bookActionMenu.addEventListener('click', (e) => {
        const item = e.target.closest('[data-action]');
        if (!item || !state.activeMenuBookId) return;
        e.stopPropagation();
        handleBookMenuAction(item.getAttribute('data-action'), state.activeMenuBookId);
      });
    }

    document.addEventListener('click', (e) => {
      if (state.activeMenuBookId && dom.bookActionMenu && !dom.bookActionMenu.contains(e.target) && !e.target.closest('[data-menu-book-id]')) {
        closeBookMenu();
      }
    });

    window.addEventListener('resize', closeBookMenu);
    window.addEventListener('scroll', closeBookMenu, { passive: true });

    // Desktop Drag & Drop Import
    if (dom.shelfView) {
      const hasFiles = (e) => {
        const dt = e.dataTransfer;
        return dt && dt.types && Array.from(dt.types).includes('Files');
      };

      window.addEventListener('dragenter', (e) => {
        if (!hasFiles(e) || document.body.classList.contains('reader-open')) return;
        e.preventDefault();
        state.dragDepth += 1;
        if (dom.dropOverlay) dom.dropOverlay.classList.remove('hidden');
      });

      window.addEventListener('dragover', (e) => {
        if (!hasFiles(e) || document.body.classList.contains('reader-open')) return;
        e.preventDefault();
      });

      window.addEventListener('dragleave', (e) => {
        if (state.dragDepth <= 0) return;
        state.dragDepth = Math.max(0, state.dragDepth - 1);
        if (state.dragDepth === 0 && dom.dropOverlay) {
          dom.dropOverlay.classList.add('hidden');
        }
      });

      window.addEventListener('drop', (e) => {
        state.dragDepth = 0;
        if (dom.dropOverlay) dom.dropOverlay.classList.add('hidden');
        if (!hasFiles(e) || document.body.classList.contains('reader-open')) return;
        e.preventDefault();
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          importFiles(e.dataTransfer.files);
        }
      });
    }

    // Modal Close Buttons & Backdrop Click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeModal(btn.getAttribute('data-close-modal'));
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          closeModal(backdrop.id);
        }
      });
    });

    // Global Escape Key & Modal Keyboard Guard (leaves ReaderView shortcuts intact when no modal is open)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (state.activeMenuBookId) {
          e.preventDefault();
          e.stopPropagation();
          closeBookMenu();
          return;
        }
        if (closeTopModal()) {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }

      if (getOpenModals().length > 0) {
        const tag = e.target && e.target.tagName;
        const inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        if (!inField && ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', ' '].includes(e.key)) {
          e.stopPropagation();
        }
      }
    });

    // Password Eye Toggle Buttons
    document.querySelectorAll('[data-toggle-eye]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = $(btn.getAttribute('data-toggle-eye'));
        if (!input) return;
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        btn.textContent = showing ? '显示' : '隐藏';
      });
    });

    // Modal 1: GroveDay Sync Events
    if (dom.gdReuseGist) dom.gdReuseGist.addEventListener('change', updateGdReuseVisibility);
    if (dom.btnGdSavePreview) dom.btnGdSavePreview.addEventListener('click', handleGdSaveAndPreview);
    if (dom.btnGdCancelEdit) {
      dom.btnGdCancelEdit.addEventListener('click', () => {
        if (GroveRead.GroveDayBridge && GroveRead.GroveDayBridge.isConfigured()) {
          loadGroveDayPreview();
        }
      });
    }
    if (dom.btnGdEditConfig) dom.btnGdEditConfig.addEventListener('click', () => renderGdSetupForm(true));
    if (dom.btnGdRefreshPreview) dom.btnGdRefreshPreview.addEventListener('click', () => loadGroveDayPreview());
    if (dom.gdSyncMinutes) dom.gdSyncMinutes.addEventListener('input', updateGdGrowthPreview);
    if (dom.btnGdConfirmSync) dom.btnGdConfirmSync.addEventListener('click', handleGdConfirmSync);

    // Modal 2: Sync Modal Tabs & Actions
    document.querySelectorAll('[data-sync-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchSyncTab(btn.getAttribute('data-sync-tab'));
      });
    });
    if (dom.btnGistConnect) dom.btnGistConnect.addEventListener('click', handleGistConnect);
    if (dom.btnGistSyncNow) dom.btnGistSyncNow.addEventListener('click', handleGistSyncNow);
    if (dom.btnGistDisconnect) dom.btnGistDisconnect.addEventListener('click', handleGistDisconnect);

    if (dom.btnRepoConnect) dom.btnRepoConnect.addEventListener('click', handleRepoConnect);
    if (dom.btnRepoVerify) dom.btnRepoVerify.addEventListener('click', handleRepoVerify);
    if (dom.btnRepoListSync) dom.btnRepoListSync.addEventListener('click', handleRepoListSync);
    if (dom.btnRepoDisconnect) dom.btnRepoDisconnect.addEventListener('click', handleRepoDisconnect);

    if (dom.tabGdReuseGist) {
      dom.tabGdReuseGist.addEventListener('change', () => {
        const gistReady = Boolean(GroveRead.GistSync && GroveRead.GistSync.isConfigured());
        if (dom.tabGdTokenRow) {
          dom.tabGdTokenRow.classList.toggle('hidden', dom.tabGdReuseGist.checked && gistReady);
        }
      });
    }
    if (dom.btnTabGdSave) dom.btnTabGdSave.addEventListener('click', handleTabGdSave);
    if (dom.btnTabGdOpenSync) {
      dom.btnTabGdOpenSync.addEventListener('click', () => {
        closeModal('modal-sync');
        openGroveDayModal();
      });
    }

    if (dom.btnBackupExport) dom.btnBackupExport.addEventListener('click', handleExportBackup);
    if (dom.btnBackupImportMerge) dom.btnBackupImportMerge.addEventListener('click', () => triggerBackupImport('merge'));
    if (dom.btnBackupImportReplace) dom.btnBackupImportReplace.addEventListener('click', () => triggerBackupImport('replace'));
    if (dom.backupFileInput) {
      dom.backupFileInput.addEventListener('change', (e) => {
        const file = e.target && e.target.files && e.target.files[0];
        if (file) handleBackupFileSelected(file);
      });
    }

    // Modal 3: Stats Month Navigation
    if (dom.btnCalPrev) {
      dom.btnCalPrev.addEventListener('click', () => {
        state.statsMonthKey = shiftMonthKey(state.statsMonthKey, -1);
        renderStatsCalendar();
      });
    }
    if (dom.btnCalNext) {
      dom.btnCalNext.addEventListener('click', () => {
        state.statsMonthKey = shiftMonthKey(state.statsMonthKey, 1);
        renderStatsCalendar();
      });
    }
  }

  // ==================== Wiring Modules ====================

  function wireModules() {
    // 1. ReaderView Mount
    if (GroveRead.ReaderView && typeof GroveRead.ReaderView.mount === 'function' && dom.readerView) {
      GroveRead.ReaderView.mount(dom.readerView, {
        onExit: () => {
          closeReader();
        },
        onProgressChange: async (bookId, progress) => {
          try {
            const updated = await GroveRead.Storage.updateBookProgress(bookId, progress);
            if (updated) {
              const idx = state.books.findIndex((b) => b.id === bookId);
              if (idx >= 0) state.books[idx] = updated;
            }
            if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
              GroveRead.GistSync.scheduleSync();
            }
          } catch (err) {
            console.warn('[GroveRead] Failed to save progress:', err);
          }
        },
        onBookmarkChange: () => {
          if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
            GroveRead.GistSync.scheduleSync();
          }
        },
        onHighlightChange: () => {
          if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
            GroveRead.GistSync.scheduleSync();
          }
        },
        onSettingsChange: async (nextSettings) => {
          state.settings = Object.assign({}, state.settings || {}, nextSettings || {});
          try {
            await GroveRead.Storage.saveSettings(state.settings);
            if (GroveRead.Timer && typeof GroveRead.Timer.setGoalMinutes === 'function' && state.settings.dailyGoalMinutes) {
              GroveRead.Timer.setGoalMinutes(state.settings.dailyGoalMinutes);
            }
            if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
              GroveRead.GistSync.scheduleSync();
            }
          } catch (err) {
            console.warn('[GroveRead] Failed to save settings:', err);
          }
        },
        onOpenGroveSyncModal: () => {
          openGroveDayModal();
        },
        onToast: (msg, type) => {
          showToast(msg, type);
        }
      });
    }

    // 2. Active Reading Timer Listeners (Strictly NO auto-write to GroveDay!)
    if (GroveRead.Timer) {
      GroveRead.Timer.onTick((tick) => {
        refreshTodayRing(tick.todayMinutes, tick.goalMinutes);
      });

      GroveRead.Timer.onGoalReached((info) => {
        const mins = (info && info.minutes) || getGoalMinutes();
        refreshTodayRing(mins, (info && info.goalMinutes) || getGoalMinutes());
        updateShelfGoalBanner();

        if (GroveRead.ReaderView && typeof GroveRead.ReaderView.isOpen === 'function' && GroveRead.ReaderView.isOpen()) {
          if (typeof GroveRead.ReaderView.showGoalBanner === 'function') {
            GroveRead.ReaderView.showGoalBanner(mins);
          }
        }
        showToast(`今日已有效阅读 ${mins} 分钟，达成每日目标！可随时手动同步到森屿。`, 'success');
      });
    }

    // 3. Cloud Sync Status Listeners
    if (GroveRead.GistSync && typeof GroveRead.GistSync.onStatusChange === 'function') {
      GroveRead.GistSync.onStatusChange(async (syncState) => {
        refreshSyncModalUI();
        if (syncState && syncState.dataChanged) {
          await reloadLibrary();
          if (GroveRead.ReaderView && typeof GroveRead.ReaderView.isOpen === 'function' && GroveRead.ReaderView.isOpen()) {
            if (typeof GroveRead.ReaderView.applySettings === 'function' && state.settings) {
              GroveRead.ReaderView.applySettings(state.settings);
            }
          }
        }
      });
    }

    if (GroveRead.RepoSync && typeof GroveRead.RepoSync.onStatusChange === 'function') {
      GroveRead.RepoSync.onStatusChange(() => {
        refreshSyncModalUI();
      });
    }

    if (GroveRead.GroveDayBridge && typeof GroveRead.GroveDayBridge.onStatusChange === 'function') {
      GroveRead.GroveDayBridge.onStatusChange(() => {
        refreshSyncModalUI();
      });
    }
  }

  // ==================== Bootstrap ====================

  async function init() {
    if (state.initialized) return;
    state.initialized = true;

    cacheDom();
    registerServiceWorker();

    try {
      await GroveRead.Storage.init();
    } catch (err) {
      console.error('[GroveRead] Storage init failed:', err);
      showToast('本地存储初始化异常，部分数据可能无法持久化。', 'error');
    }

    bindEvents();
    wireModules();

    await reloadLibrary();
    refreshSyncModalUI();

    // Non-blocking initial sync if Gist is already configured
    if (GroveRead.GistSync && GroveRead.GistSync.isConfigured()) {
      GroveRead.GistSync.syncNow('startup').catch(() => {});
    }
  }

  GroveRead.App = {
    init,
    reloadLibrary,
    renderShelf,
    refreshTodayRing,
    importFiles,
    openBookById,
    closeReader,
    openModal,
    closeModal,
    openGroveDayModal,
    openSyncModal,
    openStatsModal,
    openGuideModal,
    showToast,
    getState: () => ({
      initialized: state.initialized,
      bookCount: state.books.length,
      filter: state.filter,
      sort: state.sort,
      activeBookId: state.activeBookId,
      todayStats: getTodayLiveStats()
    })
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      init().catch((err) => console.error('[GroveRead] Init error:', err));
    });
  } else {
    init().catch((err) => console.error('[GroveRead] Init error:', err));
  }
})();
