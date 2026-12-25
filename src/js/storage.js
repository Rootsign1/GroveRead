(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const DB_NAME = 'GroveReadDB';
  const DB_VERSION = 1;
  const FALLBACK_KEY = 'groveread_local_storage_v1';

  function _models() {
    return GroveRead.Models;
  }

  function _emptyFallbackData() {
    return {
      books: {},
      bookmarks: {},
      highlights: {},
      readingLogs: {},
      meta: {}
    };
  }

  function _toArrayBuffer(buf) {
    if (buf instanceof ArrayBuffer) return buf;
    if (ArrayBuffer.isView(buf)) {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    }
    return new ArrayBuffer(0);
  }

  function _latestIso(a, b) {
    const sa = typeof a === 'string' ? a : '';
    const sb = typeof b === 'string' ? b : '';
    if (!sa) return sb || null;
    if (!sb) return sa || null;
    return sb > sa ? sb : sa;
  }

  function _earliestIso(a, b) {
    const sa = typeof a === 'string' ? a : '';
    const sb = typeof b === 'string' ? b : '';
    if (!sa) return sb || null;
    if (!sb) return sa || null;
    return sb < sa ? sb : sa;
  }

  function _normalizeReadingLog(log) {
    const date = log && log.date ? String(log.date) : _models().todayStr();
    const rawSec = Number(log && log.seconds);
    const fallbackSec = (Number(log && log.minutes) || 0) * 60;
    const seconds = Math.max(0, Math.round(Number.isFinite(rawSec) ? rawSec : fallbackSec));
    const rawBooks = Array.isArray(log && log.books) ? log.books : [];
    const bookMap = new Map();
    for (let i = 0; i < rawBooks.length; i++) {
      const b = rawBooks[i];
      if (!b || !b.bookId) continue;
      const prev = bookMap.get(b.bookId);
      const sec = Math.max(0, Math.round(Number(b.seconds) || 0));
      if (!prev) {
        bookMap.set(b.bookId, {
          bookId: String(b.bookId),
          title: String(b.title || '未命名书籍'),
          seconds: sec
        });
      } else {
        prev.seconds = Math.max(prev.seconds, sec);
        if (b.title && (!prev.title || prev.title === '未命名书籍')) {
          prev.title = String(b.title);
        }
      }
    }
    return {
      date,
      seconds,
      minutes: Math.floor(seconds / 60),
      books: Array.from(bookMap.values()),
      groveSyncedMinutes: Math.max(0, Math.round(Number(log && log.groveSyncedMinutes) || 0)),
      groveSyncedAt: (log && log.groveSyncedAt) || null,
      updatedAt: (log && log.updatedAt) || new Date().toISOString()
    };
  }

  class GroveReadStorage {
    constructor() {
      this.db = null;
      this.useFallback = false;
      this._initialized = false;
      this._initPromise = null;
      this.memoryBookFiles = new Map();
      this._memoryFallback = null;
      this._logWriteQueue = Promise.resolve();
    }

    async init() {
      if (this._initialized) {
        return { engine: this.useFallback ? 'localStorage' : 'IndexedDB' };
      }
      if (this._initPromise) {
        return this._initPromise;
      }

      this._initPromise = (async () => {
        if (typeof indexedDB === 'undefined') {
          this.useFallback = true;
        } else {
          try {
            this.db = await new Promise((resolve, reject) => {
              const req = indexedDB.open(DB_NAME, DB_VERSION);
              req.onupgradeneeded = (e) => {
                const db = e.target.result;
                if (!db.objectStoreNames.contains('books')) {
                  db.createObjectStore('books', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('bookFiles')) {
                  db.createObjectStore('bookFiles', { keyPath: 'id' });
                }
                if (!db.objectStoreNames.contains('bookmarks')) {
                  const store = db.createObjectStore('bookmarks', { keyPath: 'id' });
                  store.createIndex('by_bookId', 'bookId', { unique: false });
                }
                if (!db.objectStoreNames.contains('highlights')) {
                  const store = db.createObjectStore('highlights', { keyPath: 'id' });
                  store.createIndex('by_bookId', 'bookId', { unique: false });
                }
                if (!db.objectStoreNames.contains('readingLogs')) {
                  db.createObjectStore('readingLogs', { keyPath: 'date' });
                }
                if (!db.objectStoreNames.contains('meta')) {
                  db.createObjectStore('meta', { keyPath: 'key' });
                }
              };
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
            });
          } catch (err) {
            console.warn('[GroveRead] IndexedDB unavailable, falling back to localStorage:', err);
            this.useFallback = true;
          }
        }

        this._initialized = true;
        await this._ensureDefaults();
        return { engine: this.useFallback ? 'localStorage' : 'IndexedDB' };
      })();

      return this._initPromise;
    }

    async _ready() {
      if (!this._initialized) {
        await this.init();
      }
    }

    _readFallback() {
      if (typeof localStorage !== 'undefined') {
        try {
          const raw = localStorage.getItem(FALLBACK_KEY);
          if (raw) {
            const parsed = JSON.parse(raw);
            return Object.assign(_emptyFallbackData(), parsed || {});
          }
        } catch (e) {}
      }
      if (!this._memoryFallback) {
        this._memoryFallback = _emptyFallbackData();
      }
      return this._memoryFallback;
    }

    _writeFallback(data) {
      this._memoryFallback = data;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(FALLBACK_KEY, JSON.stringify(data));
        } catch (e) {
          console.error('[GroveRead] Failed to write localStorage:', e);
        }
      }
    }

    _idbTx(storeName, mode, fn) {
      return new Promise((resolve, reject) => {
        const tx = this.db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        let req;
        try {
          req = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        if (req && typeof req.onsuccess !== 'undefined') {
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        } else {
          tx.oncomplete = () => resolve(req);
          tx.onerror = () => reject(tx.error);
        }
      });
    }

    async _ensureDefaults() {
      const existing = await this._getMetaRaw('settings');
      if (!existing || !existing.appName) {
        const def = Object.assign({}, _models().DEFAULT_SETTINGS, existing || {}, {
          updatedAt: (existing && existing.updatedAt) || new Date().toISOString()
        });
        await this._setMetaRaw('settings', def);
      }
    }

    async _getMetaRaw(key) {
      if (this.useFallback) {
        const data = this._readFallback();
        return data.meta[key];
      }
      const rec = await this._idbTx('meta', 'readonly', (s) => s.get(key));
      return rec ? rec.value : undefined;
    }

    async _setMetaRaw(key, value) {
      if (this.useFallback) {
        const data = this._readFallback();
        data.meta[key] = value;
        this._writeFallback(data);
        return value;
      }
      await this._idbTx('meta', 'readwrite', (s) => s.put({ key, value }));
      return value;
    }

    async _getTombstones(key) {
      const val = await this._getMetaRaw(key);
      return Object.assign({}, val || {});
    }

    async _saveTombstones(key, map) {
      return this._setMetaRaw(key, Object.assign({}, map || {}));
    }

    async _recordTombstone(key, id, isoTime) {
      const map = await this._getTombstones(key);
      map[id] = isoTime || new Date().toISOString();
      await this._saveTombstones(key, map);
    }

    async _clearTombstone(key, id) {
      const map = await this._getTombstones(key);
      if (map[id]) {
        delete map[id];
        await this._saveTombstones(key, map);
      }
    }

    // ==================== Books ====================

    async getAllBooks() {
      await this._ready();
      let list;
      if (this.useFallback) {
        const data = this._readFallback();
        list = Object.values(data.books);
      } else {
        list = await this._idbTx('books', 'readonly', (s) => s.getAll());
      }
      return list.sort((a, b) => {
        const ta = a.lastOpenedAt || a.addedAt || a.updatedAt || '';
        const tb = b.lastOpenedAt || b.addedAt || b.updatedAt || '';
        return tb.localeCompare(ta);
      });
    }

    async getBook(id) {
      await this._ready();
      if (!id) return null;
      if (this.useFallback) {
        const data = this._readFallback();
        return data.books[id] || null;
      }
      const rec = await this._idbTx('books', 'readonly', (s) => s.get(id));
      return rec || null;
    }

    async _putBookRaw(book) {
      if (this.useFallback) {
        const data = this._readFallback();
        data.books[book.id] = book;
        this._writeFallback(data);
        return book;
      }
      await this._idbTx('books', 'readwrite', (s) => s.put(book));
      return book;
    }

    async saveBook(meta) {
      await this._ready();
      if (!meta || !meta.id) {
        throw new Error('保存书籍失败：缺少有效的书籍 ID。');
      }
      const now = new Date().toISOString();
      const existing = await this.getBook(meta.id);
      const cached = typeof meta.localCached === 'boolean'
        ? meta.localCached
        : await this.hasBookFile(meta.id);

      const baseProgress = {
        chapterIndex: 0,
        ratio: 0,
        pageIndex: 0,
        charOffset: 0,
        excerpt: '',
        percent: 0,
        updatedAt: now
      };
      const mergedProgress = Object.assign(
        baseProgress,
        (existing && existing.progress) || {},
        meta.progress || {}
      );

      const record = Object.assign(
        {},
        existing || {},
        meta,
        {
          progress: mergedProgress,
          localCached: cached,
          addedAt: meta.addedAt || (existing && existing.addedAt) || now,
          updatedAt: now
        }
      );

      await this._clearTombstone('deletedBooks', record.id);
      return this._putBookRaw(record);
    }

    async updateBookProgress(bookId, progress) {
      await this._ready();
      const book = await this.getBook(bookId);
      if (!book) return null;
      const now = new Date().toISOString();
      book.progress = Object.assign(
        { chapterIndex: 0, ratio: 0, pageIndex: 0, charOffset: 0, excerpt: '', percent: 0 },
        book.progress || {},
        progress || {},
        { updatedAt: now }
      );
      book.lastOpenedAt = now;
      book.updatedAt = now;
      return this._putBookRaw(book);
    }

    async deleteBook(bookId, opts) {
      await this._ready();
      if (!bookId) return;
      const options = opts || {};

      // Local-cache-only eviction (keeps book metadata & cloud reference intact)
      if (options.localFileOnly || options.keepMeta) {
        await this.deleteBookFile(bookId);
        return;
      }

      const now = new Date().toISOString();
      await this.deleteBookFile(bookId);
      await this._recordTombstone('deletedBooks', bookId, now);

      if (this.useFallback) {
        const data = this._readFallback();
        delete data.books[bookId];
        this._writeFallback(data);
      } else {
        await this._idbTx('books', 'readwrite', (s) => s.delete(bookId));
      }

      if (!options.keepNotes) {
        const [bms, hls] = await Promise.all([
          this.getBookmarks(bookId),
          this.getHighlights(bookId)
        ]);
        for (let i = 0; i < bms.length; i++) {
          await this.deleteBookmark(bms[i].id);
        }
        for (let i = 0; i < hls.length; i++) {
          await this.deleteHighlight(hls[i].id);
        }
      }
    }

    // ==================== Book Binary Files ====================

    async saveBookFile(bookId, buffer, fileName, mimeType) {
      await this._ready();
      if (!bookId) {
        throw new Error('保存书籍文件失败：缺少书籍 ID。');
      }
      const arrayBuffer = _toArrayBuffer(buffer);
      const now = new Date().toISOString();
      const record = {
        id: bookId,
        buffer: arrayBuffer,
        fileName: fileName || '',
        mimeType: mimeType || 'application/octet-stream',
        size: arrayBuffer.byteLength,
        updatedAt: now
      };

      if (this.useFallback) {
        this.memoryBookFiles.set(bookId, record);
      } else {
        await this._idbTx('bookFiles', 'readwrite', (s) => s.put(record));
      }

      // Sync local-only cached flag without altering remote sync updatedAt
      const book = await this.getBook(bookId);
      if (book && !book.localCached) {
        book.localCached = true;
        await this._putBookRaw(book);
      }

      return {
        id: record.id,
        buffer: record.buffer,
        data: record.buffer,
        fileName: record.fileName,
        mimeType: record.mimeType,
        size: record.size,
        updatedAt: record.updatedAt
      };
    }

    async getBookFile(bookId) {
      await this._ready();
      if (!bookId) return null;
      let rec = null;
      if (this.useFallback) {
        rec = this.memoryBookFiles.get(bookId) || null;
      } else {
        rec = (await this._idbTx('bookFiles', 'readonly', (s) => s.get(bookId))) || null;
      }
      if (!rec) return null;
      const buf = _toArrayBuffer(rec.buffer || rec.data);
      return {
        id: rec.id,
        buffer: buf,
        data: buf,
        fileName: rec.fileName || '',
        mimeType: rec.mimeType || 'application/octet-stream',
        size: rec.size || buf.byteLength,
        updatedAt: rec.updatedAt || null
      };
    }

    async hasBookFile(bookId) {
      await this._ready();
      if (!bookId) return false;
      if (this.useFallback) {
        return this.memoryBookFiles.has(bookId);
      }
      const count = await this._idbTx('bookFiles', 'readonly', (s) => s.count(bookId));
      return count > 0;
    }

    async deleteBookFile(bookId) {
      await this._ready();
      if (!bookId) return;
      if (this.useFallback) {
        this.memoryBookFiles.delete(bookId);
      } else {
        await this._idbTx('bookFiles', 'readwrite', (s) => s.delete(bookId));
      }

      const book = await this.getBook(bookId);
      if (book && book.localCached) {
        book.localCached = false;
        await this._putBookRaw(book);
      }
    }

    // ==================== Bookmarks ====================

    async getBookmarks(bookId) {
      await this._ready();
      if (!bookId) return [];
      let list;
      if (this.useFallback) {
        const data = this._readFallback();
        list = Object.values(data.bookmarks).filter((b) => b.bookId === bookId);
      } else {
        list = await this._idbTx('bookmarks', 'readonly', (s) => s.index('by_bookId').getAll(bookId));
      }
      return list.sort((a, b) => {
        const chDiff = (Number(a.chapterIndex) || 0) - (Number(b.chapterIndex) || 0);
        if (chDiff !== 0) return chDiff;
        const rDiff = (Number(a.ratio) || 0) - (Number(b.ratio) || 0);
        if (rDiff !== 0) return rDiff;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
    }

    async getAllBookmarks() {
      await this._ready();
      if (this.useFallback) {
        const data = this._readFallback();
        return Object.values(data.bookmarks);
      }
      return this._idbTx('bookmarks', 'readonly', (s) => s.getAll());
    }

    async _putBookmarkRaw(bm) {
      if (this.useFallback) {
        const data = this._readFallback();
        data.bookmarks[bm.id] = bm;
        this._writeFallback(data);
        return bm;
      }
      await this._idbTx('bookmarks', 'readwrite', (s) => s.put(bm));
      return bm;
    }

    async saveBookmark(bm) {
      await this._ready();
      if (!bm || !bm.bookId) {
        throw new Error('保存书签失败：缺少书籍 ID。');
      }
      const now = new Date().toISOString();
      const record = Object.assign({}, bm, {
        id: bm.id || _models().uuid('bm'),
        createdAt: bm.createdAt || now,
        updatedAt: now
      });
      await this._clearTombstone('deletedBookmarks', record.id);
      return this._putBookmarkRaw(record);
    }

    async deleteBookmark(id) {
      await this._ready();
      if (!id) return;
      await this._recordTombstone('deletedBookmarks', id);
      if (this.useFallback) {
        const data = this._readFallback();
        delete data.bookmarks[id];
        this._writeFallback(data);
        return;
      }
      await this._idbTx('bookmarks', 'readwrite', (s) => s.delete(id));
    }

    // ==================== Highlights ====================

    async getHighlights(bookId) {
      await this._ready();
      if (!bookId) return [];
      let list;
      if (this.useFallback) {
        const data = this._readFallback();
        list = Object.values(data.highlights).filter((h) => h.bookId === bookId);
      } else {
        list = await this._idbTx('highlights', 'readonly', (s) => s.index('by_bookId').getAll(bookId));
      }
      return list.sort((a, b) => {
        const chDiff = (Number(a.chapterIndex) || 0) - (Number(b.chapterIndex) || 0);
        if (chDiff !== 0) return chDiff;
        const offDiff = (Number(a.startOffset) || 0) - (Number(b.startOffset) || 0);
        if (offDiff !== 0) return offDiff;
        return (a.createdAt || '').localeCompare(b.createdAt || '');
      });
    }

    async getAllHighlights() {
      await this._ready();
      if (this.useFallback) {
        const data = this._readFallback();
        return Object.values(data.highlights);
      }
      return this._idbTx('highlights', 'readonly', (s) => s.getAll());
    }

    async _putHighlightRaw(hl) {
      if (this.useFallback) {
        const data = this._readFallback();
        data.highlights[hl.id] = hl;
        this._writeFallback(data);
        return hl;
      }
      await this._idbTx('highlights', 'readwrite', (s) => s.put(hl));
      return hl;
    }

    async saveHighlight(hl) {
      await this._ready();
      if (!hl || !hl.bookId) {
        throw new Error('保存划线失败：缺少书籍 ID。');
      }
      const now = new Date().toISOString();
      const record = Object.assign(
        { color: 'ginkgo', note: '' },
        hl,
        {
          id: hl.id || _models().uuid('hl'),
          createdAt: hl.createdAt || now,
          updatedAt: now
        }
      );
      await this._clearTombstone('deletedHighlights', record.id);
      return this._putHighlightRaw(record);
    }

    async deleteHighlight(id) {
      await this._ready();
      if (!id) return;
      await this._recordTombstone('deletedHighlights', id);
      if (this.useFallback) {
        const data = this._readFallback();
        delete data.highlights[id];
        this._writeFallback(data);
        return;
      }
      await this._idbTx('highlights', 'readwrite', (s) => s.delete(id));
    }

    // ==================== Reading Logs ====================

    async getReadingLog(date) {
      await this._ready();
      const d = date || _models().todayStr();
      let rec = null;
      if (this.useFallback) {
        const data = this._readFallback();
        rec = data.readingLogs[d] || null;
      } else {
        rec = (await this._idbTx('readingLogs', 'readonly', (s) => s.get(d))) || null;
      }
      return rec ? _normalizeReadingLog(rec) : null;
    }

    async getAllReadingLogs() {
      await this._ready();
      let list;
      if (this.useFallback) {
        const data = this._readFallback();
        list = Object.values(data.readingLogs);
      } else {
        list = await this._idbTx('readingLogs', 'readonly', (s) => s.getAll());
      }
      return list
        .map(_normalizeReadingLog)
        .sort((a, b) => a.date.localeCompare(b.date));
    }

    async _putReadingLogRaw(log) {
      const normalized = _normalizeReadingLog(log);
      if (this.useFallback) {
        const data = this._readFallback();
        data.readingLogs[normalized.date] = normalized;
        this._writeFallback(data);
        return normalized;
      }
      await this._idbTx('readingLogs', 'readwrite', (s) => s.put(normalized));
      return normalized;
    }

    _enqueueLogWrite(taskFn) {
      const next = this._logWriteQueue.then(taskFn, taskFn);
      this._logWriteQueue = next.catch(() => {});
      return next;
    }

    async addReadingSeconds(date, deltaSeconds, bookInfo) {
      await this._ready();
      const d = date || _models().todayStr();
      const delta = Math.max(0, Math.round(Number(deltaSeconds) || 0));

      return this._enqueueLogWrite(async () => {
        const existing = await this.getReadingLog(d);
        const now = new Date().toISOString();
        const log = existing || {
          date: d,
          seconds: 0,
          minutes: 0,
          books: [],
          groveSyncedMinutes: 0,
          groveSyncedAt: null,
          updatedAt: now
        };

        if (delta <= 0) {
          return log;
        }

        log.seconds = (Number(log.seconds) || 0) + delta;
        log.minutes = Math.floor(log.seconds / 60);

        if (bookInfo && (bookInfo.bookId || bookInfo.id)) {
          const bid = String(bookInfo.bookId || bookInfo.id);
          const title = String(bookInfo.title || bookInfo.bookTitle || '未命名书籍');
          const found = log.books.find((item) => item.bookId === bid);
          if (found) {
            found.seconds = (Number(found.seconds) || 0) + delta;
            if (bookInfo.title || bookInfo.bookTitle) {
              found.title = title;
            }
          } else {
            log.books.push({ bookId: bid, title, seconds: delta });
          }
        }

        log.updatedAt = now;
        return this._putReadingLogRaw(log);
      });
    }

    async markGroveDaySynced(date, syncedMinutes) {
      await this._ready();
      const d = date || _models().todayStr();
      const mins = Math.max(0, Math.round(Number(syncedMinutes) || 0));

      return this._enqueueLogWrite(async () => {
        const existing = await this.getReadingLog(d);
        const now = new Date().toISOString();
        const log = existing || {
          date: d,
          seconds: 0,
          minutes: 0,
          books: [],
          groveSyncedMinutes: 0,
          groveSyncedAt: null,
          updatedAt: now
        };
        log.groveSyncedMinutes = mins;
        log.groveSyncedAt = now;
        log.updatedAt = now;
        return this._putReadingLogRaw(log);
      });
    }

    async saveReadingLog(log) {
      await this._ready();
      if (!log || !log.date) {
        throw new Error('保存阅读记录失败：缺少日期字段。');
      }
      return this._enqueueLogWrite(async () => {
        const record = _normalizeReadingLog(Object.assign({}, log, {
          updatedAt: log.updatedAt || new Date().toISOString()
        }));
        return this._putReadingLogRaw(record);
      });
    }

    // ==================== Settings ====================

    async getSettings() {
      await this._ready();
      const stored = await this._getMetaRaw('settings');
      return Object.assign({}, _models().DEFAULT_SETTINGS, stored || {});
    }

    async saveSettings(settings) {
      await this._ready();
      const existing = await this._getMetaRaw('settings');
      const merged = Object.assign(
        {},
        _models().DEFAULT_SETTINGS,
        existing || {},
        settings || {},
        { updatedAt: new Date().toISOString() }
      );
      await this._setMetaRaw('settings', merged);
      return merged;
    }

    // ==================== Sync & Conflict-Free Merge ====================

    async exportSyncPayload() {
      await this._ready();
      const [
        settings,
        books,
        bookmarks,
        highlights,
        readingLogs,
        deletedBooks,
        deletedBookmarks,
        deletedHighlights
      ] = await Promise.all([
        this.getSettings(),
        this.getAllBooks(),
        this.getAllBookmarks(),
        this.getAllHighlights(),
        this.getAllReadingLogs(),
        this._getTombstones('deletedBooks'),
        this._getTombstones('deletedBookmarks'),
        this._getTombstones('deletedHighlights')
      ]);

      return {
        app: 'GroveRead',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        settings,
        books,
        bookmarks,
        highlights,
        readingLogs,
        deletedBooks,
        deletedBookmarks,
        deletedHighlights
      };
    }

    async _clearSyncableStores() {
      if (this.useFallback) {
        const data = this._readFallback();
        data.books = {};
        data.bookmarks = {};
        data.highlights = {};
        data.readingLogs = {};
        this._writeFallback(data);
        return;
      }
      await Promise.all([
        this._idbTx('books', 'readwrite', (s) => s.clear()),
        this._idbTx('bookmarks', 'readwrite', (s) => s.clear()),
        this._idbTx('highlights', 'readwrite', (s) => s.clear()),
        this._idbTx('readingLogs', 'readwrite', (s) => s.clear())
      ]);
    }

    async mergeRemoteSyncPayload(remote) {
      await this._ready();
      const local = await this.exportSyncPayload();
      const safeRemote = (remote && typeof remote === 'object') ? remote : {};

      // Helper to merge tombstones (keep latest ISO timestamp per id)
      const mergeTombstones = (localMap, remoteMap) => {
        const merged = Object.assign({}, localMap || {});
        Object.entries(remoteMap || {}).forEach(([id, ts]) => {
          if (typeof ts === 'string' && (!merged[id] || ts > merged[id])) {
            merged[id] = ts;
          }
        });
        return merged;
      };

      const mergedDeletedBooks = mergeTombstones(local.deletedBooks, safeRemote.deletedBooks);
      const mergedDeletedBookmarks = mergeTombstones(local.deletedBookmarks, safeRemote.deletedBookmarks);
      const mergedDeletedHighlights = mergeTombstones(local.deletedHighlights, safeRemote.deletedHighlights);

      // 1. Merge books by updatedAt, preserving cloud references & latest progress, respecting tombstones
      const bookMap = new Map();
      (local.books || []).forEach((b) => {
        if (b && b.id) bookMap.set(b.id, Object.assign({}, b));
      });
      (safeRemote.books || []).forEach((rb) => {
        if (!rb || !rb.id) return;
        const lb = bookMap.get(rb.id);
        if (!lb) {
          bookMap.set(rb.id, Object.assign({}, rb));
          return;
        }
        const remoteWins = (rb.updatedAt || '') > (lb.updatedAt || '');
        const winner = remoteWins ? rb : lb;
        const other = remoteWins ? lb : rb;

        const lp = lb.progress || {};
        const rp = rb.progress || {};
        const mergedProgress = (rp.updatedAt || '') > (lp.updatedAt || '')
          ? Object.assign({}, lp, rp)
          : Object.assign({}, rp, lp);

        bookMap.set(rb.id, Object.assign({}, other, winner, {
          progress: mergedProgress,
          cloudPath: winner.cloudPath || other.cloudPath || null,
          cloudSyncedAt: _latestIso(lb.cloudSyncedAt, rb.cloudSyncedAt),
          coverDataUrl: winner.coverDataUrl || other.coverDataUrl || null,
          addedAt: _earliestIso(lb.addedAt, rb.addedAt) || winner.addedAt || new Date().toISOString(),
          lastOpenedAt: _latestIso(lb.lastOpenedAt, rb.lastOpenedAt),
          updatedAt: _latestIso(lb.updatedAt, rb.updatedAt) || new Date().toISOString()
        }));
      });

      const finalBooks = [];
      const removedBookIds = [];
      for (const [id, book] of bookMap.entries()) {
        const delTs = mergedDeletedBooks[id];
        if (delTs && delTs > (book.updatedAt || '')) {
          removedBookIds.push(id);
          continue;
        }
        if (delTs) delete mergedDeletedBooks[id];
        // ALWAYS compute device-local cache state accurately from IndexedDB/memory bookFiles
        book.localCached = await this.hasBookFile(id);
        finalBooks.push(book);
      }

      // 2. Merge bookmarks by updatedAt, respecting tombstones
      const mergeSimpleEntities = (localArr, remoteArr, tombstones, validator) => {
        const map = new Map();
        (localArr || []).forEach((item) => {
          if (validator(item)) map.set(item.id, Object.assign({}, item));
        });
        (remoteArr || []).forEach((item) => {
          if (!validator(item)) return;
          const prev = map.get(item.id);
          if (!prev || (item.updatedAt || '') > (prev.updatedAt || '')) {
            map.set(item.id, Object.assign({}, item));
          }
        });
        const kept = [];
        for (const [id, item] of map.entries()) {
          const delTs = tombstones[id];
          if (delTs && delTs > (item.updatedAt || '')) {
            continue;
          }
          if (delTs) delete tombstones[id];
          kept.push(item);
        }
        return kept;
      };

      const finalBookmarks = mergeSimpleEntities(
        local.bookmarks,
        safeRemote.bookmarks,
        mergedDeletedBookmarks,
        (bm) => Boolean(bm && bm.id && bm.bookId)
      );

      const finalHighlights = mergeSimpleEntities(
        local.highlights,
        safeRemote.highlights,
        mergedDeletedHighlights,
        (hl) => Boolean(hl && hl.id && hl.bookId)
      );

      // 3. Merge readingLogs per date: max seconds, max seconds per bookId, max groveSyncedMinutes, latest groveSyncedAt
      const localLogMap = new Map();
      (local.readingLogs || []).forEach((l) => {
        if (l && l.date) localLogMap.set(l.date, _normalizeReadingLog(l));
      });
      const remoteLogMap = new Map();
      (safeRemote.readingLogs || []).forEach((l) => {
        if (l && l.date) remoteLogMap.set(l.date, _normalizeReadingLog(l));
      });

      const allDates = new Set([...localLogMap.keys(), ...remoteLogMap.keys()]);
      const finalLogs = [];
      for (const date of allDates) {
        const ll = localLogMap.get(date) || null;
        const rl = remoteLogMap.get(date) || null;

        const bookEntryMap = new Map();
        const ingestBooks = (arr) => {
          (arr || []).forEach((b) => {
            if (!b || !b.bookId) return;
            const prev = bookEntryMap.get(b.bookId);
            const sec = Math.max(0, Math.round(Number(b.seconds) || 0));
            if (!prev) {
              bookEntryMap.set(b.bookId, {
                bookId: String(b.bookId),
                title: String(b.title || '未命名书籍'),
                seconds: sec
              });
            } else {
              prev.seconds = Math.max(prev.seconds, sec);
              if (b.title && (!prev.title || prev.title === '未命名书籍')) {
                prev.title = String(b.title);
              }
            }
          });
        };
        if (ll) ingestBooks(ll.books);
        if (rl) ingestBooks(rl.books);

        const seconds = Math.max(
          ll ? ll.seconds : 0,
          rl ? rl.seconds : 0
        );
        const groveSyncedMinutes = Math.max(
          ll ? ll.groveSyncedMinutes : 0,
          rl ? rl.groveSyncedMinutes : 0
        );
        const groveSyncedAt = _latestIso(
          ll ? ll.groveSyncedAt : null,
          rl ? rl.groveSyncedAt : null
        );
        const updatedAt = _latestIso(
          ll ? ll.updatedAt : null,
          rl ? rl.updatedAt : null
        ) || new Date().toISOString();

        finalLogs.push({
          date,
          seconds,
          minutes: Math.floor(seconds / 60),
          books: Array.from(bookEntryMap.values()),
          groveSyncedMinutes,
          groveSyncedAt,
          updatedAt
        });
      }

      // 4. Merge settings by updatedAt
      const localSettings = local.settings || {};
      const remoteSettings = safeRemote.settings || null;
      const mergedSettings = (remoteSettings && (remoteSettings.updatedAt || '') > (localSettings.updatedAt || ''))
        ? Object.assign({}, _models().DEFAULT_SETTINGS, localSettings, remoteSettings)
        : Object.assign({}, _models().DEFAULT_SETTINGS, localSettings);

      // 5. Persist merged records cleanly without touching existing bookFiles (except tombstoned books)
      await this._clearSyncableStores();

      for (let i = 0; i < removedBookIds.length; i++) {
        const rid = removedBookIds[i];
        if (this.useFallback) {
          this.memoryBookFiles.delete(rid);
        } else {
          await this._idbTx('bookFiles', 'readwrite', (s) => s.delete(rid));
        }
      }

      for (let i = 0; i < finalBooks.length; i++) {
        await this._putBookRaw(finalBooks[i]);
      }
      for (let i = 0; i < finalBookmarks.length; i++) {
        await this._putBookmarkRaw(finalBookmarks[i]);
      }
      for (let i = 0; i < finalHighlights.length; i++) {
        await this._putHighlightRaw(finalHighlights[i]);
      }
      for (let i = 0; i < finalLogs.length; i++) {
        await this._putReadingLogRaw(finalLogs[i]);
      }

      await this._saveTombstones('deletedBooks', mergedDeletedBooks);
      await this._saveTombstones('deletedBookmarks', mergedDeletedBookmarks);
      await this._saveTombstones('deletedHighlights', mergedDeletedHighlights);
      await this._setMetaRaw('settings', mergedSettings);

      return this.exportSyncPayload();
    }

    // ==================== Export & Backup ====================

    async exportBookNotesMarkdown(bookId) {
      await this._ready();
      const [book, highlights, bookmarks] = await Promise.all([
        this.getBook(bookId),
        this.getHighlights(bookId),
        this.getBookmarks(bookId)
      ]);

      const title = (book && book.title) || '未命名书籍';
      const author = (book && book.author) ? book.author : '未知作者';
      const percent = (book && book.progress && Number.isFinite(Number(book.progress.percent)))
        ? Math.round(Number(book.progress.percent))
        : 0;
      const colors = _models().HIGHLIGHT_COLORS;
      const lines = [];

      lines.push(`# 《${title}》阅读笔记`);
      lines.push('');
      lines.push(`- 作者：${author}`);
      if (book && book.format) {
        lines.push(`- 格式：${String(book.format).toUpperCase()}`);
      }
      lines.push(`- 阅读进度：${percent}%`);
      lines.push(`- 导出日期：${_models().formatFullChineseDate(_models().todayStr())}`);
      lines.push('');

      if (!highlights.length && !bookmarks.length) {
        lines.push('> 暂无划线批注或书签记录。');
        lines.push('');
        return lines.join('\n');
      }

      if (highlights.length) {
        lines.push(`## 划线与批注（${highlights.length}）`);
        lines.push('');

        let lastChapter = null;
        for (let i = 0; i < highlights.length; i++) {
          const hl = highlights[i];
          const chTitle = hl.chapterTitle || `第 ${(Number(hl.chapterIndex) || 0) + 1} 章`;
          if (chTitle !== lastChapter) {
            lines.push(`### ${chTitle}`);
            lines.push('');
            lastChapter = chTitle;
          }
          const colorInfo = colors[hl.color] || colors.ginkgo;
          const quoteLines = String(hl.text || '').trim().split(/\r?\n/);
          quoteLines.forEach((ql) => {
            lines.push(`> ${ql}`);
          });
          lines.push('');
          if (hl.note && String(hl.note).trim()) {
            lines.push(`**批注**：${String(hl.note).trim()}`);
            lines.push('');
          }
          const dateTag = hl.updatedAt ? String(hl.updatedAt).slice(0, 10) : '';
          lines.push(`*标记颜色：${colorInfo.name}${dateTag ? ' · ' + dateTag : ''}*`);
          lines.push('');
          lines.push('---');
          lines.push('');
        }
      }

      if (bookmarks.length) {
        lines.push(`## 书签（${bookmarks.length}）`);
        lines.push('');
        for (let i = 0; i < bookmarks.length; i++) {
          const bm = bookmarks[i];
          const chTitle = bm.chapterTitle || `第 ${(Number(bm.chapterIndex) || 0) + 1} 章`;
          const excerpt = bm.excerpt || bm.label || '';
          const dateTag = bm.createdAt ? String(bm.createdAt).slice(0, 10) : '';
          lines.push(`- **${chTitle}**${excerpt ? `：${excerpt}` : ''}${dateTag ? `（${dateTag}）` : ''}`);
        }
        lines.push('');
      }

      return lines.join('\n');
    }

    async exportFullBackupJson() {
      const payload = await this.exportSyncPayload();
      return JSON.stringify(payload, null, 2);
    }

    async importBackupPayload(payload, mode) {
      await this._ready();
      let parsed = payload;
      if (typeof payload === 'string') {
        try {
          parsed = JSON.parse(payload);
        } catch (err) {
          throw new Error('备份文件 JSON 解析失败，请确认文件完整未损坏。');
        }
      }

      const validStructure = Boolean(
        parsed &&
        typeof parsed === 'object' &&
        (
          parsed.app === 'GroveRead' ||
          Array.isArray(parsed.books) ||
          Array.isArray(parsed.readingLogs) ||
          Array.isArray(parsed.highlights)
        )
      );

      if (!validStructure) {
        throw new Error('备份文件格式不正确，未找到栖页（GroveRead）书架或阅读记录数据。');
      }

      if (mode === 'replace') {
        await this._clearSyncableStores();

        const books = Array.isArray(parsed.books) ? parsed.books : [];
        for (let i = 0; i < books.length; i++) {
          const b = books[i];
          if (!b || !b.id) continue;
          const copy = Object.assign({}, b);
          copy.localCached = await this.hasBookFile(copy.id);
          await this._putBookRaw(copy);
        }

        const bookmarks = Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [];
        for (let i = 0; i < bookmarks.length; i++) {
          const bm = bookmarks[i];
          if (bm && bm.id && bm.bookId) {
            await this._putBookmarkRaw(Object.assign({}, bm));
          }
        }

        const highlights = Array.isArray(parsed.highlights) ? parsed.highlights : [];
        for (let i = 0; i < highlights.length; i++) {
          const hl = highlights[i];
          if (hl && hl.id && hl.bookId) {
            await this._putHighlightRaw(Object.assign({}, hl));
          }
        }

        const logs = Array.isArray(parsed.readingLogs) ? parsed.readingLogs : [];
        for (let i = 0; i < logs.length; i++) {
          const log = logs[i];
          if (log && log.date) {
            await this._putReadingLogRaw(log);
          }
        }

        await this._saveTombstones('deletedBooks', parsed.deletedBooks || {});
        await this._saveTombstones('deletedBookmarks', parsed.deletedBookmarks || {});
        await this._saveTombstones('deletedHighlights', parsed.deletedHighlights || {});

        if (parsed.settings && typeof parsed.settings === 'object') {
          const mergedSettings = Object.assign(
            {},
            _models().DEFAULT_SETTINGS,
            parsed.settings,
            { updatedAt: parsed.settings.updatedAt || new Date().toISOString() }
          );
          await this._setMetaRaw('settings', mergedSettings);
        } else {
          await this._ensureDefaults();
        }

        return this.exportSyncPayload();
      }

      // Default mode: conflict-free merge
      return this.mergeRemoteSyncPayload(parsed);
    }
  }

  GroveRead.Storage = new GroveReadStorage();
})();
