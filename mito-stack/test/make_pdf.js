// Обезличенный образец отчёта → PDF (Chromium печатает строки fixtures/report_*.lines.json на их местах).
// Настоящий PDF пациента в репозиторий не кладём; этот файл нужен браузерному тесту.
const fs = require('fs'), path = require('path');
async function makePdf(browser, out, fixture = path.join(__dirname, '..', 'fixtures', 'report_2026-01-30.lines.json')) {
  const L = JSON.parse(fs.readFileSync(fixture, 'utf8')), pages = Math.max(...L.map(l => l.page));
  const esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  let h = '<!doctype html><meta charset="utf-8"><style>@page{size:595pt 842pt;margin:0}body{margin:0;font-family:"DejaVu Sans",sans-serif}.p{position:relative;width:595pt;height:842pt;page-break-after:always;overflow:hidden}.p span{position:absolute;white-space:pre;font-size:6pt;line-height:1}</style>';
  for (let p = 1; p <= pages; p++) {
    h += '<div class="p">';
    L.filter(l => l.page === p).forEach(l => l.f.forEach(f => { h += `<span style="left:${f.x.toFixed(1)}pt;top:${(842 - l.y - 6).toFixed(1)}pt">${esc(f.s)}</span>`; }));
    h += '</div>';
  }
  const pg = await browser.newPage();
  await pg.setContent(h);
  await pg.pdf({ path: out, preferCSSPageSize: true });
  await pg.close();
  return out;
}
module.exports = { makePdf };
