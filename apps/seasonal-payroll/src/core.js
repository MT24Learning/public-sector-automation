/* Seasonal Payroll — calculation engine (no UI, no organisation data).
   All amounts are integer centimes. Rules:
   gross = days x hoursPerDay x hourly rate
   employee share = gross x pct, truncated to the centime (never rounded up)
   employer share = employee share x factor
   net = gross - employee share
   totals = column sums, so every row and every column cross-foot exactly. */
'use strict';

const Core = (() => {
  const NBSP = ' ';
  const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'ماي', 'يونيو', 'يوليوز', 'غشت', 'شتنبر', 'أكتوبر', 'نونبر', 'دجنبر'];
  const MONTHS_FR = ['JANVIER', 'FÉVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOÛT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DÉCEMBRE'];
  const MONTHS_FR_LOW = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const daysInMonth = (y, m) => new Date(y, m, 0).getDate();
  const quarterOf = (m) => Math.ceil(m / 3);
  const monthKey = (y, m) => `${y}-${pad2(m)}`;
  const dmy = (d, m, y) => `${pad2(d)}/${pad2(m)}/${y}`;

  function safe(n) { if (!Number.isSafeInteger(n)) throw new Error('Arithmetic overflow'); return n; }

  /* "17,92" | "17.92" | 17.92 -> 1792 centimes; null when empty, NaN when invalid */
  function parseAmount(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).replace(/[\s  ]/g, '').replace(/(DH|DHS)$/i, '');
    if (s === '') return null;
    const m = s.match(/^(\d+)(?:[.,](\d{1,2}))?$/);
    if (!m) return NaN;
    return safe(Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0')));
  }
  const group = (s, sep) => s.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
  function fmtMoney(c, sep = NBSP) {
    const neg = c < 0; c = Math.abs(c);
    return (neg ? '-' : '') + group(String(Math.floor(c / 100)), sep) + ',' + pad2(c % 100);
  }
  const fmtInt = (n, sep = NBSP) => group(String(n), sep);

  /* ---------- French amount in words ---------- */
  const U = ['ZÉRO', 'UN', 'DEUX', 'TROIS', 'QUATRE', 'CINQ', 'SIX', 'SEPT', 'HUIT', 'NEUF', 'DIX', 'ONZE', 'DOUZE', 'TREIZE', 'QUATORZE', 'QUINZE', 'SEIZE'];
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
    if (n === 0) return 'ZÉRO';
    const parts = [];
    const mil = Math.floor(n / 1e6); n %= 1e6;
    const tho = Math.floor(n / 1e3); n %= 1e3;
    if (mil) parts.push(below1000(mil, true) + (mil > 1 ? ' MILLIONS' : ' MILLION'));
    if (tho) parts.push(tho === 1 ? 'MILLE' : below1000(tho, false) + ' MILLE');
    if (n) parts.push(below1000(n, true));
    return parts.join(' ');
  }
  function amountWordsFr(c) {
    const dh = Math.floor(c / 100), ct = c % 100;
    const head = `${intWordsFr(dh)} ${dh > 1 ? 'DIRHAMS' : 'DIRHAM'}`;
    return ct ? `${head} ET ${below100(ct, true)} ${ct > 1 ? 'CENTIMES' : 'CENTIME'}` : head;
  }

  /* ---------- the calculation ---------- */
  /* p: { rate (centimes/hour), hoursPerDay, pct, factor, maxDays, months: [{ y, m, days }] } */
  function compute(p) {
    const errors = [];
    const months = [...p.months].sort((a, b) => a.y - b.y || a.m - b.m);
    const seen = new Set();
    for (const r of months) {
      const k = monthKey(r.y, r.m);
      if (seen.has(k)) errors.push(`الشهر ${MONTHS_AR[r.m - 1]} ${r.y} مكرر.`);
      seen.add(k);
      if (!Number.isInteger(r.days) || r.days < 1) errors.push(`عدد أيام ${MONTHS_AR[r.m - 1]} ${r.y} غير صالح.`);
      else if (r.days > p.maxDays) errors.push(`أيام ${MONTHS_AR[r.m - 1]} ${r.y} تتجاوز الحد الأقصى (${p.maxDays} يومًا).`);
    }
    if (!(p.rate > 0)) errors.push('سعر الساعة غير محدد لهذه السنة.');
    if (errors.length) return { errors, rows: [], tot: null };
    const rows = months.map((r) => {
      const hours = safe(r.days * p.hoursPerDay);
      const gross = safe(hours * p.rate);
      const emp = Math.floor(safe(gross * p.pct) / 100);   // truncated, never rounded up
      const er = safe(emp * p.factor);
      return {
        y: r.y, m: r.m, q: quarterOf(r.m), days: r.days, hours, gross, emp, er, net: gross - emp,
        from: dmy(1, r.m, r.y), to: dmy(daysInMonth(r.y, r.m), r.m, r.y),
      };
    });
    const tot = rows.reduce((t, r) => {
      for (const k of ['days', 'hours', 'gross', 'emp', 'er', 'net']) t[k] += r[k];
      return t;
    }, { days: 0, hours: 0, gross: 0, emp: 0, er: 0, net: 0 });
    const checks = [
      rows.every((r) => r.gross === r.hours * p.rate && r.gross === r.emp + r.net && r.er === r.emp * p.factor),
      tot.gross === tot.emp + tot.net,
      tot.er === tot.emp * p.factor,
      tot.hours === tot.days * p.hoursPerDay,
    ];
    if (!checks.every(Boolean)) errors.push('خطأ داخلي في التحقق من المجاميع.');
    const first = rows[0], last = rows[rows.length - 1];
    return {
      errors, rows, tot, rate: p.rate,
      from: first.from, to: last.to,
      vr1Total: tot.emp + tot.er,
      quarters: [...new Set(rows.map((r) => `${r.y}-Q${r.q}`))],
    };
  }

  /* ---------- names, files ---------- */
  const fileSafe = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const title = (s) => String(s).toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  /* RIB: 24 digits, shown in groups 3-3-16-2 */
  const ribDigits = (s) => String(s || '').replace(/\D/g, '');
  const fmtRib = (s) => { const d = ribDigits(s); return d.length === 24 ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6, 22)} ${d.slice(22)}` : String(s || ''); };
  /* dd/mm/yyyy <-> yyyy-mm-dd */
  const isoToDmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
  const isoToLong = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${Number(m[3]) === 1 ? '1er' : Number(m[3])} ${MONTHS_FR_LOW[Number(m[2]) - 1]} ${m[1]}` : ''; };

  return {
    NBSP, MONTHS_AR, MONTHS_FR, MONTHS_FR_LOW, MONTHS_EN, pad2, daysInMonth, quarterOf, monthKey, dmy,
    parseAmount, fmtMoney, fmtInt, intWordsFr, amountWordsFr, compute, fileSafe, title, ribDigits, fmtRib, isoToDmy, isoToLong,
  };
})();
if (typeof module !== 'undefined') module.exports = Core;
