# -*- coding: utf-8 -*-
"""重复词雷达 + 末句检测（写作端自查，不判定好坏，只报数）

用法：
    python check_words.py 草稿.md
    python check_words.py 草稿.md --json
    python check_words.py 目录/            # 批量扫该目录下所有 .md（不看 .check.json）

输出（同时写 <草稿>.words.json）：
    chars / paras / avg_para        篇幅
    ai_words                        常见"AI 腔"词频（每千字），仅提示
    repeated_phrases                重复 6-gram（同一段话自己复读）
    repeated_para_starts            段落开头前 6 字重复
    last_line                       末句 + 是否总结句
    objects_hit                     本章用到的"可复述物件"
"""
import sys, json, re, os
from collections import Counter

AI_WORDS = ['忽然', '顿时', '缓缓', '不禁', '微微', '仿佛', '似乎', '莫名', '不由得',
            '一瞬间', '气氛', '氛围', '眼神里', '心里一紧', '说不出的', '几乎同时']
SUMMARY_TAIL = ['就这样', '终于', '一切', '以后的日子', '未来的', '从此', '这就是']
OBJECTS = ['排骨', '菜刀', '钥匙', '伞', '围巾', '糖', '药', '碗', '筷子', '热水', '拖鞋',
           '手套', '西瓜', '鸡蛋', '台灯', '毛毯', '保温杯', '饭盒', '手表', '窗帘', '镜子',
           '枕头', '书包', '校服', '手机', '发绳', '耳钉', '围裙']


def strip_appendix(text):
    """只量正文：把「回执 / 自检」之后的东西全切掉（回执里会复述被查的词，不切会自己告自己）。"""
    cuts = []
    for mk in ("\n## 本章自检", "\n## 自检", "\n## 回执"):
        i = text.find(mk)
        if i >= 0:
            cuts.append(i)
    m = re.search(r"\n>+\s*(\u672c\u7ae0\u81ea\u68c0|\u56de\u6267|\u6309\u4f60\u7684\u6539\u6cd5|17 \u53f7\u81ea\u67e5)", text)
    if m:
        cuts.append(m.start())
    return text[:min(cuts)] if cuts else text


def paragraphs(text):
    out = []
    for raw in text.split('\n'):
        s = raw.strip()
        if not s or s.startswith('#') or s.startswith('>') or s.startswith('*'):
            continue
        if s.startswith('|') or s.startswith('---'):
            continue
        out.append(s)
    return out


def scan(path):
    text = strip_appendix(open(path, encoding='utf-8').read())
    paras = paragraphs(text)
    chars = sum(len(p) for p in paras)
    per_k = max(chars / 1000.0, 0.001)

    ai = {}
    for w in AI_WORDS:
        c = text.count(w)
        if c:
            ai[w] = {'n': c, 'per_k': round(c / per_k, 1)}

    # 重复 6-gram（只看中文串）
    grams = Counter()
    for p in paras:
        zh = re.sub(r'[^\u4e00-\u9fff]', '', p)
        for i in range(len(zh) - 5):
            grams[zh[i:i + 6]] += 1
    repeated = [{'gram': g, 'n': n} for g, n in grams.most_common(40) if n >= 3][:12]

    # 段落开头重复
    heads = Counter(p[:6] for p in paras if len(p) >= 6)
    heads_rep = [{'head': h, 'n': n} for h, n in heads.most_common(10) if n >= 2]

    last = paras[-1] if paras else ''
    tail_hit = [w for w in SUMMARY_TAIL if w in last]

    objs = [o for o in OBJECTS if o in text]

    return {
        'file': os.path.basename(path),
        'chars': chars,
        'paras': len(paras),
        'avg_para': round(chars / len(paras), 1) if paras else 0,
        'ai_words': ai,
        'repeated_phrases': repeated,
        'repeated_para_starts': heads_rep,
        'last_line': {'text': last[-80:], 'summary_tail': tail_hit},
        'objects_hit': objs,
    }


def report(r):
    print('=' * 60)
    print(f"{r['file']}  {r['chars']} 字 / {r['paras']} 段 / 段均 {r['avg_para']} 字")
    if r['ai_words']:
        print('AI 腔词（每千字）：' + '  '.join(f"{k}×{v['n']}({v['per_k']})" for k, v in
                                          sorted(r['ai_words'].items(), key=lambda x: -x[1]['n'])))
    else:
        print('AI 腔词：无')
    if r['repeated_phrases']:
        print('自我复读（6 字串出现 ≥3 次）：')
        for x in r['repeated_phrases'][:8]:
            print(f"   {x['gram']}  ×{x['n']}")
    else:
        print('自我复读：无（好）')
    if r['repeated_para_starts']:
        print('段落开头重复：' + '  '.join(f"{x['head']}×{x['n']}" for x in r['repeated_para_starts']))
    print('末句：' + r['last_line']['text'])
    if r['last_line']['summary_tail']:
        print('   ⚠ 末句像总结句（' + '、'.join(r['last_line']['summary_tail']) + '）——建议停在动作或物件上')
    print('物件：' + ('、'.join(r['objects_hit']) if r['objects_hit'] else '⚠ 本章没有可复述的具体物件'))


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    as_json = '--json' in sys.argv
    if not args:
        print(__doc__)
        return
    target = args[0]
    files = []
    if os.path.isdir(target):
        for n in sorted(os.listdir(target)):
            if n.endswith('.md') and not n.startswith('_'):
                files.append(os.path.join(target, n))
    else:
        files = [target]
    results = []
    for f in files:
        r = scan(f)
        results.append(r)
        with open(f[:-3] + '.words.json' if f.endswith('.md') else f + '.words.json',
                  'w', encoding='utf-8') as w:
            json.dump(r, w, ensure_ascii=False, indent=2)
        if not as_json:
            report(r)
    if as_json:
        print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
