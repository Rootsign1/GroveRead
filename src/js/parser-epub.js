(function (global) {
  'use strict';

  var GroveRead = global.GroveRead = global.GroveRead || {};

  var MAX_COVER_WIDTH = 220;
  var MAX_COVER_HEIGHT = 320;
  var MAX_COVER_DATA_URL_BYTES = 35 * 1024;
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var XLINK_NS = 'http://www.w3.org/1999/xlink';

  var FORBIDDEN_TAGS = {
    script: true,
    iframe: true,
    frame: true,
    frameset: true,
    object: true,
    embed: true,
    applet: true,
    link: true,
    style: true,
    meta: true,
    base: true,
    form: true,
    input: true,
    button: true,
    select: true,
    textarea: true,
    template: true,
    noscript: true,
    audio: true,
    video: true,
    source: true,
    track: true,
    canvas: true
  };

  var ALLOWED_HTML_TAGS = {
    h1: true, h2: true, h3: true, h4: true, h5: true, h6: true,
    p: true, div: true, span: true,
    em: true, strong: true, b: true, i: true, u: true, s: true, del: true, ins: true, small: true, mark: true,
    blockquote: true, cite: true, q: true, abbr: true, time: true,
    ul: true, ol: true, li: true, dl: true, dt: true, dd: true,
    br: true, hr: true,
    figure: true, figcaption: true, img: true,
    table: true, thead: true, tbody: true, tfoot: true, tr: true, td: true, th: true, caption: true, colgroup: true, col: true,
    ruby: true, rt: true, rp: true,
    pre: true, code: true, sup: true, sub: true, a: true,
    section: true, article: true, header: true, footer: true, aside: true, main: true
  };

  var ALLOWED_SVG_TAGS = {
    svg: true,
    image: true,
    g: true,
    path: true,
    rect: true,
    circle: true,
    ellipse: true,
    line: true,
    polyline: true,
    polygon: true,
    text: true,
    tspan: true,
    defs: true,
    title: true,
    desc: true
  };

  var SAFE_SVG_ATTRS = {
    viewbox: 'viewBox',
    preserveaspectratio: 'preserveAspectRatio',
    width: 'width',
    height: 'height',
    x: 'x',
    y: 'y',
    x1: 'x1',
    y1: 'y1',
    x2: 'x2',
    y2: 'y2',
    cx: 'cx',
    cy: 'cy',
    r: 'r',
    rx: 'rx',
    ry: 'ry',
    d: 'd',
    points: 'points',
    fill: 'fill',
    stroke: 'stroke',
    'stroke-width': 'stroke-width',
    opacity: 'opacity',
    transform: 'transform'
  };

  var MIME_BY_EXT = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    avif: 'image/avif'
  };

  function stripExtension(fileName) {
    if (!fileName) return '未命名电子书';
    return String(fileName).replace(/\.[^.\/\\]+$/, '').trim() || '未命名电子书';
  }

  function safeDecodeURIComponent(str) {
    try {
      return decodeURIComponent(str);
    } catch (e) {
      return str;
    }
  }

  function normalizeZipPath(path) {
    if (!path) return '';
    var cleaned = String(path).replace(/\\/g, '/').replace(/^\/+/, '');
    var parts = cleaned.split('/');
    var stack = [];
    for (var i = 0; i < parts.length; i++) {
      var seg = parts[i];
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        if (stack.length > 0) stack.pop();
      } else {
        stack.push(seg);
      }
    }
    return stack.join('/');
  }

  function getDirName(fullPath) {
    var norm = normalizeZipPath(fullPath);
    var idx = norm.lastIndexOf('/');
    return idx >= 0 ? norm.slice(0, idx + 1) : '';
  }

  function splitHrefFragment(href) {
    var raw = String(href || '').trim();
    var hashIdx = raw.indexOf('#');
    var pathPart = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
    var fragment = hashIdx >= 0 ? raw.slice(hashIdx + 1) : '';
    var qIdx = pathPart.indexOf('?');
    if (qIdx >= 0) {
      pathPart = pathPart.slice(0, qIdx);
    }
    return {
      path: pathPart.trim(),
      fragment: safeDecodeURIComponent(fragment.trim())
    };
  }

  function resolveRelativePath(baseDir, relPath) {
    if (!relPath) return normalizeZipPath(baseDir);
    var cleaned = String(relPath).replace(/\\/g, '/').trim();
    if (cleaned.charAt(0) === '/') {
      return normalizeZipPath(cleaned.slice(1));
    }
    return normalizeZipPath((baseDir || '') + cleaned);
  }

  function guessImageMime(path, declaredMime) {
    if (declaredMime && /^image\//i.test(declaredMime)) {
      return declaredMime.toLowerCase();
    }
    var m = String(path || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    if (m && MIME_BY_EXT[m[1]]) {
      return MIME_BY_EXT[m[1]];
    }
    return 'image/jpeg';
  }

  function bytesToBase64(bytes) {
    if (GroveRead.Crypto && typeof GroveRead.Crypto.bytesToBase64 === 'function') {
      return GroveRead.Crypto.bytesToBase64(bytes);
    }
    var chunkSize = 0x8000;
    var parts = [];
    for (var i = 0; i < bytes.length; i += chunkSize) {
      var sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      var str = '';
      for (var j = 0; j < sub.length; j++) {
        str += String.fromCharCode(sub[j]);
      }
      parts.push(str);
    }
    return btoa(parts.join(''));
  }

  function parseXml(xmlText, preferHtmlFallback) {
    var parser = new DOMParser();
    var doc = null;
    try {
      doc = parser.parseFromString(xmlText, 'application/xml');
    } catch (e) {
      doc = null;
    }
    if (!doc || doc.getElementsByTagName('parsererror').length > 0) {
      if (preferHtmlFallback !== false) {
        doc = parser.parseFromString(xmlText, 'text/html');
      }
    }
    return doc;
  }

  function parseXhtml(xhtmlText) {
    var parser = new DOMParser();
    var doc = null;
    try {
      doc = parser.parseFromString(xhtmlText, 'application/xhtml+xml');
    } catch (e) {
      doc = null;
    }
    var hasError = !doc || doc.getElementsByTagName('parsererror').length > 0;
    var body = doc ? (doc.body || getFirstByLocalName(doc, 'body')) : null;
    if (hasError || !body) {
      doc = parser.parseFromString(xhtmlText, 'text/html');
      body = doc.body || doc.documentElement;
    }
    return { doc: doc, body: body };
  }

  function getElementsByLocalName(root, localName) {
    if (!root) return [];
    var target = localName.toLowerCase();
    var list = [];
    var all = root.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var ln = (el.localName || el.nodeName || '').toLowerCase();
      var colon = ln.indexOf(':');
      if (colon >= 0) ln = ln.slice(colon + 1);
      if (ln === target) {
        list.push(el);
      }
    }
    return list;
  }

  function getFirstByLocalName(root, localName) {
    var items = getElementsByLocalName(root, localName);
    return items.length > 0 ? items[0] : null;
  }

  function getDirectChildrenByLocalName(el, localName) {
    var target = localName.toLowerCase();
    var out = [];
    if (!el || !el.childNodes) return out;
    for (var i = 0; i < el.childNodes.length; i++) {
      var child = el.childNodes[i];
      if (child.nodeType !== 1) continue;
      var ln = (child.localName || child.nodeName || '').toLowerCase();
      var colon = ln.indexOf(':');
      if (colon >= 0) ln = ln.slice(colon + 1);
      if (ln === target) out.push(child);
    }
    return out;
  }

  function getAttrAnyNs(el, name) {
    if (!el || !el.attributes) return '';
    var direct = el.getAttribute(name);
    if (direct !== null && direct !== '') return direct;
    var target = name.toLowerCase();
    for (var i = 0; i < el.attributes.length; i++) {
      var attr = el.attributes[i];
      var an = (attr.localName || attr.name || '').toLowerCase();
      var colon = an.indexOf(':');
      if (colon >= 0) an = an.slice(colon + 1);
      if (an === target) return attr.value;
    }
    return '';
  }

  function stripTagsFast(htmlStr) {
    if (!htmlStr) return '';
    var text = String(htmlStr)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<head[\s\S]*?<\/head>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/?(?:p|div|h[1-6]|li|br|tr|blockquote|section|article)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&ldquo;/gi, '“')
      .replace(/&rdquo;/gi, '”')
      .replace(/&lsquo;/gi, '‘')
      .replace(/&rsquo;/gi, '’')
      .replace(/&mdash;/gi, '—')
      .replace(/&ndash;/gi, '–')
      .replace(/&hellip;/gi, '…')
      .replace(/&#(\d+);/g, function (_, n) {
        var code = parseInt(n, 10);
        return isFinite(code) ? String.fromCharCode(code) : '';
      })
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) {
        var code = parseInt(h, 16);
        return isFinite(code) ? String.fromCharCode(code) : '';
      });

    return normalizePlainText(text);
  }

  function normalizePlainText(text) {
    if (!text) return '';
    return String(text)
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t\f\v]+/g, ' ')
      .replace(/\n[ \t]+/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function extractTitleFromRawHtml(xhtml) {
    if (!xhtml) return '';
    var hMatch = xhtml.match(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/i);
    if (hMatch) {
      var t = stripTagsFast(hMatch[1]).replace(/\s+/g, ' ').trim();
      if (t && t.length <= 80) return t;
    }
    var titleMatch = xhtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch) {
      var tt = stripTagsFast(titleMatch[1]).replace(/\s+/g, ' ').trim();
      if (tt && tt.length <= 80 && !/^(unknown|untitled|document|index)$/i.test(tt)) {
        return tt;
      }
    }
    return '';
  }

  function resizeCoverToDataUrl(bytes, mimeType) {
    if (!bytes || !bytes.length) {
      return Promise.resolve('');
    }

    function rawFallback() {
      try {
        var dataUrl = 'data:' + mimeType + ';base64,' + bytesToBase64(bytes);
        return dataUrl.length <= MAX_COVER_DATA_URL_BYTES ? dataUrl : '';
      } catch (e) {
        return '';
      }
    }

    if (
      typeof document === 'undefined' ||
      typeof Image === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return Promise.resolve(rawFallback());
    }

    return new Promise(function (resolve) {
      var blobUrl = '';
      var settled = false;
      var timer = setTimeout(function () {
        finish(rawFallback());
      }, 4000);

      function finish(result) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (blobUrl) {
          try { URL.revokeObjectURL(blobUrl); } catch (e) {}
        }
        resolve(result || '');
      }

      try {
        var blob = new Blob([bytes], { type: mimeType });
        blobUrl = URL.createObjectURL(blob);
        var img = new Image();
        img.onload = function () {
          try {
            var natW = img.naturalWidth || img.width || MAX_COVER_WIDTH;
            var natH = img.naturalHeight || img.height || MAX_COVER_HEIGHT;
            if (!natW || !natH) {
              finish(rawFallback());
              return;
            }

            var scale = Math.min(1, MAX_COVER_WIDTH / natW, MAX_COVER_HEIGHT / natH);
            var w = Math.max(1, Math.round(natW * scale));
            var h = Math.max(1, Math.round(natH * scale));

            var canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            var ctx = canvas.getContext('2d');
            if (!ctx) {
              finish(rawFallback());
              return;
            }

            ctx.fillStyle = '#fffdf8';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);

            var qualities = [0.72, 0.58, 0.45];
            for (var q = 0; q < qualities.length; q++) {
              var out = canvas.toDataURL('image/jpeg', qualities[q]);
              if (out && out.length <= MAX_COVER_DATA_URL_BYTES) {
                finish(out);
                return;
              }
            }

            // Still too large: downscale once more
            var w2 = Math.max(1, Math.round(w * 0.72));
            var h2 = Math.max(1, Math.round(h * 0.72));
            canvas.width = w2;
            canvas.height = h2;
            ctx.fillStyle = '#fffdf8';
            ctx.fillRect(0, 0, w2, h2);
            ctx.drawImage(img, 0, 0, w2, h2);
            var smallOut = canvas.toDataURL('image/jpeg', 0.55);
            finish(smallOut && smallOut.length <= MAX_COVER_DATA_URL_BYTES ? smallOut : '');
          } catch (e) {
            finish(rawFallback());
          }
        };
        img.onerror = function () {
          finish(rawFallback());
        };
        img.src = blobUrl;
      } catch (e) {
        finish(rawFallback());
      }
    });
  }

  function findOpfPath(zip) {
    return zip.getText('META-INF/container.xml').then(function (containerXml) {
      if (containerXml) {
        var doc = parseXml(containerXml, true);
        var rootfiles = getElementsByLocalName(doc, 'rootfile');
        for (var i = 0; i < rootfiles.length; i++) {
          var fullPath = rootfiles[i].getAttribute('full-path');
          if (fullPath && zip.has(fullPath)) {
            return normalizeZipPath(fullPath);
          }
        }
        if (rootfiles.length > 0) {
          var firstPath = rootfiles[0].getAttribute('full-path');
          if (firstPath) return normalizeZipPath(firstPath);
        }
      }

      // Fallback: locate first .opf file in archive
      var entries = zip.listEntries();
      for (var j = 0; j < entries.length; j++) {
        if (/\.opf$/i.test(entries[j])) {
          return normalizeZipPath(entries[j]);
        }
      }
      throw new Error('无效的 EPUB 文件：未找到 OPF 目录清单（content.opf）。');
    });
  }

  function findCoverItem(opfDoc, opfDir, manifestById, manifestList, spine, zip) {
    // 1. OPF2 <meta name="cover" content="id-or-href">
    var metas = getElementsByLocalName(opfDoc, 'meta');
    for (var i = 0; i < metas.length; i++) {
      var name = (metas[i].getAttribute('name') || '').trim().toLowerCase();
      if (name === 'cover') {
        var content = (metas[i].getAttribute('content') || '').trim();
        if (content) {
          if (manifestById[content] && /^image\//i.test(manifestById[content].mediaType)) {
            return Promise.resolve(manifestById[content]);
          }
          var resolvedContent = resolveRelativePath(opfDir, content);
          for (var m = 0; m < manifestList.length; m++) {
            if (manifestList[m].fullPath.toLowerCase() === resolvedContent.toLowerCase()) {
              return Promise.resolve(manifestList[m]);
            }
          }
          if (zip.has(resolvedContent)) {
            return Promise.resolve({
              fullPath: resolvedContent,
              mediaType: guessImageMime(resolvedContent, '')
            });
          }
        }
      }
    }

    // 2. EPUB 3 properties="cover-image"
    for (var j = 0; j < manifestList.length; j++) {
      var props = manifestList[j].properties || '';
      if (/\bcover-image\b/i.test(props)) {
        return Promise.resolve(manifestList[j]);
      }
    }

    // 3. Manifest image item whose id or href contains "cover"
    for (var k = 0; k < manifestList.length; k++) {
      var item = manifestList[k];
      if (/^image\//i.test(item.mediaType) && (/cover/i.test(item.id) || /cover/i.test(item.href))) {
        return Promise.resolve(item);
      }
    }

    // 4. First image inside first spine item (often a cover XHTML wrapper)
    var firstSpineCheck = Promise.resolve(null);
    if (spine.length > 0) {
      var firstPath = spine[0].fullPath;
      firstSpineCheck = zip.getText(firstPath).then(function (html) {
        if (!html) return null;
        var imgMatch = html.match(/<(?:img|image)\b[^>]*(?:src|xlink:href|href)\s*=\s*["']([^"']+)["']/i);
        if (imgMatch && imgMatch[1]) {
          var imgPath = resolveRelativePath(getDirName(firstPath), splitHrefFragment(imgMatch[1]).path);
          if (zip.has(imgPath)) {
            return {
              fullPath: imgPath,
              mediaType: guessImageMime(imgPath, '')
            };
          }
        }
        return null;
      }).catch(function () {
        return null;
      });
    }

    // 5. Fallback to first image in manifest
    return firstSpineCheck.then(function (found) {
      if (found) return found;
      for (var n = 0; n < manifestList.length; n++) {
        if (/^image\//i.test(manifestList[n].mediaType)) {
          return manifestList[n];
        }
      }
      return null;
    });
  }

  function lookupSpineIndex(spinePathMap, fullPath) {
    if (!fullPath) return -1;
    var norm = normalizeZipPath(fullPath);
    if (typeof spinePathMap[norm] === 'number') return spinePathMap[norm];
    var decoded = normalizeZipPath(safeDecodeURIComponent(fullPath));
    if (typeof spinePathMap[decoded] === 'number') return spinePathMap[decoded];
    var lower = norm.toLowerCase();
    if (typeof spinePathMap[lower] === 'number') return spinePathMap[lower];
    var lowerDec = decoded.toLowerCase();
    if (typeof spinePathMap[lowerDec] === 'number') return spinePathMap[lowerDec];
    return -1;
  }

  function parseEpub3Nav(zip, navItem, spinePathMap) {
    if (!navItem) return Promise.resolve([]);
    return zip.getText(navItem.fullPath).then(function (navText) {
      if (!navText) return [];
      var navDir = getDirName(navItem.fullPath);
      var parsed = parseXhtml(navText);
      var navs = getElementsByLocalName(parsed.doc, 'nav');
      var tocNav = null;

      for (var i = 0; i < navs.length; i++) {
        var epubType = (getAttrAnyNs(navs[i], 'type') || '').toLowerCase();
        var role = (navs[i].getAttribute('role') || '').toLowerCase();
        if (/\btoc\b/.test(epubType) || role === 'doc-toc') {
          tocNav = navs[i];
          break;
        }
      }
      if (!tocNav && navs.length > 0) {
        tocNav = navs[0];
      }
      if (!tocNav) return [];

      var toc = [];

      function walkOl(olEl, level) {
        var lis = getDirectChildrenByLocalName(olEl, 'li');
        for (var k = 0; k < lis.length; k++) {
          var li = lis[k];
          var directA = getDirectChildrenByLocalName(li, 'a')[0] || null;
          var directSpan = getDirectChildrenByLocalName(li, 'span')[0] || null;
          if (!directA && !directSpan) {
            for (var dc = 0; dc < li.childNodes.length; dc++) {
              var chNode = li.childNodes[dc];
              if (chNode.nodeType !== 1) continue;
              var chLn = (chNode.localName || chNode.nodeName || '').toLowerCase();
              if (chLn === 'ol' || chLn === 'ul') continue;
              var nestedA = getFirstByLocalName(chNode, 'a');
              if (nestedA) { directA = nestedA; break; }
            }
          }
          var labelNode = directA || directSpan;
          var title = labelNode ? normalizePlainText(labelNode.textContent || '') : '';
          var rawHref = directA ? (directA.getAttribute('href') || '').trim() : '';
          var chapterIndex = -1;
          var fragment = '';
          var resolvedHref = '';

          if (rawHref) {
            var split = splitHrefFragment(rawHref);
            fragment = split.fragment;
            resolvedHref = split.path ? resolveRelativePath(navDir, split.path) : '';
            if (resolvedHref) {
              chapterIndex = lookupSpineIndex(spinePathMap, resolvedHref);
            }
          }

          var entryIdx = -1;
          if (title) {
            entryIdx = toc.length;
            toc.push({
              title: title,
              href: resolvedHref + (fragment ? '#' + fragment : ''),
              chapterIndex: chapterIndex,
              fragment: fragment,
              level: level
            });
          }

          var childOls = getDirectChildrenByLocalName(li, 'ol');
          for (var c = 0; c < childOls.length; c++) {
            walkOl(childOls[c], level + 1);
          }

          // If a parent container item had no href, point it to its first valid child's chapter
          if (entryIdx >= 0 && toc[entryIdx].chapterIndex < 0) {
            for (var f = entryIdx + 1; f < toc.length; f++) {
              if (toc[f].chapterIndex >= 0) {
                toc[entryIdx].chapterIndex = toc[f].chapterIndex;
                break;
              }
            }
            if (toc[entryIdx].chapterIndex < 0) {
              toc[entryIdx].chapterIndex = 0;
            }
          }
        }
      }

      var rootOls = getDirectChildrenByLocalName(tocNav, 'ol');
      if (rootOls.length === 0) {
        var anyOl = getFirstByLocalName(tocNav, 'ol');
        if (anyOl) rootOls = [anyOl];
      }
      for (var r = 0; r < rootOls.length; r++) {
        walkOl(rootOls[r], 0);
      }

      return toc;
    }).catch(function () {
      return [];
    });
  }

  function parseEpub2Ncx(zip, ncxItem, spinePathMap) {
    if (!ncxItem) return Promise.resolve([]);
    return zip.getText(ncxItem.fullPath).then(function (ncxText) {
      if (!ncxText) return [];
      var ncxDir = getDirName(ncxItem.fullPath);
      var doc = parseXml(ncxText, true);
      var navMap = getFirstByLocalName(doc, 'navmap');
      if (!navMap) return [];

      var toc = [];

      function walkNavPoints(parentEl, level) {
        var points = getDirectChildrenByLocalName(parentEl, 'navpoint');
        for (var i = 0; i < points.length; i++) {
          var pt = points[i];
          var labelEl = getDirectChildrenByLocalName(pt, 'navlabel')[0];
          var textEl = labelEl ? getFirstByLocalName(labelEl, 'text') : null;
          var contentEl = getDirectChildrenByLocalName(pt, 'content')[0];

          var title = textEl ? normalizePlainText(textEl.textContent || '') : '';
          var rawSrc = contentEl ? (contentEl.getAttribute('src') || '').trim() : '';
          var chapterIndex = -1;
          var fragment = '';
          var resolvedHref = '';

          if (rawSrc) {
            var split = splitHrefFragment(rawSrc);
            fragment = split.fragment;
            resolvedHref = split.path ? resolveRelativePath(ncxDir, split.path) : '';
            if (resolvedHref) {
              chapterIndex = lookupSpineIndex(spinePathMap, resolvedHref);
            }
          }

          var entryIdx = -1;
          if (title) {
            entryIdx = toc.length;
            toc.push({
              title: title,
              href: resolvedHref + (fragment ? '#' + fragment : ''),
              chapterIndex: chapterIndex,
              fragment: fragment,
              level: level
            });
          }

          walkNavPoints(pt, level + 1);

          if (entryIdx >= 0 && toc[entryIdx].chapterIndex < 0) {
            for (var f = entryIdx + 1; f < toc.length; f++) {
              if (toc[f].chapterIndex >= 0) {
                toc[entryIdx].chapterIndex = toc[f].chapterIndex;
                break;
              }
            }
            if (toc[entryIdx].chapterIndex < 0) {
              toc[entryIdx].chapterIndex = 0;
            }
          }
        }
      }

      walkNavPoints(navMap, 0);
      return toc;
    }).catch(function () {
      return [];
    });
  }

  function sanitizeStyleAlignOnly(styleValue) {
    if (!styleValue) return '';
    var m = String(styleValue).match(/(?:^|;)\s*text-align\s*:\s*(left|right|center|justify)\b/i);
    if (m) {
      return 'text-align:' + m[1].toLowerCase() + ';';
    }
    return '';
  }

  function isSafeHrefProtocol(url) {
    var stripped = String(url || '').replace(/[\u0000-\u0020]+/g, '').toLowerCase();
    if (/^(javascript|vbscript|data):/.test(stripped)) {
      return false;
    }
    return true;
  }

  function isExternalUrl(url) {
    var trimmed = String(url || '').trim();
    return /^(?:https?:|mailto:)/i.test(trimmed);
  }

  function sanitizeChapterDom(rawHtml, chapterFullPath, zip, getBlobUrlForPath) {
    var parsed = parseXhtml(rawHtml);
    var sourceRoot = parsed.body || parsed.doc.documentElement;
    var chapterDir = getDirName(chapterFullPath);
    var outContainer = document.createElement('div');
    var pendingResourcePromises = [];

    function sanitizeElement(srcNode, inSvg) {
      if (!srcNode) return null;

      if (srcNode.nodeType === 3) {
        return document.createTextNode(srcNode.nodeValue || '');
      }
      if (srcNode.nodeType !== 1) {
        return null;
      }

      var rawTag = (srcNode.localName || srcNode.nodeName || '').toLowerCase();
      var colonIdx = rawTag.indexOf(':');
      if (colonIdx >= 0) rawTag = rawTag.slice(colonIdx + 1);

      if (FORBIDDEN_TAGS[rawTag]) {
        return null;
      }

      var nowSvg = inSvg || rawTag === 'svg';
      var isAllowed = nowSvg ? !!ALLOWED_SVG_TAGS[rawTag] : !!ALLOWED_HTML_TAGS[rawTag];

      if (!isAllowed) {
        // Unwrap unknown benign elements so book text is preserved safely
        var frag = document.createDocumentFragment();
        for (var u = 0; u < srcNode.childNodes.length; u++) {
          var unwrappedChild = sanitizeElement(srcNode.childNodes[u], inSvg);
          if (unwrappedChild) frag.appendChild(unwrappedChild);
        }
        return frag;
      }

      var dest = nowSvg
        ? document.createElementNS(SVG_NS, rawTag)
        : document.createElement(rawTag);

      // Copy safe id for fragment navigation
      var rawId = srcNode.getAttribute('id') || srcNode.getAttribute('xml:id');
      if (rawId && /^[A-Za-z0-9_.:-]+$/.test(rawId.trim())) {
        dest.setAttribute('id', rawId.trim());
      }

      if (nowSvg) {
        if (srcNode.attributes) {
          for (var a = 0; a < srcNode.attributes.length; a++) {
            var attr = srcNode.attributes[a];
            var attrName = (attr.name || '').toLowerCase();
            if (attrName.indexOf('on') === 0) continue;
            var mapped = SAFE_SVG_ATTRS[attrName];
            if (mapped) {
              var val = String(attr.value || '').trim();
              if (val && !/url\s*\(|javascript:|expression\s*\(/i.test(val)) {
                dest.setAttribute(mapped, val);
              }
            }
          }
        }

        if (rawTag === 'svg') {
          dest.setAttribute('class', 'epub-svg');
        }

        if (rawTag === 'image') {
          var svgHref = (
            srcNode.getAttributeNS(XLINK_NS, 'href') ||
            srcNode.getAttribute('xlink:href') ||
            srcNode.getAttribute('href') ||
            ''
          ).trim();

          if (svgHref && isSafeHrefProtocol(svgHref) && !isExternalUrl(svgHref)) {
            var imgZipPath = resolveRelativePath(chapterDir, splitHrefFragment(svgHref).path);
            pendingResourcePromises.push(
              getBlobUrlForPath(imgZipPath).then(function (blobUrl) {
                if (blobUrl) {
                  dest.setAttribute('href', blobUrl);
                  dest.setAttributeNS(XLINK_NS, 'xlink:href', blobUrl);
                }
              })
            );
          } else if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(svgHref)) {
            dest.setAttribute('href', svgHref);
          }
        }
      } else {
        // HTML elements
        var lang = srcNode.getAttribute('lang') || srcNode.getAttribute('xml:lang');
        if (lang) dest.setAttribute('lang', lang);

        var dir = srcNode.getAttribute('dir');
        if (dir === 'ltr' || dir === 'rtl' || dir === 'auto') {
          dest.setAttribute('dir', dir);
        }

        var safeStyle = sanitizeStyleAlignOnly(srcNode.getAttribute('style'));
        if (safeStyle) {
          dest.setAttribute('style', safeStyle);
        }

        if (rawTag === 'td' || rawTag === 'th') {
          var colspan = parseInt(srcNode.getAttribute('colspan'), 10);
          var rowspan = parseInt(srcNode.getAttribute('rowspan'), 10);
          if (colspan > 1 && colspan <= 20) dest.setAttribute('colspan', String(colspan));
          if (rowspan > 1 && rowspan <= 20) dest.setAttribute('rowspan', String(rowspan));
        }

        if (rawTag === 'a') {
          var href = (srcNode.getAttribute('href') || '').trim();
          if (href && isSafeHrefProtocol(href)) {
            if (isExternalUrl(href)) {
              dest.setAttribute('href', href);
              dest.setAttribute('target', '_blank');
              dest.setAttribute('rel', 'noopener noreferrer');
            } else {
              dest.setAttribute('href', '#epub-link');
              dest.setAttribute('data-epub-href', href);
            }
          }
        }

        if (rawTag === 'img') {
          var alt = srcNode.getAttribute('alt');
          dest.setAttribute('alt', alt || '');
          var src = (srcNode.getAttribute('src') || '').trim();
          if (src) {
            if (/^data:image\/(?:png|jpe?g|gif|webp|svg\+xml);base64,/i.test(src)) {
              dest.setAttribute('src', src);
            } else if (isSafeHrefProtocol(src) && !isExternalUrl(src)) {
              var resolvedImg = resolveRelativePath(chapterDir, splitHrefFragment(src).path);
              pendingResourcePromises.push(
                getBlobUrlForPath(resolvedImg).then(function (blobUrl) {
                  if (blobUrl) {
                    dest.setAttribute('src', blobUrl);
                  } else {
                    dest.setAttribute('data-missing-src', resolvedImg);
                  }
                })
              );
            }
          }
        }
      }

      // Recurse into children
      for (var c = 0; c < srcNode.childNodes.length; c++) {
        var sanitizedChild = sanitizeElement(srcNode.childNodes[c], nowSvg);
        if (sanitizedChild) {
          dest.appendChild(sanitizedChild);
        }
      }

      return dest;
    }

    if (sourceRoot) {
      for (var i = 0; i < sourceRoot.childNodes.length; i++) {
        var node = sanitizeElement(sourceRoot.childNodes[i], false);
        if (node) outContainer.appendChild(node);
      }
    }

    return Promise.all(pendingResourcePromises).then(function () {
      var html = outContainer.innerHTML;
      var plainText = normalizePlainText(outContainer.textContent || '');
      return {
        html: html,
        plainText: plainText,
        charCount: plainText.length
      };
    });
  }

  function parse(arrayBuffer, fileName, options) {
    var opts = options || {};
    if (!GroveRead.Zip || typeof GroveRead.Zip.parse !== 'function') {
      return Promise.reject(new Error('缺少 Zip 模块，无法解析 EPUB。'));
    }

    var zip;
    try {
      zip = GroveRead.Zip.parse(arrayBuffer);
    } catch (err) {
      return Promise.reject(err);
    }

    var opfPath = '';
    var opfDir = '';

    return findOpfPath(zip).then(function (foundOpfPath) {
      opfPath = foundOpfPath;
      opfDir = getDirName(opfPath);
      return zip.getText(opfPath);
    }).then(function (opfText) {
      if (!opfText) {
        throw new Error('无法读取 EPUB 元数据文件：' + opfPath);
      }

      var opfDoc = parseXml(opfText, true);

      // Extract metadata
      var titleEl = getFirstByLocalName(opfDoc, 'title');
      var title = titleEl ? normalizePlainText(titleEl.textContent || '') : '';
      if (!title) title = stripExtension(fileName);

      var creatorEls = getElementsByLocalName(opfDoc, 'creator');
      var authors = [];
      for (var i = 0; i < creatorEls.length; i++) {
        var name = normalizePlainText(creatorEls[i].textContent || '');
        if (name && authors.indexOf(name) === -1) {
          authors.push(name);
        }
      }
      var author = authors.length > 0 ? authors.join('、') : '未知作者';

      var langEl = getFirstByLocalName(opfDoc, 'language');
      var language = langEl ? normalizePlainText(langEl.textContent || '') : '';

      var descEl = getFirstByLocalName(opfDoc, 'description');
      var description = descEl ? normalizePlainText(descEl.textContent || '') : '';

      // Parse manifest
      var manifestById = Object.create(null);
      var manifestByPath = Object.create(null);
      var manifestList = [];
      var itemEls = getElementsByLocalName(opfDoc, 'item');
      var navItem = null;
      var ncxItem = null;

      for (var m = 0; m < itemEls.length; m++) {
        var itemEl = itemEls[m];
        var id = (itemEl.getAttribute('id') || '').trim();
        var href = (itemEl.getAttribute('href') || '').trim();
        var mediaType = (itemEl.getAttribute('media-type') || '').trim();
        var properties = (itemEl.getAttribute('properties') || '').trim();
        if (!href) continue;

        var fullPath = resolveRelativePath(opfDir, splitHrefFragment(href).path);
        var mItem = {
          id: id,
          href: href,
          fullPath: fullPath,
          mediaType: mediaType,
          properties: properties
        };

        if (id) manifestById[id] = mItem;
        manifestByPath[fullPath] = mItem;
        manifestByPath[fullPath.toLowerCase()] = mItem;
        manifestList.push(mItem);

        if (!navItem && /\bnav\b/i.test(properties)) {
          navItem = mItem;
        }
        if (!ncxItem && (/application\/x-dtbncx\+xml/i.test(mediaType) || /\.ncx$/i.test(href))) {
          ncxItem = mItem;
        }
      }

      // Parse spine
      var spineEl = getFirstByLocalName(opfDoc, 'spine');
      var spineTocId = spineEl ? (spineEl.getAttribute('toc') || '').trim() : '';
      if (spineTocId && manifestById[spineTocId]) {
        ncxItem = manifestById[spineTocId];
      }

      var itemRefEls = getElementsByLocalName(spineEl || opfDoc, 'itemref');
      var spine = [];
      var spinePathMap = Object.create(null);

      for (var s = 0; s < itemRefEls.length; s++) {
        var idref = (itemRefEls[s].getAttribute('idref') || '').trim();
        if (!idref || !manifestById[idref]) continue;
        var refItem = manifestById[idref];
        if (!zip.has(refItem.fullPath)) continue;

        var idx = spine.length;
        spine.push({
          index: idx,
          idref: idref,
          href: refItem.href,
          fullPath: refItem.fullPath,
          mediaType: refItem.mediaType,
          title: ''
        });

        var normP = normalizeZipPath(refItem.fullPath);
        var decP = normalizeZipPath(safeDecodeURIComponent(refItem.fullPath));
        spinePathMap[normP] = idx;
        spinePathMap[decP] = idx;
        spinePathMap[normP.toLowerCase()] = idx;
        spinePathMap[decP.toLowerCase()] = idx;
      }

      // Fallback if spine was empty: pick HTML/XHTML files from manifest
      if (spine.length === 0) {
        for (var f = 0; f < manifestList.length; f++) {
          var cand = manifestList[f];
          if (
            cand !== navItem &&
            (/xhtml|html/i.test(cand.mediaType) || /\.x?html?$/i.test(cand.href)) &&
            zip.has(cand.fullPath)
          ) {
            var fIdx = spine.length;
            spine.push({
              index: fIdx,
              idref: cand.id,
              href: cand.href,
              fullPath: cand.fullPath,
              mediaType: cand.mediaType,
              title: ''
            });
            spinePathMap[cand.fullPath] = fIdx;
            spinePathMap[cand.fullPath.toLowerCase()] = fIdx;
          }
        }
      }

      if (spine.length === 0) {
        throw new Error('EPUB 中未找到可阅读的章节内容。');
      }

      // Cover extraction (optional skipCover on reopen for speed)
      var coverPromise = opts.skipCover
        ? Promise.resolve('')
        : findCoverItem(opfDoc, opfDir, manifestById, manifestList, spine, zip).then(function (coverItem) {
            if (!coverItem) return '';
            return zip.getBytes(coverItem.fullPath).then(function (imgBytes) {
              if (!imgBytes || !imgBytes.length) return '';
              var mime = guessImageMime(coverItem.fullPath, coverItem.mediaType);
              return resizeCoverToDataUrl(imgBytes, mime);
            });
          }).catch(function () {
            return '';
          });

      // TOC extraction: EPUB 3 Nav -> EPUB 2 NCX -> spine fallback
      var tocPromise = parseEpub3Nav(zip, navItem, spinePathMap).then(function (navToc) {
        if (navToc && navToc.length > 0) return navToc;
        return parseEpub2Ncx(zip, ncxItem, spinePathMap);
      });

      // Fast lightweight scan of spine plain text for accurate totalChars & search cache
      var plainTextCache = new Array(spine.length);
      var chapterCharCounts = new Array(spine.length);

      var scanPromise = Promise.all(spine.map(function (sp, idx) {
        return zip.getText(sp.fullPath).then(function (raw) {
          var plain = stripTagsFast(raw || '');
          plainTextCache[idx] = plain;
          chapterCharCounts[idx] = plain.length;
          var inferredTitle = extractTitleFromRawHtml(raw || '');
          if (inferredTitle) {
            sp.title = inferredTitle;
          }
        }).catch(function () {
          plainTextCache[idx] = '';
          chapterCharCounts[idx] = 0;
        });
      }));

      return Promise.all([coverPromise, tocPromise, scanPromise]).then(function (results) {
        var coverDataUrl = results[0] || '';
        var toc = results[1] || [];

        // Map TOC titles onto spine entries (first TOC entry per chapter wins)
        for (var t = 0; t < toc.length; t++) {
          var ci = toc[t].chapterIndex;
          if (ci >= 0 && ci < spine.length && toc[t].title) {
            if (!spine[ci].title || spine[ci].title === title) {
              spine[ci].title = toc[t].title;
            }
          }
        }

        // Fill remaining blank spine titles
        for (var sIdx = 0; sIdx < spine.length; sIdx++) {
          if (!spine[sIdx].title) {
            spine[sIdx].title = '第 ' + (sIdx + 1) + ' 章';
          }
        }

        // Fallback TOC from spine if both Nav & NCX were empty
        if (toc.length === 0) {
          for (var k = 0; k < spine.length; k++) {
            toc.push({
              title: spine[k].title,
              href: spine[k].fullPath,
              chapterIndex: k,
              fragment: '',
              level: 0
            });
          }
        }

        var totalChars = 0;
        for (var c = 0; c < chapterCharCounts.length; c++) {
          totalChars += chapterCharCounts[c] || 0;
        }

        // Per-session lazy loader state
        var blobUrls = new Set();
        var pathToBlobPromise = Object.create(null);
        var renderedChapterCache = Object.create(null);
        var disposed = false;

        function getBlobUrlForPath(zipPath) {
          if (disposed || !zipPath) return Promise.resolve('');
          var norm = normalizeZipPath(zipPath);
          if (pathToBlobPromise[norm]) {
            return pathToBlobPromise[norm];
          }
          if (!zip.has(norm)) {
            return Promise.resolve('');
          }
          var p = zip.getBytes(norm).then(function (bytes) {
            if (disposed || !bytes || !bytes.length) return '';
            var mItem = manifestByPath[norm] || manifestByPath[norm.toLowerCase()];
            var mime = guessImageMime(norm, mItem ? mItem.mediaType : '');
            var blob = new Blob([bytes], { type: mime });
            var url = URL.createObjectURL(blob);
            blobUrls.add(url);
            return url;
          }).catch(function () {
            delete pathToBlobPromise[norm];
            return '';
          });
          pathToBlobPromise[norm] = p;
          return p;
        }

        function getChapter(index) {
          if (disposed) {
            return Promise.reject(new Error('阅读会话已释放'));
          }
          var idx = Math.max(0, Math.min(spine.length - 1, parseInt(index, 10) || 0));
          if (renderedChapterCache[idx]) {
            return Promise.resolve(renderedChapterCache[idx]);
          }

          var sp = spine[idx];
          return zip.getText(sp.fullPath).then(function (rawHtml) {
            if (!rawHtml) {
              var emptyChapter = {
                index: idx,
                title: sp.title,
                html: '<p>（本章节内容为空）</p>',
                plainText: '',
                charCount: 0,
                href: sp.fullPath
              };
              renderedChapterCache[idx] = emptyChapter;
              return emptyChapter;
            }

            return sanitizeChapterDom(rawHtml, sp.fullPath, zip, getBlobUrlForPath).then(function (sanitized) {
              var chapter = {
                index: idx,
                title: sp.title,
                html: sanitized.html || '<p></p>',
                plainText: sanitized.plainText,
                charCount: sanitized.charCount,
                href: sp.fullPath
              };
              plainTextCache[idx] = sanitized.plainText;
              chapterCharCounts[idx] = sanitized.charCount;
              renderedChapterCache[idx] = chapter;
              return chapter;
            });
          });
        }

        function getChapterPlainText(index) {
          var idx = parseInt(index, 10);
          if (idx < 0 || idx >= spine.length) return Promise.resolve('');
          if (typeof plainTextCache[idx] === 'string') {
            return Promise.resolve(plainTextCache[idx]);
          }
          return zip.getText(spine[idx].fullPath).then(function (raw) {
            var plain = stripTagsFast(raw || '');
            plainTextCache[idx] = plain;
            chapterCharCounts[idx] = plain.length;
            return plain;
          }).catch(function () {
            return '';
          });
        }

        function resolveInternalLink(currentChapterIndex, href) {
          if (!href) return null;
          var raw = String(href).trim();
          if (!raw) return null;

          var curIdx = Math.max(0, Math.min(spine.length - 1, parseInt(currentChapterIndex, 10) || 0));
          if (raw.charAt(0) === '#') {
            return {
              chapterIndex: curIdx,
              fragment: safeDecodeURIComponent(raw.slice(1))
            };
          }

          var split = splitHrefFragment(raw);
          var baseDir = spine[curIdx] ? getDirName(spine[curIdx].fullPath) : opfDir;
          var resolved = resolveRelativePath(baseDir, split.path);
          var targetIndex = lookupSpineIndex(spinePathMap, resolved);

          if (targetIndex < 0) {
            // Fallback relative to OPF dir
            var fromOpf = resolveRelativePath(opfDir, split.path);
            targetIndex = lookupSpineIndex(spinePathMap, fromOpf);
          }
          if (targetIndex < 0) {
            // Direct normalized match
            targetIndex = lookupSpineIndex(spinePathMap, split.path);
          }
          if (targetIndex < 0) {
            return null;
          }

          return {
            chapterIndex: targetIndex,
            fragment: split.fragment || ''
          };
        }

        function dispose() {
          if (disposed) return;
          disposed = true;
          blobUrls.forEach(function (url) {
            try {
              URL.revokeObjectURL(url);
            } catch (e) {}
          });
          blobUrls.clear();
          pathToBlobPromise = Object.create(null);
          renderedChapterCache = Object.create(null);
        }

        return {
          meta: {
            title: title,
            author: author,
            language: language,
            description: description,
            coverDataUrl: coverDataUrl,
            chapterCount: spine.length,
            totalChars: totalChars
          },
          sessionData: {
            format: 'epub',
            title: title,
            author: author,
            toc: toc,
            spine: spine,
            chapterCharCounts: chapterCharCounts,
            totalChars: totalChars,
            getChapterCount: function () { return spine.length; },
            getChapter: getChapter,
            getChapterPlainText: getChapterPlainText,
            resolveInternalLink: resolveInternalLink,
            dispose: dispose
          }
        };
      });
    });
  }

  GroveRead.EpubParser = {
    parse: parse
  };
})(typeof window !== 'undefined' ? window : globalThis);
