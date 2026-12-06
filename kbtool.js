/**
 * kbq.py —— 随知识库一起落盘的检索器。
 *
 * 为什么要有它：skill 里写「去 scenes.json 里挑 3–5 段」这种话，
 * agent 每次都要现写 python 才能取到；把取数固化成一条命令，
 * 提示词才能短，取数才不会跑偏。
 */

export const KBQ_VER = '2026-12-05.5';

export const KBQ_PY = `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""kbq —— novel-kb 索引检索器（由插件自动生成，随知识库走）。

版本标记不要手改：# kbq-ver: 2026-12-05.5

用法（在知识库项目目录或任意位置，直接给脚本绝对路径即可）：
  python kbq.py list
  python kbq.py scene 夜与灯 -n 5 [--from 800 --to 947]
  python kbq.py line <说话人> -n 6 [--from 900 --to 947] [--how seg_head]
  python kbq.py grep 陈皮 -n 8
  python kbq.py chapter 579 [--head 40]
  python kbq.py check <草稿.md>   # 量指标，自动对照原文基线\n  python kbq.py stats
  python kbq.py who            # 人物出场量表
  python kbq.py silent "章|谁|为什么没说|后果"   # 往 15 号文档的「沉默账本」追一行
  python kbq.py silent list    # 看账本现在记了什么
"""

import io
import json
import os
import re
import sys

sys.stdout.reconfigure(encoding="utf-8")

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IDX = os.path.join(BASE, "index")
COR = os.path.join(BASE, "corpus")


def die(msg):
    print(msg)
    sys.exit(1)


def load_json(name, default=None):
    p = os.path.join(IDX, name)
    if not os.path.exists(p):
        return default
    with open(p, encoding="utf-8") as f:
        return json.load(f)


def read_lines(name):
    p = os.path.join(IDX, name)
    if not os.path.exists(p):
        return []
    with open(p, encoding="utf-8") as f:
        return [ln.rstrip("\\n") for ln in f if ln.strip()]


def take(args, key, cast=int, default=None):
    if key in args:
        i = args.index(key)
        if i + 1 < len(args):
            raw = args[i + 1]
            del args[i : i + 2]
            try:
                return cast(raw)
            except Exception:
                return default
    return default


def chapter_text(n):
    p = os.path.join(COR, "ch%04d.txt" % n)
    if not os.path.exists(p):
        return None
    with open(p, encoding="utf-8") as f:
        return f.read()


def cmd_list(_args):
    scenes = load_json("scenes.json", {}) or {}
    rows = sorted(scenes.items(), key=lambda kv: -len(kv[1]))
    for name, items in rows:
        print("%-10s %d 段" % (name, len(items)))


def cmd_scene(args):
    if not args:
        die("用法: scene <类别> [-n N] [--from A] [--to B]；先跑 list 看类别")
    kind = args[0]
    args = args[1:]
    n = take(args, "-n", default=5)
    lo = take(args, "--from", default=0)
    hi = take(args, "--to", default=10 ** 9)
    scenes = load_json("scenes.json", {}) or {}
    items = scenes.get(kind)
    if items is None:
        near = [k for k in scenes if kind in k or k in kind]
        die("没有这个类别：%s\\n可用：%s" % (kind, "、".join(sorted(scenes))))
    picked = [it for it in items if lo <= it["章"] <= hi]
    if not picked:
        die("这个区间没有该类别段落")
    step = max(1, len(picked) // n)
    for it in picked[::step][:n]:
        print("[第%d章] %s" % (it["章"], it["段"]))
        print()


def cmd_line(args):
    if not args:
        die("用法: line <说话人> [-n N] [--from A] [--to B] [--how seg_head] [--contains 词]")
    who = args[0]
    args = args[1:]
    n = take(args, "-n", default=8)
    lo = take(args, "--from", default=0)
    hi = take(args, "--to", default=10 ** 9)
    how = take(args, "--how", cast=str, default=None)
    sub = take(args, "--contains", cast=str, default=None)
    rows = read_lines("dialogue.tsv")
    out = []
    for row in rows[1:]:
        f = row.split("\\t")
        if len(f) < 4:
            continue
        try:
            ch = int(f[0])
        except ValueError:
            continue
        if f[1] != who:
            continue
        if not (lo <= ch <= hi):
            continue
        if how and len(f) > 4 and f[4] != how:
            continue
        if sub and sub not in f[2]:
            continue
        out.append((ch, f[2], f[3] if len(f) > 3 else ""))
    if not out:
        who_all = sorted({r.split("\\t")[1] for r in rows[1:] if len(r.split("\\t")) > 1})
        die("没有找到 %s 的台词。表里的说话人：%s" % (who, "、".join(who_all[:30])))
    step = max(1, len(out) // n)
    for ch, text, prev in out[::step][:n]:
        tail = ("  ← " + prev[-24:]) if prev else ""
        print("[第%d章] %s%s" % (ch, text, tail))


def cmd_grep(args):
    if not args:
        die("用法: grep <词> [-n N]")
    word = args[0]
    args = args[1:]
    n = take(args, "-n", default=8)
    total = 0
    shown = 0
    files = sorted(f for f in os.listdir(COR) if re.match(r"ch\\d{4}\\.txt$", f))
    hit_files = []
    for name in files:
        with open(os.path.join(COR, name), encoding="utf-8") as f:
            txt = f.read()
        if word in txt:
            hit_files.append((int(name[2:6]), txt.count(word)))
    total = sum(c for _, c in hit_files)
    print("命中 %d 次，%d 章" % (total, len(hit_files)))
    step = max(1, len(hit_files) // n)
    for num, cnt in hit_files[::step][:n]:
        txt = chapter_text(num) or ""
        for para in txt.split("\\n"):
            if word in para:
                print("[第%d章 ×%d] %s" % (num, cnt, para.strip()[:160]))
                break
        shown += 1


def cmd_chapter(args):
    if not args:
        die("用法: chapter <章号> [--head N]")
    num = take(args, "--head", default=0)
    try:
        ch = int(re.sub(r"\\D", "", args[0]) or 0)
    except Exception:
        die("章号要写成数字，例如 579")
    txt = chapter_text(ch)
    if txt is None:
        die("没有第 %d 章" % ch)
    lines = [ln for ln in txt.split("\\n") if ln.strip()]
    if num:
        lines = lines[:num]
    print("\\n".join(lines))


def cmd_stats(_args):
    s = load_json("stats.json", {}) or {}
    book = s.get("全书", s)
    for k, v in book.items():
        print("%s: %s" % (k, v))


def cmd_who(_args):
    rows = read_lines("chapters.tsv")
    if not rows:
        die("缺 index/chapters.tsv")
    from collections import Counter, defaultdict

    first = {}
    last = {}
    count = defaultdict(int)
    for row in rows[1:]:
        f = row.split("\\t")
        if len(f) < 7:
            continue
        try:
            ch = int(f[0])
        except ValueError:
            continue
        for name in re.split(r"[、,，/]", f[6]):
            name = name.strip()
            if not name:
                continue
            count[name] += 1
            first.setdefault(name, ch)
            last[name] = ch
    for name, c in sorted(count.items(), key=lambda kv: -kv[1])[:25]:
        print("%-6s %4d 章  首%4d  末%4d" % (name, c, first[name], last[name]))


BOUNDARY = "。！？!?…"


def measure(path):
    with open(path, encoding="utf-8") as f:
        text = f.read()
    paras = [p.strip() for p in text.split("\\n") if p.strip()]
    total = sum(len(p) for p in paras)
    one = 0
    pure = 0
    scene = 0
    half = text.count("...")
    for p in paras:
        body = p.rstrip(BOUNDARY)
        if not any(ch in body for ch in BOUNDARY):
            one += 1
        if p.startswith("“") and p.endswith("”"):
            pure += 1
        if (not any(q in p for q in "“”「」『』")) and (not any(c in p for c in "我你他她它")) and len(p) >= 8:
            scene += 1
    n = max(1, len(paras))
    return {
        "字数": total,
        "段数": n,
        "段均字数": round(total / n, 1),
        "单句成段百分比": round(one * 100.0 / n, 1),
        "纯对话段百分比": round(pure * 100.0 / n, 1),
        "景物段百分比": round(scene * 100.0 / n, 1),
        "半角三点": half,
        "每千字半角三点": round(half * 1000.0 / max(1, total), 2),
    }


def judge(key, cur, base):
    if key == "段均字数":
        lo, hi = base * 0.75, base * 1.30
    elif key == "单句成段百分比":
        lo, hi = base - 12.0, base + 8.0
    elif key == "纯对话段百分比":
        lo, hi = base * 0.4, base * 2.6 + 4.0
    elif key == "景物段百分比":
        lo, hi = base * 0.70, base * 1.25
    else:
        lo, hi = base * 0.6, 10 ** 9
    return lo, hi, (lo <= cur <= hi)


def state_of(path, key):
    """从 kb 里的 STATE 行取清单：state_of('04-群像','死亡') -> ['某人', ...]"""
    try:
        txt = io.open(path, encoding="utf-8").read()
    except Exception:
        return []
    for line in txt.splitlines():
        line = line.strip()
        if line.startswith("STATE") and ("%s=" % key) in line:
            v = line.split("%s=" % key, 1)[1].strip()
            v = v.split()[0] if v else ""
            return [x for x in v.split(",") if x]
    return []


def kbdir():
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "kb")


def receipt_of(path):
    """看草稿末尾有没有三行回执（参照 / 推进 / 查过）。"""
    try:
        lines = [l.strip() for l in io.open(path, encoding="utf-8").read().splitlines() if l.strip()]
    except Exception:
        return "读不到"
    tail = lines[-6:] if len(lines) >= 6 else lines
    got = {"参照": False, "推进": False, "查过": False}
    for l in tail:
        for k in got:
            if k in l:
                got[k] = True
    miss = [k for k, v in got.items() if not v]
    if not miss:
        return "有（参照 / 推进 / 查过 都在）"
    return "缺 %s —— 按 07 的交付格式补三行" % "、".join(miss)


def cmd_check(args):
    if not args:
        die("用法: check <草稿文件>")
    path = args[0]
    if not os.path.exists(path):
        die("找不到文件：%s" % path)
    book = (load_json("stats.json", {}) or {}).get("全书", {}) or {}
    m = measure(path)
    print("字数 %d / 段数 %d" % (m["字数"], m["段数"]))
    print("%-14s %10s %10s  %s" % ("指标", "草稿", "原文", "判定"))
    keys = ["段均字数", "单句成段百分比", "纯对话段百分比", "景物段百分比", "每千字半角三点"]
    bad = 0
    for k in keys:
        base = book.get(k)
        cur = m[k]
        if not base:
            print("%-14s %10s %10s  基线缺失" % (k, cur, "-"))
            continue
        lo, hi, ok = judge(k, cur, base)
        if not ok:
            bad += 1
        print("%-14s %10s %10s  %s  %.1f~%.1f" % (k, cur, base, "OK" if ok else "偏", lo, hi))
    print("---")
    print("参考：%s" % ("五项都与全书均值接近" if bad == 0 else "有 %d 项离全书均值较远。这不是错误——对话多的章、长段的章、景物多的章本来就不一样；只有当你觉得这一段读起来不像原作时，才回去看这几项。" % bad))
    print("（单句成段是当下网文的主流，高低都正常，不要为了凑数去拆句。）")
    rec = receipt_of(path)
    print("交稿回执：%s" % rec)
    print("---")
    print_status(path)


def print_status(path):
    """拿草稿正文去撞 kb 里的两张 STATE 表：死者不能随便出场，没走过的亲密要提醒。"""
    kb = kbdir()
    try:
        body = io.open(path, encoding="utf-8").read()
    except Exception:
        print("状态核对：读不到草稿")
        return
    dead = state_of(os.path.join(kb, "04-群像.md"), "死亡")
    # 墓前、回忆、追述——名字出现是正常的，不算"出场"
    MENTION = ("墓", "碑", "坟", "公墓", "骨灰", "遗像", "牌位", "祭", "扫墓", "下葬", "葬",
               "长明灯", "坟头", "忌日", "刻着", "刻的", "他走那天", "他死", "死的",
               "他要是", "要是他在", "如果他在", "梦见", "梦到", "想起", "以前", "那时候",
               "照片", "合照", "提起", "说过", "留下的", "遗物", "烧给")
    ALIVE = []
    par = [p.strip() for p in body.split("\\n") if p.strip()]
    for n in dead:
        real = 0
        for p in par:
            if n not in p:
                continue
            if any(m in p for m in MENTION):
                continue
            if re.search(r"%s\\s*(?:说|问|答|喊|叫|道|笑|骂|嘟囔|嘀咕|嚷)" % n, p):
                real += 1
            elif re.search(r"%s[:：]\\s*[“「]" % n, p):
                real += 1
            elif re.search(r"[“「][^”」]{1,80}[”」]\\s*%s" % n, p):
                real += 1
            elif p.startswith(n):
                real += 1
        if real:
            ALIVE.append("%s×%d" % (n, real))
    hit = ALIVE
    if hit:
        print("状态核对：死者出场并说话 —— %s" % "、".join(hit))
        print("          要么在正文里交代他为什么还活着，要么把他换掉；写了复活就顺手改 04 的表")
    else:
        print("状态核对：死者只是被提到（04 名单 %d 人），没有当场说话或行动" % len(dead))
    flags = [
        ("唇吻", ["吻上", "嘴唇", "唇瓣", "亲上去", "贴着她的唇", "舌头"], os.path.join(kb, "05-感情线.md")),
        ("同床", ["同床", "躺在他身边", "钻进他被窝", "一张床"], os.path.join(kb, "05-感情线.md")),
        ("婚约", ["结婚", "婚礼", "领证", "婚纱", "嫁给你", "娶你"], os.path.join(kb, "05-感情线.md")),
    ]
    for name, words, src in flags:
        val = state_of(src, name)
        cur = val[0] if val else ""
        if cur and cur != "0":
            continue
        used = [w for w in words if w in body]
        if used:
            side = "番外集" in path
            print("状态核对：%s 还是 0，但草稿里出现「%s」" % (name, used[0]))
            if side:
                print("          这是番外（独立时间线），正文的 STATE 只是参照；确认这一篇自己的时间线走到这一步就行")
            else:
                print("          不是不能写：先把走到这一步的那件事写进正文，再把 05 的 %s 改成 1" % name)



DEFAULT_GROUPS = [
    ("气温与季节", ["度", "零下", "降温", "热", "冷", "潮", "梅雨", "初雪", "下雪", "伏天", "入秋", "回暖"]),
    ("天气现象", ["下雪", "下雨", "起雾", "台风", "降温", "闷热", "干冷"]),
    ("住地设施", ["暖气", "空调", "热水器", "洗衣机", "电梯", "煤气", "天然气", "自来水"]),
    ("交通", ["公交", "地铁", "出租", "高铁", "动车", "打车", "末班车", "骑", "自行车"]),
    ("吃与物价", ["块钱", "元", "一斤", "一碗", "一碗面", "早饭", "早点", "菜市场", "超市", "外卖"]),
    ("通讯", ["手机", "微信", "电话", "信号", "充电", "短信", "视频通话"]),
    ("照明与用电", ["停电", "跳闸", "灯泡", "台灯", "蜡烛", "手电", "关了灯"]),
]


def cmd_defaults(args):
    """扫原文，给每一类抽样原句（带章号）。用来判断「这本书没写下来的默认值」缺哪些。"""
    import glob
    per = 6
    if args:
        try:
            per = int(args[0])
        except Exception:
            per = 6
    corp = os.path.join(kbdir(), "..", "corpus")
    files = sorted(glob.glob(os.path.join(corp, "ch0*.txt")) + glob.glob(os.path.join(corp, "ch*.txt")))
    seen = set()
    files = [f for f in files if not (f in seen or seen.add(f))]
    print("扫 %d 章原文（每类抽 %d 句）" % (len(files), per))
    buckets = {name: [] for name, _ in DEFAULT_GROUPS}
    for f in files:
        m = re.search(r"ch([0-9]{1,4})", os.path.basename(f))
        if not m:
            continue
        no = int(m.group(1))
        try:
            text = io.open(f, encoding="utf-8").read()
        except Exception:
            continue
        for line in text.splitlines():
            p = line.strip()
            if not (8 <= len(p) <= 90):
                continue
            if any(q in p for q in "“”「」"):
                continue
            for name, words in DEFAULT_GROUPS:
                if len(buckets[name]) >= per * 8:
                    continue
                if any(w in p for w in words):
                    buckets[name].append((no, p))
                    break
    for name, _ in DEFAULT_GROUPS:
        rows = buckets[name]
        print("")
        print("[%s] 命中 %d 句" % (name, len(rows)))
        if not rows:
            print("  原文没有直接写 → 这是空位，可以自由设定（写进 10 号文档并标注）")
            continue
        step = max(1, len(rows) // per)
        for no, p in rows[::step][:per]:
            print("  (ch%d) %s" % (no, p))
    print("")
    print("用法：看哪一类是空的/含糊的，就在 kb/10-能力与常识.md 的「世界常识」里补一行，标「原文未交代（本作设定）」。")


def cmd_silent(args):
    """沉默账本：写一行到 kb/15-物件与日常.md 的「六、沉默账本」表里。
    格式：章|谁|为什么没说|后果（竖线分隔，后两段可以空着）
    """
    path = os.path.join(BASE, "kb", "15-物件与日常.md")
    if not os.path.exists(path):
        die("没有 kb/15-物件与日常.md：先让插件建库，或手动建这一份")
    with io.open(path, encoding="utf-8") as f:
        lines = f.read().split("\\n")

    head = None
    for i, ln in enumerate(lines):
        if ln.startswith("## ") and "沉默账本" in ln:
            head = i
            break
    if head is None:
        die("15 号文档里没找到「沉默账本」小节")

    # 找表头与分隔线
    hdr = None
    for i in range(head, min(head + 12, len(lines))):
        if lines[i].strip().startswith("|"):
            hdr = i
            break
    if hdr is None or hdr + 1 >= len(lines):
        die("沉默账本下面没有表格")

    if not args or args[0] == "list":
        rows = [ln for ln in lines[hdr + 2 :] if ln.strip().startswith("|")]
        rows = [r for r in rows if r.replace("|", "").strip()]
        print("沉默账本 %d 条：" % len(rows))
        for r in rows[-30:]:
            print("  " + r.strip())
        return

    raw = args[0]
    parts = [x.strip() for x in raw.split("|")]
    while len(parts) < 4:
        parts.append("")
    ch, who, why, after = parts[:4]
    if not ch or not who:
        die("至少要有「章|谁」，例：950|小舞|当时人多|后面一直没问")
    cells = [ch, who, why, after]
    ncol = lines[hdr].count("|") - 1
    if ncol <= 0:
        ncol = 4
    while len(cells) < ncol:
        cells.append("")
    cells = cells[:ncol]
    newrow = "| " + " | ".join(cells) + " |"

    # 插到表尾（空行前）
    end = hdr + 2
    while end < len(lines) and (lines[end].strip().startswith("|") or not lines[end].strip()):
        end += 1
    while end > hdr + 2 and not lines[end - 1].strip().startswith("|"):
        end -= 1
    # 如果末行是空占位行（策划时留的），就替换它，不要堆在后面
    last = lines[end - 1] if end - 1 >= hdr + 2 else ""
    if last.strip().startswith("|") and not last.replace("|", "").strip():
        lines[end - 1] = newrow
    else:
        lines.insert(end, newrow)
    with io.open(path, "w", encoding="utf-8", newline=chr(10)) as f:
        f.write("\\n".join(lines))
    print("已记入沉默账本：" + newrow)


def _ver_line_idx(lines):
    for i, l in enumerate(lines):
        if l.strip().startswith("债表版本"):
            return i
    return -1


def cmd_change(args):
    """_changes 记账：追加一行到 kb/_changes.md 末尾。
    用法：change ch953|新增的名字：陆沉|他只在 ch953 出现，后面要用
    """
    if not args:
        die("用法：change 章|是什么|细节")
    parts = args[0].split("|")
    while len(parts) < 3:
        parts.append("")
    ch = parts[0].strip()
    what = parts[1].strip()
    det = parts[2].strip()
    if not ch or not what:
        die("至少要写「章|是什么」")
    path = os.path.join(BASE, "kb", "_changes.md")
    if not os.path.exists(path):
        with io.open(path, "w", encoding="utf-8", newline=chr(10)) as f:
            f.write("# 变更记录\\n\\n| 章 | 是什么 | 细节 |\\n| --- | --- | --- |\\n")
    with io.open(path, encoding="utf-8") as f:
        lines = f.read().splitlines()
    row = "| %s | %s | %s |" % (ch, what, det)
    if row in lines:
        print("已在 _changes.md 里，不重复记：" + row)
        return
    lines.append(row)
    with io.open(path, "w", encoding="utf-8", newline=chr(10)) as f:
        f.write("\\n".join(lines) + "\\n")
    print("已记入 _changes.md：" + row)


def cmd_bump(args):
    """接力条版本号：把 kb/08-接力条.md 的「债表版本：chNNNN」改成指定章。
    用法：bump 953
    """
    if not args:
        die("用法：bump 953")
    ch = args[0].strip()
    if ch[:2].lower() == "ch":
        ch = ch[2:]
    if not ch.isdigit():
        die("章号要写数字，例如 bump 953")
    num = "ch" + ch.zfill(4)
    path = os.path.join(BASE, "kb", "08-接力条.md")
    if not os.path.exists(path):
        die("没有 kb/08-接力条.md：先让插件建库")
    with io.open(path, encoding="utf-8") as f:
        lines = f.read().splitlines()
    i = _ver_line_idx(lines)
    if i < 0:
        lines += ["", "债表版本：" + num]
    else:
        lines[i] = "债表版本：" + num
    with io.open(path, "w", encoding="utf-8", newline=chr(10)) as f:
        f.write("\\n".join(lines) + "\\n")
    print("债表版本 → " + num)


def cmd_guard(args):
    """回执自查：17 号多少行、几时改的；债表版本；沉默账本几条。
    用法：guard
    """
    g = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(BASE))), ".dsh", "common", "17-我的改法.md")
    if os.path.exists(g):
        import time as _time
        st = os.stat(g)
        with io.open(g, encoding="utf-8") as f:
            n = len([x for x in f.read().splitlines() if x.strip()])
        print("17-我的改法：%d 行 · 改动 %s" % (n, _time.strftime("%m-%d %H:%M", _time.localtime(st.st_mtime))))
    else:
        print("17-我的改法：全局文件不存在（" + g + "）")
    p8 = os.path.join(BASE, "kb", "08-接力条.md")
    ver = "无"
    if os.path.exists(p8):
        with io.open(p8, encoding="utf-8") as f:
            for l in f.read().splitlines():
                s = l.strip()
                if s.startswith("债表版本"):
                    ver = s.replace("债表版本", "").strip(" ：:　")
                    for sep in ("（", "(", "|", "\u3001"):
                        ver = ver.split(sep)[0].strip()
    print("债表版本：" + ver)
    p15 = os.path.join(BASE, "kb", "15-物件与日常.md")
    rows = 0
    if os.path.exists(p15):
        inside = False
        with io.open(p15, encoding="utf-8") as f:
            for l in f.read().splitlines():
                s = l.strip()
                if s.startswith("##") and "沉默账本" in s:
                    inside = True
                    continue
                if inside and s.startswith("##"):
                    break
                if inside and s.startswith("|") and "ch" in s:
                    rows += 1
    print("沉默账本：%d 条" % rows)


def global17_path():
    """kb/index/kbq.py -> <工作区>/.dsh/common/17-我的改法.md"""
    here = os.path.dirname(os.path.abspath(__file__))
    kb = os.path.dirname(here)
    proj = os.path.dirname(kb)
    projs = os.path.dirname(proj)
    ws = os.path.dirname(projs)
    return os.path.join(ws, ".dsh", "common", "17-我的改法.md")


SEC_TITLE = {
    "1": "一、",
    "2": "二、",
    "3": "三、",
    "4": "四、",
    "5": "五、",
    "6": "六、",
}


def cmd_learn(args):
    """learn "原话|规则" [--sec 1]  -> 追加一行到全局17号"""
    if not args:
        die('用法：kbq.py learn \"原话|规则\" [--sec 1]')
    raw = args[0]
    sec = "1"
    if "--sec" in args:
        i = args.index("--sec")
        if i + 1 < len(args):
            sec = args[i + 1]
    if "|" in raw:
        phrase, rule = raw.split("|", 1)
    else:
        phrase, rule = raw, ""
    phrase = phrase.strip()
    rule = rule.strip() or "（待补：翻成规则）"
    path = global17_path()
    if not os.path.exists(path):
        die("没找到全局 17 号文件：" + path)
    lines = io.open(path, encoding="utf-8").read().splitlines()
    if phrase and any(phrase in l for l in lines):
        print("这句话已经在 17 号里了，不重复写：" + phrase)
        return
    mark = SEC_TITLE.get(sec, "一、")
    start = -1
    for i, l in enumerate(lines):
        if l.startswith("## ") and mark in l:
            start = i
            break
    if start < 0:
        # 找不到就追到文件末尾
        start = len(lines) - 1
    end = len(lines)
    for j in range(start + 1, len(lines)):
        if lines[j].startswith("## "):
            end = j
            break
    row = "| 「" + phrase + "」 | " + rule + " |"
    # 若该节内已有同形式的表，直接追在表末；否则新起一张表
    has_tbl = any(lines[k].strip().startswith("|") for k in range(start + 1, end))
    ins = end
    while ins - 1 > start and not lines[ins - 1].strip():
        ins -= 1
    if has_tbl:
        lines.insert(ins, row)
    else:
        lines.insert(ins, "")
        lines.insert(ins + 1, "| 原话（作者说的） | 翻成规则 |")
        lines.insert(ins + 2, "| --- | --- |")
        lines.insert(ins + 3, row)
    io.open(path, "w", encoding="utf-8", newline=chr(10)).write(chr(10).join(lines).rstrip(chr(10)) + chr(10))
    print("已写进 17 号第" + sec + "节：" + row)
    print("文件：" + path)


def cmd_guard_learn(args):
    """guard的轻量版：只报17号最后一次改动，用于回执自查"""
    p = global17_path()
    if not os.path.exists(p):
        print("17 号：不存在（" + p + "）")
        return
    L = io.open(p, encoding="utf-8").read().splitlines()
    rows = [l for l in L if l.strip().startswith("|") and not l.startswith("| ---") and "原话" not in l]
    print("17 号：%d 行规则（表行 %d）" % (len(L), len(rows)))


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    cmd = sys.argv[1]
    args = sys.argv[2:]
    table = {
        "list": cmd_list,
        "scene": cmd_scene,
        "line": cmd_line,
        "grep": cmd_grep,
        "chapter": cmd_chapter,
        "check": cmd_check,
        "stats": cmd_stats,
        "who": cmd_who,
        "defaults": cmd_defaults,
        "silent": cmd_silent,
        "learn": cmd_learn,
        "learned": cmd_guard_learn,
        "change": cmd_change,
        "bump": cmd_bump,
        "guard": cmd_guard,
    }
    fn = table.get(cmd)
    if not fn:
        die("未知命令：%s\\n%s" % (cmd, __doc__))
    fn(args)


if __name__ == "__main__":
    main()
`;
