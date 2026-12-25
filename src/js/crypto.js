(function () {
  const GroveRead = (window.GroveRead = window.GroveRead || {});

  const PBKDF2_ITERATIONS = 120000;
  const SALT_BYTES = 16;
  const IV_BYTES = 12;
  const DEFAULT_FORMAT_TAG = 'groveread-e2ee-v1';
  const GROVEDAY_FORMAT_TAG = 'groveday-e2ee-v1';
  const KNOWN_E2EE_FORMATS = [DEFAULT_FORMAT_TAG, GROVEDAY_FORMAT_TAG];

  // 9216 = 3 * 3072: divisible by 3 so intermediate chunks have no '=' padding,
  // and well below Safari/WebKit Function.prototype.apply argument limits.
  const ENCODE_CHUNK_BYTES = 9216;
  // 12288 = 4 * 3072: divisible by 4 for chunked base64 decoding.
  const DECODE_CHUNK_CHARS = 12288;

  function isWebCryptoAvailable() {
    return !!(typeof window !== 'undefined' && window.crypto && window.crypto.subtle);
  }

  function toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    throw new TypeError('Expected Uint8Array or ArrayBuffer');
  }

  /**
   * Chunked Uint8Array/ArrayBuffer -> Base64 encoder safe for 25MB+ binaries
   * without call-stack overflow or excessive intermediate string allocation.
   */
  function bytesToBase64(input) {
    const bytes = toUint8Array(input);
    const len = bytes.length;
    if (len === 0) return '';

    const parts = [];
    for (let offset = 0; offset < len; offset += ENCODE_CHUNK_BYTES) {
      const end = Math.min(offset + ENCODE_CHUNK_BYTES, len);
      const slice = bytes.subarray(offset, end);
      const bin = String.fromCharCode.apply(null, slice);
      parts.push(btoa(bin));
    }
    return parts.join('');
  }

  /**
   * Chunked Base64 -> Uint8Array decoder that tolerates whitespace/newlines
   * (such as GitHub Contents/Blob API responses) and handles large binaries safely.
   */
  function base64ToBytes(b64) {
    let clean = String(b64 || '').replace(/\s+/g, '');
    if (!clean) return new Uint8Array(0);

    const mod = clean.length % 4;
    if (mod === 1) {
      throw new Error('Base64 数据长度无效，无法解码。');
    }
    if (mod > 0) {
      clean += '='.repeat(4 - mod);
    }

    const padding = clean.endsWith('==') ? 2 : (clean.endsWith('=') ? 1 : 0);
    const totalBytes = Math.floor((clean.length * 3) / 4) - padding;
    const out = new Uint8Array(totalBytes);

    let outOffset = 0;
    for (let pos = 0; pos < clean.length; pos += DECODE_CHUNK_CHARS) {
      const chunk = clean.slice(pos, Math.min(pos + DECODE_CHUNK_CHARS, clean.length));
      const bin = atob(chunk);
      for (let i = 0; i < bin.length; i++) {
        out[outOffset++] = bin.charCodeAt(i);
      }
    }
    return out;
  }

  async function deriveAesKey(passphrase, saltBytes) {
    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    return window.crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256'
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  function isEncryptedEnvelope(obj, expectedFormatTag) {
    if (!obj || typeof obj !== 'object' || typeof obj.format !== 'string') {
      return false;
    }
    if (KNOWN_E2EE_FORMATS.indexOf(obj.format) !== -1) {
      return true;
    }
    if (expectedFormatTag && obj.format === expectedFormatTag) {
      return true;
    }
    return false;
  }

  /**
   * Encrypts a JSON-serializable object using PBKDF2(120000, SHA-256) + AES-256-GCM
   * matching GroveDay's exact wire format. Returns plaintext JSON if passphrase is empty.
   */
  async function encryptJson(payloadObj, passphrase, formatTag) {
    const jsonStr = JSON.stringify(payloadObj);
    const cleanPass = typeof passphrase === 'string' ? passphrase : '';
    if (!cleanPass) return jsonStr;

    if (!isWebCryptoAvailable()) {
      throw new Error('当前页面非 HTTPS/localhost 环境，浏览器不支持端到端加密。请清空“同步暗号”直接用私有 Gist 同步，或在 HTTPS 网址下使用加密。');
    }

    const salt = window.crypto.getRandomValues(new Uint8Array(SALT_BYTES));
    const iv = window.crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const key = await deriveAesKey(cleanPass, salt);
    const enc = new TextEncoder();
    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      enc.encode(jsonStr)
    );

    return JSON.stringify({
      format: formatTag || DEFAULT_FORMAT_TAG,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf))
    }, null, 2);
  }

  /**
   * Decrypts plaintext JSON or an encrypted envelope ('groveread-e2ee-v1' / 'groveday-e2ee-v1').
   * Returns null for empty input; throws clear Chinese errors when passphrase is missing/wrong
   * or Web Crypto is unavailable.
   */
  async function decryptJson(rawText, passphrase, expectedFormatTag) {
    if (!rawText || !String(rawText).trim()) return null;

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      throw new Error('云端 Gist 数据格式损坏，无法解析 JSON。');
    }

    if (isEncryptedEnvelope(parsed, expectedFormatTag)) {
      const cleanPass = typeof passphrase === 'string' ? passphrase : '';
      if (!cleanPass) {
        throw new Error('云端数据已开启加密保护，请填写你设置的「同步暗号」后再试。');
      }
      if (!isWebCryptoAvailable()) {
        throw new Error('当前环境不支持 Web Crypto 解密，请在 HTTPS 或 localhost 下打开后再试。');
      }
      if (!parsed.salt || !parsed.iv || !parsed.ciphertext) {
        throw new Error('云端加密数据缺少必要字段，无法解密。');
      }
      try {
        const salt = base64ToBytes(parsed.salt);
        const iv = base64ToBytes(parsed.iv);
        const cipherBytes = base64ToBytes(parsed.ciphertext);
        const key = await deriveAesKey(cleanPass, salt);
        const plainBuf = await window.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          key,
          cipherBytes
        );
        return JSON.parse(new TextDecoder().decode(plainBuf));
      } catch (err) {
        throw new Error('「同步暗号」不正确，无法解密云端数据，请核对后重试。');
      }
    }

    return parsed;
  }

  GroveRead.Crypto = {
    PBKDF2_ITERATIONS,
    DEFAULT_FORMAT_TAG,
    GROVEDAY_FORMAT_TAG,
    isWebCryptoAvailable,
    isEncryptedEnvelope,
    bytesToBase64,
    base64ToBytes,
    encryptJson,
    decryptJson
  };
})();
