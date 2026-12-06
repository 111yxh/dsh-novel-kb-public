# -*- coding: utf-8 -*-
"""deai_report.py — 按「人味基线」给一章打分：超本书上限 / 超人类对照 分别列出。
用法: python deai_report.py <稿子.md|txt> [--top N] [--json]
依赖: renwei/data/rules.json、renwei-calib-dual.json（同目录）
"""
import json, io, os, re, sys, math
HERE = os.path.dirname(os.path.abspath(__file__))
try:
    rules = json.load(io.open(os.path.join(HERE, "renwei", "data", "rules.json"), encoding="utf-8"))["rules"]
except Exception:
    print("未安装 renwei 词库，人味报告跳过。获取方式：把第三方项目 MAXCUK/renwei 的 data/rules.json 放到 "
          + os.path.join(HERE, "renwei", "data", "rules.json") + " 即可（不随本项目分发，请自行核对其许可证）。")
    raise SystemExit(0)
dual = {x["id"]: x for x in json.load(io.open(os.path.join(HERE, "renwei-calib-dual.json"), encoding="utf-8"))["rules"]}
HAN = re.compile(r"[\u4e00-\u9fff]")
CAT = {"cliche":"套话","structure":"句式","telling":"直给","sublimation":"升华","dialogue":"对话","modifier":"修饰","connector":"连接","residue":"残留"}

# ---- 17 号「我的改法」机器判据 ----
G17 = os.environ.get("KB17") or r"D:\dsh\小说创作\.dsh\common\17-我的改法.md"

def load_rules17(p=G17):
    """从 17-我的改法.md 的 ```rules17 代码块里读：每行 `编号 规则 :: 正则`。"""
    try:
        t = io.open(p, encoding="utf-8").read()
    except OSError:
        return []
    m = re.search(r"```rules17\n([\s\S]*?)```", t)
    if not m: return []
    out = []
    for line in m.group(1).splitlines():
        line = line.strip()
        if not line or line.startswith("#") or " :: " not in line: continue
        head, pat = line.split(" :: ", 1)
        parts = head.split(" ", 1)
        if len(parts) < 2: continue
        no, name = parts[0].strip(), parts[1].strip()
        try:
            rx = re.compile(pat.strip())
        except re.error:
            continue
        out.append({"no": no, "name": name, "pattern": pat.strip(), "rx": rx})
    return out


def disabled_count(p=G17):
    try:
        t = io.open(p, encoding="utf-8").read()
    except OSError:
        return 0
    m = re.search(r"```rules17\n([\s\S]*?)```", t)
    if not m: return 0
    return sum(1 for x in m.group(1).splitlines() if x.strip().startswith("#"))

def split_kept(text):
    """段首 ￥ / ※ / ￥ 的段落是作者要求原样保留的：只统计，不参与判据。"""
    paras = text.split("\n\n")
    kept = [x for x in paras if x.lstrip().startswith(("\uffe5", "\u203b", "\uff05"))]
    body = "\n\n".join(x for x in paras if x not in kept)
    return body, len(kept)


def check_rules17(text, rules=None):
    rules = rules if rules is not None else load_rules17()
    if not rules: return None
    body, kept = split_kept(text)
    hit, rows = 0, []
    for r in rules:
        ms = [x.group(0)[:24] for x in r["rx"].finditer(body)]
        ok = not ms
        hit += 1 if ok else 0
        rows.append({"no": r["no"], "name": r["name"], "ok": ok,
                     "n": len(ms), "samples": ms[:4]})
    need = (len(rules) + 1) // 2
    return {"total": len(rules), "ok": hit, "need": need, "pass": hit >= need,
            "kept": kept, "rows": rows}

def show_rules17(res, top=10):
    if not res: return
    off = disabled_count()
    print("━━ 17 号自查：遵守 %d/%d 条（≥%d 条算过）· %s%s%s" % (
        res["ok"], res["total"], res["need"], "过" if res["pass"] else "没过",
        ("· 保留段 %d 处不参与" % res["kept"]) if res.get("kept") else "",
        ("· 停用 %d 条" % off) if off else ""))
    for x in res["rows"][:top]:
        mark = "✅" if x["ok"] else "❌"
        tail = "" if x["ok"] else "  %d 处 %s" % (x["n"], "、".join("「%s」" % s for s in x["samples"]))
        print("  %s %s %s%s" % (mark, x["no"], x["name"], tail))

def analyze(path):
    t = io.open(path, encoding="utf-8").read()
    han = len(HAN.findall(t)) or 1
    book, human, rows = [], [], []
    for r in rules:
        try: rx = re.compile(r["pattern"])
        except re.error: continue
        n = len(rx.findall(t))
        if not n: continue
        per = n / han * 10000
        c = dual.get(r["id"])
        if not c: continue
        book_lim = max(0, int(math.ceil(c["a90"])))
        human_lim = max(0, int(math.ceil(c["b90"])))
        row = {"id": r["id"], "name": r["name"], "cat": CAT.get(r["id"].split(".")[0], "?"),
               "n": n, "per10k": round(per, 2), "bookLimit": book_lim, "humanLimit": human_lim,
               "humanPer10k": c["b90"], "hint": r.get("hint", "")}
        rows.append(row)
        if per > book_lim + 0.001: book.append(row)
        if per > human_lim + 0.001: human.append(row)
    r17 = check_rules17(t)
    return {"file": os.path.basename(path), "han": han, "rows": rows,
            "overBook": sorted(book, key=lambda x: -x["per10k"]),
            "overHuman": sorted(human, key=lambda x: -x["per10k"]),
            "rules17": r17}

def show(res, top=8):
    print("━━ %s  (%d 汉字)" % (res["file"], res["han"]))
    print("超本书上限 %d 条 · 超人类对照 %d 条" % (len(res["overBook"]), len(res["overHuman"])))
    for tag, key in (("人类对照", "overHuman"), ("本书上限", "overBook")):
        lst = res[key][:top]
        if not lst: continue
        print("  【%s】" % tag)
        for x in lst:
            print("    %-26s %-6s %5.2f/万字（限 %d）  %s" % (x["name"], x["cat"], x["per10k"], x["humanLimit"] if tag=="人类对照" else x["bookLimit"], x["hint"][:46]))
    if not res["overHuman"] and not res["overBook"]:
        print("  两栏都空：这一章落在两本书的区间里。")
    show_rules17(res.get("rules17"))

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__); sys.exit(0)
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    top = 8
    if "--top" in sys.argv: top = int(sys.argv[sys.argv.index("--top")+1])
    outs = []
    for p in args:
        res = analyze(p); outs.append(res)
        if "--json" in sys.argv: print(json.dumps(res, ensure_ascii=False, indent=1))
        else: show(res, top)