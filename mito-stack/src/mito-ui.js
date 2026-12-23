/* ===== Митобустеры: интерфейс ===== */
'use strict';
const $m = s => document.querySelector(s);
const mEsc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const mSev = (k, t, title) => `<span class="sev ${k}"${title ? ` title="${mEsc(title)}"` : ''}>${mEsc(t)}</span>`;
const ZONE_SEV = { below: 'mod', sub: 'minor', prof: 'ok', ther: 'minor', ul: 'crit', over: 'crit' };
const STATE_K = { active: 'act', norm: 'norm', skipped: 'skip', unknown: 'unk' };
const STATE_T = { active: 'участвует в подборе', norm: 'норма', skipped: 'в Excel нет молекул для этой зоны', unknown: 'не распознан — выберите зону' };
const TREND_K = { better: 'ok', worse: 'crit', same: 'minor', changed: 'mod', na: 'minor' };
const FORM_SHORT = { СЛ: 'Капли сублингв.', КП: 'Капсулы', ТР: 'Троше', ГМ: 'Гамми' };
const IND_SHORT = { phag: 'Фагоцитоз', nst: 'НСТ-тест', os: 'Оксидативный стресс', ca: 'Кальциевый стресс', prot: 'Белковый обмен', mito: 'Митохондр. активность', nadh: 'НАДН',
  c1: 'Комплекс I', c2: 'Комплекс II', c3: 'Комплекс III', c4: 'Комплекс IV', c5: 'Комплекс V', memb: 'Мембрана', stress: 'Реакция на стресс', nonmito: 'Немитохондр. дыхание' };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const MS = { open: null, parsed: null, prev: null, cond: [], choice: {}, add: [], remove: [], form: {}, amt: {}, slot: {}, times: {}, unlim: false, weeks: MITO_CFG.stage1Default, start: iso(new Date()) };
let MLAST = null;

/* ---------- pdf.js: библиотека и воркер встроены в страницу ---------- */
function mitoPdfLib() {
  const L = window.pdfjsLib;
  if (!L) throw new Error('pdf.js не загружен');
  return L;
}
async function mitoReadPdf(file) {
  const lines = await extractLines(new Uint8Array(await file.arrayBuffer()), mitoPdfLib());
  return parseReport(lines, MITO_RULES); // строки отчёта дальше не хранятся
}
function mitoSetReport(p, followup) {
  p.manual = {};
  if (followup && MS.parsed) MS.prev = MS.parsed; else { MS.prev = null; MS.add = []; MS.remove = []; }
  MS.parsed = p; render();
}
async function onPdf(input, followup) {
  const f = input.files && input.files[0]; if (!f) return;
  $m('#out').innerHTML = '<div class="card muted">Читаю отчёт…</div>';
  try { mitoSetReport(await mitoReadPdf(f), followup); }
  catch (e) { $m('#out').innerHTML = `<div class="card err">Не удалось прочитать PDF: ${mEsc(e.message)}</div>`; }
  input.value = '';
}

/* ---------- Расчёт ---------- */
function compute() {
  const st = mitoStack(MS.parsed, { cond: MS.cond, choice: MS.choice, add: MS.add, remove: MS.remove, followup: !!MS.prev });
  const po = { form: MS.form, amt: MS.amt, slot: MS.slot, times: MS.times, unlim: MS.unlim };
  return { st, pk1: mitoPack(st.stage1, po), pk2: st.stage2.length ? mitoPack(st.stage2, po) : null };
}
const controlDate = () => { const d = new Date(MS.start + 'T00:00:00'); if (isNaN(d)) return ''; d.setDate(d.getDate() + MS.weeks * 7); return mitoFmtDate(d); };

