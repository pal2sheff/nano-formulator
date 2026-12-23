// Тесты модуля «Митобустеры»: node --test test/mito.test.js
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const { load } = require('./load.js');
const { variantLines } = require('./variants.js');
const A = load();
const FX = f => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', f), 'utf8'));
const LINES = FX('report_2026-01-30.lines.json');
const P = A.parseReport(LINES, A.MITO_RULES);
const ST = A.mitoStack(P, {});
const plain = x => JSON.parse(JSON.stringify(x)); // объекты из контекста vm → обычные
const withManual = man => Object.assign({}, P, { manual: man });
const keys = rows => rows.map(r => r.key);

// краткая сводка стека — эталон в fixtures/expected_stack_2026-01-30.json
function summary(s) {
  const r = x => ({ key: x.key, n: x.n, score: x.score, dose: x.dose, cap: x.cap || null });
  return { stabilization: s.stabilization, stage1: s.stage1.map(r), stage2: s.stage2.map(r), extra: s.extra.map(r), cautionOnly: s.cautionOnly.map(r),
    rest: s.rest.map(x => x.n), excluded: s.excluded.map(e => e.key).sort(), combos: s.combos.map(c => c.key), warnings: s.warnings.length, skipped: s.skipped };
}

test('разбор образца 30.01.2026: 7 значений и 8 зон комплексов', () => {
  const E = FX('expected_parsed_2026-01-30.json');
  assert.equal(P.date, '30.01.2026');
  assert.deepEqual(plain(P.warnings), []);
  assert.deepEqual(plain(Object.values(P.values).map(v => v.v)), [23, 31, 50, 10, 42, 18, 47]);
  for (const id in E.values) assert.equal(P.values[id].zone, E.values[id].zone, id);
  for (const id in E.complexes) { assert.equal(P.complexes[id].zone, E.complexes[id].zone, id); assert.equal(P.complexes[id].shift, E.complexes[id].shift, id); }
});

test('нераспознанный показатель — предупреждение и ручной выбор зоны', () => {
  const lines = LINES.filter(l => !/^7\.\s*Уровень внутриклеточного/i.test(l.t));
  const p = A.parseReport(lines, A.MITO_RULES);
  assert.ok(p.warnings.some(w => /НАДН/.test(w)));
  assert.equal(A.parsedZone(p, 'nadh'), null);
  const z = A.mitoZones(Object.assign({}, p, { manual: { nadh: 'z4' } })).find(z => z.id === 'nadh');
  assert.equal(z.zone, 'z4'); assert.equal(z.manual, true);
});

test('сведение: запреты зон уходят во 2-й этап, группы, этапы (ТЗ п. 12)', () => {
  // запрет зоны снимается после стабилизации: молекула не исключается, а ждёт 2-го этапа
  const later = new Set(ST.stage2.filter(r => r.afterStab).map(r => r.n).concat(ST.extra.filter(r => r.afterStab).map(r => r.n)));
  ['Янтарная кислота', 'Мукуна жгучая', 'Родиола розовая'].forEach(k => assert.ok(later.has(k), k));
  assert.ok(!ST.stage1.some(r => r.afterStab), 'в 1-м этапе запрещённых нет');
  assert.ok(ST.excluded.every(e => e.outside || e.patient), 'исключены только вне каталога и по пациенту');
  const all = ST.stage1.concat(ST.stage2);
  assert.equal(all.filter(r => ['Фосфатидилхолин (ПХ)', 'Эссенциальные фосфолипиды'].includes(r.n)).length, 1, 'одна позиция фосфолипидов');
  assert.ok(keys(ST.stage2).includes('group:nadprec'), 'предшественник NAD⁺ во 2-м этапе');
  assert.ok(!keys(ST.stage1).includes('group:nadprec'));
  assert.ok(ST.stabilization);
  assert.equal(ST.stage1.find(r => r.key === 'Коэнзим Q10 (убихинон)').dose, 'sub', 'CoQ10 — низкая доза');
  // кальциевый стресс 0–29,9 (норма) участвует в подборе — решение врача
  assert.equal(A.mitoZones(P).find(z => z.id === 'ca').state, 'active');
  assert.ok(ST.stage1.find(r => r.key === 'Таурин').from.some(s => /Кальциевый/.test(s)));
});

