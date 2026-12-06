# -*- coding: utf-8 -*-
"""对话形态检查：人物说话有没有用直接引语（“……”）。

用法：
    python check_quotes.py <草稿.md> [--top 20]

输出两项硬指标 + 「转述嫌疑行」清单，并写 <草稿.md>.quotes.json。
判定口径（与原文基线一致）：
    - 原文对白 25.8% 的段落是对话段；其中 45% 是剧本式 `名字：“……”`
    - 人物说的话必须加全角双引号；只有一笔带过的过场才允许转述
"""
import sys, json, re, os

VERBS = "说|问|答|喊|骂|嘟囔|嘀咕|嚷"
SUSPECT = re.compile(r"(%s)" % VERBS)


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


def analyse(path):
    text = strip_appendix(open(path, encoding="utf-8").read())
    lines = [l.strip() for l in text.replace("\r\n", "\n").split("\n")]
    paras = [l for l in lines if l and not l.startswith("#") and not l.startswith(">")]
    total = len(paras) or 1

    quoted = 0
    pure = 0
    script = 0
    suspect = []
    for p in paras:
        has = "“" in p and "”" in p
        if has:
            quoted += 1
            body = p.strip()
            if body.startswith("“") and body.endswith("”"):
                pure += 1
            if re.match(r"^[^“”]{1,8}：“", body):
                script += 1
        else:
            if SUSPECT.search(p) and len(p) >= 12:
                suspect.append(p)

    res = {
        "文件": os.path.basename(path),
        "段数": total,
        "含引号段%": round(quoted * 100.0 / total, 1),
        "纯对话段%": round(pure * 100.0 / total, 1),
        "剧本式对白": script,
        "剧本式占比%": round(script * 100.0 / (quoted or 1), 1),
        "转述嫌疑行数": len(suspect),
        "基线": {"含引号段%": "约 26", "纯对话段%": "4–26", "剧本式占比%": "35–55"},
    }
    return res, suspect


def main(path, top=20):
    res, suspect = analyse(path)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    if suspect:
        print("\n转述嫌疑行（应改成直接引语）：")
        for s in suspect[:top]:
            print("  - " + s)
    out = path + ".quotes.json"
    try:
        with open(out, "w", encoding="utf-8", newline="\n") as f:
            json.dump({"指标": res, "转述嫌疑行": suspect}, f, ensure_ascii=False, indent=2)
        print("\n[已写入] " + out)
    except Exception as e:
        print("\n[写文件失败] " + str(e))


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    except Exception:
        pass
    args = sys.argv[1:]
    top = 20
    if "--top" in args:
        i = args.index("--top")
        top = int(args[i + 1])
        del args[i:i + 2]
    main(args[0], top)
