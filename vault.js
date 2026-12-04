// DiaCare Vault v1 — تشفير سيادي محلي. بلا DOM ولا شبكة. المفتاح لا يُخزَّن إلا ملفوفاً بعبارة المرور.
// DEK عشوائي (AES-GCM 256) يُلفّ بـ KEK مشتق بـ PBKDF2-SHA256 من عبارة المرور، ومرة ثانية من مفتاح استرداد.
const te = new TextEncoder(), td = new TextDecoder();
const AAD = te.encode('diacare-vault-v1');
const rand = n => crypto.getRandomValues(new Uint8Array(n));
export const toB64 = u => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
export const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32(u8) { let bits = 0, val = 0, out = ''; for (const b of u8) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } val &= (1 << bits) - 1; } return out; }
const normRecovery = s => String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');

export function checkPassphrase(p) {
  p = String(p || '');
  if (p.length < 10) return { ok: false, reason: 'عبارة المرور أقل من 10 أحرف.' };
  if (new Set(p).size < 5) return { ok: false, reason: 'عبارة المرور متكررة وسهلة التخمين.' };
  return { ok: true };
}

export function memoryStore() { let v = null; return { get: async () => v, set: async x => { v = x; }, del: async () => { v = null; } }; }
export function idbMetaStore(dbName = 'diacare-vault-v1') {
  const open = () => new Promise((res, rej) => { const r = indexedDB.open(dbName, 1); r.onupgradeneeded = () => r.result.createObjectStore('meta'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const run = async (mode, fn) => { const db = await open(); try { return await new Promise((res, rej) => { const tx = db.transaction('meta', mode); const rq = fn(tx.objectStore('meta')); tx.oncomplete = () => res(rq && rq.result); tx.onerror = () => rej(tx.error); }); } finally { db.close(); } };
  return { get: () => run('readonly', s => s.get('vault')), set: v => run('readwrite', s => s.put(v, 'vault')), del: () => run('readwrite', s => s.delete('vault')) };
}

export function createVault(store, { iterations = 600000 } = {}) {
  let dek = null;
  const kdf = async (secret, salt, iter) => {
    const base = await crypto.subtle.importKey('raw', te.encode(String(secret).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt']);
  };
  const wrap = async (key, kek) => { const iv = rand(12); const w = await crypto.subtle.wrapKey('raw', key, kek, { name: 'AES-GCM', iv, additionalData: AAD }); return { iv: toB64(iv), wrapped: toB64(new Uint8Array(w)) }; };
  const unwrap = (rec, kek, extractable) => crypto.subtle.unwrapKey('raw', fromB64(rec.wrapped), kek, { name: 'AES-GCM', iv: fromB64(rec.iv), additionalData: AAD }, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);
  const section = async (secret, key, iter) => { const salt = rand(16); return { salt: toB64(salt), ...(await wrap(key, await kdf(secret, salt, iter))) }; };
  const open = async (meta, field, secret, extractable) => {
    try { return await unwrap(meta[field], await kdf(secret, fromB64(meta[field].salt), meta.iter), extractable); }
    catch { throw new Error('BAD_SECRET'); }
  };
  const getMeta = async () => { const m = await store.get(); if (!m) throw new Error('NO_VAULT'); return m; };

  return {
    exists: async () => !!(await store.get()),
    isUnlocked: () => !!dek,
    async create(passphrase) {
      if (await store.get()) throw new Error('VAULT_EXISTS');
      const c = checkPassphrase(passphrase); if (!c.ok) throw new Error('WEAK_PASSPHRASE');
      const raw = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
      const rk = b32(rand(20));
      const meta = { v: 1, kdf: 'PBKDF2-SHA256', iter: iterations, pass: await section(passphrase, raw, iterations), recovery: await section(rk, raw, iterations), createdAt: Date.now() };
      await store.set(meta);
      dek = await open(meta, 'pass', passphrase, false);
      return { recoveryKey: rk.match(/.{4}/g).join('-') };
    },
    async unlock(passphrase) { dek = await open(await getMeta(), 'pass', passphrase, false); },
    // يفتح بمفتاح الاسترداد ويضبط عبارة مرور جديدة في نفس الخطوة.
    async resetPassphrase(recoveryKey, newPassphrase) {
      if (!checkPassphrase(newPassphrase).ok) throw new Error('WEAK_PASSPHRASE');
      const meta = await getMeta(); const raw = await open(meta, 'recovery', normRecovery(recoveryKey), true);
      await store.set({ ...meta, pass: await section(newPassphrase, raw, meta.iter) });
      dek = await open(await getMeta(), 'pass', newPassphrase, false);
    },
    async changePassphrase(oldP, newP) {
      if (!checkPassphrase(newP).ok) throw new Error('WEAK_PASSPHRASE');
      const meta = await getMeta(); const raw = await open(meta, 'pass', oldP, true);
      await store.set({ ...meta, pass: await section(newP, raw, meta.iter) });
    },
    lock() { dek = null; },
    async destroy() { dek = null; await store.del(); },
    async encrypt(text) {
      if (!dek) throw new Error('VAULT_LOCKED');
      const iv = rand(12); const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, dek, te.encode(text));
      return 'v1.' + toB64(iv) + '.' + toB64(new Uint8Array(ct));
    },
    async decrypt(payload) {
      if (!dek) throw new Error('VAULT_LOCKED');
      const [tag, iv, ct] = String(payload).split('.');
      if (tag !== 'v1' || !iv || !ct) throw new Error('BAD_FORMAT');
      try { return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: AAD }, dek, fromB64(ct))); }
      catch { throw new Error('CORRUPT_OR_TAMPERED'); }
    },
    // نسخة احتياطية محمولة: مفتاحها من عبارة المرور فقط، فتُفتح على أي جهاز.
    async exportBackup(text, passphrase) {
      const salt = rand(16), iv = rand(12), key = await kdf(passphrase, salt, iterations);
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, te.encode(text));
      return JSON.stringify({ format: 'diacare-backup', v: 1, kdf: 'PBKDF2-SHA256', iter: iterations, salt: toB64(salt), iv: toB64(iv), ct: toB64(new Uint8Array(ct)) });
    },
    async importBackup(fileText, passphrase) {
      const b = JSON.parse(fileText); if (b.format !== 'diacare-backup') throw new Error('BAD_FORMAT');
      try { const key = await kdf(passphrase, fromB64(b.salt), b.iter); return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(b.iv), additionalData: AAD }, key, fromB64(b.ct))); }
      catch { throw new Error('BAD_SECRET'); }
    },
    async requestPersistence() { try { return !!(await navigator.storage?.persist?.()); } catch { return false; } },
  };
}
