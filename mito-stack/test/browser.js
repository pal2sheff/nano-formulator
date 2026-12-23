// Проверка модуля в Chromium: node test/browser.js [папка для скриншотов]
// Образец 30.01.2026 печатается в PDF и загружается на страницу; затем — правки врача, повторный анализ,
// другие комплектации, отправка в конструктор заказов, мобильная раскладка и работа без веб-воркеров.
const { chromium } = require('playwright');
const path = require('path'), os = require('os'), fs = require('fs');
const { makePdf } = require('./make_pdf.js');
const { variantLines } = require('./variants.js');
const out = process.argv[2] || null;
const URL = 'file://' + path.join(__dirname, '..', 'index.html');
(async () => {
  const b = await chromium.launch(); const errs = [];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mito-'));
  const pdf = await makePdf(b, path.join(tmp, 'report.pdf'));
  // бланки других комплектаций (из образца MITO Max)
  const src = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'report_2026-01-30.lines.json'), 'utf8')), vpdf = {};
  for (const v of ['light', 'pro']) { const f = path.join(tmp, v + '.json'); fs.writeFileSync(f, JSON.stringify(variantLines(src, v))); vpdf[v] = await makePdf(b, path.join(tmp, v + '.pdf'), f); }
  for (const [tag, opts] of [['desktop', { viewport: { width: 1400, height: 900 } }], ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]]) {
    const p = await b.newPage(opts);
    p.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(`[${tag}] ${m.text()}`); });
    p.on('pageerror', e => errs.push(`[${tag}] ${e.message}`));
    await p.goto(URL);
    // 1. загрузка PDF-отчёта (pdf.js встроен)
    await p.setInputFiles('#pdf1', pdf);
    await p.waitForSelector('#out .st', { timeout: 30000 });
    const vals = await p.$$eval('#an .bub', x => x.map(e => e.textContent.replace(/\s/g, '')));
    const variant = await p.$eval('#variant', e => e.value);
    const nInd = await p.$$eval('#an .ind, #an .zc', x => x.length);
    const date = await p.textContent('#anDate');
    const title = await p.textContent('#out .stage h2');
    const mols = await p.$$eval('#out .st tbody tr .mn', x => x.map(e => e.textContent));
    const caps = await p.$$eval('#out .prod .ph .muted', x => x.map(e => e.textContent).filter(t => /капс/.test(t)).map(t => +t.match(/(\d+) капс/)[1]));
    if (variant !== 'max' || nInd !== 15 || vals.length !== 7) errs.push(`[${tag}] комплектация ${variant}, показателей ${nInd}, шкал ${vals.length}`);
    if (vals.join(' ') !== '23% 31% 50% 10% 42% 18% 47%') errs.push(`[${tag}] значения из PDF: ${vals.join(' ')}`);
    if (!/30\.01\.2026/.test(date)) errs.push(`[${tag}] дата: ${date}`);
    if (!caps.length || caps.some(c => c > 2)) errs.push(`[${tag}] капсул за приём: ${caps.join(', ')}`);
    // 2. правки врача: пациент, доза, убрать / добавить, ручная зона
    if (!(await p.isVisible('[data-cond="preg"]'))) await p.click('#condBox summary');
    await p.click('[data-cond="preg"]');
    const taurine = '#out [data-amt^="Таурин|"]';
    await p.fill(taurine, '300'); await p.press(taurine, 'Enter');
    await p.waitForTimeout(300);
    const tz = await p.$eval(taurine, e => e.closest('td').querySelector('.sev').textContent);
    await p.click('#out [data-rm="Каталаза"]');
    await p.click('#out [data-add="Мелатонин"]');
    const mols2 = await p.$$eval('#out .st tbody tr .mn', x => x.map(e => e.textContent));
    if (mols2.includes('Каталаза') || !mols2.includes('Мелатонин')) errs.push(`[${tag}] убрать/добавить не сработало`);
    if (!(await p.$('#out [data-add="Каталаза"]'))) errs.push(`[${tag}] убранную молекулу нельзя вернуть`);
    await p.selectOption('#an [data-zone="c4"]', 'z1');
    // 3. без пометок и несовместимого: только стек, схема, удачные сочетания, варианты
    const txt = await p.textContent('#out');
    const heads = await p.$$eval('#out h2', x => x.map(e => e.textContent));
    if (/осторожно|запрет|Исключено|Не в норме|решение за врачом/i.test(txt) || await p.$('#out .fnd') || await p.$('.tabs'))
      errs.push(`[${tag}] на странице остались пометки: ${(txt.match(/.{0,30}(осторожно|запрет|Исключено|Не в норме|решение за врачом).{0,30}/i) || [''])[0]}`);
    if (!heads.includes('Удачные сочетания') || !heads.includes('Варианты дополнения') || !heads.includes('Схема приёма (варианты)')) errs.push(`[${tag}] блоки: ${heads.join(', ')}`);
    // таблица этапа: без «Обоснования», форма без словесной оценки и предпочтительная первой, поля доз одной ширины
    const st = await p.evaluate(() => ({
      cols: [...document.querySelectorAll('#out .st thead th')].map(e => e.textContent.trim()).filter(Boolean),
      rated: [...document.querySelectorAll('#out .st [data-form] option')].filter(o => /предпочтительно|можно|с ограничениями|нельзя/.test(o.textContent)).length,
      firstBest: [...document.querySelectorAll('#out .st [data-form]')].every(s => s.options.length < 2 || !s.dataset.r),
      doseW: [...new Set([...document.querySelectorAll('#out .dose')].map(e => Math.round(e.getBoundingClientRect().width)))].length,
      zoneX: [...new Set([...document.querySelectorAll('#out .st td:nth-child(3) .sev')].map(e => Math.round(e.getBoundingClientRect().left)))].length,
    }));
    if (st.cols.join(',') !== 'Молекула,Форма,Доза, сут,Приём' || st.rated || st.doseW !== 1 || st.zoneX !== 1) errs.push(`[${tag}] таблица этапа: ${JSON.stringify(st)}`);
    if (tag === 'desktop') { // три блока — в один ряд
      const row = await p.$$eval('#out .grid3 > .card', c => ({ n: c.length, one: new Set(c.map(e => Math.round(e.getBoundingClientRect().top))).size === 1 }));
      if (row.n !== 3 || !row.one) errs.push(`[desktop] ряд из трёх блоков: ${JSON.stringify(row)}`);
    }
    const order = await p.evaluate(() => orderText());
    if (!/ЗАКАЗ 1:/.test(order) || /ФИО/.test(order)) errs.push(`[${tag}] текст заказа`);
    await p.click('#copyBtn');
    // шкала как в бланке: выбор зоны кликом, повторный клик по зоне значения — сброс
    await p.click('#an [data-seg="os"][data-k="z1"]');
    const osCur = await p.$eval('#an .sw.cur [data-seg="os"]', e => e.dataset.k);
    await p.click('#an [data-seg="os"][data-k="z2"]');
    const osBack = await p.$eval('#an .sw.cur [data-seg="os"]', e => e.dataset.k);
    if (osCur !== 'z1' || osBack !== 'z2') errs.push(`[${tag}] выбор зоны на шкале: ${osCur} → ${osBack}`);
    // шкалы как на бланке MITOLAB: все зоны закрашены цветами лаборатории, подписи над полосой
    const sc = await p.evaluate(() => {
      const pal = ['rgb(100, 244, 28)', 'rgb(254, 203, 37)', 'rgb(255, 174, 0)', 'rgb(253, 23, 23)', 'rgb(122, 0, 0)'];
      const segs = [...document.querySelectorAll('#an .ind .seg')];
      return { n: segs.length, bad: segs.filter(s => !pal.includes(getComputedStyle(s).backgroundColor)).length,
        labels: document.querySelectorAll('#an .ind .slab').length,
        above: [...document.querySelectorAll('#an .ind .sw')].every(w => w.querySelector('.slab').getBoundingClientRect().bottom <= w.querySelector('.seg').getBoundingClientRect().top + 1),
        cut: [...document.querySelectorAll('#an .slab')].filter(e => e.scrollWidth > e.clientWidth + 1).length };
    });
    if (sc.bad || sc.n !== sc.labels || !sc.above || sc.cut) errs.push(`[${tag}] шкалы: ${JSON.stringify(sc)}`);
    // отправка в конструктор заказов: формат ni-order, событие и черновик
    await p.evaluate(() => { window.__got = null; document.addEventListener('ni-order', e => { window.__got = e.detail; }, { once: true }); });
    await p.click('#sendBtn');
    const sent = await p.evaluate(() => ({ ev: window.__got && window.__got.orders.length, draft: JSON.parse(localStorage.getItem('ni_order_draft') || 'null'), prods: document.querySelectorAll('#out .prod').length }));
    if (!sent.ev || !sent.draft || sent.draft.type !== 'ni-order' || sent.draft.orders.length !== sent.prods) errs.push(`[${tag}] отправка в конструктор: ${JSON.stringify({ ev: sent.ev, prods: sent.prods })}`);
    if (tag === 'desktop') {
      console.log('дата:', date.trim(), '| значения:', vals.join(' '), '| итог:', title);
      console.log('блоки:', heads.join(', '));
      console.log('1-й этап:', mols.length, 'молекул | капсул за приём:', caps.join(', '), '| таурин 300 мг →', tz);
      console.log('в конструктор:', sent.draft.orders.map(o => `${o.form} ${o.slot} ×${o.items.length}`).join('; '));
    }
    if (out) await p.screenshot({ path: `${out}/mito-${tag}.png`, fullPage: true });
    // 4. повторный анализ: тот же отчёт → динамика «без изменений», продолжение 1-го этапа
    await p.selectOption('#an [data-zone="c4"]', '');
    await p.setInputFiles('#pdf2', pdf);
    await p.waitForFunction(() => /повторный/.test(document.querySelector('#anDate').textContent), null, { timeout: 30000 });
    const t2 = await p.textContent('#out .stage h2');
    const trends = await p.$$eval('#an .zc .sev, #an .ind .sev', x => x.length);
    if (!/Продолжение 1-го этапа/.test(t2)) errs.push(`[${tag}] повторный анализ: ${t2}`);
    if (trends) errs.push(`[${tag}] у одинаковых отчётов есть отметки динамики`);
    if (tag === 'desktop') console.log('повторный анализ:', t2, '| отметок динамики (тот же отчёт):', trends);
    // 5. другие комплектации
    for (const [v, n] of [['light', 5], ['pro', 12]]) {
      await p.setInputFiles('#pdf1', vpdf[v]);
      await p.waitForFunction(x => document.querySelector('#variant').value === x, v, { timeout: 30000 });
      const k = await p.$$eval('#an .ind, #an .zc', x => x.length), m = await p.$$eval('#out .st tbody tr', x => x.length);
      if (k !== n || !m) errs.push(`[${tag}] ${v}: показателей ${k}, молекул ${m}`);
      if (tag === 'desktop') console.log(`${v}: показателей ${k}, молекул в 1-м этапе ${m}`);
    }
    await p.selectOption('#variant', 'max');
    if ((await p.$$eval('#an .ind, #an .zc', x => x.length)) !== 15) errs.push(`[${tag}] ручной выбор комплектации`);
    // 6. образец без PDF, ширина страницы
    await p.goto(URL); await p.click('#demoBtn'); await p.waitForSelector('#out .st');
    const sw = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (sw > 0) errs.push(`[${tag}] горизонтальная прокрутка ${sw}px`);
    if ((await p.title()) !== 'Митобустеры') errs.push(`[${tag}] заголовок страницы: ${await p.title()}`);
    if (tag === 'mobile') { // строки этапа — карточки, без прокрутки таблицы вбок, поля ≥ 16 px
      const m = await p.evaluate(() => {
        const w = document.querySelector('#out .stage .tbl-wrap'), tr = document.querySelector('#out .st tbody tr');
        const small = [...document.querySelectorAll('#out select, #out input, .bar select, .bar input:not([type=checkbox]):not([type=file]), #an select')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).length;
        return { over: w.scrollWidth - w.clientWidth, disp: getComputedStyle(tr).display, small };
      });
      if (m.over > 0 || m.disp !== 'block' || m.small) errs.push(`[mobile] карточки этапа: ${JSON.stringify(m)}`);
      if (out) await p.screenshot({ path: `${out}/mito-mobile-final.png`, fullPage: true });
    }
    await p.close();
  }
  // 7. страница работает там, где веб-воркеры запрещены; в HTML нет управляющих байтов
  { const p = await b.newPage(); p.on('pageerror', e => errs.push(`[без воркеров] ${e.message}`));
    await p.addInitScript(() => { window.Worker = undefined; });
    await p.goto(URL); await p.setInputFiles('#pdf1', pdf);
    await p.waitForSelector('#out .st', { timeout: 30000 }).catch(() => errs.push('[без воркеров] PDF не прочитан'));
    console.log('без воркеров: шкал', await p.$$eval('#an .bub', x => x.length));
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'latin1'))) errs.push('в index.html есть управляющие байты');
    await p.close(); }
  await b.close();
  console.log(errs.length ? 'ОШИБКИ:\n' + errs.join('\n') : 'Ошибок в консоли нет');
  process.exit(errs.length ? 1 : 0);
})();
