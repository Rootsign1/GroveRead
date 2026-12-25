(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const GITHUB_API_BASE = 'https://api.github.com';
  const CONFIG_KEY = 'groveread_gist_sync_config_v1';
  const GIST_FILENAME = 'groveread-library-sync.json';
  const GIST_DESCRIPTION = 'GroveRead (栖页) 个人阅读进度与笔记私有同步（请保持私密，勿改为公开）';
  const E2EE_FORMAT_TAG = 'groveread-e2ee-v1';
  const DEBOUNCE_MS = 1600;
  const MAX_DISCOVERY_PAGES = 5;

  function isTrustedRawUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return false;
    return rawUrl.startsWith('https://gist.githubusercontent.com/')
      || rawUrl.startsWith('https://api.github.com/');
  }

  function defaultConfig() {
    return {
      token: '',
      gistId: '',
      gistUrl: '',
      username: '',
      passphrase: '',
      lastSyncedAt: ''
    };
  }

  function didLibraryChange(beforeLocal, mergedPayload) {
    if (!beforeLocal || !mergedPayload) return true;
    const keys = ['books', 'bookmarks', 'highlights', 'readingLogs', 'settings'];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (JSON.stringify(beforeLocal[k]) !== JSON.stringify(mergedPayload[k])) {
        return true;
      }
    }
    return false;
  }

  class GitHubGistSyncAdapter {
    constructor() {
      this.config = this._loadConfig();
      this.status = this.isConfigured() ? 'idle' : 'disconnected';
      this.lastError = '';
      this.isSyncing = false;
      this.pendingResync = false;
      this.debounceTimer = null;
      this.listeners = new Set();

      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('online', () => {
          if (this.isConfigured() && this.status === 'offline') {
            this.scheduleSync();
          }
        });
      }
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
        console.warn('[GroveRead GistSync] Failed to save config:', e);
      }
    }

    isConfigured() {
      return !!(this.config && this.config.token && this.config.token.trim().length > 0);
    }

    getConfig() {
      return Object.assign(defaultConfig(), this.config);
    }

    getTokenForBridge() {
      return (this.config && this.config.token ? this.config.token : '').trim();
    }

    getState() {
      return {
        configured: this.isConfigured(),
        status: this.status,
        lastError: this.lastError,
        username: this.config.username || '',
        gistId: this.config.gistId || '',
        gistUrl: this.config.gistUrl || '',
        encrypted: !!(this.config.passphrase && this.config.passphrase.length > 0),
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

    async _ghFetch(path, options) {
      if (typeof path !== 'string' || !path.startsWith('/')) {
        throw new Error('非法的 GitHub API 路径。');
      }
      const token = (this.config.token || '').trim();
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
        throw new Error('网络暂不可用，数据已安全保存在本地，联网后将自动同步。');
      }

      if (res.status === 401) {
        throw new Error('GitHub 密钥无效或已过期，请核对是否完整复制了个人访问密钥。');
      }
      if (res.status === 403) {
        throw new Error('GitHub 密钥权限不足或触发频率限制，请确认创建密钥时已勾选 gist 权限。');
      }
      if (res.status === 404) {
        const err = new Error('未找到对应的云端 Gist（可能已在 GitHub 删除）。');
        err.code = 404;
        throw err;
      }
      if (!res.ok) {
        throw new Error(`GitHub 同步请求失败（HTTP ${res.status}），请稍后再试。`);
      }
      return res.json();
    }

    async _findExistingGist() {
      for (let page = 1; page <= MAX_DISCOVERY_PAGES; page++) {
        const gists = await this._ghFetch(`/gists?per_page=100&page=${page}`, { method: 'GET' });
        if (!Array.isArray(gists) || gists.length === 0) return null;
        const found = gists.find((g) => g && g.files && g.files[GIST_FILENAME]);
        if (found) return found;
        if (gists.length < 100) return null;
      }
      return null;
    }

    async _readGistContent(gistObj) {
      const file = gistObj && gistObj.files && gistObj.files[GIST_FILENAME];
      if (!file) return null;
      if (file.truncated && file.raw_url) {
        if (!isTrustedRawUrl(file.raw_url)) {
          throw new Error('云端备份地址不在受信任的 GitHub 域名下，已拒绝读取。');
        }
        let res;
        try {
          res = await fetch(file.raw_url);
        } catch (networkErr) {
          throw new Error('网络暂不可用，读取完整云端备份内容失败。');
        }
        if (!res.ok) {
          throw new Error(`读取完整云端备份内容失败（HTTP ${res.status}）。`);
        }
        return await res.text();
      }
      return file.content || '';
    }

    async connect({ token, passphrase }) {
      const cleanToken = (token || '').trim();
      if (!cleanToken) {
        throw new Error('请先粘贴你的 GitHub 个人同步密钥（Personal Access Token）。');
      }
      this.config.token = cleanToken;
      this.config.passphrase = (passphrase || '').trim();
      // Reset gistId on fresh connect so we cleanly auto-discover the account's existing Gist
      this.config.gistId = '';
      this.config.gistUrl = '';
      this.config.username = '';
      this._saveConfig();

      return await this.syncNow('manual');
    }

    disconnect() {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
      this.pendingResync = false;
      this.config = defaultConfig();
      this._saveConfig();
      this.status = 'disconnected';
      this.lastError = '';
      this._emit({ dataChanged: false });
    }

    scheduleSync() {
      if (!this.isConfigured()) return;
      clearTimeout(this.debounceTimer);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.status = 'offline';
        this.lastError = '当前处于离线状态，数据已安全保存在本地，联网后会自动同步。';
        this._emit({ dataChanged: false });
        return;
      }
      this.debounceTimer = setTimeout(() => {
        this.syncNow('auto').catch(() => {});
      }, DEBOUNCE_MS);
    }

    async syncNow(reason) {
      if (!this.isConfigured()) return null;

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.status = 'offline';
        this.lastError = '当前处于离线状态，数据已安全保存在本地，联网后会自动同步。';
        this._emit({ dataChanged: false, reason });
        return null;
      }

      if (this.isSyncing) {
        this.pendingResync = true;
        return null;
      }

      if (!GroveRead.Storage || !GroveRead.Crypto) {
        throw new Error('栖页本地存储或加密模块尚未初始化，请刷新页面后重试。');
      }

      this.isSyncing = true;
      this.status = 'syncing';
      this.lastError = '';
      this._emit({ dataChanged: false, reason });

      try {
        let remoteGist = null;

        // 1. Try known gistId first
        if (this.config.gistId) {
          try {
            remoteGist = await this._ghFetch(`/gists/${encodeURIComponent(this.config.gistId)}`, { method: 'GET' });
          } catch (err) {
            if (err && err.code === 404) {
              this.config.gistId = '';
              remoteGist = null;
            } else {
              throw err;
            }
          }
        }

        // 2. Auto-discover existing GroveRead Gist across account
        if (!remoteGist) {
          const summaryGist = await this._findExistingGist();
          if (summaryGist && summaryGist.id) {
            remoteGist = await this._ghFetch(`/gists/${encodeURIComponent(summaryGist.id)}`, { method: 'GET' });
          }
        }

        let mergedPayload;
        let dataChanged = false;

        if (remoteGist) {
          const beforeLocal = await GroveRead.Storage.exportSyncPayload();
          const rawText = await this._readGistContent(remoteGist);
          const remotePayload = await GroveRead.Crypto.decryptJson(
            rawText,
            this.config.passphrase,
            E2EE_FORMAT_TAG
          );

          mergedPayload = await GroveRead.Storage.mergeRemoteSyncPayload(remotePayload);
          dataChanged = didLibraryChange(beforeLocal, mergedPayload);

          const encoded = await GroveRead.Crypto.encryptJson(
            mergedPayload,
            this.config.passphrase,
            E2EE_FORMAT_TAG
          );
          const updated = await this._ghFetch(`/gists/${encodeURIComponent(remoteGist.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              description: GIST_DESCRIPTION,
              files: {
                [GIST_FILENAME]: { content: encoded }
              }
            })
          });

          this.config.gistId = (updated && updated.id) || remoteGist.id;
          this.config.gistUrl = (updated && updated.html_url) || remoteGist.html_url || '';
          this.config.username = (updated && updated.owner && updated.owner.login)
            || (remoteGist.owner && remoteGist.owner.login)
            || this.config.username;
        } else {
          // Brand-new Secret Gist (public: false) for first-time setup
          mergedPayload = await GroveRead.Storage.exportSyncPayload();
          const encoded = await GroveRead.Crypto.encryptJson(
            mergedPayload,
            this.config.passphrase,
            E2EE_FORMAT_TAG
          );
          const created = await this._ghFetch('/gists', {
            method: 'POST',
            body: JSON.stringify({
              description: GIST_DESCRIPTION,
              public: false,
              files: {
                [GIST_FILENAME]: { content: encoded }
              }
            })
          });

          this.config.gistId = created.id;
          this.config.gistUrl = created.html_url || '';
          this.config.username = (created.owner && created.owner.login) || '';
        }

        this.config.lastSyncedAt = new Date().toISOString();
        this._saveConfig();
        this.status = 'synced';
        this.lastError = '';
        this._emit({ dataChanged, reason });
        return { mergedPayload, dataChanged };
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '同步失败，请稍后重试。';
        this._emit({ dataChanged: false, reason });
        throw err;
      } finally {
        this.isSyncing = false;
        if (this.pendingResync) {
          this.pendingResync = false;
          this.scheduleSync();
        }
      }
    }
  }

  GroveRead.GistSync = new GitHubGistSyncAdapter();
  if (GroveRead.Storage && typeof GroveRead.Storage.registerCloudSyncAdapter === 'function') {
    GroveRead.Storage.registerCloudSyncAdapter(GroveRead.GistSync);
  }
})();
