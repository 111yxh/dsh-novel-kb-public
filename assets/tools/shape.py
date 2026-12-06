# -*- coding: utf-8 -*-
"""结构同构检测（shape.py）
看连续几章的"骨架"是不是一个模子：开头类型、收尾类型、场景数、对白%、段均、句长抖动。
用法：
  shape.py --drafts "<正文目录>" [--n 4] [--json]

输出一张表 + 一段判词。判词只在"开头类型与收尾类型都与上一章相同"时告警（同构）。
"""
import io
import json
import os
import re
import statistics
import sys

HAN = re.compile(r"[\u4e00-\u9fff]")
QUOTE = re.compile(r"[\u201c\u300c]")
TIME_WORDS = (
    "清晨", "早上", "上午", "中午", "下午", "傍晚", "夜里", "晚上", "半夜", "凌晨",
    "第二天", "那天", "后来", "半小时", "十分钟", "一路", "车上", "回来", "到家",
)
END_WORDS = ("就这样", "以后", "从此", "终于", "一切", "慢慢", "后来", "原来")


def read(p):
    return io.open(p, encoding="utf-8").read()


def prose(text):
    t = text.split("\n## 本章自检")[0]
    t = t.split("\n## 自检")[0]
    return t


def paras(text):
    body = prose(text)
    return [p.strip() for p in body.split("\n") if p.strip() and not p.strip().startswith("#")]


def opening_type(para):
    s = para
    if QUOTE.match(s) or s.startswith("\u201c"):
        return "对白"
    if any(w in s[:14] for w in TIME_WORDS):
        return "时间"
    if any(w in s[:14] for w in END_WORDS):
        return "回望"
    if re.search(r"[他她]?(把|拿|推|拉|走|坐|站|看|摸|抬|低|转|伸)", s[:18]):
        return "动作"
    return "物件/描写"


def ending_type(para):
    s = para.rstrip()
    if QUOTE.search(s[-1:]) or s.endswith("\u201d"):
        return "对白"
    if len(HAN.findall(s)) <= 12:
        return "短句"
    if any(s.endswith(w) or s.endswith(w + "。") for w in END_WORDS):
        return "回望"
    if "。" in s:
        return "叙述收束"
    return "其他"


def metrics(text):
    ps = paras(text)
    n = len(ps)
    chars = len(HAN.findall(prose(text)))
    dlg = [p for p in ps if p.startswith("\u201c") or p.startswith("\u300c")]
    lens = [len(HAN.findall(p)) for p in ps if HAN.search(p)]
    return {
        "段数": n,
        "汉字数": chars,
        "段均": round(chars / n, 1) if n else 0,
        "纯对话%": round(len(dlg) * 100.0 / n, 1) if n else 0.0,
        "句长抖动": round(statistics.pstdev(lens), 1) if len(lens) > 2 else 0.0,
        "开头": opening_type(ps[0]) if ps else "",
        "收尾": ending_type(ps[-1]) if ps else "",
        "首句": ps[0][:26] if ps else "",
        "末句": ps[-1][:26] if ps else "",
    }


def chapters(drafts_dir, n):
    files = []
    for f in os.listdir(drafts_dir):
        if re.match(r"^ch[0-9]{3,4}.*\.md$", f) and not re.search(r"\.(orig|p[0-9])\.md$", f):
            files.append(f)
    files.sort()
    return files[-n:]


def main():
    args = sys.argv[1:]
    d = ""
    n = 4
    as_json = "--json" in args
    for i, a in enumerate(args):
        if a == "--drafts" and i + 1 < len(args):
            d = args[i + 1]
        if a == "--n" and i + 1 < len(args):
            n = int(args[i + 1])
    if not d:
        print('用法：shape.py --drafts "<正文目录>" [--n 4] [--json]')
        return
    rows = []
    for f in chapters(d, n):
        m = metrics(read(os.path.join(d, f)))
        m["file"] = f
        rows.append(m)
    if as_json:
        print(json.dumps(rows, ensure_ascii=False, indent=2))
        return
    print("%-24s %5s %5s %6s %7s %6s  %-7s %-8s" % ("章", "汉字", "段数", "段均", "纯对话%", "抖动", "开头", "收尾"))
    for r in rows:
        print("%-24s %5d %5d %6.1f %7.1f %6.1f  %-7s %-8s"
              % (r["file"][:24], r["汉字数"], r["段数"], r["段均"], r["纯对话%"], r["句长抖动"], r["开头"], r["收尾"]))
    print("")
    same = 0
    for i in range(1, len(rows)):
        if rows[i]["开头"] == rows[i - 1]["开头"] and rows[i]["收尾"] == rows[i - 1]["收尾"]:
            same += 1
            print("[同构] %s 与 %s 都是「%s开头 → %s收尾」，换一种：开头别用%s，收尾别用%s。"
                  % (rows[i]["file"][:12], rows[i - 1]["file"][:12],
                     rows[i]["开头"], rows[i]["收尾"], rows[i]["开头"], rows[i]["收尾"]))
    if rows:
        tops = [r["开头"] for r in rows]
        print("")
        if len(set(tops)) == 1 and len(rows) >= 3:
            print("判词：近 %d 章全部是「%s」开头——这是最容易被读者看出来的重复。" % (len(rows), tops[0]))
        elif same == 0:
            print("判词：近 %d 章没有相邻同构。" % len(rows))
        else:
            print("判词：近 %d 章有 %d 处相邻同构，至少换掉一处。" % (len(rows), same))


if __name__ == "__main__":
    main()
