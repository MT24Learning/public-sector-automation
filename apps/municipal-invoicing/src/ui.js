/* Municipal Invoicing — interface, storage and generation flow. */
'use strict';

const App = (() => {
  const C = Core;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FSA = typeof window.showDirectoryPicker === 'function';
  const DATA = '_data';

  const state = {
    dir: null, dirName: '', perm: 'none',  // none | prompt | granted
    missing: false,                        // remembered folder no longer exists
    raw: null, settings: null,            // settings as stored / normalised for calculations
    rows: [], file: null, checks: [], fromFile: false, issues: {},
    period: null, records: [], generating: false,
  };

  /* ---------- small utilities ---------- */
  let toastTimer;
  function toast(msg, isErr = false) {
    const t = $('toast'); t.textContent = msg; t.className = 'toast on' + (isErr ? ' err' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), isErr ? 6000 : 3200);
  }
  let fontsCache = null;
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const fonts = () => fontsCache || (fontsCache = {
    amiriR: b64(FONT_DATA.amiriR), amiriB: b64(FONT_DATA.amiriB), carlitoR: b64(FONT_DATA.carlitoR), carlitoB: b64(FONT_DATA.carlitoB),
  });
  const monthLabel = (y, m) => `${C.MONTHS_AR[m - 1]} ${y}`;
  // Arabic counted nouns: [one, two, 3-10, 11+]
  const count = (n, [one, two, few, many]) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
  const W_AR = ['كشفًا عربيًّا واحدًا', 'كشفين عربيين', 'كشوف عربية', 'كشفًا عربيًّا'];
  const W_FR = ['فاتورة فرنسية واحدة', 'فاتورتين فرنسيتين', 'فواتير فرنسية', 'فاتورة فرنسية'];
  const W_DOC = ['وثيقة واحدة', 'وثيقتين', 'وثائق', 'وثيقة'];
  const periodKey = (y, m) => `${y}-${C.pad2(m)}`;
  const outFolder = (y, m) => `${periodKey(y, m)} ${C.MONTHS_EN[m - 1]}`;
  const fileName = (kind, com, y, m) => `${kind === 'AR' ? 'Statement-AR' : 'Invoice-FR'}_${C.fileSafe(com.fr)}_${periodKey(y, m)}.pdf`;

  /* ---------- IndexedDB (remembers the work folder) ---------- */
  const idb = {
    open() {
      return this.p || (this.p = new Promise((res, rej) => {
        const r = indexedDB.open('municipal-invoicing', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
      }));
    },
    async get(k) { const db = await this.open(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
    async set(k, v) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); },
  };

  /* ---------- folder access ---------- */
  async function dirAt(path, create = true) {
    let d = state.dir;
    for (const part of path.split('/').filter(Boolean)) d = await d.getDirectoryHandle(part, { create });
    return d;
  }
  async function writeAt(path, data) {
    const parts = path.split('/'); const name = parts.pop();
    const d = await dirAt(parts.join('/'));
    const fh = await d.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write(data); await w.close();
  }
  async function readJsonAt(path) {
    const parts = path.split('/'); const name = parts.pop();
    try {
      const d = await dirAt(parts.join('/'), false);
      const f = await (await d.getFileHandle(name)).getFile();
      return JSON.parse(await f.text());
    } catch (e) { if (e.name === 'NotFoundError' || e.name === 'TypeMismatchError') return null; throw e; }
  }
  async function listRecords() {
    if (!FSA || !state.dir) return [];
    try {
      const d = await dirAt(`${DATA}/records`, false);
      const out = [];
      for await (const [name] of d.entries()) { const m = name.match(/^(\d{4})-(\d{2})\.json$/); if (m) out.push({ y: +m[1], m: +m[2] }); }
      return out.sort((a, b) => b.y - a.y || b.m - a.m);
    } catch { return []; }
  }

  async function pickFolder() {
    try {
      const h = await window.showDirectoryPicker({ id: 'municipal-invoicing', mode: 'readwrite', startIn: 'desktop' });
      state.dir = h; state.dirName = h.name; state.perm = 'granted'; state.missing = false;
      await idb.set('dir', h);
      await loadFromFolder();
    } catch (e) {
      if (e.name === 'AbortError') return;
      toast(e.name === 'SecurityError' || /system/i.test(e.message)
        ? 'لا يسمح Chrome باختيار سطح المكتب نفسه. أنشئ داخله مجلدًا باسم «Municipal Invoicing» واختره.'
        : 'تعذّر فتح المجلد: ' + e.message, true);
    }
  }
  async function reconnect() {
    try {
      const p = await state.dir.requestPermission({ mode: 'readwrite' });
      if (p === 'granted') { state.perm = 'granted'; await loadFromFolder(); } else toast('لم يُمنح الإذن بالكتابة في المجلد.', true);
    } catch (e) { toast('تعذّرت إعادة الربط: ' + e.message, true); }
  }
  const MSG_MISSING = 'مجلد العمل لم يعد موجودًا في مكانه (ربما حُذف أو نُقل أو تغيّر اسمه). اختر المجلد من جديد.';
  async function folderExists() {
    try { await state.dir.getDirectoryHandle(DATA, { create: true }); return true; }
    catch (e) { if (e.name === 'NotFoundError') return false; throw e; }
  }
  function markMissing() { state.missing = true; state.raw = null; state.settings = null; render(); toast(MSG_MISSING, true); }
  async function loadFromFolder() {
    state.missing = false;
    if (!(await folderExists())) { markMissing(); return; }
    let raw = null;
    try { raw = await readJsonAt(`${DATA}/settings.json`); } catch (e) { toast('ملف الإعدادات تالف: ' + e.message, true); }
    if (raw) applySettings(raw, false);
    state.records = await listRecords();
    await loadAllRecords(); await loadLedger(); autoBalances();
    render();
    if (state.settings) await checkRecord();
  }

  /* ---------- settings ---------- */
  function validateSettings(raw) {
    const errs = [];
    if (!raw || typeof raw !== 'object') return ['الملف ليس ملف إعدادات صالحًا.'];
    if (!Array.isArray(raw.communes) || !raw.communes.length) errs.push('لائحة الجماعات فارغة.');
    else raw.communes.forEach((c, i) => { if (!c.key || !c.ar || !c.fr) errs.push(`الجماعة رقم ${i + 1} ينقصها الاسم أو المفتاح.`); });
    const keys = (raw.communes || []).map((c) => C.normKey(c.key));
    if (new Set(keys).size !== keys.length) errs.push('يوجد مفتاح جماعة مكرر.');
    const pu = C.parseAmount(raw.pricing?.unitPriceHT);
    if (!(pu > 0)) errs.push('سعر الوحدة دون رسوم غير صالح.');
    const v = Number(raw.pricing?.vatPct);
    if (!(v >= 0 && v <= 100) || !Number.isInteger(v)) errs.push('نسبة الضريبة غير صالحة.');
    for (const p of ['organization.ar.headerLines', 'organization.fr.headerLines']) {
      const val = p.split('.').reduce((o, k) => o?.[k], raw); if (!Array.isArray(val)) errs.push('ترويسة الوثائق ناقصة.');
    }
    if (!raw.signatories?.president || !raw.signatories?.operator) errs.push('بيانات التوقيعات ناقصة.');
    return errs;
  }
  function applySettings(raw, keepRows = true) {
    const errs = validateSettings(raw);
    if (errs.length) { toast(errs[0], true); return false; }
    const s = JSON.parse(JSON.stringify(raw));
    s.pricing.unitPriceHT = C.parseAmount(raw.pricing.unitPriceHT);
    s.pricing.vatPct = Number(raw.pricing.vatPct);
    const old = new Map(state.rows.map((r) => [r.c.key, r]));
    state.raw = raw; state.settings = s;
    state.rows = s.communes.map((c) => {
      const o = keepRows ? old.get(c.key) : null;
      return { c, kg: o?.kg ?? null, kgFile: o?.kgFile ?? null, kgText: o?.kgText ?? '', balance: o?.balance ?? null, balText: o?.balText ?? '', french: o ? o.french : !!c.french };
    });
    return true;
  }
  async function saveSettings(raw) {
    const errs = validateSettings(raw);
    if (errs.length) { toast(errs[0], true); return false; }
    if (FSA && state.dir) await writeAt(`${DATA}/settings.json`, new Blob([JSON.stringify(raw, null, 2)], { type: 'application/json' }));
    else localStorage.setItem('mi-settings', JSON.stringify(raw));
    applySettings(raw, true);
    render(); await checkRecord();
    return true;
  }
  function downloadBlob(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- calculations per row ---------- */
  function calc(r) {
    const s = state.settings;
    if (r.kg === null || !Number.isInteger(r.kg)) return null;
    const { ct, exact } = C.kgToCt(r.kg);
    const line = C.computeLine(ct, s.pricing.unitPriceHT, s.pricing.vatPct);
    const bal = Number.isInteger(r.balance) ? r.balance : 0;
    return { ct, exact, line, due: line.ttc + bal, hasDoc: ct > 0 || bal !== 0 };
  }
  function docsPlan() {
    const items = [];
    for (const r of state.rows) {
      const k = calc(r); if (!k || !k.hasDoc) continue;
      items.push({ r, k, kind: 'AR' });
      if (r.french) items.push({ r, k, kind: 'FR' });
    }
    return items;
  }
  function docData(r, k) {
    const { y, m } = state.period;
    return { commune: r.c, y, m, ct: k.ct, line: k.line, balance: Number.isInteger(r.balance) && r.balance !== 0 ? r.balance : null, issueYear: Number($('inIssueYear').value) || new Date().getFullYear() };
  }

  /* ---------- rendering ---------- */
  function render() {
    // chip + folder card
    const chip = $('folderChip');
    if (FSA && state.missing) { chip.className = 'chip warn'; chip.lastElementChild.textContent = 'المجلد غير موجود'; }
    else if (FSA && state.dir && state.perm === 'granted') { chip.className = 'chip ok'; chip.lastElementChild.textContent = 'المجلد: ' + state.dirName; }
    else if (FSA && state.dir) { chip.className = 'chip warn'; chip.lastElementChild.textContent = 'يحتاج إعادة ربط'; }
    else if (!FSA) { chip.className = 'chip warn'; chip.lastElementChild.textContent = 'وضع التنزيل'; }
    else { chip.className = 'chip'; chip.lastElementChild.textContent = 'لم يُربط مجلد العمل'; }
    renderFolder();
    const ready = !!state.settings && (!FSA || (state.perm === 'granted' && !state.missing));
    $('cardFolder').classList.toggle('done', ready);
    $('cardData').classList.toggle('disabled', !ready);
    $('cardReview').classList.toggle('disabled', !ready);
    $('btnSettings').disabled = !ready;
    $('nav').classList.toggle('disabled', !ready);
    if (ready) { renderHistory(); renderTable(); if (state.view !== 'monthly') showView(state.view); }
  }

  const ICON_FOLDER = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  function renderFolder() {
    const b = $('folderBody');
    if (!FSA) {
      b.innerHTML = `<div class="folder-status"><div class="ico">${ICON_FOLDER}</div><div><b>هذا المتصفح لا يسمح بالحفظ المباشر في مجلد.</b><div class="muted">ستُنزَّل الوثائق في ملف مضغوط واحد. استعمل Chrome للحفظ المباشر على سطح المكتب.</div></div></div>
        ${state.settings ? '' : '<div class="row" style="margin-top:12px"><button class="btn primary" data-act="import">استيراد ملف الإعدادات</button><button class="btn" data-act="example">تجربة بإعدادات مثال</button></div>'}`;
    } else if (state.missing) {
      b.innerHTML = `<div class="folder-status" style="border-color:#f3c7c2;background:var(--err-bg)"><div class="ico">${ICON_FOLDER}</div><div><b>لم يعد المجلد «<span class="ltr">${esc(state.dirName)}</span>» موجودًا في مكانه.</b><div class="muted">ربما حُذف أو نُقل أو تغيّر اسمه. أنشئ مجلد <b class="ltr">Municipal Invoicing</b> على سطح المكتب إن لم يكن موجودًا، ثم اختره.</div></div><span class="spacer"></span><button class="btn primary" data-act="pick">${ICON_FOLDER} اختيار المجلد من جديد</button></div>`;
    } else if (!state.dir) {
      b.innerHTML = `<ol class="howto"><li>أنشئ مرة واحدة على سطح المكتب مجلدًا باسم <b class="ltr">Municipal Invoicing</b>.</li><li>اضغط «اختيار مجلد العمل» واختر هذا المجلد، ثم اسمح لـ Chrome بالحفظ فيه.</li></ol>
        <button class="btn primary" data-act="pick">${ICON_FOLDER} اختيار مجلد العمل</button>
        <p class="hint">لا يسمح Chrome باختيار سطح المكتب نفسه لأسباب أمنية، لذلك نستعمل مجلدًا خاصًّا بداخله.</p>`;
    } else if (state.perm !== 'granted') {
      b.innerHTML = `<div class="folder-status"><div class="ico">${ICON_FOLDER}</div><div><b class="ltr">${esc(state.dirName)}</b><div class="muted">يطلب Chrome تأكيد الإذن عند كل فتح جديد للتطبيق.</div></div><span class="spacer"></span><button class="btn primary" data-act="reconnect">إعادة الربط بالمجلد</button><button class="btn small" data-act="pick">اختيار مجلد آخر</button></div>`;
    } else if (!state.settings) {
      b.innerHTML = `<div class="folder-status"><div class="ico">${ICON_FOLDER}</div><div><b class="ltr">${esc(state.dirName)}</b><div class="muted">المجلد مربوط. يبقى استيراد ملف الإعدادات مرة واحدة.</div></div><span class="spacer"></span>
        <button class="btn primary" data-act="import">استيراد ملف الإعدادات</button><button class="btn" data-act="example">تجربة بإعدادات مثال</button><button class="btn small" data-act="pick">تغيير المجلد</button></div>`;
    } else {
      b.innerHTML = `<div class="folder-status"><div class="ico">${ICON_FOLDER}</div><div><b class="ltr">${esc(state.dirName)}</b><div class="muted">${state.settings.communes.length} جماعة · سعر الوحدة ${C.fmtMoney(state.settings.pricing.unitPriceHT)} درهم دون رسوم · TVA ${state.settings.pricing.vatPct}%</div></div><span class="spacer"></span>
        <button class="btn small" data-act="pick">تغيير المجلد</button></div>`;
    }
  }
  function renderHistory() {
    const h = $('history');
    h.innerHTML = state.records.length ? '<span class="muted" style="font-size:13px">السجل:</span>' + state.records.slice(0, 8).map((r) => `<button class="btn small" data-rec="${r.y}-${r.m}">${monthLabel(r.y, r.m)}</button>`).join('') : '';
  }
  function renderChecks() {
    const icon = { ok: '✓', warn: '!', error: '×' };
    $('checks').innerHTML = state.checks.map((c) => `<li class="${c.level}${c.key ? ' jump' : ''}" ${c.key ? `data-jump="${esc(c.key)}" title="انقر للانتقال إلى خانة الجماعة"` : ''}><span class="i">${icon[c.level]}</span><span>${esc(c.text)}</span>${c.key ? '<span class="go">← تصحيح</span>' : ''}</li>`).join('');
    $('fileBadge').innerHTML = state.file ? `<span class="file-badge">${esc(state.file)}</span>` : '';
  }
  function renderTable() {
    $('tbody').innerHTML = state.rows.map((r, i) => `
      <tr data-i="${i}" data-key="${esc(r.c.key)}">
        <td class="cname">${esc(r.c.ar)}<small>${esc(r.c.fr)}</small><div class="issue"></div></td>
        <td class="n"><input class="in-kg ${r.kgFile !== null && r.kg !== r.kgFile ? 'edited' : ''}" data-f="kg" inputmode="numeric" value="${r.kg === null ? '' : C.fmtKg(r.kg, ' ')}" placeholder="0"></td>
        <td class="n" data-o="t"></td><td class="n" data-o="ht"></td><td class="n" data-o="tva"></td><td class="n" data-o="ttc"></td>
        <td class="n"><input class="in-bal" data-f="bal" value="${esc(r.balText)}" placeholder="—">${r.balAuto ? ' <span class="tag auto" title="محسوب من سجل الأداءات">تلقائي</span>' : ''}</td>
        <td class="n due" data-o="due"></td>
        <td class="c"><input type="checkbox" data-f="fr" ${r.french ? 'checked' : ''} title="إضافة فاتورة فرنسية"></td>
        <td class="c"><button class="btn small" data-act="preview">معاينة</button></td>
      </tr>`).join('');
    state.rows.forEach((_, i) => updateRow(i));
    updateTotals();
  }
  function updateRow(i) {
    const r = state.rows[i], tr = $('tbody').querySelector(`tr[data-i="${i}"]`); if (!tr) return;
    const k = calc(r);
    const set = (o, v) => (tr.querySelector(`[data-o="${o}"]`).innerHTML = v);
    if (!k) { ['t', 'ht', 'tva', 'ttc', 'due'].forEach((o) => set(o, '<span class="muted">—</span>')); }
    else {
      set('t', C.fmtQty(k.ct) + (k.exact ? '' : ' <span class="tag" title="قُرّب إلى 0,01 طن">≈</span>'));
      set('ht', C.fmtMoney(k.line.ht)); set('tva', C.fmtMoney(k.line.tva)); set('ttc', C.fmtMoney(k.line.ttc));
      set('due', k.hasDoc ? C.fmtMoney(k.due) : '<span class="tag skip">لا وثيقة</span>');
    }
    tr.querySelector('[data-act="preview"]').disabled = !(k && k.hasDoc);
    const edited = r.kgFile !== null && r.kg !== r.kgFile;
    tr.querySelector('.in-kg').classList.toggle('edited', edited);
    const iss = state.issues[r.c.key];
    tr.classList.toggle('err', !!iss && !edited);
    tr.classList.toggle('fixed', !!iss && edited);
    tr.querySelector('.issue').textContent = iss ? (edited ? `عُدّل يدويًّا — كان: ${iss.join('؛ ')}` : iss.join('؛ ')) : '';
  }
  function updateTotals() {
    let kg = 0, ct = 0, ht = 0, tva = 0, ttc = 0, due = 0, any = false;
    for (const r of state.rows) { const k = calc(r); if (!k) continue; any = true; kg += r.kg; ct += k.ct; ht += k.line.ht; tva += k.line.tva; ttc += k.line.ttc; due += k.due; }
    $('tfoot').innerHTML = `<tr><td>المجموع</td><td class="n">${any ? C.fmtKg(kg) : '—'}</td><td class="n">${any ? C.fmtQty(ct) : '—'}</td><td class="n">${any ? C.fmtMoney(ht) : '—'}</td><td class="n">${any ? C.fmtMoney(tva) : '—'}</td><td class="n">${any ? C.fmtMoney(ttc) : '—'}</td><td></td><td class="n due">${any ? C.fmtMoney(due) : '—'}</td><td></td><td></td></tr>`;
    const plan = docsPlan();
    const ar = plan.filter((p) => p.kind === 'AR').length, fr = plan.length - ar;
    const { y, m } = state.period || {};
    $('genSummary').innerHTML = plan.length
      ? `سيتم إنشاء <b>${count(ar, W_AR)}</b>${fr ? ` و<b>${count(fr, W_FR)}</b>` : ''} في <b class="ltr">${esc(FSA ? state.dirName + ' / ' + outFolder(y, m) : outFolder(y, m) + '.zip')}</b>`
      : '<span class="muted">أدخل الأوزان أو حمّل ملف الحصيلة.</span>';
    const hasErr = state.checks.some((c) => c.level === 'error') || state.rows.some((r) => r.kgText && r.kg === null) || state.rows.some((r) => r.balText && !Number.isInteger(r.balance));
    const edited = state.rows.some((r) => r.kgFile !== null && r.kg !== r.kgFile);
    $('confirmWrap').hidden = !(hasErr || edited);
    const blocked = (hasErr || edited) && !$('chkConfirm').checked;
    $('btnGenerate').disabled = !plan.length || blocked || state.generating || state.rows.some((r) => r.kgText && r.kg === null);
  }

  /* ---------- period & records ---------- */
  function setPeriod(y, m, silent = false) {
    state.period = { y, m };
    $('selMonth').value = String(m); $('inYear').value = String(y);
    if (!silent) checkRecord();
    autoBalances();
    if (state.settings && !silent) renderTable(); else updateTotals();
  }
  async function checkRecord() {
    const ban = $('recordBanner'); ban.innerHTML = '';
    if (!FSA || !state.dir || state.perm !== 'granted' || !state.period) return;
    const { y, m } = state.period;
    const rec = await readJsonAt(`${DATA}/records/${periodKey(y, m)}.json`).catch(() => null);
    $('btnGenerate').textContent = rec ? 'إعادة إنشاء الوثائق' : 'إنشاء الوثائق';
    if (!rec) return;
    const when = new Date(rec.generatedAt).toLocaleString('ar-MA', { dateStyle: 'long', timeStyle: 'short' });
    ban.innerHTML = `<div class="banner">سبق إنشاء وثائق ${monthLabel(y, m)} بتاريخ ${esc(when)}. إعادة الإنشاء تستبدل الملفات القديمة. <button class="btn small" data-act="loadrec">استرجاع أرقام ذلك الشهر</button></div>`;
    ban.querySelector('[data-act="loadrec"]').onclick = () => loadRecord(rec);
  }
  function loadRecord(rec) {
    const map = new Map(rec.rows.map((x) => [x.key, x]));
    for (const r of state.rows) {
      const x = map.get(r.c.key);
      r.kg = x ? x.kg : null; r.kgText = r.kg === null ? '' : String(r.kg); r.kgFile = null;
      r.balance = x && x.balance ? x.balance : null; r.balText = r.balance ? C.fmtMoney(r.balance, ' ') : ''; r.balAuto = false;
      r.french = x ? !!x.french : !!r.c.french;
    }
    state.checks = [{ level: 'ok', text: `استُرجعت أرقام ${monthLabel(rec.period.y, rec.period.m)} من السجل.` }]; state.issues = {};
    state.file = rec.source?.file || null;
    setPeriod(rec.period.y, rec.period.m, true);
    renderChecks(); renderTable();
    toast('تم استرجاع أرقام الشهر من السجل.');
  }

  /* ---------- file import ---------- */
  async function importRecap(file) {
    if (!/\.xlsx$/i.test(file.name)) { toast('اختر ملف Excel بصيغة xlsx.', true); return; }
    try {
      const sheets = await C.readXlsx(await file.arrayBuffer());
      const res = C.extractRecap(sheets, state.settings);
      state.checks = res.checks; state.file = file.name; state.issues = res.issues || {};
      if (res.totals) {
        for (const r of state.rows) {
          const kg = res.totals[r.c.key];
          r.kg = Number.isInteger(kg) ? kg : null; r.kgFile = r.kg; r.kgText = r.kg === null ? '' : String(r.kg);
        }
      }
      if (res.period) setPeriod(res.period.y, res.period.m);
      $('chkConfirm').checked = false;
      renderChecks(); renderTable();
      toast(res.checks.some((c) => c.level === 'error') ? 'قُرئ الملف مع أخطاء — راجع التنبيهات.' : 'قُرئ الملف بنجاح وتطابقت كل الفحوص.', res.checks.some((c) => c.level === 'error'));
    } catch (e) {
      console.error(e);
      toast(e.message === 'NOT_ZIP' || e.message === 'NOT_XLSX' ? 'هذا ليس ملف xlsx صالحًا.' : 'تعذّرت قراءة الملف: ' + e.message, true);
    }
  }

  /* ---------- generation ---------- */
  async function buildPdf(kind, r, k) {
    const d = docData(r, k);
    return kind === 'AR' ? Docs.statementAr(fonts(), state.settings, d) : Docs.invoiceFr(fonts(), state.settings, d);
  }
  async function generate() {
    const plan = docsPlan(); if (!plan.length) return;
    const { y, m } = state.period;
    state.generating = true; updateTotals();
    const bar = $('progress'), fill = bar.firstElementChild; bar.style.display = 'block'; fill.style.width = '0';
    const res = $('results'); res.style.display = 'none';
    const outputs = [];
    try {
      for (let i = 0; i < plan.length; i++) {
        const { r, k, kind } = plan[i];
        const bytes = await buildPdf(kind, r, k);
        const name = fileName(kind, r.c, y, m);
        if (FSA) await writeAt(`${outFolder(y, m)}/${name}`, new Blob([bytes], { type: 'application/pdf' }));
        outputs.push({ name, bytes });
        fill.style.width = `${Math.round(((i + 1) / plan.length) * 100)}%`;
      }
      const sumRows = state.rows.map((r) => { const k = calc(r); return { ar: r.c.ar, fr: r.c.fr, kg: r.kg, ct: k?.ct ?? null, ht: k?.line.ht ?? null, tva: k?.line.tva ?? null, ttc: k?.line.ttc ?? null, balance: Number.isInteger(r.balance) ? r.balance : null, due: k?.due ?? null, french: !!(r.french && k?.hasDoc) }; });
      for (const lang of ['AR', 'FR']) {
        const sd = { y, m, rows: sumRows, pricing: state.settings.pricing };
        const sumBytes = await (lang === 'AR' ? Docs.summaryMonthlyAr : Docs.summaryMonthlyFr)(fonts(), state.settings, sd);
        const sumName = `Summary-${lang}_${periodKey(y, m)}.pdf`;
        if (FSA) await writeAt(`${outFolder(y, m)}/${sumName}`, new Blob([sumBytes], { type: 'application/pdf' }));
        outputs.push({ name: sumName, bytes: sumBytes });
      }
      const record = {
        app: 'Municipal Invoicing v1.6', period: { y, m }, generatedAt: new Date().toISOString(),
        source: { file: state.file, checks: state.checks.map((c) => c.level + ': ' + c.text) },
        pricing: { unitPriceHT: state.settings.pricing.unitPriceHT, vatPct: state.settings.pricing.vatPct },
        rows: state.rows.map((r) => { const k = calc(r); return { key: r.c.key, kg: r.kg, ct: k?.ct ?? null, ht: k?.line.ht ?? null, tva: k?.line.tva ?? null, ttc: k?.line.ttc ?? null, balance: Number.isInteger(r.balance) ? r.balance : null, due: k?.due ?? null, french: r.french, editedByHand: r.kgFile !== null && r.kg !== r.kgFile }; }),
        files: outputs.map((o) => o.name),
      };
      const recBlob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
      state.recs.set(periodKey(y, m), record);
      state.recs = new Map([...state.recs].sort(([a], [b]) => a.localeCompare(b)));
      if (FSA) {
        await writeAt(`${DATA}/records/${periodKey(y, m)}.json`, recBlob);
        state.records = await listRecords(); renderHistory();
      } else {
        try { localStorage.setItem(`mi:records/${periodKey(y, m)}.json`, JSON.stringify(record)); } catch { /* storage full: the zip still holds the record */ }
        outputs.push({ name: `_data/records/${periodKey(y, m)}.json`, bytes: new Uint8Array(await recBlob.arrayBuffer()) });
        downloadBlob(zipStore(outputs.map((o) => ({ name: (o.name.startsWith('_data') ? '' : outFolder(y, m) + '/') + o.name, data: o.bytes }))), `${outFolder(y, m)}.zip`);
      }
      res.innerHTML = `<div class="ok-head">✓ تم إنشاء ${count(plan.length, W_DOC)} ${FSA ? `في <span class="ltr">${esc(state.dirName)} / ${esc(outFolder(y, m))}</span>` : 'وتنزيلها في ملف مضغوط'}</div><ul>${outputs.filter((o) => o.name.endsWith('.pdf')).map((o) => `<li>${esc(o.name)}</li>`).join('')}</ul>`;
      res.style.display = 'block';
      toast('اكتمل إنشاء الوثائق.');
      await checkRecord();
    } catch (e) {
      console.error(e);
      if (e.name === 'NotFoundError') markMissing(); else toast('توقف الإنشاء: ' + e.message, true);
    } finally {
      state.generating = false; updateTotals();
      setTimeout(() => (bar.style.display = 'none'), 900);
    }
  }

  /* ---------- zip (store) for the download fallback ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zipStore(files) {
    const enc = new TextEncoder(), parts = [], central = []; let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, 0, 2], [12, 0x21, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, name.length, 2], [28, 0, 2]]
        .forEach(([o, v, s]) => (s === 4 ? lh.setUint32(o, v, true) : lh.setUint16(o, v, true)));
      const ch = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, 0, 2], [14, 0x21, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, name.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]]
        .forEach(([o, v, s]) => (s === 4 ? ch.setUint32(o, v, true) : ch.setUint16(o, v, true)));
      parts.push(lh, name, data); central.push(ch, name);
      off += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((a, p) => a + p.byteLength, 0);
    const end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, cdSize, 4], [16, off, 4]].forEach(([o, v, s]) => (s === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true)));
    return new Blob([...parts, ...central, end], { type: 'application/zip' });
  }

  /* ---------- preview ---------- */
  let pvUrl = null;
  async function preview(i, kind = 'AR') {
    const r = state.rows[i], k = calc(r); if (!k) return;
    try {
      const bytes = await buildPdf(kind, r, k);
      if (pvUrl) URL.revokeObjectURL(pvUrl);
      pvUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      $('pvFrame').src = pvUrl + '#toolbar=1&view=FitH';
      $('pvTitle').textContent = `${kind === 'AR' ? 'كشف عربي' : 'فاتورة فرنسية'} — ${r.c.ar}`;
      const sw = $('pvSwitch');
      sw.innerHTML = r.french ? `<button class="btn small ${kind === 'AR' ? 'primary' : ''}" data-k="AR">العربية</button><button class="btn small ${kind === 'FR' ? 'primary' : ''}" data-k="FR">Français</button>` : '';
      sw.querySelectorAll('button').forEach((b) => (b.onclick = () => preview(i, b.dataset.k)));
      if (!$('dlgPreview').open) $('dlgPreview').showModal();
    } catch (e) { console.error(e); toast('تعذّرت المعاينة: ' + e.message, true); }
  }

  /* ---------- settings dialog ---------- */
  let draft = null, tab = 'communes';
  const lines = (a) => (a || []).join('\n');
  const fld = (label, path, { area = false, ltr = false } = {}) => {
    const v = path.split('.').reduce((o, k) => o?.[k], draft);
    const val = Array.isArray(v) ? lines(v) : v ?? '';
    return `<div class="field"><label>${label}</label>${area ? `<textarea data-p="${path}" data-arr="1" ${ltr ? 'dir="ltr"' : ''}>${esc(val)}</textarea>` : `<input type="text" data-p="${path}" value="${esc(val)}" ${ltr ? 'dir="ltr"' : ''}>`}</div>`;
  };
  function renderSettings() {
    document.querySelectorAll('#setTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    const body = $('setBody');
    if (tab === 'communes') {
      body.innerHTML = `<div class="table-wrap"><table class="set-table"><thead><tr><th>#</th><th>الاسم بالعربية</th><th>الاسم بالفرنسية</th><th>المفتاح في ملف الحصيلة</th><th class="c">فرنسية دائمًا</th><th></th></tr></thead><tbody>
        ${draft.communes.map((c, i) => `<tr data-ci="${i}"><td class="muted">${i + 1}</td><td><input type="text" data-c="ar" value="${esc(c.ar)}"></td><td><input type="text" dir="ltr" data-c="fr" value="${esc(c.fr)}"></td><td><input type="text" dir="ltr" data-c="key" value="${esc(c.key)}"></td><td class="c"><input type="checkbox" data-c="french" ${c.french ? 'checked' : ''}></td><td><button class="btn small ghost" data-del="${i}">حذف</button></td></tr>`).join('')}
        </tbody></table></div><div class="row" style="margin-top:12px"><button class="btn small" id="addCommune">+ إضافة جماعة</button><span class="muted" style="font-size:13px">المفتاح هو اسم العمود في ملف الحصيلة دون «C.» (مثل SIDI SLIMANE).</span></div>`;
      body.querySelectorAll('[data-del]').forEach((b) => (b.onclick = () => { collect(); draft.communes.splice(+b.dataset.del, 1); renderSettings(); }));
      $('addCommune').onclick = () => { collect(); draft.communes.push({ key: '', ar: '', fr: '', french: false }); renderSettings(); };
    } else if (tab === 'org') {
      body.innerHTML = `<div class="grid2">
        ${fld('ترويسة الوثيقة العربية (سطر لكل سطر)', 'organization.ar.headerLines', { area: true })}
        ${fld('ترويسة الفاتورة الفرنسية (سطر لكل سطر)', 'organization.fr.headerLines', { area: true, ltr: true })}
        ${fld('رمز المراسلة بالعربية', 'organization.ar.refSuffix')}${fld('Référence (FR)', 'organization.fr.refSuffix', { ltr: true })}
        ${fld('المدينة', 'organization.ar.city')}${fld('Ville', 'organization.fr.city', { ltr: true })}
        ${fld('المُرسِل', 'organization.ar.sender')}${fld('الاسم المختصر (FR)', 'organization.fr.shortName', { ltr: true })}
        ${fld('موضوع الكشف', 'organization.ar.subject')}${fld('الاسم اللاتيني للمؤسسة', 'organization.latinName', { ltr: true })}
        ${fld('الخدمة بالعربية', 'service.ar')}${fld('Désignation (FR)', 'service.fr', { ltr: true })}
        ${fld('أعمدة يتجاهلها التطبيق في ملف الحصيلة (سطر لكل عمود)', 'recap.ignoreColumns', { area: true, ltr: true })}
      </div>`;
    } else if (tab === 'sig') {
      body.innerHTML = `<div class="grid2">
        ${fld('صفة الرئيس (عربية)', 'signatories.president.titleAr')}${fld('Titre (FR)', 'signatories.president.titleFr', { ltr: true })}
        ${fld('اسم الرئيس (عربية)', 'signatories.president.nameAr')}${fld('Nom (FR)', 'signatories.president.nameFr', { ltr: true })}
        ${fld('صفة الموقّع الثاني (عربية)', 'signatories.operator.titleAr')}${fld('Titre (FR)', 'signatories.operator.titleFr', { ltr: true })}
        ${fld('اسم الموقّع الثاني (عربية)', 'signatories.operator.nameAr')}${fld('Nom (FR)', 'signatories.operator.nameFr', { ltr: true })}
      </div>`;
    } else {
      body.innerHTML = `<div class="grid2">
        ${fld('سعر الوحدة دون رسوم (درهم للطن)', 'pricing.unitPriceHT', { ltr: true })}
        ${fld('نسبة الضريبة على القيمة المضافة (%)', 'pricing.vatPct', { ltr: true })}
      </div><p class="hint" id="puHint"></p>`;
      const upd = () => { collect(); const pu = C.parseAmount(draft.pricing.unitPriceHT), v = Number(draft.pricing.vatPct); $('puHint').textContent = pu > 0 && v >= 0 ? `سعر الوحدة مع الرسوم: ${C.fmtMoney(C.unitPriceTTC(pu, v))} درهم للطن` : 'قيمة غير صالحة'; };
      body.querySelectorAll('input').forEach((x) => (x.oninput = upd)); upd();
    }
  }
  function collect() {
    const body = $('setBody');
    body.querySelectorAll('[data-p]').forEach((el) => {
      const path = el.dataset.p.split('.'); let o = draft;
      for (const k of path.slice(0, -1)) o = o[k] ??= {};
      const last = path[path.length - 1];
      o[last] = el.dataset.arr ? el.value.split('\n').map((s) => s.trim()).filter(Boolean) : last === 'vatPct' ? Number(el.value) : el.value.trim();
    });
    body.querySelectorAll('tr[data-ci]').forEach((tr) => {
      const c = draft.communes[+tr.dataset.ci];
      tr.querySelectorAll('[data-c]').forEach((el) => { c[el.dataset.c] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
    });
  }
  function openSettings() { draft = JSON.parse(JSON.stringify(state.raw)); tab = 'communes'; renderSettings(); $('dlgSettings').showModal(); }

  /* ---------- events ---------- */
  function bind() {
    document.addEventListener('click', (e) => {
      const a = e.target.closest('[data-act]'); if (!a) return;
      const act = a.dataset.act;
      if (act === 'pick') pickFolder();
      else if (act === 'reconnect') reconnect();
      else if (act === 'import') $('settingsInput').click();
      else if (act === 'example') saveSettings(JSON.parse(JSON.stringify(EXAMPLE_SETTINGS))).then((ok) => ok && toast('تم تحميل إعدادات المثال.'));
      else if (act === 'preview') preview(+a.closest('tr').dataset.i);
    });
    document.querySelectorAll('dialog [data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
    $('settingsInput').onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      const text = (await f.text()).replace(/^\uFEFF/, '').trim();
      let raw;
      try { raw = JSON.parse(text); }
      catch (err) {
        console.error(err);
        const why = /^</.test(text) ? 'هذا ملف صفحة وليس ملف إعدادات' : text.length === 0 ? 'الملف فارغ، ربما تلف أثناء النقل' : 'محتواه ليس بصيغة JSON صحيحة، ربما تغيّر أثناء النقل';
        toast(`لم يُقبل «${f.name}» (${f.size} بايت): ${why}.`, true);
        return;
      }
      try { if (await saveSettings(raw)) { toast('تم استيراد الإعدادات وحفظها في مجلد العمل.'); $('dlgSettings').close(); } }
      catch (err) {
        console.error(err);
        if (err.name === 'NotFoundError') { markMissing(); return; }
        toast('الملف سليم، لكن تعذّر حفظه في مجلد العمل: ' + (err.name === 'NotAllowedError' ? 'لم يُمنح الإذن بالكتابة، أعد الربط بالمجلد ثم حاول من جديد.' : err.message), true);
      }
    };
    $('btnImportSettings').onclick = () => $('settingsInput').click();
    $('btnSettings').onclick = openSettings;
    $('btnTheme').onclick = () => {
      const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = t;
      try { localStorage.setItem('mi-theme', t); } catch { /* storage unavailable: theme lasts for this session */ }
    };
    document.querySelectorAll('#setTabs button').forEach((b) => (b.onclick = () => { collect(); tab = b.dataset.tab; renderSettings(); }));
    $('btnSaveSettings').onclick = async () => {
      collect();
      try { if (await saveSettings(draft)) { $('dlgSettings').close(); toast('حُفظت الإعدادات.'); } }
      catch (e) { console.error(e); $('dlgSettings').close(); if (e.name === 'NotFoundError') markMissing(); else toast('تعذّر حفظ الإعدادات: ' + e.message, true); }
    };
    $('btnExportSettings').onclick = () => { collect(); downloadBlob(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }), 'Invoicing-Settings.json'); };

    $('selMonth').innerHTML = C.MONTHS_AR.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('');
    $('selMonth').onchange = $('inYear').onchange = () => setPeriod(Number($('inYear').value), Number($('selMonth').value));
    $('inIssueYear').value = String(new Date().getFullYear());
    $('inIssueYear').oninput = updateTotals;

    const drop = $('drop');
    drop.onclick = () => $('fileInput').click();
    drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); } };
    $('fileInput').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importRecap(f); };
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f) importRecap(f); };

    $('history').onclick = async (e) => {
      const b = e.target.closest('[data-rec]'); if (!b) return;
      const [y, m] = b.dataset.rec.split('-').map(Number);
      const rec = await readJsonAt(`${DATA}/records/${periodKey(y, m)}.json`);
      if (rec) { loadRecord(rec); await checkRecord(); }
    };
    $('tbody').addEventListener('input', (e) => {
      const tr = e.target.closest('tr'); if (!tr) return;
      const i = +tr.dataset.i, r = state.rows[i], f = e.target.dataset.f;
      if (f === 'kg') {
        r.kgText = e.target.value.trim();
        const t = r.kgText.replace(/[\s ]/g, '');
        r.kg = t === '' ? null : /^\d+$/.test(t) ? Number(t) : null;
        e.target.style.borderColor = r.kgText && r.kg === null ? 'var(--err)' : '';
      } else if (f === 'bal') {
        r.balAuto = false; e.target.parentElement.querySelector('.auto')?.remove();
        r.balText = e.target.value.trim();
        const v = C.parseAmount(r.balText);
        r.balance = r.balText === '' ? null : Number.isInteger(v) ? v : NaN;
        e.target.style.borderColor = r.balText && !Number.isInteger(r.balance) ? 'var(--err)' : '';
      } else if (f === 'fr') r.french = e.target.checked;
      updateRow(i); updateTotals();
    });
    $('chkConfirm').onchange = updateTotals;
    $('checks').addEventListener('click', (e) => {
      const li = e.target.closest('[data-jump]'); if (!li) return;
      const tr = $('tbody').querySelector(`tr[data-key="${CSS.escape(li.dataset.jump)}"]`); if (!tr) return;
      tr.scrollIntoView({ behavior: 'smooth', block: 'center' });
      tr.classList.remove('flash'); void tr.offsetWidth; tr.classList.add('flash');
      setTimeout(() => tr.querySelector('.in-kg').focus({ preventScroll: true }), 350);
    });
    $('btnGenerate').onclick = generate;
    bindViews();
  }

  /* =====================================================================
     v1.4 — records cache, payment ledger, cumulative documents, summaries
     ===================================================================== */
  state.recs = new Map();                              // 'YYYY-MM' -> monthly record
  state.ledger = { openings: {}, payments: [] };       // opening balances + payments (centimes)
  state.view = 'monthly';
  state.cm = { key: null, sel: new Set(), manual: [], labelEdited: false };
  const pk = (y, m) => `${y}-${C.pad2(m)}`;
  const parsePk = (k) => { const [y, m] = k.split('-').map(Number); return { y, m }; };
  const communeOf = (key) => state.settings.communes.find((c) => c.key === key);
  const FR_SHORT = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];

  async function readData(name) {
    if (FSA && state.dir) return readJsonAt(`${DATA}/${name}`);
    try { return JSON.parse(localStorage.getItem('mi:' + name) || 'null'); } catch { return null; }
  }
  async function writeData(name, obj) {
    const json = JSON.stringify(obj, null, 2);
    if (FSA && state.dir) return writeAt(`${DATA}/${name}`, new Blob([json], { type: 'application/json' }));
    localStorage.setItem('mi:' + name, json);
  }
  async function loadAllRecords() {
    state.recs = new Map();
    if (FSA && state.dir) {
      for (const r of await listRecords()) {
        const rec = await readJsonAt(`${DATA}/records/${pk(r.y, r.m)}.json`).catch(() => null);
        if (rec?.rows) state.recs.set(pk(r.y, r.m), rec);
      }
    } else {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i); const m = k.match(/^mi:records\/(\d{4}-\d{2})\.json$/);
        if (m) try { state.recs.set(m[1], JSON.parse(localStorage.getItem(k))); } catch { /* skip */ }
      }
    }
    state.recs = new Map([...state.recs].sort(([a], [b]) => a.localeCompare(b)));
  }
  async function loadLedger() {
    const l = await readData('ledger.json').catch(() => null);
    state.ledger = { openings: l?.openings || {}, payments: Array.isArray(l?.payments) ? l.payments : [] };
  }
  const saveLedger = () => writeData('ledger.json', { format: 'municipal-invoicing-ledger/1', ...state.ledger });

  /* ---------- balances ---------- */
  const ttcOf = (rec, key) => { const x = rec.rows.find((r) => r.key === key); return x && Number.isInteger(x.ttc) ? x.ttc : 0; };
  const isTracked = (key) => !!state.ledger.openings[key] || state.ledger.payments.some((p) => p.key === key);
  function ledgerFor(key, through = '9999-12') {
    const op = state.ledger.openings[key];
    // before the opening month the ledger knows nothing: no balance rather than a wrong one
    if (op && through < op.period) return { opening: op.amount, openingPeriod: op.period, billed: 0, paid: 0, balance: null, months: [], gaps: [] };
    const from = op ? op.period : '0000-00';
    let billed = 0; const months = [];
    for (const [k, rec] of state.recs) if (k > from && k <= through) { const v = ttcOf(rec, key); billed += v; if (v) months.push(k); }
    const paid = state.ledger.payments.filter((p) => p.key === key).reduce((a, p) => a + p.amount, 0);
    // calendar months between the opening and the last record that were never generated in the app
    const gaps = [];
    if (op && state.recs.size) {
      const lastRec = [...state.recs.keys()].filter((k) => k <= through).pop();
      if (lastRec) { let { y, m } = parsePk(op.period); for (;;) { ({ y, m } = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 }); const k = pk(y, m); if (k > lastRec) break; if (!state.recs.has(k)) gaps.push(k); } }
    }
    return { opening: op ? op.amount : 0, openingPeriod: op?.period || null, billed, paid, balance: (op ? op.amount : 0) + billed - paid, months, gaps };
  }
  /* previous balance for the monthly statement, only for communes that are followed in the ledger */
  function autoBalances() {
    if (!state.settings || !state.period) return;
    const p = C.prevMonth(state.period.y, state.period.m), through = pk(p.y, p.m);
    for (const r of state.rows) {
      if (r.balAuto === false) continue;
      if (!isTracked(r.c.key)) { if (r.balAuto) { r.balance = null; r.balText = ''; } r.balAuto = undefined; continue; }
      const b = ledgerFor(r.c.key, through).balance;
      if (b === null) { if (r.balAuto) { r.balance = null; r.balText = ''; } r.balAuto = undefined; continue; }
      r.balance = b === 0 ? null : b; r.balText = b === 0 ? '' : C.fmtMoney(b, ' '); r.balAuto = true;
    }
  }

  /* ---------- navigation ---------- */
  function showView(v) {
    state.view = v;
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    for (const [id, name] of [['viewMonthly', 'monthly'], ['viewCumulative', 'cumulative'], ['viewPayments', 'payments'], ['viewSummaries', 'summaries']]) $(id).hidden = name !== v;
    if (v === 'cumulative') renderCumulative();
    if (v === 'payments') renderPayments();
    if (v === 'summaries') renderSummaries();
  }

  /* ---------- PDF viewer (shared) ---------- */
  function showPdf(bytes, title, switchHtml = '', onSwitch = null) {
    if (pvUrl) URL.revokeObjectURL(pvUrl);
    pvUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    $('pvFrame').src = pvUrl + '#toolbar=1&view=FitH';
    $('pvTitle').textContent = title;
    const sw = $('pvSwitch'); sw.innerHTML = switchHtml;
    if (onSwitch) sw.querySelectorAll('button').forEach((b) => (b.onclick = () => onSwitch(b.dataset.k)));
    if (!$('dlgPreview').open) $('dlgPreview').showModal();
  }
  async function saveOut(folder, name, bytes) {
    if (FSA) await writeAt(`${folder}/${name}`, new Blob([bytes], { type: 'application/pdf' }));
    else downloadBlob(new Blob([bytes], { type: 'application/pdf' }), name);
    return FSA ? `${state.dirName} / ${folder} / ${name}` : name;
  }

  /* ---------- cumulative invoice ---------- */
  function cmMonths() {
    const key = state.cm.key; if (!key) return [];
    const out = [];
    for (const [k, rec] of state.recs) {
      const x = rec.rows.find((r) => r.key === key);
      if (x && Number.isInteger(x.ct) && x.ct > 0) out.push({ k, ...parsePk(k), ct: x.ct, pu: rec.pricing?.unitPriceHT ?? state.settings.pricing.unitPriceHT, src: 'record' });
    }
    for (const mm of state.cm.manual) if (!out.some((o) => o.k === mm.k)) out.push(mm);
    return out.sort((a, b) => a.k.localeCompare(b.k));
  }
  const cmSelected = () => cmMonths().filter((mo) => state.cm.sel.has(mo.k));
  function cmDefaultLabel(sel) {
    if (!sel.length) return 'FACTURE N°';
    const y1 = sel[0].y, y2 = sel[sel.length - 1].y;
    return y1 === y2 ? `FACTURE N° ${y1}` : `FACTURE N° ${y1}-${y2}`;
  }
  function renderCumulative() {
    const s = state.settings; if (!s) return;
    const selC = $('cmCommune');
    if (!selC.options.length) selC.innerHTML = s.communes.map((c) => `<option value="${esc(c.key)}">${esc(c.ar)}</option>`).join('');
    if (!state.cm.key) { state.cm.key = s.communes.find((c) => c.french)?.key || s.communes[0].key; }
    selC.value = state.cm.key;
    const months = cmMonths();
    const years = [...new Set(months.map((m) => m.y))].sort((a, b) => b - a);
    $('cmMonths').innerHTML = years.length ? years.map((y) => {
      const ms = months.filter((m) => m.y === y);
      return `<div class="yr"><div class="yr-head"><b>${y}</b><button class="link" data-yall="${y}">تحديد السنة كاملة</button><button class="link" data-ynone="${y}">إلغاء</button></div><div class="chips">${ms.map((mo) => `
        <label class="mchip ${state.cm.sel.has(mo.k) ? 'on' : ''} ${mo.src === 'manual' ? 'manual' : ''}"><input type="checkbox" data-mk="${mo.k}" ${state.cm.sel.has(mo.k) ? 'checked' : ''}><span>${C.MONTHS_AR[mo.m - 1]}</span><small class="num">${C.fmtQty(mo.ct)} t</small>${mo.src === 'manual' ? `<button class="x" data-rm="${mo.k}" title="حذف">×</button>` : ''}</label>`).join('')}</div></div>`;
    }).join('') : '<p class="muted">لا توجد أشهر مسجلة لهذه الجماعة بعد. أنشئ وثائق شهر من «الفوترة الشهرية»، أو أضف شهرًا غير مسجّل أدناه.</p>';
    const sel = cmSelected();
    if (!state.cm.labelEdited) $('cmLabel').value = cmDefaultLabel(sel);
    const vat = s.pricing.vatPct;
    let T = { ct: 0, ht: 0, tva: 0, ttc: 0 };
    $('cmBody').innerHTML = sel.map((mo, i) => {
      const k = C.computeLine(mo.ct, mo.pu, vat);
      T = { ct: T.ct + mo.ct, ht: T.ht + k.ht, tva: T.tva + k.tva, ttc: T.ttc + k.ttc };
      return `<tr><td>${i + 1}</td><td>${C.MONTHS_AR[mo.m - 1]} ${mo.y} <span class="muted num" style="font-size:12px">${FR_SHORT[mo.m - 1]}-${String(mo.y).slice(2)}</span>${mo.src === 'manual' ? ' <span class="tag">يدوي</span>' : ''}</td><td class="n">${C.fmtQty(mo.ct)}</td><td class="n">${C.fmtMoney(mo.pu)}</td><td class="n">${C.fmtMoney(k.ht)}</td><td class="n">${C.fmtMoney(k.tva)}</td><td class="n">${C.fmtMoney(k.ttc)}</td></tr>`;
    }).join('') || '<tr><td colspan="7" class="muted" style="text-align:center;padding:16px">اختر الأشهر من الأعلى</td></tr>';
    $('cmFoot').innerHTML = sel.length ? `<tr><td></td><td>المجموع</td><td class="n">${C.fmtQty(T.ct)}</td><td></td><td class="n">${C.fmtMoney(T.ht)}</td><td class="n">${C.fmtMoney(T.tva)}</td><td class="n due">${C.fmtMoney(T.ttc)}</td></tr>` : '';
    $('cmWords').textContent = sel.length ? C.amountWordsFr(T.ttc) : '';
    const any = sel.length > 0 && ($('cmFr').checked || $('cmAr').checked);
    ['cmPreviewFr', 'cmPreviewAr'].forEach((id) => ($(id).disabled = !sel.length));
    $('cmGenerate').disabled = !any;
  }
  async function cmBuild(kind) {
    const sel = cmSelected(); if (!sel.length) return null;
    const d = { commune: communeOf(state.cm.key), months: sel, label: $('cmLabel').value.trim() || cmDefaultLabel(sel), issueYear: Number($('inIssueYear').value) || new Date().getFullYear() };
    return kind === 'FR' ? Docs.cumulativeFr(fonts(), state.settings, d) : Docs.cumulativeAr(fonts(), state.settings, d);
  }
  async function cmPreview(kind) {
    try { const b = await cmBuild(kind); if (b) showPdf(b, `${kind === 'FR' ? 'فاتورة تراكمية' : 'كشف تراكمي'} — ${communeOf(state.cm.key).ar}`, `<button class="btn small ${kind === 'AR' ? 'primary' : ''}" data-k="AR">العربية</button><button class="btn small ${kind === 'FR' ? 'primary' : ''}" data-k="FR">Français</button>`, cmPreview); }
    catch (e) { console.error(e); toast('تعذّرت المعاينة: ' + e.message, true); }
  }
  async function cmGenerate() {
    const sel = cmSelected(); const c = communeOf(state.cm.key);
    const span = `${sel[0].k}_to_${sel[sel.length - 1].k}`, done = [];
    try {
      if ($('cmFr').checked) done.push(await saveOut('Cumulative', `Cumulative-Invoice-FR_${C.fileSafe(c.fr)}_${span}.pdf`, await cmBuild('FR')));
      if ($('cmAr').checked) done.push(await saveOut('Cumulative', `Cumulative-Statement-AR_${C.fileSafe(c.fr)}_${span}.pdf`, await cmBuild('AR')));
      $('cmResults').innerHTML = `<div class="ok-head">✓ تم الإنشاء</div><ul>${done.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`;
      $('cmResults').style.display = 'block'; toast('تم إنشاء الفاتورة التراكمية.');
    } catch (e) { console.error(e); if (e.name === 'NotFoundError') markMissing(); else toast('تعذّر الإنشاء: ' + e.message, true); }
  }

  /* ---------- payments & receivables ---------- */
  function renderPayments() {
    const s = state.settings; if (!s) return;
    let T = { op: 0, billed: 0, paid: 0, bal: 0 };
    $('pyBody').innerHTML = s.communes.map((c) => {
      const L = ledgerFor(c.key); const tracked = isTracked(c.key);
      T = { op: T.op + L.opening, billed: T.billed + L.billed, paid: T.paid + L.paid, bal: T.bal + L.balance };
      const last = state.ledger.payments.filter((p) => p.key === c.key).sort((a, b) => b.date.localeCompare(a.date))[0];
      const op = L.openingPeriod ? `${C.fmtMoney(L.opening)} <small class="muted">إلى نهاية ${C.MONTHS_AR[parsePk(L.openingPeriod).m - 1]} ${parsePk(L.openingPeriod).y}</small>` : '<span class="muted">—</span>';
      const gaps = L.gaps.length ? `<div class="gap-note">أشهر غير مسجلة: ${L.gaps.map((k) => `${C.MONTHS_AR[parsePk(k).m - 1]} ${parsePk(k).y}`).join('، ')}</div>` : '';
      return `<tr data-key="${esc(c.key)}"><td class="cname">${esc(c.ar)}${tracked ? '' : '<small style="text-align:right;direction:rtl">غير متابَعة</small>'}${gaps}</td>
        <td class="n">${op}</td><td class="n">${C.fmtMoney(L.billed)}</td><td class="n">${C.fmtMoney(L.paid)}</td>
        <td class="n ${tracked && L.balance > 0 ? 'due' : 'muted'}">${C.fmtMoney(L.balance)}</td>
        <td class="num" style="text-align:left">${last ? esc(last.date) : '<span class="muted">—</span>'}</td>
        <td class="c"><button class="btn small" data-pay="${esc(c.key)}">تسجيل أداء</button> <button class="btn small ghost" data-open="${esc(c.key)}">الرصيد الافتتاحي</button></td></tr>`;
    }).join('');
    $('pyFoot').innerHTML = `<tr><td>المجموع</td><td class="n">${C.fmtMoney(T.op)}</td><td class="n">${C.fmtMoney(T.billed)}</td><td class="n">${C.fmtMoney(T.paid)}</td><td class="n due">${C.fmtMoney(T.bal)}</td><td></td><td></td></tr>`;
    const list = [...state.ledger.payments].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    $('pyList').innerHTML = list.length ? list.map((p) => `<tr><td class="num">${esc(p.date)}</td><td>${esc(communeOf(p.key)?.ar || p.key)}</td><td class="n">${C.fmtMoney(p.amount)}</td><td>${esc(p.ref || '')}</td><td>${esc(p.note || '')}</td><td class="c"><button class="btn small ghost" data-delpay="${esc(p.id)}">حذف</button></td></tr>`).join('')
      : '<tr><td colspan="6" class="muted" style="text-align:center;padding:16px">لا توجد أداءات مسجلة بعد.</td></tr>';
  }
  function openPaymentDialog(key) {
    $('payCommune').innerHTML = state.settings.communes.map((c) => `<option value="${esc(c.key)}">${esc(c.ar)}</option>`).join('');
    $('payCommune').value = key || state.settings.communes[0].key;
    const d = new Date(); $('payDate').value = `${d.getFullYear()}-${C.pad2(d.getMonth() + 1)}-${C.pad2(d.getDate())}`;
    $('payAmount').value = ''; $('payRef').value = ''; $('payNote').value = '';
    $('dlgPayment').showModal(); $('payAmount').focus();
  }
  async function savePayment() {
    const amount = C.parseAmount($('payAmount').value), date = $('payDate').value;
    if (!(Number.isInteger(amount) && amount > 0)) { toast('المبلغ غير صالح.', true); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('التاريخ غير صالح.', true); return; }
    state.ledger.payments.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, key: $('payCommune').value, date, amount, ref: $('payRef').value.trim(), note: $('payNote').value.trim() });
    try { await saveLedger(); } catch (e) { state.ledger.payments.pop(); if (e.name === 'NotFoundError') { $('dlgPayment').close(); markMissing(); } else toast('تعذّر الحفظ: ' + e.message, true); return; }
    $('dlgPayment').close(); toast('سُجّل الأداء.');
    autoBalances(); renderPayments(); if (state.rows.length) renderTable();
  }
  function openOpeningDialog(key) {
    const c = communeOf(key), op = state.ledger.openings[key];
    $('opCommune').textContent = c.ar; $('opCommune').dataset.key = key;
    $('opMonth').innerHTML = C.MONTHS_AR.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('');
    const def = op ? parsePk(op.period) : (() => { const first = [...state.recs.keys()][0]; if (first) { const f = parsePk(first); return C.prevMonth(f.y, f.m); } const n = new Date(); return C.prevMonth(n.getFullYear(), n.getMonth() + 1); })();
    $('opMonth').value = String(def.m); $('opYear').value = String(def.y);
    $('opAmount').value = op ? C.fmtMoney(op.amount, ' ') : '';
    $('opRemove').hidden = !op;
    $('dlgOpening').showModal(); $('opAmount').focus();
  }
  async function saveOpening(remove = false) {
    const key = $('opCommune').dataset.key, prev = state.ledger.openings[key];
    if (remove) delete state.ledger.openings[key];
    else {
      const amount = C.parseAmount($('opAmount').value), y = Number($('opYear').value), m = Number($('opMonth').value);
      if (!Number.isInteger(amount)) { toast('المبلغ غير صالح.', true); return; }
      if (!(y >= 2000 && y <= 2100)) { toast('السنة غير صالحة.', true); return; }
      state.ledger.openings[key] = { period: pk(y, m), amount };
    }
    try { await saveLedger(); } catch (e) { if (prev) state.ledger.openings[key] = prev; else delete state.ledger.openings[key]; toast('تعذّر الحفظ: ' + e.message, true); return; }
    $('dlgOpening').close(); toast(remove ? 'حُذف الرصيد الافتتاحي.' : 'حُفظ الرصيد الافتتاحي.');
    autoBalances(); renderPayments(); if (state.rows.length) renderTable();
  }

  /* ---------- summaries ---------- */
  function monthlySummaryData(k) {
    const rec = state.recs.get(k); if (!rec) return null;
    const { y, m } = parsePk(k);
    const rows = state.settings.communes.map((c) => {
      const x = rec.rows.find((r) => r.key === c.key) || {};
      return { ar: c.ar, fr: c.fr, kg: x.kg ?? null, ct: x.ct ?? null, ht: x.ht ?? null, tva: x.tva ?? null, ttc: x.ttc ?? null, balance: x.balance || null, due: x.due ?? null, french: !!x.french };
    });
    return { y, m, rows, pricing: rec.pricing || state.settings.pricing };
  }
  function annualSummaryData(y) {
    const months = {}, covered = [];
    for (const [k, rec] of state.recs) {
      const p = parsePk(k); if (p.y !== y) continue; covered.push(p.m);
      for (const r of rec.rows) if (Number.isInteger(r.ct)) { (months[r.key] ??= {})[p.m] = { ct: r.ct, ttc: r.ttc, ht: r.ht, tva: r.tva }; }
    }
    const status = state.settings.communes.map((c) => {
      const ms = Object.values(months[c.key] || {});
      const sum = (f) => ms.reduce((a, v) => a + (v[f] || 0), 0);
      const paidYear = state.ledger.payments.filter((p) => p.key === c.key && p.date.startsWith(String(y))).reduce((a, p) => a + p.amount, 0);
      return { ar: c.ar, fr: c.fr, ct: sum('ct'), ht: sum('ht'), tva: sum('tva'), ttc: sum('ttc'), paidYear, remaining: isTracked(c.key) ? ledgerFor(c.key, `${y}-12`).balance : null };
    });
    return { y, communes: state.settings.communes, months, status, covered: covered.sort((a, b) => a - b) };
  }
  function renderSummaries() {
    const keys = [...state.recs.keys()].reverse();
    $('smMonth').innerHTML = keys.length ? keys.map((k) => { const p = parsePk(k); return `<option value="${k}">${C.MONTHS_AR[p.m - 1]} ${p.y}</option>`; }).join('') : '<option value="">لا توجد أشهر مسجلة</option>';
    const years = [...new Set(keys.map((k) => parsePk(k).y))];
    $('smYear').innerHTML = years.length ? years.map((y) => `<option value="${y}">${y}</option>`).join('') : '<option value="">—</option>';
    ['smMonthPreview', 'smMonthGen'].forEach((id) => ($(id).disabled = !keys.length));
    ['smYearPreview', 'smYearGen'].forEach((id) => ($(id).disabled = !years.length));
  }
  const buildMonthly = (k, lang) => (lang === 'FR' ? Docs.summaryMonthlyFr : Docs.summaryMonthlyAr)(fonts(), state.settings, monthlySummaryData(k));
  const buildAnnual = (y, lang) => (lang === 'FR' ? Docs.summaryAnnualFr : Docs.summaryAnnualAr)(fonts(), state.settings, annualSummaryData(y));
  const langSwitch = (lang) => `<button class="btn small ${lang === 'AR' ? 'primary' : ''}" data-k="AR">العربية</button><button class="btn small ${lang === 'FR' ? 'primary' : ''}" data-k="FR">Français</button>`;
  async function smAction(kind, gen, lang = 'AR') {
    try {
      if (kind === 'M') {
        const k = $('smMonth').value; if (!k) return; const p = parsePk(k);
        if (gen) {
          const where = [];
          for (const L of ['AR', 'FR']) where.push(await saveOut(outFolder(p.y, p.m), `Summary-${L}_${k}.pdf`, await buildMonthly(k, L)));
          toast('حُفظ الملخص الشهري بالعربية والفرنسية.'); $('smResults').innerHTML = `<div class="ok-head">✓ تم الحفظ</div><ul>${where.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`; $('smResults').style.display = 'block';
        } else showPdf(await buildMonthly(k, lang), `الملخص الشهري — ${C.MONTHS_AR[p.m - 1]} ${p.y}`, langSwitch(lang), (L) => smAction('M', false, L));
      } else {
        const y = Number($('smYear').value); if (!y) return;
        if (gen) {
          const where = [];
          for (const L of ['AR', 'FR']) where.push(await saveOut('Summaries', `Annual-Summary-${L}_${y}.pdf`, await buildAnnual(y, L)));
          toast('حُفظ الملخص السنوي بالعربية والفرنسية.'); $('smResults').innerHTML = `<div class="ok-head">✓ تم الحفظ</div><ul>${where.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`; $('smResults').style.display = 'block';
        } else showPdf(await buildAnnual(y, lang), `الملخص السنوي — ${y}`, langSwitch(lang), (L) => smAction('Y', false, L));
      }
    } catch (e) { console.error(e); if (e.name === 'NotFoundError') markMissing(); else toast('تعذّر الإنشاء: ' + e.message, true); }
  }

  function bindViews() {
    document.querySelectorAll('#nav button').forEach((b) => (b.onclick = () => showView(b.dataset.view)));
    $('cmCommune').onchange = () => { state.cm.key = $('cmCommune').value; state.cm.sel = new Set(); state.cm.manual = []; state.cm.labelEdited = false; renderCumulative(); };
    $('cmMonths').addEventListener('click', (e) => {
      const all = e.target.closest('[data-yall]'), none = e.target.closest('[data-ynone]'), rm = e.target.closest('[data-rm]');
      if (rm) { e.preventDefault(); state.cm.manual = state.cm.manual.filter((x) => x.k !== rm.dataset.rm); state.cm.sel.delete(rm.dataset.rm); renderCumulative(); return; }
      if (all || none) { const y = Number((all || none).dataset[all ? 'yall' : 'ynone']); cmMonths().filter((m) => m.y === y).forEach((m) => (all ? state.cm.sel.add(m.k) : state.cm.sel.delete(m.k))); renderCumulative(); }
    });
    $('cmMonths').addEventListener('change', (e) => { const k = e.target.dataset.mk; if (!k) return; e.target.checked ? state.cm.sel.add(k) : state.cm.sel.delete(k); renderCumulative(); });
    $('cmAddM').innerHTML = C.MONTHS_AR.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('');
    $('cmAddY').value = String(new Date().getFullYear() - 1);
    $('cmAdd').onclick = () => {
      const y = Number($('cmAddY').value), m = Number($('cmAddM').value), t = $('cmAddKg').value.replace(/[\s ]/g, '');
      if (!(y >= 2000 && y <= 2100) || !/^\d+$/.test(t) || Number(t) <= 0) { toast('أدخل سنة صحيحة ووزنًا بالكيلوغرام (أرقام فقط).', true); return; }
      const k = pk(y, m);
      if (cmMonths().some((x) => x.k === k && x.src === 'record')) { toast('هذا الشهر مسجل أصلًا في السجل.', true); return; }
      const { ct } = C.kgToCt(Number(t));
      state.cm.manual = state.cm.manual.filter((x) => x.k !== k).concat({ k, y, m, ct, pu: state.settings.pricing.unitPriceHT, src: 'manual' });
      state.cm.sel.add(k); $('cmAddKg').value = ''; renderCumulative();
    };
    $('cmLabel').oninput = () => { state.cm.labelEdited = true; };
    $('cmFr').onchange = $('cmAr').onchange = renderCumulative;
    $('cmPreviewFr').onclick = () => cmPreview('FR');
    $('cmPreviewAr').onclick = () => cmPreview('AR');
    $('cmGenerate').onclick = cmGenerate;

    $('pyAdd').onclick = () => openPaymentDialog();
    $('pyBody').addEventListener('click', (e) => {
      const p = e.target.closest('[data-pay]'), o = e.target.closest('[data-open]');
      if (p) openPaymentDialog(p.dataset.pay); if (o) openOpeningDialog(o.dataset.open);
    });
    $('pyList').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-delpay]'); if (!b) return;
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'تأكيد الحذف'; b.classList.add('danger'); setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = 'حذف'; b.classList.remove('danger'); } }, 4000); return; }
      const idx = state.ledger.payments.findIndex((x) => x.id === b.dataset.delpay); if (idx < 0) return;
      const [removed] = state.ledger.payments.splice(idx, 1);
      try { await saveLedger(); toast('حُذف الأداء.'); } catch (err) { state.ledger.payments.splice(idx, 0, removed); toast('تعذّر الحذف: ' + err.message, true); }
      autoBalances(); renderPayments(); if (state.rows.length) renderTable();
    });
    $('paySave').onclick = savePayment;
    $('opSave').onclick = () => saveOpening(false);
    $('opRemove').onclick = () => saveOpening(true);
    $('smMonthPreview').onclick = () => smAction('M', false);
    $('smMonthGen').onclick = () => smAction('M', true);
    $('smYearPreview').onclick = () => smAction('Y', false);
    $('smYearGen').onclick = () => smAction('Y', true);
  }

  async function init() {
    bind();
    const now = new Date(), p = C.prevMonth(now.getFullYear(), now.getMonth() + 1);
    state.period = p; $('selMonth').value = String(p.m); $('inYear').value = String(p.y);
    if (FSA) {
      try {
        const h = await idb.get('dir');
        if (h) {
          state.dir = h; state.dirName = h.name;
          state.perm = (await h.queryPermission({ mode: 'readwrite' })) === 'granted' ? 'granted' : 'prompt';
          if (state.perm === 'granted') { await loadFromFolder(); return; }
        }
      } catch (e) { console.warn(e); }
    } else {
      const raw = localStorage.getItem('mi-settings');
      if (raw) try { applySettings(JSON.parse(raw), false); } catch { /* ignore */ }
    }
    render();
  }

  return { init, state, calc, docsPlan, buildPdf, importRecap, applySettings, setPeriod, zipStore, render, showView, ledgerFor, autoBalances, loadAllRecords, loadLedger, annualSummaryData, monthlySummaryData };
})();

window.addEventListener('DOMContentLoaded', () => App.init());
