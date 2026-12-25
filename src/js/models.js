(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const MAX_CLOUD_BOOK_BYTES = 20 * 1024 * 1024;

  const WEEKDAYS_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

  const THEMES = {
    paper: {
      id: 'paper',
      name: '米纸',
      bg: '#f7f3ea',
      fg: '#2a352c',
      sub: '#606e62',
      panel: '#fffdf8',
      accent: '#4e805b'
    },
    parchment: {
      id: 'parchment',
      name: '羊皮纸',
      bg: '#efe4cc',
      fg: '#352a1e',
      sub: '#6e5e4b',
      panel: '#f8f0df',
      accent: '#9c6c32'
    },
    bamboo: {
      id: 'bamboo',
      name: '护眼竹绿',
      bg: '#e4efe6',
      fg: '#213528',
      sub: '#526b59',
      panel: '#f1f8f2',
      accent: '#3e7450'
    },
    dusk: {
      id: 'dusk',
      name: '暖昏纸墨',
      bg: '#2d2824',
      fg: '#e2d7c8',
      sub: '#a89c8d',
      panel: '#38322c',
      accent: '#d9a252'
    },
    night: {
      id: 'night',
      name: '星夜深墨',
      bg: '#161d24',
      fg: '#cfd8df',
      sub: '#8394a1',
      panel: '#1e2832',
      accent: '#7cb58c'
    }
  };

  const FONT_FAMILIES = {
    serif: {
      id: 'serif',
      name: '书卷宋体',
      css: '"Songti SC","STSong","Noto Serif SC","SimSun",Georgia,serif'
    },
    sans: {
      id: 'sans',
      name: '清雅黑体',
      css: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",-apple-system,sans-serif'
    },
    kai: {
      id: 'kai',
      name: '楷韵仿宋',
      css: '"Kaiti SC","STKaiti","KaiTi","FangSong",serif'
    },
    system: {
      id: 'system',
      name: '系统默认',
      css: '-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif'
    }
  };

  const HIGHLIGHT_COLORS = {
    ginkgo: {
      id: 'ginkgo',
      name: '银杏黄',
      bg: 'rgba(235, 184, 68, 0.34)',
      border: '#d9a028'
    },
    bamboo: {
      id: 'bamboo',
      name: '竹叶青',
      bg: 'rgba(99, 178, 137, 0.30)',
      border: '#45966c'
    },
    sakura: {
      id: 'sakura',
      name: '樱花绯',
      bg: 'rgba(238, 152, 170, 0.32)',
      border: '#d16c84'
    },
    sky: {
      id: 'sky',
      name: '晴空蓝',
      bg: 'rgba(116, 175, 214, 0.30)',
      border: '#4d8db8'
    }
  };

  const DEFAULT_SETTINGS = {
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

  function pad2(n) {
    const num = Math.floor(Number(n) || 0);
    return num >= 0 && num < 10 ? '0' + num : '' + num;
  }

  function toDateStr(d) {
    const dt = d instanceof Date ? d : new Date(d || Date.now());
    return dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate());
  }

  function parseDateStr(str) {
    const parts = String(str || todayStr()).split('-').map(Number);
    return new Date(parts[0], (parts[1] || 1) - 1, parts[2] || 1, 12, 0, 0, 0);
  }

  function todayStr() {
    return toDateStr(new Date());
  }

  function shiftDate(dateStr, deltaDays) {
    const d = parseDateStr(dateStr);
    d.setDate(d.getDate() + (Number(deltaDays) || 0));
    return toDateStr(d);
  }

  function formatChineseDate(dateStr) {
    const d = parseDateStr(dateStr);
    return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS_CN[d.getDay()]}`;
  }

  function formatFullChineseDate(dateStr) {
    const d = parseDateStr(dateStr);
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS_CN[d.getDay()]}`;
  }

  function getMonthKey(dateStr) {
    return String(dateStr || todayStr()).slice(0, 7);
  }

  function formatMonthCN(monthKey) {
    const parts = String(monthKey || getMonthKey(todayStr())).split('-').map(Number);
    return `${parts[0]}年${parts[1]}月`;
  }

  function formatDurationCN(minutes) {
    const mins = Math.max(0, Math.round(Number(minutes) || 0));
    if (mins < 60) {
      return `${mins} 分钟`;
    }
    const hours = Math.floor(mins / 60);
    const rem = mins % 60;
    return rem === 0 ? `${hours} 小时` : `${hours} 小时 ${rem} 分钟`;
  }

  function formatFileSize(bytes) {
    const b = Math.max(0, Number(bytes) || 0);
    if (b < 1024) return `${Math.round(b)} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(2)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function uuid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  /**
   * Exact FNV-1a 32-bit hash matching GroveDay_Program/src/js/models.js
   */
  function hashString(str) {
    const s = String(str == null ? '' : str);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  // Pure-JS FIPS 180-4 SHA-256 fallback for environments where crypto.subtle is unavailable
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);

  function _rotr(x, n) {
    return (x >>> n) | (x << (32 - n));
  }

  function _sha256FallbackHex(bytes) {
    const len = bytes.length;
    const totalLen = ((len + 9 + 63) >> 6) << 6;
    const padded = new Uint8Array(totalLen);
    padded.set(bytes);
    padded[len] = 0x80;

    const view = new DataView(padded.buffer);
    const bitLenHi = Math.floor(len / 0x20000000);
    const bitLenLo = (len << 3) >>> 0;
    view.setUint32(totalLen - 8, bitLenHi, false);
    view.setUint32(totalLen - 4, bitLenLo, false);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;

    const w = new Uint32Array(64);

    for (let offset = 0; offset < totalLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        w[i] = view.getUint32(offset + i * 4, false);
      }
      for (let i = 16; i < 64; i++) {
        const s0 = _rotr(w[i - 15], 7) ^ _rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = _rotr(w[i - 2], 17) ^ _rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }

      let a = h0;
      let b = h1;
      let c = h2;
      let d = h3;
      let e = h4;
      let f = h5;
      let g = h6;
      let h = h7;

      for (let i = 0; i < 64; i++) {
        const S1 = _rotr(e, 6) ^ _rotr(e, 11) ^ _rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = _rotr(a, 2) ^ _rotr(a, 13) ^ _rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;

        h = g;
        g = f;
        f = e;
        e = (d + temp1) >>> 0;
        d = c;
        c = b;
        b = a;
        a = (temp1 + temp2) >>> 0;
      }

      h0 = (h0 + a) >>> 0;
      h1 = (h1 + b) >>> 0;
      h2 = (h2 + c) >>> 0;
      h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0;
      h5 = (h5 + f) >>> 0;
      h6 = (h6 + g) >>> 0;
      h7 = (h7 + h) >>> 0;
    }

    const parts = [h0, h1, h2, h3, h4, h5, h6, h7];
    let hex = '';
    for (let i = 0; i < 8; i++) {
      hex += ('00000000' + (parts[i] >>> 0).toString(16)).slice(-8);
    }
    return hex;
  }

  function _toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof input === 'string') {
      if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(input);
      }
      const arr = new Uint8Array(input.length);
      for (let i = 0; i < input.length; i++) arr[i] = input.charCodeAt(i) & 0xff;
      return arr;
    }
    return new Uint8Array(0);
  }

  async function sha256Hex(arrayBuffer) {
    const bytes = _toUint8Array(arrayBuffer);
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      try {
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const out = new Uint8Array(digest);
        let hex = '';
        for (let i = 0; i < out.length; i++) {
          hex += (out[i] < 16 ? '0' : '') + out[i].toString(16);
        }
        return hex;
      } catch (e) {
        // Fallback to pure-JS implementation below
      }
    }
    return _sha256FallbackHex(bytes);
  }

  /**
   * Exact GroveDay growth level formula for duration/minute reading habit.
   * Matches GroveDay_Program/src/js/models.js computeGrowthLevel().
   */
  function computeGroveDayGrowthLevel(minutes, threshold) {
    const thresh = Math.max(Number(threshold) || 20, 0.5);
    const mins = Number(minutes) || 0;
    if (mins < thresh) return 0;
    const ratio = Math.max(1, mins / thresh);
    const level = 1.0 + Math.log(ratio) * 0.77;
    return +Math.min(2.3, Math.max(1.0, level)).toFixed(2);
  }

  /**
   * Builds an exact schemaVersion 1 GroveDay reading entry.
   * Wire-compatible with GroveDay_Program/src/js/models.js createEntry().
   */
  function buildGroveDayReadingEntry(opts) {
    const { date, minutes, note, existingEntry, habit } = opts || {};
    const d = date || todayStr();
    const threshold = Math.max(Number(habit && habit.threshold) || 20, 0.5);
    const val = Math.max(0, Number(minutes) || 0);
    const status = val >= threshold ? 'completed' : 'sprout';
    const species = (habit && habit.species) || 'ginkgo';
    const id = `${d}__reading`;
    const growthLevel = computeGroveDayGrowthLevel(val, threshold);
    const now = new Date().toISOString();
    const resolvedNote = note !== undefined
      ? String(note == null ? '' : note).trim()
      : String((existingEntry && existingEntry.note) || '').trim();

    return {
      id,
      date: d,
      habitId: 'reading',
      status,
      value: val,
      subTag: null,
      note: resolvedNote,
      speciesSnapshot: species,
      habitNameSnapshot: (habit && habit.name) || '阅读',
      unitSnapshot: (habit && habit.unit) || '分钟',
      thresholdSnapshot: threshold,
      growthLevel,
      seed: hashString(`${id}:${species}`),
      createdAt: (existingEntry && existingEntry.createdAt) || now,
      updatedAt: now
    };
  }

  GroveRead.Models = {
    MAX_CLOUD_BOOK_BYTES,
    WEEKDAYS_CN,
    THEMES,
    FONT_FAMILIES,
    HIGHLIGHT_COLORS,
    DEFAULT_SETTINGS,
    pad2,
    toDateStr,
    parseDateStr,
    todayStr,
    shiftDate,
    formatChineseDate,
    formatFullChineseDate,
    getMonthKey,
    formatMonthCN,
    formatDurationCN,
    formatFileSize,
    uuid,
    hashString,
    sha256Hex,
    computeGroveDayGrowthLevel,
    buildGroveDayReadingEntry
  };
})();
