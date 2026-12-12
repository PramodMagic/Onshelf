'use strict';
const L = require('./_lib');
const { K, db, parse } = L;

// User ka chalu (open) onshelf dhundo; na ho to naya banao.
// Pehle session likhte hain, phir pointer (NX) -> do device ek saath save karein to bhi ek hi session bante hain.
async function ensureOpenSession(ctx, now) {
  const today = L.dateKey(now);
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = await db.get(K.open(ctx.lname));
    if (cur) {
      const date = L.dateFromId(String(cur));
      const m = date ? parse(await db.hget(K.sess(date), String(cur))) : null;
      if (m && m.status === 'open') {
        if (date === today) return { sid: String(cur), date, ts: m.ts };
        // kal ka bhoola hua onshelf: us din ke end par band karo, aaj ka naya shuru karo
        m.status = 'done';
        m.end = L.dayEnd(date);
        m.auto = 1;
        await db.hset(K.sess(date), { [String(cur)]: m });
      }
      await db.del(K.open(ctx.lname));
    }
    const sid = L.newSid(today);
    const meta = { u: ctx.lname, nm: ctx.name, ts: now, end: null, status: 'open' };
    await db.hset(K.sess(today), { [sid]: meta });
    const got = await db.set(K.open(ctx.lname), sid, { nx: true });
    if (got) {
      await db.sadd(K.dates, today);
      return { sid, date: today, ts: now };
    }
    await db.hdel(K.sess(today), sid); // doosra request jeet gaya, apna orphan hatao
  }
  throw new Error('session_create_failed');
}

async function closeSession(sid, now, auto) {
  const date = L.dateFromId(sid);
  if (!date) return null;
  const m = parse(await db.hget(K.sess(date), sid));
  if (!m) return null;
  if (m.status === 'open') {
    m.status = 'done';
    m.end = now;
    if (auto) m.auto = 1;
    await db.hset(K.sess(date), { [sid]: m });
  }
  const cur = await db.get(K.open(m.u));
  if (cur && String(cur) === sid) await db.del(K.open(m.u));
  return { id: sid, date, ...m };
}

// from..to (dono shamil) ke sessions + saves. userL de to sirf us user ke.
async function loadSessions(from, to, userL) {
  const all = ((await db.smembers(K.dates)) || []).map(String).filter((d) => d >= from && d <= to).sort();
  const out = [];
  for (let i = 0; i < all.length; i += 8) {
    const part = all.slice(i, i + 8);
    const res = await Promise.all(part.map(async (d) => [d, (await db.hgetall(K.sess(d))) || {}, (await db.hgetall(K.sv(d))) || {}]));
    for (const [date, sh, vh] of res) {
      const bySid = new Map();
      for (const [id, v] of Object.entries(vh)) {
        const s = parse(v);
        if (!s || !s.sid) continue;
        if (!bySid.has(s.sid)) bySid.set(s.sid, []);
        bySid.get(s.sid).push({ id, bin: s.bin, items: s.items || [], ts: s.ts, ed: s.ed || 0 });
      }
      for (const [id, v] of Object.entries(sh)) {
        const m = parse(v);
        if (!m) continue;
        if (userL && m.u !== userL) continue;
        const saves = (bySid.get(id) || []).sort((a, b) => a.ts - b.ts);
        out.push({ id, date, u: m.u, nm: m.nm, ts: m.ts, end: m.end || null, status: m.status, auto: m.auto ? 1 : 0, saves });
      }
    }
  }
  // har (date,user) ke sessions ko 1,2,3 number
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ts - b.ts));
  const cnt = {};
  for (const s of out) {
    const k = s.date + '|' + s.u;
    cnt[k] = (cnt[k] || 0) + 1;
    s.n = cnt[k];
  }
  return out;
}

module.exports = { ensureOpenSession, closeSession, loadSessions };
