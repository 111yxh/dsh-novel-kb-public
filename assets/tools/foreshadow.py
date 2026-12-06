# -*- coding: utf-8 -*-
"""伏笔与债台账（kb/18-伏笔与债.md）

用法：
  foreshadow.py list    [--kb <KB>] [--now 956] [--max 6]
  foreshadow.py add     "ch953|是什么|打算哪章回收|代价或后果" [--kb <KB>]
  foreshadow.py close   "编号|回收章|回收成了什么" [--kb <KB>]
  foreshadow.py overdue [--kb <KB>] [--max 6]

规则（写手要照做）：
  · 一章最多新增一条；没有就写"无新增"。
  · 账龄 = 当前章号 - 埋点章号，默认超过 12 章算过期。
  · 标了「长线」的（是什么或打算那格写「长线」）门槛 150 章（100 多章后再回收正是它的用法），只要求每 20 章给一次回声。
  · 过期只有两条路：这章回收，或明确标注"放弃（原因）"。
"""
import io
import os
import re
import sys

HEAD = "| 编号 | 埋在哪章 | 是什么 | 打算哪章回收 | 代价或后果 | 状态 |"
DIV = "|---|---|---|---|---|---|"


def kb_of(args):
    for i, a in enumerate(args):
        if a == "--kb" and i + 1 < len(args):
            return args[i + 1]
    return os.path.join(os.getcwd(), "kb")


def path_of(kb):
    return os.path.join(kb, "18-伏笔与债.md")


def _kbdir(path):
    """传项目目录或 kb 目录都行，统一返回 kb。"""
    if os.path.isdir(os.path.join(path, "kb")):
        return os.path.join(path, "kb")
    return path


def cur_chapter(kb):
    """当前章号：原文 corpus 与成稿目录（meta.outputDir 的 正文/ 或根）取大者。"""
    kb = _kbdir(kb)
    dirs = [os.path.join(kb, "..", "corpus")]
    meta_p = os.path.join(kb, "..", "meta.json")
    if os.path.exists(meta_p):
        try:
            import json
            meta = json.loads(io.open(meta_p, encoding="utf-8").read())
            out = meta.get("outputDir") or ""
            if out:
                dirs.append(os.path.join(out, "正文"))
                dirs.append(out)
        except Exception:  # noqa: BLE001
            pass
    mx = 0
    for d in dirs:
        try:
            for f in os.listdir(d):
                m = re.match(r"ch([0-9]{1,4})", f)
                if m:
                    mx = max(mx, int(m.group(1)))
        except OSError:
            pass
    return mx


def read_rows(kb):
    p = path_of(kb)
    if not os.path.exists(p):
        return []
    lines = io.open(p, encoding="utf-8").read().split("\n")
    rows = []
    for line in lines:
        s = line.strip()
        if s.startswith("|") and not s.startswith("|---") and "编号" not in s:
            cells = [c.strip() for c in s.strip("|").split("|")]
            if len(cells) >= 6 and cells[0]:
                rows.append(cells)
    return rows


def ensure(kb):
    p = path_of(kb)
    if os.path.exists(p):
        return
    os.makedirs(kb, exist_ok=True)
    txt = "\n".join([
        "# 伏笔与债（台账）",
        "",
        "> 这份表管「埋下去还没收」的东西。08-接力条 管「这一章往下三件事」，这份管「欠了很久的」。",
        "> 一章最多新增一条；账龄超过 12 章未回收且未回声，才算过期；过期就回收或明确放弃。",
        "",
        "## 一、账本",
        "",
        HEAD,
        DIV,
        "",
        "## 二、放弃的（写明原因，不许悄悄消失）",
        "",
        "| 编号 | 为什么放弃 | 章 |",
        "|---|---|---|",
        "",
    ])
    io.open(p, "w", encoding="utf-8", newline="\n").write(txt)


def aging(kb, now=None):
    rows = read_rows(kb)
    now = now or cur_chapter(kb)
    out = []
    for r in rows:
        m = re.search(r"ch?0*([0-9]{1,4})", r[1])
        laid = int(m.group(1)) if m else 0
        out.append((r, (now - laid) if laid else 0))
    return now, out


