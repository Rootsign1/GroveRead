(function (global) {
  'use strict';

  var GroveRead = global.GroveRead = global.GroveRead || {};

  var CHUNK_TARGET_CHARS = 4000;

  var TXT_HEADING_RE = /^\s*(第[零一二三四五六七八九十百千万两〇0-9]+[章节回卷部篇集].{0,40}|[序引楔尾后番](?:言|子|声|记|外|章).*|前言.*|后记.*|Chapter\s+[0-9IVXLC]+.*|CHAPTER\s+[0-9IVXLC]+.*|Part\s+[0-9IVXLC]+.*|PART\s+[0-9IVXLC]+.*)$/;

  function toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    throw new TypeError('TxtParser expects an ArrayBuffer or Uint8Array');
  }

  function stripExtension(fileName) {
    if (!fileName) return '未命名书籍';
    return String(fileName).replace(/\.[^.\/\\]+$/, '').trim() || '未命名书籍';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stripBom(text) {
    if (text && text.charCodeAt(0) === 0xfeff) {
      return text.slice(1);
    }
    return text || '';
  }

  function normalizeNewlines(text) {
    return stripBom(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  }

  /**
   * Smart encoding detector for UTF-8 (with/without BOM), UTF-16LE/BE (BOM),
   * and GB18030/GBK/GB2312 Chinese TXT files.
   */
  function decodeText(arrayBuffer) {
    var bytes = toUint8Array(arrayBuffer);
    if (bytes.length === 0) return '';

    // 1. UTF-8 BOM (EF BB BF)
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return stripBom(new TextDecoder('utf-8').decode(bytes.subarray(3)));
    }

    // 2. UTF-16LE BOM (FF FE)
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return stripBom(new TextDecoder('utf-16le').decode(bytes));
    }

    // 3. UTF-16BE BOM (FE FF)
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return stripBom(new TextDecoder('utf-16be').decode(bytes));
    }

    // 4. Strict UTF-8 without BOM
    try {
      return stripBom(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (eUtf8) {
      // 5. Fallback to GB18030 (superset of GBK and GB2312)
      try {
        return stripBom(new TextDecoder('gb18030').decode(bytes));
      } catch (eGb18030) {
        try {
          return stripBom(new TextDecoder('gbk').decode(bytes));
        } catch (eGbk) {
          // 6. Final forgiving UTF-8 fallback
          return stripBom(new TextDecoder('utf-8', { fatal: false }).decode(bytes));
        }
      }
    }
  }

  function isTxtChapterHeading(line) {
    var trimmed = String(line || '').trim();
    if (!trimmed || trimmed.length > 60) return false;
    // Exclude normal prose sentences ending in sentence punctuation
    if (/[，；,;。]$/.test(trimmed)) return false;
    if (!TXT_HEADING_RE.test(trimmed)) return false;

    // Extra guard for short Chinese preface/epilogue markers like "序言..."
    if (/^[序引楔尾后番前言后记]/.test(trimmed) && !/^第/.test(trimmed)) {
      if (trimmed.length > 36 || trimmed.indexOf('。') >= 0) {
        return false;
      }
    }
    return true;
  }

  function detectAuthorFromLines(lines) {
    var limit = Math.min(lines.length, 12);
    for (var i = 0; i < limit; i++) {
      var line = lines[i].trim();
      var m = line.match(/^(?:作者|著|Author)\s*[：:]\s*(.{1,28})$/i);
      if (m && m[1]) {
        return m[1].trim();
      }
    }
    return '未知作者';
  }

  function splitByCharTarget(text, defaultTitle) {
    var paragraphs = text
      .split(/\n+/)
      .map(function (p) { return p.replace(/^[\s\u3000]+|[\s\u3000]+$/g, ''); })
      .filter(Boolean);

    if (paragraphs.length === 0) {
      return [{ title: defaultTitle || '正文', paragraphs: [] }];
    }

    var totalLen = 0;
    for (var i = 0; i < paragraphs.length; i++) {
      totalLen += paragraphs[i].length;
    }

    if (totalLen <= CHUNK_TARGET_CHARS * 1.25) {
      return [{ title: defaultTitle || '正文', paragraphs: paragraphs }];
    }

    var chunks = [];
    var currentParas = [];
    var currentLen = 0;

    for (var j = 0; j < paragraphs.length; j++) {
      var para = paragraphs[j];
      if (currentLen >= CHUNK_TARGET_CHARS && currentParas.length > 0) {
        chunks.push({
          title: '第 ' + (chunks.length + 1) + ' 部分',
          paragraphs: currentParas
        });
        currentParas = [];
        currentLen = 0;
      }
      currentParas.push(para);
      currentLen += para.length + 1;
    }

    if (currentParas.length > 0) {
      chunks.push({
        title: '第 ' + (chunks.length + 1) + ' 部分',
        paragraphs: currentParas
      });
    }

    return chunks;
  }

  function buildTxtChapterObject(index, title, paragraphs) {
    var htmlParts = ['<h2>' + escapeHtml(title) + '</h2>'];
    var textParts = [title];

    for (var i = 0; i < paragraphs.length; i++) {
      var para = paragraphs[i];
      if (!para) continue;
      htmlParts.push('<p>' + escapeHtml(para) + '</p>');
      textParts.push(para);
    }

    var plainText = textParts.join('\n').trim();
    return {
      index: index,
      title: title,
      html: htmlParts.join('\n'),
      plainText: plainText,
      charCount: plainText.length,
      href: 'chapter-' + index
    };
  }

  function buildSessionResult(format, title, author, chapters, language) {
    var toc = [];
    var chapterCharCounts = [];
    var totalChars = 0;

    for (var i = 0; i < chapters.length; i++) {
      var ch = chapters[i];
      toc.push({
        title: ch.title,
        href: ch.href || ('chapter-' + i),
        chapterIndex: i,
        fragment: '',
        level: ch.level || 0
      });
      chapterCharCounts.push(ch.charCount);
      totalChars += ch.charCount;
    }

    // Build slug map for Markdown/TXT anchor links
    var anchorMap = Object.create(null);
    for (var k = 0; k < chapters.length; k++) {
      if (chapters[k].anchors) {
        for (var a = 0; a < chapters[k].anchors.length; a++) {
          var anchorId = chapters[k].anchors[a];
          if (!anchorMap[anchorId]) {
            anchorMap[anchorId] = k;
          }
        }
      }
    }

    return {
      meta: {
        title: title,
        author: author,
        language: language || '',
        description: '',
        coverDataUrl: '',
        chapterCount: chapters.length,
        totalChars: totalChars
      },
      sessionData: {
        format: format,
        title: title,
        author: author,
        toc: toc,
        chapterCharCounts: chapterCharCounts,
        totalChars: totalChars,
        getChapterCount: function () { return chapters.length; },
        getChapter: function (index) {
          var idx = Math.max(0, Math.min(chapters.length - 1, parseInt(index, 10) || 0));
          return Promise.resolve(chapters[idx]);
        },
        getChapterPlainText: function (index) {
          var idx = parseInt(index, 10);
          if (idx < 0 || idx >= chapters.length) return Promise.resolve('');
          return Promise.resolve(chapters[idx].plainText || '');
        },
        resolveInternalLink: function (currentChapterIndex, href) {
          if (!href) return null;
          var raw = String(href).trim();
          if (raw.charAt(0) === '#') {
            var frag = raw.slice(1);
            if (typeof anchorMap[frag] === 'number') {
              return { chapterIndex: anchorMap[frag], fragment: frag };
            }
            return {
              chapterIndex: Math.max(0, Math.min(chapters.length - 1, parseInt(currentChapterIndex, 10) || 0)),
              fragment: frag
            };
          }
          return null;
        },
        dispose: function () {}
      }
    };
  }

  function parseTxt(arrayBuffer, fileName) {
    var text = normalizeNewlines(decodeText(arrayBuffer));
    var title = stripExtension(fileName);
    var lines = text.split('\n');
    var author = detectAuthorFromLines(lines);

    var headingIndices = [];
    for (var i = 0; i < lines.length; i++) {
      if (isTxtChapterHeading(lines[i])) {
        headingIndices.push(i);
      }
    }

    var rawChapters = [];

    if (headingIndices.length >= 2) {
      // Preserve non-empty opening preface before first heading
      var prefaceParas = [];
      for (var p = 0; p < headingIndices[0]; p++) {
        var cleanedPre = lines[p].replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
        if (cleanedPre) prefaceParas.push(cleanedPre);
      }
      if (prefaceParas.length > 0) {
        rawChapters.push({
          title: '引言',
          paragraphs: prefaceParas
        });
      }

      for (var h = 0; h < headingIndices.length; h++) {
        var startLine = headingIndices[h];
        var endLine = h + 1 < headingIndices.length ? headingIndices[h + 1] : lines.length;
        var chapterTitle = lines[startLine].trim();
        var paras = [];
        for (var l = startLine + 1; l < endLine; l++) {
          var cleaned = lines[l].replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
          if (cleaned) paras.push(cleaned);
        }
        rawChapters.push({
          title: chapterTitle,
          paragraphs: paras
        });
      }
    } else {
      rawChapters = splitByCharTarget(text, title);
    }

    var chapters = rawChapters.map(function (rc, idx) {
      return buildTxtChapterObject(idx, rc.title, rc.paragraphs);
    });

    var hasChinese = /[\u4e00-\u9fff]/.test(text.slice(0, 2000));
    return buildSessionResult('txt', title, author, chapters, hasChinese ? 'zh' : 'en');
  }

  // ---------------- Markdown Parser ----------------

  function slugifyHeading(text) {
    return String(text || '')
      .trim()
      .toLowerCase()
      .replace(/[^\w\u4e00-\u9fff\s-]/g, '')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-') || 'section';
  }

  function isSafeMdUrl(url) {
    var cleaned = String(url || '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
    return /^(?:https?:|mailto:|#)/.test(cleaned);
  }

  function renderMdInline(rawText) {
    var escaped = escapeHtml(rawText);

    // 1. Protect inline code spans (`...`) with placeholders
    var codeSpans = [];
    escaped = escaped.replace(/`([^`]+)`/g, function (_, code) {
      var token = '\u0000CODE' + codeSpans.length + '\u0000';
      codeSpans.push('<code>' + code + '</code>');
      return token;
    });

    // 2a. Markdown images ![alt](url) (privacy/offline safe: show alt caption without remote tracking fetch)
    escaped = escaped.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (_, alt) {
      return alt ? '<span class="md-img-alt">[图片：' + alt + ']</span>' : '';
    });

    // 2b. Markdown links [label](url)
    escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, function (_, label, rawUrl) {
      var unescapedUrl = rawUrl.replace(/&amp;/g, '&');
      if (!isSafeMdUrl(unescapedUrl)) {
        return label;
      }
      if (unescapedUrl.charAt(0) === '#') {
        return '<a href="#epub-link" data-epub-href="' + escapeHtml(unescapedUrl) + '">' + label + '</a>';
      }
      return '<a href="' + escapeHtml(unescapedUrl) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
    });

    // 3. Bold + italic ***text***
    escaped = escaped.replace(/\*\*\*([^\s*](?:[^*]*[^\s*])?)\*\*\*/g, '<strong><em>$1</em></strong>');

    // 4. Bold **text** or __text__
    escaped = escaped.replace(/\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/(^|[^A-Za-z0-9_])__([^\s_](?:[\s\S]*?[^\s_])?)__(?=$|[^A-Za-z0-9_])/g, '$1<strong>$2</strong>');

    // 5. Italic *text* or _text_ (avoid matching snake_case identifiers)
    escaped = escaped.replace(/(^|[^*])\*([^\s*](?:[^*]*[^\s*])?)\*(?!\*)/g, '$1<em>$2</em>');
    escaped = escaped.replace(/(^|[^A-Za-z0-9_])_([^\s_](?:[^_]*[^\s_])?)_(?=$|[^A-Za-z0-9_])/g, '$1<em>$2</em>');

    // 6. Strikethrough ~~text~~
    escaped = escaped.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    // 7. Restore inline code spans
    escaped = escaped.replace(/\u0000CODE(\d+)\u0000/g, function (_, idx) {
      return codeSpans[parseInt(idx, 10)] || '';
    });

    return escaped;
  }

  function stripHtmlToPlainText(html) {
    return String(html || '')
      .replace(/<\/?(?:p|h[1-6]|li|blockquote|pre|tr|hr|br)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function renderMarkdownBlock(mdText) {
    var lines = mdText.split('\n');
    var html = [];
    var anchors = [];
    var i = 0;

    function isHrLine(line) {
      return /^\s*(?:[-*_]\s*){3,}$/.test(line);
    }

    function isHeadingLine(line) {
      return /^\s*(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    }

    function isFenceLine(line) {
      return /^\s*(```+|~~~+)\s*([A-Za-z0-9_-]*)\s*$/.exec(line);
    }

    function isUlLine(line) {
      return /^\s*[-*+]\s+(.+)$/.exec(line);
    }

    function isOlLine(line) {
      return /^\s*\d+[.)]\s+(.+)$/.exec(line);
    }

    function isBlockquoteLine(line) {
      return /^\s*>\s?(.*)$/.exec(line);
    }

    function isTableDivider(line) {
      return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
    }

    function splitTableCells(line) {
      var trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
      return trimmed.split('|').map(function (c) { return c.trim(); });
    }

    while (i < lines.length) {
      var line = lines[i];

      if (!line.trim()) {
        i++;
        continue;
      }

      // Fenced code block
      var fence = isFenceLine(line);
      if (fence) {
        var fenceChar = fence[1].charAt(0);
        var fenceLen = fence[1].length;
        var lang = fence[2] || '';
        var codeLines = [];
        i++;
        while (i < lines.length) {
          var closeRe = new RegExp('^\\s*' + (fenceChar === '`' ? '`' : '~') + '{' + fenceLen + ',}\\s*$');
          if (closeRe.test(lines[i])) {
            i++;
            break;
          }
          codeLines.push(lines[i]);
          i++;
        }
        var cls = lang ? ' class="language-' + escapeHtml(lang) + '"' : '';
        html.push('<pre><code' + cls + '>' + escapeHtml(codeLines.join('\n')) + '</code></pre>');
        continue;
      }

      // Heading
      var heading = isHeadingLine(line);
      if (heading) {
        var level = heading[1].length;
        var hText = heading[2].trim();
        var slug = slugifyHeading(hText);
        anchors.push(slug);
        html.push('<h' + level + ' id="' + escapeHtml(slug) + '">' + renderMdInline(hText) + '</h' + level + '>');
        i++;
        continue;
      }

      // Horizontal rule
      if (isHrLine(line)) {
        html.push('<hr>');
        i++;
        continue;
      }

      // Blockquote
      if (isBlockquoteLine(line)) {
        var qLines = [];
        while (i < lines.length) {
          var qm = isBlockquoteLine(lines[i]);
          if (!qm) break;
          qLines.push(qm[1]);
          i++;
        }
        var qParas = qLines.join('\n').split(/\n{2,}/).filter(function (s) { return s.trim(); });
        var qHtml = qParas.map(function (qp) {
          return '<p>' + renderMdInline(qp.replace(/\n/g, ' ').trim()) + '</p>';
        }).join('');
        html.push('<blockquote>' + (qHtml || '<p></p>') + '</blockquote>');
        continue;
      }

      // Unordered list
      if (isUlLine(line)) {
        var ulItems = [];
        while (i < lines.length) {
          var um = isUlLine(lines[i]);
          if (!um) break;
          ulItems.push('<li>' + renderMdInline(um[1].trim()) + '</li>');
          i++;
        }
        html.push('<ul>' + ulItems.join('') + '</ul>');
        continue;
      }

      // Ordered list
      if (isOlLine(line)) {
        var olItems = [];
        while (i < lines.length) {
          var om = isOlLine(lines[i]);
          if (!om) break;
          olItems.push('<li>' + renderMdInline(om[1].trim()) + '</li>');
          i++;
        }
        html.push('<ol>' + olItems.join('') + '</ol>');
        continue;
      }

      // Markdown table
      if (line.indexOf('|') >= 0 && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
        var headers = splitTableCells(line);
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].trim() && lines[i].indexOf('|') >= 0) {
          rows.push(splitTableCells(lines[i]));
          i++;
        }
        var thead = '<thead><tr>' + headers.map(function (h) {
          return '<th>' + renderMdInline(h) + '</th>';
        }).join('') + '</tr></thead>';
        var tbody = '<tbody>' + rows.map(function (r) {
          return '<tr>' + r.map(function (c) {
            return '<td>' + renderMdInline(c) + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody>';
        html.push('<table>' + thead + tbody + '</table>');
        continue;
      }

      // Paragraph (accumulate consecutive plain lines)
      var paraLines = [];
      while (i < lines.length) {
        var cur = lines[i];
        if (
          !cur.trim() ||
          isFenceLine(cur) ||
          isHeadingLine(cur) ||
          isHrLine(cur) ||
          isBlockquoteLine(cur) ||
          isUlLine(cur) ||
          isOlLine(cur)
        ) {
          break;
        }
        paraLines.push(cur);
        i++;
      }

      var paraHtml = paraLines.map(function (pl, idx) {
        var hardBreak = /\s{2,}$/.test(pl);
        var rendered = renderMdInline(pl.trim());
        return hardBreak && idx < paraLines.length - 1 ? rendered + '<br>' : rendered;
      }).join(' ');
      html.push('<p>' + paraHtml + '</p>');
    }

    var renderedHtml = html.join('\n');
    var plainText = stripHtmlToPlainText(renderedHtml);
    return {
      html: renderedHtml,
      plainText: plainText,
      charCount: plainText.length,
      anchors: anchors
    };
  }

  function splitMarkdownSections(text, fallbackTitle) {
    var lines = text.split('\n');
    var inFence = false;
    var fenceChar = '';
    var fenceLen = 0;
    var headings = [];

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var fm = /^\s*(```+|~~~+)/.exec(line);
      if (fm) {
        if (!inFence) {
          inFence = true;
          fenceChar = fm[1].charAt(0);
          fenceLen = fm[1].length;
        } else if (fm[1].charAt(0) === fenceChar && fm[1].length >= fenceLen) {
          inFence = false;
        }
        continue;
      }
      if (inFence) continue;

      var hm = /^\s*(#{1,2})\s+(.+?)\s*#*\s*$/.exec(line);
      if (hm) {
        headings.push({
          lineIndex: i,
          depth: hm[1].length,
          title: hm[2].trim()
        });
      }
    }

    var bookTitle = fallbackTitle;
    for (var h = 0; h < headings.length; h++) {
      if (headings[h].depth === 1) {
        bookTitle = headings[h].title;
        break;
      }
    }

    var sections = [];

    if (headings.length >= 2) {
      // Preserve non-empty content before first heading
      var leadText = lines.slice(0, headings[0].lineIndex).join('\n').trim();
      if (leadText) {
        sections.push({
          title: '引言',
          level: 0,
          markdown: leadText
        });
      }

      var hasMultipleH1 = headings.filter(function (x) { return x.depth === 1; }).length >= 2;

      for (var k = 0; k < headings.length; k++) {
        var curH = headings[k];
        var nextLine = k + 1 < headings.length ? headings[k + 1].lineIndex : lines.length;
        var bodyLines = lines.slice(curH.lineIndex + 1, nextLine);
        var bodyHasContent = bodyLines.some(function (l) { return l.trim().length > 0; });

        // Skip empty top-level document title immediately followed by first ## chapter
        if (k === 0 && curH.depth === 1 && !hasMultipleH1 && !bodyHasContent && headings.length > 1) {
          continue;
        }

        sections.push({
          title: curH.title,
          level: hasMultipleH1 ? (curH.depth - 1) : 0,
          markdown: lines.slice(curH.lineIndex, nextLine).join('\n').trim()
        });
      }
    }

    if (sections.length === 0) {
      // Single chapter or chunked Markdown if very long
      if (text.length <= CHUNK_TARGET_CHARS * 1.5) {
        sections.push({
          title: bookTitle,
          level: 0,
          markdown: text
        });
      } else {
        var blocks = text.split(/\n{2,}/);
        var acc = [];
        var accLen = 0;
        for (var b = 0; b < blocks.length; b++) {
          if (accLen >= CHUNK_TARGET_CHARS && acc.length > 0) {
            sections.push({
              title: '第 ' + (sections.length + 1) + ' 部分',
              level: 0,
              markdown: acc.join('\n\n')
            });
            acc = [];
            accLen = 0;
          }
          acc.push(blocks[b]);
          accLen += blocks[b].length + 2;
        }
        if (acc.length > 0) {
          sections.push({
            title: '第 ' + (sections.length + 1) + ' 部分',
            level: 0,
            markdown: acc.join('\n\n')
          });
        }
      }
    }

    return {
      bookTitle: bookTitle,
      sections: sections
    };
  }

  function parseMarkdown(arrayBuffer, fileName) {
    var text = normalizeNewlines(decodeText(arrayBuffer));
    var fallbackTitle = stripExtension(fileName);
    var split = splitMarkdownSections(text, fallbackTitle);

    var chapters = split.sections.map(function (sec, idx) {
      var rendered = renderMarkdownBlock(sec.markdown);
      return {
        index: idx,
        title: sec.title,
        level: sec.level || 0,
        html: rendered.html || '<p></p>',
        plainText: rendered.plainText,
        charCount: rendered.charCount,
        anchors: rendered.anchors,
        href: 'chapter-' + idx
      };
    });

    var hasChinese = /[\u4e00-\u9fff]/.test(text.slice(0, 2000));
    return buildSessionResult('md', split.bookTitle, '未知作者', chapters, hasChinese ? 'zh' : 'en');
  }

  GroveRead.TxtParser = {
    decodeText: decodeText,
    parseTxt: parseTxt,
    parseMarkdown: parseMarkdown
  };
})(typeof window !== 'undefined' ? window : globalThis);
