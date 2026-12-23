# Митобустеры (МИТОпаспорт → стек)

`index.html` — одна страница, работает офлайн (база, движок, pdf.js и шрифты встроены). Врач загружает PDF-отчёт MITOLAB; модуль распознаёт зоны показателей, по правилам врача (только `data/rules_source.xlsx`) подбирает молекулы каталога Nano Identica, делит стек на этапы, проставляет дозы, раскладывает по формам и приёмам и проверяет итог врачебным движком. Данные пациента никуда не отправляются; ФИО, телефон и дата рождения не извлекаются.

Комплектации бланка MITOLAB — MITO Light (ФАН), Standart, Pro, Max (`data/mito_config.json` → `variants`): определяются по найденным показателям, врач может выбрать вручную; показатели вне комплектации в подборе не участвуют. НАДН в условных единицах (Standart) не переводится в зоны — зону выбирает врач. Тесты комплектаций — на бланках, построенных из образца Max (`test/variants.js`); настоящими бланками Light / Standart / Pro модуль ещё не проверен.

Ядро, правила и база — из `../compat-calc`, врачебный движок (`analyzeDoc`, противопоказания, время приёма, формы) — из `../doctor`. Своё — в `src/`:
- `mito-parse.js` — разбор PDF (pdf.js), комплектация и зоны показателей;
- `mito-engine.js` — сведение правил: баллы, запреты (переносят молекулу во 2-й этап), осторожность, комбинации, группы, дубли, пациент, этапы, динамика, сочетания (`mitoCombos`), полный набор бустеров для любой комплектации (`MITO_ALL`);
- `mito-pack.js` — дозы (не выше UL), формы, капсулы (≤ 700 мг, ≤ 2 за приём), приёмы, текст заказа и его формат для конструктора;
- `mito-ui.js`, `mito.css`, `template.html` — интерфейс в стиле сайта: шкалы показателей как в бланке и единый блок этапа (заказы с составом, правка по клику).

Данные: `data/rules_source.xlsx` (правила врача) → `data/mito_rules.json` (генерируется), `data/name_map.json` (названия Excel → каталог, группы), `data/mito_config.json` (параметры сведения, раскладки, комплектации и цвета шкал как на mitolab.kz), `data/known_headings.txt`.

    npm install                   # один раз: pdf.js (pdfjs-dist 3.11.174) для встраивания
    node build.js                 # собрать index.html
    npm test                      # тесты (node --test test/mito.test.js)
    node test/browser.js          # проверка в Chromium: образец печатается в PDF и загружается на страницу

Обновление правил: врач правит Excel →

    python3 tools/import_rules.py data/rules_source.xlsx data/name_map.json data/mito_rules.json
    node build.js

Скрипт печатает строки, которые не удалось сопоставить, и новые подзаголовки блоков: новую молекулу — в `name_map.json`, настоящий подзаголовок — в `known_headings.txt`. Если меняется результат на образце, обновить эталон `fixtures/expected_stack_2026-01-30.json` (тест «эталон стека» покажет разницу).

## Передача в конструктор заказов

Кнопка «Отправить в конструктор заказов» собирает заказ (`mitoOrderPayload` в `src/mito-pack.js`) и передаёт его так (`mitoSendOrder` в `src/mito-ui.js`):
1. если на странице есть функция `window.niOrderConstructor(payload)` — вызывает её (сюда подключится модуль конструктора сайта);
2. если страница встроена во фрейм — `window.parent.postMessage({ type: 'ni-order', payload }, '*')`;
3. всегда — событие `ni-order` на `document` (`event.detail = payload`), `window.NI_ORDER` и черновик в `localStorage['ni_order_draft']`.

Формат `ni-order` v1 (персональных данных нет, только дата анализа):

```json
{ "type": "ni-order", "version": 1, "source": "mitoboosters",
  "analysis": { "date": "30.01.2026", "variant": "MITO Max" }, "stage": 1, "weeks": 10, "control": "26.01.2027", "unlim": false,
  "orders": [ { "no": 1, "form": "СЛ", "formName": "Сублингвальная форма (капли)", "slot": "morning", "food": "any",
                "perIntake": { "drops": 30, "ml": 1.5 },
                "items": [ { "n": "Таурин", "id": "taurine", "amt": 50, "unit": "мг", "zone": "prof" } ] } ],
  "stage2": ["NMN (Никотинамидмононуклеотид)", "Цитиколин"] }
```

`form` — код формы каталога (`SITE.forms`), `n` — ключ `SITE.mols`, `amt` — суточная доза в единицах каталога `unit`, `slot` — `morning` / `day` / `evening`, `food` — `empty` / `food` / `any`.
