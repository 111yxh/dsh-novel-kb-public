# -*- coding: utf-8 -*-
"""continuity.py —— 接力三件套的检查器（接续锚 / 债表 / 新增专名）

用法：
  python continuity.py check  <稿子.md> --project <项目id>
  python continuity.py debts  --project <项目id>
  python continuity.py names  <稿子.md> --project <项目id>

它回答三个问题：
  ① 这一章开头有没有真的接上上一章最后一个动作（共享非人名双字串，原作相邻章实测 6-20）
  ② 这一章有没有动到"未收的债"（15 的沉默账本 / 08 的下一步三件事）
  ③ 这一章有没有本书从没出现过的新名字（自由发挥的硬证据）
"""
import argparse
import collections
import io
import json
import os
import re
import sys

KBROOT = r"D:\dsh\小说创作\小说知识库\projects"
HAN = re.compile(r"[\u4e00-\u9fff]")

# 虚词与代词：任何一个出现在候选串里，就不可能是名字
FUNC = set("的 了 是 把 被 在 和 与 就 都 也 才 还 又 很 太 着 过 地 得 你 我 他 她 它 们 一 不 个 上 下 来 去 啊 吧 呢 吗".split())
PUNCT = set("，。！？：“”、…；")
NAME_TAIL = "说道问答笑喊叫叹"
VERB_TAIL = set("拿起过走站看来去了着把放抬低回转说道笑问答叫喊叹")
STOP = set("的 了 是 再 又 还 都 也 就 把 被 在 和 与 或 让 给 对 从 到 上 下 里 外 一 二 三 个 这 那 些 要 不要 没有 有 会 能 可以 带着 过来 去 但 而且 如果 就 没 一次 一个".split())


def resolve(pid):
    if os.path.isdir(pid):
        kb = pid
        proj = os.path.dirname(pid)
    else:
        proj = os.path.join(KBROOT, pid)
        kb = os.path.join(proj, "kb")
    return proj, kb


def read(p):
    try:
        return io.open(p, encoding="utf-8", errors="replace").read()
    except FileNotFoundError:
        return ""


def corpus_text(proj):
    proj = _projdir(proj)
    d = os.path.join(proj, "corpus")
    if not os.path.isdir(d):
        return "", 0
    parts = []
    for p in sorted(os.listdir(d)):
        if p.endswith(".txt"):
            parts.append(read(os.path.join(d, p)))
    return "\n".join(parts), len(parts)



def prose(text):
    """只取正文：砍掉尾部的「## 本章自检」及之后的表格/引用块，免得拿自检数字当上一章结尾。"""
    for mark in ("\n## 本章自检", "\n## 自检", "\n---\n\n## "):
        i = text.find(mark)
        if i > 0:
            text = text[:i]
    keep = []
    for line in text.splitlines():
        t = line.strip()
        if t.startswith("|") or t.startswith(">"):
            continue
        if t in ("---", "***"):
            continue
        keep.append(line)
    return "\n".join(keep).strip()


def grams(text, n=2):
    t = "".join(HAN.findall(text))
    return set(t[i:i + n] for i in range(len(t) - n + 1))


def known_names(kb):
    """人名库：从 02/03/04 的表格与「X说」句式里取，用来把共享词里的人名剔掉。"""
    names = set()
    for f in ("02-男主角.md", "03-女主角.md", "04-群像.md"):
        t = read(os.path.join(kb, f))
        for m in re.findall(r"[|（(《]\s*([\u4e00-\u9fff]{2,4})\s*[|）)》]", t):
            names.add(m)
        for m in re.findall(r"([\u4e00-\u9fff]{2,3})(?:说|道|问|笑)", t):
            names.add(m)
    return set(n for n in names if len(n) >= 2)


def is_name_gram(g, names):
    return any(g in n or n in g for n in names)


def name_like(text, g):
    """只认「名字 + 说话动词」：句读之后紧跟 说/道/问/答/笑/喊/叫/叹。"""
    if g[-1] in VERB_TAIL:
        return False
    for m in re.finditer(re.escape(g), text):
        after = text[m.end():m.end() + 1]
        before = text[max(0, m.start() - 1):m.start()]
        if not after or after not in NAME_TAIL:
            continue
        if not before or before in PUNCT or before in "\r\n":
            return True
    return False