/* ---------- Анализ: компактная сетка показателей ---------- */
function renderAnalysis() {
  const p = MS.parsed;
  $m('#anBox').hidden = !p; $m('#upl2').hidden = !p;
  $m('#variant').disabled = !p;
  if (!p) { $m('#an').innerHTML = ''; return; }
  $m('#variant').value = p.variantSel || p.variant;
  $m('#anDate').textContent = [mitoVariant(p.variantSel || p.variant).n, p.date, MS.prev ? `повторный, предыдущий ${MS.prev.date || '—'}` : ''].filter(Boolean).join(' · ');
  const dyn = MS.prev ? Object.fromEntries(mitoDynamics(MS.prev, p).map(d => [d.id, d])) : null;
  const zs = mitoZones(p), num = zs.filter(z => z.numeric), cpx = zs.filter(z => !z.numeric);
  const trend = d => d && d.trend !== 'same' ? mSev(TREND_K[d.trend], TREND_N[d.trend], d.from ? 'было: ' + d.from + (d.v0 != null ? ` (${fmt(d.v0, 1)}${d.u0 === 'Ед' ? ' Ед' : ' %'})` : '') : '') : '';
  // показатели 1–7 — как в бланке: шкала с референсными диапазонами и значение на ней
  const scales = num.map((z, i) => {
    const ind = MITO_IND[z.id], zones = ind.zones.filter(x => x.range), lo = zones[0].range[0], hi = zones[zones.length - 1].range[1], d = dyn && dyn[z.id];
    // цвет зоны — как на шкале бланка MITOLAB; если для показателя цветов нет, по смыслу зоны
    const healthy = MITO_CFG.healthyZones[z.id], severe = MITO_CFG.severeZones[z.id] || [], pal = MITO_CFG.scaleZones[z.id] || '';
    const tone = (x, k) => pal[k] || (x.k === healthy ? 'g' : severe.includes(x.k) ? 'r' : 'a');
    const pct = z.unit !== 'Ед' && z.v != null, pv = pct && d && d.v0 != null && d.u0 !== 'Ед' && d.v0 !== z.v ? d.v0 : null;
    // значение ставится внутри своего диапазона: сегменты не уже подписи, метка остаётся точной
    const segs = zones.map((x, k) => {
      const end = k + 1 < zones.length ? zones[k + 1].range[0] : hi, w = end - x.range[0];
      const at = v => v != null && v >= x.range[0] && (v < end || (k === zones.length - 1 && v <= hi)) ? Math.max(4, Math.min(96, (v - x.range[0]) / w * 100)) : null;
      const b = pct ? at(z.v) : null, g = at(pv);
      // как на бланке: подпись диапазона над полосой, полоса закрашена целиком, значение — «пузырёк» над своей зоной
      return `<div class="sw${x.k === z.zone ? ' cur' : ''}" style="flex:${w} 1 54px">
        <span class="slab">${mEsc(x.label)} %</span>
        ${g != null ? `<span class="ghost" style="left:${g}%" title="было ${fmt(pv, 1)} %"></span>` : ''}${b != null ? `<span class="bub" style="left:${b}%">${fmt(z.v, 1)} %</span>` : ''}
        <button type="button" class="seg ${tone(x, k)}" data-seg="${z.id}" data-k="${x.k}" aria-pressed="${x.k === z.zone}" title="${mEsc(z.n)}: ${mEsc(x.label)} %" aria-label="${mEsc(z.n)}: ${mEsc(x.label)} %"></button></div>`;
    }).join('');
    const zz = z.zone && ind.zones.find(x => x.k === z.zone), res = zz ? (zz.interp.match(/^[^.]*\.?/) || [''])[0] : '';
    return `<div class="ind ${STATE_K[z.state]}"><div class="ih"><b>${i + 1}. ${mEsc(z.n)}</b>${!pct && z.v != null ? ` <span class="mono">${fmt(z.v, 1)} ${mEsc(z.unit || '')}</span>` : ''} ${trend(d)}</div>
      <div class="segs">${segs}</div>
      ${res ? `<div class="res">${mEsc(res)}</div>` : z.state === 'unknown' ? '<div class="res c-crit">Выберите зону на шкале</div>' : ''}</div>`;
  }).join('');
  // комплексы и пробы — компактно
  const cells = cpx.map(z => {
    const ind = MITO_IND[z.id], d = dyn && dyn[z.id];
    const opts = `<option value="">—</option>` + ind.zones.map(x => `<option value="${x.k}"${x.k === z.zone ? ' selected' : ''}>${mEsc(x.label)}</option>`).join('');
    return `<div class="zc ${STATE_K[z.state]}" title="${mEsc(z.n + ': ' + STATE_T[z.state])}">
      <div class="zh"><span class="zn">${mEsc(IND_SHORT[z.id] || z.n)}</span><span class="zv mono">${mEsc(z.shift || '')}</span></div>
      <select class="zsel" data-zone="${z.id}" aria-label="Зона: ${mEsc(z.n)}">${opts}</select>${trend(d)}</div>`;
  }).join('');
  $m('#an').innerHTML = `<div class="inds">${scales}</div>${cells ? `<div class="sub2">Комплексы и пробы</div><div class="zgrid">${cells}</div>` : ''}`;
}

