'use strict';
// Chhota, bina library wala .xlsx writer (styles, merge, freeze, filter, column width ke saath).
const zlib = require('zlib');

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function zip(files) {
  const parts = [], central = [];
  let off = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), raw = f.data, comp = zlib.deflateRawSync(raw), crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28);
    parts.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(0, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(off, 42);
    central.push(ch, name);
    off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

const esc = (s) =>
  String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (c) => {
  let s = '';
  while (c > 0) { const m = (c - 1) % 26; s = String.fromCharCode(65 + m) + s; c = Math.floor((c - 1) / 26); }
  return s;
};
const ref = (r, c) => colName(c) + r;

class Styles {
  constructor() {
    this.fonts = ['<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>'];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    this.numFmts = [];
    this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    this.cache = new Map();
  }
  _idx(list, xml) {
    let i = list.indexOf(xml);
    if (i < 0) { list.push(xml); i = list.length - 1; }
    return i;
  }
  get(sp) {
    if (!sp) return 0;
    const key = JSON.stringify(sp);
    if (this.cache.has(key)) return this.cache.get(key);
    let font = 0, fill = 0, border = 0, nf = 0;
    if (sp.bold || sp.italic || sp.size || sp.color) {
      font = this._idx(this.fonts, '<font>' + (sp.bold ? '<b/>' : '') + (sp.italic ? '<i/>' : '') + '<sz val="' + (sp.size || 11) + '"/>' +
        (sp.color ? '<color rgb="' + sp.color + '"/>' : '') + '<name val="Calibri"/><family val="2"/></font>');
    }
    if (sp.fill) fill = this._idx(this.fills, '<fill><patternFill patternType="solid"><fgColor rgb="' + sp.fill + '"/><bgColor indexed="64"/></patternFill></fill>');
    if (sp.border) {
      const c = sp.borderColor || 'FFBFBFBF';
      const side = (n) => '<' + n + ' style="thin"><color rgb="' + c + '"/></' + n + '>';
      border = this._idx(this.borders, '<border>' + side('left') + side('right') + side('top') + side('bottom') + '<diagonal/></border>');
    }
    if (sp.numFmt) {
      const builtin = { '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9 };
      if (builtin[sp.numFmt]) nf = builtin[sp.numFmt];
      else {
        let i = this.numFmts.indexOf(sp.numFmt);
        if (i < 0) { this.numFmts.push(sp.numFmt); i = this.numFmts.length - 1; }
        nf = 164 + i;
      }
    }
    const al = sp.h || sp.v || sp.wrap || sp.indent
      ? '<alignment' + (sp.h ? ' horizontal="' + sp.h + '"' : '') + (sp.v ? ' vertical="' + sp.v + '"' : '') + (sp.wrap ? ' wrapText="1"' : '') + (sp.indent ? ' indent="' + sp.indent + '"' : '') + '/>'
      : '';
    const xf = '<xf numFmtId="' + nf + '" fontId="' + font + '" fillId="' + fill + '" borderId="' + border + '" xfId="0"' +
      (nf ? ' applyNumberFormat="1"' : '') + (font ? ' applyFont="1"' : '') + (fill ? ' applyFill="1"' : '') + (border ? ' applyBorder="1"' : '') + (al ? ' applyAlignment="1">' + al + '</xf>' : '/>');
    this.xfs.push(xf);
    const id = this.xfs.length - 1;
    this.cache.set(key, id);
    return id;
  }
  xml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      (this.numFmts.length ? '<numFmts count="' + this.numFmts.length + '">' + this.numFmts.map((f, i) => '<numFmt numFmtId="' + (164 + i) + '" formatCode="' + esc(f) + '"/>').join('') + '</numFmts>' : '') +
      '<fonts count="' + this.fonts.length + '">' + this.fonts.join('') + '</fonts>' +
      '<fills count="' + this.fills.length + '">' + this.fills.join('') + '</fills>' +
      '<borders count="' + this.borders.length + '">' + this.borders.join('') + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="' + this.xfs.length + '">' + this.xfs.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
}

class Sheet {
  constructor(name, opts = {}) {
    this.name = name;
    this.opts = opts; // {widths:[], freeze:{rows,cols}, filter:'A1:C9', tab:'FF..', landscape, grid:false}
    this.rows = new Map();
    this.merges = [];
    this.heights = new Map();
  }
  set(r, c, v, style) {
    if (!this.rows.has(r)) this.rows.set(r, new Map());
    this.rows.get(r).set(c, { v, s: style || 0 });
    return this;
  }
  merge(r1, c1, r2, c2) { this.merges.push(ref(r1, c1) + ':' + ref(r2, c2)); return this; }
  height(r, h) { this.heights.set(r, h); return this; }
  xml(first) {
    const o = this.opts;
    let maxR = 1, maxC = 1;
    for (const [r, m] of this.rows) { maxR = Math.max(maxR, r); for (const c of m.keys()) maxC = Math.max(maxC, c); }
    let x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    x += '<sheetPr>' + (o.tab ? '<tabColor rgb="' + o.tab + '"/>' : '') + '<pageSetUpPr fitToPage="1"/></sheetPr>';
    x += '<dimension ref="A1:' + ref(maxR, maxC) + '"/>';
    x += '<sheetViews><sheetView workbookViewId="0"' + (first ? ' tabSelected="1"' : '') + (o.grid === false ? ' showGridLines="0"' : '') + '>';
    const fr = (o.freeze && o.freeze.rows) || 0, fc = (o.freeze && o.freeze.cols) || 0;
    if (fr || fc) {
      const pane = fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight';
      x += '<pane' + (fc ? ' xSplit="' + fc + '"' : '') + (fr ? ' ySplit="' + fr + '"' : '') + ' topLeftCell="' + ref(fr + 1, fc + 1) + '" activePane="' + pane + '" state="frozen"/><selection pane="' + pane + '"/>';
    }
    x += '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>';
    if (o.widths && o.widths.length) x += '<cols>' + o.widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>';
    x += '<sheetData>';
    for (const r of [...this.rows.keys()].sort((a, b) => a - b)) {
      const h = this.heights.get(r);
      x += '<row r="' + r + '"' + (h ? ' ht="' + h + '" customHeight="1"' : '') + '>';
      const m = this.rows.get(r);
      for (const c of [...m.keys()].sort((a, b) => a - b)) {
        const { v, s } = m.get(c), a = ref(r, c), sa = s ? ' s="' + s + '"' : '';
        if (v == null || v === '') x += '<c r="' + a + '"' + sa + '/>';
        else if (typeof v === 'number' && Number.isFinite(v)) x += '<c r="' + a + '"' + sa + '><v>' + v + '</v></c>';
        else x += '<c r="' + a + '"' + sa + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
      }
      x += '</row>';
    }
    x += '</sheetData>';
    if (o.filter) x += '<autoFilter ref="' + o.filter + '"/>';
    if (this.merges.length) x += '<mergeCells count="' + this.merges.length + '">' + this.merges.map((m) => '<mergeCell ref="' + m + '"/>').join('') + '</mergeCells>';
    x += '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>';
    x += '<pageSetup paperSize="9" orientation="' + (o.landscape ? 'landscape' : 'portrait') + '" fitToWidth="1" fitToHeight="0"/>';
    return x + '</worksheet>';
  }
}

class Workbook {
  constructor() { this.styles = new Styles(); this.sheets = []; }
  style(sp) { return this.styles.get(sp); }
  addSheet(name, opts) {
    let n = String(name).replace(/[\[\]:*?\/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet', base = n, k = 2;
    while (this.sheets.some((s) => s.name.toLowerCase() === n.toLowerCase())) { const sfx = ' ' + k++; n = base.slice(0, 31 - sfx.length) + sfx; }
    const sh = new Sheet(n, opts);
    this.sheets.push(sh);
    return sh;
  }
  toBuffer() {
    const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const files = [];
    files.push({ name: '[Content_Types].xml', data: Buffer.from(X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      this.sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>') });
    files.push({ name: '_rels/.rels', data: Buffer.from(X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') });
    const names = this.sheets.map((s, i) => s.opts.filter ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">' + esc("'" + s.name.replace(/'/g, "''") + "'!" + s.opts.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2')) + '</definedName>' : '').join('');
    files.push({ name: 'xl/workbook.xml', data: Buffer.from(X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>' +
      this.sheets.map((s, i) => '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets>' + (names ? '<definedNames>' + names + '</definedNames>' : '') + '</workbook>') });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      this.sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
      '<Relationship Id="rId' + (this.sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>') });
    const sheetXml = this.sheets.map((s, i) => s.xml(i === 0)); // styles pehle bante hain
    files.push({ name: 'xl/styles.xml', data: Buffer.from(this.styles.xml()) });
    sheetXml.forEach((x, i) => files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: Buffer.from(x) }));
    return zip(files);
  }
}
const serial = (k) => Math.round((Date.parse(k + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);
module.exports = { Workbook, serial, colName };
