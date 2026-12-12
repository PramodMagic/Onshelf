'use strict';
const L = require('./_lib');
const S = require('./_store');
const { K, db, parse, send, route } = L;

const devOk = (d) => /^[a-zA-Z0-9]{6,40}$/.test(String(d || ''));

// GET ?draft=1&dev=..  -> abhi scan ho rahi (unsaved) bin ka backup
// POST {action: save | complete | edit | draft | delete_save | delete_session | admin_complete}
module.exports = route(async (req, res) => {
  if (req.method === 'GET') {
    const ctx = await L.authenticate(req, res, { fresh: false });
    if (!ctx) return;
    const dev = req.query && req.query.dev;
    if (!devOk(dev)) return send(res, 400, { error: 'bad_request' });
    const d = parse(await db.get(K.draft(ctx.lname, dev)));
    res.setHeader('Cache-Control', 'no-store');
    return send(res, 200, d && d.bin ? { bin: d.bin, items: d.items || [] } : {});
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  const b = L.getBody(req);
  const act = b.action;

  if (act === 'draft') {
    const ctx = await L.authenticate(req, res, { fresh: false });
    if (!ctx) return;
    if (!devOk(b.dev)) return send(res, 400, { error: 'bad_request' });
    const bin = L.cleanBin(b.bin);
    const { items } = L.cleanItems(b.items);
    await db.set(K.draft(ctx.lname, b.dev), { bin, items }, { ex: 7 * 86400 });
    return send(res, 200, { ok: true });
  }

  const ctx = await L.authenticate(req, res);
  if (!ctx) return;

  if (act === 'save') {
    const bin = L.cleanBin(b.bin);
    const { items } = L.cleanItems(b.items);
    if (!bin || !items.length) return send(res, 400, { error: 'bin_or_items_missing' });
    // cid: ek hi "Save" dabane ka pehchaan-patra. Network atakne par retry/dobara request ho
    // (chahe ek saath hi aaye) to bin sirf ek baar save hoti hai.
    const cid = /^[a-zA-Z0-9_-]{8,64}$/.test(String(b.cid || '')) ? String(b.cid) : '';
    const ck = cid ? K.cid(ctx.lname, cid) : null;
    if (ck) {
      const got = await db.set(ck, 'pending', { nx: true, ex: 60 });
      if (!got) {
        for (let i = 0; i < 20; i++) {
          const prev = await db.get(ck);
          if (prev && typeof prev === 'object') return send(res, 200, { ...prev, dup: 1 });
          if (!prev) break; // pehla request fail ho gaya (lock hata) -> neeche khud save karenge
          await new Promise((r) => setTimeout(r, 250));
        }
        const again = await db.get(ck);
        if (again && typeof again === 'object') return send(res, 200, { ...again, dup: 1 });
        if (again) return send(res, 409, { error: 'in_progress' });
        await db.set(ck, 'pending', { nx: true, ex: 60 });
      }
    }
    try {
      const now = Date.now();
      const s = await S.ensureOpenSession(ctx, now);
      const id = L.newSaveId(s.date);
      await db.hset(K.sv(s.date), { [id]: { sid: s.sid, bin, items, ts: now } });
      const out = { id, sid: s.sid, date: s.date, started: s.ts };
      if (ck) await db.set(ck, out, { ex: 3600 });
      return send(res, 200, out);
    } catch (e) {
      if (ck) await db.del(ck).catch(() => {});
      throw e;
    }
  }

  if (act === 'complete') {
    const cur = await db.get(K.open(ctx.lname));
    if (!cur) return send(res, 404, { error: 'no_open_session' });
    const r = await S.closeSession(String(cur), Date.now(), false);
    if (!r) {
      await db.del(K.open(ctx.lname));
      return send(res, 404, { error: 'no_open_session' });
    }
    return send(res, 200, { id: r.id, date: r.date });
  }

  if (act === 'edit') {
    const date = L.dateFromId(b.id);
    if (!date || !String(b.id).startsWith('v')) return send(res, 400, { error: 'bad_request' });
    const sv = parse(await db.hget(K.sv(date), String(b.id)));
    if (!sv) return send(res, 404, { error: 'not_found' });
    const sess = parse(await db.hget(K.sess(date), sv.sid));
    if (!sess) return send(res, 404, { error: 'not_found' });
    const mine = sess.u === ctx.lname;
    if (!(ctx.role === 'admin' || (mine && sess.status === 'open'))) return send(res, 403, { error: 'forbidden' });
    const { items, rows } = L.cleanItems(b.items);
    if (!items.length) return send(res, 400, { error: 'bin_or_items_missing' });
    if (ctx.role !== 'admin' && !ctx.canRemove && rows < (sv.items || []).length) return send(res, 403, { error: 'not_allowed' });
    const bin = b.bin === undefined ? sv.bin : L.cleanBin(b.bin);
    if (!bin) return send(res, 400, { error: 'bin_or_items_missing' });
    sv.bin = bin;
    sv.items = items;
    sv.ed = (sv.ed || 0) + 1;
    sv.edBy = ctx.name;
    sv.edTs = Date.now();
    await db.hset(K.sv(date), { [String(b.id)]: sv });
    return send(res, 200, { id: b.id });
  }

  // ---- yahan se aage sirf admin ----
  if (ctx.role !== 'admin') return send(res, 403, { error: 'forbidden' });

  if (act === 'delete_save') {
    const date = L.dateFromId(b.id);
    if (!date || !String(b.id).startsWith('v')) return send(res, 400, { error: 'bad_request' });
    await db.hdel(K.sv(date), String(b.id));
    return send(res, 200, { ok: true });
  }

  if (act === 'admin_complete') {
    const sid = String(b.id || '');
    const date = L.dateFromId(sid);
    if (!date || !sid.startsWith('s')) return send(res, 400, { error: 'bad_request' });
    const r = await S.closeSession(sid, Date.now(), false);
    if (!r) return send(res, 404, { error: 'not_found' });
    return send(res, 200, { ok: true });
  }

  if (act === 'delete_session') {
    const sid = String(b.id || '');
    const date = L.dateFromId(sid);
    if (!date || !sid.startsWith('s')) return send(res, 400, { error: 'bad_request' });
    const m = parse(await db.hget(K.sess(date), sid));
    const vh = (await db.hgetall(K.sv(date))) || {};
    const ids = Object.entries(vh).filter(([, v]) => { const x = parse(v); return x && x.sid === sid; }).map(([id]) => id);
    await db.hdel(K.sv(date), ...ids);
    await db.hdel(K.sess(date), sid);
    if (m) {
      const cur = await db.get(K.open(m.u));
      if (cur && String(cur) === sid) await db.del(K.open(m.u));
    }
    return send(res, 200, { ok: true, saves: ids.length });
  }

  return send(res, 400, { error: 'bad_request' });
});
