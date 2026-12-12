'use strict';
const crypto = require('crypto');

// ---------- config ----------
const MAX_FAILS = 10;                 // galat PIN ki limit (15 min ke liye lock)
const TOKEN_DAYS = 14;
const P = 'onshelf2:';
const K = {
  users: P + 'users',
  dates: P + 'dates',
  sess: (d) => P + 'sess:' + d,
  sv: (d) => P + 'sv:' + d,
  open: (l) => P + 'open:' + l,
  draft: (l, dev) => P + 'draft:' + l + ':' + dev,
  rl: (l) => P + 'rl:' + l,
  cid: (l, c) => P + 'cid:' + l + ':' + c,
  settings: P + 'settings',
};

// ---------- redis (retry ke saath) ----------
let _redis = null;
function client() {
  if (_redis) return _redis;
  const { Redis } = require('@upstash/redis');
  _redis = new Redis({
    url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
    token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
  });
  return _redis;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry(fn) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await sleep(120 * (i + 1));
    }
  }
  throw last;
}
const db = {
  get: (k) => retry(() => client().get(k)),
  set: (k, v, o) => retry(() => client().set(k, v, o)),
  del: (...k) => retry(() => client().del(...k)),
  incr: (k) => retry(() => client().incr(k)),
  expire: (k, s) => retry(() => client().expire(k, s)),
  hget: (k, f) => retry(() => client().hget(k, f)),
  hset: (k, o) => retry(() => client().hset(k, o)),
  hdel: (k, ...f) => (f.length ? retry(() => client().hdel(k, ...f)) : Promise.resolve(0)),
  hgetall: (k) => retry(() => client().hgetall(k)),
  sadd: (k, ...m) => retry(() => client().sadd(k, ...m)),
  smembers: (k) => retry(() => client().smembers(k)),
};
const parse = (v) => {
  if (v == null) return null;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v);
    } catch (e) {
      return null;
    }
  }
  return v;
};

// ---------- time (server ek hi timezone use karta hai) ----------
function tzOff() {
  const n = parseInt(process.env.APP_TZ_OFFSET, 10);
  return Number.isFinite(n) ? n : 330; // India (IST) default
}
const pad = (n) => String(n).padStart(2, '0');
function dateKey(ts) {
  const d = new Date(ts + tzOff() * 60000);
  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}
function hm(ts) {
  const d = new Date(ts + tzOff() * 60000);
  return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
}
const isDateKey = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T00:00:00Z'));
function addDays(k, n) {
  const [y, m, d] = k.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
function dayEnd(k) {
  const [y, m, d] = k.split('-').map(Number);
  return Date.UTC(y, m - 1, d, 23, 59, 59, 999) - tzOff() * 60000;
}
function isoWeek(k) {
  const [y, m, d] = k.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const wd = (t.getUTCDay() + 6) % 7;
  const monday = new Date(t.getTime() - wd * 86400000);
  const thu = new Date(monday.getTime() + 3 * 86400000);
  const jan1 = Date.UTC(thu.getUTCFullYear(), 0, 1);
  const week = Math.floor((thu.getTime() - jan1) / (7 * 86400000)) + 1;
  const mk = monday.getUTCFullYear() + '-' + pad(monday.getUTCMonth() + 1) + '-' + pad(monday.getUTCDate());
  return { year: thu.getUTCFullYear(), week, label: thu.getUTCFullYear() + '-W' + pad(week), monday: mk, sunday: addDays(mk, 6) };
}

// ---------- ids (date id ke andar hi hoti hai) ----------
const rand = (n = 6) => crypto.randomBytes(8).toString('hex').slice(0, n);
const newSid = (date) => 's' + date.replace(/-/g, '') + '_' + rand();
const newSaveId = (date) => 'v' + date.replace(/-/g, '') + '_' + rand();
function dateFromId(id) {
  const m = /^[sv](\d{4})(\d{2})(\d{2})_[a-f0-9]{4,}$/.exec(String(id || ''));
  return m ? m[1] + '-' + m[2] + '-' + m[3] : null;
}

// ---------- scanner settings (admin tay karta hai) ----------
const FORMATS = ['CODE_128', 'CODE_39', 'CODE_93', 'ITF', 'EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'QR_CODE', 'DATA_MATRIX', 'CODABAR'];
const DEFAULT_SETTINGS = { formats: ['CODE_128', 'CODE_39', 'EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'QR_CODE', 'DATA_MATRIX'], votes: 3, minLen: 0, maxLen: 0, digitsOnly: false };
function cleanSettings(s) {
  s = s && typeof s === 'object' ? s : {};
  const fm = Array.isArray(s.formats) ? [...new Set(s.formats.filter((f) => FORMATS.includes(f)))] : [];
  const n = (v, lo, hi, d) => { const x = parseInt(v, 10); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  const minLen = n(s.minLen, 0, 128, 0);
  let maxLen = n(s.maxLen, 0, 128, 0);
  if (maxLen && maxLen < minLen) maxLen = minLen;
  return { formats: fm.length ? fm : DEFAULT_SETTINGS.formats.slice(), votes: n(s.votes, 1, 6, 3), minLen, maxLen, digitsOnly: !!s.digitsOnly };
}
async function getSettings() {
  try { return cleanSettings(parse(await db.get(K.settings)) || {}); } catch (e) { return cleanSettings({}); }
}

// ---------- cleaning ----------
const stripCtl = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '');
function normName(s) {
  return stripCtl(s).normalize('NFKC').replace(/\s+/g, ' ').trim().slice(0, 30);
}
const nameOk = (n) => /^[\p{L}\p{M}\p{N} ._-]{2,30}$/u.test(n);
const pinOk = (p) => /^\S{4,20}$/.test(String(p || ''));
function cleanItems(arr) {
  if (!Array.isArray(arr)) return { items: [], rows: 0 };
  const m = new Map();
  let rows = 0;
  for (const i of arr.slice(0, 500)) {
    const sku = stripCtl(i && i.sku).trim().toUpperCase().slice(0, 64);
    if (!sku) continue;
    rows++;
    const q = Math.min(100000, Math.max(1, parseInt(i.qty, 10) || 1));
    m.set(sku, (m.get(sku) || 0) + q);
  }
  return { items: [...m.entries()].map(([sku, qty]) => ({ sku, qty })), rows };
}
const cleanBin = (s) => stripCtl(s).trim().toUpperCase().slice(0, 40);

// ---------- pin hashing ----------
function scrypt(pin, salt) {
  return new Promise((res, rej) => crypto.scrypt(String(pin), salt, 32, (e, k) => (e ? rej(e) : res(k))));
}
async function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, hash: (await scrypt(pin, salt)).toString('hex') };
}
async function checkPin(pin, rec) {
  const h = await scrypt(pin, rec.salt);
  const a = Buffer.from(rec.hash, 'hex');
  return a.length === h.length && crypto.timingSafeEqual(a, h);
}
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const safeEq = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));

