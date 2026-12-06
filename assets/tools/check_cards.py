#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_cards.py —— 精读卡片体检：缺章 / 字段不全 / 太短

用法：
    python check_cards.py <精读卡片目录> [--min 120] [--json]

例如：
    python check_cards.py "D:\\dsh\\小说创作\\精读卡片\\人如妖，亦神"

只读，不改任何文件。退出码 0 表示没有缺章；1 表示有缺章（字段不全只报告、不算失败）。
"""
import io
import json
import os
import re
import sys

FIELDS = ['卷', '事', '人', '位移', '物件', '伏笔', '金句', '温度']


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    d = argv[0]
    min_chars = 120
    as_json = '--json' in argv
    if '--min' in argv:
        i = argv.index('--min')
        if i + 1 < len(argv):
            try:
                min_chars = int(argv[i + 1])
            except ValueError:
                pass
    if not os.path.isdir(d):
        print('目录不存在：' + d)
        return 2

    files = [f for f in os.listdir(d) if re.match(r'^ch[0-9]{3,4}.*\.md$', f)]
    nos = {}
    for f in files:
        m = re.match(r'^ch([0-9]{3,4})', f)
        if m:
            nos[int(m.group(1))] = f
    if not nos:
        print('这个目录里没有 chNNNN*.md：' + d)
        return 2

    lo, hi = min(nos), max(nos)
    missing = [n for n in range(lo, hi + 1) if n not in nos]
    thin, nofield = [], []
    for n in sorted(nos):
        p = os.path.join(d, nos[n])
        try:
            t = io.open(p, encoding='utf-8').read()
        except OSError:
            thin.append((n, 0))
            continue
        body = t
        if len(body.strip()) < min_chars:
            thin.append((n, len(body.strip())))
        lack = [k for k in FIELDS if ('- ' + k) not in body and ('- **' + k) not in body]
        if len(lack) >= 3:
            nofield.append((n, lack))

    if as_json:
        print(json.dumps({
            'dir': d, 'cards': len(nos), 'range': [lo, hi],
            'missing': missing, 'thin': [{'ch': n, 'chars': c} for n, c in thin],
            'noField': [{'ch': n, 'lack': l} for n, l in nofield],
        }, ensure_ascii=False, indent=2))
    else:
        print('目录：%s' % d)
        print('卡片：%d 份，范围 ch%04d–ch%04d' % (len(nos), lo, hi))
        if missing:
            print('缺章 %d 个：%s' % (len(missing), ', '.join('ch%04d' % n for n in missing[:40]) + (' …' if len(missing) > 40 else '')))
        else:
            print('缺章：无')
        if thin:
            print('太短（<%d 字）%d 份：%s' % (min_chars, len(thin), ', '.join('ch%04d(%d字)' % (n, c) for n, c in thin[:20])))
        else:
            print('太短：无')
        if nofield:
            print('字段缺三项以上 %d 份：' % len(nofield))
            for n, lack in nofield[:20]:
                print('  ch%04d 缺 %s' % (n, '/'.join(lack)))
        else:
            print('字段：齐全')
        print('')
        print('字段标准：' + ' / '.join('- ' + k for k in FIELDS))
    return 1 if missing else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
