/* ===== МИТОпаспорт: сведение правил врача в стек (ТЗ, п. 6–8) =====
 * MITO_RULES — data/mito_rules.json (из Excel врача), MITO_CFG — data/mito_config.json; подставляются при сборке. */
'use strict';
const MITO_RULES = /*MITO_RULES*/null;
const MITO_CFG = /*MITO_CFG*/null;

const MITO_IND = Object.fromEntries(MITO_RULES.indicators.map(i => [i.id, i]));
// состав групп — объединение позиций каталога по всем правилам
const MITO_MEMBERS = {};
MITO_RULES.indicators.forEach(i => i.zones.forEach(z => ['rec', 'caution', 'forbid'].forEach(L => z[L].forEach(it => {
  if (it.group && it.cat) { const s = MITO_MEMBERS[it.group] = MITO_MEMBERS[it.group] || new Set(); it.cat.forEach(n => s.add(n)); }
}))));
const mitoGroupMembers = g => [...(MITO_MEMBERS[g] || [])].filter(n => SITE.mols[n]).sort((a, b) => a.localeCompare(b, 'ru'));
// все митохондриальные бустеры правил врача: набор один для любой комплектации анализа,
// комплектация решает только, какие зоны дают баллы
const MITO_ALL = (() => {
  const s = new Set();
  MITO_RULES.indicators.forEach(i => i.zones.forEach(z => ['rec', 'caution', 'forbid'].forEach(L => z[L].forEach(it => (it.cat || []).forEach(n => { if (SITE.mols[n]) s.add(n); })))));
  return [...s].sort((a, b) => a.localeCompare(b, 'ru'));
})();
// группа, в которую входит позиция каталога (чтобы не предлагать вторую позицию той же мишени)
const MITO_GROUP_OF = (() => {
  const g = {};
  Object.keys(MITO_RULES.groups).forEach(k => mitoGroupMembers(k).forEach(n => { g[n] = k; }));
  return g;
})();

// элемент правила → единицы подбора: группа «одна мишень» — одна единица, иначе — каждая позиция каталога
function mitoUnits(it) {
  if (it.warn) return [];
  if (it.combo) return [{ key: 'combo:' + it.combo.join('+'), kind: 'combo', combo: it.combo }];
  const G = it.group && MITO_RULES.groups[it.group];
  if (!(it.cat && it.cat.length)) return it.outside ? [{ key: 'out:' + it.outside, kind: 'outside', label: it.outside + ' (вне каталога)' }] : [];
  if (G && G.pick === 'one') return [{ key: 'group:' + it.group, kind: 'group', group: it.group, label: G.n }];
  return it.cat.map(n => ({ key: n, kind: 'mol', n, group: it.group || null, label: n }));
}
const zoneLabel = (id, zk) => { const z = MITO_IND[id] && MITO_IND[id].zones.find(z => z.k === zk); return z ? z.label : '—'; };
const comboName = c => c.map(x => MITO_RULES.groups[x] ? MITO_RULES.groups[x].n : x).join(' + ');

// зоны анализа: активные (участвуют в подборе), нормы, пропущенные (нет молекул в Excel)
function mitoZones(parsed, cfg = MITO_CFG) {
  const rows = [], V = mitoVariant(parsed.variantSel || parsed.variant), opt = V.optional || [];
  MITO_RULES.indicators.forEach(ind => {
    if (!V.ind.includes(ind.id) && !(opt.includes(ind.id) && (parsed.complexes[ind.id] || (parsed.manual && parsed.manual[ind.id])))) return; // нет в комплектации
    const zk = parsedZone(parsed, ind.id), z = zk && ind.zones.find(x => x.k === zk);
    const src = parsed.values[ind.id] || parsed.complexes[ind.id] || {};
    const r = { id: ind.id, n: ind.n, numeric: ind.numeric, v: src.v, unit: src.unit || (ind.numeric ? '%' : null), shift: src.shift || null, zone: zk || null, label: z ? z.label : null, manual: !!(parsed.manual && parsed.manual[ind.id]), z };
    if (!z) r.state = 'unknown';
    else if (cfg.normZones[ind.id] === zk) r.state = 'norm';
    else if (z.empty) r.state = 'skipped';
    else r.state = 'active';
    r.w = (cfg.severeZones[ind.id] || []).includes(zk) ? 2 : 1;
    rows.push(r);
  });
  return rows;
}
function mitoNeedStab(parsed, cfg = MITO_CFG) {
  return Object.entries(cfg.needStabilization).filter(([id, zs]) => zs.includes(parsedZone(parsed, id))).map(([id]) => `${MITO_IND[id].n}: ${zoneLabel(id, parsedZone(parsed, id))}`);
}

