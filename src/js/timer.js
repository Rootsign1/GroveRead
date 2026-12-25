(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const IDLE_TIMEOUT_MS = 120000; // 2 minutes
  const FLUSH_INTERVAL_MS = 15000; // 15 seconds
  const GOAL_NOTIFIED_KEY = 'groveread_goal_notified_date_v1';

  function _models() {
    return GroveRead.Models;
  }

  function _storage() {
    return GroveRead.Storage;
  }

  function _readNotifiedDate() {
    if (typeof localStorage === 'undefined') return null;
    try {
      return localStorage.getItem(GOAL_NOTIFIED_KEY) || null;
    } catch (e) {
      return null;
    }
  }

  function _writeNotifiedDate(dateStr) {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(GOAL_NOTIFIED_KEY, dateStr);
    } catch (e) {}
  }

  class ActiveReadingTimer {
    constructor() {
      this.IDLE_TIMEOUT_MS = IDLE_TIMEOUT_MS;
      this.FLUSH_INTERVAL_MS = FLUSH_INTERVAL_MS;

      this._started = false;
      this._paused = false;
      this._pauseReason = null;
      this._bookId = null;
      this._bookTitle = null;

      this._currentDate = _models().todayStr();
      this._todayBaseSeconds = 0;
      this._pendingSeconds = 0;
      this._goalMinutes = _models().DEFAULT_SETTINGS.dailyGoalMinutes || 20;
      this._goalNotifiedDate = _readNotifiedDate();

      this._lastActivityAt = Date.now();
      this._lastFlushAt = Date.now();
      this._intervalId = null;
      this._lifecycleBound = false;
      this._lastFlushPromise = Promise.resolve();

      this._tickListeners = new Set();
      this._goalListeners = new Set();
      this._stateListeners = new Set();

      this._onVisibilityChange = this._handleVisibilityChange.bind(this);
      this._onPageHide = this._handlePageHide.bind(this);
    }

    _isPageVisible() {
      if (typeof document === 'undefined') return true;
      return document.visibilityState === 'visible';
    }

    _bindLifecycle() {
      if (this._lifecycleBound) return;
      this._lifecycleBound = true;
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', this._onVisibilityChange);
      }
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', this._onPageHide);
        window.addEventListener('beforeunload', this._onPageHide);
      }
    }

    _emit(listeners, payload) {
      listeners.forEach((fn) => {
        try {
          fn(payload);
        } catch (err) {
          console.error('[GroveRead.Timer] Listener error:', err);
        }
      });
    }

    _emitState() {
      this._emit(this._stateListeners, this.getState());
    }

    _hasNotifiedGoalToday(dateStr) {
      if (this._goalNotifiedDate === dateStr) return true;
      const stored = _readNotifiedDate();
      if (stored === dateStr) {
        this._goalNotifiedDate = dateStr;
        return true;
      }
      return false;
    }

    _markGoalNotified(dateStr) {
      this._goalNotifiedDate = dateStr;
      _writeNotifiedDate(dateStr);
    }

    async refreshFromStorage() {
      const storage = _storage();
      if (!storage) return;
      await this._lastFlushPromise;
      const today = _models().todayStr();
      if (today !== this._currentDate) {
        this._currentDate = today;
        this._todayBaseSeconds = 0;
        this._pendingSeconds = 0;
      }
      try {
        const [log, settings] = await Promise.all([
          storage.getReadingLog(today),
          storage.getSettings()
        ]);
        if (this._currentDate === today) {
          this._todayBaseSeconds = log ? (Number(log.seconds) || 0) : 0;
        }
        if (settings && Number(settings.dailyGoalMinutes) > 0) {
          this._goalMinutes = Number(settings.dailyGoalMinutes);
        }
      } catch (err) {
        console.warn('[GroveRead.Timer] Failed to sync today reading log:', err);
      }
    }

    setGoalMinutes(minutes) {
      const val = Number(minutes);
      if (Number.isFinite(val) && val > 0) {
        this._goalMinutes = val;
        this._emitState();
      }
    }

    async flush(overrideDate, overrideBook) {
      const delta = this._pendingSeconds;
      if (delta <= 0) {
        return this._lastFlushPromise;
      }

      const date = overrideDate || this._currentDate;
      const bookId = overrideBook ? overrideBook.bookId : this._bookId;
      const bookTitle = overrideBook ? overrideBook.title : this._bookTitle;

      this._pendingSeconds = 0;
      if (date === this._currentDate) {
        this._todayBaseSeconds += delta;
      }
      this._lastFlushAt = Date.now();

      const storage = _storage();
      if (!storage || typeof storage.addReadingSeconds !== 'function') {
        return this._lastFlushPromise;
      }

      const writeOp = this._lastFlushPromise.then(async () => {
        try {
          await storage.addReadingSeconds(
            date,
            delta,
            bookId ? { bookId, title: bookTitle || '未命名书籍' } : null
          );
        } catch (err) {
          console.error('[GroveRead.Timer] Flush failed, restoring pending seconds:', err);
          if (date === this._currentDate) {
            this._todayBaseSeconds = Math.max(0, this._todayBaseSeconds - delta);
            this._pendingSeconds += delta;
          }
        }
      });

      this._lastFlushPromise = writeOp.catch(() => {});
      return writeOp;
    }

    start(bookId, bookTitle) {
      this._bindLifecycle();

      // If switching books mid-session, flush accumulated seconds to the previous book first
      if (this._started && this._pendingSeconds > 0 && this._bookId !== bookId) {
        this.flush(this._currentDate, { bookId: this._bookId, title: this._bookTitle });
      }

      const today = _models().todayStr();
      if (today !== this._currentDate) {
        if (this._pendingSeconds > 0) {
          this.flush(this._currentDate, { bookId: this._bookId, title: this._bookTitle });
        }
        this._currentDate = today;
        this._todayBaseSeconds = 0;
        this._pendingSeconds = 0;
      }

      this._bookId = bookId || null;
      this._bookTitle = bookTitle || '未命名书籍';
      this._started = true;
      this._lastActivityAt = Date.now();
      this._lastFlushAt = Date.now();

      if (this._isPageVisible()) {
        this._paused = false;
        this._pauseReason = null;
      } else {
        this._paused = true;
        this._pauseReason = 'hidden';
      }

      if (this._intervalId !== null) {
        clearInterval(this._intervalId);
      }
      this._intervalId = setInterval(() => this._tick(), 1000);

      // Sync today's persisted baseline and goalMinutes cleanly without dropping pending ticks
      this.refreshFromStorage().then(() => {
        this._emitState();
      });

      this._emitState();
    }

    pause(reason) {
      if (!this._started) return;
      const pauseReason = reason || 'manual';
      const wasPaused = this._paused;
      const prevReason = this._pauseReason;

      if (this._pendingSeconds > 0) {
        this.flush();
      }

      this._paused = true;
      this._pauseReason = pauseReason;

      if (!wasPaused || prevReason !== pauseReason) {
        this._emitState();
      }
    }

    resume() {
      if (!this._started) return;
      this._lastActivityAt = Date.now();
      if (!this._isPageVisible()) {
        this._paused = true;
        this._pauseReason = 'hidden';
        this._emitState();
        return;
      }
      const wasPaused = this._paused;
      this._paused = false;
      this._pauseReason = null;
      if (wasPaused) {
        this._emitState();
      }
    }

    stop() {
      if (this._intervalId !== null) {
        clearInterval(this._intervalId);
        this._intervalId = null;
      }

      const flushPromise = this._pendingSeconds > 0
        ? this.flush(this._currentDate, { bookId: this._bookId, title: this._bookTitle })
        : this._lastFlushPromise;

      const wasStarted = this._started;
      this._started = false;
      this._paused = false;
      this._pauseReason = null;
      this._bookId = null;
      this._bookTitle = null;

      if (wasStarted) {
        this._emitState();
      }
      return flushPromise;
    }

    recordActivity() {
      this._lastActivityAt = Date.now();
      if (this._started && this._paused && this._pauseReason === 'idle' && this._isPageVisible()) {
        this.resume();
      }
    }

    isActive() {
      if (!this._started || this._paused) return false;
      if (!this._isPageVisible()) return false;
      return (Date.now() - this._lastActivityAt) <= this.IDLE_TIMEOUT_MS;
    }

    getTodaySeconds() {
      const today = _models().todayStr();
      if (today !== this._currentDate) {
        return 0;
      }
      return Math.max(0, this._todayBaseSeconds + this._pendingSeconds);
    }

    getTodayMinutes() {
      return Math.floor(this.getTodaySeconds() / 60);
    }

    getState() {
      const todaySeconds = this.getTodaySeconds();
      const todayMinutes = Math.floor(todaySeconds / 60);
      const goalSeconds = this._goalMinutes * 60;
      return {
        started: this._started,
        active: this.isActive(),
        paused: this._paused,
        pauseReason: this._pauseReason,
        bookId: this._bookId,
        bookTitle: this._bookTitle,
        date: this._currentDate,
        todaySeconds,
        todayMinutes,
        goalMinutes: this._goalMinutes,
        goalReached: todaySeconds >= goalSeconds,
        lastActivityAt: this._lastActivityAt
      };
    }

    onTick(fn) {
      if (typeof fn !== 'function') return () => {};
      this._tickListeners.add(fn);
      return () => this._tickListeners.delete(fn);
    }

    onGoalReached(fn) {
      if (typeof fn !== 'function') return () => {};
      this._goalListeners.add(fn);
      return () => this._goalListeners.delete(fn);
    }

    onStateChange(fn) {
      if (typeof fn !== 'function') return () => {};
      this._stateListeners.add(fn);
      return () => this._stateListeners.delete(fn);
    }

    _handleVisibilityChange() {
      if (!this._started) return;
      if (!this._isPageVisible()) {
        this.pause('hidden');
      } else if (this._paused && this._pauseReason === 'hidden') {
        this._lastActivityAt = Date.now();
        this.resume();
      }
    }

    _handlePageHide() {
      if (!this._started) return;
      if (this._pendingSeconds > 0) {
        this.flush();
      }
      if (!this._paused) {
        this._paused = true;
        this._pauseReason = 'hidden';
        this._emitState();
      }
    }

    _tick() {
      if (!this._started) return;

      // Handle local midnight calendar rollover seamlessly
      const today = _models().todayStr();
      if (today !== this._currentDate) {
        const oldDate = this._currentDate;
        if (this._pendingSeconds > 0) {
          this.flush(oldDate, { bookId: this._bookId, title: this._bookTitle });
        }
        this._currentDate = today;
        this._todayBaseSeconds = 0;
        this._pendingSeconds = 0;
      }

      if (!this._isPageVisible()) {
        if (!this._paused) {
          this.pause('hidden');
        }
        return;
      }

      const now = Date.now();
      if (!this._paused && (now - this._lastActivityAt) > this.IDLE_TIMEOUT_MS) {
        this.pause('idle');
        return;
      }

      if (this._paused) return;

      this._pendingSeconds += 1;

      const todaySeconds = this.getTodaySeconds();
      const todayMinutes = Math.floor(todaySeconds / 60);
      const goalMinutes = this._goalMinutes;
      const goalReached = todaySeconds >= goalMinutes * 60;

      // Fire onGoalReached at most ONCE per local calendar day.
      // GroveDay sync is strictly manual; this ONLY notifies UI to show a gentle prompt.
      if (goalReached && !this._hasNotifiedGoalToday(this._currentDate)) {
        this._markGoalNotified(this._currentDate);
        this._emit(this._goalListeners, {
          date: this._currentDate,
          minutes: todayMinutes,
          goalMinutes
        });
      }

      this._emit(this._tickListeners, {
        date: this._currentDate,
        todaySeconds,
        todayMinutes,
        goalMinutes,
        goalReached,
        active: true,
        paused: false,
        bookId: this._bookId,
        bookTitle: this._bookTitle
      });

      const flushSecThreshold = Math.max(1, Math.round(this.FLUSH_INTERVAL_MS / 1000));
      if (this._pendingSeconds >= flushSecThreshold || (now - this._lastFlushAt) >= this.FLUSH_INTERVAL_MS) {
        this.flush();
      }
    }
  }

  GroveRead.Timer = new ActiveReadingTimer();
})();