test('эталон стека образца 30.01.2026', () => {
  assert.deepEqual(plain(summary(ST)), FX('expected_stack_2026-01-30.json'));
});

test('решения врача: адаптогены — все 9 позиций, Alpha-GPC / цитиколин — одна мишень', () => {
  assert.equal(A.mitoGroupMembers('adapt').length, 9);
  assert.equal(A.MITO_RULES.groups.adapt.pick, 'all');
  assert.equal(A.MITO_RULES.groups.choline.pick, 'one');
  assert.equal(ST.stage2.concat(ST.extra).filter(r => A.mitoGroupMembers('adapt').includes(r.n)).length, 9, 'все адаптогены — во 2-м этапе');
  const all = ST.stage1.concat(ST.stage2, ST.extra);
  assert.equal(all.filter(r => ['Цитиколин', 'Альфа-GPC (альфа-глицерофосфохолин)'].includes(r.n)).length, 1);
  const s = A.mitoStack(P, { choice: { choline: 'Альфа-GPC (альфа-глицерофосфохолин)' } });
  assert.equal(s.stage2.find(r => r.key === 'group:choline').n, 'Альфа-GPC (альфа-глицерофосфохолин)');
});

test('«любая стимуляция дыхательной цепи» — пометка врачу, без исключений', () => {
  const s = A.mitoStack(withManual({ c4: 'z1' }), {});
  assert.ok(s.warnings.some(w => /стимуляцию дыхательной цепи/.test(w.text) && /Комплекс IV/.test(w.src)));
  assert.equal(ST.warnings.length, 0);
});

test('запрещённая комбинация NAD⁺ + PQQ + CoQ10 не встречается в одном этапе', () => {
  const inC = (rows, x) => rows.some(r => r.key === 'group:' + x || r.n === x);
  let checked = 0;
  for (const os of ['z1', 'z2', 'z3']) for (const memb of ['z1', 'z2', 'z3', 'z4']) for (const nadh of ['z1', 'z2', 'z3', 'z4', 'z5']) for (const c4 of ['z1', 'z2', 'z3']) {
    const s = A.mitoStack(withManual({ os, memb, nadh, c4 }), {});
    for (const c of s.combos) for (const st of [s.stage1, s.stage2]) { assert.ok(!c.combo.every(x => inC(st, x)), `${os}/${memb}/${nadh}/${c4}`); checked++; }
  }
  assert.ok(checked > 0);
});

test('без стабилизации активаторы остаются в 1-м этапе', () => {
  const s = A.mitoStack(withManual({ os: 'z1', memb: 'z2', nadh: 'z3' }), {});
  assert.equal(s.stabilization, false);
  assert.ok(!s.stage1.concat(s.stage2).some(r => r.flags.some(f => /активатор/.test(f))));
});

test('дубли по базе сайта: не больше одного вещества класса в этапе', () => {
  for (const st of [ST.stage1, ST.stage2]) {
    const ks = st.map(r => A.dupKey(A.BY[A.sid(r.n)])).filter(Boolean);
    assert.equal(new Set(ks).size, ks.length);
  }
});

test('пациент: противопоказание sev 3 — исключено с причиной, sev 2 — пометка', () => {
  let hit = 0;
  for (const c of A.CONDITIONS) {
    const s = A.mitoStack(P, { cond: [c.k] });
    s.excluded.filter(e => e.patient).forEach(e => { hit++; assert.ok(/противопоказано/.test(e.why[0])); });
    s.stage1.forEach(r => { const cs = A.contraFor(A.BY[A.sid(r.n)]).filter(x => x.c === c.k && x.sev >= 3 && !(x.c === 'preg' && /недостаточно/.test(x.t))); assert.equal(cs.length, 0, r.n + ' / ' + c.k); });
  }
  assert.ok(hit > 0, 'хотя бы одно состояние что-то исключает');
});

