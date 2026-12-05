'use strict';
const L = require('./_lib');
const { Workbook, serial } = require('./_xlsx');

const C = { dark: 'FF1F3864', mid: 'FF2F5597', light: 'FFD9E1F2', grey: 'FFF2F2F2', white: 'FFFFFFFF', total: 'FFBDD7EE', txt: 'FF595959' };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const nat = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
const fd = (k) => k.split('-').reverse().join('-');
const dow = (k) => DAYS[new Date(k + 'T00:00:00Z').getUTCDay()];

// har session me (bin,sku) ko jod kar rows banao
function prep(sessions) {
  for (const s of sessions) {
    const m = new Map();
    for (const v of s.saves) for (const i of v.items || []) {
      const k = v.bin + '\u0001' + i.sku;
      if (m.has(k)) m.get(k).qty += i.qty; else m.set(k, { bin: v.bin, sku: i.sku, qty: i.qty });
    }
    s.rows = [...m.values()];
    s.bins = new Set(s.saves.map((v) => v.bin)).size;
    s.qty = s.rows.reduce((a, r) => a + r.qty, 0);
    s.edited = s.saves.some((v) => v.ed);
  }
  return sessions;
}

function styles(wb) {
  const b = (o) => wb.style(Object.assign({ border: true }, o));
  return {
    title: wb.style({ bold: true, size: 18, color: C.white, fill: C.dark, v: 'center', indent: 1 }),
    sub: wb.style({ italic: true, color: C.txt, size: 10 }),
    lab: wb.style({ bold: true, color: C.txt }),
    val: wb.style({}),
    sec: wb.style({ bold: true, size: 13, color: C.dark }),
    kl: b({ size: 10, color: C.txt, fill: C.light, h: 'center', v: 'center', wrap: true }),
    kv: b({ bold: true, size: 20, color: C.dark, fill: C.light, h: 'center', v: 'center', numFmt: '#,##0' }),
    th: b({ bold: true, color: C.white, fill: C.mid, h: 'center', v: 'center', wrap: true, borderColor: C.mid }),
    td: b({ v: 'center' }), tc: b({ h: 'center', v: 'center' }),
    tn: b({ h: 'right', v: 'center', numFmt: '#,##0' }), tdate: b({ h: 'center', v: 'center', numFmt: 'dd-mm-yyyy' }),
    sb: b({ bold: true, fill: C.light, v: 'center' }), sbn: b({ bold: true, fill: C.light, h: 'right', numFmt: '#,##0' }),
    tt: b({ bold: true, fill: C.total, v: 'center' }), ttn: b({ bold: true, fill: C.total, h: 'right', numFmt: '#,##0' }),
    note: wb.style({ italic: true, color: C.txt }),
  };
}

function header(sh, st, row, cols) {
  cols.forEach((t, i) => sh.set(row, i + 1, t, st.th));
  sh.height(row, 30);
}
function banner(sh, st, title, ncols, lines) {
  sh.set(1, 1, title, st.title);
  for (let c = 2; c <= ncols; c++) sh.set(1, c, '', st.title);
  sh.merge(1, 1, 1, ncols).height(1, 34);
  lines.forEach((t, i) => sh.set(2 + i, 1, t, st.sub));
}

// ---------- ek onshelf = ek Excel (aapka original format: S.No, SKU, QTY, BIN) ----------
function buildSessionWorkbook(s) {
  prep([s]);
  const wb = new Workbook(), st = styles(wb);
  const sh = wb.addSheet('Onshelf', { widths: [8, 28, 10, 16], freeze: { rows: 1 }, tab: C.mid });
  header(sh, st, 1, ['S.No', 'SKU', 'QTY', 'BIN']);
  s.rows.slice().sort((a, b) => nat(a.bin, b.bin) || nat(a.sku, b.sku)).forEach((r, i) => {
    sh.set(i + 2, 1, i + 1, st.tc).set(i + 2, 2, r.sku, st.td).set(i + 2, 3, r.qty, st.tn).set(i + 2, 4, r.bin, st.td);
  });
  const info = wb.addSheet('Info', { widths: [26, 24], grid: false, tab: C.grey });
  const rows = [['User', s.nm], ['Date', fd(s.date)], ['Onshelf no. (that day)', s.n], ['Start', L.hm(s.ts)],
    ['End', s.end ? L.hm(s.end) : '(running)'], ['Status', s.status === 'open' ? 'Running' : 'Completed'],
    ['Total BIN', s.bins], ['Total rows', s.rows.length], ['Total QTY', s.qty]];
  rows.forEach(([k, v], i) => info.set(i + 1, 1, k, st.lab).set(i + 1, 2, typeof v === 'number' ? v : String(v), st.val));
  return wb.toBuffer();
}

