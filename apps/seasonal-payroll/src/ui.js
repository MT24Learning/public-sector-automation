/* Seasonal Payroll — interface, storage and generation flow. */
'use strict';

const App = (() => {
  const C = Core;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const FSA = typeof window.showDirectoryPicker === 'function';
  const DATA = '_data';
  const today = new Date();

  const state = {
    dir: null, dirName: '', perm: 'none', missing: false,
    settings: null, workers: [], dossiers: [],
    view: 'new', mode: 'old', workerId: null,
    year: today.getFullYear(), sel: {}, starts: {}, number: null,
    last: null, generating: false, histYear: null, ribOverride: false,
  };

  /* ---------- small utilities ---------- */
  let toastTimer;
  function toast(msg, isErr = false) {
    const t = $('toast'); t.textContent = msg; t.className = 'toast on' + (isErr ? ' err' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.className = 'toast'), isErr ? 6500 : 3200);
  }
  const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  let fontsCache = null;
  const fonts = () => fontsCache || (fontsCache = { R: b64(FONT_DATA.R), B: b64(FONT_DATA.B) });
  const mAr = (y, m) => `${C.MONTHS_AR[m - 1]} ${y}`;
  const count = (n, [one, two, few, many]) => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`);
  const W_MONTH = ['شهر واحد', 'شهران', 'أشهر', 'شهرًا'];
  const W_DAY = ['يوم واحد', 'يومان', 'أيام', 'يومًا'];
  const money = (c) => C.fmtMoney(c);
  const fullName = (w) => `${w.nom.toUpperCase()} ${w.prenom.toUpperCase()}`;
  const displayName = (w) => `${w.nom.toUpperCase()} ${C.title(w.prenom)}`;
  const qLabel = (key) => { const [y, q] = key.split('-Q'); return `${['الفصل الأول', 'الفصل الثاني', 'الفصل الثالث', 'الفصل الرابع'][q - 1]} ${y}`; };
  const isoFirst = (y, m) => `${y}-${C.pad2(m)}-01`;
  const ribOk = (d) => /^\d{24}$/.test(d) && BigInt(d) % 97n === 0n;
  const curKey = today.getFullYear() * 12 + today.getMonth() + 1;
  const keyOf = (y, m) => y * 12 + m;
  const nowIso = () => new Date().toISOString();

  /* ---------- IndexedDB (remembers the work folder) ---------- */
  const idb = {
    open() {
      return this.p || (this.p = new Promise((res, rej) => {
        const r = indexedDB.open('seasonal-payroll', 1);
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
  const writeJson = (path, obj) => writeAt(path, new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }));

  async function pickFolder() {
    try {
      const h = await window.showDirectoryPicker({ id: 'seasonal-payroll', mode: 'readwrite', startIn: 'desktop' });
      state.dir = h; state.dirName = h.name; state.perm = 'granted'; state.missing = false;
      await idb.set('dir', h);
      await loadFromFolder();
    } catch (e) {
      if (e.name === 'AbortError') return;
      toast(e.name === 'SecurityError' || /system/i.test(e.message)
        ? 'لا يسمح Chrome باختيار سطح المكتب نفسه. أنشئ داخله مجلدًا خاصًّا واختره.'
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
  function markMissing() { state.missing = true; state.settings = null; render(); toast(MSG_MISSING, true); }
  async function guard(fn) {
    try { return await fn(); }
    catch (e) {
      if (e.name === 'NotFoundError' && !(await folderExists().catch(() => false))) { markMissing(); return undefined; }
      throw e;
    }
  }
  async function loadFromFolder() {
    state.missing = false;
    if (!(await folderExists())) { markMissing(); return; }
    let raw = null;
    try { raw = await readJsonAt(`${DATA}/settings.json`); } catch (e) { toast('ملف الإعدادات تالف: ' + e.message, true); }
    state.settings = null;
    if (raw) { const errs = validateSettings(raw); if (errs.length) toast('ملف الإعدادات في المجلد غير صالح: ' + errs[0], true); else state.settings = raw; }
    try { state.workers = (await readJsonAt(`${DATA}/workers.json`))?.workers || []; } catch (e) { state.workers = []; toast('ملف العمال تالف: ' + e.message, true); }
    try { state.dossiers = (await readJsonAt(`${DATA}/dossiers.json`))?.dossiers || []; } catch (e) { state.dossiers = []; toast('سجل الملفات تالف: ' + e.message, true); }
    if (state.workerId && !state.workers.some((w) => w.id === state.workerId)) state.workerId = null;
    render();
  }
  const saveWorkers = () => writeJson(`${DATA}/workers.json`, { kind: 'seasonal-payroll-workers', workers: state.workers });
  const saveDossiers = () => writeJson(`${DATA}/dossiers.json`, { kind: 'seasonal-payroll-dossiers', dossiers: state.dossiers });

  /* ---------- settings ---------- */
  function validateSettings(raw) {
    const errs = [];
    if (!raw || typeof raw !== 'object') return ['الملف ليس ملف إعدادات صالحًا.'];
    if (raw.kind && raw.kind !== 'seasonal-payroll-settings') return ['هذا ملف إعدادات لتطبيق آخر، وليس لتطبيق الأجور.'];
    if (!Array.isArray(raw.org?.headerLines) || !raw.org.headerLines.length) errs.push('ترويسة الوثائق ناقصة.');
    if (!raw.org?.city) errs.push('اسم المدينة ناقص.');
    const c = raw.calc || {};
    for (const [k, lbl, min, max] of [['hoursPerDay', 'ساعات اليوم', 1, 24], ['maxDays', 'الحد الأقصى للأيام', 1, 31], ['pct', 'نسبة RCAR', 1, 100], ['factor', 'معامل حصة المشغّل', 1, 10]]) {
      if (!Number.isInteger(c[k]) || c[k] < min || c[k] > max) errs.push(`قيمة «${lbl}» غير صالحة.`);
    }
    if (!c.rates || typeof c.rates !== 'object') errs.push('أسعار الساعة ناقصة.');
    else for (const [y, r] of Object.entries(c.rates)) if (!/^\d{4}$/.test(y) || !(C.parseAmount(r) > 0)) errs.push(`سعر الساعة لسنة ${y} غير صالح.`);
    if (!raw.budget?.salaries?.code || !raw.budget?.employer?.code) errs.push('رموز الميزانية ناقصة.');
    if (!Array.isArray(raw.letter?.paragraphs) || !Array.isArray(raw.letter?.from)) errs.push('نص رسالة الالتزام ناقص.');
    if (!raw.gid?.salaryObject || !raw.gid?.empObject || !raw.gid?.erObject) errs.push('نصوص GID ناقصة.');
    if (!raw.rcar) errs.push('بيانات RCAR ناقصة.');
    return errs;
  }
  const S = () => state.settings;
  const rateFor = (y) => C.parseAmount(S()?.calc.rates[String(y)]);

  /* ---------- derived data ---------- */
  const active = () => state.dossiers.filter((d) => d.status !== 'cancelled');
  const worker = () => state.workers.find((w) => w.id === state.workerId) || null;
  function paidMap(workerId) {
    const map = new Map();
    for (const d of active()) if (d.workerId === workerId) for (const r of d.months) map.set(C.monthKey(r.y, r.m), d);
    return map;
  }
  function lastPaid(workerId) {
    let best = null;
    for (const d of active()) if (d.workerId === workerId) for (const r of d.months) if (!best || keyOf(r.y, r.m) > keyOf(best.y, best.m)) best = r;
    return best;
  }
  function selectedMonths() {
    return Object.entries(state.sel).map(([m, v]) => ({ y: state.year, m: Number(m), days: v === '' ? NaN : Number(v) }))
      .sort((a, b) => a.m - b.m);
  }
  function suggestedNumber(w, y) {
    if (w?.numbers?.[y] != null) return w.numbers[y];
    const used = state.workers.map((x) => x.numbers?.[y]).filter((n) => Number.isInteger(n));
    return used.length ? Math.max(...used) + 1 : 1;
  }
  function quartersOf(months) {
    const out = new Map();
    for (const r of months) { const k = `${r.y}-Q${C.quarterOf(r.m)}`; if (!out.has(k)) out.set(k, r); }
    return out; // key -> first month in that quarter
  }
  function startFor(qKey, firstMonth) {
    if (state.starts[qKey] !== undefined) return state.starts[qKey];
    return worker()?.starts?.[qKey] || isoFirst(firstMonth.y, firstMonth.m);
  }
  function currentCalc() {
    const s = S(); if (!s) return null;
    const months = selectedMonths(); if (!months.length) return null;
    return C.compute({ rate: rateFor(state.year), hoursPerDay: s.calc.hoursPerDay, pct: s.calc.pct, factor: s.calc.factor, maxDays: s.calc.maxDays, months });
  }

  /* ---------- rendering ---------- */
  function render() {
    const s = S();
    const ready = !!(state.dir && state.perm === 'granted' && !state.missing && s);
    const name = s?.org?.appName;
    if (name) { $('brandName').textContent = name; try { localStorage.setItem('payroll-brand', name); } catch {} }
    const chip = $('folderChip');
    if (state.dir && state.perm === 'granted' && !state.missing) { chip.className = 'chip ok'; chip.lastElementChild.textContent = state.dirName; }
    else if (state.dir && !state.missing) { chip.className = 'chip warn'; chip.lastElementChild.textContent = 'يحتاج إعادة ربط'; }
    else { chip.className = 'chip'; chip.lastElementChild.textContent = 'لم يُربط مجلد العمل'; }
    $('btnSettings').disabled = !(state.dir && state.perm === 'granted' && !state.missing);
    $('nav').classList.toggle('disabled', !ready);
    renderFolder();
    for (const id of ['cardWorker', 'cardMonths', 'cardLetter', 'cardReview']) $(id).classList.toggle('disabled', !ready);
    if (!ready) return;
    $('maxDaysLbl').textContent = s.calc.maxDays;
    renderWorkerCard(); renderMonths(); renderLetter(); renderReview();
    if (state.view === 'workers') renderWorkers();
    if (state.view === 'history') renderHistory();
  }

  function renderFolder() {
    const body = $('folderBody'); const card = $('cardFolder');
    const ICON = '<div class="ico"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></div>';
    card.classList.remove('done');
    if (!FSA) {
      body.innerHTML = `<div class="folder-status">${ICON}<div><b>هذا المتصفح لا يسمح بالحفظ في مجلد.</b><div class="muted">افتح التطبيق في Google Chrome على حاسوب العمل.</div></div></div>`;
      return;
    }
    if (state.missing) {
      body.innerHTML = `<div class="folder-status">${ICON}<div><b>${MSG_MISSING}</b></div><span class="spacer"></span><button class="btn primary" data-act="pick">اختيار المجلد</button></div>`;
      return;
    }
    if (!state.dir) {
      body.innerHTML = `<ol class="howto"><li>أنشئ على سطح المكتب مجلدًا خاصًّا بهذا التطبيق (مثلًا «Seasonal Payroll»).</li><li>انقر الزر واختر ذلك المجلد، ثم اسمح لـ Chrome بالحفظ فيه.</li></ol>
        <button class="btn primary" data-act="pick">اختيار مجلد العمل</button>`;
      return;
    }
    if (state.perm !== 'granted') {
      body.innerHTML = `<div class="folder-status">${ICON}<div><b>${esc(state.dirName)}</b><div class="muted">يحتاج Chrome إلى إذنك من جديد للكتابة في المجلد.</div></div><span class="spacer"></span>
        <button class="btn primary" data-act="reconnect">إعادة الربط</button><button class="btn" data-act="pick">مجلد آخر</button></div>`;
      return;
    }
    if (!S()) {
      body.innerHTML = `<div class="folder-status">${ICON}<div><b>${esc(state.dirName)}</b><div class="muted">المجلد مربوط. بقي استيراد ملف الإعدادات (Payroll-Settings.json).</div></div><span class="spacer"></span>
        <button class="btn primary" data-act="import">استيراد ملف الإعدادات</button><button class="btn" data-act="example">البدء بإعدادات نموذجية</button><button class="btn ghost" data-act="pick">مجلد آخر</button></div>`;
      return;
    }
    card.classList.add('done');
    const n = state.workers.filter((w) => !w.archived).length, nd = active().length;
    body.innerHTML = `<div class="folder-status">${ICON}<div><b>${esc(state.dirName)}</b><div class="muted">${n ? count(n, ['عامل واحد', 'عاملان', 'عمال', 'عاملًا']) : 'لا عمال بعد'} · ${nd ? count(nd, ['ملف واحد', 'ملفان', 'ملفات', 'ملفًا']) : 'لا ملفات'} في السجل</div></div><span class="spacer"></span><button class="btn small" data-act="pick">تغيير المجلد</button></div>`;
  }

  /* worker step */
  function workerCards(list, selectable) {
    if (!list.length) return '<div class="empty">لا يوجد عمال مسجّلون بعد. أضف عاملًا جديدًا.</div>';
    return '<div class="workers">' + list.map((w) => {
      const lp = lastPaid(w.id);
      return `<button type="button" class="wcard ${selectable && w.id === state.workerId ? 'on' : ''} ${w.archived ? 'archived' : ''}" data-worker="${w.id}">
        <span class="nm">${esc(displayName(w))}</span>
        <span class="meta"><span>${w.civ === 'F' ? 'السيدة' : 'السيد'}</span><span class="mono">CIN ${esc(w.cin)}</span></span>
        <span class="last">${lp ? 'آخر شهر مؤدّى: ' + mAr(lp.y, lp.m) : 'لا ملفات بعد'}</span>
        ${selectable ? '' : `<span class="row" style="margin-top:6px"><span class="btn small" data-edit="${w.id}">تعديل</span></span>`}
      </button>`;
    }).join('') + '</div>';
  }
  function renderWorkerCard() {
    document.querySelectorAll('#workerMode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    $('workerOld').hidden = state.mode !== 'old'; $('workerNew').hidden = state.mode !== 'new';
    if (state.mode === 'old') $('workerOld').innerHTML = workerCards(state.workers.filter((w) => !w.archived), true);
    else if (!$('workerNew').dataset.ready) { $('workerNew').innerHTML = workerForm('nw', null) + '<div class="row" style="margin-top:14px"><button class="btn primary" id="nwSave">حفظ العامل ومتابعة</button></div>'; $('workerNew').dataset.ready = '1'; bindRibField('nw'); }
  }
  function workerForm(p, w) {
    const civ = w?.civ || 'M';
    return `<div class="form-grid">
      <div class="field wide"><label>الصفة</label><div class="seg" id="${p}Civ"><button type="button" class="${civ === 'M' ? 'on' : ''}" data-civ="M">السيد (M.)</button><button type="button" class="${civ === 'F' ? 'on' : ''}" data-civ="F">السيدة (Mme)</button></div></div>
      <div class="field"><label>الاسم العائلي (NOM)</label><input type="text" id="${p}Nom" class="mono" dir="ltr" value="${esc(w?.nom || '')}" autocomplete="off"></div>
      <div class="field"><label>الاسم الشخصي (PRÉNOM)</label><input type="text" id="${p}Prenom" class="mono" dir="ltr" value="${esc(w?.prenom || '')}" autocomplete="off"></div>
      <div class="field"><label>رقم البطاقة الوطنية (CIN)</label><input type="text" id="${p}Cin" class="mono" dir="ltr" value="${esc(w?.cin || '')}" autocomplete="off"></div>
      <div class="field"><label>رقم الحساب البنكي (RIB) — 24 رقمًا</label><input type="text" id="${p}Rib" class="mono" dir="ltr" value="${esc(C.fmtRib(w?.rib || ''))}" autocomplete="off" inputmode="numeric"><div class="err-msg" id="${p}RibMsg"></div></div>
    </div>`;
  }
  function bindRibField(p) {
    const el = $(p + 'Rib'), msg = $(p + 'RibMsg');
    const check = () => {
      const d = C.ribDigits(el.value);
      el.classList.remove('bad'); msg.className = 'err-msg'; msg.textContent = '';
      if (!d) return;
      if (d.length !== 24) { msg.textContent = `${d.length} من 24 رقمًا`; return; }
      if (!ribOk(d)) { el.classList.add('bad'); msg.textContent = 'مفتاح RIB لا يطابق باقي الأرقام. راجع الرقم في وثيقة العامل.'; }
      else { msg.className = 'ok-msg'; msg.textContent = '✓ رقم RIB صحيح'; }
    };
    el.addEventListener('input', () => { state.ribOverride = false; check(); });
    el.addEventListener('blur', () => { const d = C.ribDigits(el.value); if (d.length === 24) el.value = C.fmtRib(d); });
    $(p + 'Civ').addEventListener('click', (e) => { const b = e.target.closest('[data-civ]'); if (!b) return; $(p + 'Civ').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
    check();
  }
  function readWorkerForm(p, selfId) {
    const nom = $(p + 'Nom').value.trim().replace(/\s+/g, ' ');
    const prenom = $(p + 'Prenom').value.trim().replace(/\s+/g, ' ');
    const cin = $(p + 'Cin').value.trim().toUpperCase().replace(/\s+/g, '');
    const rib = C.ribDigits($(p + 'Rib').value);
    const civ = $(p + 'Civ').querySelector('.on')?.dataset.civ || 'M';
    if (!nom || !prenom) return { err: 'اكتب الاسم العائلي والاسم الشخصي.' };
    if (/[^A-Za-zÀ-ÿ\s'-]/.test(nom + prenom)) return { err: 'الاسم يجب أن يكون بالحروف اللاتينية كما في البطاقة الوطنية.' };
    if (!/^[A-Z]{1,2}\d{3,7}$/.test(cin)) return { err: 'رقم البطاقة الوطنية غير صالح (مثال: AB123456).' };
    if (state.workers.some((w) => w.id !== selfId && w.cin === cin)) return { err: 'يوجد عامل مسجّل بنفس رقم البطاقة الوطنية.' };
    if (rib.length !== 24) return { err: 'رقم RIB يجب أن يتكون من 24 رقمًا.' };
    if (!ribOk(rib) && !state.ribOverride) { state.ribOverride = true; return { err: 'مفتاح RIB لا يطابق. راجع الرقم، وإن كان صحيحًا كما في وثيقة العامل فانقر «حفظ» مرة أخرى.' }; }
    return { civ, nom: nom.toUpperCase(), prenom: C.title(prenom), cin, rib };
  }
  async function saveNewWorker() {
    const r = readWorkerForm('nw', null);
    if (r.err) { toast(r.err, true); return; }
    const w = { id: 'w' + Date.now().toString(36), ...r, numbers: {}, starts: {}, archived: false, createdAt: nowIso() };
    state.workers.push(w);
    try { await guard(saveWorkers); } catch (e) { state.workers.pop(); toast('تعذّر حفظ العامل: ' + e.message, true); return; }
    $('workerNew').dataset.ready = ''; state.ribOverride = false;
    state.mode = 'old'; selectWorker(w.id);
    toast('حُفظ العامل ' + displayName(w));
  }
  function selectWorker(id) {
    if (state.workerId !== id) { state.sel = {}; state.starts = {}; state.number = null; state.last = null; }
    state.workerId = id;
    const lp = lastPaid(id);
    if (lp) { const nk = keyOf(lp.y, lp.m) + 1; state.year = Math.floor((nk - 1) / 12); }
    else state.year = today.getFullYear();
    render();
  }

  /* months step */
  function renderMonths() {
    const w = worker(); const s = S();
    $('cardMonths').classList.toggle('disabled', !w);
    $('yLbl').textContent = state.year;
    const rate = rateFor(state.year);
    $('rateNote').innerHTML = rate > 0
      ? `سعر الساعة لسنة ${state.year}: <b class="num">${money(rate)}</b> درهم · ${s.calc.hoursPerDay} ساعات في اليوم`
      : `<span style="color:var(--err)">لم يُحدَّد سعر الساعة لسنة ${state.year}.</span> <button class="link" data-act="settings">أضفه في الإعدادات</button>`;
    const paid = w ? paidMap(w.id) : new Map();
    let html = '';
    for (let m = 1; m <= 12; m++) {
      const k = C.monthKey(state.year, m), p = paid.get(k), on = m in state.sel;
      const future = keyOf(state.year, m) > curKey;
      if (p) {
        const row = p.months.find((r) => r.y === state.year && r.m === m);
        html += `<div class="mtile paid" title="مؤدّى في ملف سابق"><div class="mn">${C.MONTHS_AR[m - 1]}<small>${C.pad2(m)}</small></div><span class="tag paid">مؤدّى · ${count(row.days, W_DAY)}</span></div>`;
      } else {
        const v = on ? state.sel[m] : '';
        const bad = on && v !== '' && !(Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= s.calc.maxDays);
        html += `<div class="mtile ${on ? 'on' : ''}" data-month="${m}" role="button" tabindex="0"><div class="mn">${C.MONTHS_AR[m - 1]}<small>${C.pad2(m)}</small></div>
          ${on ? `<label class="days">الأيام <input type="number" min="1" max="${s.calc.maxDays}" step="1" data-days="${m}" value="${esc(v)}" class="${bad ? 'bad' : ''}"></label>` : ''}
          ${on && future ? '<span class="future">دفع مسبق</span>' : ''}</div>`;
      }
    }
    $('mgrid').innerHTML = html;
  }

  /* letter step */
  function renderLetter() {
    const w = worker(); const months = selectedMonths();
    $('cardLetter').classList.toggle('disabled', !w || !months.length);
    if (!w || !months.length) { $('letterBody').innerHTML = '<p class="muted" style="margin:0">اختر العامل والأشهر أولًا.</p>'; return; }
    const qs = quartersOf(months);
    if (state.number === null) state.number = suggestedNumber(w, state.year);
    const clash = state.workers.find((x) => x.id !== w.id && x.numbers?.[state.year] === Number(state.number));
    let html = '<div class="qrows">';
    for (const [k, first] of qs) {
      html += `<div class="qrow"><b>رسالة ${qLabel(k)}</b><span class="muted">تاريخ بداية العمل المكتوب في الرسالة</span>
        <input type="date" data-start="${k}" value="${esc(startFor(k, first))}"></div>`;
    }
    html += `<div class="qrow"><b>رقم العامل لسنة ${state.year}</b><span class="muted">يُكتب في خانة N° بالكشف، وهو ثابت للعامل طوال السنة</span>
      <span class="numfield"><input type="number" min="1" step="1" id="inNumber" value="${esc(state.number)}"></span>
      ${clash ? `<span style="color:var(--warn);font-size:13px">الرقم نفسه مستعمل للعامل ${esc(displayName(clash))} هذه السنة.</span>` : ''}</div></div>`;
    if (qs.size > 1) html += `<p class="hint">الأشهر المختارة تقع في ${qs.size === 2 ? 'فصلين' : qs.size + ' فصول'}، لذلك تُنشأ ${qs.size === 2 ? 'رسالتا' : qs.size + ' رسائل'} التزام.</p>`;
    $('letterBody').innerHTML = html;
  }

  /* review step */
  function renderReview() {
    const w = worker(); const s = S();
    const months = selectedMonths();
    $('cardReview').classList.toggle('disabled', !state.last && (!w || !months.length));
    const body = $('reviewBody');
    if (state.last) { body.innerHTML = doneBox(state.last.dossier); return; }
    if (!w || !months.length) { body.innerHTML = '<p class="muted" style="margin:0">تظهر هنا الحسابات حين تختار العامل والأشهر.</p>'; return; }
    const missingDays = months.filter((r) => Number.isNaN(r.days));
    if (missingDays.length) { body.innerHTML = `<ul class="checks"><li class="warn"><span class="i">!</span>اكتب عدد أيام: ${missingDays.map((r) => C.MONTHS_AR[r.m - 1]).join('، ')}.</li></ul>`; return; }
    const r = currentCalc();
    if (r.errors.length) { body.innerHTML = '<ul class="checks">' + r.errors.map((e) => `<li class="error"><span class="i">✕</span>${esc(e)}</li>`).join('') + '</ul>'; return; }
    const t = r.tot;
    const rows = r.rows.map((x) => `<tr><td>${mAr(x.y, x.m)} <span class="muted num" style="font-size:12px">${x.from} – ${x.to}</span></td><td class="c">${x.days}</td><td class="c">${x.hours}</td>
      <td class="n">${money(x.gross)}</td><td class="n">${money(x.emp)}</td><td class="n"><b>${money(x.net)}</b></td><td class="n">${money(x.er)}</td></tr>`).join('');
    const qs = quartersOf(months);
    const datesOk = [...qs.keys()].every((k) => /^\d{4}-\d{2}-\d{2}$/.test(startFor(k, qs.get(k))));
    const numOk = Number.isInteger(Number(state.number)) && Number(state.number) >= 1;
    const nLetters = qs.size;
    body.innerHTML = `<div class="table-wrap"><table class="sum-table">
      <thead><tr><th>الشهر والفترة</th><th class="c">الأيام</th><th class="c">الساعات</th><th class="nh">الأجر الإجمالي</th><th class="nh">حصة العامل ${s.calc.pct}٪</th><th class="nh">الصافي للأداء</th><th class="nh">حصة المشغّل ×${s.calc.factor}</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><td>المجموع</td><td class="c">${t.days}</td><td class="c">${t.hours}</td><td class="n">${money(t.gross)}</td><td class="n">${money(t.emp)}</td><td class="n">${money(t.net)}</td><td class="n">${money(t.er)}</td></tr></tfoot>
    </table></div>
    <p class="words"><span class="lbl">الصافي بالحروف: </span><span dir="ltr">${esc(C.amountWordsFr(t.net))}</span></p>
    <ul class="checks">
      <li class="ok"><span class="i">✓</span>كل سطر: الإجمالي = الصافي + حصة العامل، ومجموع الأعمدة يطابق مجموع الأسطر.</li>
      <li class="ok"><span class="i">✓</span>حصة العامل ${s.calc.pct}٪ مبتورة إلى السنتيم في كل شهر، وحصة المشغّل = حصة العامل × ${s.calc.factor}.</li>
      <li class="ok"><span class="i">✓</span>مبلغ استمارة RCAR ‏(VR1): <b class="num">${money(r.vr1Total)}</b> = ${money(t.emp)} + ${money(t.er)}.</li>
      ${datesOk ? '' : '<li class="error"><span class="i">✕</span>حدّد تاريخ بداية العمل في رسالة الالتزام.</li>'}
      ${numOk ? '' : '<li class="error"><span class="i">✕</span>رقم العامل غير صالح.</li>'}
    </ul>
    <div class="gen-bar"><button class="btn primary big" id="btnGenerate" ${datesOk && numOk && !state.generating ? '' : 'disabled'}>${state.generating ? 'جارٍ الإنشاء…' : 'إنشاء الملف'}</button>
      <span class="gen-summary">${esc(displayName(w))} · ${count(months.length, W_MONTH)} · ${count(nLetters, ['رسالة التزام واحدة', 'رسالتا التزام', 'رسائل التزام', 'رسالة التزام'])} + الكشف + الاشتراكات + VR1 + ورقة GID</span></div>`;
  }
  function doneBox(d) {
    return `<div class="done-box"><div class="ok-head">✓ أُنشئ ملف ${esc(displayName(d.worker))} — ${esc(periodAr(d))}</div>
      <div class="muted" style="margin-top:4px">حُفظ في: <span class="num">${esc(state.dirName)}/${esc(d.folder)}</span></div>
      <ul class="files">${d.files.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="row" style="margin-top:14px"><button class="btn primary" data-preview="${d.id}">معاينة الملف</button><button class="btn" data-gid="${d.id}">بيانات GID</button><span class="spacer"></span><button class="btn" data-act="newDossier">ملف جديد</button></div></div>`;
  }
  const periodAr = (d) => (d.months.length === 1 ? mAr(d.months[0].y, d.months[0].m) : `${mAr(d.months[0].y, d.months[0].m)} – ${mAr(d.months.at(-1).y, d.months.at(-1).m)}`);

  /* ---------- generation ---------- */
  const periodSlug = (months) => { const a = months[0], b = months.at(-1); const ka = C.monthKey(a.y, a.m), kb = C.monthKey(b.y, b.m); return ka === kb ? ka : `${ka}_to_${kb}`; };
  function fileList(d) {
    return ['0-Complete-Dossier.pdf', ...Object.keys(d.starts).sort().map((q) => `1-Engagement-Letter-${q}.pdf`), '2-Statement-of-Amounts-Due.pdf', '3-Contributions-Statement.pdf', '4-RCAR-VR1.pdf', '5-GID-Entry-Helper.pdf'];
  }
  function calcOf(d) {
    return C.compute({ rate: d.rate, hoursPerDay: d.params.hoursPerDay, pct: d.params.pct, factor: d.params.factor, maxDays: 31, months: d.months });
  }
  async function buildParts(d) { return Docs.build(fonts(), S(), { worker: d.worker, year: d.year, number: d.number, calc: calcOf(d), starts: d.starts }); }
  async function writeParts(d, parts) {
    const base = d.folder;
    const pdf = (b) => new Blob([b], { type: 'application/pdf' });
    await writeAt(`${base}/0-Complete-Dossier.pdf`, pdf(parts.complete));
    for (const l of parts.letters) await writeAt(`${base}/1-Engagement-Letter-${l.q}.pdf`, pdf(l.bytes));
    await writeAt(`${base}/2-Statement-of-Amounts-Due.pdf`, pdf(parts.statement));
    await writeAt(`${base}/3-Contributions-Statement.pdf`, pdf(parts.contributions));
    await writeAt(`${base}/4-RCAR-VR1.pdf`, pdf(parts.vr1));
    await writeAt(`${base}/5-GID-Entry-Helper.pdf`, pdf(parts.gid));
  }
  async function generate() {
    const w = worker(); const s = S(); if (!w || state.generating) return;
    const months = selectedMonths(); const r = currentCalc();
    if (!r || r.errors.length) return;
    const paid = paidMap(w.id);
    const dup = months.find((x) => paid.has(C.monthKey(x.y, x.m)));
    if (dup) { toast(`${mAr(dup.y, dup.m)} مؤدّى مسبقًا لهذا العامل.`, true); return; }
    const qs = quartersOf(months); const starts = {};
    for (const [k, first] of qs) starts[k] = startFor(k, first);
    const d = {
      id: 'd' + Date.now().toString(36), workerId: w.id,
      worker: { civ: w.civ, nom: w.nom, prenom: w.prenom, cin: w.cin, rib: w.rib },
      year: state.year, number: Number(state.number), months: months.map(({ y, m, days }) => ({ y, m, days })), starts,
      rate: rateFor(state.year), params: { hoursPerDay: s.calc.hoursPerDay, pct: s.calc.pct, factor: s.calc.factor },
      totals: r.tot, vr1Total: r.vr1Total,
      folder: `${state.year}/${C.fileSafe(w.nom)}-${C.fileSafe(w.prenom)}/${periodSlug(months)}`,
      status: 'active', createdAt: nowIso(),
    };
    d.files = fileList(d);
    state.generating = true; renderReview();
    try {
      const parts = await buildParts(d);
      const ok = await guard(async () => {
        await writeParts(d, parts);
        state.dossiers.push(d);
        try { await saveDossiers(); } catch (e) { state.dossiers.pop(); throw e; }
        w.numbers = { ...(w.numbers || {}), [d.year]: d.number };
        w.starts = { ...(w.starts || {}), ...starts };
        await saveWorkers();
        return true;
      });
      if (!ok) return;
      state.last = { dossier: d, parts }; state.sel = {}; state.starts = {};
      toast('أُنشئ الملف وحُفظ في مجلد العمل.');
    } catch (e) {
      console.error(e); toast('تعذّر إنشاء الملف: ' + e.message, true);
    } finally { state.generating = false; render(); }
  }

  /* ---------- preview & GID ---------- */
  let pvUrls = [];
  async function preview(id) {
    const d = state.dossiers.find((x) => x.id === id); if (!d) return;
    let parts = state.last?.dossier.id === id ? state.last.parts : null;
    try { if (!parts) parts = await buildParts(d); } catch (e) { toast('تعذّرت المعاينة: ' + e.message, true); return; }
    pvUrls.forEach((u) => URL.revokeObjectURL(u)); pvUrls = [];
    const url = (b) => { const u = URL.createObjectURL(new Blob([b], { type: 'application/pdf' })); pvUrls.push(u); return u; };
    const items = [['الملف الكامل', parts.complete], ...parts.letters.map((l) => [parts.letters.length > 1 ? `الرسالة ${qLabel(l.q)}` : 'رسالة الالتزام', l.bytes]),
      ['الكشف', parts.statement], ['الاشتراكات', parts.contributions], ['VR1', parts.vr1], ['ورقة GID', parts.gid]].map(([t, b]) => [t, url(b)]);
    $('pvTitle').textContent = `${displayName(d.worker)} — ${periodAr(d)}`;
    $('pvSwitch').innerHTML = items.map(([t, u], i) => `<button class="btn small ${i ? '' : 'primary'}" data-pv="${u}">${esc(t)}</button>`).join('');
    $('pvFrame').src = items[0][1];
    $('dlgPreview').showModal();
  }
  function gidDialog(id) {
    const d = state.dossiers.find((x) => x.id === id); if (!d) return;
    const s = S(); const r = calcOf(d), t = r.tot;
    const fill = (tpl) => tpl.replace('{from}', r.from).replace('{to}', r.to);
    const line = (label, value) => `<div class="gid-line"><span class="muted">${label}</span><span class="v">${esc(value)}</span><button class="copy" data-copy="${esc(value)}">نسخ</button></div>`;
    const plain = (c) => `${Math.floor(c / 100)}.${C.pad2(c % 100)}`;  // GID shows amounts as 6594.56
    $('gidBody').innerHTML = `
      <div class="gid-block"><h4>البطاقة الأولى — الأجر وحصة العامل</h4>
        ${line('رمز الميزانية', s.budget.salaries.code)}${s.gid.expenseType ? line('نوع النفقة', s.gid.expenseType) : ''}${line('مبلغ الالتزام', plain(t.gross))}
        ${s.gid.subtypeContrib ? line('السطر 1 — النوع الفرعي', s.gid.subtypeContrib) : ''}${line('السطر 1 — الموضوع', fill(s.gid.empObject))}${line('السطر 1 — المستفيد', s.gid.rcarBeneficiary)}${line('السطر 1 — المبلغ', plain(t.emp))}
        ${s.gid.subtypeSalary ? line('السطر 2 — النوع الفرعي', s.gid.subtypeSalary) : ''}${line('السطر 2 — الموضوع', fill(s.gid.salaryObject))}${line('السطر 2 — المستفيد', fullName(d.worker))}${line('السطر 2 — المبلغ', plain(t.net))}
        ${line('RIB العامل', d.worker.rib)}</div>
      <div class="gid-block"><h4>البطاقة الثانية — حصة المشغّل</h4>
        ${line('رمز الميزانية', s.budget.employer.code)}${s.gid.expenseType ? line('نوع النفقة', s.gid.expenseType) : ''}${line('مبلغ الالتزام', plain(t.er))}
        ${s.gid.subtypeContrib ? line('السطر 1 — النوع الفرعي', s.gid.subtypeContrib) : ''}${line('السطر 1 — الموضوع', fill(s.gid.erObject))}${line('السطر 1 — المستفيد', s.gid.rcarBeneficiary)}${line('السطر 1 — المبلغ', plain(t.er))}</div>
      <p class="hint">المبالغ مكتوبة بنقطة عشرية ودون فاصل الآلاف كما يعرضها GID. تحقّق بعد الإدخال أن «مبلغ الالتزام» في كل بطاقة يطابق ما هنا إلى السنتيم.</p>`;
    $('dlgGid').showModal();
  }
  async function copyText(btn) {
    const v = btn.dataset.copy;
    try { await navigator.clipboard.writeText(v); }
    catch { const ta = document.createElement('textarea'); ta.value = v; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    btn.textContent = 'نُسخ ✓'; btn.classList.add('done'); setTimeout(() => { btn.textContent = 'نسخ'; btn.classList.remove('done'); }, 1500);
  }

  /* ---------- workers view ---------- */
  function renderWorkers() {
    const show = $('showArchived').checked;
    $('workersList').innerHTML = workerCards(state.workers.filter((w) => show || !w.archived), false);
  }
  let editingId = null;
  function openWorker(id) {
    editingId = id; state.ribOverride = false;
    const w = state.workers.find((x) => x.id === id) || null;
    $('dwTitle').textContent = w ? 'تعديل بيانات العامل' : 'عامل جديد';
    $('dwBody').innerHTML = workerForm('dw', w) + (w ? '<p class="lock-note">التعديل يسري على الملفات الجديدة فقط؛ الملفات المنشأة سابقًا تحتفظ ببياناتها كما كانت.</p>' : '');
    bindRibField('dw');
    $('dwArchive').hidden = !w; if (w) $('dwArchive').textContent = w.archived ? 'إلغاء الأرشفة' : 'أرشفة العامل';
    $('dlgWorker').showModal();
  }
  async function saveWorkerDialog() {
    const r = readWorkerForm('dw', editingId);
    if (r.err) { toast(r.err, true); return; }
    const before = JSON.stringify(state.workers);
    if (editingId) Object.assign(state.workers.find((x) => x.id === editingId), r);
    else state.workers.push({ id: 'w' + Date.now().toString(36), ...r, numbers: {}, starts: {}, archived: false, createdAt: nowIso() });
    try { await guard(saveWorkers); } catch (e) { state.workers = JSON.parse(before); toast('تعذّر الحفظ: ' + e.message, true); return; }
    $('dlgWorker').close(); toast('حُفظت بيانات العامل.'); render();
  }
  async function toggleArchive() {
    const w = state.workers.find((x) => x.id === editingId); if (!w) return;
    w.archived = !w.archived;
    try { await guard(saveWorkers); } catch (e) { w.archived = !w.archived; toast('تعذّر الحفظ: ' + e.message, true); return; }
    if (w.archived && state.workerId === w.id) { state.workerId = null; state.sel = {}; }
    $('dlgWorker').close(); render();
  }

  /* ---------- history view ---------- */
  function renderHistory() {
    const years = [...new Set([today.getFullYear(), ...state.dossiers.map((d) => d.year)])].sort((a, b) => b - a);
    if (!state.histYear || !years.includes(state.histYear)) state.histYear = years[0];
    $('histYear').innerHTML = years.map((y) => `<option ${y === state.histYear ? 'selected' : ''}>${y}</option>`).join('');
    const list = state.dossiers.filter((d) => d.year === state.histYear).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    if (!list.length) { $('historyBody').innerHTML = '<div class="empty">لا ملفات في هذه السنة.</div>'; return; }
    const act = list.filter((d) => d.status !== 'cancelled');
    const sum = (k) => act.reduce((a, d) => a + d.totals[k], 0);
    $('historyBody').innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th class="c">N°</th><th>العامل</th><th>الأشهر</th><th class="c">الأيام</th><th class="nh">الإجمالي</th><th class="nh">الصافي</th><th class="nh">مبلغ VR1</th><th>تاريخ الإنشاء</th><th></th></tr></thead>
      <tbody>${list.map((d) => `<tr class="${d.status === 'cancelled' ? 'cancelled' : ''}">
        <td class="c">${d.number}</td><td><b>${esc(displayName(d.worker))}</b></td><td>${esc(periodAr(d))}</td><td class="c">${d.totals.days}</td>
        <td class="n">${money(d.totals.gross)}</td><td class="n">${money(d.totals.net)}</td><td class="n">${money(d.vr1Total)}</td>
        <td class="num">${new Date(d.createdAt).toLocaleDateString('fr-MA')}</td>
        <td class="keep"><div class="hist-actions">${d.status === 'cancelled' ? '<span class="tag">ملغى</span>' : `
          <button class="btn small" data-preview="${d.id}">معاينة</button><button class="btn small" data-gid="${d.id}">GID</button>
          <button class="btn small" data-resave="${d.id}">إعادة الحفظ</button><button class="btn small danger" data-cancel="${d.id}">إلغاء</button>`}</div></td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td>مجموع الملفات السارية</td><td></td><td class="c">${sum('days')}</td><td class="n">${money(sum('gross'))}</td><td class="n">${money(sum('net'))}</td><td class="n">${money(act.reduce((a, d) => a + d.vr1Total, 0))}</td><td></td><td></td></tr></tfoot>
    </table></div>`;
  }
  async function resave(id) {
    const d = state.dossiers.find((x) => x.id === id); if (!d) return;
    try { const parts = await buildParts(d); const ok = await guard(async () => { await writeParts(d, parts); return true; }); if (ok) toast('أُعيد حفظ وثائق الملف في: ' + d.folder); }
    catch (e) { toast('تعذّر الحفظ: ' + e.message, true); }
  }
  function confirmBox(title, html, onYes) {
    $('cfTitle').textContent = title; $('cfBody').innerHTML = html;
    $('cfYes').onclick = async () => { $('dlgConfirm').close(); await onYes(); };
    $('dlgConfirm').showModal();
  }
  function cancelDossier(id) {
    const d = state.dossiers.find((x) => x.id === id); if (!d) return;
    confirmBox('إلغاء الملف', `<p style="margin-top:0">سيُلغى ملف <b>${esc(displayName(d.worker))}</b> عن ${esc(periodAr(d))}، وتعود أشهره متاحة لإنشاء ملف جديد.</p>
      <p class="muted">لا تُحذف الوثائق من المجلد، بل يُضاف إليه ملف نصي يبيّن أنه ملغى. استعمل الإلغاء فقط إذا رُفض الملف أو أُنشئ خطأً.</p>`, async () => {
      d.status = 'cancelled'; d.cancelledAt = nowIso();
      try {
        await guard(async () => {
          await saveDossiers();
          await writeAt(`${d.folder}/CANCELLED.txt`, new Blob([`This dossier was cancelled on ${new Date().toLocaleString('fr-MA')}.\nIts months were released and can be paid in a new dossier.\n`], { type: 'text/plain' }));
        });
      } catch (e) { d.status = 'active'; delete d.cancelledAt; toast('تعذّر الإلغاء: ' + e.message, true); return; }
      if (state.last?.dossier.id === id) state.last = null;
      toast('أُلغي الملف.'); render();
    });
  }

  /* ---------- settings dialog ---------- */
  let draft = null, tab = 'calc';
  function openSettings() { draft = JSON.parse(JSON.stringify(S() || EXAMPLE_SETTINGS)); tab = 'calc'; renderSettings(); $('dlgSettings').showModal(); }
  const fld = (label, path, { wide = false, area = false, ltr = true } = {}) => {
    const v = path.split('.').reduce((o, k) => o?.[k], draft);
    const val = Array.isArray(v) ? v.join('\n') : v ?? '';
    return `<div class="field ${wide ? 'wide' : ''}" ${wide ? 'style="grid-column:1/-1"' : ''}><label>${label}</label>${area
      ? `<textarea data-path="${path}" data-array="${Array.isArray(v) ? 1 : ''}" ${ltr ? 'dir="ltr"' : ''}>${esc(val)}</textarea>`
      : `<input type="text" data-path="${path}" ${ltr ? 'dir="ltr"' : ''} value="${esc(val)}">`}</div>`;
  };
  function renderSettings() {
    document.querySelectorAll('#setTabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    let h = '';
    if (tab === 'calc') {
      const rates = Object.entries(draft.calc.rates).sort();
      h = `<h4 style="margin-top:0">سعر الساعة حسب السنة (درهم)</h4><div class="rates">${rates.map(([y, r]) => `<div class="r"><input type="text" class="num" data-ry="${y}" value="${y}" style="width:80px"><input type="text" data-rate="${y}" value="${esc(r)}"><button class="btn small ghost" data-rdel="${y}">حذف</button></div>`).join('')}</div>
        <button class="btn small" data-act="addRate" style="margin-top:10px">إضافة سنة</button>
        <h4>قواعد الحساب</h4><div class="grid2">
        <div class="field"><label>ساعات العمل في اليوم</label><input type="text" data-num="hoursPerDay" value="${draft.calc.hoursPerDay}" dir="ltr"></div>
        <div class="field"><label>الحد الأقصى للأيام في الشهر</label><input type="text" data-num="maxDays" value="${draft.calc.maxDays}" dir="ltr"></div>
        <div class="field"><label>نسبة حصة العامل في RCAR (٪)</label><input type="text" data-num="pct" value="${draft.calc.pct}" dir="ltr"></div>
        <div class="field"><label>حصة المشغّل = حصة العامل ×</label><input type="text" data-num="factor" value="${draft.calc.factor}" dir="ltr"></div></div>
        <p class="lock-note">هذه القواعد هي ما اعتمده الخازن. لا تغيّرها إلا بتعليمات رسمية. السعر يُحفظ مع كل ملف، فتغييره لا يغيّر الملفات القديمة.</p>`;
    } else if (tab === 'budget') {
      h = `<div class="grid2">${fld('رمز ميزانية الأجور (يُكتب في الكشف)', 'budget.salaries.code')}${fld('عنوان سطر الأجور', 'budget.salaries.label')}
        ${fld('رمز ميزانية حصة المشغّل', 'budget.employer.code')}${fld('عنوان سطر حصة المشغّل', 'budget.employer.label')}
        ${fld('GID — موضوع حصة العامل', 'gid.empObject', { wide: true })}${fld('GID — موضوع الأجر', 'gid.salaryObject', { wide: true })}
        ${fld('GID — موضوع حصة المشغّل', 'gid.erObject', { wide: true })}${fld('GID — اسم المستفيد RCAR', 'gid.rcarBeneficiary', { wide: true })}
        ${fld('GID — نوع النفقة', 'gid.expenseType')}${fld('GID — النوع الفرعي للأجر', 'gid.subtypeSalary')}${fld('GID — النوع الفرعي للاشتراكات', 'gid.subtypeContrib', { wide: true })}
        ${fld('عنوان الكشف', 'etat.title', { wide: true })}${fld('العنوان الفرعي لجدول الاشتراكات', 'contrib.subtitle')}</div>
        <p class="lock-note">{from} و{to} تُستبدل تلقائيًّا بتاريخ أول يوم وآخر يوم في الملف.</p>`;
    } else if (tab === 'rcar') {
      h = `<div class="grid2">${fld('Dénomination', 'rcar.denomination', { wide: true })}${fld('RIB adhérent', 'rcar.rib')}${fld('N° Adhésion (اختياري)', 'rcar.adhesion')}</div>
        <p class="lock-note">${draft.rcar.assets?.logo ? '✓ شعار RCAR وتذييل الاستمارة موجودان في ملف الإعدادات.' : 'لا يوجد شعار RCAR في الإعدادات؛ ستُطبع الاستمارة بدونه.'}</p>`;
    } else {
      h = `<div class="grid2">${fld('اسم الجهة في أعلى الواجهة', 'org.appName', { wide: true })}
        ${fld('ترويسة الوثائق (سطر لكل سطر)', 'org.headerLines', { area: true })}${fld('رسالة الالتزام — المرسِل (سطر لكل سطر)', 'letter.from', { area: true })}
        ${fld('المدينة', 'org.city')}${fld('عنوان الرسالة', 'letter.title')}
        ${fld('التوقيع في الكشف', 'org.signatory')}${fld('التوقيع في الرسالة', 'org.letterSignatory')}
        ${fld('التوقيع في جدول الاشتراكات', 'org.contribSignatory')}${fld('اسم الجهة الكامل في الرسالة', 'org.orgLong')}
        ${fld('اسم الجهة المختصر في الرسالة', 'org.orgShort')}
        ${fld('فقرات رسالة الالتزام (فقرة في كل سطر)', 'letter.paragraphs', { wide: true, area: true })}</div>
        <p class="lock-note">في الفقرات: {recrute} و{muni} و{civilite} تتغير حسب السيد/السيدة، و{date} تاريخ بداية العمل.</p>`;
    }
    $('setBody').innerHTML = h;
  }
  function collectSettings() {
    $('setBody').querySelectorAll('[data-path]').forEach((el) => {
      const keys = el.dataset.path.split('.'); const last = keys.pop();
      const obj = keys.reduce((o, k) => (o[k] ??= {}), draft);
      obj[last] = el.dataset.array ? el.value.split('\n').map((x) => x.trim()).filter(Boolean) : el.value.trim();
    });
    $('setBody').querySelectorAll('[data-num]').forEach((el) => { draft.calc[el.dataset.num] = Number(el.value.trim()); });
    const rates = {};
    $('setBody').querySelectorAll('[data-rate]').forEach((el) => {
      const y = $('setBody').querySelector(`[data-ry="${el.dataset.rate}"]`).value.trim();
      if (y) rates[y] = el.value.trim();
    });
    if ($('setBody').querySelector('[data-rate]') || tab === 'calc') draft.calc.rates = rates;
    if (draft.rcar) draft.rcar.rib = C.ribDigits(draft.rcar.rib) || draft.rcar.rib;
  }
  async function saveSettings() {
    collectSettings();
    const errs = validateSettings(draft);
    if (errs.length) { toast(errs[0], true); return; }
    try { await guard(() => writeJson(`${DATA}/settings.json`, draft)); } catch (e) { toast('تعذّر حفظ الإعدادات: ' + e.message, true); return; }
    state.settings = draft; $('dlgSettings').close(); toast('حُفظت الإعدادات.'); render();
  }
  async function importSettings(file) {
    let raw;
    try { raw = JSON.parse(await file.text()); } catch { toast('الملف ليس بصيغة JSON صالحة.', true); return; }
    const errs = validateSettings(raw);
    if (errs.length) { toast('ملف الإعدادات غير صالح: ' + errs[0], true); return; }
    try { await guard(() => writeJson(`${DATA}/settings.json`, raw)); } catch (e) { toast('تعذّر حفظ الإعدادات: ' + e.message, true); return; }
    state.settings = raw; if ($('dlgSettings').open) $('dlgSettings').close();
    toast('استُورد ملف الإعدادات.'); render();
  }
  function exportSettings() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(S(), null, 2)], { type: 'application/json' }));
    a.download = 'Payroll-Settings.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- events ---------- */
  function showView(v) {
    state.view = v;
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    $('viewNew').hidden = v !== 'new'; $('viewWorkers').hidden = v !== 'workers'; $('viewHistory').hidden = v !== 'history';
    render();
  }
  function resetDossier() { state.sel = {}; state.starts = {}; state.number = null; state.last = null; render(); }

  function bind() {
    $('btnTheme').onclick = () => {
      const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = t; try { localStorage.setItem('payroll-theme', t); } catch {}
    };
    $('btnSettings').onclick = openSettings;
    $('nav').onclick = (e) => { const b = e.target.closest('[data-view]'); if (b) showView(b.dataset.view); };
    $('workerMode').onclick = (e) => { const b = e.target.closest('[data-mode]'); if (b) { state.mode = b.dataset.mode; renderWorkerCard(); } };
    $('yPrev').onclick = () => changeYear(-1); $('yNext').onclick = () => changeYear(1);
    $('btnAddWorker').onclick = () => openWorker(null);
    $('showArchived').onchange = renderWorkers;
    $('dwSave').onclick = saveWorkerDialog; $('dwArchive').onclick = toggleArchive;
    $('btnSaveSettings').onclick = saveSettings; $('btnExportSettings').onclick = exportSettings;
    $('btnImportSettings').onclick = () => $('settingsInput').click();
    $('settingsInput').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importSettings(f); };
    $('setTabs').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (!b) return; collectSettings(); tab = b.dataset.tab; renderSettings(); };
    $('setBody').addEventListener('click', (e) => {
      if (e.target.closest('[data-act="addRate"]')) { collectSettings(); const ys = Object.keys(draft.calc.rates).map(Number); const y = String(ys.length ? Math.max(...ys) + 1 : today.getFullYear()); draft.calc.rates[y] = ''; renderSettings(); return; }
      const del = e.target.closest('[data-rdel]'); if (del) { collectSettings(); delete draft.calc.rates[del.dataset.rdel]; renderSettings(); }
    });
    $('histYear').onchange = (e) => { state.histYear = Number(e.target.value); renderHistory(); };
    $('pvSwitch').onclick = (e) => { const b = e.target.closest('[data-pv]'); if (!b) return; $('pvFrame').src = b.dataset.pv; $('pvSwitch').querySelectorAll('button').forEach((x) => x.classList.toggle('primary', x === b)); };
    document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) d.close(); }));
    $('gidBody').onclick = (e) => { const b = e.target.closest('[data-copy]'); if (b) copyText(b); };

    document.body.addEventListener('click', async (e) => {
      const t = e.target;
      const act = t.closest('[data-act]')?.dataset.act;
      if (act === 'pick') return pickFolder();
      if (act === 'reconnect') return reconnect();
      if (act === 'import') return $('settingsInput').click();
      if (act === 'example') { try { await guard(() => writeJson(`${DATA}/settings.json`, EXAMPLE_SETTINGS)); state.settings = JSON.parse(JSON.stringify(EXAMPLE_SETTINGS)); render(); toast('بدأت بإعدادات نموذجية. عدّلها من «الإعدادات».'); } catch (err) { toast(err.message, true); } return; }
      if (act === 'settings') return openSettings();
      if (act === 'newDossier') return resetDossier();
      const edit = t.closest('[data-edit]'); if (edit) { e.stopPropagation(); return openWorker(edit.dataset.edit); }
      const wc = t.closest('[data-worker]');
      if (wc) { if (state.view === 'workers') return openWorker(wc.dataset.worker); if (!state.last || state.workerId !== wc.dataset.worker) { state.last = null; selectWorker(wc.dataset.worker); } return; }
      if (t.id === 'nwSave') return saveNewWorker();
      if (t.id === 'btnGenerate') return generate();
      const pv = t.closest('[data-preview]'); if (pv) return preview(pv.dataset.preview);
      const gd = t.closest('[data-gid]'); if (gd) return gidDialog(gd.dataset.gid);
      const rs = t.closest('[data-resave]'); if (rs) return resave(rs.dataset.resave);
      const cn = t.closest('[data-cancel]'); if (cn) return cancelDossier(cn.dataset.cancel);
      const tile = t.closest('.mtile[data-month]');
      if (tile && !t.closest('.days')) {
        if (state.last) state.last = null;
        const m = Number(tile.dataset.month);
        if (m in state.sel) delete state.sel[m]; else state.sel[m] = '';
        renderMonths(); renderLetter(); renderReview();
        if (m in state.sel) $('mgrid').querySelector(`[data-days="${m}"]`)?.focus();
      }
    });
    document.body.addEventListener('keydown', (e) => {
      const tile = e.target.closest?.('.mtile[data-month]');
      if (tile && e.target === tile && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tile.click(); }
    });
    document.body.addEventListener('input', (e) => {
      const t = e.target;
      if (t.dataset.days) {
        state.sel[t.dataset.days] = t.value.trim();
        const v = Number(t.value); t.classList.toggle('bad', t.value !== '' && !(Number.isInteger(v) && v >= 1 && v <= S().calc.maxDays));
        renderReview();
      } else if (t.dataset.start) { state.starts[t.dataset.start] = t.value; renderReview(); }
      else if (t.id === 'inNumber') { state.number = t.value === '' ? '' : Number(t.value); renderReview(); }
    });
    document.body.addEventListener('change', (e) => { if (e.target.id === 'inNumber') renderLetter(); });
  }
  function changeYear(dir) {
    if (Object.keys(state.sel).length) toast('الملف الواحد يخص سنة مالية واحدة؛ أُلغي اختيار الأشهر.');
    state.year += dir; state.sel = {}; state.starts = {}; state.last = null;
    state.number = null; render();
  }

  async function init() {
    try { const n = localStorage.getItem('payroll-brand'); if (n) $('brandName').textContent = n; } catch {}
    bind();
    if (FSA) {
      try {
        const h = await idb.get('dir');
        if (h) {
          state.dir = h; state.dirName = h.name;
          state.perm = await h.queryPermission({ mode: 'readwrite' });
          if (state.perm === 'granted') await loadFromFolder();
        }
      } catch (e) { console.warn(e); }
    }
    render();
  }
  init();
  return { state, render, load: loadFromFolder, selectWorker };
})();
