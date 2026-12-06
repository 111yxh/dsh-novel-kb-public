/* 知识库文档生成：从原文与索引里算出真内容，而不是留空壳。
 *
 * 原则：
 * 1) 凡是数字，都从原文现算，可复现；
 * 2) 凡是判断，只写「机器能证明的部分」（例如"某名字最后一次出现在第 N 章"），
 *    更深的性格/动机/伏笔结论留给 /novel-kb-refine 精修，文档里明确标出来；
 * 3) 每条结论都带章号，方便回原文核对。
 */

const CJK = /[\u4e00-\u9fa5]/;

// 高频虚词：含这些字的 n-gram 直接淘汰，压掉 90% 噪声
const FUNC_CHARS = new Set(
  '的了是在不有和也就都一个上下来去我你他她它们这那什为么与及或而但因所以很非常还又再才更最把被给让对从向到得着过吧呢啊呀哦嗯之其于以如此该等将已经并且如果虽然可是然后于是随后忽然这时那时两人众自己谁什怎样'.split(''),
);

const NAME_STOP = new Set([
  '少年', '少女', '男人', '女人', '那人', '有人', '众人', '两人', '三人', '别人', '对方', '自己',
  '他们', '她们', '我们', '你们', '众人', '所有人', '所有人', '大家', '所有人',
  '忽然', '然后', '只是', '可是', '但是', '于是', '随后', '片刻', '这时', '那时', '话音',
  '沉默', '半晌', '抬头', '低头', '开口', '点头', '摇头', '皱眉', '声音', '语气', '目光', '眼神',
  '一声', '一句', '一道', '一切', '一边', '一边', '似乎', '仿佛', '终于', '依旧', '仍然',
]);

const SPEAKER_HINT = /([\u4e00-\u9fa5]{2,3})(?=说|道|问|答|笑|喊|叫|应|点头|摇头|开口|抬头|低头|皱眉|沉默|愣住|叹了口气|看向|望着)/g;

