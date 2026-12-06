# -*- coding: utf-8 -*-
"""rules17.py — 往「我的改法」第七节里加一条机器判据（deai_report.py 会立刻读到）。

用法：
  python rules17.py list
  python rules17.py add "名字 :: 正则"        # 自动给下一个编号
  python rules17.py add "名字 :: 正则" --no 12
  python rules17.py test "正则" <稿子.md>      # 先在稿子上试这条判据会不会误报
  python rules17.py off 03                      # 停用第 03 条（行首加 #，不删内容）
  python rules17.py on 03                       # 重新启用

判据写法：命中=违规。比如「不许破折号当停顿」就写 ——
  python rules17.py add "不拿破折号当停顿 :: ——"
"""
import io
import os
import re
import sys

DEFAULT = r"D:\dsh\小说创作\.dsh\common\17-我的改法.md"
BLOCK = re.compile(r"```rules17\n([\s\S]*?)```")


def path_of():
    return os.environ.get("KB17") or DEFAULT


def read(p=None):
    p = p or path_of()
    with io.open(p, encoding="utf-8") as f:
        return p, f.read()


def rules_of(text):
    m = BLOCK.search(text)
    if not m:
        return []
    out = []
    for line in m.group(1).splitlines():
        line = line.strip()
        if not line or line.startswith("#") or " :: " not in line:
            continue
        head, pat = line.split(" :: ", 1)
        parts = head.split(" ", 1)
        if len(parts) < 2:
            continue
        out.append({"no": parts[0].strip(), "name": parts[1].strip(), "pattern": pat.strip()})
    return out


def cmd_list(args):
    p, t = read()
    rs = rules_of(t)
    offs = set(re.findall(r"(?m)^#\s*([0-9]{1,2})\s", t))
    print("%s 里有 %d 条机器判据：" % (p, len(rs)))
    for r in rs:
        flag = "⏸ 停用" if r["no"] in offs else "✅ 启用"
        print("  %s  %s  %-38s %s" % (r["no"], flag, r["name"], r["pattern"]))
    print("（停用的不参与判定；deai_report 只数启用的）")


def cmd_add(args):
    if not args:
        sys.exit(__doc__)
    spec = args[0]
    no = None
    if "--no" in args:
        no = args[args.index("--no") + 1]
    if " :: " not in spec:
        sys.exit("格式要是「名字 :: 正则」，例如：python rules17.py add \"不写总结句 :: 就这样\"")
    name, pat = spec.split(" :: ", 1)
    name, pat = name.strip(), pat.strip()
    try:
        re.compile(pat)
    except re.error as e:
        sys.exit("正则不合法：%s\n%s" % (e, pat))
    p, t = read()
    rs = rules_of(t)
    if no is None:
        nums = [int(x["no"]) for x in rs if x["no"].isdigit()]
        no = "%02d" % ((max(nums) + 1) if nums else 1)
    else:
        no = "%02d" % int(no)
    for r in rs:
        if r["name"] == name:
            sys.exit("已经有一条同名的（%s），没重复加。" % r["no"])
    line = "%s %s :: %s" % (no, name, pat)
    m = BLOCK.search(t)
    if not m:
        sys.exit("17 号里找不到 ```rules17 代码块，先手工加一节「七、机器判据」。")
    body = m.group(1).rstrip("\n") + "\n" + line + "\n"
    t = t[: m.start(1)] + body + t[m.end(1):]
    with io.open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(t)
    print("加上了：%s" % line)
    print("现在共 %d 条；deai_report.py 下次跑就会算进去（过半算过）。" % (len(rs) + 1))


def cmd_toggle(args, on):
    if not args:
        sys.exit("用法：python rules17.py on|off <编号>")
    no = "%02d" % int(args[0])
    p, t = read()
    m = BLOCK.search(t)
    if not m:
        sys.exit("找不到 rules17 代码块。")
    body = m.group(1)
    out, hit = [], False
    for line in body.splitlines():
        s0 = line.strip()
        if re.match(r"^#?\s*%s\s" % no, s0):
            hit = True
            core = s0.lstrip("#").strip()
            out.append(core if on else "# " + core)
        else:
            out.append(line)
    if not hit:
        sys.exit("没有第 %s 条。" % no)
    t = t[: m.start(1)] + "\n".join(out) + "\n" + t[m.end(1):]
    with io.open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(t)
    print("%s 第 %s 条" % ("启用" if on else "停用", no))


def cmd_test(args):
    if len(args) < 2:
        sys.exit("用法：python rules17.py test \"正则\" <稿子.md>")
    pat, f = args[0], args[1]
    rx = re.compile(pat)
    with io.open(f, encoding="utf-8") as fh:
        t = fh.read()
    ms = [m.group(0)[:30] for m in rx.finditer(t)]
    print("命中 %d 处" % len(ms))
    for s in ms[:10]:
        print("  「%s」" % s)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(0)
    cmd, rest = sys.argv[1], sys.argv[2:]
    fn = {"list": cmd_list, "add": cmd_add, "test": cmd_test,
          "on": lambda a: cmd_toggle(a, True), "off": lambda a: cmd_toggle(a, False)}.get(cmd)
    (fn or (lambda a: sys.exit(__doc__)))(rest)
