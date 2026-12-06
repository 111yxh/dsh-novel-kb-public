import re, sys, json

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


def clean(text):
    lines = []
    for ln in text.splitlines():
        s = ln.strip()
        if not s:
            continue
        if s.startswith('#') or s.startswith('>') or s.startswith('---') or s.startswith('|') or s.startswith('```'):
            continue
        lines.append(s)
    return lines

def main(path):
    raw = strip_appendix(open(path, encoding='utf-8').read())
    paras = clean(raw)
    body = ''.join(paras)
    n = len(paras)
    chars = len(body)
    single = 0
    pure_dlg = 0
    env = 0
    for p in paras:
        core = p.rstrip('。！？!?')
        if len(re.split(r'[。！？!?]', core)) == 1:
            single += 1
        if p.startswith('“') and p.endswith('”'):
            pure_dlg += 1
        if '“' not in p and len(p) >= 8 and not re.search(r'[我你他她它]', p):
            env += 1
    half = body.count('...')
    full = body.count('……')
    res = {
        '段数': n,
        '字数': chars,
        '段均': round(chars / n, 2) if n else 0,
        '单句成段%': round(single / n * 100, 1) if n else 0,
        '纯对话%': round(pure_dlg / n * 100, 1) if n else 0,
        '半角三点': half,
        '每千字半角': round(half / chars * 1000, 2) if chars else 0,
        '全角省略': full,
    }
    return res

def _dump(path, data):
    try:
        out = path + ".check.json"
        with open(out, "w", encoding="utf-8", newline="\n") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        print("\n[已写入] " + out)
    except Exception as e:
        print("\n[写文件失败] " + str(e))


def run(path):
    data = main(path)
    if isinstance(data, dict):
        print(json.dumps(data, ensure_ascii=False, indent=2))
        _dump(path, data)


run(sys.argv[1])
