'use strict';
const L = require('./_lib');
const S = require('./_store');
const { K, db, parse, send, route } = L;

const view = (r) => ({
  name: r.name, lname: r.lname, role: r.role === 'admin' ? 'admin' : 'user', active: r.active !== false,
  canRemove: r.role === 'admin' || !!r.canRemove, created: r.created || null, lastLogin: r.lastLogin || null,
});

// Sirf admin: user banana / badalna / hatana
module.exports = route(async (req, res) => {
  const ctx = await L.authenticate(req, res, { admin: true });
  if (!ctx) return;
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'GET') {
    const h = (await db.hgetall(K.users)) || {};
    const list = Object.entries(h).map(([l, v]) => ({ lname: l, ...parse(v) })).filter((r) => r.name).map(view);
    list.sort((a, b) => a.name.localeCompare(b.name));
    return send(res, 200, { users: list });
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).end();
  }
  const b = L.getBody(req);

  if (b.action === 'create') {
    const name = L.normName(b.name);
    const lname = name.toLowerCase();
    if (!L.nameOk(name)) return send(res, 400, { error: 'bad_name' });
    if (lname === 'admin') return send(res, 400, { error: 'name_reserved' });
    if (!L.pinOk(b.pin)) return send(res, 400, { error: 'bad_pin_format' });
    if (await db.hget(K.users, lname)) return send(res, 409, { error: 'user_exists' });
    const role = b.role === 'admin' ? 'admin' : 'user';
    const { salt, hash } = await L.hashPin(b.pin);
    const rec = { name, role, active: true, canRemove: role === 'admin' ? true : !!b.canRemove, salt, hash, created: Date.now(), createdBy: ctx.name };
    await db.hset(K.users, { [lname]: rec });
    return send(res, 200, { user: view({ lname, ...rec }) });
  }

  if (b.action === 'settings') {
    const st = L.cleanSettings(b.settings);
    await db.set(K.settings, st);
    return send(res, 200, { settings: st });
  }

  const lname = L.normName(b.lname).toLowerCase();
  const rec = lname ? parse(await db.hget(K.users, lname)) : null;
  if (!rec) return send(res, 404, { error: 'user_not_found' });

  if (b.action === 'update') {
    const self = lname === ctx.lname;
    if (b.role !== undefined) {
      if (self && b.role !== rec.role) return send(res, 400, { error: 'cannot_change_self' });
      rec.role = b.role === 'admin' ? 'admin' : 'user';
    }
    if (b.active !== undefined) {
      if (self && !b.active) return send(res, 400, { error: 'cannot_change_self' });
      rec.active = !!b.active;
    }
    if (b.canRemove !== undefined) rec.canRemove = !!b.canRemove;
    if (b.pin !== undefined && b.pin !== '') {
      if (!L.pinOk(b.pin)) return send(res, 400, { error: 'bad_pin_format' });
      Object.assign(rec, await L.hashPin(b.pin));
    }
    await db.hset(K.users, { [lname]: rec });
    return send(res, 200, { user: view({ lname, ...rec }) });
  }

  if (b.action === 'delete') {
    if (lname === ctx.lname) return send(res, 400, { error: 'cannot_change_self' });
    const cur = await db.get(K.open(lname)); // unka chalu onshelf band kar do
    if (cur) await S.closeSession(String(cur), Date.now(), true);
    await db.hdel(K.users, lname);
    return send(res, 200, { ok: true });
  }
  return send(res, 400, { error: 'bad_request' });
});
