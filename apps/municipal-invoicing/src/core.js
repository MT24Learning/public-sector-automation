/* Municipal Invoicing — core engine (no UI).
   Amounts are integer centimes; quantities are integer centitonnes (1 ct = 0.01 t = 10 kg).
   Nothing in this file contains organisation-specific data: that lives in the settings file. */
'use strict';

const Core = (() => {
  const NBSP = ' ';

  /* ---------- months ---------- */
  const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو', 'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر'];
  const MONTHS_FR = ['JANVIER', 'FEVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOUT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DECEMBRE'];
  const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const daysInMonth = (y, m) => new Date(y, m, 0).getDate(); // m is 1-based
  const pad2 = (n) => String(n).padStart(2, '0');
  const prevMonth = (y, m) => (m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 });

  /* ---------- integer arithmetic ---------- */
  function assertSafe(n) { if (!Number.isSafeInteger(n)) throw new Error('Arithmetic overflow'); return n; }
  // round(a / b) half-up for integers, any sign of a, b > 0
  function roundDiv(a, b) {
    assertSafe(a);
    const sign = a < 0 ? -1 : 1;
    const q = Math.floor((2 * Math.abs(a) + b) / (2 * b));
    return sign * q;
  }

  /* Parse a user-typed amount ("29 189,91", "29189.91", "29,189.91") into centimes. */
  function parseAmount(raw) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw).replace(/[\s  ]/g, '').replace(/(DH|DHS|درهم)$/i, '');
    if (s === '') return null;
    if (!/^-?[\d.,]+$/.test(s)) return NaN;
    const lastComma = s.lastIndexOf(','), lastDot = s.lastIndexOf('.');
    const decPos = Math.max(lastComma, lastDot);
    let intPart = s, frac = '';
    if (decPos >= 0) {
      const after = s.slice(decPos + 1);
      // a separator followed by exactly 3 digits and no other separator is a thousands separator
      const onlyOne = (lastComma < 0) !== (lastDot < 0) && s.split(s[decPos]).length === 2;
      if (onlyOne && after.length === 3) { intPart = s.replace(/[.,]/g, ''); frac = ''; }
      else { intPart = s.slice(0, decPos).replace(/[.,]/g, ''); frac = after; }
    }
    if (frac.length > 2) return NaN;
    const neg = intPart.startsWith('-');
    const digits = intPart.replace('-', '') || '0';
    const c = Number(digits) * 100 + Number((frac + '00').slice(0, 2));
    return assertSafe(neg ? -c : c);
  }

  function groupThousands(intStr, sep) { return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, sep); }
  /* centimes -> "77 544,94" (no-break space keeps the number together in Arabic lines) */
  function fmtMoney(c, sep = NBSP) {
    const neg = c < 0; c = Math.abs(c);
    const s = groupThousands(String(Math.floor(c / 100)), sep) + ',' + pad2(c % 100);
    return neg ? '-' + s : s;
  }
  /* centitonnes -> "1 153,78" */
  const fmtQty = (ct, sep = NBSP) => fmtMoney(ct, sep);
  const fmtKg = (kg, sep = NBSP) => groupThousands(String(kg), sep);

  /* kilograms -> centitonnes; weighbridge values are multiples of 20 kg, anything else is rounded and flagged */
  function kgToCt(kg) {
    const exact = kg % 10 === 0;
    return { ct: exact ? kg / 10 : roundDiv(kg, 10), exact };
  }

  /* One commune-month: HT = qty x unit price; TVA rounded half-up; TTC = HT + TVA.
     Since HT has exactly two decimals, TTC equals qty x (unit price x 1.2) rounded — the Arabic statement
     and the French invoice therefore always agree to the centime. */
  function computeLine(ct, unitPriceHT, vatPct) {
    const ht = roundDiv(assertSafe(ct * unitPriceHT), 100);
    const tva = roundDiv(assertSafe(ht * vatPct), 100);
    return { ht, tva, ttc: ht + tva };
  }
  const unitPriceTTC = (unitPriceHT, vatPct) => roundDiv(unitPriceHT * (100 + vatPct), 100);

  /* ---------- French amount in words ---------- */
  const U = ['ZERO', 'UN', 'DEUX', 'TROIS', 'QUATRE', 'CINQ', 'SIX', 'SEPT', 'HUIT', 'NEUF', 'DIX', 'ONZE', 'DOUZE', 'TREIZE', 'QUATORZE', 'QUINZE', 'SEIZE'];
  const T = { 2: 'VINGT', 3: 'TRENTE', 4: 'QUARANTE', 5: 'CINQUANTE', 6: 'SOIXANTE' };
  function below100(n, terminal) {
    if (n <= 16) return U[n];
    if (n < 20) return 'DIX-' + U[n - 10];
    const t = Math.floor(n / 10), u = n % 10;
    if (t === 7 || t === 9) {
      if (t === 7 && u === 1) return 'SOIXANTE ET ONZE';
      return (t === 7 ? 'SOIXANTE' : 'QUATRE-VINGT') + '-' + below100(10 + u, true);
    }
    if (t === 8) return u === 0 ? (terminal ? 'QUATRE-VINGTS' : 'QUATRE-VINGT') : 'QUATRE-VINGT-' + U[u];
    if (u === 0) return T[t];
    if (u === 1) return T[t] + ' ET UN';
    return T[t] + '-' + U[u];
  }
  function below1000(n, terminal) {
    const h = Math.floor(n / 100), r = n % 100, parts = [];
    if (h) parts.push(h === 1 ? 'CENT' : U[h] + (r === 0 && terminal ? ' CENTS' : ' CENT'));
    if (r) parts.push(below100(r, terminal));
    return parts.join(' ');
  }
  function intWordsFr(n) {
    if (n === 0) return 'ZERO';
    const parts = [];
    const bil = Math.floor(n / 1e9); n %= 1e9;
    const mil = Math.floor(n / 1e6); n %= 1e6;
    const tho = Math.floor(n / 1e3); n %= 1e3;
    if (bil) parts.push(below1000(bil, true) + (bil > 1 ? ' MILLIARDS' : ' MILLIARD'));
    if (mil) parts.push(below1000(mil, true) + (mil > 1 ? ' MILLIONS' : ' MILLION'));
    if (tho) parts.push(tho === 1 ? 'MILLE' : below1000(tho, false) + ' MILLE');
    if (n) parts.push(below1000(n, true));
    return parts.join(' ');
  }
  const amountWordsFr = (c) => `${intWordsFr(Math.floor(c / 100))} DHS ${pad2(c % 100)} CTS`;

  /* ---------- text keys ---------- */
  function normKey(s) {
    return String(s ?? '')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toUpperCase()
      .replace(/^\s*C(\s*[.,]\s*|\s+)/, '') // "C. COMMUNE A", "C,COMMUNE B", "C.COMMUNE C"
      .replace(/[^A-Z0-9]/g, '');
  }
  const fileSafe = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')
    .toLowerCase().replace(/(^|-)([a-z])/g, (m, a, b) => a + b.toUpperCase());

  function detectMonth(text) {
    const t = String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
    const re = new RegExp(`\\b(${MONTHS_FR.join('|')})\\b[^0-9]{0,10}(20\\d\\d)`);
    const m = t.match(re);
    return m ? { m: MONTHS_FR.indexOf(m[1]) + 1, y: Number(m[2]) } : null;
  }

  /* ---------- minimal .xlsx reader (zip + XML), no dependencies ---------- */
  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function unzip(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('NOT_ZIP');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = new Map();
    const dec = new TextDecoder();
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('BAD_ZIP');
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      files.set(name, async () => {
        const ln = dv.getUint16(off + 26, true), le = dv.getUint16(off + 28, true);
        const data = u8.subarray(off + 30 + ln + le, off + 30 + ln + le + csize);
        if (method === 0) return data;
        if (method === 8) return inflateRaw(data);
        throw new Error('ZIP_METHOD_' + method);
      });
      p += 46 + nlen + elen + clen;
    }
    return files;
  }
  const xml = (bytes) => new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  const tags = (node, name) => Array.from(node.getElementsByTagNameNS('*', name));
  function colIndex(ref) { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); } return n; }
  const colLetter = (n) => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };

  async function readXlsx(buf) {
    const files = await unzip(buf);
    const get = async (path) => { const f = files.get(path); return f ? xml(await f()) : null; };
    const wb = await get('xl/workbook.xml');
    if (!wb) throw new Error('NOT_XLSX');
    const rels = await get('xl/_rels/workbook.xml.rels');
    const relMap = new Map(tags(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
    const sstDoc = await get('xl/sharedStrings.xml');
    const sst = sstDoc ? tags(sstDoc, 'si').map((si) => tags(si, 't').map((t) => t.textContent).join('')) : [];
    const sheets = [];
    for (const s of tags(wb, 'sheet')) {
      const rid = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
      let target = relMap.get(rid) || '';
      target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      const doc = await get(target);
      if (!doc) continue;
      const cells = new Map();
      let maxRow = 0, maxCol = 0;
      for (const c of tags(doc, 'c')) {
        const ref = c.getAttribute('r'); if (!ref) continue;
        const t = c.getAttribute('t') || 'n';
        const vEl = tags(c, 'v')[0];
        let v = null;
        if (t === 's') v = vEl ? sst[Number(vEl.textContent)] ?? '' : null;
        else if (t === 'inlineStr') v = tags(c, 't').map((x) => x.textContent).join('');
        else if (t === 'str' || t === 'e') v = vEl ? vEl.textContent : null;
        else if (t === 'b') v = vEl ? vEl.textContent === '1' : null;
        else v = vEl && vEl.textContent !== '' ? Number(vEl.textContent) : null;
        const col = colIndex(ref), row = Number(ref.replace(/^[A-Z]+/, ''));
        cells.set(row + ':' + col, v);
        if (row > maxRow) maxRow = row; if (col > maxCol) maxCol = col;
      }
      sheets.push({ name: s.getAttribute('name'), maxRow, maxCol, get: (r, c) => cells.get(r + ':' + c) ?? null });
    }
    return sheets;
  }

  /* ---------- monthly recap extraction with cross-checks ---------- */
  function extractRecap(sheets, settings) {
    const checks = [];
    const ok = (text) => checks.push({ level: 'ok', text });
    const warn = (text) => checks.push({ level: 'warn', text });
    const err = (text, key) => checks.push({ level: 'error', text, key });
    const issues = {}; // commune key -> short reasons, shown on the commune's row
    const issue = (key, why) => (issues[key] ||= []).push(why);
    const communes = settings.communes;
    const nameOf = (key) => communes.find((c) => c.key === key)?.ar || key;
    const ignore = new Set((settings.recap?.ignoreColumns || []).map(normKey));
    const found = [];
    let period = null;

    for (const sh of sheets) {
      let hdr = 0;
      for (let r = 1; r <= Math.min(40, sh.maxRow); r++) {
        if (normKey(sh.get(r, 1)).startsWith('PROVEN')) { hdr = r; break; }
      }
      if (!hdr) continue;
      if (!period) for (let r = 1; r < hdr && !period; r++) for (let c = 1; c <= sh.maxCol && !period; c++) {
        const v = sh.get(r, c); if (typeof v === 'string') period = detectMonth(v);
      }
      const cols = new Map(); // key -> column
      const unknown = [];
      let totalCol = 0;
      for (let c = 2; c <= sh.maxCol; c++) {
        const h = sh.get(hdr, c); if (h === null || h === '') continue;
        const k = normKey(h);
        if (k.startsWith('TOTAL')) { totalCol = c; continue; }
        const com = communes.find((x) => [x.key, ...(x.aliases || [])].map(normKey).includes(k));
        if (com) cols.set(com.key, c); else if (!ignore.has(k)) unknown.push(String(h).trim());
      }
      let totRow = 0;
      for (let r = hdr + 1; r <= sh.maxRow; r++) if (normKey(sh.get(r, 1)) === 'TOTAL') { totRow = r; break; }
      const dayRows = [];
      for (let r = hdr + 1; r <= (totRow || sh.maxRow); r++) {
        const d = sh.get(r, 1);
        if (typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 31) dayRows.push({ r, d });
      }
      const sums = {}, problems = [];
      for (const [key, c] of cols) {
        let s = 0;
        for (const { r, d } of dayRows) {
          const v = sh.get(r, c);
          if (v === null || v === '') continue;
          const at = `${sh.name}!${colLetter(c)}${r}`;
          if (typeof v !== 'number' || !Number.isFinite(v)) { problems.push({ key, text: `${at}: قيمة غير رقمية «${v}»`, why: `قيمة غير رقمية في اليوم ${d} (${at})` }); continue; }
          if (v < 0) problems.push({ key, text: `${at}: قيمة سالبة (${v})`, why: `قيمة سالبة في اليوم ${d} (${at})` });
          if (!Number.isInteger(v)) problems.push({ key, text: `${at}: وزن غير صحيح بالكيلوغرام (${v})`, why: `وزن غير صحيح في اليوم ${d} (${at})` });
          if (period && d > daysInMonth(period.y, period.m) && v !== 0) problems.push({ key, text: `${at}: وزن في اليوم ${d} وهو خارج الشهر`, why: `وزن في اليوم ${d} خارج الشهر (${at})` });
          s += v;
        }
        sums[key] = s;
        if (totRow) {
          const ft = sh.get(totRow, c);
          if (typeof ft === 'number' && Math.round(ft) !== Math.round(s)) problems.push({ key, text: `${sh.name}: مجموع ${nameOf(key)} المحسوب ${fmtKg(s)} يخالف سطر TOTAL في الملف ${fmtKg(ft)}`, why: `مجموع الأيام ${fmtKg(s)} ≠ سطر TOTAL ${fmtKg(ft)}` });
        }
      }
      let fileGrand = null;
      if (totRow && totalCol) fileGrand = sh.get(totRow, totalCol);
      const activeDays = dayRows.filter(({ r }) => [...cols.values()].some((c) => typeof sh.get(r, c) === 'number' && sh.get(r, c) !== 0)).length;
      found.push({ sheet: sh.name, hdr, totRow, days: activeDays, cols, sums, unknown, problems, fileGrand });
    }

    if (!found.length) { err('لم أجد في الملف جدول الحصيلة (عمود «Provenence»). تأكد أنه ملف الحصيلة الشهرية.'); return { checks, totals: null, period, issues }; }
    const main = found[0];
    if (!main.cols.size) { err('لم أتعرّف على أي جماعة في الملف: أسماء الأعمدة لا تطابق الجماعات في الإعدادات. تحقق أنك استوردت ملف إعداداتك الصحيح.'); return { checks, totals: null, period, issues }; }
    ok(`قُرئت الورقة «${main.sheet}»: ${main.cols.size} جماعة، ${main.days} يومًا فيها أوزان.`);
    for (const f of found) f.problems.forEach((p) => { err(p.text, p.key); issue(p.key, p.why); });
    const missingC = communes.filter((c) => !main.cols.has(c.key));
    missingC.forEach((c) => issue(c.key, 'غير موجودة في ملف الحصيلة — تحقق من المفتاح في الإعدادات'));
    if (missingC.length) err('جماعات غير موجودة في الملف: ' + missingC.map((c) => c.ar || c.key).join('، '), missingC[0].key);
    if (main.unknown.length) warn('أعمدة غير معروفة تم تجاهلها: ' + main.unknown.join('، '));
    if (!found.some((f) => f.problems.length)) ok('مجموع كل جماعة يطابق سطر TOTAL في الملف حتى آخر كيلوغرام.');
    const grand = Object.values(main.sums).reduce((a, b) => a + b, 0);
    if (typeof main.fileGrand === 'number') {
      if (Math.round(main.fileGrand) === grand) ok(`المجموع العام ${fmtKg(grand)} كلغ يطابق عمود TOTAL (KG).`);
      else warn(`المجموع العام للجماعات ${fmtKg(grand)} كلغ يخالف عمود TOTAL (KG) في الملف ${fmtKg(main.fileGrand)}.`);
    }
    for (const f of found.slice(1)) {
      const diff = [...main.cols.keys()].filter((k) => f.sums[k] !== main.sums[k]);
      if (diff.length) { err(`الورقة «${f.sheet}» تخالف «${main.sheet}» في: ${diff.map(nameOf).join('، ')}`, diff[0]); diff.forEach((k) => issue(k, `الورقة «${f.sheet}» تعطي ${fmtKg(f.sums[k])} بدل ${fmtKg(main.sums[k])}`)); }
      else ok(`الورقة «${f.sheet}» مطابقة تمامًا للورقة «${main.sheet}».`);
    }
    const odd = Object.entries(main.sums).filter(([, kg]) => kg % 10 !== 0);
    if (odd.length) warn('أوزان ليست من مضاعفات 10 كلغ وستُقرّب إلى 0,01 طن: ' + odd.map(([k]) => nameOf(k)).join('، '));
    else ok('كل الأوزان من مضاعفات 10 كلغ: التحويل إلى الطن دقيق دون أي تقريب.');
    if (period) ok(`الشهر المستخرج من عنوان الملف: ${MONTHS_AR[period.m - 1]} ${period.y}.`);
    else warn('لم أستطع استخراج الشهر من عنوان الملف، اختره يدويًّا.');
    return { checks, totals: main.sums, period, issues };
  }

  return {
    NBSP, MONTHS_AR, MONTHS_FR, MONTHS_EN, daysInMonth, pad2, prevMonth,
    roundDiv, parseAmount, fmtMoney, fmtQty, fmtKg, kgToCt, computeLine, unitPriceTTC,
    amountWordsFr, intWordsFr, normKey, fileSafe, detectMonth, readXlsx, extractRecap,
  };
})();
if (typeof module !== 'undefined') module.exports = Core;