// ---------- admin report ----------
function buildReportWorkbook({ sessions, from, to, usersLabel, generatedBy }) {
  prep(sessions);
  sessions = sessions.slice().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.nm.localeCompare(b.nm) || a.ts - b.ts));
  const wb = new Workbook(), st = styles(wb);
  const period = fd(from) + '  to  ' + fd(to);
  const gen = 'Generated ' + fd(L.dateKey(Date.now())) + ' ' + L.hm(Date.now()) + (generatedBy ? '  by ' + generatedBy : '');

  // ---- aggregates ----
  const byUser = new Map(), byDate = new Map(), byWeek = new Map(), byUD = new Map(), skus = new Set();
  const add = (m, k, init, s) => {
    if (!m.has(k)) m.set(k, Object.assign({ sessions: 0, bins: 0, rows: 0, qty: 0 }, init));
    const o = m.get(k);
    o.sessions++; o.bins += s.bins; o.rows += s.rows.length; o.qty += s.qty;
    return o;
  };
  for (const s of sessions) {
    s.rows.forEach((r) => skus.add(r.sku));
    const w = L.isoWeek(s.date);
    add(byUser, s.u, { name: s.nm, days: new Set() }, s).days.add(s.date);
    add(byDate, s.date, { users: new Set() }, s).users.add(s.u);
    const wk = add(byWeek, w.label, { w, users: new Set(), days: new Set() }, s);
    wk.users.add(s.u); wk.days.add(s.date);
    const ud = add(byUD, s.date + '|' + s.u, { date: s.date, name: s.nm, first: s.ts, last: s.end || s.ts }, s);
    ud.first = Math.min(ud.first, s.ts); ud.last = Math.max(ud.last, s.end || s.ts);
  }
  const tot = (m, f) => [...m.values()].reduce((a, o) => a + o[f], 0);
  const empty = !sessions.length;

  // ---- 1. Summary ----
  const S1 = wb.addSheet('Summary', { widths: [24, 18, 14, 14, 14, 14, 16], grid: false, tab: C.dark, landscape: true });
  banner(S1, st, 'ONSHELF REPORT', 7, ['Period: ' + period, 'Users: ' + usersLabel, gen]);
  const kp = [['Users', byUser.size], ['Onshelf sessions', sessions.length], ['Bins', tot(byUser, 'bins')], ['SKU rows', tot(byUser, 'rows')], ['Total QTY', tot(byUser, 'qty')], ['Active days', byDate.size]];
  kp.forEach(([l, v], i) => { S1.set(6, i + 1, l, st.kl); S1.set(7, i + 1, v, st.kv); });
  S1.height(6, 24).height(7, 36);
  let r = 9;
  S1.set(r++, 1, 'By user', st.sec);
  header(S1, st, r++, ['User', 'Active days', 'Onshelf sessions', 'Bins', 'SKU rows', 'Total QTY', 'Avg QTY / session']);
  [...byUser.values()].sort((a, b) => a.name.localeCompare(b.name)).forEach((o) => {
    S1.set(r, 1, o.name, st.td).set(r, 2, o.days.size, st.tn).set(r, 3, o.sessions, st.tn).set(r, 4, o.bins, st.tn).set(r, 5, o.rows, st.tn).set(r, 6, o.qty, st.tn).set(r, 7, Math.round(o.qty / o.sessions), st.tn);
    r++;
  });
  if (empty) S1.set(r++, 1, 'No onshelf data in this period.', st.note);
  else {
    S1.set(r, 1, 'Total', st.tt).set(r, 2, byDate.size, st.ttn).set(r, 3, sessions.length, st.ttn).set(r, 4, tot(byUser, 'bins'), st.ttn).set(r, 5, tot(byUser, 'rows'), st.ttn).set(r, 6, tot(byUser, 'qty'), st.ttn).set(r, 7, Math.round(tot(byUser, 'qty') / sessions.length), st.ttn);
    r++;
  }
  r++;
  S1.set(r++, 1, 'By week (Mon–Sun)', st.sec);
  header(S1, st, r++, ['Week', 'Dates', 'Active days', 'Users', 'Onshelf sessions', 'Bins', 'Total QTY']);
  [...byWeek.values()].sort((a, b) => (a.w.label < b.w.label ? -1 : 1)).forEach((o) => {
    S1.set(r, 1, o.w.label, st.td).set(r, 2, fd(o.w.monday).slice(0, 5) + ' – ' + fd(o.w.sunday).slice(0, 5), st.tc).set(r, 3, o.days.size, st.tn)
      .set(r, 4, o.users.size, st.tn).set(r, 5, o.sessions, st.tn).set(r, 6, o.bins, st.tn).set(r, 7, o.qty, st.tn);
    r++;
  });

  // ---- 2. Date-wise ----
  const S2 = wb.addSheet('Date-wise', { widths: [14, 11, 8, 9, 16, 10, 12, 14], freeze: { rows: 1 }, tab: C.mid });
  header(S2, st, 1, ['Date', 'Week', 'Day', 'Users', 'Onshelf sessions', 'Bins', 'SKU rows', 'Total QTY']);
  r = 2;
  [...byDate.entries()].sort().forEach(([d, o]) => {
    S2.set(r, 1, serial(d), st.tdate).set(r, 2, L.isoWeek(d).label, st.tc).set(r, 3, dow(d), st.tc).set(r, 4, o.users.size, st.tn)
      .set(r, 5, o.sessions, st.tn).set(r, 6, o.bins, st.tn).set(r, 7, o.rows, st.tn).set(r, 8, o.qty, st.tn);
    r++;
  });
  if (!empty) S2.set(r, 1, 'Total', st.tt).set(r, 2, '', st.tt).set(r, 3, '', st.tt).set(r, 4, byUser.size, st.ttn).set(r, 5, sessions.length, st.ttn).set(r, 6, tot(byDate, 'bins'), st.ttn).set(r, 7, tot(byDate, 'rows'), st.ttn).set(r, 8, tot(byDate, 'qty'), st.ttn);

  // ---- 3. User x Date ----
  const S3 = wb.addSheet('User x Date', { widths: [14, 24, 16, 10, 10, 14, 12, 12], freeze: { rows: 1 }, tab: C.mid, filter: 'A1:H' + Math.max(2, byUD.size + 1) });
  header(S3, st, 1, ['Date', 'User', 'Onshelf sessions', 'Bins', 'SKU rows', 'Total QTY', 'First start', 'Last end']);
  r = 2;
  [...byUD.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name))).forEach((o) => {
    S3.set(r, 1, serial(o.date), st.tdate).set(r, 2, o.name, st.td).set(r, 3, o.sessions, st.tn).set(r, 4, o.bins, st.tn).set(r, 5, o.rows, st.tn).set(r, 6, o.qty, st.tn)
      .set(r, 7, L.hm(o.first), st.tc).set(r, 8, L.hm(o.last), st.tc);
    r++;
  });

  // ---- 4. Sessions ----
  const S4 = wb.addSheet('Sessions', { widths: [14, 24, 12, 10, 10, 13, 10, 10, 12, 10], freeze: { rows: 1 }, tab: C.mid, filter: 'A1:J' + Math.max(2, sessions.length + 1) });
  header(S4, st, 1, ['Date', 'User', 'Onshelf #', 'Start', 'End', 'Status', 'Bins', 'SKU rows', 'Total QTY', 'Edited']);
  sessions.forEach((s, i) => {
    const q = i + 2;
    S4.set(q, 1, serial(s.date), st.tdate).set(q, 2, s.nm, st.td).set(q, 3, s.n, st.tc).set(q, 4, L.hm(s.ts), st.tc).set(q, 5, s.end ? L.hm(s.end) : '', st.tc)
      .set(q, 6, s.status === 'open' ? 'Running' : s.auto ? 'Auto-closed' : 'Completed', st.tc).set(q, 7, s.bins, st.tn).set(q, 8, s.rows.length, st.tn).set(q, 9, s.qty, st.tn).set(q, 10, s.edited ? 'Yes' : '', st.tc);
  });

  // ---- 5. Detail ----
  const det = [];
  sessions.forEach((s) => s.rows.slice().sort((a, b) => nat(a.bin, b.bin) || nat(a.sku, b.sku)).forEach((x) => det.push([s, x])));
  const S5 = wb.addSheet('Detail', { widths: [14, 10, 24, 10, 9, 9, 16, 28, 10], freeze: { rows: 1 }, tab: C.mid, filter: 'A1:I' + Math.max(2, det.length + 1) });
  header(S5, st, 1, ['Date', 'Week', 'User', 'Onshelf #', 'Start', 'End', 'BIN', 'SKU', 'QTY']);
  det.forEach(([s, x], i) => {
    const q = i + 2;
    S5.set(q, 1, serial(s.date), st.tdate).set(q, 2, L.isoWeek(s.date).label, st.tc).set(q, 3, s.nm, st.td).set(q, 4, s.n, st.tc).set(q, 5, L.hm(s.ts), st.tc)
      .set(q, 6, s.end ? L.hm(s.end) : '', st.tc).set(q, 7, x.bin, st.td).set(q, 8, x.sku, st.td).set(q, 9, x.qty, st.tn);
  });

  // ---- 6. har user ki apni sheet (date-wise, subtotal ke saath) ----
  const users = [...byUser.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name)).slice(0, 30);
  for (const [u, uo] of users) {
    const sh = wb.addSheet('U-' + uo.name, { widths: [14, 11, 9, 9, 16, 28, 10], freeze: { rows: 4 }, tab: 'FF70AD47', landscape: true });
    banner(sh, st, uo.name + ' — Onshelf report', 7, ['Period: ' + period, '']);
    header(sh, st, 4, ['Date', 'Onshelf #', 'Start', 'End', 'BIN', 'SKU', 'QTY']);
    let q = 5, grand = 0;
    const mine = sessions.filter((s) => s.u === u);
    for (const d of [...new Set(mine.map((s) => s.date))].sort()) {
      const ds = mine.filter((s) => s.date === d);
      let sub = 0;
      for (const s of ds) {
        for (const x of s.rows.slice().sort((a, b) => nat(a.bin, b.bin) || nat(a.sku, b.sku))) {
          sh.set(q, 1, serial(d), st.tdate).set(q, 2, s.n, st.tc).set(q, 3, L.hm(s.ts), st.tc).set(q, 4, s.end ? L.hm(s.end) : '', st.tc).set(q, 5, x.bin, st.td).set(q, 6, x.sku, st.td).set(q, 7, x.qty, st.tn);
          q++; sub += x.qty;
        }
      }
      sh.set(q, 1, 'Total ' + fd(d) + '  (' + ds.length + ' onshelf, ' + ds.reduce((a, s) => a + s.bins, 0) + ' bins)', st.sb);
      for (let c = 2; c <= 6; c++) sh.set(q, c, '', st.sb);
      sh.set(q, 7, sub, st.sbn).merge(q, 1, q, 6);
      q++; grand += sub;
    }
    sh.set(q, 1, 'Grand total', st.tt);
    for (let c = 2; c <= 6; c++) sh.set(q, c, '', st.tt);
    sh.set(q, 7, grand, st.ttn).merge(q, 1, q, 6);
  }
  if (byUser.size > 30) S1.set(r + 8, 1, 'Note: per-user sheets are limited to the first 30 users. Use the other sheets for all users.', st.note);
  return wb.toBuffer();
}

module.exports = { buildSessionWorkbook, buildReportWorkbook, prep };
