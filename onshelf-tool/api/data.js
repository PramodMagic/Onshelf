'use strict';
const L = require('./_lib');
const S = require('./_store');
const { send, route } = L;

// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD[&user=lname][&mine=1]
// User ko sirf apna data milta hai. Admin kisi ka bhi maang sakta hai.
module.exports = route(async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const ctx = await L.authenticate(req, res);
  if (!ctx) return;
  const q = req.query || {};
  const today = L.dateKey(Date.now());
  let to = L.isDateKey(q.to) ? q.to : today;
  let from = L.isDateKey(q.from) ? q.from : L.addDays(to, -1);
  if (from > to) [from, to] = [to, from];
  const span = L.daysBetween(from, to) + 1;
  const max = ctx.role === 'admin' ? 100 : 31;
  if (span > max) return send(res, 400, { error: 'range_too_large' });
  let userL = null;
  if (ctx.role !== 'admin' || q.mine === '1' || q.mine === 1) userL = ctx.lname;
  else if (q.user) userL = L.normName(q.user).toLowerCase();
  const sessions = await S.loadSessions(from, to, userL);
  res.setHeader('Cache-Control', 'no-store');
  const out = { tz: L.tzOff(), from, to, sessions };
  if (q.settings === '1') out.settings = await L.getSettings();
  send(res, 200, out);
});
