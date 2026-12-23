/* ===== МИТОпаспорт: дозы, формы и приёмы (ТЗ, п. 9–10) =====
 * Каждый «заказ» — одна форма аптеки (капли, капсулы, троше…) на один приём; доза в каталоге суточная.
 * Капсулы одного приёма — одна смесь: число капсул = ⌈масса активных веществ / 700 мг⌉, не больше 2. */
'use strict';
const MITO_ORAL = ['СЛ', 'КП', 'ТР', 'ГМ'];
const MITO_FORM_SHORT = { СЛ: 'в каплях', КП: 'в капсулах', ТР: 'в троше', ГМ: 'в гамми' };
const MITO_RATING_ORD = ['best', 'ok', 'limit', 'no', 'na']; // порядок пригодности формы
const MITO_SLOT_N = { morning: 'Утро', day: 'День', evening: 'Вечер' };
const MITO_SLOTS = ['morning', 'day', 'evening'];
const MITO_FOOD_N = { empty: 'натощак', food: 'во время еды', any: 'независимо от еды' };

const MITO_RATING_CACHE = new Map();
function mitoFormRatings(n) { // оценка форм аптеки для одного вещества: best / ok / limit / no
  if (MITO_RATING_CACHE.has(n)) return MITO_RATING_CACHE.get(n);
  const r = {}, F = siteFormsFor([{ n, amt: 0 }], null);
  if (F) F.rows.forEach(x => { r[x.f] = { rating: x.rating, reason: x.reasons[0] || '' }; });
  MITO_RATING_CACHE.set(n, r); return r;
}
const mitoRated = (it, code, ok) => !!(siteDose(it.n, code) && it.ratings[code] && ok.includes(it.ratings[code].rating));

// выбор формы: СЛ, если «предпочтительно» или «можно»; иначе капсулы; иначе троше (порядок — настройка)
function mitoChooseForm(it, cfg) {
  const fresh = c => !it.tried.has(c);
  const [first, ...rest] = cfg.formOrder;
  if (fresh(first) && mitoRated(it, first, ['best', 'ok'])) return first;
  for (const c of rest) if (fresh(c) && mitoRated(it, c, ['best', 'ok', 'limit'])) return c;
  for (const c of MITO_ORAL) if (fresh(c) && mitoRated(it, c, ['best', 'ok', 'limit'])) return c;
  for (const c of MITO_ORAL) if (fresh(c) && siteDose(it.n, c)) return c;
  return null;
}

// доза по умолчанию: профилактическая; «низкие дозы» — субклиническая; запрет высоких доз — потолок
function mitoDefaultAmt(r, d) {
  let a = r.dose === 'sub' ? d.sub : defDose(d); // defDose — профилактическая, но не выше UL
  if (r.cap) a = Math.min(a, d[r.cap]);
  return a;
}