/* ---------- Стек ---------- */
function molCell(r) {
  let h = `<div class="mn" title="Балл ${fmt(r.score, 1)}: сумма весов зон, где рекомендовано">${mEsc(r.label)}</div>`;
  if (r.kind === 'group') h += `<select class="gsel" data-choice="${r.group}" aria-label="Позиция группы ${mEsc(r.label)}">${mitoGroupMembers(r.group).map(n => `<option${n === r.n ? ' selected' : ''}>${mEsc(n)}</option>`).join('')}</select>`;
  return h;
}
const rmBtn = key => `<button class="x" data-rm="${mEsc(key)}" type="button" title="Убрать из стека" aria-label="Убрать">×</button>`;
// строка состава: молекула и доза; форма, приём и позиция группы — по клику на название
function molRow(x, amt) {
  const r = x.r, open = MS.open === x.n, rng = `суб ${fmt(x.d.sub, 3)} · проф ${fmt(x.d.prof, 3)} · тер ${fmt(x.d.ther, 3)} · макс ${fmt(x.d.max, 3)} ${x.unit}` + (x.d.ul != null ? ` · UL ${fmt(x.d.ul, 3)}` : '');
  const sel = (attr, opts, cur) => `<select data-${attr}="${mEsc(x.n)}">${opts.map(([v, n]) => `<option value="${mEsc(v)}"${v === cur ? ' selected' : ''}>${mEsc(n)}</option>`).join('')}</select>`;
  const edit = !open ? '' : `<div class="redit">
    ${r.kind === 'group' ? sel('choice-' + r.group, mitoGroupMembers(r.group).map(n => [n, n]), x.n) : ''}
    ${sel('form', x.forms.map(f => [f.code, FORM_SHORT[f.code] || f.n]), x.form)}
    ${sel('slot', MITO_SLOTS.map(s => [s, MITO_SLOT_N[s]]), x.times === 2 ? 'morning' : x.slots[0])}
    ${sel('times', [['1', '1 раз'], ['2', '2 раза']], String(x.times))}</div>`;
  return `<div class="r${open ? ' open' : ''}">
    <button class="rn" type="button" data-open="${mEsc(x.n)}" aria-expanded="${open}">${mEsc(r.label)}${r.kind === 'group' ? ` <i class="pos">${mEsc(x.n)}</i>` : ''}</button>
    <span class="d" title="${mEsc(rng)}"><input type="number" min="0" step="any" value="${+amt.toFixed(3)}" data-amt="${mEsc(x.n + '|' + x.form)}" data-times="${x.times}" aria-label="Доза ${mEsc(x.n)}"><span class="u">${mEsc(x.unit)}</span>${x.zone && x.zone !== 'prof' ? `<i class="z">${mEsc(x.zoneN)}</i>` : ''}</span>
    ${rmBtn(r.key)}${edit}
    ${x.notes.filter(n => /^(ограничено|выше максимума|выше верхнего)/.test(n)).map(n => `<div class="rw">${mEsc(n)}</div>`).join('')}</div>`;
}
// этап: заказы аптеке, в каждом — состав; форма, приём и итог стоят в заголовке заказа
function stageHtml(pk) {
  if (!pk.list.length) return '<p class="muted">Нет молекул.</p>';
  const byN = new Map(pk.list.map(x => [x.n, x]));
  const body = pk.products.map(p => {
    const tot = p.code === 'КП' ? `${p.units} капс. · ${fmt(p.mg, 0)} мг` : p.ml ? `≈ ${p.units} кап.` : `1 ${mEsc(p.unitN)}`;
    const sub = [MITO_SLOT_N[p.slot].toLowerCase(), p.food !== 'any' ? MITO_FOOD_N[p.food] : ''].filter(Boolean).join(', ');
    return `<div class="g"><div class="gh"><span class="no">${p.no}</span><b>${mEsc(FORM_SHORT[p.code] || p.n)}</b><span class="m">${mEsc(sub)}</span><span class="t">${tot}</span></div>
      ${p.items.map(it => molRow(byN.get(it.it.n), it.amt)).join('')}
      ${p.warn.map(w => `<div class="rw">${mEsc(w)}</div>`).join('')}</div>`;
  }).join('');
  return `<div class="gs">${body}</div>`;
}