test('решения врача в интерфейсе: добавить из «Дополнительно», убрать из стека', () => {
  const s = A.mitoStack(P, { add: ['Мелатонин'], remove: ['Каталаза'] });
  assert.ok(keys(s.stage1).includes('Мелатонин'));
  assert.ok(keys(s.extra).includes('Каталаза'));
});

test('проверка врачебным движком: каждый этап прогнан через analyzeDoc', () => {
  assert.ok(ST.doc1 && ST.doc1.verdict);
  assert.equal(ST.doc1.ids.length, ST.stage1.length);
  assert.ok(ST.doc2 && ST.doc2.ids.length === ST.stage1.length + ST.stage2.length);
});

const capsOk = pk => pk.products.filter(p => p.code === 'КП').every(p => p.units <= 2 && p.items.reduce((a, x) => a + x.mg, 0) <= 1400 + 1e-6);
test('упаковка: ни в одном приёме нет больше 2 капсул по 700 мг', () => {
  const pk = A.mitoPack(ST.stage1, {});
  assert.ok(capsOk(pk));
  assert.equal(pk.evicted.length, 0);
  assert.ok(capsOk(A.mitoPack(ST.stage1.concat(ST.stage2), {})));
  // все в капсулах и в терапевтических дозах: либо уложено, либо предупреждение
  const form = {}, amt = {};
  ST.stage1.forEach(r => { if (A.siteDose(r.n, 'КП')) { form[r.n] = 'КП'; amt[r.n + '|КП'] = A.siteDose(r.n, 'КП').ther; } });
  A.mitoPack(ST.stage1, { form, amt }).products.filter(p => p.code === 'КП').forEach(p => { if (p.units > 2) assert.ok(p.warn.some(w => /превышено 2 капсулы/.test(w))); });
});

test('дозы: по умолчанию из каталога (не выше UL), ручная правка, потолок максимума', () => {
  const pk = A.mitoPack(ST.stage1, {});
  pk.list.forEach(x => {
    const d = A.siteDose(x.n, x.form);
    assert.ok(x.amt > 0 && x.amt <= d.max, x.n);
    if (d.ul != null && x.r.dose !== 'sub' && !x.r.cap) assert.ok(x.amt <= d.ul, x.n + ': доза по умолчанию выше UL');
    assert.ok(x.zoneN && x.zoneN.length > 2, x.n + ': нет названия зоны дозы');
  });
  const q = pk.list.find(x => x.n === 'Коэнзим Q10 (убихинон)');
  assert.equal(q.amt, A.siteDose(q.n, q.form).sub);
  const pin = { [q.n]: q.form };
  const big = A.mitoPack(ST.stage1, { form: pin, amt: { [q.n + '|' + q.form]: 1e6 } }).list.find(x => x.n === q.n);
  assert.equal(big.amt, A.siteDose(q.n, q.form).max);
  const unl = A.mitoPack(ST.stage1, { form: pin, amt: { [q.n + '|' + q.form]: 1e6 }, unlim: true }).list.find(x => x.n === q.n);
  assert.equal(unl.amt, A.siteDose(q.n, q.form).max * 2);
  assert.ok(unl.notes.some(t => /выше максимума/.test(t)));
});

test('дозы: превышение UL помечается («только по показаниям»)', () => {
  const ul = Object.keys(A.SITE.mols).map(n => ({ n, d: A.siteDose(n, 'КП') })).filter(x => x.d && x.d.ul != null);
  assert.ok(ul.length, 'в каталоге есть позиции с UL');
  const x = ul[0];
  const row = Object.assign({}, ST.stage1[0], { n: x.n, key: x.n, label: x.n, kind: 'mol', dose: 'prof', cap: null });
  const pk = A.mitoPack([row], { form: { [x.n]: 'КП' }, amt: { [x.n + '|КП']: x.d.max } });
  const got = pk.list[0];
  assert.equal(got.zone, 'ul');
  assert.ok(got.notes.some(t => /UL/.test(t)), got.notes.join(';'));
  assert.equal(A.mitoPack([row], { form: { [x.n]: 'КП' } }).list[0].amt, Math.min(x.d.prof, x.d.ul), 'по умолчанию — не выше UL');
});

