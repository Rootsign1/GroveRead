(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const GITHUB_API_BASE = 'https://api.github.com';
  const CONFIG_KEY = 'groveread_repo_sync_config_v1';
  const MAX_BOOK_BYTES = 20 * 1024 * 1024;
  const BOOKS_DIR = 'books';

  const PUBLIC_REPO_BLOCK_MSG = '安全拦截：目标仓库不是私有仓库（Private），栖页拒绝上传任何电子书文件！请在 GitHub 将仓库设为 Private 后重试。';
  const OVERSIZE_BOOK_MSG = '该电子书超过 20 MB，仅保留在本机离线阅读，阅读进度与笔记仍会通过 Gist 正常同步。';

  const VALID_SLUG_RE = /^[A-Za-z0-9._-]+$/;
  const SAFE_CLOUD_PATH_RE = /^books\/[A-Za-z0-9._-]+\.(epub|txt|md)$/i;

  function defaultConfig() {
    return {
      owner: '',
      repo: '',
      branch: 'main',
      token: '',
      verifiedPrivate: false,
      lastSyncedAt: ''
    };
  }

  function parseOwnerRepo(ownerInput, repoInput) {
    let owner = String(ownerInput || '').trim();
    let repo = String(repoInput || '').trim();

    // Gracefully support "owner/repo" pasted into either field
    if (!owner && repo.includes('/')) {
      const parts = repo.split('/').map((s) => s.trim()).filter(Boolean);
      if (parts.length === 2) {
        owner = parts[0];
        repo = parts[1];
      }
    } else if (!repo && owner.includes('/')) {
      const parts = owner.split('/').map((s) => s.trim()).filter(Boolean);
      if (parts.length === 2) {
        owner = parts[0];
        repo = parts[1];
      }
    }

    // Strip optional .git suffix
    repo = repo.replace(/\.git$/i, '');
    return { owner, repo };
  }

  function encodeRepoPath(path) {
    return String(path)
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function resolveBookExtension(bookMeta) {
    if (bookMeta && typeof bookMeta.format === 'string' && bookMeta.format.trim()) {
      const fmt = bookMeta.format.trim().toLowerCase().replace(/^\./, '');
      if (/^[a-z0-9]{1,8}$/.test(fmt)) return fmt;
    }
    if (bookMeta && typeof bookMeta.fileName === 'string') {
      const m = bookMeta.fileName.trim().match(/\.([a-z0-9]{1,8})$/i);
      if (m) return m[1].toLowerCase();
    }
    return 'epub';
  }

  function resolveBookPath(bookMeta) {
    if (!bookMeta || typeof bookMeta !== 'object') {
      throw new Error('缺少电子书元数据，无法定位云端路径。');
    }
    if (typeof bookMeta.cloudPath === 'string' && SAFE_CLOUD_PATH_RE.test(bookMeta.cloudPath.trim())) {
      return bookMeta.cloudPath.trim();
    }
    const rawId = String(bookMeta.id || '').trim();
    const safeId = rawId.replace(/[^A-Za-z0-9._-]/g, '_');
    if (!safeId) {
      throw new Error('缺少有效的电子书 ID，无法生成云端路径。');
    }
    const ext = resolveBookExtension(bookMeta);
    return `${BOOKS_DIR}/${safeId}.${ext}`;
  }

  async function normalizeToUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof Blob !== 'undefined' && input instanceof Blob) {
      const buf = await input.arrayBuffer();
      return new Uint8Array(buf);
    }
    throw new Error('电子书文件内容无效，无法上传。');
  }

  function toExactArrayBuffer(uint8) {
    if (uint8.byteOffset === 0 && uint8.byteLength === uint8.buffer.byteLength) {
      return uint8.buffer;
    }
    return uint8.buffer.slice(uint8.byteOffset, uint8.byteOffset + uint8.byteLength);
  }

  class GitHubPrivateRepoSyncAdapter {
    constructor() {
      this.MAX_BOOK_BYTES = MAX_BOOK_BYTES;
      this.config = this._loadConfig();
      this.status = this.isConfigured() ? 'idle' : 'disconnected';
      this.lastError = '';
      this.listeners = new Set();
      this._writeQueue = Promise.resolve();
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
        console.warn('[GroveRead RepoSync] Failed to save config:', e);
      }
    }

    isConfigured() {
      return !!(
        this.config
        && this.config.owner
        && this.config.repo
        && this.config.token
        && this.config.token.trim().length > 0
        && this.config.verifiedPrivate === true
      );
    }

    getConfig() {
      return Object.assign(defaultConfig(), this.config);
    }

    getState() {
      const owner = this.config.owner || '';
      const repo = this.config.repo || '';
      return {
        configured: this.isConfigured(),
        status: this.status,
        lastError: this.lastError,
        owner,
        repo,
        fullName: owner && repo ? `${owner}/${repo}` : '',
        branch: this.config.branch || 'main',
        verifiedPrivate: this.config.verifiedPrivate === true,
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

    _ensureOnline() {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        this.status = 'offline';
        this.lastError = '当前处于离线状态，无法访问 GitHub 私有书库。';
        this._emit();
        throw new Error(this.lastError);
      }
    }

    _ensureCredentials(cfg) {
      const target = cfg || this.config;
      const owner = (target.owner || '').trim();
      const repo = (target.repo || '').trim();
      const token = (target.token || '').trim();
      if (!owner || !repo || !token) {
        throw new Error('请完整填写私有仓库的用户名/仓库名（owner/repo）和访问密钥。');
      }
      if (!VALID_SLUG_RE.test(owner) || !VALID_SLUG_RE.test(repo)) {
        throw new Error('仓库路径格式不正确，仅支持字母、数字、点、短横线与下划线（如 username/my-private-books）。');
      }
      return {
        owner,
        repo,
        branch: (target.branch || 'main').trim() || 'main',
        token
      };
    }

    async _ghRequest(path, options, tokenOverride) {
      if (typeof path !== 'string' || !path.startsWith('/')) {
        throw new Error('非法的 GitHub API 路径。');
      }
      const token = (tokenOverride != null ? tokenOverride : (this.config.token || '')).trim();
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
        throw new Error('网络暂不可用，无法连接 GitHub 私有书库。');
      }

      return res;
    }

    _throwForStatus(res, contextLabel) {
      if (res.status === 401) {
        throw new Error('GitHub 密钥无效或已过期，请核对是否完整复制了该私有仓库的访问密钥。');
      }
      if (res.status === 403) {
        const err = new Error('GitHub 密钥权限不足或触发频率限制，请确认密钥对该私有仓库具备 Contents（读写）权限。');
        err.code = 403;
        throw err;
      }
      if (res.status === 404) {
        const err = new Error(contextLabel === 'repo'
          ? '未找到该仓库，请核对仓库名拼写并确认密钥具备访问该私有仓库的权限。'
          : '私有书库中未找到对应的电子书文件。');
        err.code = 404;
        throw err;
      }
      if (res.status === 409) {
        const err = new Error('私有书库文件版本发生冲突，请稍后重试。');
        err.code = 409;
        throw err;
      }
      if (res.status === 422) {
        const err = new Error('GitHub 拒绝了本次文件提交（可能分支不存在或文件校验失败），请检查分支名称设置。');
        err.code = 422;
        throw err;
      }
      const err = new Error(`GitHub 私有书库请求失败（HTTP ${res.status}），请稍后再试。`);
      err.code = res.status;
      throw err;
    }

    /**
     * MANDATORY SECURITY GATE:
     * Calls GET https://api.github.com/repos/{owner}/{repo} and strictly requires data.private === true.
     */
    async _verifyPrivateRepoWithConfig(cfg, persistOnFail) {
      this._ensureOnline();
      const creds = this._ensureCredentials(cfg);
      const repoPath = `/repos/${encodeURIComponent(creds.owner)}/${encodeURIComponent(creds.repo)}`;
      const res = await this._ghRequest(repoPath, { method: 'GET' }, creds.token);
      if (!res.ok) {
        this._throwForStatus(res, 'repo');
      }

      let data;
      try {
        data = await res.json();
      } catch (err) {
        throw new Error('无法解析 GitHub 仓库信息，已中止操作以保护隐私。');
      }

      if (!data || data.private !== true) {
        if (persistOnFail) {
          this.config.verifiedPrivate = false;
          this._saveConfig();
        }
        this.status = 'error';
        this.lastError = PUBLIC_REPO_BLOCK_MSG;
        this._emit();
        throw new Error(PUBLIC_REPO_BLOCK_MSG);
      }

      return {
        private: true,
        owner: (data.owner && data.owner.login) || creds.owner,
        repo: data.name || creds.repo,
        fullName: data.full_name || `${creds.owner}/${creds.repo}`,
        defaultBranch: data.default_branch || 'main'
      };
    }

    async verifyPrivateRepo() {
      const info = await this._verifyPrivateRepoWithConfig(this.config, true);
      if (!this.config.verifiedPrivate) {
        this.config.verifiedPrivate = true;
        this._saveConfig();
      }
      return info;
    }

    async connect({ owner, repo, token, branch }) {
      const parsed = parseOwnerRepo(owner, repo);
      const cleanToken = (token || '').trim();
      const requestedBranch = (branch || '').trim();

      const candidate = {
        owner: parsed.owner,
        repo: parsed.repo,
        branch: requestedBranch || 'main',
        token: cleanToken
      };

      this.status = 'syncing';
      this.lastError = '';
      this._emit();

      try {
        // Verify private status BEFORE saving any credentials as connected
        const verified = await this._verifyPrivateRepoWithConfig(candidate, false);
        this.config = {
          owner: verified.owner,
          repo: verified.repo,
          branch: requestedBranch || verified.defaultBranch || 'main',
          token: cleanToken,
          verifiedPrivate: true,
          lastSyncedAt: new Date().toISOString()
        };
        this._saveConfig();
        this.status = 'synced';
        this.lastError = '';
        this._emit();
        return verified;
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '连接私有书库失败，请检查配置。';
        this._emit();
        throw err;
      }
    }

    disconnect() {
      this.config = defaultConfig();
      this._saveConfig();
      this.status = 'disconnected';
      this.lastError = '';
      this._emit();
    }

    async _getExistingFileMeta(path) {
      const creds = this._ensureCredentials(this.config);
      const encoded = encodeRepoPath(path);
      const apiPath = `/repos/${encodeURIComponent(creds.owner)}/${encodeURIComponent(creds.repo)}/contents/${encoded}?ref=${encodeURIComponent(creds.branch)}`;
      const res = await this._ghRequest(apiPath, { method: 'GET' });
      if (res.status === 404 || res.status === 409) return null;
      if (!res.ok) {
        this._throwForStatus(res, 'file');
      }
      try {
        return await res.json();
      } catch (e) {
        return null;
      }
    }

    async _downloadBlobBySha(sha) {
      const creds = this._ensureCredentials(this.config);
      const blobPath = `/repos/${encodeURIComponent(creds.owner)}/${encodeURIComponent(creds.repo)}/git/blobs/${encodeURIComponent(sha)}`;
      const res = await this._ghRequest(blobPath, {
        method: 'GET',
        headers: { 'Accept': 'application/vnd.github+json' }
      });
      if (!res.ok) {
        this._throwForStatus(res, 'file');
      }
      const data = await res.json();
      if (!data || typeof data.content !== 'string') {
        throw new Error('无法从私有书库读取电子书二进制内容。');
      }
      const bytes = GroveRead.Crypto.base64ToBytes(data.content);
      return toExactArrayBuffer(bytes);
    }

    uploadBook(bookMeta, arrayBuffer) {
      const task = () => this._uploadBookSerial(bookMeta, arrayBuffer);
      const run = this._writeQueue.then(task, task);
      this._writeQueue = run.catch(() => {});
      return run;
    }

    async _uploadBookSerial(bookMeta, arrayBuffer) {
      if (!this.config || !this.config.owner || !this.config.repo || !this.config.token) {
        throw new Error('尚未配置私有电子书仓库，请先在云同步设置中连接。');
      }
      if (!GroveRead.Crypto) {
        throw new Error('编码模块尚未初始化，请刷新页面后重试。');
      }

      const bytes = await normalizeToUint8Array(arrayBuffer);
      if (bytes.byteLength > MAX_BOOK_BYTES) {
        throw new Error(OVERSIZE_BOOK_MSG);
      }

      const path = resolveBookPath(bookMeta);
      const bookId = String(bookMeta.id || path);

      this.status = 'syncing';
      this.lastError = '';
      this._emit();

      try {
        // Mandatory security gate before every upload
        await this.verifyPrivateRepo();

        const creds = this._ensureCredentials(this.config);
        let existingSha = '';
        try {
          const existing = await this._getExistingFileMeta(path);
          if (existing && typeof existing.sha === 'string') {
            existingSha = existing.sha;
          }
        } catch (err) {
          // If Contents GET returns 403 for >1MB existing file, fall back to directory listing to get SHA
          if (err && err.code === 403) {
            const list = await this.listRemoteBooks();
            const matched = list.find((item) => item.path === path);
            if (matched && matched.sha) existingSha = matched.sha;
          } else {
            throw err;
          }
        }

        const base64Content = GroveRead.Crypto.bytesToBase64(bytes);
        const payload = {
          message: `Sync book ${bookId}`,
          content: base64Content,
          branch: creds.branch
        };
        if (existingSha) {
          payload.sha = existingSha;
        }

        const encoded = encodeRepoPath(path);
        const putPath = `/repos/${encodeURIComponent(creds.owner)}/${encodeURIComponent(creds.repo)}/contents/${encoded}`;
        const res = await this._ghRequest(putPath, {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          this._throwForStatus(res, 'file');
        }

        const result = await res.json();
        const sha = (result && result.content && result.content.sha) || existingSha || '';

        this.config.lastSyncedAt = new Date().toISOString();
        this._saveConfig();
        this.status = 'synced';
        this.lastError = '';
        this._emit();

        return {
          path,
          sha,
          size: bytes.byteLength,
          branch: creds.branch
        };
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '上传电子书到私有书库失败，请稍后重试。';
        this._emit();
        throw err;
      }
    }

    async downloadBook(bookMeta) {
      if (!this.config || !this.config.owner || !this.config.repo || !this.config.token) {
        throw new Error('尚未配置私有电子书仓库，无法下载云端电子书。');
      }
      if (!GroveRead.Crypto) {
        throw new Error('解码模块尚未初始化，请刷新页面后重试。');
      }

      const path = resolveBookPath(bookMeta);
      this.status = 'syncing';
      this.lastError = '';
      this._emit();

      try {
        // Mandatory security gate before download
        await this.verifyPrivateRepo();

        const creds = this._ensureCredentials(this.config);
        const encoded = encodeRepoPath(path);
        const apiPath = `/repos/${encodeURIComponent(creds.owner)}/${encodeURIComponent(creds.repo)}/contents/${encoded}?ref=${encodeURIComponent(creds.branch)}`;

        const res = await this._ghRequest(apiPath, {
          method: 'GET',
          headers: { 'Accept': 'application/vnd.github.raw' }
        });

        let buffer = null;

        if (res.ok) {
          const contentType = ((res.headers && res.headers.get && res.headers.get('content-type')) || '').toLowerCase();
          if (contentType.includes('application/json')) {
            const json = await res.json();
            if (json && typeof json.content === 'string' && json.content.length > 0 && (!json.encoding || json.encoding === 'base64')) {
              buffer = toExactArrayBuffer(GroveRead.Crypto.base64ToBytes(json.content));
            } else if (json && json.sha) {
              buffer = await this._downloadBlobBySha(json.sha);
            } else {
              throw new Error('私有书库返回的文件内容为空，无法下载。');
            }
          } else {
            const rawBuf = await res.arrayBuffer();
            // Handle edge cases where a server/proxy returns GitHub Contents JSON without JSON content-type
            if (rawBuf.byteLength > 0 && !contentType.includes('octet-stream') && !contentType.includes('epub')) {
              const firstByte = new Uint8Array(rawBuf, 0, 1)[0];
              if (firstByte === 0x7b) { // '{'
                try {
                  const maybeJson = JSON.parse(new TextDecoder().decode(rawBuf));
                  if (maybeJson && maybeJson.encoding === 'base64' && typeof maybeJson.content === 'string' && typeof maybeJson.sha === 'string') {
                    buffer = toExactArrayBuffer(GroveRead.Crypto.base64ToBytes(maybeJson.content));
                  } else if (maybeJson && maybeJson.encoding === 'none' && typeof maybeJson.sha === 'string') {
                    buffer = await this._downloadBlobBySha(maybeJson.sha);
                  }
                } catch (e) {
                  // Not a GitHub JSON envelope; keep raw bytes as-is
                }
              }
            }
            if (!buffer) {
              buffer = rawBuf;
            }
          }
        } else if (res.status === 403 || res.status === 415) {
          // Fallback to Git Blob API via SHA (supports files > 1MB even if raw media type isn't accepted)
          let sha = (bookMeta && bookMeta.cloudSha) || '';
          if (!sha) {
            const list = await this.listRemoteBooks();
            const found = list.find((item) => item.path === path);
            if (found && found.sha) sha = found.sha;
          }
          if (!sha) {
            this._throwForStatus(res, 'file');
          }
          buffer = await this._downloadBlobBySha(sha);
        } else {
          this._throwForStatus(res, 'file');
        }

        this.config.lastSyncedAt = new Date().toISOString();
        this._saveConfig();
        this.status = 'synced';
        this.lastError = '';
        this._emit();
        return buffer;
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '从私有书库下载电子书失败，请稍后重试。';
        this._emit();
        throw err;
      }
    }

    async deleteBook(bookMeta) {
      if (!this.config || !this.config.owner || !this.config.repo || !this.config.token) {
        throw new Error('尚未配置私有电子书仓库，无法删除云端文件。');
      }

      const path = resolveBookPath(bookMeta);
      this.status = 'syncing';
      this.lastError = '';
      this._emit();

      try {
        await this.verifyPrivateRepo();

        const creds = this._ensureCredentials(this.config);
        let sha = '';
        try {
          const existing = await this._getExistingFileMeta(path);
          if (!existing) {
            this.status = 'synced';
            this._emit();
            return { deleted: true, alreadyAbsent: true, path };
          }
          sha = existing.sha || '';
        } catch (err) {
          if (err && err.code === 403) {
            const list = await this.listRemoteBooks();
            const found = list.find((item) => item.path === path);
            if (!found) {
              this.status = 'synced';
              this._emit();
              return { deleted: true, alreadyAbsent: true, path };
            }
            sha = found.sha || '';
          } else {
            throw err;
          }
        }

        if (!sha) {
          throw new Error('无法获取云端电子书的文件校验值（SHA），暂时无法删除。');
        }

        const encoded = encodeRepoPath(path);
        const deletePath = `/repos/${encodeURIComponent(creds.owner)}/${encodeURIComponent(creds.repo)}/contents/${encoded}`;
        const res = await this._ghRequest(deletePath, {
          method: 'DELETE',
          body: JSON.stringify({
            message: `Delete book ${bookMeta.id || path}`,
            sha,
            branch: creds.branch
          })
        });
        if (!res.ok && res.status !== 404) {
          this._throwForStatus(res, 'file');
        }

        this.config.lastSyncedAt = new Date().toISOString();
        this._saveConfig();
        this.status = 'synced';
        this.lastError = '';
        this._emit();
        return { deleted: true, path };
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '删除云端电子书失败，请稍后重试。';
        this._emit();
        throw err;
      }
    }

    async listRemoteBooks() {
      if (!this.config || !this.config.owner || !this.config.repo || !this.config.token) {
        throw new Error('尚未配置私有电子书仓库。');
      }

      this.status = 'syncing';
      this.lastError = '';
      this._emit();

      try {
        await this.verifyPrivateRepo();

        const creds = this._ensureCredentials(this.config);
        const listPath = `/repos/${encodeURIComponent(creds.owner)}/${encodeURIComponent(creds.repo)}/contents/${BOOKS_DIR}?ref=${encodeURIComponent(creds.branch)}`;
        const res = await this._ghRequest(listPath, { method: 'GET' });

        let books = [];
        if (res.status === 404 || res.status === 409) {
          books = [];
        } else if (!res.ok) {
          this._throwForStatus(res, 'file');
        } else {
          const data = await res.json();
          if (Array.isArray(data)) {
            books = data
              .filter((item) => item && item.type === 'file')
              .map((item) => ({
                name: item.name,
                path: item.path,
                sha: item.sha,
                size: Number(item.size) || 0
              }));
          }
        }

        this.config.lastSyncedAt = new Date().toISOString();
        this._saveConfig();
        this.status = 'synced';
        this.lastError = '';
        this._emit();
        return books;
      } catch (err) {
        this.status = 'error';
        this.lastError = (err && err.message) || '读取私有书库目录失败，请稍后重试。';
        this._emit();
        throw err;
      }
    }
  }

  GroveRead.RepoSync = new GitHubPrivateRepoSyncAdapter();
})();
