/* ===== МИТОпаспорт: разбор PDF-отчёта MITOLAB =====
 * extractLines(data, pdfjsLib) — строки текстового слоя (pdf.js); parseReport(lines, rules) — значения и зоны.
 * Сохраняются только дата забора и значения: ФИО, телефон, дата рождения не извлекаются. */
'use strict';

async function extractLines(data, pdfjs) {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    const rows = new Map(); // группировка фрагментов в строки по y
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 2) * 2, x = it.transform[4];
      (rows.get(y) || rows.set(y, []).get(y)).push({ x, s: it.str });
    }
    [...rows.entries()].sort((a, b) => b[0] - a[0]).forEach(([y, r]) =>
      out.push({ page: p, y, f: r.sort((a, b) => a.x - b.x), t: r.map(o => o.s).join(' ').replace(/\s+/g, ' ').trim() }));
  }
  return out;
}

const MITO_NUM_HEAD = [ // заголовок в отчёте → id показателя; номер в бланке зависит от комплектации
  [/^\d+\s*\.\s*Фагоцитоз/i, 'phag'], [/^\d+\s*\.\s*Кислородный/i, 'nst'], [/^\d+\s*\.\s*Оксидативный/i, 'os'],
  [/^\d+\s*\.\s*Кальци/i, 'ca'], [/^\d+\s*\.\s*Белковый/i, 'prot'], [/^\d+\s*\.\s*Митохондриальная активность/i, 'mito'],
  [/^\d+\s*\.\s*Уровень внутриклеточного/i, 'nadh']
];
const MITO_CPX_HEAD = [ // блоки интерпретации проб (с двоеточием — раздел результатов, не сводка)
  [/^Работа I комплекса.*:$/i, 'c1'], [/^Работа II комплекса.*:$/i, 'c2'], [/^Работа III комплекса.*:$/i, 'c3'],
  [/^Работа IV комплекса.*:$/i, 'c4'], [/^Работа V комплекса.*:$/i, 'c5'], [/^Митохондриальная мембрана:/i, 'memb'],
  [/^Митохондриальная реакция на клеточный стресс:/i, 'stress'], [/^Немитохондриальное дыхание:/i, 'nonmito']
];
// заголовки колонок шкал проб: значение «−25.5%» стоит под заголовком в той же колонке
const MITO_PROBE_HEAD = [[/^I(\s+комплекс)?$/, 'c1'], [/^II(\s+комплекс)?$/, 'c2'], [/^III(\s+комплекс)?$/, 'c3'], [/^IV(\s+комплекс)?$/, 'c4'], [/^V(\s+комплекс)?$/, 'c5'],
  [/^мембрана$/i, 'memb'], [/^клеточный стресс$/i, 'stress'], [/^дыхание$/i, 'nonmito']];
const MITO_CPX_ORDER = ['c1', 'c2', 'c3', 'c4', 'c5', 'memb', 'stress', 'nonmito'];
const MITO_IN_REPORT = MITO_NUM_HEAD.map(x => x[1]).concat(MITO_CPX_ORDER); // ГРВ в отчёте нет

const mitoStem = w => w.toLowerCase().replace(/ё/g, 'е').slice(0, 6);
const mitoWords = s => new Set((s.match(/[A-Za-zА-Яа-яЁё₁]{4,}/g) || []).map(mitoStem));
function mitoSim(a, b) { const A = mitoWords(a), B = mitoWords(b); let n = 0; A.forEach(w => B.has(w) && n++); return n / Math.max(1, Math.min(A.size, B.size)); }

function zoneByValue(ind, v) {
  return ind.zones.find(z => z.range && v >= z.range[0] && v <= z.range[1] + 0.05) || null;
}
// комплектация бланка: наименьшая, в которую входят все найденные показатели
function mitoDetectVariant(found, cfg = MITO_CFG) {
  const v = cfg.variants.find(v => found.every(id => v.ind.includes(id)));
  return (v || cfg.variants[cfg.variants.length - 1]).id;
}
const mitoVariant = id => MITO_CFG.variants.find(v => v.id === id) || MITO_CFG.variants[MITO_CFG.variants.length - 1];

// в текстовом слое PDF встречаются неразрывные и тонкие пробелы — для поиска они должны быть обычными
const MITO_SP = /[\u00a0\u2000-\u200a\u202f\u205f]/g;
function mitoNormLines(lines) {
  return lines.map(l => {
    const f = (l.f || []).map(o => Object.assign({}, o, { s: String(o.s).replace(MITO_SP, ' ') }));
    return Object.assign({}, l, { f, t: String(l.t == null ? f.map(o => o.s).join(' ') : l.t).replace(MITO_SP, ' ').replace(/\s+/g, ' ').trim() });
  });
}

