(function (global) {
  'use strict';

  var GroveRead = global.GroveRead = global.GroveRead || {};

  function detectFormat(fileName) {
    if (!fileName || typeof fileName !== 'string') return null;
    var clean = fileName.trim().toLowerCase();
    if (/\.epub$/.test(clean)) return 'epub';
    if (/\.txt$/.test(clean)) return 'txt';
    if (/\.(?:md|markdown)$/.test(clean)) return 'md';
    return null;
  }

  function normalizeArrayBuffer(input) {
    if (input instanceof ArrayBuffer) {
      return input;
    }
    if (ArrayBuffer.isView(input)) {
      return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
    }
    throw new TypeError('BookEngine 需要 ArrayBuffer 或 Uint8Array 电子书数据。');
  }

  function stripExtension(fileName) {
    if (!fileName) return '未命名书籍';
    return String(fileName).replace(/\.[^.\/\\]+$/, '').trim() || '未命名书籍';
  }

  function computeBookId(arrayBuffer) {
    if (GroveRead.Models && typeof GroveRead.Models.sha256Hex === 'function') {
      return GroveRead.Models.sha256Hex(arrayBuffer);
    }
    // Defensive fallback if Models.sha256Hex is not yet loaded in standalone test
    if (global.crypto && global.crypto.subtle && typeof global.crypto.subtle.digest === 'function') {
      return global.crypto.subtle.digest('SHA-256', arrayBuffer).then(function (hashBuf) {
        var bytes = new Uint8Array(hashBuf);
        var hex = '';
        for (var i = 0; i < bytes.length; i++) {
          hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
        }
        return hex;
      });
    }
    // Deterministic FNV-1a 64-bit-like fallback
    var bytes = new Uint8Array(arrayBuffer);
    var h1 = 2166136261 >>> 0;
    var h2 = 33554467 >>> 0;
    for (var i = 0; i < bytes.length; i++) {
      h1 ^= bytes[i];
      h1 = Math.imul(h1, 16777619) >>> 0;
      h2 ^= bytes[i];
      h2 = Math.imul(h2, 16777619) >>> 0;
    }
    return Promise.resolve(
      ('00000000' + h1.toString(16)).slice(-8) +
      ('00000000' + h2.toString(16)).slice(-8) +
      bytes.length.toString(16)
    );
  }

  function parseByFormat(format, arrayBuffer, fileName, options) {
    if (format === 'epub') {
      if (!GroveRead.EpubParser || typeof GroveRead.EpubParser.parse !== 'function') {
        return Promise.reject(new Error('缺少 EPUB 解析器（EpubParser）。'));
      }
      return GroveRead.EpubParser.parse(arrayBuffer, fileName, options);
    }
    if (format === 'txt') {
      if (!GroveRead.TxtParser || typeof GroveRead.TxtParser.parseTxt !== 'function') {
        return Promise.reject(new Error('缺少 TXT 解析器（TxtParser）。'));
      }
      return Promise.resolve().then(function () {
        return GroveRead.TxtParser.parseTxt(arrayBuffer, fileName);
      });
    }
    if (format === 'md') {
      if (!GroveRead.TxtParser || typeof GroveRead.TxtParser.parseMarkdown !== 'function') {
        return Promise.reject(new Error('缺少 Markdown 解析器（TxtParser）。'));
      }
      return Promise.resolve().then(function () {
        return GroveRead.TxtParser.parseMarkdown(arrayBuffer, fileName);
      });
    }
    return Promise.reject(new Error('不支持的文件格式，仅支持 EPUB、TXT 与 Markdown (.md) 电子书。'));
  }

  function createSession(bookId, parsedMeta, sessionData, overrides) {
    var ov = overrides || {};
    var format = sessionData.format;
    var title = ov.title || sessionData.title || parsedMeta.title || '未命名书籍';
    var author = ov.author || sessionData.author || parsedMeta.author || '未知作者';
    var toc = Array.isArray(sessionData.toc) ? sessionData.toc : [];
    var chapterCharCounts = Array.isArray(sessionData.chapterCharCounts)
      ? sessionData.chapterCharCounts.slice()
      : [];
    var totalChars = typeof sessionData.totalChars === 'number'
      ? sessionData.totalChars
      : (parsedMeta.totalChars || 0);

    var chapterTitleMap = Object.create(null);
    for (var t = 0; t < toc.length; t++) {
      var ci = toc[t].chapterIndex;
      if (typeof ci === 'number' && !chapterTitleMap[ci]) {
        chapterTitleMap[ci] = toc[t].title;
      }
    }

    function getChapterCount() {
      return sessionData.getChapterCount();
    }

    function getChapter(index) {
      return sessionData.getChapter(index);
    }

    function resolveInternalLink(currentChapterIndex, href) {
      if (typeof sessionData.resolveInternalLink === 'function') {
        return sessionData.resolveInternalLink(currentChapterIndex, href);
      }
      return null;
    }

    function computeBookPercent(chapterIndex, chapterRatio) {
      var count = getChapterCount();
      if (count <= 0) return 0;
      var idx = Math.max(0, Math.min(count - 1, parseInt(chapterIndex, 10) || 0));
      var ratio = Math.max(0, Math.min(1, Number(chapterRatio) || 0));

      if (totalChars > 0 && chapterCharCounts.length === count) {
        var before = 0;
        for (var i = 0; i < idx; i++) {
          before += chapterCharCounts[i] || 0;
        }
        var currentChars = chapterCharCounts[idx] || 0;
        var pct = ((before + currentChars * ratio) / totalChars) * 100;
        return Math.max(0, Math.min(100, +pct.toFixed(1)));
      }

      var fallbackPct = ((idx + ratio) / count) * 100;
      return Math.max(0, Math.min(100, +fallbackPct.toFixed(1)));
    }

    function searchAll(query, maxResults) {
      var needle = String(query || '').trim();
      var limit = typeof maxResults === 'number' && maxResults > 0 ? maxResults : 60;
      if (!needle) return Promise.resolve([]);

      var lowerNeedle = needle.toLowerCase();
      var chapterCount = getChapterCount();
      var results = [];

      function getPlainForSearch(idx) {
        if (typeof sessionData.getChapterPlainText === 'function') {
          return sessionData.getChapterPlainText(idx).then(function (plain) {
            return {
              title: chapterTitleMap[idx] || ('第 ' + (idx + 1) + ' 章'),
              plainText: plain || ''
            };
          });
        }
        return getChapter(idx).then(function (ch) {
          return {
            title: (ch && ch.title) || chapterTitleMap[idx] || ('第 ' + (idx + 1) + ' 章'),
            plainText: (ch && ch.plainText) || ''
          };
        });
      }

      var chain = Promise.resolve();
      for (var c = 0; c < chapterCount; c++) {
        (function (chIdx) {
          chain = chain.then(function () {
            if (results.length >= limit) return;
            return getPlainForSearch(chIdx).then(function (info) {
              var text = info.plainText;
              if (!text) return;
              var lowerText = text.toLowerCase();
              var pos = 0;
              while (results.length < limit) {
                var found = lowerText.indexOf(lowerNeedle, pos);
                if (found < 0) break;

                var startCtx = Math.max(0, found - 24);
                var endCtx = Math.min(text.length, found + needle.length + 36);
                var prefix = (startCtx > 0 ? '…' : '') + text.slice(startCtx, found).replace(/\n+/g, ' ');
                var matchText = text.slice(found, found + needle.length);
                var suffix = text.slice(found + needle.length, endCtx).replace(/\n+/g, ' ') + (endCtx < text.length ? '…' : '');

                results.push({
                  chapterIndex: chIdx,
                  chapterTitle: info.title,
                  offset: found,
                  charOffset: found,
                  length: needle.length,
                  matchText: matchText,
                  prefix: prefix,
                  suffix: suffix,
                  snippet: prefix + matchText + suffix
                });

                pos = found + Math.max(1, needle.length);
              }
            });
          });
        })(c);
      }

      return chain.then(function () {
        return results;
      });
    }

    function dispose() {
      if (typeof sessionData.dispose === 'function') {
        sessionData.dispose();
      }
    }

    return {
      bookId: bookId,
      format: format,
      title: title,
      author: author,
      toc: toc,
      chapterCharCounts: chapterCharCounts,
      totalChars: totalChars,
      getChapterCount: getChapterCount,
      getChapter: getChapter,
      resolveInternalLink: resolveInternalLink,
      computeBookPercent: computeBookPercent,
      searchAll: searchAll,
      dispose: dispose
    };
  }

  function importBookBuffer(arrayBuffer, fileName) {
    var format = detectFormat(fileName);
    if (!format) {
      return Promise.reject(new Error('不支持的文件格式，仅支持 EPUB、TXT 与 Markdown (.md) 电子书。'));
    }

    var buffer;
    try {
      buffer = normalizeArrayBuffer(arrayBuffer);
    } catch (err) {
      return Promise.reject(err);
    }

    return Promise.all([
      computeBookId(buffer),
      parseByFormat(format, buffer, fileName, { skipCover: false })
    ]).then(function (results) {
      var bookId = results[0];
      var parsed = results[1];
      var parsedMeta = parsed.meta || {};
      var session = createSession(bookId, parsedMeta, parsed.sessionData);
      var now = new Date().toISOString();

      var meta = {
        id: bookId,
        title: parsedMeta.title || stripExtension(fileName),
        author: parsedMeta.author || '未知作者',
        format: format,
        fileName: fileName,
        fileSize: buffer.byteLength,
        coverDataUrl: parsedMeta.coverDataUrl || '',
        chapterCount: session.getChapterCount(),
        totalChars: parsedMeta.totalChars || 0,
        language: parsedMeta.language || '',
        addedAt: now,
        lastOpenedAt: null,
        updatedAt: now,
        localCached: true,
        cloudPath: null,
        cloudSyncedAt: null,
        progress: {
          chapterIndex: 0,
          ratio: 0,
          pageIndex: 0,
          charOffset: 0,
          excerpt: '',
          percent: 0,
          updatedAt: now
        }
      };

      return {
        meta: meta,
        session: session
      };
    });
  }

  function openBook(bookMeta, arrayBuffer) {
    var fileName = (bookMeta && bookMeta.fileName) || '';
    var format = (bookMeta && bookMeta.format) || detectFormat(fileName);
    if (!format) {
      return Promise.reject(new Error('无法识别书籍格式，请确认文件扩展名为 .epub、.txt 或 .md。'));
    }

    var buffer;
    try {
      buffer = normalizeArrayBuffer(arrayBuffer);
    } catch (err) {
      return Promise.reject(err);
    }

    var bookIdPromise = bookMeta && bookMeta.id
      ? Promise.resolve(bookMeta.id)
      : computeBookId(buffer);

    return Promise.all([
      bookIdPromise,
      parseByFormat(format, buffer, fileName, { skipCover: true })
    ]).then(function (results) {
      var bookId = results[0];
      var parsed = results[1];
      return createSession(bookId, parsed.meta || {}, parsed.sessionData, {
        title: bookMeta && bookMeta.title,
        author: bookMeta && bookMeta.author
      });
    });
  }

  GroveRead.BookEngine = {
    detectFormat: detectFormat,
    importBookBuffer: importBookBuffer,
    openBook: openBook
  };
})(typeof window !== 'undefined' ? window : globalThis);
