# -*- coding: utf-8 -*-
"""TXT 入库前清洗：编码 → 去广告/去重复 → 章号规整 → 可选加 ===CHn=== 分隔

用法：
    python txt_norm.py 原始.txt                  # 生成 原始.clean.txt
    python txt_norm.py 原始.txt -o 输出.txt
    python txt_norm.py 原始.txt --mark           # 每章前插入 ===CHn===（插件切章最稳）
    python txt_norm.py 原始.txt --report         # 只体检，不写文件

它只做四件事：
1. 自动识别 GB18030 / UTF-8 / UTF-16（乱码最常见的原因）
2. 删掉下载站塞进来的广告行（URL、"请记住本站"、"手机阅读"、纯符号行、重复水印）
3. 统一段落：一行一段或空行分段都能吃，输出统一"一行一段 + 空行"
4. 章号体检：列出缺章/重号/章名异常，并给出总字数
"""
import sys, os, re, argparse

AD_PAT = re.compile(
    r'(https?://|www\.|\.com|\.net|\.cn|\.la|\.tw|\.cc|请记住|本站|小说网|手机版|手机阅读|'
    r'最新章节|无弹窗|全文阅读|免费阅读|百度搜索|加入书签|投推荐票|一秒记住|笔趣|顶点|'
    r'章节错误|求收藏|求月票|广告|下载app|微信公众号|关注公众号)', re.I)
CH_PAT = re.compile(r'^\s*(?:第\s*[0-9零一二三四五六七八九十百千两]{1,6}\s*[章节](?![合回归来])|Chapter\s*\d+|CHAPTER\s*\d+|===CH\d+===)')


def cn2int(s):
    """中文数字 → int（支持到万位，够章号用）"""
    if s.isdigit():
        return int(s)
    d = {'零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5,
         '六': 6, '七': 7, '八': 8, '九': 9}
    unit = {'十': 10, '百': 100, '千': 1000, '万': 10000}
    total, cur = 0, 0
    for ch in s:
        if ch in d:
            cur = d[ch]
        elif ch in unit:
            u = unit[ch]
            if u == 10000:
                total = (total + (cur or 1)) * u
                cur = 0
            else:
                total += (cur or 1) * u
                cur = 0
        else:
            return None
    return total + cur


def read_text(path):
    raw = open(path, 'rb').read()
    if raw[:2] in (b'\xff\xfe', b'\xfe\xff'):
        return raw.decode('utf-16'), 'utf-16'
    for enc in ('utf-8-sig', 'utf-8', 'gb18030', 'big5'):
        try:
            return raw.decode(enc), enc
        except UnicodeDecodeError:
            continue
    return raw.decode('gb18030', errors='replace'), 'gb18030(replace)'


def clean(lines):
    out, seen, dropped = [], set(), 0
    for ln in lines:
        s = ln.strip().replace('\u3000', ' ').replace('\xa0', ' ')
        if not s:
            continue
        if len(s) <= 2 and not CH_PAT.match(s):          # 单字/符号行
            dropped += 1
            continue
        if AD_PAT.search(s) and len(s) < 120:            # 广告行
            dropped += 1
            continue
        if s in seen and len(s) > 12:                    # 重复段落（盗版站常整章重复）
            dropped += 1
            continue
        seen.add(s)
        out.append(s)
    return out, dropped


def inspect(lines):
    # 文件里已经有 ===CHn=== 时，只认它，别把正文里的「第N章」再算一遍
    marks = [(i, l) for i, l in enumerate(lines) if re.match(r'^===CH\d+===$', l.strip())]
    heads = marks if marks else [(i, l) for i, l in enumerate(lines) if CH_PAT.match(l)]
    nums, bad = [], []
    for i, l in heads:
        m = re.search(r'===CH(\d+)===', l)
        if m:
            nums.append(int(m.group(1)))
            continue
        m = re.search(r'第\s*([0-9零一二三四五六七八九十百千两]{1,6})\s*[章节]', l)
        if not m:
            bad.append(l[:40])
            continue
        v = cn2int(m.group(1))
        if v:
            nums.append(v)
        else:
            bad.append(l[:40])
    dup = sorted({n for n in nums if nums.count(n) > 1})
    missing = []
    if nums:
        s, e = min(nums), max(nums)
        missing = [n for n in range(s, e + 1) if n not in set(nums)]
    chars = sum(len(l) for l in lines)
    return {
        'paras': len(lines),
        'chars': chars,
        'chapters': len(heads),
        'num_min': min(nums) if nums else None,
        'num_max': max(nums) if nums else None,
        'dup_nums': dup[:20],
        'missing_nums': missing[:40],
        'missing_count': len(missing),
        'unnumbered_heads': bad[:10],
    }


def mark(lines):
    out, n = [], 0
    for l in lines:
        if CH_PAT.match(l):
            n += 1
            out.append('===CH%d===' % n)
        out.append(l)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('-o', '--out')
    ap.add_argument('--mark', action='store_true')
    ap.add_argument('--report', action='store_true')
    a = ap.parse_args()

    text, enc = read_text(a.src)
    lines = text.splitlines()
    body, dropped = clean(lines)
    info = inspect(body)
    print('文件：%s' % os.path.basename(a.src))
    print('编码：%s   原始行：%d   清洗后段：%d   丢弃（广告/空行/重复）：%d' % (enc, len(lines), info['paras'], dropped))
    print('字数：%d   识别到章标题：%d   章号范围：%s–%s' % (info['chars'], info['chapters'], info['num_min'], info['num_max']))
    if info['missing_count']:
        print('⚠ 缺章 %d 个：%s' % (info['missing_count'], info['missing_nums']))
    if info['dup_nums']:
        print('⚠ 重号：%s' % info['dup_nums'])
    if info['unnumbered_heads']:
        print('ℹ 无法解析章号的标题：%s' % info['unnumbered_heads'])
    if not info['chapters']:
        print('⚠ 一个章标题都没识别到：这份文件可能整本无分章，或章名格式特殊')

    if a.report:
        return
    out = a.out or (os.path.splitext(a.src)[0] + '.clean.txt')
    data = mark(body) if a.mark else body
    with open(out, 'w', encoding='utf-8', newline='\n') as w:
        w.write('\n'.join(data) if a.mark else '\n\n'.join(data))
    print('已写出：%s' % out)


if __name__ == '__main__':
    main()
