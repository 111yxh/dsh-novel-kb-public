# -*- coding: utf-8 -*-
"""diff_learn.py —— 学改法：把"改前 → 改后"的动手习惯数出来，写进 kb/17-我的改法.md

用法：
  python diff_learn.py pair <改前.md> <改后.md>            # 只打印
  python diff_learn.py pair <改前.md> <改后.md> --append    # 同时记进 17 的表
  python diff_learn.py all [--append]                       # 扫 drafts 目录所有 .orig/.p1..p3 对最终版
"""
import argparse
import difflib
import io
import os
import re

DRAFT = r"D:\dsh\小说创作\续写稿\人如妖，亦神"
KB = r"D:\dsh\小说创作\小说知识库\projects\人如妖，亦神-h7sk\kb"
HAN = re.compile(r"[\u4e00-\u9fff]")

FILLER = ["忽然", "突然", "缓缓", "微微", "轻轻", "淡淡", "静静", "默默", "不禁", "仿佛",
          "似乎", "好像", "顿时", "一瞬间", "下意识", "下意识地", "意味深长", "沉默片刻",
          "深吸一口气", "松一口气", "若有所思", "不知不觉"]
EXPLAIN = re.compile(r"^(那是|这是|意思是|也就是说|换句话说|毕竟|毕竟这|说明|也就是说)")
QUOTE = re.compile(r"[“”]")


def read(p):
    try:
        return io.open(p, encoding="utf-8", errors="replace").read()
    except FileNotFoundError:
        return ""


def paras(t):
    return [x.strip() for x in t.split("\n") if x.strip() and not x.strip().startswith(("#", "|", ">", "---"))]


def learn(old, new):
    a, b = paras(old), paras(new)
    sm = difflib.SequenceMatcher(None, a, b)
    deleted = added = replaced = 0
    for tag, i1, i2, j1, j2 in sm.get_opcodes():
        if tag == "delete":
            deleted += i2 - i1
        elif tag == "insert":
            added += j2 - j1
        elif tag == "replace":
            replaced += max(i2 - i1, j2 - j1)
    ta, tb = "\n".join(a), "\n".join(b)
    filler_a = sum(ta.count(w) for w in FILLER)
    filler_b = sum(tb.count(w) for w in FILLER)
    expl_a = sum(1 for p in a if EXPLAIN.match(p))
    expl_b = sum(1 for p in b if EXPLAIN.match(p))
    q_a, q_b = len(QUOTE.findall(ta)), len(QUOTE.findall(tb))
    return {
        "old_han": len(HAN.findall(ta)), "new_han": len(HAN.findall(tb)),
        "old_p": len(a), "new_p": len(b),
        "deleted": deleted, "added": added, "replaced": replaced,
        "filler_delta": filler_a - filler_b,
        "explain_delta": expl_a - expl_b,
        "quote_delta": (q_b - q_a) // 2,
    }


def fmt_row(name, r):
    return ("| %s | %s→%s 字 | %d | %d | %d | %+d | %+d |"
            % (name, r["old_han"], r["new_han"], r["deleted"], r["added"],
               r["replaced"], r["filler_delta"], r["explain_delta"]))


def append_rows(rows):
    p = os.path.join(KB, "17-我的改法.md")
    t = read(p)
    if not t:
        print("no 17 doc")
        return
    t = t.replace("| （待累积） | | | | | | |", "", 1)
    lines = t.rstrip("\n").split("\n")
    # 找到第五节表格的最后一行
    last = None
    for i, l in enumerate(lines):
        if l.startswith("| ") or l.startswith("|---"):
            last = i
    if last is None:
        lines.append("| 日期 | 对比 | 删句 | 加句 | 换词 | 删副词 | 换解释句 |")
        last = len(lines) - 1
    import datetime
    day = datetime.date.today().isoformat()
    for r in rows:
        lines.insert(last + 1, r.replace("| ", "| %s | " % day, 1))
        last += 1
    io.open(p, "w", encoding="utf-8", newline="\n").write("\n".join(lines) + "\n")
    print("appended %d rows -> %s" % (len(rows), p))


def pairs_all():
    out = []
    for f in sorted(os.listdir(DRAFT)):
        if not f.endswith(".md") or f.endswith(".check.json"):
            continue
        base = f[:-3]
        final = os.path.join(DRAFT, f)
        for suffix in (".orig", ".p3", ".p2", ".p1"):
            cand = os.path.join(DRAFT, base + suffix + ".md")
            if os.path.exists(cand) and os.path.getsize(cand) > 500:
                out.append((os.path.basename(cand), f, cand, final))
                break
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["pair", "all"])
    ap.add_argument("files", nargs="*")
    ap.add_argument("--append", action="store_true")
    a = ap.parse_args()
    rows = []
    if a.cmd == "pair":
        old, new = a.files[0], a.files[1]
        r = learn(read(old), read(new))
        print(fmt_row(os.path.basename(old) + "→" + os.path.basename(new), r))
        print("  删句 %d／加句 %d／换词 %d／删填充词 %+d／换掉解释句 %+d／对白+%d 处"
              % (r["deleted"], r["added"], r["replaced"], r["filler_delta"], r["explain_delta"], r["quote_delta"]))
        rows.append(fmt_row(os.path.basename(old), r))
    else:
        for oldn, newn, old, new in pairs_all():
            r = learn(read(old), read(new))
            print(fmt_row(oldn, r))
            rows.append(fmt_row(oldn, r))
    if a.append and rows:
        append_rows(rows)


if __name__ == "__main__":
    main()