/* rows — строки этапа из mitoStack; opts: form {n: код}, amt {'n|код': доза}, slot {n: слот}, times {n: 1|2}, unlim */
function mitoPack(rows, opts = {}) {
  const cfg = opts.cfg || MITO_CFG, pinF = opts.form || {}, amtO = opts.amt || {}, slotO = opts.slot || {}, timesO = opts.times || {}, unlim = !!opts.unlim;
  const evicted = [], warnings = [];
  let items = rows.map(r => {
    const m = BY[sid(r.n)], tm = timing(m);
    const base = r.time === 'evening' ? 'evening' : tm.slot === 'any' ? null : tm.slot; // время из правил Excel важнее
    const it = { r, n: r.n, id: m.id, score: r.score, ratings: mitoFormRatings(r.n), tried: new Set(), moves: 0, part: 1, food: tm.food,
      times: timesO[r.n] === 2 ? 2 : 1, slotFixed: !!(slotO[r.n] || base), slot: slotO[r.n] || base || 'morning', notes: [] };
    it.pinned = !!(pinF[r.n] && siteDose(r.n, pinF[r.n]));
    it.form = it.pinned ? pinF[r.n] : mitoChooseForm(it, cfg);
    if (!it.form) { evicted.push({ key: r.key, label: r.label, why: 'нет пероральной формы в каталоге аптеки' }); return null; }
    return it;
  }).filter(Boolean);

  const dose = it => {
    const d = siteDose(it.n, it.form), lim = unlim ? d.max * 2 : d.max;
    let amt = amtO[it.n + '|' + it.form] != null ? +amtO[it.n + '|' + it.form] : mitoDefaultAmt(it.r, d);
    const notes = [];
    if (!(amt > 0)) amt = mitoDefaultAmt(it.r, d);
    if (amt > lim) { amt = lim; notes.push(unlim ? 'ограничено удвоенным максимумом' : 'ограничено максимальной дозой'); }
    if (amt > d.max) notes.push('выше максимума — требуется консультация фармацевта');
    if (it.r.cap && amt > d[it.r.cap] * 1.0001) notes.push(`по правилам врача — не выше ${ZONES[it.r.cap]} дозы`);
    if (d.ul != null && amt > d.ul) notes.push(`выше верхнего допустимого уровня (UL ${fmt(d.ul, 3)} ${UNIT_N[d.u] || d.u}) — только по показаниям`);
    return { d, amt, unit: UNIT_N[d.u] || d.u, zone: zoneOf(amt, d), zoneN: zoneName(zoneOf(amt, d), it.n), notes };
  };
  const slotsOf = it => it.times === 2 ? ['morning', 'evening'] : [it.slot];
  const perMg = (it, amt) => { const ei = engineItems([{ n: it.n, amt }], it.form)[0]; return ei ? toMg(ei, engineFor(it.form).form, Object.assign({}, FORM_DEFAULTS[engineFor(it.form).form] || {}, engineFor(it.form).P)) : 0; };

  function build() {
    const P = new Map(), ds = new Map(items.map(it => [it, dose(it)]));
    const put = (it, slot, food) => {
      const k0 = `${it.form}|${slot}|`, sfx = `|${it.part}`;
      let key = k0 + (food || 'any') + sfx;
      if (!food) { const ex = [...P.keys()].find(k => k.startsWith(k0) && k.endsWith(sfx)); if (ex) key = ex; }
      else if (P.has(k0 + 'any' + sfx)) { const pr = P.get(k0 + 'any' + sfx); P.delete(k0 + 'any' + sfx); pr.food = food; P.set(key, pr); }
      if (!P.has(key)) P.set(key, { code: it.form, slot, food: food || 'any', part: it.part, items: [] });
      const D = ds.get(it), amt = D.amt / it.times;
      P.get(key).items.push({ it, amt, mg: perMg(it, amt) });
    };
    [true, false].forEach(withFood => items.forEach(it => { if (!!it.food === withFood) slotsOf(it).forEach(s => put(it, s, it.food)); }));
    return { P: [...P.values()], ds };
  }
  const flexible = it => !it.slotFixed && it.times === 1 && it.moves < 4;
  const otherSlot = s => s === 'evening' ? 'morning' : 'evening';
  const moveForm = (it, why) => {
    if (it.pinned || it.moves >= 4) return false;
    it.tried.add(it.form); const f = mitoChooseForm(it, cfg);
    if (!f) return false;
    it.notes = [`${MITO_FORM_SHORT[f]}: ${why}`]; it.form = f; it.part = 1; it.moves++; return true;
  };
  const evict = (it, why) => { items = items.filter(x => x !== it); evicted.push({ key: it.r.key, label: it.r.label, why }); return true; };
  const lower = (a, b) => (a.it.pinned && !b.it.pinned) ? b : (b.it.pinned && !a.it.pinned) ? a : (a.it.score <= b.it.score ? a : b);

  function step(P) {
    for (const pr of P) {
      // 1. конфликт пары (таблица аптеки, химия в форме, фармакология) — развести
      for (let i = 0; i < pr.items.length; i++) for (let j = i + 1; j < pr.items.length; j++) {
        const a = pr.items[i], b = pr.items[j];
        const st = pairStatus(a.it.n, b.it.n, pr.code); if (st.lvl < 3) continue;
        const v = lower(a, b), keep = v === a ? b : a, it = v.it;
        const why = `конфликт с «${keep.it.r.label}»: ${st.why.filter(w => w.l >= 3).map(w => w.t)[0] || 'несовместимо'}`;
        const pharm = st.why.some(w => w.l >= 3 && !/^(в этой форме|таблица аптеки)/.test(w.t));
        if (pharm) { // фармакологический конфликт — только разные приёмы
          if (flexible(it)) { it.slot = otherSlot(it.slot); it.moves++; it.notes = ['другой приём: ' + why]; return true; }
          if (flexible(keep.it)) { keep.it.slot = otherSlot(keep.it.slot); keep.it.moves++; keep.it.notes = [`другой приём: конфликт с «${it.r.label}»`]; return true; }
          return evict(it, why + '; развести по приёмам нельзя — оставлено вещество с большим баллом');
        }
        if (it.part === 1 && !it.pinned) { it.part = 2; it.moves++; it.notes = ['отдельно: ' + why]; return true; }
        if (moveForm(it, why)) return true;
        return evict(it, why + ' — оставлено вещество с большим баллом');
      }
      // 2. совместимость в форме: находки ≥ 3 — разделить на две формы
      const res = analyzeSiteForm(pr.items.map(x => ({ n: x.it.n, amt: x.amt })), pr.code);
      const bad = res ? formFindings(res).filter(f => f.sev >= 3) : [];
      for (const f of bad) {
        const ids = (f.ids || []).filter(Boolean), inP = pr.items.filter(x => ids.includes(x.it.id));
        if (inP.length >= 2) { const v = inP.reduce(lower); if (v.it.part === 1 && !v.it.pinned) { v.it.part = 2; v.it.moves++; v.it.notes = ['отдельно: ' + reasonOf(f)]; return true; } }
        if (inP.length === 1 && pr.items.length === 1) { if (moveForm(inP[0].it, reasonOf(f))) return true; continue; }
        if (inP.length === 1) { const x = inP[0]; if (x.it.part === 1 && !x.it.pinned) { x.it.part = 2; x.it.moves++; x.it.notes = ['отдельно: ' + reasonOf(f)]; return true; } if (moveForm(x.it, reasonOf(f))) return true; }
        if (!inP.length && pr.items.length > 1 && pr.part === 1) { const x = pr.items.reduce(lower); if (!x.it.pinned && x.it.moves < 4) { x.it.part = 2; x.it.moves++; x.it.notes = ['отдельно: ' + reasonOf(f)]; return true; } }
      }
      // 3. капсулы: ≤ 700 мг в капсуле, ≤ 2 капсул за приём
      if (pr.code === 'КП') {
        const lim = cfg.capsuleMaxMg * cfg.capsulesPerIntake, mg = pr.items.reduce((a, x) => a + x.mg, 0);
        if (mg > lim) {
          const cand = pr.items.filter(x => !x.it.pinned && x.it.moves < 4).sort((a, b) => b.mg - a.mg);
          const sl = cand.find(x => !x.it.tried.has('СЛ') && mitoRated(x.it, 'СЛ', ['best', 'ok', 'limit']));
          if (sl) { sl.it.tried.add('КП'); sl.it.notes = ['в каплях: не помещается в 2 капсулы']; sl.it.form = 'СЛ'; sl.it.part = 1; sl.it.moves++; return true; }
          const other = slot => P.filter(q => q.code === 'КП' && q.slot === slot).reduce((a, q) => a + q.items.reduce((s, x) => s + x.mg, 0), 0);
          const fl = cand.find(x => flexible(x.it) && other(otherSlot(pr.slot)) + x.mg <= lim);
          if (fl) { fl.it.slot = otherSlot(pr.slot); fl.it.moves++; fl.it.notes = ['другой приём: не помещается в 2 капсулы']; return true; }
        }
      }
    }
    return false;
  }
  let B;
  for (let guard = 0; guard < 80; guard++) { B = build(); if (!step(B.P)) break; }

  // итог по заказам
  const products = B.P.map(pr => {
    const mg = pr.items.reduce((a, x) => a + x.mg, 0), o = { code: pr.code, n: SFORM[pr.code].n, slot: pr.slot, food: pr.food, part: pr.part, items: pr.items, mg, warn: [] };
    if (pr.code === 'КП') {
      o.units = Math.max(1, Math.ceil(mg / cfg.capsuleMaxMg)); o.unitN = 'капс.';
      if (o.units > cfg.capsulesPerIntake) o.warn.push(`превышено ${cfg.capsulesPerIntake} капсулы за приём (${o.units} × ${cfg.capsuleMaxMg} мг)`);
    } else if (engineFor(pr.code).form === 'drops') {
      const ei = engineItems(pr.items.map(x => ({ n: x.it.n, amt: x.amt })), pr.code), P = engineP(pr.code, ei);
      o.ml = P.vdose; o.units = Math.round(P.vdose * cfg.dropsPerMl); o.unitN = 'кап.';
    } else { o.units = 1; o.unitN = pr.code === 'ГМ' ? 'мармеладка' : 'троше'; }
    const res = analyzeSiteForm(pr.items.map(x => ({ n: x.it.n, amt: x.amt })), pr.code);
    o.findings = res ? [...new Set(formFindings(res).filter(f => f.sev >= 2).map(reasonOf))] : [];
    if (res && formFindings(res).some(f => f.sev >= 3)) o.warn.push('остались серьёзные замечания совместимости в форме');
    return o;
  }).sort((a, b) => MITO_SLOTS.indexOf(a.slot) - MITO_SLOTS.indexOf(b.slot) || MITO_ORAL.indexOf(a.code) - MITO_ORAL.indexOf(b.code) || a.part - b.part);
  products.forEach((p, i) => { p.no = i + 1; });
  const list = items.map(it => {
    const D = B.ds.get(it);
    return { r: it.r, n: it.n, form: it.form, formN: SFORM[it.form].n, d: D.d, amt: D.amt, unit: D.unit, zone: D.zone, zoneN: D.zoneN, slots: slotsOf(it), times: it.times, food: it.food,
      // формы по пригодности: предпочтительная первой
      pinned: it.pinned, forms: MITO_ORAL.filter(c => siteDose(it.n, c)).map(c => ({ code: c, n: SFORM[c].n, rating: it.ratings[c] ? it.ratings[c].rating : 'na' }))
        .sort((a, b) => MITO_RATING_ORD.indexOf(a.rating) - MITO_RATING_ORD.indexOf(b.rating) || MITO_ORAL.indexOf(a.code) - MITO_ORAL.indexOf(b.code)),
      notes: it.notes.concat(D.notes), prod: products.filter(p => p.items.some(x => x.it === it)).map(p => p.no) };
  });
  products.forEach(p => p.warn.forEach(w => warnings.push(`Заказ ${p.no}: ${w}`)));
  const intakes = new Set(products.map(p => p.slot + '|' + p.food)).size;
  const poly = { mols: list.length, products: products.length, intakes, slots: new Set(products.map(p => p.slot)).size,
    caps: products.filter(p => p.code === 'КП').reduce((a, p) => a + p.units, 0) };
  return { list, products, evicted, warnings, poly };
}