def cmd_list(args):
    kb = kb_of(args)
    ensure(kb)
    now, rows = aging(kb)
    print("当前章：ch%04d" % now)
    if not rows:
        print("（账本是空的。第一章可以先不埋。）")
        return
    for r, age in rows:
        flag = "  [过期]" if age > 6 and "回收" not in r[5] else ""
        print("  [%s] 埋于 %s（账龄 %d）→ %s｜打算 %s｜代价 %s｜%s%s"
              % (r[0], r[1], age, r[2], r[3], r[4], r[5], flag))


def cmd_add(args):
    kb = kb_of(args)
    ensure(kb)
    raw = next((a for a in args if "|" in a), "")
    parts = [x.strip() for x in raw.split("|")]
    if len(parts) < 3:
        print('用法：foreshadow.py add "ch953|是什么|打算哪章回收|代价"')
        return
    while len(parts) < 4:
        parts.append("")
    lines = io.open(path_of(kb), encoding="utf-8").read().split("\n")
    rows = read_rows(kb)
    no = len(rows) + 1
    row = "| %02d | %s | %s | %s | %s | 未回收 |" % (no, parts[0], parts[1], parts[2], parts[3])
    idx = max([i for i, l in enumerate(lines) if l.strip().startswith("|")] or [0])
    lines.insert(idx + 1, row)
    io.open(path_of(kb), "w", encoding="utf-8", newline="\n").write("\n".join(lines))
    print("已记第 %02d 条：" % no + row)


def cmd_close(args):
    kb = kb_of(args)
    ensure(kb)
    raw = next((a for a in args if "|" in a), "")
    parts = [x.strip() for x in raw.split("|")]
    if len(parts) < 2:
        print('用法：foreshadow.py close "03|回收章|收成了什么"')
        return
    lines = io.open(path_of(kb), encoding="utf-8").read().split("\n")
    hit = 0
    for i, line in enumerate(lines):
        s = line.strip()
        if not s.startswith("|") or "编号" in s or s.startswith("|---"):
            continue
        cells = [c.strip() for c in s.strip("|").split("|")]
        if len(cells) >= 6 and cells[0].zfill(2) == parts[0].zfill(2):
            cells[5] = "已回收（%s）%s" % (parts[1], ("：" + parts[2]) if len(parts) > 2 else "")
            lines[i] = "| " + " | ".join(cells) + " |"
            hit = 1
            break
    if not hit:
        print("没找到编号 " + parts[0])
        return
    io.open(path_of(kb), "w", encoding="utf-8", newline="\n").write("\n".join(lines))
    print("已回收：" + parts[0])


def cmd_overdue(args):
    kb = kb_of(args)
    mx = 12
    for i, a in enumerate(args):
        if a == "--max" and i + 1 < len(args):
            mx = int(args[i + 1])
    now, rows = aging(kb)
    # 长线伏笔（"是什么"或"打算"里写了 长线）不按 12 章催，门槛放宽到 150 章，
    # 只要它每 20 章露一次面就算健康——作者明确说过「有一两个可以埋很久很久」。
    bad = []
    for r, age in rows:
        if "回收" in r[5]:
            continue
        longline = ("长线" in r[2]) or ("长线" in r[3])
        limit = 150 if longline else mx
        if age > limit:
            bad.append((r, age))
    if not bad:
        print("没有过期伏笔（门槛 %d 章）。" % mx)
        return
    for r, age in bad:
        print("过期：[%s] %s（埋于 %s，账龄 %d）" % (r[0], r[2], r[1], age))


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    cmd = sys.argv[1]
    args = sys.argv[2:]
    table = {"list": cmd_list, "add": cmd_add, "close": cmd_close, "overdue": cmd_overdue}
    fn = table.get(cmd)
    if not fn:
        print("未知命令：" + cmd + "\n" + __doc__)
        return
    fn(args)


if __name__ == "__main__":
    main()