/* opts: cond — состояния пациента; choice — {группа: позиция}; add / remove — ключи, добавленные / убранные врачом */
function mitoStack(parsed, opts = {}) {
  const cfg = opts.cfg || MITO_CFG, cond = opts.cond || [], choice = opts.choice || {};
  const add = new Set(opts.add || []), add2 = new Set(opts.add2 || []), remove = new Set(opts.remove || []);
  const zones = mitoZones(parsed, cfg), active = zones.filter(z => z.state === 'active');
  const osHigh = ['z2', 'z3'].includes(parsedZone(parsed, 'os'));
  const stabWhy = mitoNeedStab(parsed, cfg);
  const M = new Map(), warns = [];
  const get = u => { if (!M.has(u.key)) M.set(u.key, Object.assign({}, u, { score: 0, rec: [], caution: [], forbid: [], notes: new Set(), stage: 1, dose: null, time: null })); return M.get(u.key); };
  for (const a of active) {
    const src = `${a.n}: ${a.label}`, seen = new Set(); // единица считается в зоне один раз
    for (const it of a.z.rec) {
      if (it.if === 'os_high' && !osHigh) continue;
      for (const u of mitoUnits(it)) {
        const e = get(u); if (it.note) e.notes.add(it.note);
        if (seen.has(e.key)) continue; seen.add(e.key);
        e.score += a.w * (1 + (it.tier === 1 ? cfg.tierBonus : 0)); e.rec.push(src);
        if (it.stage === 2) e.stage = 2; if (it.dose === 'sub') e.dose = 'sub'; if (it.time) e.time = it.time;
      }
    }
    for (const it of a.z.caution) for (const u of mitoUnits(it)) {
      const e = get(u); e.caution.push(src + (it.note ? ` (${it.note})` : ''));
      if (it.stage === 2) e.stage = 2; if (it.dose === 'sub') e.dose = 'sub';
    }
    for (const it of a.z.forbid) {
      if (it.warn) { warns.push({ text: it.warn, src, raw: it.raw }); continue; }
      for (const u of mitoUnits(it)) get(u).forbid.push({ src, high: !!it.high_only, cap: it.high_only ? (it.dose === 'prof' ? 'sub' : 'prof') : null, cond: !!it.cond, note: it.note });
    }
  }
  const out = { date: parsed.date, zones, stabilization: stabWhy.length > 0, stabWhy, warnings: warns, rows: [], excluded: [], combos: [],
    skipped: zones.filter(z => z.state === 'skipped').map(z => `${z.n}: ${z.label}`), unknown: zones.filter(z => z.state === 'unknown').map(z => z.n) };
  const pos = e => e.kind === 'group' ? (mitoGroupMembers(e.group).includes(choice[e.group]) ? choice[e.group] : MITO_RULES.groups[e.group].prefer) : e.n;
  for (const e of M.values()) {
    if (e.kind === 'combo') { if (e.forbid.length) out.combos.push({ key: e.key, combo: e.combo, n: comboName(e.combo), src: e.forbid.map(f => f.src) }); continue; }
    const hard = e.forbid.filter(f => !f.high && !f.cond);
    if (e.kind === 'outside') { if (hard.length) out.excluded.push({ key: e.key, label: e.label, why: hard.map(f => 'запрет: ' + f.src), outside: true }); continue; }
    const n = pos(e); if (!SITE.mols[n]) continue;
    const caps = e.forbid.filter(f => f.cap).map(f => f.cap);
    // пометки Excel: латинские варианты формы («S-Acetyl / Nano-») дублируют выбор позиции, «ночью» — время приёма
    const notes = [...e.notes].filter(n => /[А-Яа-яЁё]/.test(n) && !(e.time === 'evening' && /^ночью$/i.test(n.trim())));
    e.forbid.filter(f => f.cond).forEach(f => notes.push('условный запрет: ' + f.src + (f.note ? ` (${f.note})` : '') + ' — решение за врачом'));
    let score = e.score; if (e.caution.length && e.rec.length) score *= cfg.cautionFactor;
    const row = { key: e.key, kind: e.kind, group: e.group || null, label: e.label, n, score: +score.toFixed(2), stage: e.stage, dose: e.dose || 'prof',
      cap: caps.includes('sub') ? 'sub' : caps.length ? 'prof' : null, time: e.time, from: e.rec, caution: e.caution, notes, flags: [],
      sec: !e.rec.length ? 'caution' : score >= cfg.coreMin ? 'core' : 'extra' };
    // запрет активной зоны снимается после стабилизации: молекула не исключается, а ждёт 2-го этапа
    if (hard.length) { row.stage = 2; row.sec = 'core'; row.afterStab = hard.map(f => f.src); row.dose = e.dose || 'prof'; }
    if (row.stage === 2) row.flags.push('только после стабилизации (правило Excel)');
    out.rows.push(row);
  }
  // полный набор бустеров: молекулы, которых не коснулись измеренные зоны, остаются доступны врачу
  {
    const taken = new Set();
    out.rows.forEach(r => { taken.add(r.n); if (r.group) mitoGroupMembers(r.group).forEach(x => taken.add(x)); });
    out.excluded.forEach(x => taken.add(x.key));
    for (const n of MITO_ALL) {
      if (taken.has(n)) continue;
      const g = MITO_GROUP_OF[n];
      if (g && MITO_RULES.groups[g].pick === 'one') { // одна мишень — одна позиция
        if (out.rows.some(r => r.group === g)) continue;
        mitoGroupMembers(g).forEach(x => taken.add(x));
      }
      taken.add(n);
      out.rows.push({ key: n, kind: 'mol', group: g || null, label: n, n, score: 0, stage: 1, dose: 'prof', cap: null, time: null,
        from: [], caution: [], notes: [], flags: [], sec: 'rest' });
    }
  }
  // пациент: противопоказание sev 3 — исключить, sev 2 — пометка
  if (cond.length) out.rows = out.rows.filter(r => {
    const cs = contraFor(BY[sid(r.n)]).filter(c => cond.includes(c.c) && c.sev >= 2 && !(c.c === 'preg' && /недостаточно/.test(c.t)));
    const hard = cs.filter(c => c.sev >= 3);
    if (hard.length) { out.excluded.push({ key: r.key, label: r.label, why: hard.map(c => `противопоказано: ${COND_N[c.c].toLowerCase()} — ${c.t}`), patient: true }); return false; }
    cs.forEach(c => r.flags.push(`с осторожностью: ${COND_N[c.c].toLowerCase()} — ${c.t}`));
    return true;
  });
  // решения врача: добавить / убрать
  out.rows.forEach(r => {
    if (add2.has(r.key)) { r.sec = 'core'; r.stage = 2; r.added = true; } // добавлено врачом во 2-й этап
    else if (add.has(r.key) && r.sec !== 'core') { r.sec = 'core'; r.added = true; }
    if (remove.has(r.key) && r.sec === 'core') { r.sec = 'extra'; r.why = 'убрано врачом'; r.removed = true; }
  });
  out.rows.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, 'ru'));
  // этапы: активаторы при необходимости стабилизации — во 2-й этап
  out.rows.forEach(r => { if (out.stabilization && cfg.activators.includes(r.key) && r.stage === 1) { r.stage = 2; r.flags.push('активатор энергетики — после стабилизации'); } });
  // дубли по базе сайта: не больше одного вещества одного класса в этапе
  for (const st of [1, 2]) {
    const seen = {};
    out.rows.filter(r => r.sec === 'core' && r.stage === st).forEach(r => {
      const k = dupKey(BY[sid(r.n)]); if (!k) return;
      if (seen[k]) { r.sec = 'extra'; r.why = `дубль: тот же класс, что ${seen[k]}`; } else seen[k] = r.label;
    });
  }
  // запрещённые комбинации: из этапа уходит элемент с наименьшим баллом (1-й этап → 2-й, 2-й → «Дополнительно»)
  const inCombo = (r, x) => r.key === 'group:' + x || r.n === x;
  for (const c of out.combos) for (const st of [1, 2]) {
    for (;;) {
      const mem = c.combo.map(x => out.rows.find(r => r.sec === 'core' && r.stage === st && inCombo(r, x)));
      if (mem.some(m => !m)) break;
      const v = mem.slice().sort((a, b) => a.score - b.score)[0];
      const why = `запрещена комбинация ${c.n} (${c.src.join('; ')})`;
      if (st === 1) { v.stage = 2; v.flags.push('перенесено во 2-й этап: ' + why); } else { v.sec = 'extra'; v.why = why; }
    }
  }
  const pick = (sec, st) => out.rows.filter(r => r.sec === sec && (st == null || r.stage === st));
  out.stage1 = pick('core', 1); out.stage2 = pick('core', 2); out.extra = pick('extra'); out.cautionOnly = pick('caution'); out.rest = pick('rest');
  // проверка врачебным движком: взаимодействия, синергии, групповые суммирования
  out.doc1 = analyzeDoc(out.stage1.map(r => sid(r.n)), cond);
  out.doc2 = out.stage2.length ? analyzeDoc(out.stage1.concat(out.stage2).map(r => sid(r.n)), cond) : null;
  out.followup = opts.followup ? (out.stabilization ? 'continue' : 'activate') : null;
  return out;
}