def prev_chapter(draft, proj=None):
    """上一章：优先同目录里章号更小的最后一篇；第一篇则回落到原文的最后一章。"""
    d = os.path.dirname(os.path.abspath(draft))
    cur = os.path.basename(draft)
    m = re.match(r"ch(\d{4})", cur)
    curno = int(m.group(1)) if m else 0
    fs = sorted(f for f in os.listdir(d)
                if re.match(r"ch\d{4}", f) and f.endswith(".md") and not re.search(r"\.(p\d|orig)\.md$", f))
    older = [f for f in fs if re.match(r"ch(\d{4})", f) and int(re.match(r"ch(\d{4})", f).group(1)) < curno]
    if older:
        f = older[-1]
        return os.path.join(d, f), f
    if proj:
        cd = os.path.join(proj, "corpus")
        cs = sorted(f for f in os.listdir(cd) if re.match(r"ch\d{4}\.txt$", f)) if os.path.isdir(cd) else []
        if cs:
            return os.path.join(cd, cs[-1]), cs[-1] + "（原文）"
    return None, None


def _tokens(line):
    out = []
    for w in re.findall(r"[\u4e00-\u9fff]{2,6}", line):
        if w in STOP or len(w) < 2:
            continue
        out.append(w)
    return out[:6]



def debts_version(t08):
    """08 里写一行「债表版本：chNNN」——只有章号大于它的稿子才查债。"""
    m = re.search(r"债表版本[：:]\s*ch(\d{4})", t08 or "")
    return int(m.group(1)) if m else None


def reported_names(kb):
    """_changes.md 里报备过的新名字，算已批准。"""
    t = read(os.path.join(kb, "_changes.md"))
    return set(re.findall(r"[\u4e00-\u9fff]{2,4}", t))


def _kbdir(path):
    """传进来的可能是项目目录，也可能是 kb 目录，统一归到 kb。"""
    if os.path.isdir(os.path.join(path, "kb")):
        return os.path.join(path, "kb")
    return path


def _projdir(path):
    """反过来：传进来的可能是 kb，统一归到项目目录。"""
    p = os.path.normpath(path)
    if os.path.basename(p) == "kb":
        return os.path.dirname(p)
    return p


def load_debts(kb):
    """返回 (debts, notes)。debts = [(来源, 原文, 可核查词)]；notes = 上一章的写法备忘。"""
    kb = _kbdir(kb)
    debts, notes = [], []
    t15 = read(os.path.join(kb, "15-物件与日常.md"))
    seg = re.split(r"^#{2,3}\s*六、", t15, flags=re.M)
    if len(seg) > 1:
        for line in seg[1].splitlines():
            s = line.strip()
            if not s.startswith("|") or "---" in s:
                continue
            cells = [c.strip() for c in s.strip("|").split("|")]
            if len(cells) >= 3 and cells[0] and cells[0] not in ("章", "章号", "谁"):
                text = "|".join(cells[:4])
                debts.append(("沉默账本", text, _tokens(" ".join(cells[1:4]))))
    t08 = read(os.path.join(kb, "08-接力条.md"))
    m = re.search(r"下一步三件事[：:]\s*(.+)", t08)
    if m:
        for part in re.split(r"[①②③④⑤]|[；;]", m.group(1)):
            part = part.strip(" 。")
            if len(part) >= 4:
                debts.append(("下一步", part, _tokens(part)))
    m2 = re.search(r"笔法[：:]\s*(.+)", t08)
    if m2:
        notes.append(m2.group(1).strip())
    m3 = re.search(r"上一章的写法备忘[：:]\s*(.+)", t08)
    if m3:
        notes.append(m3.group(1).strip())
    return debts, notes


