/* ============================================================
 * xlsx-decrypt.js — 在瀏覽器裡解開「有密碼的 Excel」（蝦皮訂單報表會加密）
 * 支援 Office 的兩種加密：Agile（Excel 2010 以後，AES＋SHA-512）與 Standard（AES-128＋SHA-1）。
 * 密碼只用在這一次解密，不會存起來。純 WebCrypto，不用外部套件。
 * ============================================================ */
const XlsxDecrypt = {
  isEncrypted(buf) { const u = new Uint8Array(buf, 0, 8); return u[0] === 0xD0 && u[1] === 0xCF && u[2] === 0x11 && u[3] === 0xE0; },

  // ---- 讀 OLE 複合文件（CFB），取出指定名稱的資料流 ----
  _cfb(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    const ss = 1 << dv.getUint16(0x1E, true), mss = 1 << dv.getUint16(0x20, true);
    const cutoff = dv.getUint32(0x38, true), END = 0xFFFFFFFA;
    const sec = n => (n + 1) * ss;
    const fatSecs = [];
    for (let i = 0; i < 109; i++) { const v = dv.getUint32(0x4C + i * 4, true); if (v < END) fatSecs.push(v); }
    let dif = dv.getUint32(0x44, true);
    for (let k = 0; dif < END && k < 1000; k++) {
      for (let i = 0; i < ss / 4 - 1; i++) { const v = dv.getUint32(sec(dif) + i * 4, true); if (v < END) fatSecs.push(v); }
      dif = dv.getUint32(sec(dif) + ss - 4, true);
    }
    const fat = []; fatSecs.forEach(s => { for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(sec(s) + i * 4, true)); });
    const chain = (start, tbl) => { const out = []; let s = start; while (s < END && out.length < 1e6) { out.push(s); s = tbl[s]; } return out; };
    const readChain = start => { const c = chain(start, fat), out = new Uint8Array(c.length * ss); c.forEach((s, i) => out.set(u8.subarray(sec(s), sec(s) + ss), i * ss)); return out; };
    const dir = readChain(dv.getUint32(0x30, true)), ddv = new DataView(dir.buffer);
    const minifat = []; { const m = dv.getUint32(0x3C, true); if (m < END) { const b = readChain(m), bdv = new DataView(b.buffer); for (let i = 0; i < b.length / 4; i++) minifat.push(bdv.getUint32(i * 4, true)); } }
    const ents = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const nl = ddv.getUint16(o + 0x40, true); if (!nl) continue;
      let name = ''; for (let i = 0; i < nl / 2 - 1; i++) name += String.fromCharCode(ddv.getUint16(o + i * 2, true));
      ents.push({ name, type: dir[o + 0x42], start: ddv.getUint32(o + 0x74, true), size: ddv.getUint32(o + 0x78, true) });
    }
    const root = ents.find(e => e.type === 5), ministream = root ? readChain(root.start) : new Uint8Array(0);
    const get = name => {
      const e = ents.find(x => x.name === name && x.type === 2); if (!e) return null;
      if (e.size < cutoff) {
        const c = chain(e.start, minifat), out = new Uint8Array(c.length * mss);
        c.forEach((s, i) => out.set(ministream.subarray(s * mss, s * mss + mss), i * mss));
        return out.subarray(0, e.size);
      }
      return readChain(e.start).subarray(0, e.size);
    };
    return get;
  },

  _cat(...a) { const n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let p = 0; a.forEach(x => { o.set(x, p); p += x.length; }); return o; },
  _le32(n) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; },
  _utf16(s) { const b = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { b[i * 2] = s.charCodeAt(i) & 255; b[i * 2 + 1] = s.charCodeAt(i) >> 8; } return b; },
  _b64(s) { const t = atob(s), b = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) b[i] = t.charCodeAt(i); return b; },
  async _hash(alg, data) { return new Uint8Array(await crypto.subtle.digest(alg, data)); },
  _fit(b, n, pad) { const o = new Uint8Array(n).fill(pad); o.set(b.subarray(0, n)); return o; },
  // AES-CBC 解密「不含填充」：WebCrypto 只吃 PKCS7，所以在尾端補一個「解出來剛好是 16 個 0x10」的區塊
  async _aesCbcNoPad(key, iv, data) {
    const k = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt', 'decrypt']);
    const last = data.length >= 16 ? data.subarray(data.length - 16) : iv;
    const extra = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv: last }, k, new Uint8Array(16).fill(16))).subarray(0, 16);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, k, this._cat(data, extra)));
  },

  async decrypt(buf, password) {
    const get = this._cfb(buf);
    const info = get('EncryptionInfo'), pkg = get('EncryptedPackage');
    if (!info || !pkg) throw new Error('看不懂這個加密檔的格式');
    const vMaj = info[0] | (info[1] << 8), vMin = info[2] | (info[3] << 8);
    const size = new DataView(pkg.buffer, pkg.byteOffset, 8).getUint32(0, true), body = pkg.subarray(8);
    let out;
    if (vMaj === 4 && vMin === 4) out = await this._agile(info, body, password);
    else if ((vMaj === 3 || vMaj === 4) && vMin === 2) out = await this._standard(info, body, password);
    else throw new Error(`不支援這種加密（版本 ${vMaj}.${vMin}），請先用 Excel 解除密碼再上傳`);
    out = out.subarray(0, size);
    if (!(out[0] === 0x50 && out[1] === 0x4B)) throw new Error('密碼不正確');
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.length);
  },

  async _agile(info, body, password) {
    const xml = new DOMParser().parseFromString(new TextDecoder().decode(info.subarray(8)), 'application/xml');
    const kd = xml.getElementsByTagName('keyData')[0];
    const ek = [...xml.getElementsByTagName('*')].find(e => e.localName === 'encryptedKey' && e.getAttribute('spinCount'));
    const alg = a => ({ SHA512: 'SHA-512', SHA384: 'SHA-384', SHA256: 'SHA-256', SHA1: 'SHA-1' })[String(a).replace('-', '')] || 'SHA-512';
    const hAlg = alg(ek.getAttribute('hashAlgorithm')), keyBytes = +ek.getAttribute('keyBits') / 8, spin = +ek.getAttribute('spinCount');
    let h = await this._hash(hAlg, this._cat(this._b64(ek.getAttribute('saltValue')), this._utf16(password)));
    for (let i = 0; i < spin; i++) h = await this._hash(hAlg, this._cat(this._le32(i), h));
    const blockKey = new Uint8Array([0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6]);
    const kk = this._fit(await this._hash(hAlg, this._cat(h, blockKey)), keyBytes, 0x36);
    const salt = this._b64(ek.getAttribute('saltValue'));
    const fileKey = (await this._aesCbcNoPad(kk, this._fit(salt, 16, 0), this._b64(ek.getAttribute('encryptedKeyValue')))).subarray(0, +kd.getAttribute('keyBits') / 8);
    const kdSalt = this._b64(kd.getAttribute('saltValue')), kdAlg = alg(kd.getAttribute('hashAlgorithm')), bs = +kd.getAttribute('blockSize') || 16;
    const parts = [];
    for (let i = 0, seg = 0; i < body.length; i += 4096, seg++) {
      const iv = this._fit(await this._hash(kdAlg, this._cat(kdSalt, this._le32(seg))), bs, 0);
      parts.push(await this._aesCbcNoPad(fileKey, iv, body.subarray(i, Math.min(i + 4096, body.length))));
    }
    return this._cat(...parts);
  },

  async _standard(info, body, password) {
    const dv = new DataView(info.buffer, info.byteOffset, info.length);
    const hsize = dv.getUint32(8, true), keyBits = dv.getUint32(12 + 16, true) || 128;
    const v = 12 + hsize, saltSize = dv.getUint32(v, true), salt = info.subarray(v + 4, v + 4 + saltSize);
    let h = await this._hash('SHA-1', this._cat(salt, this._utf16(password)));
    for (let i = 0; i < 50000; i++) h = await this._hash('SHA-1', this._cat(this._le32(i), h));
    h = await this._hash('SHA-1', this._cat(h, this._le32(0)));
    const x = async c => { const b = new Uint8Array(64).fill(c); for (let i = 0; i < h.length; i++) b[i] ^= h[i]; return this._hash('SHA-1', b); };
    const key = this._cat(await x(0x36), await x(0x5c)).subarray(0, keyBits / 8);
    // AES-ECB：用 CBC（IV＝0）解，再把每個區塊和前一個密文區塊 XOR 回來
    const n = body.length - (body.length % 16), data = body.subarray(0, n);
    const p = await this._aesCbcNoPad(key, new Uint8Array(16), data);
    for (let i = 16; i < n; i++) p[i] ^= data[i - 16];
    return p;
  },
};