function guessNames(chapters, limit = 14) {
  const counts = new Map();
  for (const ch of chapters) {
    const body = ch.body;
    let m;
    SPEAKER_HINT.lastIndex = 0;
    while ((m = SPEAKER_HINT.exec(body)) !== null) {
      const w = m[1];
      if (NAME_STOP.has(w)) continue;
      if ([...w].some((c) => FUNC_CHARS.has(c))) continue;
      counts.set(w, (counts.get(w) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .filter(([, c]) => c >= 8)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([w, c]) => ({ name: w, weight: c }));
}

function ngramTop(text, top = 30, ns = [2, 3], ban = []) {
  const counts = new Map();
  const limit = 300000;
  for (const n of ns) {
    for (let i = 0; i + n <= text.length; i += 1) {
      let ok = true;
      for (let k = 0; k < n; k += 1) {
        const c = text[i + k];
        if (!CJK.test(c) || FUNC_CHARS.has(c)) { ok = false; break; }
      }
      if (!ok) continue;
      const gram = text.slice(i, i + n);
      counts.set(gram, (counts.get(gram) || 0) + 1);
      if (counts.size > limit) {
        for (const [k, v] of counts) if (v <= 1) counts.delete(k);
      }
    }
  }
  return [...counts.entries()]
    .filter(([w, c]) => c >= 12 && !ban.some((n) => n.includes(w) || w.includes(n)))
    .sort((a, b) => b[1] - a[1])
    .slice(0, top)
    .map(([w, c]) => ({ w, c }));
}

function pct(part, whole) {
  return whole ? Number(((part / whole) * 100).toFixed(1)) : 0;
}

/* 描写示范：从 index.scenes 按类别分短/中/长三档，全部逐字引用，零模型成本。 */
function demoDoc(index, stamp) {
  const CATS = [
    ['夜与灯', '环境·光与暗', '写夜、写灯、写室内外光线的落点', /灯光|月光|夜色|星光|影子|光晕|天亮|昏暗|亮起/],
    ['雨', '环境·天气', '写雨、写潮气、写伞下的空间', /雨|伞|潮气|湿|水汽|雷声/],
    ['疼与伤', '身体·疼痛', '写受伤、写疼的层次，不写“很疼”', /疼|痛|伤口|血|骨头|淤/],
    ['拥抱', '身体·贴近', '写抱、写力道、写隔着的衣物', /抱|搂|怀里|怀中/],
    ['触碰', '身体·接触', '写指尖、手腕、发梢这类最小接触', /指尖|手指|掌心|拇指|手腕|发梢|碰/],
    ['哭', '情绪·崩', '写哭，写压不住的那一刻', /哭|泪|哽咽|抽气/],
    ['笑', '情绪·松', '写笑，写笑之前那半秒', /笑|嘴角|眉眼|弯起/],
    ['做饭下厨', '日常·手艺', '写做饭的手上动作与声音', /锅|油|火候|切|炒|煮|灶|菜刀|糖色/],
    ['吃饭', '日常·同桌', '写吃饭，写碗筷与沉默', /吃|饭|碗|筷|菜/],
  ];
  const BAD = ['枪林弹雨', '刀光剑影', '血雨腥风'];
  const spread = (arr, k) => {
    if (arr.length <= k) return arr;
    const step = (arr.length - 1) / (k - 1);
    return Array.from({ length: k }, (_, i) => arr[Math.round(i * step)]);
  };
  const out = [
    '# 描写示范 · 原文三档',
    '',
    '> 这一份全是**原文原句**，逐字引用、带章号，没有一句是规则。',
    '> 用法：写某个场景前，先在对应类别里挑同一档的 3 段读一遍，照它们的**句长、感官顺序、动作颗粒度**写；写你自己的内容，不要抄这里的句子。',
    '> 三档的含义：短档＝一句一个画面（节奏快、情绪紧）；中档＝一句半到两句（最常用）；长档＝一整段铺开（停下来的时候用，一章不超过 3 处）。',
    `> 生成于 ${stamp}；本文件由 \`index/scenes.json\` 直接导出，可随时用 \`/novel-kb-merge\` 之外的方式重建。`,
    '',
  ];
  const scenes = index.scenes || {};
  for (const [key, title, use, kw] of CATS) {
    const items = scenes[key] || [];
    const by = { 0: [], 1: [], 2: [] };
    for (const it of items) {
      const t = String(it.段 || '').replace(/\s+/g, ' ').replace(/\|/g, '／');
      const n = t.length;
      if (!n || t.includes('“') || BAD.some((b) => t.includes(b)) || !kw.test(t)) continue;
      const b = n >= 8 && n <= 24 ? 0 : n >= 25 && n <= 64 ? 1 : n >= 65 && n <= 150 ? 2 : -1;
      if (b < 0) continue;
      by[b].push([Number(it.章) || 0, t]);
    }
    if (!by[0].length && !by[1].length && !by[2].length) continue;
    out.push(`## ${title}`, '', `*${use}*`, '');
    for (const [b, label] of [[0, '短档（8–24 字）'], [1, '中档（25–64 字）'], [2, '长档（65–150 字）']]) {
      const arr = by[b].sort((x, y) => x[0] - y[0]);
      if (!arr.length) continue;
      out.push(`**${label}**`, '');
      for (const [ch, t] of spread(arr, 3)) out.push(`> ${t}（ch${ch}）`, '');
    }
  }
  out.push('## 怎么用这三档', '');
  out.push('- 同一段场景里不要三档混着用：要么一直短、要么中档铺、要么长档停一次。');
  out.push('- 动物体先给**一个**细节（碗沿的水、袖口的线头），比列三样更像人写的。');
  out.push('- 情绪不写名字：不写“他很心疼”，写他做了什么（把碗放下、手停在半空）。');
  out.push('- 三档是“最常见的样子”，不是“唯一的样子”：想整段写、想两个字一段，都可以。');
  out.push('');
  return out.join('\n');
}

export { appearanceDoc, propsDoc };

export function buildDocs(meta, chapters, names, index, H) {
  const title = meta.title || '未命名作品';
  const s = index.stats.全书 || {};
  const total = chapters.length;
  const allText = chapters.map((c) => c.body).join('\n');

  // ---- 人物盘：出场 / 台词 / 代表句
  const who = names.length ? names : guessNames(chapters).map((x) => x.name);
  const guessed = names.length ? [] : who.slice();

  const perName = new Map();
  for (const n of who) {
    perName.set(n, { name: n, chapters: [], first: 0, last: 0, lines: [], firstSentence: '' });
  }
  chapters.forEach((ch, i) => {
    const no = i + 1;
    for (const [n, info] of perName) {
      if (ch.body.includes(n)) {
        info.chapters.push(no);
        if (!info.first) info.first = no;
        info.last = no;
        if (!info.firstSentence) {
          const para = H.paragraphsOf(ch.body).find((p) => p.includes(n)) || '';
          info.firstSentence = para.slice(0, 60);
        }
      }
    }
  });

  const dialogue = index.dialogue || [];
  for (const row of dialogue) {
    const info = perName.get(row[1]);
    if (info) info.lines.push({ ch: row[0], text: row[2] });
  }

  const ranked = [...perName.values()].sort((a, b) => b.chapters.length - a.chapters.length);
  // 男女主优先用作者填的（meta.leads）；没填才按出场章数取前两名。
  // 为什么必须能手填：按出场量排第二的常常是师父/反派（斗罗里就是"大师"），
  // 生成"女主角外貌 · 大师"这种文档，全篇摘句都是别人的。
  const leads = (meta && meta.leads) || {};
  const byName = (nm) => (nm && perName.get(nm)) || null;
  const lead = byName(leads.boy) || ranked[0] || { name: '主角甲', chapters: [], lines: [] };
  const second = byName(leads.girl) || ranked.find((x) => x.name !== lead.name) || { name: '主角乙', chapters: [], lines: [] };

  // 选人规则（2026-12-05 改）：核心同伴与配角都按「与男女主同场章数」排，
  // 出场量只当门槛（>= 10 章）。纯按出场量切会把"出场少但每场都在"的人裁掉
  // （苏妙琴 26 章、几乎每次都跟钱轩睿一起出现），也会把"出场多但从不与主角同场"
  // 的路人甲塞进核心。
  const chapterSets = { boy: new Set(lead.chapters), girl: new Set(second.chapters) };
  const others = ranked
    .filter((i) => i.name !== lead.name && i.name !== second.name)
    .map((i) => ({
      info: i,
      co: i.chapters.filter((c) => chapterSets.boy.has(c) || chapterSets.girl.has(c)).length,
    }));
  const CORE_MIN_CHAPTERS = 10;
  const coreList = others
    .filter((x) => x.info.chapters.length >= CORE_MIN_CHAPTERS)
    .sort((a, b) => (b.co - a.co) || (b.info.chapters.length - a.info.chapters.length))
    .slice(0, 10)
    .map((x) => ({ ...x.info, co: x.co }));
  const coreNames = new Set(coreList.map((i) => i.name));
  const minorList = others
    .filter((x) => !coreNames.has(x.info.name) && x.info.chapters.length >= CORE_MIN_CHAPTERS && x.co >= 2)
    .sort((a, b) => (b.co - a.co) || (b.info.chapters.length - a.info.chapters.length))
    .slice(0, 16)
    .map((x) => ({ ...x.info, co: x.co }));
  const basisOf = (i) => (i.first ? 'ch' + i.first : '') + (i.co ? ' · 同场 ' + i.co + ' 章' : '');

  const pickLines = (info, want = 8) => {
    const list = info.lines.filter((l) => l.text.length >= 4 && l.text.length <= 30);
    if (!list.length) return [];
    const step = Math.max(1, Math.floor(list.length / want));
    const out = [];
    for (let i = 0; i < list.length && out.length < want; i += step) out.push(list[i]);
    return out;
  };

  const avgLen = (info) =>
    info.lines.length
      ? Number((info.lines.reduce((a, l) => a + l.text.length, 0) / info.lines.length).toFixed(1))
      : 0;

  // ---- 章末标点分布
  const endMarks = { 省略号: 0, 引号: 0, 句号: 0, 问号: 0, 感叹号: 0, 其它: 0 };
  for (const ch of chapters) {
    const paras = H.paragraphsOf(ch.body);
    const last = (paras[paras.length - 1] || '').trim();
    if (!last) { endMarks.其它 += 1; continue; }
    if (/\.\.\.$|……$/.test(last)) endMarks.省略号 += 1;
    else if (/[”」』]$/.test(last)) endMarks.引号 += 1;
    else if (/。$/.test(last)) endMarks.句号 += 1;
    else if (/？$/.test(last)) endMarks.问号 += 1;
    else if (/！$/.test(last)) endMarks.感叹号 += 1;
    else endMarks.其它 += 1;
  }

  // ---- 章名骨架：每 5% 取一个
  const step = Math.max(1, Math.floor(total / 20));
  const skeleton = chapters
    .map((ch, i) => ({ no: i + 1, title: ch.title }))
    .filter((x) => x.no === 1 || x.no === total || x.no % step === 0)
    .slice(0, 26);

  // ---- 结局原文
  const lastChapter = chapters[total - 1] || { title: '', body: '' };
  const lastParas = H.paragraphsOf(lastChapter.body).slice(-7);

  // ---- 高频词
  const terms = ngramTop(allText, 30, [2, 3], who);

  // ---- 双人同场
  const pairChapters = lead.chapters.filter((no) => (perName.get(second.name)?.chapters || []).includes(no));
  const pairScenes = [];
  for (const kind of ['触碰', '拥抱', '牵手', '吻', '沉默', '夜与灯']) {
    for (const sc of index.scenes[kind] || []) {
      const text = sc.段 || '';
      if (lead.name && second.name && text.includes(lead.name) && text.includes(second.name)) {
        pairScenes.push({ kind, ch: sc.章, text });
      }
    }
  }
  pairScenes.sort((a, b) => a.ch - b.ch);

  // ---- 线头：名字最后一次出现早于全书 85%，之后不再提
  const threads = ranked
    .filter((i) => i.first > 0 && i.last < total * 0.85 && i.chapters.length >= 3)
    .slice(0, 12)
    .map((i) => `| ${i.name} | ${i.last} / ${total} | ${i.chapters.length} 章 | ${i.firstSentence.slice(0, 30)} |`);

  const fmt = (v, unit = '') => (v === undefined || v === null ? '—' : `${v}${unit}`);
  const metricsTable = `| 指标 | 实测 |
|---|---|
| 字数 | ${fmt(s.字数)} |
| 段数 | ${fmt(s.段数)} |
| 段均字数 | ${fmt(s.段均字数)} |
| 单句成段 | ${fmt(s.单句成段百分比, '%')} |
| 纯对话段 | ${fmt(s.纯对话段百分比, '%')} |
| 景物段 | ${fmt(s.景物段百分比, '%')} |
| 半角三点 \`...\` | ${fmt(s.半角三点)} 次（每千字 ${fmt(s.每千字半角三点)}） |
| 全角六点 \`……\` | ${fmt(s.全角六点)} 次 |`;

  const stamp = new Date().toISOString().slice(0, 10);
  const note = `> 生成于 ${stamp}；数据源：\`corpus/\` + \`index/\`。**标「统计」的段落由插件从原文直接算出，可复现；标「待精修」的段落需要人/agent 读原文后补。** 精修用 \`/novel-kb-refine\`。`;

  const docs = {};

  docs['00-入口'] = `# ${title} · 知识库入口

${note}

## 一、这个库是什么

一本长篇的续写底座。原文、索引、人物、文体基线、写作规程都在这里，任何新对话拿到这个目录就能直接开工。

## 二、原文与索引在哪

| 文件 | 内容 |
|---|---|
| \`corpus/full.txt\` | 合并全文（${fmt(s.字数)} 字） |
| \`corpus/ch0001.txt … ch${String(total).padStart(4, '0')}.txt\` | 单章，首行是章名 |
| \`index/chapters.tsv\` | 章号 / 卷名 / 章名 / 字数 / 段数 / 对话段数 / 出场人物 |
| \`index/dialogue.tsv\` | 章号 / 说话人 / 台词 / 前文（归属是结构推断，引用前回原文核对） |
| \`index/scenes.json\` | 16 类场景切片，每段带章号 |
| \`index/stats.json\` | 全书指标 |

## 三、规模

- 章数：**${total}**　字数：**${fmt(s.字数)}**　段数：${fmt(s.段数)}
- 台词条数：${fmt(index.stats.台线条数)}

## 四、人物出场量（统计）

${who.length ? `| 人物 | 出场章数 | 首次 | 最后一次 | 台词条数 | 台词均长 |
|---|---|---|---|---|---|
${ranked.slice(0, 12).map((i) => `| ${i.name} | ${i.chapters.length} | ${i.first} | ${i.last} | ${i.lines.length} | ${avgLen(i)} |`).join('\n')}` : '（原文里没识别出稳定人名，请在上方「角色名」里手动填几个，重新建库。）'}
${guessed.length ? `\n> 这些人名是插件从「XX说／XX道」这类句式反推的候选，可能混入非人名，请在面板里手动核对。` : ''}

## 五、八份文档各回答什么

| 文档 | 回答的问题 |
|---|---|
| \`01-世界与主线\` | 力量体系、卷结构、时间线、结局状态、没被收掉的线头 |
| \`02-男主角\` | 他的经历锚点、语言规律、身体与习惯、先例门槛 |
| \`03-女主角\` | 她的经历锚点、语言规律、身体与习惯、先例门槛、称呼体系 |
| \`04-群像\` | 每个配角的出场量、首次登场原句、与主角的关系 |
| \`05-感情线\` | 关系位移表、同场章、亲密行为的"做过/没做过" |
| \`06-文体基线\` | 可量化的文风指纹与标点硬规则 |
| \`07-写作规程\` | 动笔六步、段落骨架、门禁阈值、自检清单 |

## 六、接手步骤（给新对话）

1. 读本文件 + \`06-文体基线\` + \`02-男主角\` + \`03-女主角\`。
2. 写哪类场景，就先从 \`index/scenes.json\` 抽 3–5 段同类原文当语感锚。
3. 设定只从 \`kb/\` 与原文来；没写的一律先 grep \`corpus/\`，查不到就留空。
4. 交付前按 \`07-写作规程\` 的门禁表量一遍。
`;

  docs['01-世界与主线'] = `# 世界 · 主线 · 时间线

${note}

## 一、章名骨架（统计：每 ${step} 章抽一个节点）

${skeleton.map((x) => `- 第 ${x.no} 章　${x.title}`).join('\n')}

> 章名只是骨架，**不能当内容用**。定主线前必须读该章正文。

## 二、高频术语（统计：全文 2–3 字片段 top 30，已剔除人物名与虚词）

${terms.length ? terms.map((t) => `\`${t.w}\`×${t.c}`).join('　') : '（样本太小，未统计）'}

> 用法：这里面通常能一眼看出力量体系、组织名、地名。挑出 5–10 个反复出现的，回原文看它第一次出现的那章怎么解释的，写进下面的「力量体系」。

## 三、力量体系

**待精修。** 要求：每个层级 / 术语给出处章号，并写清"上一级压下一级"的具体表现（谁被谁压制、结局如何）。

## 四、势力与对立

**待精修。** 要求：每方势力写三件——目标、手上有什么、在第几章被打断。

## 五、主线时间线

**待精修。** 12–20 个节点，格式：\`第N章 | 一句话事件 | 谁推动 | 世界因此变了什么\`。

## 六、结局状态（统计：最后一章最后 ${lastParas.length} 段原文）

> 第 ${total} 章 ${lastChapter.title}

${lastParas.map((p) => `> ${p}`).join('\n>\n')}

**待精修。** 在上面的原文之后补：哪些人活着、哪些设定被关闭、哪些被留着。

## 七、没被收掉的线头（统计：最后一次出场早于全书 85%，且出场≥3 章）

${threads.length ? `| 名字 | 最后出现（章 / 全书） | 出场章数 | 首次登场那句 |
|---|---|---|---|
${threads.join('\n')}` : '（没有检测到明显断线的角色。）'}

> 这条只说明"某人后来不出现了"，不等于"他的线没交代"——有的角色是自然地退场。要判定是不是坑，得回原文看他最后一次出场时说了什么。
`;

  const leadBlock = (who0, which) => `# ${which}

${note}

## 一、${who0.name}（统计）

- 出场：${who0.chapters.length} 章（首次第 ${who0.first} 章，最后一次第 ${who0.last} 章），占全书 ${pct(who0.chapters.length, total)}%
- 台词：${who0.lines.length} 条，均长 ${avgLen(who0)} 字
- 首次登场那句：${who0.firstSentence || '—'}

代表台词（统计抽样，引用前回原文核对）：

${pickLines(who0).map((l) => `- 第 ${l.ch} 章：「${l.text}」`).join('\n') || '- （台词索引里没抽到，需手动补）'}

## 二、要补的四块（待精修）

1. **经历锚点**：章号 + 一句话。至少 10 条，覆盖起点、转折、最低点、终局。
2. **语言规律**：句长、用词、称呼体系、失控时怎么变。每条配 3 句原句 + 章号。
3. **身体与习惯**：动作、饮食、手艺、偏好。带章号。
4. **先例门槛**：想${which === '男主角' ? '他' : '她'}做一件原文没做过的事，需要先补哪一步；原文里最接近的先例是哪一章。不是禁令。

> 这份档案只写一个人。另一个人只以「${which === '男主角' ? '他怎么对她' : '她怎么对他'}」的形式出现，不要写成双人档案。
`;

  docs['02-男主角'] = leadBlock(lead, '男主角');
  docs['03-女主角'] = `${leadBlock(second, '女主角')}

## 三、称呼体系（全书频次，统计）

${(() => {
  const pairs = new Map();
  for (const n of who) {
    const c = (allText.match(new RegExp(n, 'g')) || []).length;
    if (c) pairs.set(n, c);
  }
  return [...pairs.entries()].map(([n, c]) => `- \`${n}\` 出现 ${c} 次`).join('\n');
})()}