def check(draft, proj, kb):
    body = read(draft)
    corpus, nch = corpus_text(proj)
    names = known_names(kb)
    res = {"draft": os.path.basename(draft), "han": len(HAN.findall(body)), "corpusChapters": nch}

    # 债表版本：旧章节不参与债检查（08 是"当前"的接力条，拿它查旧章必然 0 条）
    t08 = read(os.path.join(kb, "08-接力条.md"))
    dver = debts_version(t08)
    mcur = re.match(r"ch(\d{4})", os.path.basename(draft))
    curno = int(mcur.group(1)) if mcur else 0
    skipDebt = bool(dver and curno < dver)
    res["debtsVersion"] = dver
    res["skipDebt"] = skipDebt

    # ① 接续锚
    pv, pvname = prev_chapter(draft, proj)
    if pv:
        tail = prose(read(pv))[-260:]
        share = set(g for g in (grams(tail) & grams(body[:300])) if not is_name_gram(g, names))
        n = len(share)
        band = "接上了" if n >= 8 else ("偏弱" if n >= 5 else "断链")
        res["anchor"] = {"prev": pvname, "shared2gram": n, "band": band,
                         "examples": sorted(share)[:10], "ok": n >= 5}
    else:
        res["anchor"] = {"prev": None, "ok": None, "band": "无上一章"}

    # ② 债
    debts, notes = load_debts(kb)
    hit, missed = [], []
    for src, d, keys in debts:
        got = [k for k in keys if k in body]
        ok = len(got) >= 2 or (len(got) == 1 and len(keys) <= 3)
        (hit if ok else missed).append({"src": src, "debt": d[:70], "hit": got})
    res["debts"] = {"total": len(debts), "touched": len(hit), "items": hit[:6],
                    "untouched": [x["debt"] for x in missed][:6],
                    "ok": (len(debts) == 0) or len(hit) > 0,
                    "skipped": skipDebt, "version": dver}
    res["notes"] = notes[:2]

    # ③ 新专名
    cand = collections.Counter()
    ht = "".join(HAN.findall(body))
    for n in (2, 3):
        for i in range(len(ht) - n + 1):
            cand[ht[i:i + n]] += 1
    probes = [(g, c) for g, c in cand.items() if c >= 3 and not (FUNC & set(g))]
    fresh = [(g, c) for g, c in probes if name_like(body, g) and corpus.count(g) == 0]
    fresh.sort(key=lambda x: -x[1])
    res["newNames"] = {"checked": len(probes), "fresh": fresh[:12], "ok": len(fresh) == 0}
    return res


def show(r, verbose=True):
    a, d, n = r["anchor"], r["debts"], r["newNames"]
    print("━━ %s（%d 汉字，原文 %d 章）" % (r["draft"], r["han"], r["corpusChapters"]))
    if a["prev"]:
        mark = "✅" if a["ok"] else "❌"
        print("① 接续锚：上一章 %s，共享 %d 个非人名双字串《%s》 %s" % (a["prev"], a["shared2gram"], a["band"], mark))
        if a["examples"]:
            print("    共享：" + " ".join(a["examples"]))
        if not a["ok"]:
            print("    改法：第一段先接住上一章最后那个动作（谁放下了什么、谁还没回答哪句），再往下走。")
    else:
        print("① 接续锚：没有上一章可对（第一篇 / 第一章）")
    if d.get("skipped"):
        print("② 债：跳过（这一章写于债表版本 ch%04d 之前，08 里的债是后来才列的）" % (d["version"] or 0))
    else:
        print("② 债：共 %d 条，动了 %d 条 %s" % (d["total"], d["touched"], "✅" if d["ok"] else "❌"))
    tag = "·" if d.get("skipped") else "✅"
    for it in d["items"]:
        print("    " + tag + "[%s] %s  命中：%s" % (it["src"], it["debt"], " ".join(it["hit"])))
    if not d.get("skipped"):
        for u in d.get("untouched", [])[:4]:
            print("    · 没动：%s" % u)
    print("③ 新专名：查了 %d 个高频串，原文里没有的 %d 个 %s" % (n["checked"], len(n["fresh"]), "✅" if n["ok"] else "⚠"))
    for g, c in n["fresh"]:
        print("    %s（本章 %d 次，全书 0 次）" % (g, c))
    if n["fresh"]:
        print("    处理：笔误就改；有意新造就写进 kb/_changes.md，并说明它从哪来、谁在用。")
    if verbose and r["notes"]:
        print("④ 上一章备忘（写之前读一遍）")
        for x in r["notes"]:
            print("    · " + x[:120])


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["check", "debts", "names"])
    ap.add_argument("draft", nargs="?")
    ap.add_argument("--project", required=True)
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    proj, kb = resolve(a.project)
    if a.cmd == "debts":
        ds, ns = load_debts(kb)
        for src, d, keys in ds:
            print("[%s] %s" % (src, d[:90]))
            print("      可核查词：" + " ".join(keys))
        for x in ns:
            print("[备忘] " + x[:200])
        sys.exit(0)
    r = check(a.draft, proj, kb)
    if a.cmd == "names":
        for g, c in r["newNames"]["fresh"]:
            print("%s\t%d" % (g, c))
        sys.exit(0)
    print(json.dumps(r, ensure_ascii=False, indent=1)) if a.json else show(r)