test('формы: только формы каталога; несовместимые пары аптеки не в одной форме', () => {
  const pk = A.mitoPack(ST.stage1.concat(ST.stage2), {});
  pk.products.forEach(p => {
    assert.ok(['СЛ', 'КП', 'ТР', 'ГМ'].includes(p.code));
    p.items.forEach(x => assert.ok(A.siteDose(x.it.n, p.code)));
    for (const a of p.items) for (const b of p.items) if (a !== b) assert.notEqual(A.siteInc(a.it.id, b.it.id), 'high', a.it.n + ' + ' + b.it.n);
  });
  assert.equal(pk.list.length + pk.evicted.length, ST.stage1.length + ST.stage2.length);
});

test('текст заказа: дата анализа, без персональных данных', () => {
  const t = A.mitoOrderText(ST, A.mitoPack(ST.stage1, {}), { weeks: 10, control: '08.04.2026', variant: 'MITO Max' });
  assert.match(t, /Анализ от 30\.01\.2026/);
  assert.match(t, /ЗАКАЗ 1:/);
  assert.doesNotMatch(t, /ФИО|Пациент:|телефон|Дата рождения/i);
});

test('передача в конструктор заказов: формат ni-order v1, без персональных данных', () => {
  const pk = A.mitoPack(ST.stage1, {});
  const o = plain(A.mitoOrderPayload(ST, pk, { weeks: 10, control: '08.04.2026', variant: 'MITO Max' }));
  assert.equal(o.type, 'ni-order'); assert.equal(o.version, 1);
  assert.equal(o.analysis.date, '30.01.2026');
  assert.equal(o.orders.length, pk.products.length);
  assert.equal(o.orders.reduce((a, x) => a + x.items.length, 0), pk.list.length);
  o.orders.forEach(x => { assert.ok(A.SITE.forms.some(f => f.code === x.form)); x.items.forEach(i => { const d = A.siteDose(i.n, x.form); assert.ok(d && i.amt > 0 && i.amt <= d.max && i.unit === d.u, i.n); }); });
  assert.doesNotMatch(JSON.stringify(o), /ФИО|Пациент|телефон|рождени/i);
});

test('повторный анализ: динамика по зонам и сбор 2-го этапа', () => {
  const same = A.mitoDynamics(P, P);
  assert.ok(same.every(d => d.trend === 'same' || d.trend === 'na'));
  const cur = withManual({ os: 'z1', memb: 'z2', nadh: 'z3' });
  const dyn = A.mitoDynamics(P, cur);
  assert.equal(dyn.find(d => d.id === 'os').trend, 'better');
  assert.equal(dyn.find(d => d.id === 'memb').trend, 'better');
  const s = A.mitoStack(cur, { followup: true });
  assert.equal(s.followup, 'activate');
  assert.equal(A.mitoStack(P, { followup: true }).followup, 'continue');
  assert.equal(A.mitoDynamics(cur, P).find(d => d.id === 'os').trend, 'worse');
});

test('сочетания: синергии в стеке; варианты — только совместимые со стеком', () => {
  const c = A.mitoCombos(ST, []);
  assert.ok(c.inStack.length > 0, 'в стеке образца есть синергии');
  const ids = ST.stage1.map(r => A.sid(r.n));
  c.options.forEach(o => {
    const id = A.sid(o.row.n);
    assert.ok(!ids.includes(id));
    const t = A.analyzeDoc(ids.concat(id), []);
    assert.ok(!t.inter.some(f => f.sev >= 2 && f.ids.includes(id)), o.row.n);
  });
  const k = c.options.findIndex(o => !o.syn.length);
  assert.ok(k < 0 || c.options.slice(k).every(o => !o.syn.length), 'варианты с синергией — первыми');
  for (const cnd of A.CONDITIONS) A.mitoCombos(A.mitoStack(P, { cond: [cnd.k] }), [cnd.k]).options.forEach(o =>
    assert.ok(!A.contraFor(A.BY[A.sid(o.row.n)]).some(x => x.c === cnd.k && x.sev >= 2 && !(x.c === 'preg' && /недостаточно/.test(x.t))), o.row.n + ' / ' + cnd.k));
});