/* ---------- Текст заказа для Nano Identica (без ФИО — только дата анализа) ---------- */
const mitoFmtDate = d => d ? `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}` : '';
function mitoProductText(p) {
  const L = [`ЗАКАЗ ${p.no}: ${p.n}${p.part > 1 ? ' (отдельно)' : ''} — ${MITO_SLOT_N[p.slot].toLowerCase()}, ${MITO_FOOD_N[p.food]}`];
  p.items.forEach((x, k) => { const d = siteDose(x.it.n, p.code); L.push(`  ${k + 1}. ${x.it.n} — ${fmt(x.amt, 3)} ${UNIT_N[d.u] || d.u}/сут (${zoneName(zoneOf(x.amt, d), x.it.n)})`); });
  if (p.code === 'КП') L.push(`  Приём: ${p.units} капс. (масса наполнения ${fmt(p.mg, 0)} мг, ≤ ${MITO_CFG.capsuleMaxMg} мг в капсуле)`);
  else if (p.ml) L.push(`  Приём: ≈ ${p.units} кап. (${fmt(p.ml, 2)} мл)`);
  else L.push(`  Приём: 1 ${p.unitN}`);
  return L.join('\n');
}
function mitoOrderText(st, pk1, opts = {}) {
  const L = [`Митобустеры. Анализ от ${st.date || '—'}${opts.variant ? ` (${opts.variant})` : ''}`];
  if (opts.prevDate) L.push(`Повторный анализ; предыдущий — ${opts.prevDate}`);
  const title = st.followup === 'activate' ? 'Этап 2 — энергетическая активация' : st.followup === 'continue' ? 'Продолжение 1-го этапа (стабилизация не достигнута)' : st.stabilization ? 'Этап 1 — стабилизация' : 'Схема';
  L.push('', `${title}${opts.weeks ? `, ${opts.weeks} нед.` : ''}${opts.control ? ` (контрольный анализ: ${opts.control})` : ''}`);
  pk1.products.forEach(p => L.push(mitoProductText(p)));
  if (opts.unlim) L.push('Ограничение на максимальную дозу снято — требуется консультация фармацевта.');
  if (st.stage2.length) L.push('', 'Этап 2 (после контрольного анализа): ' + st.stage2.map(r => r.n).join(', '));
  return L.join('\n');
}

/* ---------- Передача в конструктор заказов сайта ----------
 * Формат «ni-order» v1: один заказ = одна форма аптеки на один приём; дозы суточные, как в конструкторе.
 * Персональных данных нет — только дата анализа. Подключение конструктора — mitoSendOrder() в mito-ui.js. */
function mitoOrderPayload(st, pk, opts = {}) {
  return {
    type: 'ni-order', version: 1, source: 'mitoboosters',
    analysis: { date: st.date || null, variant: opts.variant || null },
    stage: st.followup === 'activate' ? 2 : 1, weeks: opts.weeks || null, control: opts.control || null, unlim: !!opts.unlim,
    orders: pk.products.map(p => ({
      no: p.no, form: p.code, formName: SFORM[p.code].n, slot: p.slot, food: p.food,
      perIntake: p.code === 'КП' ? { caps: p.units, mg: Math.round(p.mg) } : p.ml ? { drops: p.units, ml: p.ml } : { units: 1 },
      items: p.items.map(x => { const d = siteDose(x.it.n, p.code); return { n: x.it.n, id: x.it.id, amt: +(+x.amt).toFixed(3), unit: d.u, zone: zoneOf(x.amt, d) }; })
    })),
    stage2: st.stage2.map(r => r.n)
  };
}
