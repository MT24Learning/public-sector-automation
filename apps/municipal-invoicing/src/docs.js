/* Municipal Invoicing — PDF documents (Arabic statement, French invoice).
   Arabic: contextual shaping to presentation forms + Unicode BiDi (bidi-js), drawn with pdf-lib.
   fontkit reverses glyph order for Arabic-script runs, so Arabic runs are pre-reversed here. */
'use strict';

const Docs = (() => {
  const { PDFDocument, rgb } = PDFLib;
  const bidi = bidi_js();
  const C = Core;

  /* ---------- Arabic shaping ---------- */
  const F = {};
  const D = (c, b) => (F[c] = { t: 'D', f: [b, b + 1, b + 2, b + 3] });
  const R = (c, b) => (F[c] = { t: 'R', f: [b, b + 1] });
  F[0x621] = { t: 'U', f: [0xFE80] };
  R(0x622, 0xFE81); R(0x623, 0xFE83); R(0x624, 0xFE85); R(0x625, 0xFE87); D(0x626, 0xFE89);
  R(0x627, 0xFE8D); D(0x628, 0xFE8F); R(0x629, 0xFE93); D(0x62A, 0xFE95); D(0x62B, 0xFE99);
  D(0x62C, 0xFE9D); D(0x62D, 0xFEA1); D(0x62E, 0xFEA5); R(0x62F, 0xFEA9); R(0x630, 0xFEAB);
  R(0x631, 0xFEAD); R(0x632, 0xFEAF); D(0x633, 0xFEB1); D(0x634, 0xFEB5); D(0x635, 0xFEB9);
  D(0x636, 0xFEBD); D(0x637, 0xFEC1); D(0x638, 0xFEC5); D(0x639, 0xFEC9); D(0x63A, 0xFECD);
  D(0x641, 0xFED1); D(0x642, 0xFED5); D(0x643, 0xFED9); D(0x644, 0xFEDD); D(0x645, 0xFEE1);
  D(0x646, 0xFEE5); D(0x647, 0xFEE9); R(0x648, 0xFEED); R(0x649, 0xFEEF); D(0x64A, 0xFEF1);
  F[0x640] = { t: 'C', f: [0x640, 0x640, 0x640, 0x640] };
  const LAMALEF = { 0x622: 0xFEF5, 0x623: 0xFEF7, 0x625: 0xFEF9, 0x627: 0xFEFB };
  const isMark = (c) => (c >= 0x64B && c <= 0x65F) || c === 0x670;
  const joinsNext = (c) => F[c] && (F[c].t === 'D' || F[c].t === 'C');
  const joinsPrev = (c) => F[c] && F[c].t !== 'U';

  function shape(text) {
    const cps = Array.from(text, (ch) => ch.codePointAt(0));
    const out = [];
    const prevBase = (i) => { for (let j = i - 1; j >= 0; j--) if (!isMark(cps[j])) return cps[j]; return null; };
    const nextBase = (i) => { for (let j = i + 1; j < cps.length; j++) if (!isMark(cps[j])) return [cps[j], j]; return [null, -1]; };
    for (let i = 0; i < cps.length; i++) {
      const c = cps[i];
      if (!F[c]) { out.push(c); continue; }
      const p = prevBase(i);
      const jp = p !== null && joinsNext(p) && joinsPrev(c);
      const [n, ni] = nextBase(i);
      if (c === 0x644 && n !== null && LAMALEF[n]) {
        out.push(LAMALEF[n] + (jp ? 1 : 0));
        for (let k = i + 1; k < ni; k++) out.push(cps[k]);
        i = ni; continue;
      }
      const jn = n !== null && joinsNext(c) && joinsPrev(n);
      let form = jp && jn ? 3 : jp ? 1 : jn ? 2 : 0;
      if (F[c].t === 'R' && form > 1) form = form === 3 ? 1 : 0;
      const f = F[c].f;
      out.push(f[Math.min(form, f.length - 1)]);
    }
    return String.fromCodePoint(...out);
  }
  function visual(text) {
    const s = shape(text);
    const levels = bidi.getEmbeddingLevels(s, 'rtl');
    const chars = Array.from(s);
    chars.forEach((ch, i) => { if (levels.levels[i] & 1) { const m = bidi.getMirroredCharacter(ch); if (m) chars[i] = m; } });
    for (const [a, b] of bidi.getReorderSegments(s, levels)) {
      const r = chars.slice(a, b + 1).reverse(); chars.splice(a, b - a + 1, ...r);
    }
    return chars.join('');
  }
  const isAr = (c) => (c >= 0x600 && c <= 0x6FF) || (c >= 0xFE70 && c <= 0xFEFF);
  const isStrongLtr = (c) => (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5A) || (c >= 0x61 && c <= 0x7A) || (c >= 0xC0 && c <= 0xFF);
  /* visual string -> drawing pieces; Arabic pieces pre-reversed for fontkit */
  function pieces(v) {
    const out = []; let cur = '', cls = null;
    for (const ch of v) {
      const c = ch.codePointAt(0);
      const k = isAr(c) ? 'A' : isStrongLtr(c) ? 'L' : null;
      if (k && cls && k !== cls) { out.push([cur, cls]); cur = ''; }
      if (k) cls = k;
      cur += ch;
    }
    if (cur) out.push([cur, cls]);
    return out.map(([s, k]) => (k === 'A' ? Array.from(s).reverse().join('') : s));
  }

  /* ---------- drawing helpers ---------- */
  const BLACK = rgb(0, 0, 0);
  function arWidth(text, font, size) { return pieces(visual(text)).reduce((a, p) => a + font.widthOfTextAtSize(p, size), 0); }
  function drawAr(page, text, { x, y, font, size, align = 'right', color = BLACK }) {
    const ps = pieces(visual(text));
    const w = ps.reduce((a, p) => a + font.widthOfTextAtSize(p, size), 0);
    let left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    for (const p of ps) { page.drawText(p, { x: left, y, size, font, color }); left += font.widthOfTextAtSize(p, size); }
    return w;
  }
  function drawLtr(page, text, { x, y, font, size, align = 'left', color = BLACK }) {
    const w = font.widthOfTextAtSize(text, size);
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    page.drawText(text, { x: left, y, size, font, color });
    return w;
  }
  function wrap(text, maxW, measure) {
    const words = String(text).split(/\s+/).filter(Boolean);
    const lines = []; let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (measure(t) <= maxW || !cur) cur = t; else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines;
  }
  function box(page, x, y, w, h, { fill, width = 0.8 } = {}) {
    const o = { x, y, width: w, height: h, borderColor: BLACK, borderWidth: width };
    if (fill) o.color = fill;
    page.drawRectangle(o);
  }
  const GREY = rgb(0.92, 0.93, 0.94), LIGHT = rgb(0.965, 0.97, 0.975);
  // vertically centre a text of a given size inside a cell
  const midY = (y, h, size) => y + h / 2 - size * 0.32;

  async function newDoc(fonts, title, settings, size = [595.28, 841.89]) {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const f = {};
    for (const [k, bytes] of Object.entries(fonts)) f[k] = await doc.embedFont(bytes, { subset: false });
    doc.setTitle(title); doc.setAuthor(settings.organization?.latinName || '');
    doc.setCreator('MT24–O.5.5'); doc.setProducer('Municipal Invoicing'); doc.setCreationDate(new Date());
    const page = doc.addPage(size);
    return { doc, page, f };
  }

  /* ---------- Arabic statement ---------- */
  async function statementAr(F_, s, d) {
    // d: { commune, y, m, ct, line, balance (centimes|null), issueYear }
    const { doc, page, f } = await newDoc({ R: F_.amiriR, B: F_.amiriB, N: F_.carlitoB }, `Statement ${d.commune.fr} ${d.y}-${C.pad2(d.m)}`, s);
    const ar = s.organization.ar;
    const L = 48, Rr = 547, W = Rr - L;
    const mName = C.MONTHS_AR[d.m - 1], last = C.daysInMonth(d.y, d.m);
    const until = `${last} ${mName} ${d.y}`;

    // header (right) and date (left)
    let y = 795;
    for (const line of ar.headerLines) { drawAr(page, line, { x: 455, y, font: f.B, size: 13.5, align: 'center' }); y -= 19; }
    drawAr(page, `عدد : ………… / ${d.issueYear} / ${ar.refSuffix}`, { x: 455, y, font: f.B, size: 13.5, align: 'center' });
    drawAr(page, `${ar.city} في : ……………………………`, { x: L, y: 795, font: f.B, size: 13.5, align: 'left' });

    // sender / addressee
    y = 672;
    drawAr(page, `من ${ar.sender}`, { x: 297, y, font: f.B, size: 15.5, align: 'center' });
    drawAr(page, 'إلى', { x: 297, y: y - 24, font: f.B, size: 15.5, align: 'center' });
    drawAr(page, `السيد: رئيس جماعة ${d.commune.ar}`, { x: 297, y: y - 48, font: f.B, size: 15.5, align: 'center' });

    // subject + body
    y = 585;
    drawAr(page, `الموضوع: ${ar.subject}`, { x: Rr, y, font: f.B, size: 14.5 });
    const body = d.balance
      ? `وبعد، علاقة بالموضوع المشار إليه أعلاه، يشرفني أن أوافيكم بهذا الجدول التفصيلي الذي يبين الباقي الواجب أداؤه إلى حدود ${until}، حتى تتمكن مصالحكم من القيام بالواجب.`
      : `وبعد، علاقة بالموضوع المشار إليه أعلاه، يشرفني أن أوافيكم بهذا الجدول التفصيلي الذي يبين مجموع الخدمات المقدمة بتراب جماعتكم ومقابلها المالي من 01 ${mName} إلى حدود ${until}، حتى تتمكن مصالحكم من القيام بالواجب.`;
    y -= 34;
    const lines = wrap(body, W - 22, (t) => arWidth(t, f.R, 13.5));
    lines.forEach((ln, i) => drawAr(page, ln, { x: Rr - (i === 0 ? 22 : 0), y: y - i * 23, font: f.R, size: 13.5 }));
    y -= lines.length * 23 + 22;

    // table
    const cw = [119, 110, 110, 160]; // value | unit price | qty | months  (left -> right)
    const cx = [L, L + cw[0], L + cw[0] + cw[1], L + cw[0] + cw[1] + cw[2]];
    const hh = 24, top = y;
    box(page, L, top - 3 * hh, W, 3 * hh, { fill: GREY });
    box(page, cx[3], top - 3 * hh, cw[3], 3 * hh, { fill: GREY });
    box(page, L, top - hh, cx[3] - L, hh); box(page, L, top - 2 * hh, cx[3] - L, hh);
    for (let i = 0; i < 3; i++) box(page, cx[i], top - 3 * hh, cw[i], hh);
    drawAr(page, 'الأشهر', { x: cx[3] + cw[3] / 2, y: midY(top - 3 * hh, 3 * hh, 14), font: f.B, size: 14, align: 'center' });
    drawAr(page, 'الخدمات', { x: (L + cx[3]) / 2, y: midY(top - hh, hh, 13.5), font: f.B, size: 13.5, align: 'center' });
    drawAr(page, s.service.ar, { x: (L + cx[3]) / 2, y: midY(top - 2 * hh, hh, 13.5), font: f.B, size: 13.5, align: 'center' });
    const sub = ['القيمة المالية (درهم)', 'ثمن الوحدة (درهم)', 'الكمية (طن)'];
    sub.forEach((t, i) => drawAr(page, t, { x: cx[i] + cw[i] / 2, y: midY(top - 3 * hh, hh, 12.5), font: f.B, size: 12.5, align: 'center' }));

    let ry = top - 3 * hh;
    const row = (label, qty, price, value, { h = 32, fill, bold = true } = {}) => {
      ry -= h;
      for (let i = 0; i < 4; i++) box(page, cx[i], ry, cw[i], h, { fill });
      const lab = wrap(label, cw[3] - 12, (t) => arWidth(t, f.B, 13));
      lab.forEach((ln, i) => drawAr(page, ln, { x: cx[3] + cw[3] / 2, y: midY(ry, h, 13) + (lab.length - 1) * 8 - i * 16, font: f.B, size: 13, align: 'center' }));
      [value, price, qty].forEach((t, i) => t && drawLtr(page, t, { x: cx[i] + cw[i] / 2, y: midY(ry, h, 13), font: f.N, size: 13, align: 'center' }));
    };
    const pu = C.fmtMoney(C.unitPriceTTC(s.pricing.unitPriceHT, s.pricing.vatPct));
    if (d.balance) {
      const p = C.prevMonth(d.y, d.m);
      const lbl = d.balance > 0 ? 'الباقي الواجب أداؤه إلى حدود' : 'رصيد مؤدى مسبقًا إلى حدود';
      row(`${lbl} ${C.daysInMonth(p.y, p.m)} ${C.MONTHS_AR[p.m - 1]} ${p.y}`, '', '', C.fmtMoney(d.balance), { h: 44 });
    }
    row(`${mName} ${d.y}`, C.fmtQty(d.ct), pu, C.fmtMoney(d.line.ttc));
    const due = d.line.ttc + (d.balance || 0);
    row('المجموع', C.fmtQty(d.ct), pu, C.fmtMoney(due), { fill: LIGHT });

    // amount due box
    ry -= 26;
    const bh = 34, split = L + 175;
    box(page, L, ry - bh, W, bh); box(page, L, ry - bh, split - L, bh);
    drawAr(page, `المبالغ المالية الواجب أداؤها إلى حدود ${until}:`, { x: Rr - 10, y: midY(ry - bh, bh, 13.5), font: f.B, size: 13.5 });
    const amt = C.fmtMoney(due);
    const aw = f.N.widthOfTextAtSize(amt, 14.5), dw = arWidth('درهم', f.B, 13.5);
    const startX = L + (split - L - aw - dw - 8) / 2;
    drawAr(page, 'درهم', { x: startX, y: midY(ry - bh, bh, 13.5), font: f.B, size: 13.5, align: 'left' });
    drawLtr(page, amt, { x: startX + dw + 8, y: midY(ry - bh, bh, 14.5), font: f.N, size: 14.5 });

    // signatures
    const sy = Math.min(ry - bh - 52, 300);
    const sig = s.signatories;
    drawAr(page, sig.president.titleAr, { x: 430, y: sy, font: f.B, size: 14, align: 'center' });
    drawAr(page, sig.operator.titleAr, { x: 165, y: sy, font: f.B, size: 14, align: 'center' });
    drawAr(page, sig.president.nameAr, { x: 430, y: sy - 110, font: f.B, size: 13.5, align: 'center' });
    drawAr(page, sig.operator.nameAr, { x: 165, y: sy - 110, font: f.B, size: 13.5, align: 'center' });
    return doc.save();
  }

  /* ---------- French invoice ---------- */
  async function invoiceFr(F_, s, d) {
    const { doc, page, f } = await newDoc({ R: F_.carlitoR, B: F_.carlitoB }, `Invoice ${d.commune.fr} ${d.y}-${C.pad2(d.m)}`, s);
    const fr = s.organization.fr;
    const L = 48, Rr = 547, W = Rr - L;
    const mName = C.MONTHS_FR[d.m - 1];

    let y = 795;
    for (const line of fr.headerLines) { drawLtr(page, line, { x: L, y, font: f.R, size: 12.5 }); y -= 16; }
    drawLtr(page, fr.shortName, { x: L + 85, y: y - 6, font: f.B, size: 19, align: 'center' });
    drawLtr(page, `N° : ………… / ${d.issueYear} /${fr.refSuffix}`, { x: L + 85, y: y - 30, font: f.B, size: 14, align: 'center' });
    drawLtr(page, `${fr.city} LE : ……………………………`, { x: Rr, y: 795, font: f.B, size: 12.5, align: 'right' });

    y = 640;
    drawLtr(page, `A MONSIEUR LE PRESIDENT DE LA COMMUNE DE ${d.commune.fr}`, { x: 297, y, font: f.B, size: 13.5, align: 'center' });
    y -= 52;
    box(page, 297 - 105, y - 9, 210, 28, { width: 1 });
    drawLtr(page, `FACTURE : N° ${C.pad2(d.m)}/${d.y}`, { x: 297, y, font: f.B, size: 13.5, align: 'center' });

    // table
    const cw = [175, 55, 80, 85, 104];
    const cx = cw.map((_, i) => L + cw.slice(0, i).reduce((a, b) => a + b, 0));
    const top = y - 45, hh = 36, bh = 60;
    const heads = ['DESIGNATION', 'UNITÉ', 'QUANTITES', 'PRIX UNITAIRE (DH.HT)', 'PRIX TOTAL (DH.HT)'];
    heads.forEach((t, i) => {
      box(page, cx[i], top - hh, cw[i], hh, { fill: GREY });
      const ls = wrap(t, cw[i] - 8, (x) => f.B.widthOfTextAtSize(x, 10.5));
      ls.forEach((ln, k) => drawLtr(page, ln, { x: cx[i] + cw[i] / 2, y: midY(top - hh, hh, 10.5) + (ls.length - 1) * 6 - k * 12, font: f.B, size: 10.5, align: 'center' }));
    });
    const by = top - hh - bh;
    cw.forEach((w, i) => box(page, cx[i], by, w, bh));
    const des = wrap(`${s.service.fr} DU MOIS DE ${mName} ${d.y}`, cw[0] - 12, (x) => f.B.widthOfTextAtSize(x, 11.5));
    des.forEach((ln, k) => drawLtr(page, ln, { x: cx[0] + cw[0] / 2, y: midY(by, bh, 11.5) + (des.length - 1) * 7 - k * 14, font: f.B, size: 11.5, align: 'center' }));
    const vals = ['TONNE', C.fmtQty(d.ct), C.fmtMoney(s.pricing.unitPriceHT), C.fmtMoney(d.line.ht)];
    vals.forEach((t, i) => drawLtr(page, t, { x: cx[i + 1] + cw[i + 1] / 2, y: midY(by, bh, 12.5), font: f.B, size: 12.5, align: 'center' }));
    // TVA and TTC rows under the right part of the table
    const rh = 30, labX = cx[1], labW = cw[1] + cw[2] + cw[3];
    const tRows = [[`TVA ${s.pricing.vatPct} %`, d.line.tva, null], ['TOTAL TTC', d.line.ttc, LIGHT]];
    tRows.forEach(([lab, v, fill], k) => {
      const yy = by - (k + 1) * rh;
      box(page, labX, yy, labW, rh, { fill }); box(page, cx[4], yy, cw[4], rh, { fill });
      drawLtr(page, lab, { x: labX + labW / 2, y: midY(yy, rh, 12.5), font: f.B, size: 12.5, align: 'center' });
      drawLtr(page, C.fmtMoney(v), { x: cx[4] + cw[4] / 2, y: midY(yy, rh, 12.5), font: f.B, size: 12.5, align: 'center' });
    });

    // amount in words
    let wy = by - 2 * rh - 28;
    const words = wrap(C.amountWordsFr(d.line.ttc), W - 30, (x) => f.B.widthOfTextAtSize(x, 12));
    const wh = 30 + words.length * 17;
    box(page, L, wy - wh, W, wh);
    drawLtr(page, 'Arrêté la présente facture à la somme de :', { x: L + 14, y: wy - 19, font: f.B, size: 12 });
    words.forEach((ln, k) => drawLtr(page, ln, { x: 297, y: wy - 38 - k * 17, font: f.B, size: 12, align: 'center' }));

    // signatures
    const sy = Math.min(wy - wh - 55, 300), sig = s.signatories;
    const block = (title, name, cxm) => {
      const ls = wrap(title, 230, (x) => f.B.widthOfTextAtSize(x, 12));
      ls.forEach((ln, k) => drawLtr(page, ln, { x: cxm, y: sy - k * 15, font: f.B, size: 12, align: 'center' }));
      drawLtr(page, name, { x: cxm, y: sy - 110, font: f.B, size: 12, align: 'center' });
    };
    block(sig.president.titleFr, sig.president.nameFr, 165);
    block(sig.operator.titleFr, sig.operator.nameFr, 430);
    return doc.save();
  }

  /* ---------- shared pieces for the new documents ---------- */
  const hasAr = (t) => /[؀-ۿ]/.test(t);
  function cell(page, f, text, x, y, w, h, { size = 10.5, bold = true, align = 'center' } = {}) {
    if (text === null || text === undefined || text === '') return;
    text = String(text);
    const pad = 6;
    if (hasAr(text)) {
      const font = bold ? f.B : f.R;
      const lines = wrap(text, w - 2 * pad, (t) => arWidth(t, font, size));
      const lh = size * 1.25;
      lines.forEach((ln, i) => {
        const yy = midY(y, h, size) + ((lines.length - 1) / 2 - i) * lh;
        const xx = align === 'center' ? x + w / 2 : align === 'start' ? x + w - pad : x + pad;
        drawAr(page, ln, { x: xx, y: yy, font, size, align: align === 'center' ? 'center' : align === 'start' ? 'right' : 'left' });
      });
    } else {
      const font = bold ? f.N : (f.NR || f.N);
      const xx = align === 'center' ? x + w / 2 : align === 'start' ? x + pad : x + w - pad;
      const lines = wrap(text, w - 2 * pad, (t) => font.widthOfTextAtSize(t, size));
      const lh = size * 1.2;
      lines.forEach((ln, i) => drawLtr(page, ln, { x: xx, y: midY(y, h, size) + ((lines.length - 1) / 2 - i) * lh, font, size, align: align === 'center' ? 'center' : align === 'start' ? 'left' : 'right' }));
    }
  }
  /* RTL table: cols listed right -> left. rows: { cells, fill, bold, size } */
  function tableRtl(page, f, { right, top, cols, head, rows, rowH = 22, headH = 28, size = 10, headSize = 10.5 }) {
    const xs = []; let x = right;
    for (const c of cols) { x -= c.w; xs.push(x); }
    cols.forEach((c, i) => { box(page, xs[i], top - headH, c.w, headH, { fill: GREY }); cell(page, f, head[i], xs[i], top - headH, c.w, headH, { size: headSize }); });
    let y = top - headH;
    for (const r of rows) {
      y -= rowH;
      cols.forEach((c, i) => {
        box(page, xs[i], y, c.w, rowH, { fill: r.fill });
        cell(page, f, r.cells[i], xs[i], y, c.w, rowH, { size: r.size || size, bold: r.bold !== false, align: c.align || 'center' });
      });
    }
    return y;
  }
  /* LTR table: cols listed left -> right */
  function tableLtr(page, f, { left, top, cols, head, rows, rowH = 22, headH = 28, size = 10, headSize = 9.5 }) {
    const xs = []; let x = left;
    for (const c of cols) { xs.push(x); x += c.w; }
    cols.forEach((c, i) => { box(page, xs[i], top - headH, c.w, headH, { fill: GREY }); cell(page, f, head[i], xs[i], top - headH, c.w, headH, { size: headSize }); });
    let y = top - headH;
    for (const r of rows) {
      y -= rowH;
      cols.forEach((c, i) => {
        box(page, xs[i], y, c.w, rowH, { fill: r.fill });
        cell(page, f, r.cells[i], xs[i], y, c.w, rowH, { size: r.size || size, bold: r.bold !== false, align: c.align || 'center' });
      });
    }
    return y;
  }
  function orgHeaderFr(page, f, s, { x = 40, y = 800, size = 10.5 } = {}) {
    for (const line of s.organization.fr.headerLines) { drawLtr(page, line, { x, y, font: f.N, size }); y -= size * 1.35; }
    drawLtr(page, s.organization.fr.shortName, { x: x + 70, y: y - 2, font: f.N, size: size + 3, align: 'center' });
    return y;
  }
  const MONTHS_FR_LOW = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const MONTHS_FR_HEAD = ['JANV', 'FÉVR', 'MARS', 'AVR', 'MAI', 'JUIN', 'JUIL', 'AOÛT', 'SEPT', 'OCT', 'NOV', 'DÉC'];
  const MONTHS_FR_FULL = ['JANVIER', 'FÉVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOÛT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DÉCEMBRE'];

  function orgHeaderAr(page, f, s, { x = 455, y = 795, size = 12.5, ref = null } = {}) {
    for (const line of s.organization.ar.headerLines) { drawAr(page, line, { x, y, font: f.B, size, align: 'center' }); y -= size * 1.45; }
    if (ref) { drawAr(page, ref, { x, y, font: f.B, size, align: 'center' }); y -= size * 1.45; }
    return y;
  }
  const today = () => { const d = new Date(); return `${C.pad2(d.getDate())}/${C.pad2(d.getMonth() + 1)}/${d.getFullYear()}`; };
  const dash = '—';
  const lineOf = (ct, pu, vat) => C.computeLine(ct, pu, vat);

  /* ---------- monthly summary (internal, Arabic) ---------- */
  async function summaryMonthlyAr(F_, s, d) {
    // d: { y, m, rows: [{ ar, kg, ct, ht, tva, ttc, balance, due }], pricing }
    const { doc, page, f } = await newDoc({ R: F_.amiriR, B: F_.amiriB, N: F_.carlitoB, NR: F_.carlitoR }, `Monthly Summary ${d.y}-${C.pad2(d.m)}`, s);
    const L = 40, R = 555;
    orgHeaderAr(page, f, s, { x: 470, y: 800, size: 11.5 });
    drawAr(page, `أُنشئ في ${today()}`, { x: L, y: 800, font: f.R, size: 10.5, align: 'left' });
    drawAr(page, `ملخص الفوترة الشهرية — ${C.MONTHS_AR[d.m - 1]} ${d.y}`, { x: 297, y: 700, font: f.B, size: 17, align: 'center' });
    drawAr(page, `${s.service.ar} — سعر الوحدة ${C.fmtMoney(d.pricing.unitPriceHT)} درهم للطن دون رسوم — الضريبة على القيمة المضافة ${d.pricing.vatPct}%`, { x: 297, y: 678, font: f.R, size: 11, align: 'center' });
    const withBal = d.rows.some((r) => r.balance);
    const cols = withBal
      ? [{ w: 18 }, { w: 92, align: 'start' }, { w: 58 }, { w: 48 }, { w: 60 }, { w: 52 }, { w: 60 }, { w: 54 }, { w: 61 }]
      : [{ w: 22 }, { w: 110, align: 'start' }, { w: 68 }, { w: 56 }, { w: 75 }, { w: 64 }, { w: 75 }, { w: 45 }];
    const head = withBal
      ? ['#', 'الجماعة', 'الوزن (كلغ)', 'الكمية (طن)', 'دون رسوم', 'الضريبة', 'مع الرسوم', 'متبقٍّ سابق', 'المستحق']
      : ['#', 'الجماعة', 'الوزن (كلغ)', 'الكمية (طن)', 'دون رسوم', 'الضريبة', 'مع الرسوم', 'فرنسية'];
    const T = { kg: 0, ct: 0, ht: 0, tva: 0, ttc: 0, bal: 0, due: 0 };
    const rows = d.rows.map((r, i) => {
      T.kg += r.kg || 0; T.ct += r.ct || 0; T.ht += r.ht || 0; T.tva += r.tva || 0; T.ttc += r.ttc || 0; T.bal += r.balance || 0; T.due += r.due || 0;
      const base = [String(i + 1), r.ar, r.kg == null ? dash : C.fmtKg(r.kg), r.ct == null ? dash : C.fmtQty(r.ct), r.ht == null ? dash : C.fmtMoney(r.ht), r.tva == null ? dash : C.fmtMoney(r.tva), r.ttc == null ? dash : C.fmtMoney(r.ttc)];
      return { cells: withBal ? [...base, r.balance ? C.fmtMoney(r.balance) : dash, r.due == null ? dash : C.fmtMoney(r.due)] : [...base, r.french ? '✓' : ''], bold: false };
    });
    const tot = ['', 'المجموع', C.fmtKg(T.kg), C.fmtQty(T.ct), C.fmtMoney(T.ht), C.fmtMoney(T.tva), C.fmtMoney(T.ttc)];
    rows.push({ cells: withBal ? [...tot, T.bal ? C.fmtMoney(T.bal) : dash, C.fmtMoney(T.due)] : [...tot, ''], fill: LIGHT });
    const rowH = Math.min(26, Math.max(18, Math.floor(560 / (rows.length + 1))));
    if (!withBal) rows.forEach((r) => { if (r.cells[7] === '✓') r.cells[7] = 'نعم'; });
    const bottom = tableRtl(page, f, { right: R, top: 655, cols, head, rows, rowH, size: 9.5, headSize: 9.5 });
    drawAr(page, 'وثيقة داخلية للمتابعة — المبالغ محسوبة بالسنتيم ومقرّبة سطرًا سطرًا، والمجموع هو مجموع الأسطر.', { x: R, y: bottom - 22, font: f.R, size: 9.5 });
    return doc.save();
  }

  /* ---------- annual summary (internal, Arabic, landscape) ---------- */
  async function summaryAnnualAr(F_, s, d) {
    // d: { y, communes: [{ ar, key }], months: { 'key': { 1: {ct, ttc}, ... } }, status: [{ ar, ct, ht, tva, ttc, paidYear, remaining }] , covered: [m...] }
    const LAND = [841.89, 595.28];
    const { doc, page: p1, f } = await newDoc({ R: F_.amiriR, B: F_.amiriB, N: F_.carlitoB, NR: F_.carlitoR }, `Annual Summary ${d.y}`, s, LAND);
    const R = 811;
    const monthsCols = Array.from({ length: 12 }, () => ({ w: 51 }));
    const head = ['الجماعة', ...C.MONTHS_AR, 'المجموع'];
    const cols = [{ w: 86, align: 'start' }, ...monthsCols, { w: 78 }];
    const covered = d.covered.length ? `الأشهر المسجلة: ${d.covered.map((m) => C.MONTHS_AR[m - 1]).join('، ')}` : 'لا توجد أشهر مسجلة';
    const pageHead = (page, title) => {
      orgHeaderAr(page, f, s, { x: 730, y: 565, size: 10.5 });
      drawAr(page, `أُنشئ في ${today()}`, { x: 30, y: 565, font: f.R, size: 10, align: 'left' });
      drawAr(page, title, { x: 421, y: 490, font: f.B, size: 16, align: 'center' });
      drawAr(page, covered, { x: 421, y: 472, font: f.R, size: 10.5, align: 'center' });
    };
    const matrix = (page, title, pick, fmt) => {
      pageHead(page, title);
      const totals = Array(12).fill(0); let grand = 0;
      const rows = d.communes.map((c) => {
        let sum = 0;
        const vals = Array.from({ length: 12 }, (_, i) => { const v = d.months[c.key]?.[i + 1]; if (!v) return dash; const x = pick(v); sum += x; totals[i] += x; return fmt(x); });
        grand += sum;
        return { cells: [c.ar, ...vals, sum ? fmt(sum) : dash], bold: false, size: 8.5 };
      });
      rows.push({ cells: ['المجموع', ...totals.map((t) => (t ? fmt(t) : dash)), fmt(grand)], fill: LIGHT, size: 8.5 });
      tableRtl(page, f, { right: R, top: 455, cols, head, rows, rowH: Math.min(22, Math.floor(420 / (rows.length + 1))), headH: 24, headSize: 9.5 });
    };
    matrix(p1, `الكميات الشهرية بالطن — سنة ${d.y}`, (v) => v.ct, (x) => C.fmtQty(x));
    matrix(doc.addPage(LAND), `المبالغ الشهرية مع الرسوم (درهم) — سنة ${d.y}`, (v) => v.ttc, (x) => C.fmtMoney(x));
    const p3 = doc.addPage(LAND);
    pageHead(p3, `الوضعية المالية لكل جماعة — سنة ${d.y}`);
    const sc = [{ w: 130, align: 'start' }, { w: 95 }, { w: 105 }, { w: 95 }, { w: 110 }, { w: 110 }, { w: 115 }];
    const T = { ct: 0, ht: 0, tva: 0, ttc: 0, paid: 0, rem: 0 };
    const srows = d.status.map((r) => {
      T.ct += r.ct; T.ht += r.ht; T.tva += r.tva; T.ttc += r.ttc; T.paid += r.paidYear; T.rem += r.remaining ?? 0;
      return { cells: [r.ar, C.fmtQty(r.ct), C.fmtMoney(r.ht), C.fmtMoney(r.tva), C.fmtMoney(r.ttc), r.paidYear ? C.fmtMoney(r.paidYear) : dash, r.remaining == null ? dash : C.fmtMoney(r.remaining)], bold: false, size: 9 };
    });
    srows.push({ cells: ['المجموع', C.fmtQty(T.ct), C.fmtMoney(T.ht), C.fmtMoney(T.tva), C.fmtMoney(T.ttc), C.fmtMoney(T.paid), C.fmtMoney(T.rem)], fill: LIGHT, size: 9 });
    const b = tableRtl(p3, f, { right: 796, top: 455, cols: sc, head: ['الجماعة', 'الكمية (طن)', 'دون رسوم', 'الضريبة', 'مع الرسوم', `المؤدى خلال ${d.y}`, 'الباقي إلى نهاية السنة'], rows: srows, rowH: Math.min(22, Math.floor(420 / (srows.length + 1))), headH: 26, headSize: 10 });
    drawAr(p3, '«الباقي» يُحسب من سجل الأداءات: الرصيد الافتتاحي مضافًا إليه المفوتر، ناقص المؤدى. يظهر «—» للجماعات غير المتابَعة.', { x: 796, y: b - 20, font: f.R, size: 9.5 });
    return doc.save();
  }

  /* ---------- cumulative invoice (French) ---------- */
  const FR_SHORT = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
  async function cumulativeFr(F_, s, d) {
    // d: { commune, months: [{ y, m, ct, pu }], label, issueYear }
    const { doc, page, f } = await newDoc({ R: F_.carlitoR, B: F_.carlitoB }, `Cumulative Invoice ${d.commune.fr}`, s);
    const fr = s.organization.fr, vat = s.pricing.vatPct;
    const L = 48, Rr = 547, W = Rr - L;
    let y = 800;
    for (const line of fr.headerLines) { drawLtr(page, line, { x: L, y, font: f.B, size: 11.5 }); y -= 14.5; }
    drawLtr(page, fr.shortName, { x: L + 80, y: y - 4, font: f.B, size: 17, align: 'center' });
    drawLtr(page, `N° : ………… / ${d.issueYear} /${fr.refSuffix}`, { x: L + 80, y: y - 25, font: f.B, size: 13, align: 'center' });
    drawLtr(page, `${fr.city} LE : ……………………………`, { x: Rr, y: 800, font: f.B, size: 12, align: 'right' });
    drawLtr(page, `A MONSIEUR LE PRESIDENT DE LA COMMUNE DE ${d.commune.fr}`, { x: 297, y: 668, font: f.B, size: 12.5, align: 'center' });
    box(page, 297 - 110, 626, 220, 26, { width: 1 });
    drawLtr(page, d.label, { x: 297, y: 635, font: f.B, size: 12.5, align: 'center' });

    const rows = d.months.map((mo) => ({ ...mo, ...lineOf(mo.ct, mo.pu, vat) }));
    const samePu = rows.every((r) => r.pu === rows[0].pu);
    const cw = [44, 82, 70, 70, 78, 72, 83];
    const cx = cw.map((_, i) => L + cw.slice(0, i).reduce((a, b) => a + b, 0));
    const heads = ["N° D'ORDRE", "DATE DE L'OPERATION", 'QUANTITES (T)', 'PRIX UNITAIRE (DH.HT)', 'PRIX TOTAL (DH.HT)', `MONTANT TVA ${vat}% (DH)`, 'PRIX TTC (DH)'];
    const top = 600, hh = 38;
    heads.forEach((t, i) => {
      box(page, cx[i], top - hh, cw[i], hh, { fill: GREY });
      const ls = wrap(t, cw[i] - 6, (x) => f.B.widthOfTextAtSize(x, 9));
      ls.forEach((ln, k) => drawLtr(page, ln, { x: cx[i] + cw[i] / 2, y: midY(top - hh, hh, 9) + ((ls.length - 1) / 2 - k) * 11, font: f.B, size: 9, align: 'center' }));
    });
    const rh = Math.min(30, Math.max(19, Math.floor(300 / rows.length)));
    let ry = top - hh;
    rows.forEach((r, i) => {
      ry -= rh;
      const vals = [String(i + 1), `${FR_SHORT[r.m - 1]}-${String(r.y).slice(2)}`, C.fmtQty(r.ct), samePu ? null : C.fmtMoney(r.pu), C.fmtMoney(r.ht), C.fmtMoney(r.tva), C.fmtMoney(r.ttc)];
      vals.forEach((t, k) => {
        if (k === 3 && samePu) return;
        box(page, cx[k], ry, cw[k], rh);
        drawLtr(page, t, { x: k >= 2 ? cx[k] + cw[k] - 6 : cx[k] + cw[k] / 2, y: midY(ry, rh, 11), font: f.B, size: 11, align: k >= 2 ? 'right' : 'center' });
      });
    });
    if (samePu) { box(page, cx[3], ry, cw[3], top - hh - ry); drawLtr(page, C.fmtMoney(rows[0].pu), { x: cx[3] + cw[3] / 2, y: midY(ry, top - hh - ry, 11.5), font: f.B, size: 11.5, align: 'center' }); }
    const T = rows.reduce((a, r) => ({ ct: a.ct + r.ct, ht: a.ht + r.ht, tva: a.tva + r.tva, ttc: a.ttc + r.ttc }), { ct: 0, ht: 0, tva: 0, ttc: 0 });
    const th = 26; ry -= th;
    box(page, cx[0], ry, cw[0] + cw[1], th, { fill: LIGHT });
    drawLtr(page, 'TOTAL', { x: cx[0] + (cw[0] + cw[1]) / 2, y: midY(ry, th, 11.5), font: f.B, size: 11.5, align: 'center' });
    [[2, C.fmtQty(T.ct)], [3, ''], [4, C.fmtMoney(T.ht)], [5, C.fmtMoney(T.tva)], [6, C.fmtMoney(T.ttc)]].forEach(([k, t]) => {
      box(page, cx[k], ry, cw[k], th, { fill: LIGHT });
      if (t) drawLtr(page, t, { x: cx[k] + cw[k] - 6, y: midY(ry, th, 11.5), font: f.B, size: 11.5, align: 'right' });
    });
    const words = wrap(C.amountWordsFr(T.ttc), W - 30, (x) => f.B.widthOfTextAtSize(x, 11.5));
    const wy = ry - 18, wh = 28 + words.length * 16;
    box(page, L, wy - wh, W, wh);
    drawLtr(page, 'Arrêté la présente facture à la somme de :', { x: L + 12, y: wy - 17, font: f.B, size: 11.5 });
    words.forEach((ln, k) => drawLtr(page, ln, { x: 297, y: wy - 35 - k * 16, font: f.B, size: 11.5, align: 'center' }));
    const sy = Math.min(wy - wh - 38, 260), sig = s.signatories;
    const gap = Math.max(60, Math.min(110, sy - 50));
    [[sig.president, 165], [sig.operator, 430]].forEach(([p, x]) => {
      wrap(p.titleFr, 230, (t) => f.B.widthOfTextAtSize(t, 11.5)).forEach((ln, k) => drawLtr(page, ln, { x, y: sy - k * 14, font: f.B, size: 11.5, align: 'center' }));
      drawLtr(page, p.nameFr, { x, y: sy - gap, font: f.B, size: 11.5, align: 'center' });
    });
    return doc.save();
  }

  /* ---------- cumulative statement (Arabic) ---------- */
  async function cumulativeAr(F_, s, d) {
    const { doc, page, f } = await newDoc({ R: F_.amiriR, B: F_.amiriB, N: F_.carlitoB, NR: F_.carlitoR }, `Cumulative Statement ${d.commune.fr}`, s);
    const ar = s.organization.ar, vat = s.pricing.vatPct;
    const L = 48, Rr = 547, W = Rr - L;
    const first = d.months[0], last = d.months[d.months.length - 1];
    const from = `01 ${C.MONTHS_AR[first.m - 1]} ${first.y}`, to = `${C.daysInMonth(last.y, last.m)} ${C.MONTHS_AR[last.m - 1]} ${last.y}`;
    orgHeaderAr(page, f, s, { x: 455, y: 800, size: 12.5, ref: `عدد : ………… / ${d.issueYear} / ${ar.refSuffix}` });
    drawAr(page, `${ar.city} في : ……………………………`, { x: L, y: 800, font: f.B, size: 12.5, align: 'left' });
    drawAr(page, `من ${ar.sender}`, { x: 297, y: 690, font: f.B, size: 14.5, align: 'center' });
    drawAr(page, 'إلى', { x: 297, y: 668, font: f.B, size: 14.5, align: 'center' });
    drawAr(page, `السيد: رئيس جماعة ${d.commune.ar}`, { x: 297, y: 646, font: f.B, size: 14.5, align: 'center' });
    drawAr(page, `الموضوع: ${ar.subject}`, { x: Rr, y: 608, font: f.B, size: 13.5 });
    const body = `وبعد، علاقة بالموضوع المشار إليه أعلاه، يشرفني أن أوافيكم بهذا الجدول التفصيلي الذي يبين مجموع الخدمات المقدمة بتراب جماعتكم ومقابلها المالي من ${from} إلى حدود ${to}، حتى تتمكن مصالحكم من القيام بالواجب.`;
    const lines = wrap(body, W - 20, (t) => arWidth(t, f.R, 12.5));
    lines.forEach((ln, i) => drawAr(page, ln, { x: Rr - (i === 0 ? 20 : 0), y: 580 - i * 21, font: f.R, size: 12.5 }));
    const top = 580 - lines.length * 21 - 14;
    const pu0 = d.months[0].pu;
    const rows = d.months.map((mo) => {
      const k = lineOf(mo.ct, mo.pu, vat);
      return { cells: [`${C.MONTHS_AR[mo.m - 1]} ${mo.y}`, C.fmtQty(mo.ct), C.fmtMoney(C.unitPriceTTC(mo.pu, vat)), C.fmtMoney(k.ttc)], bold: true, _ct: mo.ct, _ttc: k.ttc };
    });
    const T = rows.reduce((a, r) => ({ ct: a.ct + r._ct, ttc: a.ttc + r._ttc }), { ct: 0, ttc: 0 });
    const samePu = d.months.every((mo) => mo.pu === pu0);
    rows.push({ cells: ['المجموع', C.fmtQty(T.ct), samePu ? C.fmtMoney(C.unitPriceTTC(pu0, vat)) : '', C.fmtMoney(T.ttc)], fill: LIGHT });
    const rowH = Math.min(30, Math.max(19, Math.floor(270 / rows.length)));
    const bottom = tableRtl(page, f, { right: Rr, top, cols: [{ w: 160 }, { w: 110 }, { w: 110 }, { w: 119 }], head: ['الأشهر', 'الكمية (طن)', 'ثمن الوحدة (درهم)', 'القيمة المالية (درهم)'], rows, rowH, headH: 28, size: 11.5, headSize: 11.5 });
    const by = bottom - 16, bh = 30, split = L + 170;
    box(page, L, by - bh, W, bh); box(page, L, by - bh, split - L, bh);
    drawAr(page, `المبالغ المالية الواجب أداؤها عن الفترة من ${from} إلى ${to}:`, { x: Rr - 8, y: midY(by - bh, bh, 12), font: f.B, size: 12 });
    const amt = C.fmtMoney(T.ttc), aw = f.N.widthOfTextAtSize(amt, 13.5), dw = arWidth('درهم', f.B, 12.5);
    const sx = L + (split - L - aw - dw - 8) / 2;
    drawAr(page, 'درهم', { x: sx, y: midY(by - bh, bh, 12.5), font: f.B, size: 12.5, align: 'left' });
    drawLtr(page, amt, { x: sx + dw + 8, y: midY(by - bh, bh, 13.5), font: f.N, size: 13.5 });
    const sy = Math.min(by - bh - 40, 260), sig = s.signatories, gap = Math.max(60, Math.min(110, sy - 50));
    drawAr(page, sig.president.titleAr, { x: 430, y: sy, font: f.B, size: 13, align: 'center' });
    drawAr(page, sig.operator.titleAr, { x: 165, y: sy, font: f.B, size: 13, align: 'center' });
    drawAr(page, sig.president.nameAr, { x: 430, y: sy - gap, font: f.B, size: 12.5, align: 'center' });
    drawAr(page, sig.operator.nameAr, { x: 165, y: sy - gap, font: f.B, size: 12.5, align: 'center' });
    return doc.save();
  }

  /* ---------- monthly summary (French) ---------- */
  async function summaryMonthlyFr(F_, s, d) {
    const { doc, page, f } = await newDoc({ N: F_.carlitoB, NR: F_.carlitoR }, `Monthly Summary ${d.y}-${C.pad2(d.m)} FR`, s);
    const L = 40;
    orgHeaderFr(page, f, s, { x: L, y: 800 });
    drawLtr(page, `Établi le ${today()}`, { x: 555, y: 800, font: f.NR, size: 10, align: 'right' });
    drawLtr(page, `RÉCAPITULATIF MENSUEL DE FACTURATION — ${MONTHS_FR_FULL[d.m - 1]} ${d.y}`, { x: 297, y: 700, font: f.N, size: 14.5, align: 'center' });
    drawLtr(page, `${s.service.fr} — Prix unitaire ${C.fmtMoney(d.pricing.unitPriceHT)} DH HT la tonne — TVA ${d.pricing.vatPct} %`, { x: 297, y: 682, font: f.NR, size: 10, align: 'center' });
    const withBal = d.rows.some((r) => r.balance);
    const cols = withBal
      ? [{ w: 18 }, { w: 96, align: 'start' }, { w: 58 }, { w: 48 }, { w: 62 }, { w: 54 }, { w: 62 }, { w: 58 }, { w: 59 }]
      : [{ w: 24 }, { w: 133, align: 'start' }, { w: 70 }, { w: 60 }, { w: 80 }, { w: 68 }, { w: 80 }];
    const head = withBal
      ? ['N°', 'COMMUNE', 'POIDS (KG)', 'QUANTITÉ (T)', 'MONTANT HT', 'TVA', 'MONTANT TTC', 'RELIQUAT ANTÉRIEUR', 'MONTANT DÛ']
      : ['N°', 'COMMUNE', 'POIDS (KG)', 'QUANTITÉ (T)', 'MONTANT HT (DH)', 'TVA (DH)', 'MONTANT TTC (DH)'];
    const T = { kg: 0, ct: 0, ht: 0, tva: 0, ttc: 0, bal: 0, due: 0 };
    const rows = d.rows.map((r, i) => {
      T.kg += r.kg || 0; T.ct += r.ct || 0; T.ht += r.ht || 0; T.tva += r.tva || 0; T.ttc += r.ttc || 0; T.bal += r.balance || 0; T.due += r.due || 0;
      const base = [String(i + 1), r.fr, r.kg == null ? dash : C.fmtKg(r.kg), r.ct == null ? dash : C.fmtQty(r.ct), r.ht == null ? dash : C.fmtMoney(r.ht), r.tva == null ? dash : C.fmtMoney(r.tva), r.ttc == null ? dash : C.fmtMoney(r.ttc)];
      return { cells: withBal ? [...base, r.balance ? C.fmtMoney(r.balance) : dash, r.due == null ? dash : C.fmtMoney(r.due)] : base, bold: false };
    });
    const tot = ['', 'TOTAL', C.fmtKg(T.kg), C.fmtQty(T.ct), C.fmtMoney(T.ht), C.fmtMoney(T.tva), C.fmtMoney(T.ttc)];
    rows.push({ cells: withBal ? [...tot, T.bal ? C.fmtMoney(T.bal) : dash, C.fmtMoney(T.due)] : tot, fill: LIGHT });
    const rowH = Math.min(26, Math.max(18, Math.floor(560 / (rows.length + 1))));
    const bottom = tableLtr(page, f, { left: L, top: 660, cols, head, rows, rowH, size: 9.5, headSize: 8.5, headH: 30 });
    drawLtr(page, 'Document interne de suivi — montants calculés au centime et arrondis ligne par ligne ; le total est la somme des lignes.', { x: L, y: bottom - 20, font: f.NR, size: 9 });
    return doc.save();
  }

  /* ---------- annual summary (French, landscape) ---------- */
  async function summaryAnnualFr(F_, s, d) {
    const LAND = [841.89, 595.28];
    const { doc, page: p1, f } = await newDoc({ N: F_.carlitoB, NR: F_.carlitoR }, `Annual Summary ${d.y} FR`, s, LAND);
    const left = 30;
    const cols = [{ w: 112, align: 'start' }, ...Array.from({ length: 12 }, () => ({ w: 50 })), { w: 70 }];
    const head = ['COMMUNE', ...MONTHS_FR_HEAD, 'TOTAL'];
    const covered = d.covered.length ? `Mois enregistrés : ${d.covered.map((m) => MONTHS_FR_LOW[m - 1]).join(', ')}` : 'Aucun mois enregistré';
    const pageHead = (page, title) => {
      orgHeaderFr(page, f, s, { x: left, y: 565, size: 10 });
      drawLtr(page, `Établi le ${today()}`, { x: 811, y: 565, font: f.NR, size: 10, align: 'right' });
      drawLtr(page, title, { x: 421, y: 490, font: f.N, size: 14, align: 'center' });
      drawLtr(page, covered, { x: 421, y: 473, font: f.NR, size: 10, align: 'center' });
    };
    const matrix = (page, title, pick, fmt) => {
      pageHead(page, title);
      const totals = Array(12).fill(0); let grand = 0;
      const rows = d.communes.map((c) => {
        let sum = 0;
        const vals = Array.from({ length: 12 }, (_, i) => { const v = d.months[c.key]?.[i + 1]; if (!v) return dash; const x = pick(v); sum += x; totals[i] += x; return fmt(x); });
        grand += sum;
        return { cells: [c.fr, ...vals, sum ? fmt(sum) : dash], bold: false, size: 8.5 };
      });
      rows.push({ cells: ['TOTAL', ...totals.map((t) => (t ? fmt(t) : dash)), fmt(grand)], fill: LIGHT, size: 8.5 });
      tableLtr(page, f, { left, top: 455, cols, head, rows, rowH: Math.min(22, Math.floor(420 / (rows.length + 1))), headH: 24, headSize: 9 });
    };
    matrix(p1, `QUANTITÉS MENSUELLES (TONNES) — ANNÉE ${d.y}`, (v) => v.ct, (x) => C.fmtQty(x));
    matrix(doc.addPage(LAND), `MONTANTS MENSUELS TTC (DH) — ANNÉE ${d.y}`, (v) => v.ttc, (x) => C.fmtMoney(x));
    const p3 = doc.addPage(LAND);
    pageHead(p3, `SITUATION FINANCIÈRE PAR COMMUNE — ANNÉE ${d.y}`);
    const sc = [{ w: 140, align: 'start' }, { w: 92 }, { w: 105 }, { w: 92 }, { w: 108 }, { w: 108 }, { w: 120 }];
    const T = { ct: 0, ht: 0, tva: 0, ttc: 0, paid: 0, rem: 0 };
    const srows = d.status.map((r) => {
      T.ct += r.ct; T.ht += r.ht; T.tva += r.tva; T.ttc += r.ttc; T.paid += r.paidYear; T.rem += r.remaining ?? 0;
      return { cells: [r.fr, C.fmtQty(r.ct), C.fmtMoney(r.ht), C.fmtMoney(r.tva), C.fmtMoney(r.ttc), r.paidYear ? C.fmtMoney(r.paidYear) : dash, r.remaining == null ? dash : C.fmtMoney(r.remaining)], bold: false, size: 9 };
    });
    srows.push({ cells: ['TOTAL', C.fmtQty(T.ct), C.fmtMoney(T.ht), C.fmtMoney(T.tva), C.fmtMoney(T.ttc), C.fmtMoney(T.paid), C.fmtMoney(T.rem)], fill: LIGHT, size: 9 });
    const b = tableLtr(p3, f, { left: 45, top: 455, cols: sc, head: ['COMMUNE', 'QUANTITÉ (T)', 'MONTANT HT', 'TVA', 'MONTANT TTC', `PAYÉ EN ${d.y}`, `RESTE À PAYER FIN ${d.y}`], rows: srows, rowH: Math.min(22, Math.floor(420 / (srows.length + 1))), headH: 26, headSize: 9.5 });
    drawLtr(p3, '« Reste à payer » = solde d’ouverture + montants facturés dans l’application - paiements enregistrés. « — » : commune non suivie.'.replace(/’/g, "'"), { x: 45, y: b - 20, font: f.NR, size: 9 });
    return doc.save();
  }

  return { statementAr, invoiceFr, summaryMonthlyAr, summaryAnnualAr, summaryMonthlyFr, summaryAnnualFr, cumulativeFr, cumulativeAr, visual, shape };
})();