const card = (h, body, cls = '') => `<div class="card ${cls}"><div class="card-h"><h2>${h}</h2></div>${body}</div>`;
function combosHtml(c) {
  if (!c.inStack.length) return '';
  const P = {}; // по парам: «A + B — типы синергии»
  c.inStack.forEach(g => g.pairs.forEach(p => { const k = p.a + ' + ' + p.b; (P[k] = P[k] || []).push(g.type.toLowerCase()); }));
  return `<div class="alist">${Object.entries(P).sort((a, b) => b[1].length - a[1].length).map(([k, ts]) => `<div class="arow"><div><b>${mEsc(k)}</b><div class="small c-ok">${mEsc(ts.join(', '))}</div></div></div>`).join('')}</div>`;
}
const optRow = o => `<div class="arow"><div><b>${mEsc(o.row.label)}</b>${o.row.kind === 'group' ? ` <span class="muted small">${mEsc(o.row.n)}</span>` : ''}
    ${o.syn.length ? `<div class="small c-ok">${o.syn.map(x => mEsc(`+ ${x.with}: ${x.types.join(', ').toLowerCase()}`)).join('<br>')}</div>` : ''}</div>
    <button class="btn sm" data-add="${mEsc(o.row.key)}" type="button" title="Добавить в стек">+</button></div>`;
function optionsHtml(c) {
  if (!c.options.length) return '';
  // сначала то, что подходит по анализу, затем остальной каталог бустеров — он один для любой комплектации
  const main = c.options.filter(o => o.row.sec !== 'rest'), rest = c.options.filter(o => o.row.sec === 'rest');
  return `${main.length ? `<div class="alist">${main.map(optRow).join('')}</div>` : ''}
    ${rest.length ? `<details class="zl more"><summary>остальные бустеры каталога: ${rest.length}</summary><div class="alist">${rest.map(optRow).join('')}</div></details>` : ''}`;
}