/* ---------- Повторный анализ: динамика по зонам ---------- */
function mitoTrend(id, a, b, cfg = MITO_CFG) {
  if (!a || !b) return 'na';
  if (a === b) return 'same';
  const ind = MITO_IND[id], h = cfg.healthyZones[id];
  if (ind.numeric && h) {
    const ix = k => ind.zones.findIndex(z => z.k === k), d = k => Math.abs(ix(k) - ix(h));
    return d(b) < d(a) ? 'better' : d(b) > d(a) ? 'worse' : 'changed';
  }
  const st = cfg.needStabilization[id];
  if (st) { const ia = st.includes(a), ib = st.includes(b); if (ia && !ib) return 'better'; if (!ia && ib) return 'worse'; }
  return 'changed';
}
const TREND_N = { better: 'лучше', worse: 'хуже', same: 'без изменений', changed: 'зона изменилась', na: 'нет данных' };
function mitoDynamics(prev, cur, cfg = MITO_CFG) {
  return mitoZones(cur, cfg).map(z => {
    const a = parsedZone(prev, z.id), b = z.zone, p = prev.values[z.id] || prev.complexes[z.id] || {};
    const units = p.unit && z.unit && p.unit !== z.unit; // НАДН: Ед (Standart) и % (Pro, Max) не сопоставляются
    return { id: z.id, n: z.n, from: a ? zoneLabel(z.id, a) : null, to: b ? zoneLabel(z.id, b) : null, v0: p.v, u0: p.unit, v1: z.v, trend: units ? 'na' : mitoTrend(z.id, a, b, cfg), units };
  });
}

