// Сборка модуля «Митобустеры»: node build.js → index.html (один файл, работает офлайн)
// Ядро, правила и база — из ../compat-calc, врачебный движок — из ../doctor (как в doctor/build.js).
// pdf.js (pdfjs-dist, legacy-сборка) и его воркер встраиваются в страницу: npm install один раз.
const fs = require('fs'), path = require('path');
const { SRC, inject } = require('./test/load.js');
const R = (...p) => path.join(__dirname, ...p), T = (...p) => path.join(__dirname, '..', 'compat-calc', ...p), D = (...p) => path.join(__dirname, '..', 'doctor', ...p);
const read = f => fs.readFileSync(f, 'utf8');
const RANGE = { cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116', latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD' };
let ff = '';
for (const [fam, file, ws] of [['IBM Plex Sans', 'ibm-plex-sans', [400, 500, 600]], ['IBM Plex Mono', 'ibm-plex-mono', [400]], ['Unbounded', 'unbounded', [400, 500, 700]]])
  for (const w of ws) for (const sub of ['cyrillic', 'latin']) {
    const b = fs.readFileSync(T('assets/fonts', `${file}-${sub}-${w}-normal.woff2`)).toString('base64');
    ff += `@font-face{font-family:'${fam}';font-style:normal;font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${b}) format('woff2');unicode-range:${RANGE[sub]};}\n`;
  }
// стиль сайта nano-identica, как у врачебной версии (/vrach/)
const css = [ff, read(T('src/style.css')).replace('/*FONTS*/', ''), read(T('src/ctor.css')), read(D('src/doc.css')), read(T('src/ni-theme.css')), read(R('src/mito.css'))].join('\n');
const db = JSON.stringify(JSON.parse(read(T('data/molecules.json'))).map(m => { const o = Object.assign({}, m); delete o.svg; return o; })).replace(/<\//g, '<\\/');
const js = inject(SRC.concat(R('src/mito-ui.js')).map(read).join('\n;\n')).replace(/<\/script/gi, '<\\/script');
const PDF = R('node_modules/pdfjs-dist/legacy/build');
if (!fs.existsSync(PDF)) { console.error('Нет pdfjs-dist: выполните npm install в папке mito-stack'); process.exit(1); }
// управляющие байты внутри строк pdf.js → равнозначные \xNN: в HTML «сырых» управляющих символов быть не должно
const ctl = s => s.replace(/[\x00-\x08\x0e-\x1f\x7f]/g, c => '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0'));
const pdf = ctl(read(path.join(PDF, 'pdf.min.js'))), worker = ctl(read(path.join(PDF, 'pdf.worker.min.js')));
if (/<\/script|[\x0b\x0c]/i.test(pdf + worker)) throw new Error('pdf.js: встраивание небезопасно (</script или управляющие символы)');
// обезличенный образец 30.01.2026 — кнопка «Образец»
const demo = JSON.stringify(JSON.parse(read(R('fixtures/report_2026-01-30.lines.json')))).replace(/<\//g, '<\\/');
const PARTS = { STYLE: css, DB: db, DEMO: demo, PDFWORKER: worker, PDFJS: pdf, JS: js };
// один проход по шаблону: подставленный код повторно не просматривается
const html = read(R('src/template.html')).replace(/\/\*(STYLE|DB|DEMO|PDFWORKER|PDFJS|JS)\*\//g, (_, k) => PARTS[k]);
fs.writeFileSync(R('index.html'), html);
console.log('index.html', (html.length / 1024).toFixed(0) + ' КБ');