function parseReport(lines, rules) {
  lines = mitoNormLines(lines);
  const T = lines.map(l => l.t);
  const res = { date: null, values: {}, complexes: {}, warnings: [], variant: null };
  const dm = T.join('\n').match(/Дата забора крови:\s*(\d{2}\.\d{2}\.\d{4})/);
  res.date = dm ? dm[1] : null;
  const RULE = Object.fromEntries(rules.indicators.map(i => [i.id, i]));
  const found = new Set(), lost = [];

  // 1. Показатели блока 1: первое «NN %» (или «NN Ед») после заголовка, до «Ваш результат»
  MITO_NUM_HEAD.forEach(([re, id]) => {
    const i0 = T.findIndex(t => re.test(t));
    if (i0 < 0) return;
    found.add(id);
    for (let i = i0 + 1; i < T.length && !/^Ваш результат/i.test(T[i]); i++) {
      const m = T[i].match(/^(\d{1,3}(?:[.,]\d+)?)\s*(%|Ед\.?)$/i);
      if (!m) continue;
      const v = +m[1].replace(',', '.');
      if (m[2] !== '%') { res.values[id] = { v, unit: 'Ед', zone: null, label: null }; res.warnings.push(`«${RULE[id].n}» в условных единицах — выберите зону вручную`); break; }
      const z = zoneByValue(RULE[id], v);
      res.values[id] = { v, unit: '%', zone: z ? z.k : null, label: z ? z.label : null };
      if (!z) res.warnings.push(`«${RULE[id].n}»: ${v}% вне диапазонов правил`);
      break;
    }
    if (!res.values[id]) lost.push(id);
  });

  // 2. Отклонения проб в % (справочно): значение под заголовком колонки
  const gi = T.findIndex(t => /ФУНКЦИОНАЛЬНОЕ СОСТОЯНИЕ/i.test(t));
  const ge = T.findIndex((t, i) => i > gi && MITO_CPX_HEAD.some(([r]) => r.test(t)));
  const heads = [], vals = [];
  for (let i = gi; gi >= 0 && i < (ge < 0 ? T.length : ge); i++) (lines[i].f || []).forEach(o => {
    const s = o.s.trim(), h = MITO_PROBE_HEAD.find(([r]) => r.test(s));
    if (h) heads.push({ id: h[1], p: lines[i].page, y: lines[i].y, x: o.x });
    else if (/^([+−-]\d+(?:[.,]\d+)?|0(?:[.,]\d+)?)%$/.test(s)) vals.push({ p: lines[i].page, y: lines[i].y, x: o.x, s: s.replace('−', '-') });
  });
  const shift = {};
  vals.forEach(v => {
    const h = heads.filter(h => h.p === v.p && h.y > v.y && h.y - v.y <= 75 && Math.abs(h.x - v.x) <= 45).sort((a, b) => a.y - b.y)[0];
    if (h && !shift[h.id]) shift[h.id] = v.s;
  });

  // 3. Зона пробы — по тексту интерпретации (совпадение с колонкой «Интерпретация» Excel)
  MITO_CPX_HEAD.forEach(([re, id]) => {
    const i0 = T.findIndex(t => re.test(t));
    if (i0 < 0) return;
    found.add(id);
    let txt = T[i0].replace(/^[^:]*:\s*/, '');
    for (let i = i0 + 1; i < T.length && !MITO_CPX_HEAD.some(([r]) => r.test(T[i])) && !/^Выполнил/i.test(T[i]); i++) txt += ' ' + T[i];
    txt = txt.trim();
    const zs = RULE[id].zones.map(z => ({ z, s: mitoSim(txt, z.interp) })).sort((a, b) => b.s - a.s);
    const best = zs[0], second = zs[1];
    const ok = best && best.s >= 0.5 && (!second || best.s - second.s >= 0.15);
    res.complexes[id] = { text: txt, shift: shift[id] || null, zone: ok ? best.z.k : null, label: ok ? best.z.label : null, score: best ? +best.s.toFixed(2) : 0 };
    if (!ok) res.warnings.push(`«${RULE[id].n}»: зона не распознана — выберите вручную`);
  });
  lost.forEach(id => res.warnings.push(`«${RULE[id].n}»: значение не найдено — выберите зону вручную`));
  res.variant = mitoDetectVariant([...found]);
  mitoVariant(res.variant).ind.filter(id => !found.has(id)).forEach(id => res.warnings.push(`«${RULE[id].n}» не найден в бланке — выберите зону вручную`));
  if (!found.size) res.warnings.push('Показатели MITOLAB не найдены — это бланк МИТОпаспорта?');
  return res;
}

// зона показателя в разобранном отчёте (с учётом ручного выбора врача)
function parsedZone(parsed, id) {
  const o = (parsed.manual && parsed.manual[id]) || parsed.values[id] || parsed.complexes[id];
  return o ? (typeof o === 'string' ? o : o.zone) : null;
}