function render() {
  renderAnalysis();
  const out = $m('#out');
  if (!MS.parsed) { out.innerHTML = `<div class="card verdict"><div class="v-title"><span class="big" style="color:var(--text)">Загрузите отчёт MITOLAB</span></div><div class="v-desc">PDF любой комплектации: MITO Light, Standart, Pro или Max.</div></div>`; MLAST = null; return; }
  const { st, pk1, pk2 } = MLAST = compute();
  const ctl = controlDate();
  const title = st.followup === 'activate' ? ['ok', 'Этап 2 — энергетическая активация'] : st.followup === 'continue' ? ['mod', 'Продолжение 1-го этапа']
    : st.stabilization ? ['mod', 'Этап 1 — стабилизация'] : ['ok', 'Этап 1'];
  const cb = mitoCombos(st, MS.cond);
  const s2row = x => `<div class="arow"><div><b>${mEsc(x.r.label)}</b>${x.r.kind === 'group' ? ` <span class="muted small">${mEsc(x.n)}</span>` : ''} — ${mEsc((FORM_SHORT[x.form] || x.formN).toLowerCase())}, ${fmt(x.amt, 3)} ${mEsc(x.unit)}
    ${x.r.afterStab ? `<div class="muted small">${mEsc([...new Set(x.r.afterStab.map(s => s.split(':')[0]))].join(', '))}</div>` : ''}</div>${rmBtn(x.r.key)}</div>`;
  const s2 = pk2 ? pk2.list : [], act = s2.filter(x => !x.r.afterStab), later = s2.filter(x => x.r.afterStab);
  const stage2 = st.stage2.length ? `${act.length ? `<div class="alist">${act.map(s2row).join('')}</div>` : ''}
    ${later.length ? `<details class="zl more"><summary>разрешаются после стабилизации: ${later.length}</summary><div class="alist">${later.map(s2row).join('')}</div></details>` : ''}` : '';
  const combos = combosHtml(cb), opts = optionsHtml(cb);
  const poly = `${pk1.poly.mols} молекул · ${pk1.poly.products} ${pk1.poly.products === 1 ? 'заказ' : pk1.poly.products < 5 ? 'заказа' : 'заказов'} · ${pk1.poly.intakes} ${pk1.poly.intakes === 1 ? 'приём' : 'приёма'} в день`;
  out.innerHTML = `
  <div class="card stage"><div class="card-h"><h2 class="st-${title[0]}">${mEsc(title[1])}</h2>
    <div class="acts"><button class="btn primary" id="copyBtn" type="button">Копировать заказ</button><button class="btn" id="sendBtn" type="button">Отправить в конструктор заказов</button></div></div>
    <div class="sum">${poly}${ctl ? ` · контроль ${mEsc(ctl)}` : ''}</div>${stageHtml(pk1)}</div>
  <div class="grid2">
    ${combos ? card('Удачные сочетания', combos) : ''}
    ${opts ? card('Варианты дополнения', opts) : ''}
  </div>
  ${stage2 ? card(`Этап 2${ctl ? ' — после контроля ' + mEsc(ctl) : ''}`, stage2) : ''}`;
}

