#!/usr/bin/env python3
"""Excel-правила МИТОпаспорта → data/mito_rules.json.

Запуск из папки mito-stack:
    python3 tools/import_rules.py data/rules_source.xlsx data/name_map.json data/mito_rules.json

Источник правил — только Excel врача. Скрипт ничего не придумывает: строки,
которые не удалось сопоставить с каталогом, попадают в "unmapped" и выводятся
в консоль — их нужно добавить в name_map.json.
"""
import json
import re
import sys

import openpyxl

IND = [  # порядок блоков в Excel → id показателя
    ('phag', 'Фагоцитоз (латексный тест)'),
    ('nst', 'Кислородный и энергетический обмен (НСТ-тест)'),
    ('os', 'Оксидативный стресс'),
    ('ca', 'Кальциевый стресс'),
    ('prot', 'Белковый обмен'),
    ('mito', 'Митохондриальная активность'),
    ('nadh', 'Уровень внутриклеточного накопления НАДН'),
    ('c1', 'Комплекс I (НАДН-редуктаза)'),
    ('c2', 'Комплекс II (сукцинатдегидрогеназа)'),
    ('c3', 'Комплекс III (цитохром bc₁)'),
    ('c4', 'Комплекс IV (цитохром с-оксидаза)'),
    ('c5', 'Комплекс V (АТФ-синтаза)'),
    ('memb', 'Митохондриальная мембрана'),
    ('stress', 'Митохондриальная реакция на клеточный стресс'),
    ('nonmito', 'Немитохондриальное дыхание'),
    ('grv_e', 'ГРВ энергия'),
    ('grv_s', 'ГРВ стресс'),
]
HEADINGS = set()  # строки, принятые за подзаголовки блоков
NUMERIC = {'phag', 'nst', 'os', 'ca', 'prot', 'mito', 'nadh', 'grv_e', 'grv_s'}
QUOTES = str.maketrans({'“': '«', '”': '»', '"': '«', '\xa0': ' '})


def norm(s):
    return re.sub(r'\s+', ' ', s.translate(QUOTES)).strip().lower()


def split_name(line):
    """'Глутатион (S-Acetyl / Nano-) — пояснение' → ('глутатион', ['S-Acetyl / Nano-', 'пояснение'])."""
    quals = re.findall(r'\(([^()]*)\)', line)
    base = re.sub(r'\s*\([^()]*\)\s*', ' ', line)
    if ' — ' in base:
        base, tail = base.split(' — ', 1)
        quals.append(tail.strip())
    return norm(base).strip(' .;:'), [q.strip() for q in quals if q.strip()]


def qual_flags(quals):
    t = ' '.join(quals).lower()
    f = {}
    if re.search(r'очень низк|микродоз|низк', t):
        f['dose'] = 'sub'
    elif re.search(r'средн|умеренн', t):
        f['dose'] = 'prof'
    if re.search(r'высок', t):
        f['high_only'] = True
    if 'только после' in t:
        f['stage'] = 2
    if 'ночью' in t:
        f['time'] = 'evening'
    if re.search(r'если|без показаний|без строгих показаний|при ', t):
        f['cond'] = True
    return f


def resolve(key, names):
    seen = set()
    while key in names and 'alias' in names[key] and key not in seen:
        seen.add(key)
        extra = names[key]
        key = extra['alias']
        if key not in names:
            return None
        if 'qual' in extra or 'review' in extra:
            ent = dict(names[key])
            ent.update({k: v for k, v in extra.items() if k in ('qual', 'review')})
            return ent
    return names.get(key)


