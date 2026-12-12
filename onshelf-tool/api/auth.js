'use strict';
const L = require('./_lib');
const { K, db, parse, send, route } = L;

// POST {action:'login', name, pin}   GET -> mere details (token check)
module.exports = route(async (req, res) => {
  if (req.method === 'GET') {
    const ctx = await L.authenticate(req, res);
    if (!ctx) return;
    res.setHeader('Cache-Control', 'no-store');
    return send(res, 200, { user: { name: ctx.name, lname: ctx.lname, role: ctx.role, canRemove: ctx.canRemove }, tz: L.tzOff(), settings: await L.getSettings() });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  if (!process.env.APP_PIN) return send(res, 500, { error: 'app_pin_missing' });
  const b = L.getBody(req);
  if (b.action !== 'login') return send(res, 400, { error: 'bad_request' });
  const name = L.normName(b.name);
  const pin = String(b.pin == null ? '' : b.pin);
  if (!name || !pin) return send(res, 400, { error: 'bad_credentials' });
  const lname = name.toLowerCase();

  const fails = Number(await db.get(K.rl(lname))) || 0;
  if (fails >= L.MAX_FAILS) return send(res, 429, { error: 'too_many_attempts' });

  let ok = false, out = null;
  if (lname === 'admin') {
    ok = L.safeEq(pin, process.env.APP_PIN);
    if (ok) out = { name: 'Admin', lname: 'admin', role: 'admin', canRemove: true, master: true };
  } else {
    const rec = parse(await db.hget(K.users, lname));
    if (rec && rec.active !== false && rec.hash && (await L.checkPin(pin, rec))) {
      ok = true;
      out = { name: rec.name, lname, role: rec.role === 'admin' ? 'admin' : 'user', canRemove: rec.role === 'admin' || !!rec.canRemove };
      rec.lastLogin = Date.now();
      await db.hset(K.users, { [lname]: rec });
    }
  }
  if (!ok) {
    const n = await db.incr(K.rl(lname));
    if (n === 1) await db.expire(K.rl(lname), 900);
    return send(res, 401, { error: 'bad_credentials' });
  }
  if (fails) await db.del(K.rl(lname));
  const token = L.makeToken(out.lname, out.name, out.master);
  send(res, 200, { token, user: { name: out.name, lname: out.lname, role: out.role, canRemove: out.canRemove }, tz: L.tzOff(), settings: await L.getSettings() });
});
