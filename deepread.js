/* 深度精读（逐章卡片）流水线：计划、任务说明、校验脚本、提示词
 * 产物全部落在写作工作区：
 *   精读卡片/<书名>/_plan.json      批次计划与状态
 *   精读卡片/<书名>/任务说明.md      给执行会话的完整说明
 *   精读卡片/<书名>/check_cards.py   机器校验
 *   精读卡片/<书名>/ch0001.md …      每章一张卡（可手改）
 */
import path from 'node:path';

export const CARD_RULES = `# 章卡写作规则（违反任一条，整批打回）

1. **只做索引，不做摘要。** 单卡正文不超过 420 字（不含标题与金句引用行）。超过就是概括，不是卡片。
2. **金句逐字**：每章 5 句（选不够 5 句就少写，绝不凑数），从原文**复制**，不许改写、不许补字。格式固定：
   > 「原句」(ch311)
   机器会在该章原文里比对前 8 个字，对不上就判失败。
   挑句优先级：① 人物说的、脱离上下文也站得住的句子；② 关系发生变化的瞬间两人之间的对白；③ 叙述里对人物/世界的定性句。
   不要选：纯动作或环境描写、过场句（"他点了点头"）、旁白复述剧情、靠上下文才看得懂的半句话。
3. **位移字段必须明确**：只写「关系 / 力量 / 信息」三者里有没有动、动在哪一格；
   都没动就写「无位移」。不要用「感情升温」这种评价词。
4. **人名用原文写法**，且必须是该章真的出现过的人。别写「男主」「女主」。
5. **不写评论**：禁止「很感人」「节奏紧凑」「此处很甜」这类判断，只写事实与位置。
6. **伏笔只记两种**：这一章新埋的（埋）、这一章收掉的（收）。没有就写「无」。
7. 章号必须与该文件编号一致；章名照抄 \`index/chapters.tsv\` 的章名列。`;

export function cardTemplate(no, title, volume) {
  return `# ch${String(no).padStart(4, '0')} · ${title || '未命名'}

- 卷：${volume || ''}
- 事：（一句话，不超过 40 字）
- 人：（本章出场的人，用原文名字）
- 位移：无位移 / 关系·… / 力量·… / 信息·…
- 物件：（可复用的具体物件）
- 伏笔：埋·… / 收·… / 无
- 金句：
  > 「…」(ch${no})
  > 「…」(ch${no})
  > 「…」(ch${no})
  > 「…」(ch${no})
  > 「…」(ch${no})
- 温度：（安静偏暖 / 压抑 / 紧绷 / 松动 …，一个词）
`;
}

export function buildPlan(meta, chapters, options = {}) {
  const batchSize = Number(options.batchSize) || 25;
  const cardsDir = path.join(meta.workspace || '', '精读卡片', meta.safeTitle || meta.title || '未命名作品');
  const batches = [];
  for (let from = 1, no = 1; from <= chapters.length; from += batchSize, no += 1) {
    const to = Math.min(from + batchSize - 1, chapters.length);
    batches.push({
      no,
      from,
      to,
      count: to - from + 1,
      status: 'pending',
      note: '',
    });
  }
  return {
    title: meta.title,
    projectId: meta.id,
    kbDir: meta.dir,
    corpusDir: path.join(meta.dir, 'corpus'),
    indexDir: path.join(meta.dir, 'index'),
    cardsDir,
    chapterCount: chapters.length,
    batchSize,
    batches,
    createdAt: new Date().toISOString(),
    version: 1,
  };
}

export function planFilePath(plan) {
  return path.join(plan.cardsDir, '_plan.json');
}

export function briefPath(plan) {
  return path.join(plan.cardsDir, '任务说明.md');
}

export function checkScriptPath(plan) {
  return path.join(plan.cardsDir, 'check_cards.py');
}

export function buildBrief(plan) {
  const pending = plan.batches.filter((b) => b.status !== 'done');
  return `# 深度精读 · 《${plan.title}》

计划文件：\`${planFilePath(plan)}\`
书：${plan.chapterCount} 章，每批 ${plan.batchSize} 章，共 ${plan.batches.length} 批，待处理 ${pending.length} 批。

## 资料位置
- 原文（逐章）：\`${plan.corpusDir}\\ch0001.txt\` … \`ch${String(plan.chapterCount).padStart(4, '0')}.txt\`
- 章名索引：\`${plan.indexDir}\\chapters.tsv\`（列：章号 / 卷名 / 章名 / 字数 / 段数 / 对话段数 / 出场人物）
- 台词索引：\`${plan.indexDir}\\dialogue.tsv\`
- 场景索引：\`${plan.indexDir}\\scenes.json\`
- 取数：\`python "${plan.indexDir}\\kbq.py" chapter <N> --head 60\` / \`grep <词>\`
- 卡片目录：\`${plan.cardsDir}\`

## 卡片格式
一章一个文件，文件名 \`ch0001.md\`（4 位补零），模板：

\`\`\`md
# ch0311 · 第311章 唐同学很好的

- 卷：第五卷：终成神明
- 事：一句话，不超过 40 字
- 人：（本章出场的人，用原文名字）
- 位移：关系·手→发
- 物件：毛巾、声控灯
- 伏笔：无
- 金句：
  > 「……」(ch311)
  > 「……」(ch311)
  > 「……」(ch311)
- 温度：安静偏暖
\`\`\`

${CARD_RULES}

## 每批的做完标准
1. 该批每一章都有 \`chNNNN.md\`，且字段齐全。
2. 跑校验：\`python "${checkScriptPath(plan)}" --from <from> --to <to>\`，输出 \`ALL OK\` 才算完。
3. 校验失败就按报错改对应的卡，改完再跑一次；**不要改原文、不要改校验脚本**。
4. 全部 OK 后，把 \`_plan.json\` 里该批 \`status\` 改成 \`done\`（用 Python 读改写，保持 JSON 合法）。

## 进程与并发
- 一次最多 6 个批并行（每个批一个子 agent）；每个子 agent 只负责一批，不要跨批。
- 每个子 agent 开工前先读上一条已完成的批的最后 2 张卡（如果存在），避免重复解释已知信息。
- 中断恢复：\`_plan.json\` 里 \`status=pending\` 的批就是没做完的；已有完整卡的批直接跳过。
`;
}