def parse_list(cell, names, unmapped, where):
    if not cell:
        return []
    items, heading, tier = [], None, None
    for raw in str(cell).split('\n'):
        line = raw.replace('•', '').replace('\t', ' ').strip()
        if not line:
            continue
        key, quals = split_name(line)
        ent = resolve(key, names)
        if not ent:
            if len(line) < 70 and not re.search(r'[,+]', key):
                heading = line.rstrip(':')
                HEADINGS.add(heading)
                tier = 1 if re.search(r'1-й эшелон|приоритет', heading, re.I) else 2 if '2-й эшелон' in heading else tier
                continue
            unmapped.append({'where': where, 'line': line})
            continue
        if ent.get('qual'):
            quals = quals + [ent['qual']]
        it = {'raw': line, 'key': key}
        for k in ('cat', 'group', 'outside', 'combo', 'warn', 'review'):
            if k in ent:
                it[k] = ent[k]
        if quals:
            it['note'] = '; '.join(quals)
        it.update(qual_flags(quals))
        if heading:
            it['heading'] = heading
            hf = qual_flags([heading])  # «Энергия — очень умеренно», «Редокс-поддержка (аккуратно)»
            if 'dose' in hf and 'dose' not in it:
                it['dose'] = hf['dose']
            if re.search(r'аккуратно', heading, re.I) and 'dose' not in it:
                it['dose'] = 'sub'
            if re.search(r'если есть параллельно os', heading, re.I):
                it['if'] = 'os_high'  # активно, только если оксидативный стресс вне нормы
        if tier:
            it['tier'] = tier
        if not any(json.dumps(x.get('cat') or x.get('outside') or x.get('combo') or x.get('warn'), ensure_ascii=False) ==
                   json.dumps(it.get('cat') or it.get('outside') or it.get('combo') or it.get('warn'), ensure_ascii=False) for x in items):
            items.append(it)
    return items


def num_range(label):
    m = re.match(r'\s*([\d,\.]+)\s*-\s*([\d,\.]+)', label)
    return [float(m.group(1).replace(',', '.')), float(m.group(2).replace(',', '.'))] if m else None


def main(src, map_path, out_path):
    names = json.load(open(map_path, encoding='utf-8'))
    groups, names = names['groups'], {norm(k): v for k, v in names['names'].items()}
    for v in names.values():
        if 'alias' in v:
            v['alias'] = norm(v['alias'])
    ws = openpyxl.load_workbook(src, data_only=True).active
    v = lambda c, r: ws.cell(r, c).value
    starts = [r for r in range(3, ws.max_row + 1) if v(1, r) is not None]
    starts.append(ws.max_row + 1)
    unmapped, indicators = [], []
    for i, (r0, r1) in enumerate(zip(starts, starts[1:])):
        iid, n = IND[i]
        zones = []
        for r in range(r0, r1):
            label = v(3, r)
            if label is None or str(label).strip() == 'Ед':
                continue
            label = str(label).strip()
            where = f'{iid}:{label}'
            z = {'k': f'z{len(zones) + 1}', 'label': label,
                 'interp': ' '.join(str(x).strip() for x in (v(4, r), v(5, r)) if x),
                 'exam': (str(v(6, r)).strip() if v(6, r) else ''),
                 'rec': parse_list(v(7, r), names, unmapped, where + ':rec'),
                 'caution': parse_list(v(8, r), names, unmapped, where + ':caution'),
                 'forbid': parse_list(v(9, r), names, unmapped, where + ':forbid')}
            if iid in NUMERIC:
                z['range'] = num_range(label)
            z['empty'] = not (z['rec'] or z['caution'] or z['forbid'])
            # первая фраза интерпретации — ключ для распознавания зоны по тексту отчёта
            z['match'] = norm(str(v(4, r) or ''))[:60]
            zones.append(z)
        indicators.append({'id': iid, 'n': n, 'numeric': iid in NUMERIC, 'zones': zones})
    out = {'version': 1, 'source': src.split('/')[-1], 'groups': groups,
           'indicators': indicators, 'unmapped': unmapped}
    json.dump(out, open(out_path, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    filled = sum(not z['empty'] for i in indicators for z in i['zones'])
    total = sum(len(i['zones']) for i in indicators)
    print(f'показателей {len(indicators)}, зон {total}, с молекулами {filled}; не сопоставлено строк: {len(unmapped)}')
    for u in unmapped:
        print('  ?', u['where'], '|', u['line'])
    # новая молекула, не внесённая в name_map.json, была бы молча принята за подзаголовок — показываем новые
    kh_path = map_path.rsplit('/', 1)[0] + '/known_headings.txt'
    try:
        known = set(open(kh_path, encoding='utf-8').read().splitlines())
    except FileNotFoundError:
        known = set()
    new = sorted(HEADINGS - known)
    if new:
        print(f'новые подзаголовки ({len(new)}) — проверьте, что это не молекулы; если всё верно, добавьте их в {kh_path}:')
        for h in new:
            print('  #', h)


if __name__ == '__main__':
    main(*sys.argv[1:4])