/* ---------- Пациент, параметры, «О методе» ---------- */
function renderConds() {
  $m('#conds').innerHTML = CONDITIONS.map(c => `<button class="cchip" type="button" data-cond="${c.k}" aria-pressed="${MS.cond.includes(c.k)}">${mEsc(c.n)}</button>`).join('');
  $m('#condN').textContent = MS.cond.length ? `· отмечено ${MS.cond.length}` : '';
}
function orderText() {
  if (!MLAST) return '';
  return mitoOrderText(MLAST.st, MLAST.pk1, { weeks: MS.weeks, control: controlDate(), unlim: MS.unlim, prevDate: MS.prev ? MS.prev.date : null, variant: mitoVariant(MS.parsed.variantSel || MS.parsed.variant).n });
}
// конструктор заказов сайта подключится позже: window.niOrderConstructor(payload), если он есть на странице;
// иначе заказ передаётся окну сайта (postMessage, если страница встроена), событием «ni-order» и черновиком в localStorage
function mitoSendOrder() {
  if (!MLAST) return;
  const v = mitoVariant(MS.parsed.variantSel || MS.parsed.variant).n;
  const payload = mitoOrderPayload(MLAST.st, MLAST.pk1, { weeks: MS.weeks, control: controlDate(), unlim: MS.unlim, variant: v });
  window.NI_ORDER = payload;
  try { localStorage.setItem('ni_order_draft', JSON.stringify(payload)); } catch (e) {}
  document.dispatchEvent(new CustomEvent('ni-order', { detail: payload }));
  if (typeof window.niOrderConstructor === 'function') { window.niOrderConstructor(payload); return mitoToast('Отправлено в конструктор заказов'); }
  if (window.parent && window.parent !== window) { window.parent.postMessage({ type: 'ni-order', payload }, '*'); }
  mitoToast(`Заказ подготовлен для конструктора, форм: ${payload.orders.length}`);
}
function mitoCopy(t) {
  const done = () => mitoToast('Заказ скопирован');
  const fb = () => { const ta = document.createElement('textarea'); ta.value = t; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { mitoToast('Не удалось скопировать'); } ta.remove(); };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(done, fb); else fb();
}
function mitoToast(t) { const d = document.createElement('div'); d.className = 'toast'; d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 1800); }
function mitoInit() {
  $m('#weeks').innerHTML = MITO_CFG.stage1Weeks.map(w => `<option value="${w}"${w === MS.weeks ? ' selected' : ''}>${w} нед.</option>`).join('');
  $m('#variant').innerHTML = MITO_CFG.variants.map(v => `<option value="${v.id}">${mEsc(v.n)}</option>`).join('');
  $m('#start').value = MS.start;
  $m('#pdf1').addEventListener('change', e => onPdf(e.target, false));
  $m('#pdf2').addEventListener('change', e => onPdf(e.target, true));
  $m('#demoBtn').addEventListener('click', () => mitoSetReport(parseReport(JSON.parse($m('#demo').textContent), MITO_RULES), false));
  $m('#variant').addEventListener('change', e => { if (!MS.parsed) return; MS.parsed.variantSel = e.target.value === MS.parsed.variant ? null : e.target.value; render(); });
  $m('#weeks').addEventListener('change', e => { MS.weeks = +e.target.value; render(); });
  $m('#start').addEventListener('change', e => { MS.start = e.target.value; render(); });
  $m('#unlim').addEventListener('change', e => { MS.unlim = e.target.checked; render(); });
  $m('#conds').addEventListener('click', e => { const b = e.target.closest('[data-cond]'); if (!b) return; const k = b.dataset.cond; MS.cond = MS.cond.includes(k) ? MS.cond.filter(x => x !== k) : MS.cond.concat(k); renderConds(); render(); });
  $m('#an').addEventListener('click', e => { // зона на шкале: выбор врача; повторный выбор зоны по значению — сброс
    const b = e.target.closest('[data-seg]'); if (!b) return; const id = b.dataset.seg, k = b.dataset.k, auto = MS.parsed.values[id] && MS.parsed.values[id].zone;
    if (k === auto || MS.parsed.manual[id] === k) delete MS.parsed.manual[id]; else MS.parsed.manual[id] = k; render();
  });
  $m('#an').addEventListener('change', e => { const s = e.target.closest('[data-zone]'); if (!s) return; const id = s.dataset.zone; if (s.value) MS.parsed.manual[id] = s.value; else delete MS.parsed.manual[id]; render(); });
  const out = $m('#out');
  out.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('#copyBtn')) return mitoCopy(orderText());
    if (t.closest('#sendBtn')) return mitoSendOrder();
    const op = t.closest('[data-open]');
    if (op) { MS.open = MS.open === op.dataset.open ? null : op.dataset.open; return render(); }
    const rm = t.closest('[data-rm]'), ad = t.closest('[data-add]');
    if (rm) { const k = rm.dataset.rm; MS.add = MS.add.filter(x => x !== k); if (!MS.remove.includes(k)) MS.remove.push(k); render(); }
    if (ad) { const k = ad.dataset.add; MS.remove = MS.remove.filter(x => x !== k); if (!MS.add.includes(k)) MS.add.push(k); render(); }
  });
  out.addEventListener('change', e => {
    const t = e.target, d = t.dataset;
    const ch = Object.keys(d).find(k => k.startsWith('choice-'));
    if (ch) MS.choice[ch.slice(7)] = t.value;
    else if (d.choice) MS.choice[d.choice] = t.value;
    else if (d.form) MS.form[d.form] = t.value;
    else if (d.amt) MS.amt[d.amt] = +t.value > 0 ? +t.value * (+t.dataset.times || 1) : null; // в строке — доза на приём
    else if (d.slot) MS.slot[d.slot] = t.value;
    else if (d.times) MS.times[d.times] = +t.value;
    else return;
    render();
  });
  renderConds(); render();
}
mitoInit();
