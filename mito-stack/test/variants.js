// Бланки других комплектаций, построенные из образца MITO Max 30.01.2026 (для тестов разбора):
// убираются разделы, которых нет в комплектации; Light — перенумерация; Standart — НАДН в условных единицах.
const clone = x => JSON.parse(JSON.stringify(x));
function section(L, re) { // строки раздела показателя блока 1: от заголовка до следующего заголовка / ФУНКЦИОНАЛЬНОЕ / смены страницы
  const i0 = L.findIndex(l => re.test(l.t)); let i = i0 + 1;
  while (i < L.length && !/^\d+\.\s/.test(L[i].t) && !/ФУНКЦИОНАЛЬНОЕ/.test(L[i].t) && L[i].page === L[i0].page) i++;
  return [i0, i];
}
function cut(L, [a, b]) { L.splice(a, b - a); }
function variantLines(src, variant) {
  let L = clone(src);
  const firstSummary = () => L.findIndex(l => l.page === 5);
  const fs = () => L.findIndex(l => /ФУНКЦИОНАЛЬНОЕ СОСТОЯНИЕ/.test(l.t));
  if (variant === 'light') {
    cut(L, section(L, /^\d+\.\s*Кальци/));
    L.splice(fs(), firstSummary() - fs()); // страница проб и комплексов целиком (с НАДН)
    let n = 0; L.forEach(l => { if (/^\d+\.\s/.test(l.t) && l.page === 2) { n++; l.t = l.t.replace(/^\d+\./, n + '.'); l.f[0].s = n + '.'; } });
  }
  if (variant === 'standart') {
    const i = L.findIndex(l => /^\d+\.\s*Уровень внутриклеточного/.test(l.t));
    const v = L.findIndex((l, k) => k > i && /^\d+%$/.test(l.t)); L[v].t = L[v].f[0].s = L[v].t.replace('%', ' Ед');
    const a = L.findIndex((l, k) => k > i && /^Ваш результат/.test(l.t)) + 2;
    L.splice(a, firstSummary() - a); // шкалы проб и блоки интерпретации
  }
  if (variant === 'pro') {
    const gone = /^(II комплекс|III|IV)$/; // колонки II–IV: заголовки, «комплекс» и значения в тех же колонках
    const xs = []; L.forEach(l => l.f.forEach(f => { if (gone.test(f.s)) xs.push([l.page, f.x]); }));
    L.forEach(l => { if (l.page === 3 && l.y > 500 && l.y < 620) { l.f = l.f.filter(f => !xs.some(([p, x]) => p === l.page && Math.abs(f.x - x) <= 45)); l.t = l.f.map(f => f.s).join(' '); } });
    L = L.filter(l => l.f.length);
    const a = L.findIndex(l => /^Работа II комплекса.*:$/.test(l.t)), b = L.findIndex(l => /^Работа V комплекса.*:$/.test(l.t));
    L.splice(a, b - a);
  }
  return L;
}
module.exports = { variantLines };