/* ---------- Комплектации бланка: MITO Light, Standart, Pro, Max ---------- */
test('комплектация определяется по бланку; показатели вне комплектации не считаются ошибкой', () => {
  assert.equal(P.variant, 'max');
  const exp = { light: 5, standart: 7, pro: 12 };
  for (const v of ['light', 'standart', 'pro']) {
    const p = A.parseReport(variantLines(LINES, v), A.MITO_RULES);
    assert.equal(p.variant, v, v);
    assert.equal(A.mitoZones(p).length, exp[v], v);
    assert.ok(A.mitoStack(p, {}).stage1.length > 0, v);
    if (v !== 'standart') assert.deepEqual(plain(p.warnings), [], v);
  }
});

test('MITO Light: перенумерованные заголовки, стабилизация только по оксидативному стрессу', () => {
  const p = A.parseReport(variantLines(LINES, 'light'), A.MITO_RULES);
  assert.deepEqual(plain(Object.fromEntries(Object.entries(p.values).map(([k, v]) => [k, v.v]))), { phag: 23, nst: 31, os: 50, prot: 42, mito: 18 });
  assert.deepEqual(plain(A.mitoStack(p, {}).stabWhy), ['Оксидативный стресс: 20-59,9']);
});

test('MITO Standart: НАДН в условных единицах — зону выбирает врач', () => {
  const p = A.parseReport(variantLines(LINES, 'standart'), A.MITO_RULES);
  assert.equal(p.values.nadh.unit, 'Ед'); assert.equal(p.values.nadh.zone, null);
  assert.ok(p.warnings.some(w => /условных единицах/.test(w)));
  assert.equal(A.mitoZones(p).find(z => z.id === 'nadh').state, 'unknown');
  const m = Object.assign({}, p, { manual: { nadh: 'z3' } });
  assert.equal(A.mitoZones(m).find(z => z.id === 'nadh').state, 'norm');
  assert.equal(A.mitoDynamics(m, P).find(d => d.id === 'nadh').trend, 'na', 'Ед и % не сравниваются');
});

test('MITO Pro: отклонения проб по колонкам, комплексов II–IV нет', () => {
  const p = A.parseReport(variantLines(LINES, 'pro'), A.MITO_RULES);
  assert.deepEqual(Object.keys(p.complexes).sort(), ['c1', 'c5', 'memb', 'nonmito', 'stress']);
  for (const id in p.complexes) { assert.equal(p.complexes[id].zone, P.complexes[id].zone, id); assert.equal(p.complexes[id].shift, P.complexes[id].shift, id); }
  assert.equal(A.mitoZones(Object.assign({}, p, { variantSel: 'max' })).length, 15, 'ручной выбор комплектации врачом');
});

