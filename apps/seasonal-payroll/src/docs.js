/* Seasonal Payroll — PDF documents (French), drawn with pdf-lib.
   Every organisation-specific text comes from the settings file. */
'use strict';

const Docs = (() => {
  const { PDFDocument, rgb, degrees } = PDFLib;
  const C = Core;
  const A4 = [595.28, 841.89], A4L = [841.89, 595.28];
  const BLACK = rgb(0, 0, 0), GREY = rgb(0.88, 0.89, 0.9), LIGHT = rgb(0.95, 0.955, 0.96);
  const DOTS = '..............................';

  async function newDoc(fonts, title) {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const f = { R: await doc.embedFont(fonts.R, { subset: false }), B: await doc.embedFont(fonts.B, { subset: false }) };
    doc.setTitle(title); doc.setCreator('MT24–O.5.5'); doc.setProducer('Seasonal Payroll'); doc.setCreationDate(new Date());
    return { doc, f };
  }

  /* ---------- drawing primitives ---------- */
  function text(page, s, x, y, { font, size, align = 'left', color = BLACK }) {
    s = String(s ?? '');
    const w = font.widthOfTextAtSize(s, size);
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    page.drawText(s, { x: left, y, size, font, color });
    return w;
  }
  function box(page, x, y, w, h, { fill, width = 0.8, color = BLACK } = {}) {
    const o = { x, y, width: w, height: h, borderColor: color, borderWidth: width };
    if (fill) o.color = fill;
    page.drawRectangle(o);
  }
  function wrap(s, maxW, font, size) {
    const out = [];
    for (const para of String(s).split('\n')) {
      const words = para.split(/\s+/).filter(Boolean); let cur = '';
      for (const w of words) {
        const t = cur ? cur + ' ' + w : w;
        if (font.widthOfTextAtSize(t, size) <= maxW || !cur) cur = t; else { out.push(cur); cur = w; }
      }
      out.push(cur);
    }
    return out;
  }
  /* text centred (or aligned) inside a cell, wrapped, vertically centred */
  function cell(page, s, x, y, w, h, { font, size, align = 'center', color = BLACK, pad = 4, lh = 1.18 }) {
    if (s === null || s === undefined || s === '') return;
    let sz = size, lines = wrap(s, w - 2 * pad, font, sz);
    while (lines.length * sz * lh > h - 2 && sz > 6) { sz -= 0.5; lines = wrap(s, w - 2 * pad, font, sz); }
    const total = lines.length * sz * lh;
    lines.forEach((ln, i) => {
      const yy = y + h / 2 + total / 2 - (i + 1) * sz * lh + sz * 0.22;
      const xx = align === 'center' ? x + w / 2 : align === 'right' ? x + w - pad : x + pad;
      text(page, ln, xx, yy, { font, size: sz, align, color });
    });
  }
  /* justified paragraph; returns the y below it */
  function paragraph(page, s, x, y, w, { font, size, lh = 2, indent = 0 }) {
    const words = String(s).split(/\s+/).filter(Boolean);
    const lines = []; let cur = []; let first = true;
    const width = (ws, ind) => font.widthOfTextAtSize(ws.join(' '), size) + ind;
    for (const wd of words) {
      const ind = first && lines.length === 0 ? indent : 0;
      if (cur.length && width([...cur, wd], ind) > w) { lines.push({ ws: cur, ind }); cur = [wd]; first = false; }
      else cur.push(wd);
    }
    if (cur.length) lines.push({ ws: cur, ind: lines.length === 0 ? indent : 0, last: true });
    for (const ln of lines) {
      const natural = ln.ws.reduce((a, t) => a + font.widthOfTextAtSize(t, size), 0);
      const gap = ln.last || ln.ws.length < 2 ? font.widthOfTextAtSize(' ', size) : (w - ln.ind - natural) / (ln.ws.length - 1);
      let xx = x + ln.ind;
      for (const t of ln.ws) { page.drawText(t, { x: xx, y, size, font, color: BLACK }); xx += font.widthOfTextAtSize(t, size) + gap; }
      y -= size * lh;
    }
    return y;
  }
  /* administrative header, lines centred on one axis (top-left of the page) */
  function orgHeader(page, f, s, { cx = 120, top, size = 10.5 }) {
    let y = top;
    for (const line of s.org.headerLines) { text(page, line, cx, y, { font: f.B, size, align: 'center' }); y -= size * 1.3; }
    return y;
  }
  function signature(page, f, s, { x, y, title, size = 11 }) {
    text(page, `${s.org.city}, le : ${DOTS}`, x, y, { font: f.B, size, align: 'center' });
    text(page, title, x, y - size * 2, { font: f.B, size, align: 'center' });
  }
  const money = (c) => C.fmtMoney(c);
  const fullName = (w) => `${w.nom.toUpperCase()} ${w.prenom.toUpperCase()}`;
  const fill = (tpl, vars) => String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
  function monthsLabel(rows) {
    const years = [...new Set(rows.map((r) => r.y))];
    if (years.length === 1) return `${rows.map((r) => C.MONTHS_FR[r.m - 1]).join(' - ')} ${years[0]}`;
    return rows.map((r) => `${C.MONTHS_FR[r.m - 1]} ${r.y}`).join(' - ');
  }

  /* ---------- 1. Lettre d'engagement (one per quarter) ---------- */
  async function letter(fonts, s, d, startIso) {
    const { doc, f } = await newDoc(fonts, `Lettre d'engagement — ${fullName(d.worker)}`);
    const page = doc.addPage(A4);
    const W = A4[0];
    const male = d.worker.civ !== 'F';
    orgHeader(page, f, s, { cx: 130, top: 790 });
    box(page, 60, 676, W - 120, 22, { fill: GREY, width: 0 });
    text(page, s.letter.title, W / 2, 683, { font: f.B, size: 13, align: 'center' });
    let y = 640;
    for (const ln of s.letter.from) { text(page, ln, W / 2, y, { font: f.B, size: 12, align: 'center' }); y -= 17; }
    text(page, 'à', W / 2, y, { font: f.B, size: 12, align: 'center' }); y -= 17;
    text(page, `${male ? 'M.' : 'Mme'} ${fullName(d.worker)}`, W / 2, y, { font: f.B, size: 12.5, align: 'center' });
    y -= 42;
    const vars = {
      recrute: male ? 'recruté' : 'recrutée', muni: male ? 'muni' : 'munie', civilite: male ? 'Monsieur' : 'Madame',
      date: C.isoToLong(startIso) || DOTS, nom: fullName(d.worker), orgLong: s.org.orgLong, orgShort: s.org.orgShort,
    };
    for (const p of s.letter.paragraphs) y = paragraph(page, fill(p, vars), 70, y, W - 140, { font: f.R, size: 11.5, lh: 2, indent: 32 }) - 6;
    const sy = Math.min(y - 26, 250);
    text(page, 'Lu et accepté', 90, sy, { font: f.B, size: 11 });
    text(page, '(signature de l\'intéressé' + (male ? ')' : 'e)'), 90, sy - 15, { font: f.R, size: 9 });
    signature(page, f, s, { x: W - 165, y: sy, title: s.org.letterSignatory });
    return doc.save();
  }

  /* ---------- 2. État des sommes dues ---------- */
  async function statement(fonts, s, d) {
    const { doc, f } = await newDoc(fonts, `État des sommes dues — ${fullName(d.worker)}`);
    const page = doc.addPage(A4L);
    const W = A4L[0], L = 25;
    const r = d.calc, rows = r.rows, n = rows.length;
    orgHeader(page, f, s, { cx: 125, top: 568, size: 10 });
    text(page, s.etat.title, W / 2, 492, { font: f.B, size: 12, align: 'center' });
    const bw = 430, bx = (W - bw) / 2;
    box(page, bx, 458, bw, 20); cell(page, `EXERCICE ${d.year}`, bx, 458, bw, 20, { font: f.B, size: 10.5 });
    box(page, bx, 432, bw / 2, 20); cell(page, 'CODE BUDGET', bx, 432, bw / 2, 20, { font: f.B, size: 10.5 });
    box(page, bx + bw / 2, 432, bw / 2, 20); cell(page, s.budget.salaries.code, bx + bw / 2, 432, bw / 2, 20, { font: f.B, size: 10.5 });

    const cols = [30, 80, 80, 66, 56, 56, 56, 76, 66, 76, 148];
    const xs = cols.reduce((a, w, i) => (a.push(i ? a[i - 1] + cols[i - 1] : L), a), []);
    const head = ['N°', 'NOM', 'PRÉNOM', 'CIN', 'NOMBRE DE JOURS', "NOMBRE D'HEURES", 'VALEUR DU TAUX', 'TOTAL BRUT', `RCAR (${s.calc.pct} %)`, 'NET À PAYER', 'PÉRIODE'];
    const top = 412, headH = 34;
    const rowH = Math.max(13, Math.min(24, Math.floor(130 / n)));
    const fs = rowH >= 20 ? 10 : 8.5;
    cols.forEach((w, i) => { box(page, xs[i], top - headH, w, headH, { fill: GREY }); cell(page, head[i], xs[i], top - headH, w, headH, { font: f.B, size: 8.5 }); });
    let y = top - headH;
    for (const row of rows) {
      y -= rowH;
      const vals = [null, d.worker.nom.toUpperCase(), d.worker.prenom.toUpperCase(), d.worker.cin.toUpperCase(), String(row.days), String(row.hours), money(r.rate),
        money(row.gross), money(row.emp), money(row.net), `DU ${row.from} AU ${row.to}`];
      cols.forEach((w, i) => { if (i) { box(page, xs[i], y, w, rowH); cell(page, vals[i], xs[i], y, w, rowH, { font: i >= 7 && i <= 9 ? f.B : f.R, size: fs }); } });
    }
    box(page, xs[0], y, cols[0], n * rowH); cell(page, String(d.number ?? ''), xs[0], y, cols[0], n * rowH, { font: f.B, size: 11 });

    // totals table, aligned on the same columns
    const t = r.tot, tTop = y - 14, tHeadH = 26, tRowH = 24;
    const spanW = cols[0] + cols[1] + cols[2] + cols[3];
    const tcols = [{ x: xs[0], w: spanW }, ...[4, 5, 6, 7, 8, 9, 10].map((i) => ({ x: xs[i], w: cols[i] }))];
    const thead = ['', 'NOMBRE DE JOURS', "NOMBRE D'HEURES", 'VALEUR DU TAUX', 'TOTAL BRUT', `RCAR (${s.calc.pct} %)`, 'NET À PAYER', 'N° DE COMPTE (RIB)'];
    const tvals = ['TOTAL', String(t.days), String(t.hours), money(r.rate), money(t.gross), money(t.emp), money(t.net), C.fmtRib(d.worker.rib)];
    tcols.forEach((c, i) => {
      box(page, c.x, tTop - tHeadH, c.w, tHeadH, { fill: GREY }); cell(page, thead[i], c.x, tTop - tHeadH, c.w, tHeadH, { font: f.B, size: 8.5 });
      box(page, c.x, tTop - tHeadH - tRowH, c.w, tRowH, { fill: i >= 4 && i <= 6 ? LIGHT : null });
      cell(page, tvals[i], c.x, tTop - tHeadH - tRowH, c.w, tRowH, { font: f.B, size: i === 7 ? 9 : 10.5 });
    });
    const wy = tTop - tHeadH - tRowH - 8 - 30, ww = xs[10] + cols[10] - L;
    box(page, L, wy, ww, 30);
    cell(page, `Arrêté le présent état à la somme de : ${C.amountWordsFr(t.net)}`, L, wy, ww, 30, { font: f.B, size: 10.5 });
    signature(page, f, s, { x: W - 190, y: wy - 26, title: s.org.signatory, size: 10.5 });
    return doc.save();
  }

  /* ---------- 3. Cotisations salariales et patronales ---------- */
  async function contributions(fonts, s, d) {
    const { doc, f } = await newDoc(fonts, `Cotisations salariales et patronales — ${fullName(d.worker)}`);
    const page = doc.addPage(A4);
    const W = A4[0];
    const r = d.calc, rows = r.rows, n = rows.length;
    orgHeader(page, f, s, { cx: 140, top: 790, size: 11 });
    text(page, 'COTISATIONS SALARIALES ET PATRONALES', W / 2, 700, { font: f.B, size: 13.5, align: 'center' });
    const ml = `(MOIS : ${monthsLabel(rows)})`;
    cell(page, ml, 40, 662, W - 80, 30, { font: f.B, size: 12 });
    text(page, s.contrib.subtitle, W / 2, 648, { font: f.B, size: 12, align: 'center' });
    const cols = [140, 46, 46, 100, 100, 100];
    const L = (W - cols.reduce((a, b) => a + b, 0)) / 2;
    const xs = cols.reduce((a, w, i) => (a.push(i ? a[i - 1] + cols[i - 1] : L), a), []);
    const head = ['NOM ET PRÉNOM', 'MOIS', 'JOURS', 'SALAIRE BRUT PERÇU', 'COTISATIONS SALARIALES', 'COTISATIONS PATRONALES'];
    const top = 625, headH = 40, rowH = Math.min(28, Math.floor(330 / n));
    cols.forEach((w, i) => { box(page, xs[i], top - headH, w, headH, { fill: GREY }); cell(page, head[i], xs[i], top - headH, w, headH, { font: f.B, size: 9.5 }); });
    let y = top - headH;
    for (const row of rows) {
      y -= rowH;
      const vals = [null, String(row.m), String(row.days), money(row.gross), money(row.emp), money(row.er)];
      cols.forEach((w, i) => { if (i) { box(page, xs[i], y, w, rowH); cell(page, vals[i], xs[i], y, w, rowH, { font: f.R, size: 10.5 }); } });
    }
    box(page, xs[0], y, cols[0], n * rowH);
    cell(page, `${d.worker.nom.toUpperCase()}\n${d.worker.prenom.toUpperCase()}`, xs[0], y, cols[0], n * rowH, { font: f.B, size: 10.5 });
    const t = r.tot, th = 28;
    y -= th;
    box(page, xs[0], y, cols[0] + cols[1], th, { fill: LIGHT }); cell(page, 'TOTAL', xs[0], y, cols[0] + cols[1], th, { font: f.B, size: 11 });
    [[2, String(t.days)], [3, money(t.gross)], [4, money(t.emp)], [5, money(t.er)]].forEach(([i, v]) => { box(page, xs[i], y, cols[i], th, { fill: LIGHT }); cell(page, v, xs[i], y, cols[i], th, { font: f.B, size: 11 }); });
    signature(page, f, s, { x: W - 160, y: y - 60, title: s.org.contribSignatory, size: 12 });
    return doc.save();
  }

  /* ---------- 4. RCAR — Justificatif de versement (imprimé VR1) ---------- */
  // geometry is taken from the official form at 1600 x 1131 px and mapped onto A4 landscape
  async function vr1(fonts, s, d) {
    const { doc, f } = await newDoc(fonts, `RCAR VR1 — ${fullName(d.worker)}`);
    const page = doc.addPage(A4L);
    const K = A4L[0] / 1600, H = A4L[1];
    const X = (px) => px * K, Y = (py) => H - py * K;
    const LINE = rgb(0.45, 0.48, 0.52), INK = rgb(0.2, 0.22, 0.25), HEAD = rgb(0.84, 0.845, 0.855);
    const rect = (x1, y1, x2, y2, o = {}) => box(page, X(x1), Y(y2), X(x2) - X(x1), Y(y1) - Y(y2), { color: LINE, width: o.width ?? 1, fill: o.fill });
    const line = (x1, y1, x2, y2, w = 1, color = LINE) => page.drawLine({ start: { x: X(x1), y: Y(y1) }, end: { x: X(x2), y: Y(y2) }, thickness: w, color });
    const cellPx = (s_, x1, y1, x2, y2, o = {}) => cell(page, s_, X(x1), Y(y2), X(x2) - X(x1), Y(y1) - Y(y2), { font: o.font || f.R, size: o.size || 8, color: o.color || INK, align: o.align || 'center' });
    // corner marks
    for (const [x, y, dx, dy] of [[25, 30, 1, 1], [1572, 30, -1, 1], [25, 1103, 1, -1], [1572, 1103, -1, -1]]) {
      line(x, y, x + 30 * dx, y, 1.6, BLACK); line(x, y, x, y + 26 * dy, 1.6, BLACK);
    }
    const a = s.rcar.assets || {};
    if (a.logo) { const img = await doc.embedPng(Uint8Array.from(atob(a.logo), (c) => c.charCodeAt(0))); page.drawImage(img, { x: X(30), y: Y(192), width: X(285), height: X(164) }); }
    else text(page, 'RCAR', X(60), Y(140), { font: f.B, size: 30, color: INK });
    text(page, 'Justificatif de Versement', X(800), Y(136), { font: f.B, size: 17, align: 'center', color: INK });
    text(page, '(Imprimé VR1)', X(1525), Y(165), { font: f.B, size: 9.5, align: 'right', color: INK });
    // header block
    rect(48, 224, 1551, 323, { width: 1.3 }); line(48, 274, 1551, 274, 1.3);
    const lab = (t, x, y, align = 'left') => text(page, t, X(x), Y(y), { font: f.B, size: 9.5, align, color: INK });
    lab('Dénomination :', 63, 256); rect(188, 234, 1014, 264);
    lab('RIB adhérent :', 1196, 256, 'right'); rect(1205, 234, 1545, 264);
    lab('Montant global Versé :', 63, 306); rect(244, 284, 466, 314);
    lab('Date valeur de versement :', 770, 306, 'right'); rect(777, 284, 1013, 314);
    lab('Référence de versement :', 1282, 306, 'right'); rect(1290, 284, 1544, 314);
    const val = (t, x1, y1, x2, y2, size = 9) => cellPx(t, x1, y1, x2, y2, { font: f.B, size, color: BLACK, align: 'left' });
    val(s.rcar.denomination, 188, 234, 1014, 264);
    val(C.fmtRib(s.rcar.rib), 1205, 234, 1545, 264, 8.5);
    val(money(d.calc.vr1Total), 244, 284, 466, 314, 10);
    val(d.vr1?.date || '', 777, 284, 1013, 314);
    val(d.vr1?.reference || '', 1290, 284, 1544, 314);
    // table
    const xs = [48, 150, 210, 268, 328, 387, 533, 678, 823, 968, 1065, 1162, 1260, 1356, 1453, 1551];
    const T0 = 349, T1 = 403, T2 = 457, TB = 834, TE = 888;
    rect(48, T0, 1551, T2, { fill: HEAD, width: 0 });
    rect(48, TB, 387, TE, { fill: HEAD, width: 0 });
    ['N° Adhésion', 'N° état', 'Année', 'Trimestre', 'Mois'].forEach((t, i) => cellPx(t, xs[i], T0, xs[i + 1], T2, { size: 7.6 }));
    const groups = ['Régime Général', 'Régime Complémentaire', 'Validation Régime Général', 'Validation Régime\nComplémentaire', 'Majoration de Retard'];
    groups.forEach((t, g) => cellPx(t, xs[5 + 2 * g], T0, xs[7 + 2 * g], T1, { size: 7.6 }));
    const subs = ['Cotisation Salariale', 'Contribution\nPatronale', 'Cotisation Salariale', 'Contribution\nPatronale', 'Cotisation\nSalariale', 'Contribution\nPatronale', 'Cotisation\nSalariale', 'Contribution\nPatronale', 'Régime\nGénéral', 'Régime\nComplémentaire'];
    subs.forEach((t, i) => cellPx(t, xs[5 + i], T1, xs[6 + i], T2, { size: 7.1 }));
    const rows = d.calc.rows, nRows = Math.max(7, rows.length), rh = (TB - T2) / nRows;
    // grid
    for (let i = 0; i <= nRows; i++) line(48, T2 + i * rh, 1551, T2 + i * rh, 1.3);
    line(387, T1, 1551, T1, 1.3);
    xs.forEach((x, i) => {
      const yTop = i >= 6 && i <= 14 && (i - 5) % 2 === 1 ? T1 : T0;  // sub-column separators start below the group titles
      line(x, yTop, x, i === 0 || i === 15 || i >= 5 ? TE : TB, i === 0 || i === 15 ? 1.6 : 1.3);
    });
    line(48, T0, 1551, T0, 1.6); line(48, TE, 1551, TE, 1.6);
    cellPx('Totaux', 48, TB, 387, TE, { size: 10 });
    rows.forEach((row, k) => {
      const y1 = T2 + k * rh, y2 = y1 + rh;
      const v = [s.rcar.adhesion || '', '', String(row.y), String(row.q), String(row.m), money(row.emp), money(row.er)];
      v.forEach((t, i) => cellPx(t, xs[i], y1, xs[i + 1], y2, { font: i >= 5 ? f.B : f.R, size: 9.5, color: BLACK }));
    });
    cellPx(money(d.calc.tot.emp), 387, TB, 533, TE, { font: f.B, size: 10, color: BLACK });
    cellPx(money(d.calc.tot.er), 533, TB, 678, TE, { font: f.B, size: 10, color: BLACK });
    text(page, "Cachet et signature de l'ordonnateur", X(1068), Y(942), { font: f.B, size: 9.5, align: 'center', color: INK });
    text(page, '(Voir recommandations au verso)', X(1525), Y(1038), { font: f.R, size: 6.5, align: 'right', color: INK });
    if (a.footer) { const img = await doc.embedPng(Uint8Array.from(atob(a.footer), (c) => c.charCodeAt(0))); page.drawImage(img, { x: X(60), y: Y(1102), width: X(1480), height: X(50) }); }
    page.drawText('ORGANISME GÉRÉ PAR LA CAISSE DE DÉPÔT ET DE GESTION', { x: X(1583), y: Y(722), size: 6.3, font: f.R, color: rgb(0.45, 0.47, 0.5), rotate: degrees(90) });
    return doc.save();
  }

  /* ---------- 5. GID entry helper (internal working sheet) ---------- */
  async function gidHelper(fonts, s, d) {
    const { doc, f } = await newDoc(fonts, `Aide à la saisie GID — ${fullName(d.worker)}`);
    const page = doc.addPage(A4);
    const W = A4[0], L = 40, R = W - 40;
    const r = d.calc, t = r.tot;
    const vars = { from: r.from, to: r.to };
    text(page, 'AIDE À LA SAISIE GID', L, 790, { font: f.B, size: 16 });
    text(page, `${fullName(d.worker)} — du ${r.from} au ${r.to} — exercice ${d.year}`, L, 770, { font: f.R, size: 11 });
    text(page, 'Document de travail interne : à ne pas joindre au dossier.', L, 754, { font: f.R, size: 9, color: rgb(0.55, 0.1, 0.1) });
    let y = 726;
    const section = (title, code, label, amount, lines) => {
      box(page, L, y - 22, R - L, 22, { fill: GREY, width: 0.6 });
      text(page, title, L + 8, y - 15, { font: f.B, size: 11 });
      y -= 40;
      text(page, 'Imputation budgétaire :', L, y, { font: f.R, size: 10 });
      for (const ln of wrap(`${code}  —  ${label}`, R - L - 120, f.B, 10)) { text(page, ln, L + 120, y, { font: f.B, size: 10 }); y -= 14; }
      y -= 3;
      if (s.gid.expenseType) { text(page, 'Type de dépense :', L, y, { font: f.R, size: 10 }); text(page, s.gid.expenseType, L + 120, y, { font: f.B, size: 10 }); y -= 17; }
      text(page, "Montant de l'engagement proposé :", L, y, { font: f.R, size: 10 }); text(page, `${money(amount)} DH`, L + 170, y, { font: f.B, size: 11 });
      y -= 12;
      const cols = [36, 96, 190, 125, 68], xs = cols.reduce((a, w, i) => (a.push(i ? a[i - 1] + cols[i - 1] : L), a), []);
      const head = ['N°', 'Sous-type', 'Objet de la dépense', 'Bénéficiaire', 'Montant'];
      cols.forEach((w, i) => { box(page, xs[i], y - 22, w, 22, { fill: LIGHT }); cell(page, head[i], xs[i], y - 22, w, 22, { font: f.B, size: 9 }); });
      y -= 22;
      lines.forEach((ln, k) => {
        const v = [String(k + 1), ln[3] || '', ln[0], ln[1], money(ln[2])];
        cols.forEach((w, i) => { box(page, xs[i], y - 38, w, 38); cell(page, v[i], xs[i], y - 38, w, 38, { font: i === 4 ? f.B : f.R, size: 8.5, align: i === 2 ? 'left' : 'center' }); });
        y -= 38;
      });
      y -= 16;
      text(page, "Arrêtée la présente proposition d'engagement à la somme de :", L, y, { font: f.R, size: 9.5 }); y -= 14;
      y = paragraph(page, C.amountWordsFr(amount), L, y, R - L, { font: f.B, size: 9.5, lh: 1.4 }) - 22;
    };
    section('FICHE NAVETTE 1 — SALAIRE ET COTISATION SALARIALE', s.budget.salaries.code, s.budget.salaries.label, t.gross, [
      [fill(s.gid.empObject, vars), s.gid.rcarBeneficiary, t.emp, s.gid.subtypeContrib],
      [fill(s.gid.salaryObject, vars), fullName(d.worker), t.net, s.gid.subtypeSalary],
    ]);
    section('FICHE NAVETTE 2 — CONTRIBUTION PATRONALE', s.budget.employer.code, s.budget.employer.label, t.er, [
      [fill(s.gid.erObject, vars), s.gid.rcarBeneficiary, t.er, s.gid.subtypeContrib],
    ]);
    box(page, L, y - 22, R - L, 22, { fill: GREY, width: 0.6 });
    text(page, 'CONTRÔLES', L + 8, y - 15, { font: f.B, size: 11 });
    y -= 40;
    const checks = [
      `Salaire brut ${money(t.gross)} = net ${money(t.net)} + cotisation salariale ${money(t.emp)}`,
      `Contribution patronale ${money(t.er)} = cotisation salariale ${money(t.emp)} × ${s.calc.factor}`,
      `Montant global RCAR (VR1) ${money(r.vr1Total)} = ${money(t.emp)} + ${money(t.er)}`,
      `Bénéficiaire du salaire : ${fullName(d.worker)} — RIB ${C.fmtRib(d.worker.rib)}`,
    ];
    for (const c of checks) { text(page, '•  ' + c, L + 6, y, { font: f.R, size: 10 }); y -= 17; }
    return doc.save();
  }

  /* ---------- the whole dossier ---------- */
  async function build(fonts, s, d) {
    const letters = [];
    for (const q of d.calc.quarters) letters.push({ q, bytes: await letter(fonts, s, d, d.starts[q]) });
    const parts = {
      letters, statement: await statement(fonts, s, d), contributions: await contributions(fonts, s, d),
      vr1: await vr1(fonts, s, d), gid: await gidHelper(fonts, s, d),
    };
    const all = await PDFDocument.create();
    all.setTitle(`Dossier — ${fullName(d.worker)} — ${d.calc.from} au ${d.calc.to}`); all.setCreator('MT24–O.5.5'); all.setProducer('Seasonal Payroll');
    for (const bytes of [...letters.map((l) => l.bytes), parts.statement, parts.contributions, parts.vr1]) {
      const src = await PDFDocument.load(bytes);
      for (const p of await all.copyPages(src, src.getPageIndices())) all.addPage(p);
    }
    parts.complete = await all.save();
    return parts;
  }

  return { build, letter, statement, contributions, vr1, gidHelper, monthsLabel };
})();
if (typeof module !== 'undefined') module.exports = Docs;
