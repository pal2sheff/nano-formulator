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
    await p.waitForSelector('#out .gs', { timeout: 30000 });
    const vals = await p.$$eval('#an .bub', x => x.map(e => e.textContent.replace(/\s/g, '')));
    const variant = await p.$eval('#variant', e => e.value);
    const nInd = await p.$$eval('#an .ind, #an .zc', x => x.length);
    const date = await p.textContent('#anDate');
    const title = await p.textContent('#out .stage h2');
    const mols = await p.$$eval('#out .screen:nth-of-type(1) .r .rn', x => x.map(e => e.textContent.trim()));
    const caps = await p.$$eval('#out .screen:nth-of-type(1) .g .t', x => x.map(e => e.textContent).filter(t => /капс/.test(t)).map(t => +t.match(/(\d+) капс/)[1]));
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
    const tz = await p.evaluate(() => { const i = document.querySelector('#out [data-amt^="Таурин|"]'), z = i && i.closest('.r').querySelector('.z'); return z ? z.textContent : 'профилактическая'; });
    await p.click('#out [data-rm="Каталаза"]');
    await p.click('#out [data-add="Мелатонин"]');
    const mols2 = await p.$$eval('#out .screen:nth-of-type(1) .r .rn', x => x.map(e => e.textContent.trim()));
    if (mols2.includes('Каталаза') || !mols2.includes('Мелатонин')) errs.push(`[${tag}] убрать/добавить не сработало`);
    if (!(await p.$('#out [data-add="Каталаза"]'))) errs.push(`[${tag}] убранную молекулу нельзя вернуть`);
    await p.selectOption('#an [data-zone="c4"]', 'z1');
    // 3. без пометок и несовместимого: только стек, схема, удачные сочетания, варианты
    const txt = await p.textContent('#out');
    const heads = await p.$$eval('#out h2', x => x.map(e => e.textContent));
    if (/осторожно|запрет|Исключено|Не в норме|решение за врачом/i.test(txt) || await p.$('#out .fnd') || await p.$('.tabs'))
      errs.push(`[${tag}] на странице остались пометки: ${(txt.match(/.{0,30}(осторожно|запрет|Исключено|Не в норме|решение за врачом).{0,30}/i) || [''])[0]}`);
    if (!heads.includes('Удачные сочетания') || !heads.includes('Варианты дополнения')) errs.push(`[${tag}] блоки: ${heads.join(', ')}`);
    // каждый этап — свой экран: состав, сочетания и варианты в одном поле зрения
    const scr = await p.$$eval('#out .screen', ss => ss.map(s => ({
      h: [...s.querySelectorAll('h2')].map(e => e.textContent.trim().replace(/ —.*/, '')),
      one: new Set([...s.children].map(e => Math.round(e.getBoundingClientRect().top))).size === 1 })));
    if (scr.length < 2 || scr.some(s => (tag === 'desktop' && !s.one) || s.h.length !== 3 || s.h[1] !== 'Удачные сочетания' || s.h[2] !== 'Варианты дополнения'))
      errs.push(`[${tag}] экраны этапов: ${JSON.stringify(scr)}`);
    // «+» во 2-м этапе добавляет молекулу во 2-й этап, а не в 1-й
    const n2 = await p.$$eval('#out .screen:nth-of-type(2) .r', x => x.length), n1 = await p.$$eval('#out .screen:nth-of-type(1) .r', x => x.length);
    await p.click('#out .screen:nth-of-type(2) .side [data-add2]'); await p.waitForTimeout(400);
    const a2 = await p.evaluate(() => [document.querySelectorAll('#out .screen:nth-of-type(1) .r').length, document.querySelectorAll('#out .screen:nth-of-type(2) .r').length]);
    if (a2[0] !== n1 || a2[1] !== n2 + 1) errs.push(`[${tag}] добавление во 2-й этап: ${n1}/${n2} → ${a2.join('/')}`);
    // единый блок: заказы с составом, в строке нет полей, форма и приём — по клику
    const st = await p.evaluate(() => ({
      groups: document.querySelectorAll('#out .screen:nth-of-type(1) .g').length, rows: document.querySelectorAll('#out .screen:nth-of-type(1) .r').length,
      fields: document.querySelectorAll('#out .r select').length,
      inputs: [...new Set([...document.querySelectorAll('#out .r .d input')].map(e => Math.round(e.getBoundingClientRect().width)))].length,
      headers: [...document.querySelectorAll('#out .g .gh')].every(h => h.querySelector('.no') && h.querySelector('.t')),
      old: !!document.querySelector('#out .sched, #out .prod, #out table.st'),
    }));
    if (!st.groups || !st.rows || st.fields || st.inputs !== 1 || !st.headers || st.old) errs.push(`[${tag}] блок этапа: ${JSON.stringify(st)}`);
    await p.click('#out .r .rn');
    const ed = await p.$$eval('#out .r.open .redit select', s => s.length);
    if (ed < 3) errs.push(`[${tag}] правка строки: полей ${ed}`);
    await p.click('#out .r.open .rn');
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
    const sent = await p.evaluate(() => ({ ev: window.__got && window.__got.orders.length, draft: JSON.parse(localStorage.getItem('ni_order_draft') || 'null'), prods: document.querySelectorAll('#out .screen:nth-of-type(1) .g').length }));
    if (!sent.ev || !sent.draft || sent.draft.type !== 'ni-order' || sent.draft.orders.length !== sent.prods) errs.push(`[${tag}] отправка в конструктор: ${JSON.stringify({ ev: sent.ev, prods: sent.prods })}`);
    if (tag === 'desktop') {
      console.log('дата:', date.trim(), '| значения:', vals.join(' '), '| итог:', title);
      console.log('блоки:', heads.join(', '));
      console.log('1-й этап:', mols.length, 'молекул, заказов', await p.$$eval('#out .screen:nth-of-type(1) .g', x => x.length), '| капсул за приём:', caps.join(', '), '| таурин 300 мг →', tz);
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
      const k = await p.$$eval('#an .ind, #an .zc', x => x.length), m = await p.$$eval('#out .screen:nth-of-type(1) .r', x => x.length);
      if (k !== n || !m) errs.push(`[${tag}] ${v}: показателей ${k}, молекул ${m}`);
      if (tag === 'desktop') console.log(`${v}: показателей ${k}, молекул в 1-м этапе ${m}`);
    }
    await p.selectOption('#variant', 'max');
    if ((await p.$$eval('#an .ind, #an .zc', x => x.length)) !== 15) errs.push(`[${tag}] ручной выбор комплектации`);
    // 6. образец без PDF, ширина страницы
    await p.goto(URL); await p.click('#demoBtn'); await p.waitForSelector('#out .gs');
    const sw = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (sw > 0) errs.push(`[${tag}] горизонтальная прокрутка ${sw}px`);
    if ((await p.title()) !== 'Митобустеры') errs.push(`[${tag}] заголовок страницы: ${await p.title()}`);
    if (tag === 'mobile') { // строки видны целиком, поля не мельче 16 px
      const m = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: [...document.querySelectorAll('#out .r .d input, .bar select, .bar input:not([type=checkbox]):not([type=file]), #an select')].filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).length }));
      if (m.over > 0 || m.small) errs.push(`[mobile] строки этапа: ${JSON.stringify(m)}`);
      if (out) await p.screenshot({ path: `${out}/mito-mobile-final.png`, fullPage: true });
    }

    await p.close();
  }
  // 7. страница работает там, где веб-воркеры запрещены; в HTML нет управляющих байтов
  { const p = await b.newPage(); p.on('pageerror', e => errs.push(`[без воркеров] ${e.message}`));
    await p.addInitScript(() => { window.Worker = undefined; });
    await p.goto(URL); await p.setInputFiles('#pdf1', pdf);
    await p.waitForSelector('#out .gs', { timeout: 30000 }).catch(() => errs.push('[без воркеров] PDF не прочитан'));
    console.log('без воркеров: шкал', await p.$$eval('#an .bub', x => x.length));
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'latin1'))) errs.push('в index.html есть управляющие байты');
    await p.close(); }
  await b.close();
  console.log(errs.length ? 'ОШИБКИ:\n' + errs.join('\n') : 'Ошибок в консоли нет');
  process.exit(errs.length ? 1 : 0);
})();