test('устойчивость разбора: особенности текстового слоя настоящих бланков', () => {
  const clone = () => JSON.parse(JSON.stringify(LINES));
  const setText = l => { l.t = l.f.map(f => f.s).join(' ').replace(/\s+/g, ' ').trim(); };
  const zones = p => JSON.stringify([Object.fromEntries(Object.entries(p.values).map(([k, v]) => [k, v.zone])),
    Object.fromEntries(Object.entries(p.complexes).map(([k, v]) => [k, v.zone]))]);
  const ref = zones(P);
  const cases = {
    'неразрывные и тонкие пробелы': L => L.forEach(l => { l.f.forEach(f => { f.s = f.s.replace(/ /g, '\u00a0'); }); setText(l); }),
    'пробел перед точкой номера': L => L.forEach(l => { if (/^\d+\.$/.test(l.f[0] && l.f[0].s)) { l.f[0].s = l.f[0].s.replace('.', ' .'); setText(l); } }),
    'другая нумерация показателей': L => { let n = 7; L.forEach(l => { if (/^\d+\.$/.test(l.f[0] && l.f[0].s)) { l.f[0].s = (++n) + '.'; setText(l); } }); },
    'десятичная запятая в отклонениях проб': L => L.forEach(l => l.f.forEach(f => { if (/^[+−-]?\d+\.\d+%$/.test(f.s)) { f.s = f.s.replace('.', ','); setText(l); } })),
    'минус-юникод в отклонениях': L => L.forEach(l => l.f.forEach(f => { if (/^-\d/.test(f.s)) { f.s = f.s.replace('-', '−'); setText(l); } })),
    'проценты без пробела': L => L.forEach(l => l.f.forEach(f => { if (/^\d+ %$/.test(f.s)) { f.s = f.s.replace(' ', ''); setText(l); } })),
    'интерпретация разбита на две строки': L => { const i = L.findIndex(l => /^Работа III комплекса.*:$/.test(l.t)); const s = L[i + 1].t, k = Math.floor(s.length / 2);
      L.splice(i + 1, 1, { page: L[i].page, y: L[i].y - 10, f: [{ x: 57, s: s.slice(0, k) }], t: s.slice(0, k) }, { page: L[i].page, y: L[i].y - 20, f: [{ x: 57, s: s.slice(k) }], t: s.slice(k) }); },
    'шкалы проб сдвинуты по горизонтали': L => L.forEach(l => { if (l.page === 3 && l.y > 400 && l.y < 620) l.f.forEach(f => { f.x += 18; }); }),
  };
  for (const [name, mut] of Object.entries(cases)) {
    const L = clone(); mut(L);
    const p = A.parseReport(L, A.MITO_RULES);
    assert.deepEqual(plain(p.warnings), [], name);
    assert.equal(p.variant, 'max', name);
    assert.equal(p.date, '30.01.2026', name);
    assert.deepEqual(plain(Object.values(p.values).map(v => v.v)), [23, 31, 50, 10, 42, 18, 47], name);
    assert.equal(zones(p), ref, name);
    // отклонения проб выводятся справочно: формат числа берётся из бланка, но значение должно быть найдено
    for (const id of Object.keys(P.complexes)) assert.ok(p.complexes[id].shift, `${name}: нет отклонения ${id}`);
  }
});


test('полный набор бустеров доступен при любой комплектации', () => {
  const all = new Set();
  A.MITO_RULES.indicators.forEach(i => i.zones.forEach(z => ['rec', 'caution', 'forbid'].forEach(L => z[L].forEach(it => (it.cat || []).forEach(n => { if (A.SITE.mols[n]) all.add(n); })))));
  for (const v of ['light', 'standart', 'pro', null]) {
    const p = A.parseReport(v ? variantLines(LINES, v) : LINES, A.MITO_RULES);
    const s = A.mitoStack(p, {});
    const seen = new Set();
    s.stage1.concat(s.stage2, s.extra, s.cautionOnly, s.rest).forEach(r => { seen.add(r.n); if (r.group) A.mitoGroupMembers(r.group).forEach(x => seen.add(x)); });
    const lost = [...all].filter(n => !seen.has(n));
    assert.deepEqual(lost, [], `${v || 'max'}: потеряны молекулы`);
    // в «Вариантах дополнения» — только совместимое со стеком, зато из полного набора
    const c = A.mitoCombos(s, []);
    assert.ok(c.options.length >= 10, `${v || 'max'}: вариантов ${c.options.length}`);
    const ids = s.stage1.map(r => A.sid(r.n));
    c.options.forEach(o => assert.ok(!A.analyzeDoc(ids.concat(A.sid(o.row.n)), []).inter.some(f => f.sev >= 2 && f.ids.includes(A.sid(o.row.n))), o.row.n));
  }
});

test('противопоказания пациента остаются исключением и во 2-м этапе', () => {
  for (const c of A.CONDITIONS) {
    const s = A.mitoStack(P, { cond: [c.k] });
    s.stage1.concat(s.stage2, s.extra, s.rest).forEach(r => {
      const hard = A.contraFor(A.BY[A.sid(r.n)]).filter(x => x.c === c.k && x.sev >= 3 && !(x.c === 'preg' && /недостаточно/.test(x.t)));
      assert.equal(hard.length, 0, `${r.n} / ${c.k}`);
    });
  }
});