> 称呼是这本书最容易串味的地方：谁在什么情况下换称呼、换称呼是不是意味着关系位移，必须逐条回原文确认，**不要按常识推断**。
`;

  docs['04-群像'] = `# 群像与关系网

${note}

## 一、出场量排序（统计）

| 人物 | 出场章数 | 首次 | 最后一次 | 台词条数 | 台词均长 | 首次登场原句 |
|---|---|---|---|---|---|---|
${ranked.slice(0, 25).map((i) => `| ${i.name} | ${i.chapters.length} | ${i.first} | ${i.last} | ${i.lines.length} | ${avgLen(i)} | ${i.firstSentence.replace(/\|/g, '／').slice(0, 34)} |`).join('\n')}

## 二、与主角同场最多的（统计）

${(() => {
  const base = new Set(lead.chapters);
  const rows = ranked
    .filter((i) => i.name !== lead.name)
    .map((i) => ({ name: i.name, both: i.chapters.filter((c) => base.has(c)).length }))
    .filter((r) => r.both >= 3)
    .sort((a, b) => b.both - a.both)
    .slice(0, 10);
  return rows.length
    ? `| 人物 | 与 ${lead.name} 同场章数 |\n|---|---|\n${rows.map((r) => `| ${r.name} | ${r.both} |`).join('\n')}`
    : '（没有明显同场关系，或人名未校准。）';
})()}

## 七、核心同伴：性格与外貌（三句，待精修）

> 选人规则：出场 ≥ 10 章，按「与男女主同场章数」从多到少取前 10。同场多的才会被写进正文。

> 写戏时**只按这三句取人**：第一句定他怎么开口（或先做什么、再说什么），第二句定他动手与小动作的样子，第三句定他在什么情况下变脸、破防。
> 外貌最多三句：一眼能认出的一点 + 平时穿什么、什么姿态 + 一个能被别人拿来打趣或心疼的细节。原文没写的写「未细写」，**不准自己补一套**。
> 三句是上限，不是配额：原文只够一句就写一句。已有列不删、不改名；想加列（「口头禅」「小动作」）直接加。

| 角色 | 定位 | 性格（三句以内） | 外貌（三句以内） | 依据 |
|---|---|---|---|---|
${coreList.map((i) => `| ${i.name} |  |  |  | ${basisOf(i)} |`).join('\n')}

## 八、配角：性格与外貌（更简，半句，待精修）

> 选人规则：出场 ≥ 10 章且与男女主同场 ≥ 2 章，按同场章数取前 16。不够 10 章的只在「一、出场量」里查，不单独成行。

> 只写「能让读者一下记住」的那一点；写不出就空着。

| 角色 | 性格 | 外貌 | 依据 |
|---|---|---|---|
${minorList.map((i) => `| ${i.name} |  |  | ${basisOf(i)} |`).join('\n')}

## 三、每人要补的一句话（待精修）

格式：\`名字 | 称呼方式 | 亲密度 | 互动惯性（他每次都怎么反应） | 一句话记忆点\`

优先补上面前五位。**记忆点必须是原文里的具体动作或原句**，不是形容词。
`;

  docs['05-感情线'] = `# 感情线

${note}

## 一、两位主线人物（统计口径：出场章数最多的两位）

- ${lead.name}：${lead.chapters.length} 章
- ${second.name}：${second.chapters.length} 章
- **同场章：${pairChapters.length} 章**，占全书 ${pct(pairChapters.length, total)}%

同场章分布（前 40 个）：${pairChapters.slice(0, 40).join('、') || '—'}

## 二、亲密行为：原文命中统计

${(() => {
  const rows = [];
  const probe = {
    牵手: /牵|十指|握住手/,
    拥抱: /抱|揽|搂/,
    触碰: /指尖|手指|掌心|拇指|碰/,
    吻: /吻/,
    同床: /同床|一张床|床上/,
  };
  for (const [k, re] of Object.entries(probe)) {
    const hitCh = chapters
      .map((ch, i) => (re.test(ch.body) ? i + 1 : 0))
      .filter(Boolean);
    rows.push(`| ${k} | ${hitCh.length} 章 | ${hitCh.slice(0, 12).join('、') || '—'} | ${hitCh.length > 12 ? '…' : ''} |`);
  }
  return `| 行为 | 命中章数 | 最早出现的章 | |\n|---|---|---|---|\n${rows.join('\n')}`;
})()}

> 这张表只说明"这些字出现在哪些章"，不说明关系进展。**每一条都要点进去看是谁跟谁**——同一个"抱"字，可能是抱兄弟、抱伤员。

## 三、同场且带接触关键词的段落（统计，最多 40 条）

${pairScenes.length
    ? pairScenes.slice(0, 40).map((x) => `- 第 ${x.ch} 章〔${x.kind}〕${x.text.replace(/\n/g, ' ')}`).join('\n')
    : '（没抽到两人同场的接触段落；可能是人名未校准，或原文用代称。）'}

## 四、关系位移表（待精修）

| 章 | 事件 | 关系位移（前进 / 回撤 / 停滞） | 原文关键句 |
|---|---|---|---|

规矩：
- 只记录**有原文支撑**的位移，含糊的标"未确认"。
- 位移必须落在具体动作上，不写"感情升温"。
- 回撤也要记：作者让关系后退的章，往往比前进的章更能说明人物。
`;

  docs['06-文体基线'] = `# 文体基线

${note}

## 一、全书指标（统计）

${metricsTable}

## 二、标点硬规则（统计 + 派生）

- 半角三点 \`...\`：${fmt(s.半角三点)} 次，每千字 ${fmt(s.每千字半角三点)} 次 → **这是句内与句末的默认省略号**。
- 全角六点 \`……\`：${fmt(s.全角六点)} 次，与半角之比约 1 : ${s.全角六点 ? Math.round(s.半角三点 / s.全角六点) : '—'}。

**待精修**：把「\`……\` 是否只用于独占一行的转场」这件事用计数证明（数一下独占行的 \`……\` 与独占行的 \`...\`），写进本节。极性写反是最容易露馅的破绽。

## 三、章末标点分布（统计）

| 结尾 | 章数 | 占比 |
|---|---|---|
| 省略号 | ${endMarks.省略号} | ${pct(endMarks.省略号, total)}% |
| 引号（台词收尾） | ${endMarks.引号} | ${pct(endMarks.引号, total)}% |
| 句号 | ${endMarks.句号} | ${pct(endMarks.句号, total)}% |
| 问号 | ${endMarks.问号} | ${pct(endMarks.问号, total)}% |
| 感叹号 | ${endMarks.感叹号} | ${pct(endMarks.感叹号, total)}% |
| 其它 | ${endMarks.其它} | ${pct(endMarks.其它, total)}% |

> 章末怎么收，是作者的签名动作。上面占比最高的那一种，就是续写时该用的。

## 四、高频件（统计）

${terms.length ? terms.slice(0, 20).map((t) => `\`${t.w}\`×${t.c}`).join('　') : '（样本太小）'}

