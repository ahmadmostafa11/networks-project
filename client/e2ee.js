/* e2ee.js - Student 4: client-side AES-256-CBC + SHA-256 (pure JS, works on plain http:// phones
   where crypto.subtle is unavailable). Wire format: "E2E1:" + base64(IV[16] + ciphertext). */
const E2EE = (() => {
  // ---------- SHA-256 (key derivation) ----------
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function sha256(bytes) {
    const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
    m.set(bytes); m[l] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(n - 8, Math.floor(l / 0x20000000)); dv.setUint32(n - 4, (l << 3) >>> 0);
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const w = new Uint32Array(64), rr = (x, c) => (x >>> c) | (x << (32 - c));
    for (let o = 0; o < n; o += 64) {
      for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = rr(w[i-15],7) ^ rr(w[i-15],18) ^ (w[i-15] >>> 3), s1 = rr(w[i-2],17) ^ rr(w[i-2],19) ^ (w[i-2] >>> 10);
        w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0;
      }
      let [a,b,c,d,e,f,g,h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (rr(e,6)^rr(e,11)^rr(e,25)) + ((e&f)^(~e&g)) + K[i] + w[i]) | 0;
        const t2 = ((rr(a,2)^rr(a,13)^rr(a,22)) + ((a&b)^(a&c)^(b&c))) | 0;
        h=g; g=f; f=e; e=(d+t1)|0; d=c; c=b; b=a; a=(t1+t2)|0;
      }
      H[0]+=a; H[1]+=b; H[2]+=c; H[3]+=d; H[4]+=e; H[5]+=f; H[6]+=g; H[7]+=h;
    }
    const out = new Uint8Array(32), ov = new DataView(out.buffer);
    H.forEach((v, i) => ov.setUint32(i * 4, v)); return out;
  }

  // ---------- AES-256 block cipher ----------
  const SBOX = new Uint8Array(256), INV = new Uint8Array(256);
  (function init() {
    let p = 1, q = 1;
    do {
      p = p ^ ((p << 1) & 0xff) ^ (p & 0x80 ? 0x1b : 0);
      q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff; if (q & 0x80) q ^= 0x09;
      const x = q ^ ((q<<1|q>>7)&0xff) ^ ((q<<2|q>>6)&0xff) ^ ((q<<3|q>>5)&0xff) ^ ((q<<4|q>>4)&0xff);
      SBOX[p] = x ^ 0x63; INV[x ^ 0x63] = p;
    } while (p !== 1);
    SBOX[0] = 0x63; INV[0x63] = 0;
  })();
  const xt = (a) => ((a << 1) ^ (a & 0x80 ? 0x1b : 0)) & 0xff;
  const mul = (a, b) => { let r = 0; while (b) { if (b & 1) r ^= a; a = xt(a); b >>= 1; } return r; };

  function expandKey(key) { // 32-byte key -> 15 round keys (240 bytes)
    const w = new Uint8Array(240); w.set(key);
    let rcon = 1;
    for (let i = 32; i < 240; i += 4) {
      let t = w.slice(i - 4, i);
      if (i % 32 === 0) { t = [SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]; rcon = xt(rcon); }
      else if (i % 32 === 16) t = t.map((x) => SBOX[x]);
      for (let j = 0; j < 4; j++) w[i + j] = w[i - 32 + j] ^ t[j];
    }
    return w;
  }
  const addRK = (s, w, r) => { for (let i = 0; i < 16; i++) s[i] ^= w[r * 16 + i]; };
  function encBlock(s, w) {
    addRK(s, w, 0);
    for (let r = 1; r <= 14; r++) {
      const t = new Uint8Array(16);
      for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) t[c * 4 + row] = SBOX[s[((c + row) % 4) * 4 + row]];
      if (r < 14) for (let c = 0; c < 4; c++) {
        const a = t.slice(c * 4, c * 4 + 4);
        for (let k = 0; k < 4; k++) s[c*4+k] = xt(a[k]) ^ (xt(a[(k+1)%4]) ^ a[(k+1)%4]) ^ a[(k+2)%4] ^ a[(k+3)%4];
      } else s.set(t);
      addRK(s, w, r);
    }
  }
  function decBlock(s, w) {
    addRK(s, w, 14);
    for (let r = 13; r >= 0; r--) {
      const t = new Uint8Array(16);
      for (let c = 0; c < 4; c++) for (let row = 0; row < 4; row++) t[((c + row) % 4) * 4 + row] = INV[s[c * 4 + row]];
      s.set(t); addRK(s, w, r);
      if (r > 0) for (let c = 0; c < 4; c++) {
        const a = s.slice(c * 4, c * 4 + 4);
        for (let k = 0; k < 4; k++) s[c*4+k] = mul(a[k],14) ^ mul(a[(k+1)%4],11) ^ mul(a[(k+2)%4],13) ^ mul(a[(k+3)%4],9);
      }
    }
  }

  // ---------- CBC + PKCS7 + helpers ----------
  const enc = new TextEncoder(), dec = new TextDecoder();
  const toB64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const fromB64 = (b) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  const randomBytes = (n) => { const u = new Uint8Array(n); (self.crypto || window.crypto).getRandomValues(u); return u; };
  let keyBytes = null, roundKeys = null, enabled = false;
  const PREFIX = 'E2E1:';

  /** Derive a 256-bit key from the shared team passphrase (SHA-256, 10k iterations). */
  function setPassphrase(pass) {
    let h = enc.encode('csen503-e2ee:' + pass);
    for (let i = 0; i < 10000; i++) h = sha256(h);
    keyBytes = h; roundKeys = expandKey(h);
  }
  /** Encrypt plaintext -> "E2E1:" + base64(IV + ciphertext). Fresh random IV per message. */
  function encrypt(text) {
    if (!roundKeys) throw new Error('Set the shared key first');
    const data = enc.encode(text), pad = 16 - (data.length % 16);
    const buf = new Uint8Array(data.length + pad); buf.set(data); buf.fill(pad, data.length);
    const out = new Uint8Array(16 + buf.length), iv = randomBytes(16); out.set(iv);
    let prev = iv;
    for (let o = 0; o < buf.length; o += 16) {
      const blk = buf.slice(o, o + 16); for (let i = 0; i < 16; i++) blk[i] ^= prev[i];
      encBlock(blk, roundKeys); out.set(blk, 16 + o); prev = blk;
    }
    return PREFIX + toB64(out);
  }
  /** Decrypt; returns plaintext, or null on wrong key / corrupt data. Non-encrypted text is returned as-is. */
  function decrypt(text) {
    if (typeof text !== 'string' || !text.startsWith(PREFIX)) return text;
    if (!roundKeys) return null;
    try {
      const raw = fromB64(text.slice(PREFIX.length));
      if (raw.length < 32 || raw.length % 16) return null;
      const out = new Uint8Array(raw.length - 16);
      for (let o = 16; o < raw.length; o += 16) {
        const blk = raw.slice(o, o + 16); decBlock(blk, roundKeys);
        for (let i = 0; i < 16; i++) out[o - 16 + i] = blk[i] ^ raw[o - 16 + i];
      }
      const pad = out[out.length - 1];
      if (pad < 1 || pad > 16) return null;
      for (let i = out.length - pad; i < out.length; i++) if (out[i] !== pad) return null; // every padding byte must equal pad
      return dec.decode(out.subarray(0, out.length - pad), { fatal: true });
    } catch (e) { return null; }
  }
  const isEncrypted = (t) => typeof t === 'string' && t.startsWith(PREFIX);
  return { setPassphrase, encrypt, decrypt, isEncrypted, sha256,
           get ready() { return !!roundKeys; }, get enabled() { return enabled; }, set enabled(v) { enabled = !!v; } };
})();
if (typeof module !== 'undefined') module.exports = E2EE;