// ---------- token ----------
const b64 = (b) => Buffer.from(b).toString('base64url');
function secret() {
  return crypto.createHmac('sha256', 'onshelf-v2-token').update(String(process.env.APP_PIN || '')).digest();
}
function signToken(payload) {
  const body = b64(JSON.stringify(payload));
  return body + '.' + crypto.createHmac('sha256', secret()).update(body).digest('base64url');
}
function verifyToken(tok) {
  const [body, sig] = String(tok || '').split('.');
  if (!body || !sig) return null;
  const good = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  const a = Buffer.from(sig), b = Buffer.from(good);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p && p.exp > Date.now() ? p : null;
  } catch (e) {
    return null;
  }
}
const makeToken = (l, nm, master) => signToken({ l, nm, m: master ? 1 : 0, exp: Date.now() + TOKEN_DAYS * 86400000 });

// ---------- http helpers ----------
function send(res, code, obj) {
  res.status(code).json(obj);
}
function getBody(req) {
  const b = req.body;
  if (b && typeof b === 'object') return b;
  if (typeof b === 'string') {
    try {
      return JSON.parse(b);
    } catch (e) {}
  }
  return {};
}
// har request: token check + (fresh=true to user abhi bhi active/role check)
async function authenticate(req, res, opts = {}) {
  if (!process.env.APP_PIN) {
    send(res, 500, { error: 'app_pin_missing' });
    return null;
  }
  const h = String((req.headers && (req.headers.authorization || req.headers.Authorization)) || '');
  const tok = h.startsWith('Bearer ') ? h.slice(7) : '';
  const p = verifyToken(tok);
  if (!p) {
    send(res, 401, { error: 'unauthorized' });
    return null;
  }
  let ctx;
  if (p.m) ctx = { lname: 'admin', name: 'Admin', role: 'admin', canRemove: true, master: true };
  else {
    const rec = opts.fresh === false ? { name: p.nm, role: 'user', active: true } : parse(await db.hget(K.users, p.l));
    if (!rec) {
      send(res, 401, { error: 'user_removed' });
      return null;
    }
    if (rec.active === false) {
      send(res, 401, { error: 'user_disabled' });
      return null;
    }
    ctx = { lname: p.l, name: rec.name || p.nm, role: rec.role === 'admin' ? 'admin' : 'user', canRemove: rec.role === 'admin' || !!rec.canRemove };
  }
  if (opts.admin && ctx.role !== 'admin') {
    send(res, 403, { error: 'forbidden' });
    return null;
  }
  return ctx;
}
// handler ko try/catch me lapeto: server crash nahi hoga
const route = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    console.error('API error', req.url, e && e.stack ? e.stack : e);
    if (!res.headersSent) send(res, 500, { error: 'server_error' });
  }
};

module.exports = {
  K, db, parse, MAX_FAILS, TOKEN_DAYS, tzOff, pad, dateKey, hm, isDateKey, addDays, daysBetween, dayEnd, isoWeek,
  FORMATS, cleanSettings, getSettings, rand, newSid, newSaveId, dateFromId, stripCtl, normName, nameOk, pinOk, cleanItems, cleanBin,
  hashPin, checkPin, safeEq, makeToken, signToken, verifyToken, send, getBody, authenticate, route,
};