## 五、句段骨架（待精修）

从原文抽 3 个典型段落，逐行标注功能（环境 / 动作 / 内心 / 对话 / 节拍词），得出可照抄的排列模板。

## 六、禁用与伪禁忌（待精修）

- **禁用**：这本书 0 次的表达（数一遍确认，例如某些 AI 腔套话）。
- **伪禁忌**：看着像 AI 腔、其实作者高频使用的词——误禁会失真，必须用计数证明它高频。

## 七、门禁阈值（由上面实测值派生，可直接用）

| 指标 | 允许区间 | 依据 |
|---|---|---|
| 段均字数 | ${Math.round((s.段均字数 || 20) * 0.75)} – ${Math.round((s.段均字数 || 20) * 1.3)} | 实测 ${fmt(s.段均字数)} |
| 单句成段% | ${Math.max(35, Math.round((s.单句成段百分比 || 70) - 12))} – ${Math.min(95, Math.round((s.单句成段百分比 || 70) + 8))} | 实测 ${fmt(s.单句成段百分比, '%')} |
| 纯对话段% | ${Math.max(1, Math.round((s.纯对话段百分比 || 8) * 0.4))} – ${Math.round((s.纯对话段百分比 || 8) * 2.6 + 4)} | 实测 ${fmt(s.纯对话段百分比, '%')} |
| 景物段% | ${Math.max(5, Math.round((s.景物段百分比 || 30) * 0.7))} – ${Math.min(60, Math.round((s.景物段百分比 || 30) * 1.25))} | 实测 ${fmt(s.景物段百分比, '%')} |
| 每千字半角三点 | ≥ ${Math.max(1, Math.round((s.每千字半角三点 || 5) * 0.6))} | 实测 ${fmt(s.每千字半角三点)} |
`;

  docs['07-写作规程'] = `# 写作规程

${note}

## 一、三条铁律

1. **设定只从原文与知识库来**。没写的先 grep \`corpus/\`；原文也没有，分两种：**世界规则、力量等级、谁生谁死**不许补，留空或写"原文未交代"；**外貌、生活细节、说话习惯**可按人物合理想象，但只能定一次并写进对应文档，之后全书一致。
2. **不发明人物反应**。反应类型必须在原文出现过；没有就换成动作。
3. **不概括，只给句子**。不写"两人聊了很久"，写他们说了什么、手在做什么、窗外是什么光。

## 二、动笔六步

1. 定场景类型 → 从 \`index/scenes.json\` 抽 3–5 段同类原文，贴进上下文（只读这几段也要读原文，不许凭印象）。
2. 从 \`index/dialogue.tsv\` 抽要说话的人 5–8 句台词，对齐句长（本书主角台词均长：${ranked.slice(0, 2).map((i) => `${i.name} ${avgLen(i)} 字`).join('，')}）。
3. 列这一章的三件事：谁想要什么 / 被什么挡住 / 停在哪一句。
4. 写完（先写完，不修）。
5. 量指标，与 \`06-文体基线\` 对照；偏了就补段落，不重写整章。
6. 逐句核对：这句里的设定，原文哪一章支持？

## 三、段落骨架（照这个配比写）

- 一句成段是常态（本书单句成段 ${fmt(s.单句成段百分比, '%')}），但**不要每句都成段**——句均 ${fmt(s.段均字数)} 字/段才对。
- 纯对话段控制在 ${fmt(s.纯对话段百分比, '%')} 左右
- **想原样保留某一段**：在段首打一个 ￥（中文输入法 Shift+4）或 ※，去 AI 味时整段跳过、一个字都不改，交稿前把符号删掉。；台词优先写成"他说：'……'"或裸引号段落，不要每句都加提示语。

## 四、标点（见 06-文体基线）

- 句内与句末用 \`...\`，每千字 ${fmt(s.每千字半角三点)} 个以上。
- \`……\` 只在需要停顿/转场时用，而且大概率要独占一行。
- 章末按 05 第三节占比最高的那种收。

## 五、交付前自检

| 检查项 | 通过标准 |
|---|---|
| 段均字数 | 落在 05 第七节区间 |
| 单句成段% | 落在区间 |
| 纯对话段% | 落在区间 |
| 景物段% | 落在区间 |
| 每千字半角三点 | ≥ 下限 |
| 每句设定 | 能指到章号 |
| 人物反应 | 原文出现过同类 |
| 章末 | 与 05 第三节一致 |

## 六、写完怎么报

一章一文件写到 \`drafts/\`，结尾附「本章自检」：五项指标实测值 + 本章引用的原文锚点章号 + 本章我自己加的、原文没有的东西（必须列出来）。
`;

  // 能力关键词命中：给 10-能力与常识 一个可复现的定位表（只统计，不解释）
  const ABILITY_WORDS = ['光属性', '念力', '神力', '神念', '引神者', '兽形', '法相', '獬豸'];
  const ability = ABILITY_WORDS.map((w) => {
    const chs = [];
    let count = 0;
    chapters.forEach((c, i) => {
      const hit = ((c && c.body) || '').split(w).length - 1;
      if (hit > 0) {
        count += hit;
        chs.push(i + 1);
      }
    });
    return [w, count, chs];
  }).filter(([, c]) => c > 0);

  docs['09-成长与阶段'] = `# 成长与阶段

> 这份表回答"此刻能写到哪一步"。**只写门槛，不写禁令**：越过一档不是错，是需要在文里交代走到那一步的过程。
> 生成于 ${stamp}；当前是骨架，用技能 \`novel-kb-refine\` 或「写进知识库」按原文补实。

## 角色成长阶段
| 角色 | 档位 | 此刻能做什么 | 下一档的解锁条件 | 证据 |
|---|---|---|---|---|
${ranked.slice(0, 3).map((n) => `| ${n.name} | 待精修 | 待精修 | 待精修 | 待精修 |`).join('\n') || '| 待精修 | 待精修 | 待精修 | 待精修 | 待精修 |'}

## 情感阶段
| 档位 | 关系位置 | 此刻允许的最近距离 | 下一档解锁条件 | 证据 |
|---|---|---|---|---|
| 待精修 | 待精修 | 待精修 | 待精修 | 待精修 |

## 怎么用这张表
1. 动笔前先定位：现在在第几档。
2. 想写更高一档的事，就在这一章里补出解锁过程（几句话、一个事件、一次失控都算）。
3. 同档的事随便写，不用交代。
`;

  docs['10-能力与常识'] = `# 能力与常识

> 这份表回答"这个世界里这件事会怎样"。标「原文未交代」的条目不是限制，是**空位**，可以自由设定。
> 生成于 ${stamp}；关键词命中数为插件统计，条目内容需要按原文补实。

## 能力可用性

### 能力对日常的默认影响（写任何物理动作前先看）

| 维度 | 主角 | 另一主角 | 依据 |
| --- | --- | --- | --- |
| 力气 | 待精修 | 待精修 | — |
| 速度 | 待精修 | 待精修 | — |
| 感官 | 待精修 | 待精修 | — |
| 耐痛 / 恢复 | 待精修 | 待精修 | — |
| 日常体力消耗 | 待精修 | 待精修 | — |

> 规则：写「重 / 累 / 疼 / 搬不动」之前查这张表；表里没有的，按能力等级推一个默认倾向，并在回执里注明是推的。能力只有在被限制时才构成压力——没限制时，不要让他们为普通物件吃力。
| 谁 | 能力 | 平时能做什么 | 能不能替代日常物件 | 什么时候不能用 | 证据 |
|---|---|---|---|---|---|
| 待精修 | 待精修 | 待精修 | 待精修 | 待精修 | 待精修 |

## 关键词命中（统计，帮助定位证据章）
${ability.map(([w, c, chs]) => `- \`${w}\`：${c} 处${chs.length ? `，例：${chs.slice(0, 6).map((n) => `(ch${n})`).join(' ')}` : ''}`).join('\n') || '- 全书未出现明显的能力关键词'}

