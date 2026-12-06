# -*- coding: utf-8 -*-
"""一次跑完全部体检，输出一行摘要（回执直接抄这一行）。

用法：

输出示例：
  ch0956 4347字 段均20.31 单句68.2% 纯对话24.8% | 人味 0/0 | 接力 接上了(20) 债 2/3 | 骨架 回望→短句（无同构）
并把明细写进 <草稿>.checkall.json。
"""
import io
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PY = sys.executable or "python"


def run(script, args):
    p = os.path.join(HERE, script)
    if not os.path.exists(p):
        return ""
    try:
        r = subprocess.run([PY, p] + args, capture_output=True, timeout=180)
        return (r.stdout or b"").decode("utf-8", "replace")
    except Exception as e:  # noqa: BLE001
        return "ERR " + str(e)


def dig(text, key):
    m = re.search(r'"%s"\s*:\s*([0-9.]+)' % key, text)
    return float(m.group(1)) if m else None


def main():
    args = sys.argv[1:]
    draft = next((a for a in args if not a.startswith("--")), "")
    kb = ""
    proj = ""
    for i, a in enumerate(args):
        if a == "--kb" and i + 1 < len(args):
            kb = args[i + 1]
        if a == "--project" and i + 1 < len(args):
            proj = args[i + 1]
    if not draft or not os.path.exists(draft):
        return
    if not kb:
        kb = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(draft))), "小说知识库")
        kb = "" if kb and not os.path.isdir(kb) else kb
    # --project 没给就用 --kb 推出来（kb 目录的上一级），否则 continuity 会当成「没跑」
    if not proj and kb:
        b = os.path.basename(os.path.normpath(kb))
        proj = os.path.dirname(os.path.normpath(kb)) if b == "kb" else kb

    out = {}
    style = run("check_style.py", [draft])
    out["style"] = style
    chars = dig(style, "字数")
    avg = dig(style, "段均")
    single = dig(style, "单句成段%")
    dlg = dig(style, "纯对话%")

    deai = run("deai_report.py", [draft])
    out["deai"] = deai
    m1 = re.search(r"超本书[^\n]*?([0-9]+)\s*条", deai)
    m2 = re.search(r"超人类[^\n]*?([0-9]+)\s*条", deai)
    deai_s = "%s/%s" % (m1.group(1) if m1 else "?", m2.group(1) if m2 else "?")

    cont = ""
    if proj:
        cont = run("continuity.py", ["check", draft, "--project", proj])
    out["continuity"] = cont
    band = re.search(r"共享\s*([0-9]+)[^\n]*?《(接上了|偏弱|断链)》", cont)
    if not band:
        band = re.search(r"《(接上了|偏弱|断链)》[^\n]*?共享\s*([0-9]+)", cont)
        if band:
            band = (band.group(2), band.group(1))
    debts = re.search(r"共\s*([0-9]+)\s*条[，,]\s*动了\s*([0-9]+)\s*条", cont)
    cont_s = "%s(%s)" % (band.group(2), band.group(1)) if band else "未跑"
    debt_s = "%s/%s" % (debts.group(2), debts.group(1)) if debts else "-"


    drafts_dir = os.path.dirname(os.path.abspath(draft))
    shape = run("shape.py", ["--drafts", drafts_dir, "--n", "4"])
    out["shape"] = shape
    rows = re.findall(r"(ch[0-9]{3,4}[^ ]*)\s+([0-9]+)\s+([0-9]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([^\s]+)\s+([^\s]+)", shape)
    shape_s = "-"
    if rows:
        last = rows[-1]
        same = "有同构" if "[同构]" in shape else "无同构"
        shape_s = "%s→%s（%s）" % (last[6], last[7], same)

    line = ("%s %s字 段均%s 单句%s%% 纯对话%s%% | 人味 %s | 接力 %s 债 %s | 骨架 %s"
            % (os.path.basename(draft).split("-")[0], int(chars) if chars else "?",
               avg if avg is not None else "?", single if single is not None else "?",
               dlg if dlg is not None else "?", deai_s, cont_s, debt_s, shape_s))
    # 三档分类（机器只出病历不主刀）：
    #   A 机械  —— 写手可自己改，但回执必须列出改了哪几处
    #   B 只报告 —— 一条都不许自己改，回执写「改法A / 改法B」等作者勾
    #   C 只提示 —— 作者定
    A, B, C = [], [], []

    # A：机械层（自我复读、markdown 残留、同段重复词）
    try:
        w = run("check_words.py", [draft])
        out["words"] = w
        if "\u81ea\u6211\u590d\u8bfb\uff1a\u65e0" not in w and "\u81ea\u6211\u590d\u8bfb" in w:
            B.append("自我复读疑似（A 删掉重复那句 / B 保留）")
        if "markdown" in (deai_s or "").lower() or "Markdown" in (deai_s or ""):
            A.append("Markdown 残留（\u66ff换成正常标点）")
    except Exception:  # noqa: BLE001
        pass

    # B：需要判断的（一律不许自己改，给两案）
    try:
        _bad = int(str(deai_s).split("/")[0])
    except Exception:  # noqa: BLE001
        _bad = 0
    if _bad > 0:
        B.append("人味判据未守 %d 条（A 删改后重跑 / B 保留，说明为什么这样写）" % _bad)
    if "断链" in (cont_s or "") or "偏弱" in (cont_s or ""):
        B.append("接续锚不够（A 重写开头三段接上上一章末句 / B 保留，回执写清为何另起）")
    try:
        _mv = int(debts.group(2)) if debts else -1
        _tot = int(debts.group(1)) if debts else 0
    except Exception:  # noqa: BLE001
        _mv, _tot = -1, 0
    if _tot > 0 and _mv == 0:
        B.append("本章没动债（A 挑一条旧债动一下 / B 本章走新线，下章补）")
    if "有同构" in (shape_s or ""):
        B.append("骨架与上一章同构（A 换开头或收尾类型 / B 保留，说明理由）")

    # C：只提示
    if chars and (int(chars) < 2000 or int(chars) > 8000):
        C.append("篇幅 %s 字" % chars)
    if dlg is not None:
        C.append("纯对话 %s%%（只供参考，不强制）" % dlg)

    def _fmt(tag, items):
        return tag + "：" + ("、".join(items) if items else "无")

    print(_fmt("A 机械（可自己改，回执列出改了哪几处）", A))
    print(_fmt("B 只报告（一条都不许自己改，回执写改法A／改法B 等勾）", B))
    print(_fmt("C 你定（只提示）", C))
    out["classify"] = {"A": A, "B": B, "C": C}
    print(line)
    out["line"] = line
    try:
        io.open(draft + ".checkall.json", "w", encoding="utf-8", newline="\n").write(
            json.dumps(out, ensure_ascii=False, indent=2))
    except OSError as e:
        print("（明细没写成：%s）" % e)


if __name__ == "__main__":
    main()
