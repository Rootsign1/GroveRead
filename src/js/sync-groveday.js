(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const GITHUB_API_BASE = 'https://api.github.com';
  const CONFIG_KEY = 'groveread_groveday_bridge_v1';
  const GROVEDAY_GIST_FILENAME = 'groveday-forest-sync.json';
  const GROVEDAY_GIST_DESCRIPTION = 'GroveDay (森屿) 个人私有同步数据（请保持私密，勿改为公开）';
  const GROVEDAY_E2EE_FORMAT = 'groveday-e2ee-v1';
  const READING_HABIT_ID = 'reading';
  const DEFAULT_READING_THRESHOLD = 20;
  const MAX_DISCOVERY_PAGES = 5;

  const NO_GROVEDAY_GIST_MSG = '未在当前 GitHub 账号下找到森屿（GroveDay）的同步文件（groveday-forest-sync.json）。请先在森屿中开启一次云同步，或检查所使用的 GitHub 密钥是否属于同一账号。';

  function isTrustedRawUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return false;
    return rawUrl.startsWith('https://gist.githubusercontent.com/')
      || rawUrl.startsWith('https://api.github.com/');
  }

  function defaultConfig() {
    return {
      reuseGistToken: true,
      token: '',
      passphrase: '',
      gistId: '',
      gistUrl: '',
      username: '',
      lastSyncedAt: ''
    };
  }

  function fallbackTodayStr() {
    if (GroveRead.Models && typeof GroveRead.Models.todayStr === 'function') {
      return GroveRead.Models.todayStr();
    }
    const d = new Date();
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function fallbackHashString(str) {
    if (GroveRead.Models && typeof GroveRead.Models.hashString === 'function') {
      return GroveRead.Models.hashString(str);
    }
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  function fallbackComputeGrowthLevel(minutes, threshold) {
    if (GroveRead.Models && typeof GroveRead.Models.computeGroveDayGrowthLevel === 'function') {
      return GroveRead.Models.computeGroveDayGrowthLevel(minutes, threshold);
    }
    const t = Math.max(Number(threshold) || DEFAULT_READING_THRESHOLD, 0.5);
    const val = Number(minutes) || 0;
    if (val < t) return 0;
    const ratio = Math.max(1, val / t);
    const level = 1.0 + Math.log(ratio) * 0.77;
    return +Math.min(2.3, Math.max(1.0, level)).toFixed(2);
  }

  function buildReadingEntry({ date, minutes, note, existingEntry, habit }) {
    if (GroveRead.Models && typeof GroveRead.Models.buildGroveDayReadingEntry === 'function') {
      return GroveRead.Models.buildGroveDayReadingEntry({
        date,
        minutes,
        note,
        existingEntry,
        habit
      });
    }
    const now = new Date().toISOString();
    const threshold = Math.max(Number(habit && habit.threshold) || DEFAULT_READING_THRESHOLD, 1);
    const numericMinutes = Number(minutes);
    const status = numericMinutes >= threshold ? 'completed' : 'sprout';
    const species = (habit && habit.species) || 'ginkgo';
    const id = `${date}__${READING_HABIT_ID}`;
    return {
      id,
      date,
      habitId: READING_HABIT_ID,
      status,
      value: numericMinutes,
      subTag: null,
      note: String(note || '').trim(),
      speciesSnapshot: species,
      habitNameSnapshot: (habit && habit.name) || '阅读',
      unitSnapshot: (habit && habit.unit) || '分钟',
      thresholdSnapshot: threshold,
      growthLevel: fallbackComputeGrowthLevel(numericMinutes, threshold),
      seed: fallbackHashString(`${id}:${species}`),
      createdAt: (existingEntry && existingEntry.createdAt) || now,
      updatedAt: now
    };
  }

  /**
   * GroveDayBridge:
   * Wire-compatible manual bridge to GroveDay (森屿)'s private GitHub Gist
   * (`groveday-forest-sync.json`, E2EE format `groveday-e2ee-v1`).
   *
   * IMPORTANT: STRICTLY MANUAL — NEVER schedules or performs background auto-sync.
   */
  class GroveDayBridgeAdapter {
    constructor() {
      this.config = this._loadConfig();
      this.status = this.isConfigured() ? 'idle' : 'disconnected';
      this.lastError = '';
      this.listeners = new Set();
    }

    _loadConfig() {
      try {
        const raw = localStorage.getItem(CONFIG_KEY);
        if (raw) {
          return Object.assign(defaultConfig(), JSON.parse(raw));
        }
      } catch (e) {}
      return defaultConfig();
    }

    _saveConfig() {
      try {
        localStorage.setItem(CONFIG_KEY, JSON.stringify(this.config));
      } catch (e) {
        console.warn('[GroveRead GroveDayBridge] Failed to save config:', e);
      }
    }

    _getEffectiveToken() {
      if (this.config && this.config.reuseGistToken) {
        const bridgeToken = (
          GroveRead.GistSync
          && typeof GroveRead.GistSync.getTokenForBridge === 'function'
        )
          ? GroveRead.GistSync.getTokenForBridge()
          : '';
        if (bridgeToken) return bridgeToken;
      }
      return (this.config && this.config.token ? this.config.token : '').trim();
    }

    getConfig() {
      return Object.assign(defaultConfig(), this.config);
    }

    isConfigured() {
      return this._getEffectiveToken().length > 0;
    }

    getState() {
      const configured = this.isConfigured();
      return {
        configured,
        status: configured ? (this.status === 'disconnected' ? 'idle' : this.status) : 'disconnected',
        lastError: this.lastError,
        reuseGistToken: !!(this.config && this.config.reuseGistToken),
        hasOwnToken: !!(this.config && this.config.token && this.config.token.trim().length > 0),
        encrypted: !!(this.config && this.config.passphrase && this.config.passphrase.length > 0),
        gistId: this.config.gistId || '',
        gistUrl: this.config.gistUrl || '',
        username: this.config.username || '',
        lastSyncedAt: this.config.lastSyncedAt || ''
      };
    }

    onStatusChange(fn) {
      if (typeof fn !== 'function') return () => {};
      this.listeners.add(fn);
      return () => this.listeners.delete(fn);
    }

    _emit(extra) {
      const state = Object.assign(this.getState(), extra || {});
      this.listeners.forEach((fn) => {
        try { fn(state); } catch (e) {}
      });
    }

    saveConfig({ reuseGistToken, token, passphrase }) {
      const prevEffectiveToken = this._getEffectiveToken();
      const nextReuse = reuseGistToken !== undefined ? !!reuseGistToken : !!this.config.reuseGistToken;
      const nextToken = token !== undefined ? String(token || '').trim() : (this.config.token || '').trim();
      const nextPassphrase = passphrase !== undefined ? String(passphrase || '').trim() : (this.config.passphrase || '').trim();

      this.config.reuseGistToken = nextReuse;
      this.config.token = nextToken;
      this.config.passphrase = nextPassphrase;

      const nextEffectiveToken = this._getEffectiveToken();
      if (nextEffectiveToken !== prevEffectiveToken) {
        // Re-discover GroveDay Gist cleanly if credentials changed
        this.config.gistId = '';
        this.config.gistUrl = '';
        this.config.username = '';
      }

      this._saveConfig();
      this.status = this.isConfigured() ? 'idle' : 'disconnected';
      this.lastError = '';
      this._emit();
      return this.getState();
    }

    disconnect() {
      this.config = Object.assign(defaultConfig(), { reuseGistToken: false });
      this._saveConfig();
      this.status = 'disconnected';
      this.lastError = '';
      this._emit();
    }

    async _ghFetch(path, options) {
      if (typeof path !== 'string' || !path.startsWith('/')) {
        throw new Error('非法的 GitHub API 路径。');
      }
      const token = this._getEffectiveToken();
      if (!token) {
        throw new Error('尚未配置森屿联动密钥。请先连接栖页 Gist 同步并勾选复用密钥，或填写独立的 GitHub 密钥。');
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('当前处于离线状态，无法连接森屿云端同步，请联网后手动重试。');
      }

      const url = `${GITHUB_API_BASE}${path}`;
      const headers = Object.assign({
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json'
      }, (options && options.headers) || {});

      if (options && options.body && !headers['Content-Type']) {
        headers['Content-Type'] = 'application/json';
      }

      let res;
      try {
        res = await fetch(url, Object.assign({}, options, { headers }));
      } catch (networkErr) {
        throw new Error('网络暂不可用，无法连接森屿云端 Gist，请稍后重试。');
      }

      if (res.status === 401) {
        throw new Error('GitHub 密钥无效或已过期，请核对森屿联动密钥配置。');
      }
      if (res.status === 403) {
        throw new Error('GitHub 密钥权限不足或触发频率限制，请确认密钥已勾选 gist 权限。');
      }
      if (res.status === 404) {
        const err = new Error('未找到对应的森屿云端 Gist。');
        err.code = 404;
        throw err;
      }
      if (!res.ok) {
        throw new Error(`森屿云端同步请求失败（HTTP ${res.status}），请稍后再试。`);
      }
      return res.json();
    }

    async _findGroveDayGist() {
      for (let page = 1; page <= MAX_DISCOVERY_PAGES; page++) {
        const gists = await this._ghFetch(`/gists?per_page=100&page=${page}`, { method: 'GET' });
        if (!Array.isArray(gists) || gists.length === 0) return null;
        const found = gists.find((g) => g && g.files && g.files[GROVEDAY_GIST_FILENAME]);
        if (found) return found;
        if (gists.length < 100) return null;
      }
      return null;
    }

    async _readGistContent(gistObj) {
      const file = gistObj && gistObj.files && gistObj.files[GROVEDAY_GIST_FILENAME];
      if (!file) return null;
      if (file.truncated && file.raw_url) {
        if (!isTrustedRawUrl(file.raw_url)) {
          throw new Error('森屿云端备份地址不在受信任的 GitHub 域名下，已拒绝读取。');
        }
        let res;
        try {
          res = await fetch(file.raw_url);
        } catch (networkErr) {
          throw new Error('网络暂不可用，读取完整森屿云端备份内容失败。');
        }
        if (!res.ok) {
          throw new Error(`读取完整森屿云端备份内容失败（HTTP ${res.status}）。`);
        }
        return await res.text();
      }
      return file.content || '';
    }

    async _fetchAndDecryptGroveDayGist() {
      if (!GroveRead.Crypto) {
        throw new Error('加密模块尚未初始化，请刷新页面后重试。');
      }

      let remoteGist = null;
      if (this.config.gistId) {
        try {
          const candidate = await this._ghFetch(`/gists/${encodeURIComponent(this.config.gistId)}`, { method: 'GET' });
          if (candidate && candidate.files && candidate.files[GROVEDAY_GIST_FILENAME]) {
            remoteGist = candidate;
          } else {
            this.config.gistId = '';
          }
        } catch (err) {
          if (err && err.code === 404) {
            this.config.gistId = '';
            remoteGist = null;
          } else {
            throw err;
          }
        }
      }

      if (!remoteGist) {
        const summary = await this._findGroveDayGist();
        if (summary && summary.id) {
          remoteGist = await this._ghFetch(`/gists/${encodeURIComponent(summary.id)}`, { method: 'GET' });
        }
      }

      if (!remoteGist || !remoteGist.files || !remoteGist.files[GROVEDAY_GIST_FILENAME]) {
        throw new Error(NO_GROVEDAY_GIST_MSG);
      }

      const rawText = await this._readGistContent(remoteGist);
      const payload = await GroveRead.Crypto.decryptJson(
        rawText,
        this.config.passphrase,
        GROVEDAY_E2EE_FORMAT
      );

      if (!payload || typeof payload !== 'object') {
        throw new Error('森屿云端同步文件内容为空或格式异常，已中止操作以保护原有数据。');
      }

      // Cache discovered Gist identity locally
      this.config.gistId = remoteGist.id;
      this.config.gistUrl = remoteGist.html_url || '';
      this.config.username = (remoteGist.owner && remoteGist.owner.login) || this.config.username || '';
      this._saveConfig();

      return { remoteGist, payload };
    }

    /**
     * Fetches & decrypts GroveDay's latest Gist (read-only) to build a preview
     * for the manual confirmation modal before writing anything.
     */
    async previewTodaySync({ date, readerMinutes, bookTitles } = {}) {
      const targetDate = (date && String(date).trim()) || fallbackTodayStr();
      const safeReaderMinutes = Math.max(0, Math.round(Number(readerMinutes) || 0));
      const cleanTitles = Array.isArray(bookTitles)
        ? bookTitles.map((t) => String(t || '').trim()).filter(Boolean)
        : [];

      this.status = 'syncing';
      this.lastError = '';
      this._emit();

      try {
        const { remoteGist, payload } = await this._fetchAndDecryptGroveDayGist();

        const habits = Array.isArray(payload.habits) ? payload.habits : [];
        const entries = Array.isArray(payload.entries) ? payload.entries : [];
        const deletedEntries = (payload.deletedEntries && typeof payload.deletedEntries === 'object')
          ? payload.deletedEntries
          : {};

        const readingHabit = habits.find((h) => h && h.id === READING_HABIT_ID) || null;
        const threshold = Math.max(Number(readingHabit && readingHabit.threshold) || DEFAULT_READING_THRESHOLD, 1);

        const entryId = `${targetDate}__${READING_HABIT_ID}`;
        const existingEntry = entries.find((e) => e && e.id === entryId) || null;
        const existingMinutes = existingEntry ? (Number(existingEntry.value) || 0) : 0;
        const existingNote = existingEntry ? String(existingEntry.note || '') : '';

        const suggestedMinutes = Math.max(existingMinutes, safeReaderMinutes);
        const resultingStatus = suggestedMinutes >= threshold ? 'completed' : 'sprout';
        const growthLevel = fallbackComputeGrowthLevel(suggestedMinutes, threshold);
        const suggestedNote = existingNote || (cleanTitles.length ? `阅读《${cleanTitles.join('》《')}》` : '');

        this.status = 'idle';
        this.lastError = '';
        this._emit();

        return {
          date: targetDate,
          gistId: remoteGist.id,
          gistUrl: remoteGist.html_url || '',
          username: (remoteGist.owner && remoteGist.owner.login) || this.config.username || '',
          habit: readingHabit,
          threshold,
          readerMinutes: safeReaderMinutes,
          existingEntry,
          existingMinutes,
          existingNote,
          suggestedMinutes,
          suggestedNote,
          resultingStatus,
          growthLevel,
          willGrowTree: resultingStatus === 'completed',
          hasExistingEntry: !!existingEntry,
          wasDeletedPreviously: Object.prototype.hasOwnProperty.call(deletedEntries, entryId)
        };
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '读取森屿云端记录失败，请稍后重试。';
        this._emit();
        throw err;
      }
    }

    /**
     * Strictly manual write to GroveDay's Gist:
     * Re-reads latest Gist to avoid race overwrites, preserves all other habits,
     * entries, deletedEntries, and settings untouched, updates `${date}__reading`,
     * clears any deletion tombstone for `${date}__reading`, re-encrypts with
     * `groveday-e2ee-v1` (when passphrase is set), PATCHes Gist, and marks local log synced.
     */
    async syncTodayToGroveDay({ date, minutes, note } = {}) {
      const targetDate = (date && String(date).trim()) || fallbackTodayStr();
      const finalMinutes = Math.round(Number(minutes));
      if (!Number.isFinite(finalMinutes) || finalMinutes <= 0) {
        throw new Error('请填写大于 0 的阅读时长（分钟）后再同步到森屿。');
      }
      const finalNote = String(note || '').trim();

      this.status = 'syncing';
      this.lastError = '';
      this._emit();

      try {
        // 1. Read & decrypt latest GroveDay Gist to prevent race overwrites
        const { remoteGist, payload } = await this._fetchAndDecryptGroveDayGist();

        const habits = Array.isArray(payload.habits) ? payload.habits : [];
        const readingHabit = habits.find((h) => h && h.id === READING_HABIT_ID) || null;

        const existingEntries = Array.isArray(payload.entries) ? payload.entries.slice() : [];
        const entryId = `${targetDate}__${READING_HABIT_ID}`;
        const existingIndex = existingEntries.findIndex((e) => e && e.id === entryId);
        const existingEntry = existingIndex >= 0 ? existingEntries[existingIndex] : null;

        // 2. Build 100% wire-compatible GroveDay reading entry
        const nextEntry = buildReadingEntry({
          date: targetDate,
          minutes: finalMinutes,
          note: finalNote,
          existingEntry,
          habit: readingHabit
        });

        if (existingIndex >= 0) {
          existingEntries[existingIndex] = nextEntry;
        } else {
          existingEntries.push(nextEntry);
        }

        // 3. Clear deletion tombstone for this reading entry while preserving all others
        const nextDeletedEntries = Object.assign(
          {},
          (payload.deletedEntries && typeof payload.deletedEntries === 'object') ? payload.deletedEntries : {}
        );
        if (Object.prototype.hasOwnProperty.call(nextDeletedEntries, entryId)) {
          delete nextDeletedEntries[entryId];
        }

        // 4. Preserve ALL existing habits, entries, deletedEntries, settings, and unknown fields
        const nextPayload = Object.assign({}, payload, {
          app: payload.app || 'GroveDay',
          schemaVersion: payload.schemaVersion || 1,
          exportedAt: new Date().toISOString(),
          entries: existingEntries,
          deletedEntries: nextDeletedEntries
        });

        // 5. Re-encrypt with GroveDay's exact format ('groveday-e2ee-v1') if passphrase set
        const encoded = await GroveRead.Crypto.encryptJson(
          nextPayload,
          this.config.passphrase,
          GROVEDAY_E2EE_FORMAT
        );

        const updated = await this._ghFetch(`/gists/${encodeURIComponent(remoteGist.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            description: remoteGist.description || GROVEDAY_GIST_DESCRIPTION,
            files: {
              [GROVEDAY_GIST_FILENAME]: { content: encoded }
            }
          })
        });

        // 6. Mark local reading log as synced to GroveDay
        if (GroveRead.Storage && typeof GroveRead.Storage.markGroveDaySynced === 'function') {
          await GroveRead.Storage.markGroveDaySynced(targetDate, finalMinutes);
        }

        this.config.gistId = (updated && updated.id) || remoteGist.id;
        this.config.gistUrl = (updated && updated.html_url) || remoteGist.html_url || '';
        this.config.username = (updated && updated.owner && updated.owner.login)
          || (remoteGist.owner && remoteGist.owner.login)
          || this.config.username;
        this.config.lastSyncedAt = new Date().toISOString();
        this._saveConfig();

        this.status = 'synced';
        this.lastError = '';
        this._emit();

        return {
          entry: nextEntry,
          gistId: this.config.gistId,
          gistUrl: this.config.gistUrl,
          username: this.config.username,
          syncedMinutes: finalMinutes,
          status: nextEntry.status,
          growthLevel: nextEntry.growthLevel,
          lastSyncedAt: this.config.lastSyncedAt
        };
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '同步今日阅读记录到森屿失败，请稍后重试。';
        this._emit();
        throw err;
      }
    }
  }

  GroveRead.GroveDayBridge = new GroveDayBridgeAdapter();
})();
