'use strict';
const L = require('./_lib');
const S = require('./_store');
const R = require('./_report');
const { send, route } = L;

// GET ?type=session&id=sYYYYMMDD_xxxx          -> ek onshelf ki Excel (apni; admin ke liye kisi ki bhi)
// GET ?type=report&from=..&to=..&users=all|a,b  -> admin ki professional report
module.exports = route(async (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).end();
  }
  const ctx = await L.authenticate(req, res);
  if (!ctx) return;
  const q = req.query || {};
  let buf, name;

  if (q.type === 'session') {
    const date = L.dateFromId(q.id);
    if (!date || !String(q.id).startsWith('s')) return send(res, 400, { error: 'bad_request' });
    const all = await S.loadSessions(date, date, ctx.role === 'admin' ? null : ctx.lname);
    const s = all.find((x) => x.id === q.id);
    if (!s) return send(res, 404, { error: 'not_found' });
    buf = R.buildSessionWorkbook(s);
    name = 'Onshelf_' + s.date + '_' + s.nm.replace(/[^\p{L}\p{M}\p{N}]+/gu, '_') + '_' + s.n + '.xlsx';
  } else if (q.type === 'report') {
    if (ctx.role !== 'admin') return send(res, 403, { error: 'forbidden' });
    if (!L.isDateKey(q.from) || !L.isDateKey(q.to)) return send(res, 400, { error: 'bad_request' });
    let from = q.from, to = q.to;
    if (from > to) [from, to] = [to, from];
    if (L.daysBetween(from, to) + 1 > 366) return send(res, 400, { error: 'range_too_large' });
    const want = q.users && q.users !== 'all' ? new Set(String(q.users).split(',').map((x) => L.normName(x).toLowerCase()).filter(Boolean)) : null;
    let sessions = await S.loadSessions(from, to, null);
    if (want) sessions = sessions.filter((s) => want.has(s.u));
    const names = want ? [...new Set(sessions.map((s) => s.nm))].sort().join(', ') || [...want].join(', ') : 'All users';
    buf = R.buildReportWorkbook({ sessions, from, to, usersLabel: names, generatedBy: ctx.name });
    name = 'Onshelf_Report_' + from + '_to_' + to + '.xlsx';
  } else return send(res, 400, { error: 'bad_request' });

  res.status(200);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="report.xlsx"; filename*=UTF-8\'\'' + encodeURIComponent(name));
  res.setHeader('Cache-Control', 'no-store');
  res.end(buf);
});
