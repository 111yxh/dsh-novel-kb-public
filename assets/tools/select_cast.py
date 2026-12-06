# -*- coding: utf-8 -*-
"""按「与男女主同场章数」挑群像候选（kb/04-群像.md 的七、八两节用）。

用法：
    python select_cast.py <项目id>                 # 只看候选，不改文件
    python select_cast.py <项目id> --apply         # 把缺的人补进「八、配角」表尾
    python select_cast.py <项目id> --root <目录>   # 指定 projects 根目录

规则（与人如妖、斗罗两本对齐过）：
    核心同伴：出场 >= 10 章，按「与男女主同场章数」降序取前 10
    配角    ：出场 >= 10 章 且 同场 >= 2 章，按同场降序取前 16
「同场」= 该章正文里同时出现这个人 和 男主或女主（不看对话，只看有没有出现）。

不写任何东西除非 --apply；--apply 只补缺，不改已有行、不删人。
"""
import io
import json
import os
import re
import sys

DEF_ROOT = os.path.join("D:\\", "dsh", "小说创作", "小说知识库", "projects")
CORE_MIN = 10
TAKE_CORE = 10
TAKE_MINOR = 16
STOP_NAMES = set(["章", "角色", "人", "项", "谁与谁", "谁", "发生了什么", "关系位置", "状态", "身份", "结局", "依据", "性格", "外貌", "定位", "作用", "关系", "关键章", "出场章数", "为什么记住他"])


def die(msg):
    sys.stderr.write(msg + "\n")
    sys.exit(1)


def read(path, default=""):
    try:
        return io.open(path, encoding="utf-8").read()
    except OSError:
        return default


def load_chapters(pdir):
    cdir = os.path.join(pdir, "corpus")
    if not os.path.isdir(cdir):
        die("找不到 corpus 目录：" + cdir)
    out = []
    for f in sorted(os.listdir(cdir)):
        m = re.match(r"^ch([0-9]{3,4})\.txt$", f)
        if not m:
            continue
        out.append((int(m.group(1)), read(os.path.join(cdir, f))))
    return out


def names_from_doc(text):
    """从 04-群像.md 的表格第一列取已有角色名（去掉合称行）。"""
    out = []
    for line in text.splitlines():
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) < 2 or not cells[0] or cells[0] in ("角色", "人", "项"):
            continue
        if set(cells[0]) <= set("-: "):
            continue
        if "、" in cells[0]:
            continue
        nm = cells[0]
        if nm in STOP_NAMES or len(nm) < 2 or len(nm) > 6:
            continue
        if re.search(r"[|（）()：:0-9]", nm):
            continue
        out.append(nm)
    return out


def main():
    args = sys.argv[1:]
    if not args:
        print(__doc__)
        return
    pid = args[0]
    apply_ = "--apply" in args
    root = DEF_ROOT
    if "--root" in args:
        root = args[args.index("--root") + 1]
    pdir = os.path.join(root, pid)
    if not os.path.isdir(pdir):
        die("找不到项目：" + pdir)

    meta = {}
    try:
        meta = json.loads(read(os.path.join(pdir, "meta.json"), "{}")) or {}
    except ValueError:
        meta = {}
    leads = meta.get("leads") or {}
    boy = (leads.get("boy") or "").strip()
    girl = (leads.get("girl") or "").strip()

    chapters = load_chapters(pdir)
    doc_path = os.path.join(pdir, "kb", "04-群像.md")
    doc = read(doc_path)
    cand = names_from_doc(doc)
    for nm in (boy, girl):
        if nm and nm not in cand:
            cand.append(nm)

    stats = {}
    for nm in cand:
        stats[nm] = {"n": 0, "first": 0, "co": 0, "chs": []}
    for no, body in chapters:
        present = []
        for nm in cand:
            if nm and nm in body:
                st = stats[nm]
                st["n"] += 1
                st["chs"].append(no)
                if not st["first"]:
                    st["first"] = no
                present.append(nm)
        has_lead = (boy and boy in body) or (girl and girl in body)
        if has_lead:
            for nm in present:
                if nm != boy and nm != girl:
                    stats[nm]["co"] += 1

    others = [(nm, st) for nm, st in stats.items() if nm and nm not in (boy, girl)]
    others.sort(key=lambda x: (-x[1]["co"], -x[1]["n"]))
    core = [(nm, st) for nm, st in others if st["n"] >= CORE_MIN][:TAKE_CORE]
    core_names = set(nm for nm, _ in core)
    minor = [(nm, st) for nm, st in others if nm not in core_names and st["n"] >= CORE_MIN and st["co"] >= 2][:TAKE_MINOR]

    print("项目：%s\n男主：%s   女主：%s\n章数：%d" % (pid, boy or "（未填）", girl or "（未填）", len(chapters)))
    print("口径：正文出现过就算（含被提到）。kb/01 里的计数是按对话/出场统计的，数字会小一些，排序一致。\n")
    print("核心同伴（%d 人）" % len(core))
    print("  角色 | 出场章 | 同场章 | 首见")
    for nm, st in core:
        print("  %s | %d | %d | ch%d" % (nm, st["n"], st["co"], st["first"]))
    print("\n配角（%d 人）" % len(minor))
    print("  角色 | 出场章 | 同场章 | 首见")
    for nm, st in minor:
        print("  %s | %d | %d | ch%d" % (nm, st["n"], st["co"], st["first"]))
    thin = [(nm, st) for nm, st in others if st["n"] < CORE_MIN]
    if thin:
        print("\n出场不足 %d 章（不进表，只在「一、口径」里查）：%s" % (CORE_MIN, "、".join(nm for nm, _ in thin[:20])))

    if not apply_:
        print("\n（只读。加 --apply 才把缺的人补进「八、配角」）")
        return

    have = set(nm for nm, _ in core) | set(nm for nm, _ in minor)
    exist = names_from_doc(doc)
    missing = [(nm, st) for nm, st in minor if nm not in exist]
    if not missing:
        print("\n没有缺的人，文件未改。")
        return
    add = []
    for nm, st in missing:
        add.append("| %s | 未细写（配角候选：%d 章 / 同场 %d） | 未细写 | ch%d · 同场 %d 章 |"
                   % (nm, st["n"], st["co"], st["first"], st["co"]))
    lines = doc.splitlines()
    start = None
    for i, l in enumerate(lines):
        if l.startswith("## 八、"):
            start = i
            break
    if start is None:
        die("04-群像.md 里没有「## 八、」这一节，先补节标题再跑 --apply")
    end = len(lines)
    for j in range(start + 1, len(lines)):
        if lines[j].startswith("## "):
            end = j
            break
    last_row = None
    for j in range(start, end):
        if lines[j].startswith("|") and not set(lines[j].replace("|", "").strip()) <= set("-: "):
            last_row = j
    if last_row is None:
        lines[start + 1:start + 1] = ["", "| 角色 | 性格 | 外貌 | 依据（含同场章数） |", "|---|---|---|---|"]
        last_row = start + 3
    lines[last_row + 1:last_row + 1] = add
    io.open(doc_path, "w", encoding="utf-8", newline="\n").write("\n".join(lines) + "\n")
    print("\n已补 %d 行到「八、配角」：" % len(add))
    for a in add:
        print("  " + a)
    print("\n（记得同步更新「七、核心同伴」；本工具只补八、不删七）")


if __name__ == "__main__":
    main()
