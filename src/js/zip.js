(function (global) {
  'use strict';

  var GroveRead = global.GroveRead = global.GroveRead || {};

  // Signatures (little-endian uint32)
  var SIG_LOCAL_FILE = 0x04034b50;
  var SIG_CENTRAL_DIR = 0x02014b50;
  var SIG_EOCD = 0x06054b50;
  var SIG_ZIP64_LOCATOR = 0x07064b50;
  var SIG_ZIP64_EOCD = 0x06064b50;

  var MAX_UINT16 = 0xffff;
  var MAX_UINT32 = 0xffffffff;

  // RFC 1951 DEFLATE tables
  var CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  var LEN_BASE = [
    3, 4, 5, 6, 7, 8, 9, 10,
    11, 13, 15, 17, 19, 23, 27, 31,
    35, 43, 51, 59, 67, 83, 99, 115,
    131, 163, 195, 227, 258
  ];
  var LEN_EXTRA = [
    0, 0, 0, 0, 0, 0, 0, 0,
    1, 1, 1, 1, 2, 2, 2, 2,
    3, 3, 3, 3, 4, 4, 4, 4,
    5, 5, 5, 5, 0
  ];
  var DIST_BASE = [
    1, 2, 3, 4, 5, 7, 9, 13,
    17, 25, 33, 49, 65, 97, 129, 193,
    257, 385, 513, 769, 1025, 1537, 2049, 3073,
    4097, 6145, 8193, 12289, 16385, 24577
  ];
  var DIST_EXTRA = [
    0, 0, 0, 0, 1, 1, 2, 2,
    3, 3, 4, 4, 5, 5, 6, 6,
    7, 7, 8, 8, 9, 9, 10, 10,
    11, 11, 12, 12, 13, 13
  ];

  function buildHuffman(lengths, start, count) {
    var counts = new Int32Array(16);
    var maxBits = 0;
    var i, len;
    for (i = 0; i < count; i++) {
      len = lengths[start + i];
      if (len > 15) {
        throw new Error('Invalid Huffman code length: ' + len);
      }
      if (len > 0) {
        counts[len]++;
        if (len > maxBits) maxBits = len;
      }
    }

    var offsets = new Int32Array(16);
    var total = 0;
    for (i = 1; i <= 15; i++) {
      offsets[i] = total;
      total += counts[i];
    }

    var symbols = new Int32Array(total);
    for (i = 0; i < count; i++) {
      len = lengths[start + i];
      if (len > 0) {
        symbols[offsets[len]++] = i;
      }
    }

    return {
      counts: counts,
      symbols: symbols,
      maxBits: maxBits
    };
  }

  // Precompute Fixed Huffman trees (BTYPE = 1)
  var FIXED_LITLEN_TREE = (function () {
    var lengths = new Uint8Array(288);
    var i;
    for (i = 0; i <= 143; i++) lengths[i] = 8;
    for (i = 144; i <= 255; i++) lengths[i] = 9;
    for (i = 256; i <= 279; i++) lengths[i] = 7;
    for (i = 280; i <= 287; i++) lengths[i] = 8;
    return buildHuffman(lengths, 0, 288);
  })();

  var FIXED_DIST_TREE = (function () {
    var lengths = new Uint8Array(32);
    for (var i = 0; i < 32; i++) lengths[i] = 5;
    return buildHuffman(lengths, 0, 32);
  })();

  /**
   * Pure-JS RFC 1951 raw DEFLATE decompressor.
   * Supports Type 0 (uncompressed), Type 1 (fixed Huffman), and Type 2 (dynamic Huffman).
   */
  function inflateRaw(input, expectedSize) {
    var src = input instanceof Uint8Array ? input : new Uint8Array(input);
    var srcLen = src.length;
    var pos = 0;
    var bitBuf = 0;
    var bitLen = 0;

    var initSize = expectedSize && expectedSize > 0
      ? Math.min(expectedSize, 64 * 1024 * 1024)
      : Math.max(256, srcLen * 2);
    var out = new Uint8Array(initSize);
    var outPos = 0;

    function ensureOut(extra) {
      var needed = outPos + extra;
      if (needed <= out.length) return;
      var newLen = out.length || 256;
      while (newLen < needed) {
        newLen = newLen < 1024 * 1024 ? newLen * 2 : newLen + 1024 * 1024;
      }
      var next = new Uint8Array(newLen);
      next.set(out.subarray(0, outPos), 0);
      out = next;
    }

    function readBits(n) {
      if (n === 0) return 0;
      while (bitLen < n) {
        if (pos >= srcLen) {
          throw new Error('Unexpected end of DEFLATE stream');
        }
        bitBuf |= (src[pos++] << bitLen);
        bitLen += 8;
      }
      var val = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitLen -= n;
      return val;
    }

    function alignByte() {
      var discard = bitLen & 7;
      bitBuf >>>= discard;
      bitLen -= discard;
      // Push back any already-buffered full bytes so raw byte reads align accurately.
      while (bitLen >= 8) {
        pos--;
        bitLen -= 8;
      }
      bitBuf = 0;
    }

    function decodeSymbol(tree) {
      var code = 0;
      var first = 0;
      var index = 0;
      var counts = tree.counts;
      var symbols = tree.symbols;
      var maxBits = tree.maxBits;
      if (maxBits === 0) {
        throw new Error('Empty Huffman table in DEFLATE stream');
      }
      for (var len = 1; len <= maxBits; len++) {
        if (bitLen === 0) {
          if (pos >= srcLen) {
            throw new Error('Unexpected end of DEFLATE stream');
          }
          bitBuf = src[pos++];
          bitLen = 8;
        }
        code |= (bitBuf & 1);
        bitBuf >>>= 1;
        bitLen--;
        var count = counts[len];
        if (code - count < first) {
          return symbols[index + (code - first)];
        }
        index += count;
        first = (first + count) << 1;
        code <<= 1;
      }
      throw new Error('Invalid Huffman code in DEFLATE stream');
    }

    var isFinal = 0;
    while (!isFinal) {
      isFinal = readBits(1);
      var btype = readBits(2);

      if (btype === 0) {
        // Uncompressed stored block
        alignByte();
        if (pos + 4 > srcLen) {
          throw new Error('Truncated uncompressed DEFLATE block header');
        }
        var blockLen = src[pos] | (src[pos + 1] << 8);
        var blockNlen = src[pos + 2] | (src[pos + 3] << 8);
        pos += 4;
        if ((blockLen ^ 0xffff) !== blockNlen) {
          throw new Error('Corrupt uncompressed DEFLATE block length check');
        }
        if (pos + blockLen > srcLen) {
          throw new Error('Truncated uncompressed DEFLATE block data');
        }
        ensureOut(blockLen);
        out.set(src.subarray(pos, pos + blockLen), outPos);
        pos += blockLen;
        outPos += blockLen;
      } else if (btype === 1 || btype === 2) {
        var litLenTree, distTree;
        if (btype === 1) {
          litLenTree = FIXED_LITLEN_TREE;
          distTree = FIXED_DIST_TREE;
        } else {
          var hlit = readBits(5) + 257;
          var hdist = readBits(5) + 1;
          var hclen = readBits(4) + 4;
          if (hlit > 286 || hdist > 30) {
            throw new Error('Invalid dynamic Huffman header counts');
          }

          var clLengths = new Uint8Array(19);
          for (var i = 0; i < hclen; i++) {
            clLengths[CL_ORDER[i]] = readBits(3);
          }
          var clTree = buildHuffman(clLengths, 0, 19);

          var totalCodes = hlit + hdist;
          var codeLengths = new Uint8Array(totalCodes);
          var idx = 0;
          while (idx < totalCodes) {
            var sym = decodeSymbol(clTree);
            if (sym < 16) {
              codeLengths[idx++] = sym;
            } else if (sym === 16) {
              if (idx === 0) {
                throw new Error('Invalid repeat code 16 at start of code lengths');
              }
              var repeat16 = 3 + readBits(2);
              var prevLen = codeLengths[idx - 1];
              if (idx + repeat16 > totalCodes) {
                throw new Error('Code length repeat overflow (16)');
              }
              while (repeat16-- > 0) codeLengths[idx++] = prevLen;
            } else if (sym === 17) {
              var repeat17 = 3 + readBits(3);
              if (idx + repeat17 > totalCodes) {
                throw new Error('Code length repeat overflow (17)');
              }
              while (repeat17-- > 0) codeLengths[idx++] = 0;
            } else if (sym === 18) {
              var repeat18 = 11 + readBits(7);
              if (idx + repeat18 > totalCodes) {
                throw new Error('Code length repeat overflow (18)');
              }
              while (repeat18-- > 0) codeLengths[idx++] = 0;
            } else {
              throw new Error('Invalid code length symbol: ' + sym);
            }
          }

          litLenTree = buildHuffman(codeLengths, 0, hlit);
          distTree = buildHuffman(codeLengths, hlit, hdist);
        }

        // Decode literal/length & distance stream
        for (;;) {
          var symbol = decodeSymbol(litLenTree);
          if (symbol < 256) {
            ensureOut(1);
            out[outPos++] = symbol;
          } else if (symbol === 256) {
            break;
          } else if (symbol <= 285) {
            var lenIdx = symbol - 257;
            var matchLen = LEN_BASE[lenIdx] + readBits(LEN_EXTRA[lenIdx]);
            var distSym = decodeSymbol(distTree);
            if (distSym > 29) {
              throw new Error('Invalid distance symbol: ' + distSym);
            }
            var matchDist = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym]);
            if (matchDist > outPos) {
              throw new Error('DEFLATE distance exceeds output buffer');
            }
            ensureOut(matchLen);
            // Byte-by-byte copy handles overlapping matches (matchDist < matchLen)
            for (var k = 0; k < matchLen; k++) {
              out[outPos] = out[outPos - matchDist];
              outPos++;
            }
          } else {
            throw new Error('Invalid literal/length symbol: ' + symbol);
          }
        }
      } else {
        throw new Error('Invalid DEFLATE block type: ' + btype);
      }
    }

    return outPos === out.length ? out : out.slice(0, outPos);
  }

  // Native DecompressionStream('deflate-raw') probe
  var nativeDeflateRawSupported = null;

  function decompressNativeDeflateRaw(compressedBytes) {
    if (nativeDeflateRawSupported === false || typeof global.DecompressionStream !== 'function') {
      return Promise.resolve(null);
    }
    try {
      var ds = new global.DecompressionStream('deflate-raw');
      nativeDeflateRawSupported = true;
      var writer = ds.writable.getWriter();
      var reader = ds.readable.getReader();

      var writePromise = writer.write(compressedBytes).then(function () {
        return writer.close();
      });

      var chunks = [];
      var totalLen = 0;

      function readLoop() {
        return reader.read().then(function (res) {
          if (res.done) {
            var merged = new Uint8Array(totalLen);
            var offset = 0;
            for (var i = 0; i < chunks.length; i++) {
              merged.set(chunks[i], offset);
              offset += chunks[i].length;
            }
            return merged;
          }
          if (res.value && res.value.byteLength) {
            chunks.push(res.value);
            totalLen += res.value.byteLength;
          }
          return readLoop();
        });
      }

      return Promise.all([writePromise, readLoop()]).then(function (results) {
        return results[1];
      }).catch(function () {
        return null;
      });
    } catch (e) {
      nativeDeflateRawSupported = false;
      return Promise.resolve(null);
    }
  }

  function decompressDeflateRaw(compressedBytes, expectedSize) {
    return decompressNativeDeflateRaw(compressedBytes).then(function (result) {
      if (result && (expectedSize === 0 || result.byteLength === expectedSize || expectedSize === MAX_UINT32)) {
        return result;
      }
      return inflateRaw(compressedBytes, expectedSize);
    });
  }

  function toUint8Array(input) {
    if (input instanceof Uint8Array) {
      return input;
    }
    if (input instanceof ArrayBuffer) {
      return new Uint8Array(input);
    }
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    throw new TypeError('Zip.parse requires an ArrayBuffer or Uint8Array');
  }

  function readUint64LE(view, offset) {
    var lo = view.getUint32(offset, true);
    var hi = view.getUint32(offset + 4, true);
    return hi * 4294967296 + lo;
  }

  function decodeFileName(rawBytes, isUtf8) {
    if (typeof TextDecoder === 'function') {
      if (isUtf8) {
        return new TextDecoder('utf-8').decode(rawBytes);
      }
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(rawBytes);
      } catch (e1) {
        try {
          return new TextDecoder('gb18030').decode(rawBytes);
        } catch (e2) {
          try {
            return new TextDecoder('windows-1252').decode(rawBytes);
          } catch (e3) {
            // Fall through to manual Latin-1 decode
          }
        }
      }
    }
    var out = '';
    for (var i = 0; i < rawBytes.length; i++) {
      out += String.fromCharCode(rawBytes[i]);
    }
    return out;
  }

  function normalizePath(p) {
    if (!p) return '';
    var cleaned = String(p).replace(/\\/g, '/').replace(/^\/+/, '');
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

  function safeDecodeURIComponent(str) {
    try {
      return decodeURIComponent(str);
    } catch (e) {
      return str;
    }
  }

  function findEocdOffset(bytes, view) {
    var len = bytes.length;
    if (len < 22) return -1;
    var minOffset = Math.max(0, len - 65557);
    var fallbackOffset = -1;

    for (var pos = len - 22; pos >= minOffset; pos--) {
      if (
        bytes[pos] === 0x50 &&
        bytes[pos + 1] === 0x4b &&
        bytes[pos + 2] === 0x05 &&
        bytes[pos + 3] === 0x06
      ) {
        var commentLen = view.getUint16(pos + 20, true);
        if (pos + 22 + commentLen === len) {
          return pos;
        }
        if (fallbackOffset === -1) {
          fallbackOffset = pos;
        }
      }
    }
    return fallbackOffset;
  }

  function parseExtraFields(bytes, view, start, length, entry) {
    var pos = start;
    var end = start + length;
    var unicodeName = null;

    while (pos + 4 <= end) {
      var headerId = view.getUint16(pos, true);
      var dataSize = view.getUint16(pos + 2, true);
      pos += 4;
      if (pos + dataSize > end) break;

      if (headerId === 0x0001) {
        // ZIP64 Extended Information Extra Field
        var zPos = pos;
        if (entry.uncompressedSize === MAX_UINT32 && zPos + 8 <= pos + dataSize) {
          entry.uncompressedSize = readUint64LE(view, zPos);
          zPos += 8;
        }
        if (entry.compressedSize === MAX_UINT32 && zPos + 8 <= pos + dataSize) {
          entry.compressedSize = readUint64LE(view, zPos);
          zPos += 8;
        }
        if (entry.localHeaderOffset === MAX_UINT32 && zPos + 8 <= pos + dataSize) {
          entry.localHeaderOffset = readUint64LE(view, zPos);
          zPos += 8;
        }
      } else if (headerId === 0x7075 && dataSize > 5) {
        // Info-ZIP Unicode Path Extra Field
        var version = bytes[pos];
        if (version === 1) {
          unicodeName = decodeFileName(bytes.subarray(pos + 5, pos + dataSize), true);
        }
      }

      pos += dataSize;
    }

    return unicodeName;
  }

  function parse(arrayBuffer) {
    var bytes = toUint8Array(arrayBuffer);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    var eocdOffset = findEocdOffset(bytes, view);
    if (eocdOffset < 0) {
      throw new Error('无效的 ZIP/EPUB 文件：未找到中央目录结束标记（EOCD）。');
    }

    var totalEntries = view.getUint16(eocdOffset + 10, true);
    var cdSize = view.getUint32(eocdOffset + 12, true);
    var cdOffset = view.getUint32(eocdOffset + 16, true);

    // Handle ZIP64 EOCD if markers are maxed out
    if (
      (totalEntries === MAX_UINT16 || cdSize === MAX_UINT32 || cdOffset === MAX_UINT32) &&
      eocdOffset >= 20 &&
      view.getUint32(eocdOffset - 20, true) === SIG_ZIP64_LOCATOR
    ) {
      var zip64EocdOffset = readUint64LE(view, eocdOffset - 12);
      if (
        zip64EocdOffset + 56 <= bytes.length &&
        view.getUint32(zip64EocdOffset, true) === SIG_ZIP64_EOCD
      ) {
        totalEntries = readUint64LE(view, zip64EocdOffset + 32);
        cdSize = readUint64LE(view, zip64EocdOffset + 40);
        cdOffset = readUint64LE(view, zip64EocdOffset + 48);
      }
    }

    if (cdOffset > bytes.length || cdOffset + cdSize > bytes.length) {
      throw new Error('无效的 ZIP/EPUB 文件：中央目录偏移超出文件范围。');
    }

    var entryList = [];
    var exactMap = Object.create(null);
    var normMap = Object.create(null);
    var lowerMap = Object.create(null);

    var pos = cdOffset;
    var cdEnd = cdOffset + cdSize;
    var count = 0;

    while (pos + 46 <= cdEnd && count < totalEntries + 1024) {
      if (view.getUint32(pos, true) !== SIG_CENTRAL_DIR) {
        break;
      }

      var flags = view.getUint16(pos + 8, true);
      var method = view.getUint16(pos + 10, true);
      var crc32 = view.getUint32(pos + 16, true);
      var compressedSize = view.getUint32(pos + 20, true);
      var uncompressedSize = view.getUint32(pos + 24, true);
      var fileNameLen = view.getUint16(pos + 28, true);
      var extraLen = view.getUint16(pos + 30, true);
      var commentLen = view.getUint16(pos + 32, true);
      var localHeaderOffset = view.getUint32(pos + 42, true);

      var nameStart = pos + 46;
      var nameEnd = nameStart + fileNameLen;
      var extraEnd = nameEnd + extraLen;
      var nextPos = extraEnd + commentLen;
      if (nextPos > bytes.length) {
        break;
      }

      var isUtf8 = (flags & 0x0800) !== 0;
      var rawName = decodeFileName(bytes.subarray(nameStart, nameEnd), isUtf8);

      var entry = {
        name: rawName.replace(/\\/g, '/'),
        flags: flags,
        method: method,
        crc32: crc32,
        compressedSize: compressedSize,
        uncompressedSize: uncompressedSize,
        localHeaderOffset: localHeaderOffset
      };

      if (extraLen > 0) {
        var unicodeName = parseExtraFields(bytes, view, nameEnd, extraLen, entry);
        if (unicodeName && !isUtf8) {
          entry.name = unicodeName.replace(/\\/g, '/');
        }
      }

      var norm = normalizePath(entry.name);
      var decodedNorm = normalizePath(safeDecodeURIComponent(entry.name));

      entryList.push(entry.name);
      exactMap[entry.name] = entry;
      if (norm && !normMap[norm]) normMap[norm] = entry;
      if (decodedNorm && !normMap[decodedNorm]) normMap[decodedNorm] = entry;

      var lowerNorm = norm.toLowerCase();
      var lowerDecoded = decodedNorm.toLowerCase();
      if (lowerNorm && !lowerMap[lowerNorm]) lowerMap[lowerNorm] = entry;
      if (lowerDecoded && !lowerMap[lowerDecoded]) lowerMap[lowerDecoded] = entry;

      pos = nextPos;
      count++;
    }

    function resolveEntry(path) {
      if (!path) return null;
      var raw = String(path);
      if (exactMap[raw]) return exactMap[raw];

      var norm = normalizePath(raw);
      if (normMap[norm]) return normMap[norm];

      var decoded = normalizePath(safeDecodeURIComponent(raw));
      if (normMap[decoded]) return normMap[decoded];

      var lower = norm.toLowerCase();
      if (lowerMap[lower]) return lowerMap[lower];

      var lowerDec = decoded.toLowerCase();
      if (lowerMap[lowerDec]) return lowerMap[lowerDec];

      return null;
    }

    function listEntries() {
      return entryList.slice();
    }

    function has(path) {
      return resolveEntry(path) !== null;
    }

    function getBytes(path) {
      var entry = resolveEntry(path);
      if (!entry) {
        return Promise.resolve(null);
      }

      if (entry.name.charAt(entry.name.length - 1) === '/' && entry.uncompressedSize === 0) {
        return Promise.resolve(new Uint8Array(0));
      }

      var lh = entry.localHeaderOffset;
      if (lh + 30 > bytes.length || view.getUint32(lh, true) !== SIG_LOCAL_FILE) {
        return Promise.reject(new Error('ZIP 本地文件头损坏：' + entry.name));
      }

      var lfNameLen = view.getUint16(lh + 26, true);
      var lfExtraLen = view.getUint16(lh + 28, true);
      var dataStart = lh + 30 + lfNameLen + lfExtraLen;
      var dataEnd = dataStart + entry.compressedSize;

      if (dataStart > bytes.length || dataEnd > bytes.length) {
        return Promise.reject(new Error('ZIP 数据区越界：' + entry.name));
      }

      var compressed = bytes.subarray(dataStart, dataEnd);

      if (entry.method === 0) {
        // STORED
        return Promise.resolve(compressed.slice());
      }
      if (entry.method === 8) {
        // DEFLATE
        return decompressDeflateRaw(compressed, entry.uncompressedSize);
      }

      return Promise.reject(new Error('不支持的 ZIP 压缩算法（method=' + entry.method + '）：' + entry.name));
    }

    function getText(path) {
      return getBytes(path).then(function (data) {
        if (!data) return null;
        if (typeof TextDecoder === 'function') {
          var text = new TextDecoder('utf-8').decode(data);
          if (text.charCodeAt(0) === 0xfeff) {
            return text.slice(1);
          }
          return text;
        }
        var out = '';
        for (var i = 0; i < data.length; i++) {
          out += String.fromCharCode(data[i]);
        }
        return out;
      });
    }

    return {
      listEntries: listEntries,
      has: has,
      getBytes: getBytes,
      getText: getText
    };
  }

  GroveRead.Zip = {
    parse: parse,
    inflateRaw: inflateRaw
  };
})(typeof window !== 'undefined' ? window : globalThis);