/* ---------- Сочетания: синергии в стеке и совместимые варианты дополнения ---------- */
// несовместимое не выводится: вариант показывается, только если с этапом нет взаимодействий ≥ 2,
// он не дублирует класс вещества из стека и не противопоказан отмеченным состояниям пациента
function mitoCombos(st, cond = [], rows = st.stage1) {
  const ms = rows.map(r => BY[sid(r.n)]), ids = ms.map(m => m.id), nameOf = {};
  rows.forEach(r => { nameOf[sid(r.n)] = r.n; });
  const nm = id => nameOf[id] || (SITE_IDS[id] ? SITE_IDS[id][0] : BY[id].ru);
  const pairs = [];
  for (let i = 0; i < ms.length; i++) for (let j = i + 1; j < ms.length; j++) synBetween(ms[i], ms[j]).forEach(f => pairs.push({ type: f.type, a: nm(ms[i].id), b: nm(ms[j].id), mech: f.mech }));
  const byType = {};
  pairs.forEach(p => { (byType[p.type] = byType[p.type] || []).push(p); });
  const inStack = Object.entries(byType).map(([type, ps]) => ({ type, pairs: ps })).sort((a, b) => b.pairs.length - a.pairs.length);
  const keys = new Set(ms.map(dupKey).filter(Boolean)), seen = new Set(ids), options = [];
  for (const r of st.extra.concat(st.cautionOnly, st.rest || [])) {
    const m = BY[sid(r.n)];
    if (!m || seen.has(m.id) || r.stage === 2 || (st.stabilization && MITO_CFG.activators.includes(r.key))) continue; // активаторы — не в 1-й этап
    const k = dupKey(m); if (k && keys.has(k)) continue;
    if (cond.length && contraFor(m).some(c => cond.includes(c.c) && c.sev >= 2 && !(c.c === 'preg' && /недостаточно/.test(c.t)))) continue;
    const t = analyzeDoc(ids.concat(m.id), cond);
    if (t.inter.some(f => f.sev >= 2 && f.ids.includes(m.id))) continue;
    const syn = ms.map(o => ({ with: nm(o.id), types: synBetween(m, o).map(f => f.type) })).filter(x => x.types.length);
    seen.add(m.id); options.push({ row: r, syn });
  }
  options.sort((a, b) => b.syn.length - a.syn.length || b.row.score - a.row.score || a.row.label.localeCompare(b.row.label, 'ru'));
  return { inStack, options };
}