## 世界常识
| 事项 | 原文怎么写 | 证据 |
|---|---|---|
| 城市与住地 | 待精修 | 待精修 |
| 季节与气候 | 原文未交代 | — |
| 通讯方式 | 待精修 | 待精修 |
| 社会对引神者的态度 | 待精修 | 待精修 |
`;

  docs['11-描写示范'] = demoDoc(index, stamp);

  // 14 号：女主角外貌。新书也能自动生成——只放"真的在原文里出现过的句子"，
  // 其余标成空位（C 层）：作者可以自己定，也可以让写手按人物合理想象后写回本表。
  docs['14-女主角外貌'] = appearanceDoc(
    second,
    chapters,
    allText,
    H,
    stamp,
    // 别的人名：句子里出现他们，就说明这句写的是别人，不是她
    who.filter((x) => x && second && x !== second.name),
  );

  // 15 号：物件与日常（时间/季节/可复用物件）。新书也能自动生成骨架。
  docs['15-物件与日常'] = propsDoc(chapters, allText, stamp);

  docs['_changes'] = [
    '# 变更日志（续写产生的新设定）',
    '',
    '> 每写一章、只要动了世界就在这里添一条。A 层改动必须先问用户。',
    '',
    '| 章 | 类型 | 变了什么 | 依据 | 已回写 |',
    '|---|---|---|---|---|',
  ].join('\n');
  return docs;
}

/* ---- 14 号：女主角外貌 ------------------------------------------------
   只写"原文里真的出现过的东西"。三种层：
   A 原文有的描写（带章号，可带版本）、B 口径与密度（静态规矩）、C 完全自由层（衣着/妆造/身体状态/痕迹）。
   关键词桶是宽网，取出后再判"这一句的主语像不像她"，可疑的标「主语待核」。 */
function appearanceDoc(lead, chapters, allText, H, stamp, others = []) {
  const name = (lead && lead.name) || '女主角';
  const buckets = [
    ['肤', ['白皙', '白嫩', '莹润', '细腻', '瓷', '羊脂', '肌肤']],
    ['眼', ['眸', '眼睫', '睫毛', '眼尾', '眼波', '秋水']],
    ['眉', ['眉毛', '秀眉', '柳眉', '眉梢', '眉眼', '眉形']],
    ['鼻', ['琼鼻', '鼻梁', '鼻尖', '鼻子']],
    ['唇', ['嘴唇', '唇瓣', '双唇', '唇色', '嘴角']],
    ['发', ['长发', '乌发', '银发', '马尾', '发丝', '发梢']],
    ['腰', ['腰肢', '细腰', '腰线']],
    ['腿', ['双腿', '长腿', '膝', '腿根']],
    ['足', ['玉足', '足踝', '脚背', '脚趾', '鞋', '高跟']],
    ['衣', ['裙', '衬衫', '外套', '校服', '毛衣', '丝袜', '袜', '内衣', '胸衣']],
    ['整体', ['倾城', '绝色', '美艳', '美人', '国色', '不可方物', '好看']],
  ];
  const probes = ['鹅蛋脸', '瓜子脸', '圆脸', '杏眼', '桃花眼', '丹凤眼', '柳眉', '琼鼻', '樱桃', '玉足', '银眸', '银发'];
  const probeHit = probes.map((k) => [k, (allText.split(k).length - 1)]);
  const primary = new Set([name, '她', '少女', '女孩']);
  const out = [];
  const used = new Set();
  for (const [tag, kws] of buckets) {
    const got = [];
    const otherNames = others.filter((x) => x && x !== name);
    for (let ci = 0; ci < chapters.length; ci += 1) {
      const ch = chapters[ci];
      const no = ci + 1; // 章号只能从索引来：chapters 里没有 no 字段
      for (const ln of H.paragraphsOf(ch.body)) {
        if (ln.length < 8 || ln.length > 150) continue;
        if (!kws.some((k) => ln.includes(k))) continue;
        const s = ln.replace(/\s+/g, ' ').trim();
        // 取句头当主语位置：只有"句头写的是她"才算她的描写。
        // （否则"宁荣荣鼻子动了动……被小舞强行拉起来"这种会被算成她）
        const head = s.slice(0, 14);
        const named = head.includes(name);
        // 泛称（她/少女/女孩）要求：句头不是"这名/那个/另一个"，且整句里出现过她的名字
        const generic = /^(她|少女|女孩)/.test(head)
          && s.includes(name)
          && !/^(这名|这个|那|另一个|一|但)/.test(head);
        if (!named && !generic) continue;
        // 句头出现别的人名 → 写的是别人
        if (otherNames.some((x) => head.includes(x))) continue;
        // 开头 30 字内就有引号 → 这是台词，不是描写
        if (/[“「『]/.test(s.slice(0, 30))) continue;
        if (/皱眉|眉头|眉开眼笑|扬眉|鼻梁骨|鼻孔|嘴上说|嘴硬|嘴脸|嘴唇很厚|道：|说道|笑道|问道/.test(head)) continue;
        const key = s.slice(0, 24);
        if (used.has(key)) continue;
        used.add(key);
        got.push({ ch: no, text: s, named: named || generic });
        if (got.length >= 3) break;
      }
      if (got.length >= 3) break;
    }
    if (!got.length) continue;
    out.push('### ' + tag);
    out.push('');
    for (const g of got.slice(0, 3)) {
      out.push('> ' + g.text + '（ch' + g.ch + (g.named ? '' : ' · 泛称，意思是指她') + '）');
      out.push('');
    }
  }
  const hitLine = probeHit.filter(([, n]) => n > 0).map(([k, n]) => '`' + k + '` ' + n).join('、') || '（一个都没有）';
  const missLine = probeHit.filter(([, n]) => n === 0).map(([k]) => '`' + k + '`').join('、') || '（无）';
  // A 层版本线索：这些词一旦出现，通常意味着"某一项变过"，报首次出现的章，供作者确认
  const marks = ['银眸', '银发', '白发', '黑发', '长发', '短发', '马尾', '成年', '长大'];
  const verLines = [];
  for (const m of marks) {
    const at = chapters.findIndex((c) => c.body.includes(m));
    if (at >= 0) verLines.push('`' + m + '` 首见 ch' + (at + 1));
  }
  return [
    '# 女主角外貌 · ' + name,
    '',
    '> 生成于 ' + stamp + '。三层：**A 不该乱变（可带版本）** / **B 写法口径** / **C 完全自由**。',
    '> ' + '表格是下限，不是上限：行可以加、列也可以加。模板没写的列按需自行补；已有列不删、不改名、不换顺序。',
    '> A 层原句由插件从 `corpus/` 摘出（带章号可核对）。**A 层可以变，但必须写"版本 + 触发事件 + 生效点"**；没有记录的变化才算违规。',
    '',
    '## 一、A 层：恒定特征（表格 + 原文句子 + 版本记录）',
    '',
    '> 顺序固定：版本表 → 底档数字 → 原文句子。原句放在 A 层最后，是因为它只用来"对味"，不参与设定。',
    '',
    '### A 层版本表（作者补：哪一项变过、什么时候、因为什么）',
    '',
    '| 项 | 当前版本 | 变化记录 | 依据 |',
    '| --- | --- | --- | --- |',
    '| 脸型 |  |  | 原文未写就空着，首现时定一次 |',
    '| 眼型 |  |  |  |',
    '| 瞳色 |  |  |  |',
    '| 发色 |  |  |  |',
    '| 发质发型 |  |  |  |',
    '| 肤色 |  |  |  |',
    '| 眉 |  |  |  |',
    '| 鼻 |  |  |  |',
    '| 唇 |  |  |  |',
    '| 睫毛 |  |  |  |',
    '| 骨架 |  |  |  |',
    '| 腰 |  |  |  |',
    '| 腿 |  |  |  |',
    '| 足 |  |  |  |',
    '| 声音 |  |  |  |',
    '| 永久痕迹 |  |  |  |',
    '| 体味 |  |  |  |',
    '',
    '### 底档数字（正文不一定写，但底档必须有数）',
    '',
    '> 用途：写「他比量她的手指」「替她挑鞋」「一只手能圈住」这种细节时数得对得上。**用不上就不写**，绝不在正文里报简历。',
    '> 原文没交代的按 A 层骨架先给一个建议值，**作者可随时改，改完全书照它**。',
    '',
    '| 项 | 数值 | 依据 / 备注 |',
    '| --- | --- | --- |',
    '| 身高 | 待定（先按 A 层骨架给一个） | 原文有没有写"比他矮半个头"这类相对高度 |',
    '| 体重 | 待定 | 与骨架、体力描写对得上 |',
    '| 三围 | 待定（腰最关键） | 原文若写过"盈盈一握"就据此定腰围 |',
    '| 肩宽 | 待定 | A 层"肩窄/骨架薄" |',
    '| 鞋码（含脚长） | 待定 | 足踝粗细、穿什么鞋 |',
    '| 内衣尺码 | 待定 | 只供"衣服的形"参考，正文一般写不到 |',
    '| 手指（中指/无名指） | 待定 | 与他的手指对比时用 |',
    '| 发长 | 待定 | 能不能散在枕上、扎不扎得起 |',
    '| 颈围 / 锁骨 | 待定 | 留意锁骨句的主语常常不是她 |',
    '| 声音 | 待定（音高不是重点，语气才是） | 平时与激动时怎么变 |',
    '',
    verLines.length ? '- 原文里这些词出现过，可能是"变过"的线索：' + verLines.join('、') + ' —— 请确认是否是一次真实变化，是就填进上表。' : '- 原文里没有明显的变化线索。',
    '',
    '### A 层原文句子（按部位，带章号，可回 `corpus/` 核对）',
    '',
    out.length ? out.join('\n') : '（原文几乎没有正面描写，这一段就留空；写她的时候靠动作与别人的目光。）',
    '',
    '## 二、原文用词体检（写过没有，不是必须这么写）',
    '',
    '- 出现过的：' + hitLine,
    '- **一次都没写过的**：' + missLine,
    '- **没写不等于不能写**：可以按人物合理想象（依据职业/家境/性子/谁在看她），但只能定一次、写进 A 层或 C 层，之后所有章节照它。' + (missLine === '（无）' ? '' : ''),
    '',
    '## \u4e09\u3001B \u5c42\uff1a\u5199\u6cd5\u53e3\u5f84\uff08\u4e0e\u4f5c\u54c1\u65e0\u5173\u7684\u89c4\u77e9\uff0c\u7167\u505a\uff09',
    '',
    '### B1 \u5bc6\u5ea6\uff08\u7ba1\u51e0\u5904\u3001\u591a\u957f\uff0c\u4e0d\u7ba1\u80fd\u5199\u54ea\u513f\uff09',
    '',
    '| \u573a\u5408 | \u5904\u6570 | \u6bcf\u5904 |',
    '| --- | --- | --- |',
    '| \u4e3b\u7ebf\u4ea4\u4ee3\u3001\u8d76\u5267\u60c5 | 0\u20131 \u5904\uff0c\u53ef\u4e3a\u96f6 | \u4e00\u53e5\u5e26\u8fc7 |',
    '| \u5e73\u65f6 | 0\u20132 \u5904\uff08\u5141\u8bb8 0\uff09 | \u22642 \u53e5 |',
    '| \u542b\u84c4 | 2\u20133 \u5904 | \u22643 \u53e5 |',
    '| \u660e\u5199 | 3\u20134 \u5904 | \u53ef\u6210\u6bb5 |',
    '| 18\u7981 | \u4e0d\u9650 | \u968f\u52a8\u4f5c |',
    '',
    '**\u8170\u3001\u817f\u3001\u624b\u3001\u811a\u3001\u9888\u3001\u80a9\u5728\u5e73\u65f6\u6863\u90fd\u53ef\u4ee5\u5199**\u2014\u2014\u9650\u7684\u662f\u4e00\u9875\u91cc\u51fa\u73b0\u51e0\u6b21\uff0c\u4e0d\u662f\u54ea\u4e2a\u90e8\u4f4d\u4e0d\u8bb8\u63d0\u3002',
    '',
    '### B2 \u89c6\u89d2\u4f18\u5148',
    '',
    '| \u89c6\u89d2 | \u5199\u4ec0\u4e48 | \u5bb9\u6613\u5199\u574f\u7684 |',
    '| --- | --- | --- |',
    '| \u4ed6\u770b\u5979 | \u4ed6\u771f\u6b63\u5728\u770b\u7684\u4e00\u5904 + \u4ed6\u7684\u53cd\u5e94 | \u4ece\u5934\u5230\u811a\u62a5\u4e00\u904d |',
    '| \u65c1\u4eba\u770b\u5979 | \u4e00\u4e2a\u5370\u8c61 + \u4e00\u4e2a\u8bef\u4f1a | \u5168\u5458\u9f50\u5938 |',
    '| \u955c\u5b50/\u6c34\u9762/\u7167\u7247 | \u5979\u81ea\u5df1\u4f1a\u6ce8\u610f\u5230\u7684\u5b9e\u7528\u7ec6\u8282 | \u81ea\u5df1\u5938\u81ea\u5df1 |',
    '| \u5979\u81ea\u5df1 | \u53ea\u5173\u5fc3\u5b9e\u7528\u4fe1\u606f\uff08\u978b\u8ddf\u592a\u9ad8\u3001\u9886\u53e3\u592a\u4f4e\u3001\u5934\u53d1\u6321\u773c\uff09 | \u81ea\u5df1\u8bc4\u4ef7\u81ea\u5df1\u957f\u76f8 |',
    '',
    '\u4e00\u6bb5\u91cc\u4e0d\u6362\u89c6\u89d2\u3002',
    '',
    '### B3 \u6b32\u5ff5\u6bb5\uff08\u7528\u6237\u63d0\u5230\u624d\u5199\uff0c\u5199\u624b\u4e0d\u4e3b\u52a8\u5b89\u6392\uff09',
    '',
    '| \u6b65\u9aa4 | \u5199\u4ec0\u4e48 |',
    '| --- | --- |',
    '| 1 \u9501\u89c6\u89d2 | \u5207\u5230\u770b\u7684\u90a3\u4e2a\u4eba\uff0c\u4e0d\u8bb8\u53d9\u8ff0\u8005\u5c55\u89c8 |',
    '| 2 \u5199\u90e8\u4f4d | \u4ed6\u76ef\u4f4f\u54ea\u4e00\u5904\uff08\u53ea\u5199\u4e00\u5904\uff09 |',
    '| 3 \u5199\u7269\u7406\u53cd\u5e94 | \u53e3\u5e72\u3001\u547c\u5438\u53d8\u91cd\u3001\u79fb\u4e0d\u5f00\u773c\u3001\u624b\u60f3\u52a8 |',
    '| 4 \u5979\u7684\u53cd\u5e94 | \u5bdf\u89c9\u4e86\u5c31\u7ed9\u4e00\u4e2a\uff08\u77aa\u56de\u53bb\u3001\u907f\u5f00\u3001\u5f53\u6ca1\u770b\u89c1\uff09 |',
    '| 5 **\u7559\u503a** | \u8fd9\u6bb5\u4e4b\u540e\u5fc5\u987b\u5f15\u51fa\u51b2\u7a81\uff0c\u5199\u8fdb `_changes` \u6216\u60c5\u8282\u5361\u7684\u300c\u540e\u7eed\u8981\u8fd8\u300d |',
    '',
    '**\u6ca1\u6709\u540e\u679c\u7684\u6b32\u5ff5\u6bb5\u662f\u5e9f\u8bdd\u3002**',
    '',
    '### B4 \u7528\u300c\u8863\u670d\u7684\u5f62\u300d\u5199\u8eab\u6750',
    '',
    '> \u7b3c\u7edf\u8bcd\uff08\u51f9\u51f8\u6709\u81f4\u3001\u8eab\u6750\u66fc\u5999\u3001\u817f\u5f88\u957f\uff09**\u53ef\u4ee5\u5199\uff0c\u4f46\u4e0d\u80fd\u53ea\u5199\u5b83**\uff1a\u540e\u9762\u5fc5\u987b\u8ddf\u4e00\u4e2a\u53ef\u611f\u7684\u4e1c\u897f\uff08\u8863\u6599\u3001\u53c2\u7167\u7269\u3001\u88ab\u7ed4\u5230\u7684\u4e1c\u897f\u3001\u522b\u4eba\u7684\u53cd\u5e94\uff09\u3002\u540c\u4e00\u6bb5\u91cc\u4e0d\u8bb8\u4e24\u4e2a\u7b3c\u7edf\u8bcd\u8fde\u7740\uff1b\u5199\u4e0d\u51fa\u53ef\u611f\u7684\u90a3\u4e00\u4e2a\uff0c\u5c31\u5e72\u8106\u4e0d\u7528\u8fd9\u4e2a\u8bcd\u3002',
    '',
    '| \u7b3c\u7edf\u8bcd\uff08\u53ef\u4ee5\u5199\uff09 | \u5fc5\u987b\u914d\u4e00\u4e2a\u76f4\u89c2\u7684\u4e1c\u897f | \u4f8b |',
    '| --- | --- | --- |',
    '| \u51f9\u51f8\u6709\u81f4\u3001\u4e30\u76c8\u9971\u6ee1 | \u8863\u6599\u88ab\u6491\u5f00\u7684\u90a3\u4e00\u5904 | `\u886c\u886b\u7b2c\u4e09\u9897\u6263\u5b50\u7ef7\u7740\uff0c\u5979\u4e00\u5438\u6c14\uff0c\u6263\u773c\u5c31\u9732\u51fa\u4e00\u70b9\u767d` |',
    '| \u8eab\u6750\u66fc\u5999 | \u52a8\u8d77\u6765\u65f6\u5e03\u6599\u7684\u8d70\u5411 | `\u88d9\u5b50\u5728\u80ef\u90a3\u513f\u6491\u8d77\u6765\uff0c\u5f80\u4e0b\u53c8\u6536\u56de\u53bb` |',
    '| \u817f\u5f88\u957f | \u53c2\u7167\u7269\uff0c\u6216\u538b\u51fa\u6765\u7684\u75d5 | `\u4e1d\u889c\u5728\u5927\u817f\u6839\u52d2\u51fa\u4e00\u9053\u6d45\u75d5` |',
    '| \u8170\u5f88\u7ec6 | \u624b\u91cf\u3001\u5e26\u5b50\u3001\u7a7a\u51fa\u6765\u7684\u5e03 | `\u56f4\u88d9\u5e26\u5b50\u5728\u8170\u540e\u6253\u4e86\u4e2a\u7ed3\uff0c\u8fd8\u7a7a\u51fa\u4e24\u6307` |',
    '| \u80f8\u5f88\u5927 | \u547c\u5438\u3001\u5f2f\u8170\u65f6\u5e03\u6599\u7684\u79fb\u52a8 | `\u5979\u4e00\u5f2f\u8170\uff0c\u9886\u53e3\u7684\u5e03\u5c31\u5782\u4e0b\u53bb` |',
    '| \u76ae\u80a4\u5f88\u767d | \u6697\u5904\u3001\u5bf9\u6bd4 | `\u706f\u4e00\u706d\uff0c\u53ea\u5269\u5979\u7684\u624b\u8fd8\u4eae\u7740` |',
    '| \u811a\u5f88\u5c0f\uff08\u7389\u8db3\uff09 | \u978b\u3001\u58f0\u97f3\u3001\u7a7a\u51fa\u6765\u7684\u5730\u65b9 | `\u62d6\u978b\u540e\u8ddf\u7a7a\u51fa\u534a\u6307\uff0c\u8d70\u8def\u556a\u55d2\u556a\u55d2` |',
    '| \u8eab\u4e0a\u9999 | \u522b\u4eba\u95fb\u5230\u540e\u7684\u53cd\u5e94 | `\u5979\u4e00\u8d70\u8fd1\uff0c\u4ed6\u5c31\u4f4e\u5934\u95fb\u4e86\u4e00\u4e0b\uff0c\u53c8\u88c5\u4f5c\u5728\u770b\u522b\u5904` |',
    '',
    '### B5 \u53cd AI \u5473',
    '',
    '| \u9879 | \u7ea2\u7ebf |',
    '| --- | --- |',
    '| \u6210\u8bed\u5806 | \u56db\u4e2a\u6210\u8bed\u8fde\u7528\u7acb\u523b\u51fa\u620f\uff08\u503e\u56fd\u503e\u57ce\u3001\u95ed\u6708\u7f9e\u82b1\u3001\u6c89\u9c7c\u843d\u96c1\u3001\u56fd\u8272\u5929\u9999\uff09 |',
    '| \u540c\u4e49\u5806 | \u4e00\u6bb5\u91cc\u4e0d\u8bb8\u4e24\u4e2a\u4ee5\u4e0a\u300c\u7f8e\u4e3d/\u597d\u770b/\u6f02\u4eae\u300d |',
    '| \u5e7f\u64ad\u5f0f | \u4e0d\u8bb8\u4ece\u5934\u5230\u811a\u987a\u4e00\u904d |',
    '| \u5938\u5b8c\u4e0d\u7ba1 | \u5938\u5b8c\u5fc5\u987b\u6709\u4eba\u88ab\u5f71\u54cd\uff08\u8bf4\u9519\u8bdd\u3001\u505a\u9519\u4e8b\u3001\u79fb\u4e0d\u5f00\u773c\uff09 |',
    '',
    '### B6 \u4ea4\u4ee3\u5ea6\uff1a\u600e\u4e48\u63d0\uff08\u4e0d\u662f\u300c\u80fd\u4e0d\u80fd\u63d0\u300d\uff09',
    '',
    '| \u6863 | \u4ec0\u4e48\u65f6\u5019 | \u600e\u4e48\u5199 |',
    '| --- | --- | --- |',
    '| **\u9996\u73b0** | \u7b2c\u4e00\u6b21\u9732\u9762\u3001\u7b2c\u4e00\u6b21\u88ab\u8ba4\u771f\u6253\u91cf | \u7ed9\u8db3\u4e00\u6b21\uff1a\u8138\u578b\u3001\u773c\u578b\u3001\u77b3\u8272\u3001\u53d1\u8272\u3001\u8eab\u5f62\u3001\u58f0\u97f3\uff083\u20135 \u53e5\uff0c\u522b\u62a5\u7b80\u5386\uff09 |',
    '| **\u590d\u7528** | \u4e4b\u540e\u4efb\u4f55\u4e00\u7ae0 | \u7528\u7279\u5f81\u8bcd\u5e26\u4e00\u4e0b\uff1a`\u6c34\u7075\u7075\u7684\u5927\u773c\u775b`\u3001`\u4e00\u53cc\u7f8e\u775b`\u3001`\u6a31\u6843\u5c0f\u5634`\u3002\u4e0d\u9650\u6b21\u6570\uff0c\u4f46\u4e00\u9875\u522b\u8d85\u4e00\u6b21 |',
    '| **\u5e95\u6863\u6709\u6570** | \u6b63\u6587\u4e0d\u4e00\u5b9a\u5199 | \u4e09\u56f4\u3001\u8eab\u9ad8\u3001\u4f53\u91cd\u3001\u978b\u7801\u3001\u811a\u578b\u5fc5\u987b\u6709\u5177\u4f53\u6570\uff1b\u7528\u5f97\u4e0a\u624d\u5199\u8fdb\u6b63\u6587 |',
    '',
    '\u6362\u53ef\u611f\u8bf4\u6cd5\u4ecd\u662f\u597d\u505a\u6cd5\uff08`\u4e00\u53ea\u624b\u80fd\u5708\u4f4f\u5979\u7684\u8170` \u6bd4 `\u8170\u56f4 58` \u5f3a\uff09\uff0c\u4f46\u53ea\u662f**\u5199\u6cd5\u9009\u9879\u4e4b\u4e00**\u3002',
    '',
    '## \u56db\u3001C \u5c42\uff1a\u5b8c\u5168\u81ea\u7531\u5c42\uff08\u6bcf\u573a\u90fd\u53ef\u4ee5\u4e0d\u540c\uff0c\u5199\u5177\u4f53\u5c31\u6d3b\uff09',
    '',
    '### C1 \u65e5\u5e38\u5957\uff08\u6700\u5e38\u7528\uff09',
    '',
    '| \u5c42 | \u672c\u4f5c\u53ef\u7528\u503c\uff08\u793a\u4f8b\uff0c\u4e0d\u662f\u89c4\u5b9a\uff0c\u53ef\u521b\u65b0\uff09 |',
    '| --- | --- |',
    '| \u5916\u8863 | \u68c9\u8d28 T \u6064\uff0f\u886c\u886b\uff0f\u9488\u7ec7\u5f00\u886b\uff0f\u957f\u88d9\uff1b\u5c45\u5bb6\u5bbd\u677e\uff0c\u51fa\u95e8\u4fee\u8eab |',
    '| \u5185\u8863 | \u666e\u901a\u68c9\u6b3e\uff0f\u857e\u4e1d\u8fb9\uff0f\u8fd0\u52a8\u6b3e\uff1b**\u4e0e 18\u7981 \u90a3\u5957\u5206\u5f00** |',
    '| \u889c | \u5c0f\u767d\u889c\uff0f\u77ed\u68c9\u889c\uff0f\u857e\u4e1d\u8fb9\uff0f\u9ed1\u4e1d\uff0f\u767d\u4e1d\uff0f\u4e0d\u7a7f |',
    '| \u978b | \u5e06\u5e03\uff0f\u5e73\u5e95\u5355\u978b\uff0f\u7ec6\u9ad8\u8ddf\uff1b\u8ddf\u9ad8\u51b3\u5b9a\u8d70\u8def\u59ff\u6001 |',
    '| \u914d\u9970 | \u53d1\u7ef3\u3001\u8033\u9970\u3001\u9879\u94fe\u3001\u8155\u8868\uff1b\u6234\u4e0e\u4e0d\u6234\u662f\u72b6\u6001 |',
    '| \u5986\u9020 | \u7d20\u989c\uff0f\u53ea\u6d82\u5507\uff0f\u5168\u5986\uff0f\u773c\u7ebf\u82b1\u4e86\uff0f\u5934\u53d1\u521a\u6d17\u6ca1\u5e72 |',
    '',
    '### C2 \u7279\u6b8a\u5957\uff0818\u7981\u3001\u7ea6\u4f1a\u3001\u6b63\u5f0f\u573a\u5408\uff09',
    '',
    '| \u573a\u5408 | \u53ef\u7528\u503c\uff08\u5199\u300c\u8fd9\u4e00\u6b21\u300d\u7684\uff0c\u4e0d\u8fdb A \u5c42\uff09 |',
    '| --- | --- |',
    '| 18\u7981 | \u60c5\u8da3\u5185\u8863\uff08\u914d\u5957\u3001\u9542\u7a7a\u3001\u7cfb\u5e26\uff09\u3001\u53ea\u7a7f\u4ed6\u7684\u886c\u886b\u3001\u4e1d\u889c\u7834\u4e86 |',
    '| \u7ea6\u4f1a / \u6b63\u5f0f | \u6df1\u8272\u8fde\u8863\u88d9\u3001\u9ad8\u8ddf\u3001\u53d1\u578b\u6539\u53d8\uff1b\u8ddf\u9ad8\u8d70\u4e0d\u60ef\u662f\u597d\u7ec6\u8282 |',
    '',
    '### C3 \u5f53\u4e0b\u7684\u8eab\u4f53\u72b6\u6001\uff08\u6700\u597d\u7528\uff09',
    '',
    '| \u72b6\u6001 | \u53ef\u5199\u7684\u7ec6\u8282 |',
    '| --- | --- |',
    '| \u7d2f / \u71e5 / \u75db | \u547c\u5438\u3001\u624b\u6296\u3001\u5750\u4e0d\u4f4f\u3001\u817f\u53d1\u8f6f |',
    '| \u521a\u6d17\u5b8c / \u521a\u7761\u9192 | \u5934\u53d1\u6e7f\u3001\u8863\u670d\u5361\u7740\u3001\u773c\u775b\u6d6e\u80bf |',
    '| \u4f24 / \u75c5 / \u7ecf\u671f | \u8138\u8272\u3001\u4f53\u6e29\u3001\u5fcd\u7740\u7684\u52a8\u4f5c |',
    '',
    '### C4 \u8eab\u4e0a\u6709\u4ec0\u4e48',
    '',
    '| \u7c7b | \u4f8b |',
    '| --- | --- |',
    '| \u9970\u54c1 | \u8033\u9970\u3001\u9879\u94fe\u3001\u53d1\u7ef3\u3001\u624b\u73af |',
    '| \u75d5\u8ff9 | \u543b\u75d5\u3001\u6307\u5370\u3001\u7ef3\u5370\u3001\u6652\u75d5\u3001\u521b\u53ef\u8d34\u3001\u7ef7\u5e26\u3001\u836f\u818f\u5473 |',
    '',
    '**\u75d5\u8ff9\u662f\u4e0a\u4e00\u573a\u7684\u8bc1\u636e**\u2014\u2014\u4eb2\u5bc6\u6216\u6218\u6597\u4e4b\u540e\u5c24\u5176\u91cd\u8981\u3002',
    '',
    '## 五、词库（示例，不是白名单——可以自造）',
    '',
    '- 肤：莹润 / 瓷白 / 透粉 / 薄 / 汗湿 / 一晒就红',
    '- 眼：盈盈 / 秋水 / 眼尾微挑 / 垂眼 / 睫毛压下一片影',
    '- 眉：淡眉 / 微蹙 / 眉尾散；鼻：秀挺 / 小巧 / 鼻尖冒汗',
    '- 唇：不点而朱 / 唇色偏淡 / 抿着 / 咬出印 / 口红蹭花了',
    '- 发：散在枕上 / 贴额角 / 扎起来露颈线 / 被风吹乱',
    '- 腰：盈盈一握 / 塌下去 / 被掐出印；腿：修长 / 并拢 / 膝弯 / 磨红',
    '- 手：指节分明 / 虎口有茧 / 指尖凉；脚：足踝纤细 / 脚背绷起 / 脚趾蜷一下',
    '- 整体：清冷 / 干净 / 有距离感 / 笑起来才显小（**别用** 绝色、尤物、九头身）',
    '',
    '**造词三公式**（词不够就用它，别退回"美丽漂亮"）：',
    '1. 部位 + 质感/温度/光：`眼皮薄得透光`、`耳廓发烫`、`手腕内侧一片青白`',
    '2. 动作 + 部位 + 结果：`掐出印`、`绷起一条线`、`笑出一点褶`',
    '3. 物 + 人体：`瓷`、`玉`、`绸`、`纸`、`熟透的果子`',
    '',
    '---',
    '',
    '*A 层原句可回 `corpus/chNNNN.txt` 逐条核对。通用方法论（24 维度、外貌与视角、自查）见技能 `novel-heroine-look`。*',
  ].join('\n');
}

/* ---- 15 号：物件与日常 ------------------------------------------------
   只做三件事：把"能被复述的具体东西"统计出来（章数/首末章）、把季节词统计出来、
   给一张"没说出口的话"空表。不猜情节，只给可复用的锚。 */
function propsDoc(chapters, allText, stamp) {
  const OBJS = ['排骨', '糖', '药', '碗', '筷子', '钥匙', '手机', '窗帘', '镜子', '枕头', '伞', '围巾',
    '热水', '拖鞋', '手套', '西瓜', '鸡蛋', '台灯', '毛毯', '保温杯', '饭盒', '手表', '书包', '校服'];
  const SEASON = ['雪', '蝉', '雨', '热', '冷', '短袖', '羽绒', '毛衣', '桂花'];
  const stat = (w) => {
    let n = 0; let first = null; let last = null;
    for (const c of chapters) {
      if (c.body.indexOf(w) >= 0) { n += 1; if (!first) first = c.no; last = c.no; }
    }
    return { n, first, last };
  };
  const rows = OBJS.map((w) => [w, stat(w)]).filter(([, s]) => s.n > 0)
    .sort((a, b) => a[1].n - b[1].n);
  const seas = SEASON.map((w) => [w, stat(w)]).filter(([, s]) => s.n > 0);
  return [
    '# 物件与日常',
    '',
    '> 生成于 ' + stamp + '。一章里有一个"能被复述的具体东西"，读者才信这是活人的日子。',
    '> ' + '表格是下限，不是上限：行可以加、列也可以加。模板没写的列按需自行补；已有列不删、不改名、不换顺序。',
    '',
    '## 一、物件编年史（挑"用得少但用过"的，别挑最常见的）',
    '',
    '| 物件 | 出现章数 | 首见 | 末见 | 怎么用 |',
    '| --- | --- | --- | --- | --- |',
  ].concat(
    rows.length
      ? rows.map(([w, s]) => '| ' + w + ' | ' + s.n + ' | ch' + s.first + ' | ch' + s.last + ' |  |')
      : ['| （原文没有明显反复出现的物件） |  |  |  | 从这一章开始，给它一个 |'],
  ).concat([
    '',
    '挑物件的规矩：① 优先 2–5 次的（有根、还没被写烂）；② 一章只立一个；③ 同一件第二次出现要"变"（坏了、丢了、被谁拿走）。',
    '',
    '## 二、时间与季节（别让天气乱来）',
    '',
    '| 词 | 出现章数 | 首见 | 末见 |',
    '| --- | --- | --- | --- |',
  ]).concat(
    seas.length ? seas.map(([w, s]) => '| ' + w + ' | ' + s.n + ' | ch' + s.first + ' | ch' + s.last + ' |') : ['| — | 0 | — | — |'],
  ).concat([
    '',
    '- 作者若几乎不点季节，就别自己报月份；写体感（`风扇转了一夜还是热的`、`手指冻得发僵`）。',
    '- **红线**：同一场景不许既"热得睡不着"又"裹着被子"；也不许所有人都同时喊热。',
    '',
    '## 三、没说出口的话（每人一句，写场景时取用）',
    '',
    '| 人 | 想说没说的话 | 为什么不说 |',
    '| --- | --- | --- |',
    '|  |  |  |',
    '',
    '## 四、这一章自检',
    '',
    '1. 有一个能被复述的具体东西吗？',
    '2. 天气/温度跟上一章连得上吗？',
    '3. 有没有谁的话咽回去了？',
    '',
    '## 五、小账本（钱与日常，写具体数字）',
    '',
    '| 项 | 本作口径 | 依据 |',
    '| --- | --- | --- |',
    '| 一顿饭多少钱 |  |  |',
    '| 一件衣服多少钱 |  |  |',
    '| 他们买东西的习惯 |  |  |',
    '',
    '禁写「他们不缺钱」；要写就写具体数字与赚来的方式。',
    '',
    '## 六、沉默账本（每章记一条）',
    '',
    '| 章 | 谁想说什么 | 为什么没说 | 后果 |',
    '| --- | --- | --- | --- |',
    '|  |  |  |  |',
  ]).join('\n');
}