export function buildStartPrompt(plan, skillFile) {
  const pending = plan.batches.filter((b) => b.status !== 'done');
  const first = pending[0] || plan.batches[0];
  const head = skillFile
    ? `/novel-kb-deepread（没触发就直接读 \`${skillFile}\`）`
    : '按精读规程执行';
  return `${head}

知识库：\`${plan.kbDir}\`
计划：\`${planFilePath(plan)}\`（共 ${plan.batches.length} 批，待处理 ${pending.length} 批）
从第 ${first.no} 批（ch${first.from}–ch${first.to}）开始。`;
}

export const CHECK_CARDS_PY = String.raw`# -*- coding: utf-8 -*-
"""章卡校验：金句逐字存在 / 人名真实出现 / 卡片不超长 / 字段齐全"""
import sys, os, re, json, argparse

sys.stdout.reconfigure(encoding="utf-8")

BASE = os.path.dirname(os.path.abspath(__file__))

def die(msg):
    print("FAIL: " + msg)
    sys.exit(1)

def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()

def norm(s):
    return re.sub(r"[\s，。！？、；：“”「」『』（）()…—\-\.]", "", s)

def chapter_text(no):
    p = os.path.join(BASE, "..", "..", "小说知识库")
    return p

def load_corpus():
    # corpus 在知识库里：由 _plan.json 指向
    plan_path = os.path.join(BASE, "_plan.json")
    if not os.path.exists(plan_path):
        die("缺 _plan.json")
    plan = json.loads(read(plan_path))
    corpus = plan["corpusDir"]
    chapters = {}
    idx = os.path.join(plan["indexDir"], "chapters.tsv")
    if os.path.exists(idx):
        for row in read(idx).splitlines()[1:]:
            f = row.split("\t")
            if len(f) >= 7:
                chapters[int(f[0])] = f[2]
    return plan, corpus, chapters

def parse_card(text):
    out = {"golden": [], "people": "", "has": set()}
    for line in text.splitlines():
        s = line.strip()
        if s.startswith("> "):
            m = re.match(r"^> ?[「“](.+?)[」”]\s*\(ch(\d+)\)", s)
            if m:
                out["golden"].append((m.group(1), int(m.group(2))))
        for key in ("事：", "人：", "位移：", "物件：", "伏笔：", "温度："):
            if s.startswith("- " + key):
                out["has"].add(key)
                if key == "人：":
                    out["people"] = s[4:]
    return out

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from", dest="frm", type=int, default=1)
    ap.add_argument("--to", dest="to", type=int, default=99999)
    ap.add_argument("--max-chars", type=int, default=900)
    args = ap.parse_args()

    plan, corpus, chapters = load_corpus()
    errors = []
    ok = 0
    for no in range(args.frm, args.to + 1):
        if no < 1 or no > plan["chapterCount"]:
            continue
        card_path = os.path.join(BASE, "ch%04d.md" % no)
        if not os.path.exists(card_path):
            errors.append("ch%04d 缺卡片" % no)
            continue
        text = read(card_path)
        body_chars = len(norm(text))
        if body_chars > args.max_chars:
            errors.append("ch%04d 卡片过长（%d 字符 > %d）" % (no, body_chars, args.max_chars))
        info = parse_card(text)
        missing = [k for k in ("事：", "人：", "位移：", "物件：", "伏笔：", "温度：") if k not in info["has"]]
        if missing:
            errors.append("ch%04d 缺字段 %s" % (no, "".join(missing)))
        if not (3 <= len(info["golden"]) <= 5):
            errors.append("ch%04d 金句 %d 条（目标 5 条，少于 3 条才判失败；选不够宁缺勿凑）" % (no, len(info["golden"])))
        src_path = os.path.join(corpus, "ch%04d.txt" % no)
        src = read(src_path) if os.path.exists(src_path) else ""
        src_n = norm(src)
        for quote, cno in info["golden"]:
            if cno != no:
                errors.append("ch%04d 金句章号写成 ch%d" % (no, cno))
            head = norm(quote)[:8]
            if len(head) < 4:
                errors.append("ch%04d 金句太短：%s" % (no, quote[:12]))
            elif head not in src_n:
                errors.append("ch%04d 金句对不上原文：%s" % (no, quote[:20]))
        for name in re.split(r"[、,，/\s]+", info["people"]):
            name = name.strip()
            if name and len(name) >= 2 and name not in src:
                errors.append("ch%04d 人物「%s」未在本章出现" % (no, name))
        if not errors:
            ok += 1
    if errors:
        print("共 %d 处问题：" % len(errors))
        for e in errors[:40]:
            print(" - " + e)
        sys.exit(1)
    print("ALL OK  ch%d–ch%d  共 %d 章" % (args.frm, args.to, ok))

if __name__ == "__main__":
    main()
`;
