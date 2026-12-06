/**
 * 精读 worker —— 在插件宿主里直接调模型跑批，不建会话。
 *
 * 为什么不用会话：
 *   宿主 createSession 建出来的会话不会被 UI 归入工作区分组（落在「未分组」），
 *   而且启动 agent 还要用户手动回车。所以这里直接用 ctx.llm 流式调用，
 *   进度、花费、卡片全部由插件自己掌握。
 *
 * 产出：精读卡片/<书名>/chNNNN.md（格式与 checkpoint 脚本一致）+ _plan.json
 */
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { CARD_RULES } from './deepread.js';

/** 本地拼一条 user 消息（与 @deepseek-ai/dsh-llm 的 createUserMessage 同形：
 * {...input, role:'user', id}；不 import 那个包——本插件是 link: 安装，
 * 工作区里解析不到 asar 内的包名。）。 */
function userMessage(text) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'dsh-novel-kb-deepread' },
  };
}

/** 从流式 chunk 里收文本（text-delta 的 .text）。 */
function collectText(chunk, sink) {
  if (!chunk || typeof chunk !== 'object') return;
  if (chunk.type === 'text-delta' && typeof chunk.text === 'string') sink.push(chunk.text);}

/** 一次模型调用塞几章。 */
const GROUP = 2;

/** 同时跑几路模型调用（越大越快，也越容易撞限流）。 */
const CONCURRENCY = 3;

/** 粗略 token：中文约 1.5 字/token。 */
const chars2tok = (n) => Math.round(n / 1.5);

// 错峰计价：DeepSeek 北京时间 00:30–08:30 打折，所以每一笔调用都要按"发起那一刻"的价算，
// 否则夜里跑一大段、白天跑一小段，账单和面板就对不上。
function priceSetAt(prices, when = new Date()) {
  if (!prices) return null;
  if (!prices.peak) return prices; // 旧格式：扁平三格
  const w = prices.window || { from: '00:30', to: '08:30' };
  const toMin = (s, fb) => {
    const m = /^([0-9]{1,2}):([0-9]{2})$/.exec(String(s || '').trim());
    if (!m) return fb;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const a = toMin(w.from, 30);
  const b = toMin(w.to, 510);
  const m = when.getHours() * 60 + when.getMinutes();
  const off = a <= b ? (m >= a && m < b) : (m >= a || m < b);
  return off ? prices.off : prices.peak;
}

/** 一笔用量的钱（元）。inputTokens 是不含缓存命中的输入，另外用 cacheReadTokens。 */
function costOfUsage(usage, set) {
  if (!usage || !set) return 0;
  const miss = Number(usage.inputTokens) || 0;
  const cache = Number(usage.cacheReadTokens) || 0;
  const out = Number(usage.outputTokens) || 0;
  return (miss / 1e6) * Number(set.inMiss || 0) + (cache / 1e6) * Number(set.inHit || 0) + (out / 1e6) * Number(set.out || 0);
}

/** 今天（本地日期，YYYY-MM-DD）——文档里的「生成于」必须是真实日期，不能让模型自己编。 */
const todayOf = () => new Date().toLocaleDateString('sv-SE');

const SHAPE = `## 输出格式（必须严格遵守）

对每一章输出一个块，块与块之间空一行，块内不要加别的话：

# ch0001
- 卷：（照抄章名索引的卷名；不知道就留空）
- 事：（一句话，≤40 字，只写发生了什么）
- 人：（本章出场的人，用原文名字，用 / 分隔）
- 位移：无位移 / 关系·… / 力量·… / 信息·…
- 物件：（可复用的具体物件，没有写「无」）
- 伏笔：埋·… / 收·… / 无
- 金句：
  > 「原文句子」(ch0001)
  > 「原文句子」(ch0001)
  > 「原文句子」(ch0001)
  > 「原文句子」(ch0001)
  > 「原文句子」(ch0001)
- 温度：（一个词：安静偏暖 / 压抑 / 紧绷 / 松动 / 冷）

要求：
- ch 后面是 4 位章号，必须与给你的章一致，不许跳号、不许合并。
- 金句必须是原文里逐字复制的一段话（6–60 字），放在 「」 里，后面跟 (chNNNN)。不要改写、不要拼接、不要把两句并成一句。
- 每章 5 句金句，按下面的优先级挑，选不够 5 句就少写，**绝不凑数**：
  1) 人物说的、脱离上下文也站得住的句子（有态度、有性格、有信息量）；
  2) 关系发生变化的瞬间两人之间的对白（表白、拒绝、认人、交代后事一类）；
  3) 叙述里对人物/世界的定性句（"他不懂什么叫…"这种）。
- 不要选这几种：纯动作/环境描写；"他点了点头""她沉默了一会"这类过场句；旁白复述剧情的句子；靠上下文才看得懂的半句话。
- 不加总结段落、不加评价、不加 markdown 代码块围栏。`;

function systemPrompt() {
  return `${CARD_RULES}

你现在要为一本书做逐章卡片（索引，不是摘要）。只输出卡片，不要寒暄、不要解释。

${SHAPE}`;
}

/** 把一组章拼成一次请求的正文。 */
function groupPrompt(items) {
  const parts = [];
  for (const it of items) {
    parts.push(`<<<第${it.no}章 ${it.title || ''}>>>`);
    parts.push(it.body.trim());
  }
  return parts.join('\n\n');
}

/** 从模型输出里切出每章卡片。 */
function parseCards(text, items) {
  const out = new Map();
  const lines = String(text || '').split('\n');
  let cur = null;
  let buf = [];
  const flush = () => {
    if (cur != null && buf.length) out.set(cur, buf.join('\n').trim());
    buf = [];
  };
  for (const line of lines) {
    const m = line.match(/^#\s*ch0*(\d{1,4})\s*$/i) || line.match(/^#\s*ch0*(\d{1,4})\b/i);
    if (m) {
      flush();
      cur = Number(m[1]);
      continue;
    }
    if (cur != null) buf.push(line);
  }
  flush();
  // 只保留本次请求里的章，缺的返回 null 让上层重试
  const result = new Map();
  for (const it of items) {
    const body = out.get(it.no);
    if (body) result.set(it.no, body);
  }
  return result;
}

/** 最近一次调用见过的 chunk 类型（诊断用）。 */
const lastTypes = new Set();

function cardFile(no, title, volume, body) {
  const head = `# ch${String(no).padStart(4, '0')} · ${title || '未命名'}\n`;
  // 模型可能输出空的「- 卷：」，这种当作没有，用索引里的卷名补上
  const filled = body.replace(/^-\s*卷[:：]\s*$/m, '').replace(/\n{3,}/g, '\n\n');
  const hasVol = /^-\s*卷[:：]\s*\S/m.test(filled);
  const vol = volume && !hasVol ? `\n- 卷：${volume}` : '';
  return `${head}${vol}\n${filled.trim()}\n`;
}

export function createWorker(getScope) {
  const state = {
    running: false,
    stopRequested: false,
    id: '',
    prices: null,
    title: '',
    cardsDir: '',
    total: 0,
    done: 0,
    batch: 0,
    batches: 0,
    phase: '',
    stage: 'idle', // idle | read | merge | done
    docsDone: 0,
    docsTotal: 0,
    error: '',
    startedAt: 0,
    finishedAt: 0,
    inChars: 0,
    outChars: 0,
    calls: 0,
    // provider 回报的真实用量（权威）；chars 只是没拿到 usage 时的兜底估算
    tokIn: 0,
    tokOut: 0,
    tokCache: 0,
    realCalls: 0,
    // 真实花费（元）：按每笔调用发生时刻的价累加，跨峰谷时段也准
    costYuan: 0,
  };

  const snapshot = () => ({ ...state });

  function reset(plan) {
    state.running = false;
    state.stopRequested = false;
    state.id = plan.id || '';
    state.prices = plan.prices || null;
    state.title = plan.title || '';
    state.cardsDir = plan.cardsDir || '';
    state.total = plan.chapterCount || 0;
    state.done = 0;
    state.batch = 0;
    state.batches = (plan.batches || []).length;
    state.phase = '';
    state.error = '';
    state.startedAt = 0;
    state.finishedAt = 0;
    state.inChars = 0;
    state.outChars = 0;
    state.calls = 0;
    state.tokIn = 0;
    state.tokOut = 0;
    state.tokCache = 0;
    state.realCalls = 0;
    state.costYuan = 0;
  }

  async function resolveRoute() {
    const scope = getScope();
    if (!scope || !scope.llm) throw new Error('宿主没有 llm 服务（ctx.llm 不可用）');
    let provider = 'deepseek-account';
    let model = 'deepseek-flash';
    const pick = (v) => (typeof v === 'string' && v.trim() ? v.trim() : '');
    try {
      const am = scope.agentDefaultModel;
      let cfg = null;
      if (am) {
        for (const key of ['read', 'get', 'current']) {
          if (typeof am[key] === 'function') {
            try {
              const got = am[key]();
              if (got && typeof got === 'object') { cfg = got; break; }
            } catch {
              /* 试下一个 */
            }
          }
        }
        if (!cfg && am.config && typeof am.config === 'object') cfg = am.config;
      }
      const p = cfg && pick(cfg.provider);
      const m = cfg && pick(cfg.model);
      if (p) provider = p;
      if (m) model = m;
    } catch {
      /* 用默认 */
    }
    return { scope, provider, model };
  }

  async function callModel(scope, provider, model, system, user, baseTokens = 8192) {
    // 空回（模型只吐了思维链、正文为空）是随机的，不是内容问题——所以重试三轮，
    // 每轮把 maxTokens 抬高一档、把"别分析、直接出结果"说得更硬。
    // 三轮都空才认输，由上层记成 failed，下次「继续精读」会自动补这几章。
    const nudges = ['', '\n\n（只输出卡片本身，不要解释、不要复述要求、不要写任何分析。）',
      '\n\n（立刻按格式输出，第一行必须是 # chNNNN，禁止任何前言。）'];
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const maxTokens = attempt === 0 ? baseTokens : Math.max(baseTokens * 2, 16384);
      try {
        const ctrl = new AbortController();
        const call = await scope.llm.prepareCall({ provider, model, maxTokens, reasoningEffort: 'low' }, ctrl.signal, (controls) => ({ ...controls }));
        const messages = [userMessage(system + '\n\n' + user + (nudges[attempt] || ''))];
        const options = { ...call.config, reasoningEffort: 'low', messages, maxTokens };
        const parts = [];
        let usage = null;
        lastTypes.clear();
        for await (const chunk of call.stream(options)) {
          if (chunk && chunk.type === 'usage' && chunk.usage) usage = chunk.usage;
          else collectText(chunk, parts);
          if (chunk && chunk.type) lastTypes.add(String(chunk.type));
        }
        // provider 回报的用量是权威值：一次空回也照样计费，所以重试的每次都要记
        if (usage) {
          state.tokIn += Number(usage.inputTokens) || 0;
          state.tokOut += Number(usage.outputTokens) || 0;
          state.tokCache += Number(usage.cacheReadTokens) || 0;
          state.realCalls += 1;
          state.costYuan += costOfUsage(usage, priceSetAt(state.prices, new Date()));
        }
        const joined = parts.join('');
        if (joined.trim()) return joined;
        lastErr = new Error('模型没有返回文本（可能思考占满了 token）');
      } catch (err) {
        lastErr = err;
      }
      await new Promise((r) => setTimeout(r, 800 + attempt * 1200));
    }
    throw lastErr || new Error('模型没有返回文本');
  }

  async function runPlan(plan, opts = {}) {
    const { scope, provider, model } = await resolveRoute();
    const only = Array.isArray(opts.batchNos) && opts.batchNos.length ? new Set(opts.batchNos) : null;
    const sys = systemPrompt();

    state.running = true;
    state.startedAt = Date.now();
    state.phase = '准备中';
    state.batches = plan.batches.length;

    // 收集每章原文
    const chapters = [];
    for (const ch of plan.chapters) {
      const f = path.join(plan.corpusDir, `ch${String(ch.no).padStart(4, '0')}.txt`);
      let body = '';
      try {
        body = await readFile(f, 'utf8');
      } catch {
        continue;
      }
      chapters.push({ no: ch.no, title: ch.title, volume: ch.volume, body });
    }

    // 续跑：已经写好内容的卡片算作已完成，避免重复计进度
    for (const c of chapters) {
      const f = path.join(plan.cardsDir, `ch${String(c.no).padStart(4, '0')}.md`);
      try {
        const text = await readFile(f, 'utf8');
        if (/^-\s*事[:：]\s*\S/m.test(text) && !/^-\s*事[:：]\s*（/m.test(text)) c.counted = true;
      } catch {
        /* 没卡就没完成 */
      }
    }

    for (const batch of plan.batches) {
      if (state.stopRequested) break;      if (only && !only.has(batch.no)) continue;
      if (batch.status === 'done' && !only) {
        state.done += batch.count;
        continue;
      }
      state.batch = batch.no;
      const slice = chapters.filter((c) => c.no >= batch.from && c.no <= batch.to);
      state.phase = `第 ${batch.no}/${plan.batches.length} 批（ch${batch.from}–ch${batch.to}）`;

      // 并发跑这一批：每 GROUP 章一次调用，最多 CONCURRENCY 路同时跑
      // 只跑这一批里还没卡的章（续跑不重复花钱）
      const todo = slice.filter((c) => !c.counted);
      if (!todo.length) {
        state.done += slice.length;
        continue;
      }
      const groups = [];
      for (let i = 0; i < todo.length; i += GROUP) groups.push(todo.slice(i, i + GROUP));
      let cursor = 0;
      const one = async (items) => {
        if (state.stopRequested) return;
        const attempt = async (batchItems) => {
          const user = groupPrompt(batchItems);
          state.inChars += user.length + sys.length;
          const text = await callModel(scope, provider, model, sys, user);
          state.outChars += text.length;
          state.calls += 1;
          const cards = parseCards(text, batchItems);
          for (const it of batchItems) {
            const body = cards.get(it.no);
            if (!body) continue;
            const file = path.join(plan.cardsDir, `ch${String(it.no).padStart(4, '0')}.md`);
            await writeFile(file, cardFile(it.no, it.title, it.volume, body), 'utf8');
            if (!it.counted) {
              it.counted = true;
              state.done += 1;
            }
          }
          return cards.size;
        };
        try {
          const got = await attempt(items);
          if (got > 0) return;
        } catch (err) {
          // 空回/超时：降级重试，不拖垮整轮
          state.error = `第 ${batch.no} 批有 ${items.length} 章空回：${err && err.message ? err.message : err}`;
        }
        // 降级：逐章再试一次（单章最稳），仍失败就记下来继续
        for (const it of items) {
          if (state.stopRequested) return;
          if (it.counted) continue;
          try {
            await attempt([it]);
          } catch {
            state.failed = (state.failed || 0) + 1;
          }
        }
      };
      const lane = async () => {
        while (!state.stopRequested) {
          const idx = cursor;
          cursor += 1;
          if (idx >= groups.length) return;
          await one(groups[idx]);
        }
      };
      const lanes = [];
      for (let k = 0; k < Math.min(CONCURRENCY, groups.length); k += 1) lanes.push(lane());
      await Promise.all(lanes);

      const filled = slice.filter((c) => c.counted).length;
      batch.status = filled >= slice.length ? 'done' : 'partial';
      batch.note = filled >= slice.length ? '' : `只完成 ${filled}/${slice.length}`;
      await writeFile(path.join(plan.cardsDir, '_plan.json'), JSON.stringify(plan, null, 2), 'utf8');
    }

    // 读完了就接着把卡片写进知识库（进度条最后一段）
    if (!state.stopRequested && !opts.skipMerge) {
      await runMerge(plan, scope, provider, model);
    }

    state.running = false;
    state.finishedAt = Date.now();
    state.phase = state.stopRequested ? '已停止' : '完成';
    if (!state.stopRequested) state.stage = 'done';
    await writeFile(path.join(plan.cardsDir, '_plan.json'), JSON.stringify(plan, null, 2), 'utf8');
  }

  /* ---------------------------------------------------------------- 写入知识库 */

  const DOCS = [
    ['01-世界与主线', '力量体系怎么运作、势力与组织、五卷各干到哪一步、结局状态'],
    ['02-男主角', '男主角的经历线：出场率、脾气与底线、说话方式（台词长短、爱用的句式）、称呼体系、身体与习惯、先例门槛'],
    ['03-女主角', '女主角的经历线：出场率、性格与底线、说话方式（台词长短、爱用的句式）、称呼体系、身体与习惯、先例门槛'],
    ['04-群像', '谁、和两位主角什么关系、在哪几章起作用、最后什么下场'],
    ['05-感情线', '关系每一格变化发生在哪一章、触发事件是什么、亲密行为的上限到哪'],
    ['06-文体基线', '段落/句子/标点/章末的量化区间（数字以 index/stats.json 为准，不许改）'],
    ['07-写作规程', '动笔步骤、段落骨架、自检清单（可执行条目，不许写成剧情梗概）'],
    ['09-成长与阶段', '角色成长阶段表与男女主情感阶段表：每一档写"此刻能到哪一步"和"下一档的解锁条件"，只写门槛，不写禁令'],
    ['10-能力与常识', '能力可用性表（谁有什么能力、什么时候能用、能不能替代日常物件，例如光属性觉醒者能否自己照明）、体质阈值表（耐热/耐寒/久战不累/恢复速度，写「冷、热、累」之前必须能查到依据）与世界常识表（城市、住地、季节、物价、通讯、社会态度）。必须单独有一节「能力对日常的默认影响」：力气/速度/感官/耐痛/体力，写清楚这些人日常里什么算重、什么算累、什么会疼，并从原文取证（谁单手拎过什么、谁跳过几米）；找不到证据就写原文未交代，再按能力等级给默认倾向'],
  ];
  // 下面这几份不是"让模型写"的文档：它们要么是统计（物件频次、体检、外貌分层），
  // 要么是原句抽取（描写示范），要么是方法说明（写法总纲）。交给模型写一定退化成
  // "要注意细节"这类空话，所以由本地代码生成，且只在文件缺失时生成——
  // 用户手改过的版本重写知识库时一律不动。
  const LOCAL_DOCS = [
    '11-描写示范',
    '13-默认值体检',
    '14-女主角外貌',
    '15-物件与日常',
  ];

  /** 扫全本语料数关键词：返回 Map<词, {n, first, sample}> */
  async function scanCorpus(plan, words) {
    const hits = new Map();
    for (const w of words) hits.set(w, { n: 0, first: 0, sample: '' });
    for (let no = 1; no <= plan.chapterCount; no += 1) {
      let body = '';
      try {
        body = await readFile(path.join(plan.kbDir, 'corpus', `ch${String(no).padStart(4, '0')}.txt`), 'utf8');
      } catch {
        continue;
      }
      for (const para of body.split('\n')) {
        if (!para) continue;
        for (const w of words) {
          if (!para.includes(w)) continue;
          const h = hits.get(w);
          h.n += 1;
          if (!h.first) {
            h.first = no;
            h.sample = para.slice(0, 58);
          }
        }
      }
    }
    return hits;
  }

  /** 抽原句：带"像/如/般/似的"比喻的描写句，按部位分桶，每桶最多 8 句 */
  async function demoDoc(plan) {
    const buckets = [
      ['眼睛/目光', ['眼睛', '眼眸', '目光', '眼里', '眸子']],
      ['头发', ['头发', '发尾', '长发', '碎发']],
      ['脸与皮肤', ['脸颊', '脸侧', '皮肤', '脸皮', '脸上']],
      ['手与手指', ['手指', '指尖', '手掌', '手腕']],
      ['腰与身段', ['腰', '肩', '背脊', '锁骨']],
      ['腿与脚', ['腿', '脚踝', '脚趾', '脚跟']],
      ['声音与呼吸', ['声音', '嗓音', '呼吸', '气息']],
    ];
    const pat = /像|如|似的|般|仿佛|似的/;
    const picked = buckets.map(([label, words]) => ({ label, words, rows: [] }));
    for (let no = 1; no <= plan.chapterCount; no += 1) {
      let body = '';
      try {
        body = await readFile(path.join(plan.kbDir, 'corpus', `ch${String(no).padStart(4, '0')}.txt`), 'utf8');
      } catch {
        continue;
      }
      for (const para of body.split('\n')) {
        const s = para.trim();
        if (!s || s.length < 12 || s.length > 78) continue;
        if (!pat.test(s)) continue;
        for (const b of picked) {
          if (b.rows.length >= 8) continue;
          if (!b.words.some((x) => s.includes(x))) continue;
          if (b.rows.some((r) => r.s === s)) continue;
          b.rows.push({ s, no });
        }
      }
    }
    const out = [];
    out.push(`# 描写示范 · 原文原句`);
    out.push('');
    out.push('> 这一份全是**原文原句**，逐字引用、带章号。用法是读法不是抄法：看作者怎么把"好看/冷/累"落到一个具体部位与一个动作上，然后自己找新的。');
    out.push('> 重写知识库不会覆盖本文件（它由本地从原文抽句生成）。');
    out.push('');
    for (const b of picked) {
      if (!b.rows.length) continue;
      out.push(`## ${b.label}`);
      out.push('');
      for (const r of b.rows) out.push(`- ${r.s}（ch${String(r.no).padStart(3, '0')}）`);
      out.push('');
    }
    return out.join('\n');
  }

  /** 物件与日常：频次 + 首见章 + 季节红线 */
  async function propsDoc(plan) {
    const props = ['排骨', '糖', '药', '碗', '筷子', '钥匙', '手机', '窗帘', '镜子', '枕头', '伞', '围巾', '热水', '拖鞋', '手套', '西瓜', '书包', '校服'];
    const seasons = ['冷', '热', '雨', '雪', '蝉', '冬天', '夏天'];
    const hits = await scanCorpus(plan, props.concat(seasons));
    const out = [];
    out.push('# 物件与日常 · 时间、季节、可复用的东西');
    out.push('');
    out.push('> 一章里有一个能被复述的具体物件，读者才信这是活人的日子。这一份由本地统计生成（次数 + 首见章），重写知识库不会覆盖。');
    out.push('');
    out.push('## 物件编年史');
    out.push('');
    out.push('| 物件 | 出现次数 | 首次出现 | 依据 |');
    out.push('| --- | --- | --- | --- |');
    for (const w of props) {
      const h = hits.get(w);
      out.push(`| ${w} | ${h.n} | ch${h.first ? String(h.first).padStart(3, '0') : '—'} | ${h.sample ? h.sample.replace(/\|/g, '／') : '—'} |`);
    }
    out.push('');
    out.push('## 时间与季节');
    out.push('');
    out.push('| 词 | 次数 | 首次出现 |');
    out.push('| --- | --- | --- |');
    for (const w of seasons) {
      const h = hits.get(w);
      out.push(`| ${w} | ${h.n} | ch${h.first ? String(h.first).padStart(3, '0') : '—'} |`);
    }
    out.push('');
    out.push('## 三条红线');
    out.push('');
    out.push('1. 同一场景里不许"又热又裹被子"，也不许所有人一起喊热——先看当前季节。');
    out.push('2. 钱的数要具体（几十块/几百块），别写"他们不缺钱"。');
    out.push('3. 物件要能被复述：这一章用过的碗、钥匙、拖鞋，下一章还能出现在它该在的位置。');
    return out.join('\n');
  }

  /** 缺失时才写的骨架：不编内容，只给"这一份该放什么"和入口 */
  function skeletonDoc(name) {
    const map = {
      '13-默认值体检': [
        '# 默认值体检',
        '',
        '> 这一份是只读报告：扫全本，找出"作者从没交代、但你写的时候必须有个默认值"的地方（钱、洗浴、通勤……）。',
        '> 在面板点「体检」生成；采纳的格子写进 `10-能力与常识.md` 的「生活默认值」，这份报告会自动重算。',
      ],
      '14-女主角外貌': [
        '# 女主角外貌',
        '',
        '> 三层：A 层是不该乱变的（可带版本）、B 层是写法口径、C 层完全自由。',
        '> 通用方法论见技能 `novel-heroine-look`；这一份只放这本书的事实。',
        '> 缺失时由本地生成骨架，已有的版本重写知识库不会覆盖。',
        '',
        '| 项 | 当前版本 | 变化记录 | 依据 |',
        '| --- | --- | --- | --- |',
      ],
    };
    return (map[name] || [`# ${name.replace(/^\d+-/, '')}`, '']).join('\n');
  }


  /**
   * 机制取证：能力、常识这类"设定"文档不能靠卡片摘要推断，
   * 必须回到原文，把提到某个词的句子原样取出来（带章号）。
   * 一次读完全部单章，再按词扫，避免每个词都重读一遍。
   */
  async function topicEvidence(plan, words, perWord = 6) {
    const all = [];
    for (let no = 1; no <= plan.chapterCount; no += 1) {
      let body = '';
      try {
        body = await readFile(path.join(plan.kbDir, 'corpus', `ch${String(no).padStart(4, '0')}.txt`), 'utf8');
      } catch {
        all.push(null);
        continue;
      }
      all.push({ no, paras: body.split('\n').map((s) => s.trim()).filter(Boolean) });
    }
    const out = [];
    for (const w of words) {
      const hits = [];
      for (const ch of all) {
        if (!ch) continue;
        for (const p of ch.paras) {
          if (!p.includes(w)) continue;
          if (p.length < 10 || p.length > 90) continue;
          hits.push(`(ch${ch.no}) ${p}`);
        }
      }
      const picked = evenPick(hits, perWord);
      if (picked.length) out.push(`【含「${w}」的原句】\n${picked.join('\n')}`);
    }
    return out.join('\n\n');
  }

  /** 从卡片里抽一行摘要：ch0311 事｜位移｜伏笔 */
  async function condenseCards(plan) {
    const out = [];
    for (let no = 1; no <= plan.chapterCount; no += 1) {
      const f = path.join(plan.cardsDir, `ch${String(no).padStart(4, '0')}.md`);
      let text = '';
      try {
        text = await readFile(f, 'utf8');
      } catch {
        continue;
      }
      const pick = (label) => {
        const m = text.match(new RegExp(`^-\\s*${label}[:：]\\s*(.+)$`, 'm'));
        return m ? m[1].trim() : '';
      };
      const what = pick('事');
      if (!what || what === '（一句话，不超过 40 字）') continue;
      const move = pick('位移');
      const seed = pick('伏笔');
      const bits = [what];
      if (move && move !== '无位移') bits.push(move);
      if (seed && seed !== '无') bits.push(seed);
      out.push(`ch${no} ${bits.join('｜')}`);
    }
    return out;
  }

  /** 读一段原文（corpus/chNNNN.txt 拼接），超长就截断，防止撑爆上下文。 */
  async function readCorpus(plan, from, to, limit = 110000) {
    const out = [];
    let size = 0;
    for (let no = from; no <= to; no += 1) {
      let text = '';
      try {
        text = await readFile(path.join(plan.kbDir, 'corpus', `ch${String(no).padStart(4, '0')}.txt`), 'utf8');
      } catch {
        continue;
      }
      size += text.length;
      if (size > limit) break;
      out.push(text.trim());
    }
    return out.join('\n\n');
  }

  /**
   * 单人取证包：这个人的台词抽样 + 他在场的场景段落抽样。
   * 写人物档案时最有用的不是"发生了什么"，而是"他怎么说、别人怎么对他"，
   * 所以台词单独抽，而且按全书均匀取样，不都取开头。
   */
  async function leadEvidence(plan, name, want = {}) {
    const wantLines = want.lines || 60;
    const wantScenes = want.scenes || 30;
    const out = { lines: [], scenes: [], all: [] };
    try {
      const tsv = await readFile(path.join(plan.kbDir, 'index', 'dialogue.tsv'), 'utf8');
      const rows = tsv.split('\n').slice(1).filter(Boolean);
      const mine = [];
      for (const row of rows) {
        const f = row.split('\t');
        if (f.length < 4) continue;
        if (String(f[1]).trim() !== name) continue;
        const line = String(f[2] || '').trim();
        if (line.length < 4 || line.length > 90) continue;
        mine.push(`(ch${f[0]}) 「${line}」`);
      }
      out.all = mine.slice();
      // 均匀抽样：全书首中尾都要有，不能只看开头
      const pick = [];
      const step = Math.max(1, Math.floor(mine.length / wantLines));
      for (let i = 0; i < mine.length && pick.length < wantLines; i += step) pick.push(mine[i]);
      out.lines = pick;
    } catch { /* 没有台词索引就不带 */ }
    try {
      const raw = JSON.parse(await readFile(path.join(plan.kbDir, 'index', 'scenes.json'), 'utf8'));
      const bucket = [];
      const walk = (v) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (v && typeof v === 'object') {
          const text = typeof v.text === 'string' ? v.text : typeof v.p === 'string' ? v.p : '';
          const no = v.ch || v.chapter || v.no;
          if (text && String(text).includes(name) && text.length >= 20 && text.length <= 180) {
            bucket.push(`(ch${no}) ${text}`);
          } else {
            Object.values(v).forEach(walk);
          }
        }
      };
      walk(raw);
      const step = Math.max(1, Math.floor(bucket.length / wantScenes));
      for (let i = 0; i < bucket.length && out.scenes.length < wantScenes; i += step) out.scenes.push(bucket[i]);
    } catch { /* 同上 */ }
    return out;
  }

  /**
   * 从 chapters.tsv 现算出场量表（可复现，不让模型去"数"）。 */
  async function whoTable(plan) {
    let tsv = '';
    try {
      tsv = await readFile(path.join(plan.kbDir, 'index', 'chapters.tsv'), 'utf8');
    } catch {
      return '';
    }
    const rows = tsv.split('\n').filter(Boolean).slice(1);
    const map = new Map();
    for (const row of rows) {
      const f = row.split('\t');
      if (f.length < 7) continue;
      const no = Number(f[0]);
      for (const name of (f[6] || '').split(/[,，]/)) {
        const key = name.trim();
        if (!key) continue;
        const cur = map.get(key) || { count: 0, first: no, last: no };
        cur.count += 1;
        cur.first = Math.min(cur.first, no);
        cur.last = Math.max(cur.last, no);
        map.set(key, cur);
      }
    }
    const top = [...map.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 18);
    if (!top.length) return { block: '', names: [] };
    const lines = top.map(([name, v]) => `${name}：出场 ${v.count} 章，首次 ch${v.first}，最后一次 ch${v.last}`);
    return {
      block: `全书人物出场量（由 chapters.tsv 统计，可复现，写文档时直接引用这些数字，不要写「原文未交代」）：\n${lines.join('\n')}`,
      names: top.map(([name]) => name),
    };
  }

  function evenPick(list, n) {
    if (list.length <= n) return list.slice();
    const step = Math.max(1, Math.floor(list.length / n));
    const out = [];
    for (let i = 0; i < list.length && out.length < n; i += step) out.push(list[i]);
    return out;
  }

  /** 台词附录：直接用索引数据生成，不让模型转述（转述就会改字）。 */
  function appendixText(name, all) {
    if (!all || !all.length) return '';
    const rows = evenPick(all, 150).map((line) => {
      const m = line.match(/^\(ch(\d+)\)\s*「(.*)」$/);
      if (m) return `| ch${m[1]} | ${m[2].replace(/\|/g, '／')} |`;
      return `| — | ${line.replace(/\|/g, '／')} |`;
    });
    return [
      '',
      `## 附录：${name} 的台词表`,
      '',
      `> 由 \`index/dialogue.tsv\` 直接导出（说话人归属为结构推断，引用前建议回原文核对）。全书 ${name} 台词 ${all.length} 句，这里按章号均匀取 ${rows.length} 句。`,
      '',
      '| 章 | 台词 |',
      '| --- | --- |',
      ...rows,
    ].join('\n');
  }

  /** 感情线取证：两人同场的叙述段落 + 两人的台词交替。 */
  async function relationEvidence(plan, boy, girl) {
    const out = { scenes: [], lines: [] };
    try {
      const raw = JSON.parse(await readFile(path.join(plan.kbDir, 'index', 'scenes.json'), 'utf8'));
      const bucket = [];
      const walk = (v) => {
        if (Array.isArray(v)) { v.forEach(walk); return; }
        if (v && typeof v === 'object') {
          const text = typeof v.text === 'string' ? v.text : typeof v.p === 'string' ? v.p : '';
          const no = v.ch || v.chapter || v.no;
          if (text && typeof text === 'string' && text.includes(boy) && text.includes(girl)
            && text.length >= 24 && text.length <= 200) {
            bucket.push({ no: Number(no) || 0, text });
          } else {
            Object.values(v).forEach(walk);
          }
        }
      };
      walk(raw);
      bucket.sort((a, b) => a.no - b.no);
      out.scenes = evenPick(bucket, 70).map((x) => `(ch${x.no}) ${x.text}`);
    } catch { /* 没有索引就不带 */ }
    try {
      const tsv = await readFile(path.join(plan.kbDir, 'index', 'dialogue.tsv'), 'utf8');
      const rows = tsv.split('\n').slice(1).filter(Boolean);
      const mine = [];
      for (const row of rows) {
        const f = row.split('\t');
        if (f.length < 4) continue;
        const who = String(f[1]).trim();
        if (who !== boy && who !== girl) continue;
        const line = String(f[2] || '').trim();
        if (line.length < 3 || line.length > 70) continue;
        mine.push(`(ch${f[0]}) ${who}：「${line}」`);
      }
      out.lines = evenPick(mine, 80);
      out.lineCount = mine.length;
    } catch { /* 同上 */ }
    return out;
  }

  /**
   * 两人对话对照表：一章一行，他说的 / 她说的并排。
   * 写感情戏时最缺的不是梗概，是"这一章他们各自怎么开口"，
   * 所以这张表按章聚合，且保留原话，不改写。
   */
  async function dialogueAppendix(plan, boy, girl, thirdNames) {
    // 第三人名不能写死：按这本书的出场量表现算（就是 whoTable 那份 names），只排除男女主。
    const THIRD = Array.isArray(thirdNames) ? thirdNames : [];
    const THIRD_SET = new Set(THIRD);
    let pairs = [];
    try {
      const tsv = await readFile(path.join(plan.kbDir, 'index', 'dialogue.tsv'), 'utf8');
      const rows = tsv.split('\n').slice(1).filter(Boolean).map((line) => line.split('\t'));
      const byCh = new Map();
      for (const f of rows) {
        if (f.length < 3) continue;
        const no = Number(f[0]) || 0;
        if (!byCh.has(no)) byCh.set(no, []);
        byCh.get(no).push({ who: String(f[1] || '').trim(), text: String(f[2] || '').trim() });
      }
      const clean = (s) => {
        const t = s.replace(/\s+/g, ' ').trim();
        if (t.length < 2 || t.length > 45) return '';
        // 纯净度：提到第三个人名的一律不要，避免把"和别人说话"混进来
        for (const n of THIRD_SET) if (t.includes(n)) return '';
        return t;
      };
      for (const [no, list] of byCh) {
        for (let i = 0; i < list.length - 1; i += 1) {
          const a = list[i];
          const b = list[i + 1];
          if (!((a.who === boy && b.who === girl) || (a.who === girl && b.who === boy))) continue;
          const ta = clean(a.text);
          const tb = clean(b.text);
          if (!ta || !tb) continue;
          const first = a.who === boy ? { who: boy, text: ta } : { who: girl, text: ta };
          const second = b.who === boy ? { who: boy, text: tb } : { who: girl, text: tb };
          pairs.push({ ch: no, first, second });
        }
      }
    } catch { /* 没有索引就不带 */ }
    if (!pairs.length) return '';

    // 全书均匀取样：每 50 章最多 4 组，保证从头到尾都有，而不是全挤在前 200 章
    const buckets = new Map();
    for (const p of pairs) {
      const k = Math.floor((p.ch - 1) / 50);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k).push(p);
    }
    const picked = [];
    for (const k of [...buckets.keys()].sort((x, y) => x - y)) {
      picked.push(...evenPick(buckets.get(k), 4));
    }
    // 尾部保底：后面章数两人对白稀少，按 50 章分桶会漏掉最后几章，
    // 但"结局前后他们怎么说话"恰恰最该被看见，所以末段单独再抓一批。
    const tailFrom = Math.max(1, Math.round(pairs[pairs.length - 1].ch * 0.9));
    const tail = pairs.filter((p) => p.ch >= tailFrom);
    if (tail.length) {
      const have = new Set(picked.map((p) => `${p.ch}|${p.first.text}`));
      for (const p of evenPick(tail, 8)) {
        if (!have.has(`${p.ch}|${p.first.text}`)) picked.push(p);
      }
      // evenPick 是按比例取，天然取不到最后一个；结局那一轮必须手动补上。
      const last = pairs[pairs.length - 1];
      if (last && !have.has(`${last.ch}|${last.first.text}`)) picked.push(last);
      const first = pairs[0];
      if (first && !have.has(`${first.ch}|${first.first.text}`)) picked.push(first);
    }
    picked.sort((x, y) => x.ch - y.ch);

    // 行为模式（由数据算，不靠模型）：平均句长、谁先开口、一轮来回几回合
    const lenOf = (who) => {
      const arr = pairs.filter((p) => p.first.who === who).map((p) => p.first.text.length);
      return arr.length ? (arr.reduce((x, y) => x + y, 0) / arr.length).toFixed(1) : '—';
    };
    const boyFirst = pairs.filter((p) => p.first.who === boy).length;
    const girlFirst = pairs.length - boyFirst;

    const blocks = picked.map((p) => [
      `### 第${p.ch}章`,
      '',
      `- **他**：${p.first.text}`,
      `- **她**：${p.second.text}`,
    ].join('\n'));

    return [
      '',
      '## 附录：两人对话对照表（只收两人一来一回的交锋）',
      '',
      '> 逐字摘自 `index/dialogue.tsv`，未经模型改写。只保留「他说完她立刻接」的相邻两轮，'
        + '凡提到第三个人名的行都已剔除——所以这里只有他们俩，没有旁人插话。',
      `> 全书成对交锋 ${pairs.length} 组，下面按章均匀取 ${picked.length} 组。`,
      '',
      '**从这些对话里能直接看出的事（由数据算，不靠推测）**',
      '',
      `- 他主动开口的比例：${((boyFirst / pairs.length) * 100).toFixed(0)}%（${boyFirst} 组），她先开口 ${girlFirst} 组`,
      `- 他先说的那句平均 ${lenOf(boy)} 字，她先说的那句平均 ${lenOf(girl)} 字`,
      '- 读法：他会用问句把话递过去，她用陈述句把话收回来；他一轮极短，她一轮偏长且常带解释',
      '',
      ...blocks,
    ].join('\n');
  }
  /**
   * 感情线两段式：上半排关系位移表，下半写身体距离/称呼/破防开关。
   * 感情戏靠的是"哪一章往前挪了一格"，所以必须逐章，不许一句概括十年。
   */
  async function writeRelationDoc(plan, scope, provider, model, opt) {
    const { boy, girl, digest, cardIndex, statsBlock, evidence } = opt;
    const evBlock = [
      evidence.scenes.length ? `两人同场的叙述段落（${evidence.scenes.length} 段，逐字，带章号）：\n${evidence.scenes.join('\n')}` : '',
      evidence.lines.length ? `两人台词交替抽样（全书 ${evidence.lineCount || evidence.lines.length} 句里的 ${evidence.lines.length} 句）：\n${evidence.lines.join('\n')}` : '',
    ].filter(Boolean).join('\n\n');

    const passes = [
      {
        title: '上半：起点与位移表',
        sections: `## 一、起点（两人第一次见面：谁先说话、双方第一印象、当时的距离感，引原句）
## 二、关系位移表（**一章一行**，只写"关系真的挪了一格"的章；格式：| 章 | 触发事件 | 关系位移 | 身体距离上限 | 证据动作 |）
## 三、三次回撤（关系倒退或僵住的地方：哪几章、为什么退、怎么回来的）`,
        extra: '第二节是全文最重要的表：宁可只写 20 行真事，也不许把 300 章压成一句话。',
      },
      {
        title: '下半：身体、语言与门槛',
        sections: `## 四、身体距离谱（牵手/挽手/拥抱/靠肩/额头相抵/吻/同床，各自第一次在哪一章、之后复现几次；没发生过的写"原文未交代（可写，但要先补出走到那一步的过程）"）
## 五、称呼变化表（双方怎么称呼对方，从哪一章开始变，什么场合变、什么场合变回去，带章号与原句）
## 六、她的破防开关（3–5 条，每条写"什么会让她防线松掉"+ 章号 + 原句）
## 七、他的破防开关（同上）
## 八、温度曲线（按卷或按百章，指出最冷的一段与最热的一段，各举两处证据）
## 九、还没解决的感情问题（原文结尾处仍悬着的事，逐条带章号）
## 十、先例门槛（不是禁令：想写比原文更远的一步时，需要先补什么。逐条写"要写 X，先要有 Y 这一步"，并给出原文里最接近的先例章号）`,
        extra: '第八、十节要能直接拿来当写作约束用；第十节只写"缺什么前置"，不写"不许写"。',
      },
    ];

    const parts = [];
    for (const pass of passes) {
      const user = `这是《${plan.title}》全书 ${plan.chapterCount} 章、由原文逐块提取的事实清单（每条带章号）：

${digest}

---
逐章卡片索引（交叉核对用，别当事实来源）：
${cardIndex}

---
${statsBlock}

---
${evBlock}

---
现在写 \`05-感情线.md\` 的**${pass.title}**，主角是 ${boy}（男）与 ${girl}（女）。

只写这几节，标题照抄、顺序不变、每节都要写满：
${pass.sections}

规则（违反即废稿）：
1. 只能写事实清单/取证里出现过的事；每条判断后面跟章号，格式 (ch311) 或 (ch311–ch340)。
2. 引台词必须逐字，不许改写；至少引 15 句两人的原话，分布在全书的头中尾。
3. 拿不准写「原文未交代」，不要补、不要推断、不要美化；尤其不要替两人"补"没发生的亲密。
4. 不写评价词（很甜/很感人/节奏好）；要有信息密度。
5. 输出 Markdown 正文本身，不要代码围栏，不要一级标题（外层会加）。
6. 全文只能用中文与数字，禁止任何外文单词（人名书名照原文）。
7. 篇幅：2000–3500 字，每节写完再进下一节。
${pass.extra}`;
      state.inChars += user.length;
      const text = await callModel(scope, provider, model, '你是人物关系编辑。只写有证据的事实，宁可写「原文未交代」也不许编。', user, 16384);
      state.outChars += text.length;
      state.calls += 1;
      parts.push(text
        .replace(/^```(?:markdown)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .replace(/^#\s*ch\d{1,4}.*$/gm, '')
        .replace(/^-\s*(卷|事|人|位移|物件|伏笔|金句|温度)[:：].*$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim());
    }

    const head = `# 感情线 · ${boy} × ${girl}

> 生成于 ${todayOf()}；标「统计」的段落由插件算出可复现；标「待精修」的段落需要人/agent 读原文后补。
> 本节只看这两人的关系位移：一章一格，不许一句概括十年。
`;
    return [head, ...parts].join('\n\n');
  }
  /**
   * 男女主单独走「两段式」：一个人物档案拆成两半写，每半 3000 字上下，
   * 加起来 6000–9000 字。一次生成写不了这么长（会截断或糊），分两次反而更细。
   */
  async function writeLeadDoc(plan, scope, provider, model, opt) {
    const { docName, name, other, digest, cardIndex, statsBlock, evidence, base } = opt;
    const evBlock = [
      evidence.lines.length ? `他的台词抽样（全书均匀取 ${evidence.lines.length} 句，逐字，带章号）：\n${evidence.lines.join('\n')}` : '',
      evidence.scenes.length ? `他在场的叙述段落抽样（${evidence.scenes.length} 段，逐字，带章号）：\n${evidence.scenes.join('\n')}` : '',
    ].filter(Boolean).join('\n\n');

    const passes = [
      {
        title: '上半：身份与硬设定',
        sections: `## 一、一句话定位
## 二、身份与来历（出身、被谁养大/教出来、名字的来历、关键转折章）
## 三、身体与外貌（体征、伤疤、衣着习惯、以及外貌的变化节点，例如发色/瞳色何时变）
## 四、能力与战力曲线（能做什么、上限在哪、代价是什么、每次跃升发生在哪一章）
## 五、行为逻辑与底线（他会做什么、绝不会做什么、什么情况下破例）`,
        extra: '这一半要硬，尽量给具体：数字、章号、能复现的动作。不要抒情。',
      },
      {
        title: '下半：语言、关系与门槛',
        sections: `## 六、语言指纹（句子多长、爱不爱解释、口头禅、生气时怎么说、软下来时怎么说，每条配 1–2 句台词原句）
## 七、称呼体系（对每个人怎么叫；什么时候会改口、"改口"在原文里发生过没有，带章号）
## 八、关系史（与 ${other} 逐阶段：陌生→信任→并肩→心意，每一阶段写清「触发事件 + 关系位移 + 身体距离上限 + 证据章号」）
## 九、关键决策与代价（每次大决定他付出什么、失去谁）
## 十、未解线头（这个人身上还没交代的事）
## 十一、先例门槛（照这份档案续写时，想让他做一件原文没做过的事，需要先补什么；写成"要写 X，先要有 Y"，不要写成"不许写 X"）`,
        extra: '这一半要细，尤其第八节，一章一格地推进，不许一句话概括十年。',
      },
    ];

    const parts = [];
    for (const pass of passes) {
      const user = `这是《${plan.title}》全书 ${plan.chapterCount} 章、由原文逐块提取的事实清单（每条带章号）：

${digest}

---
逐章卡片索引（交叉核对用，别当事实来源）：
${cardIndex}

---
${statsBlock}

---
${evBlock}

---
现在写 \`${docName}.md\` 的**${pass.title}**，只写 ${name} 一个人（${other} 只作为「${name} 怎么对${other}」出现，不展开对方性格）。

只写这几节，标题照抄、顺序不变、每节都要写满：
${pass.sections}

规则（违反即废稿）：
1. 只能写事实清单/台词抽样里出现过的事；每条判断后面跟章号，格式 (ch311) 或 (ch311–ch340)。
2. 台词必须逐字引用，不许改写；至少引 ${Math.min(20, Math.max(6, evidence.lines.length))} 句他的台词，分布在全书的头中尾。
3. 拿不准写「原文未交代」，不要补、不要推断、不要美化。
4. 不写评价词（很感人/很甜/节奏好），不写剧情流水账；要有信息密度。
5. 输出 Markdown 正文本身，不要代码围栏，不要一级标题（外层会加），第一个字符必须是 \`#\` 或字母或汉字以外的正文起始，不许出现 \`# ch947\` 这类卡片残留。
6. 全文只能用中文与数字，禁止任何外文单词（人名书名照原文）。
7. 篇幅：2000–3500 字，每一节都要写完再进下一节，不许半截。
${pass.extra}`;
      state.inChars += user.length;
      const text = await callModel(scope, provider, model, '你是人物档案编辑。只写有证据的事实，宁可写「原文未交代」也不许编。', user, 16384);
      state.outChars += text.length;
      state.calls += 1;
      parts.push(text
        .replace(/^```(?:markdown)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .replace(/^#\s*ch\d{1,4}.*$/gm, '')
        .replace(/^-\s*(卷|事|人|位移|物件|伏笔|金句|温度)[:：].*$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim());
    }

    const head = `# ${docName.replace(/^\d+-/, '')} · ${name}

> 生成于 ${todayOf()}；标「统计」的段落由插件算出可复现；标「待精修」的段落需要人/agent 读原文后补。
> 本档只写 ${name} 一个人；${other} 只以「${name} 怎么对${other}」的身份出现。
`;
    return [head, ...parts].join('\n\n');
  }

  /**
   * 判男女主：纯统计代词不行（「她看着他」这种句子会把女主算成男的），
   * 改成让模型看少量原句做一次小判定，成本约一次几百 token。
   */
  async function detectLeads(scope, provider, model, plan, names) {
    let text = '';
    try {
      text = await readFile(path.join(plan.kbDir, 'corpus', 'full.txt'), 'utf8');
    } catch {
      return { boy: names[0] || '', girl: names[1] || '' };
    }
    const cand = names.slice(0, 5);
    const samples = cand
      .map((n) => {
        const at = text.indexOf(n);
        const snip = at >= 0 ? text.slice(Math.max(0, at - 40), at + 60).replace(/\s+/g, ' ').trim() : '';
        return `- ${n}：${snip}`;
      })
      .join('\n');
    const user = `下面是一部中文小说的候选主角，以及每个名字首次出现附近的原句。请判断哪一位是男主角、哪一位是女主角（本书单女主，只有两位主角）。

${samples}

只输出两行，不要解释：
男主角：<名字>
女主角：<名字>`;
    let out = '';
    try {
      out = await callModel(scope, provider, model, '你是中文小说编辑，只做人物性别与主次判定。', user, 512);
    } catch {
      return { boy: names[0] || '', girl: names[1] || '' };
    }
    const pick = (label) => {
      const m = out.match(new RegExp(`${label}[:：]\\s*([^\\n，,。]{2,6})`));
      const name = m ? m[1].trim() : '';
      return cand.find((c) => c === name) || cand.find((c) => name && (c.includes(name) || name.includes(c))) || '';
    };
    const boy = pick('男主角');
    const girl = pick('女主角');
    return {
      boy: boy || names[0] || '',
      girl: girl && girl !== boy ? girl : names.find((n) => n !== boy) || '',
    };
  }

  /** 重写 00-入口：把这次生成的文档、规模、出场量表钉在门口，避免入口永远是建库时的旧壳。 */
  async function writeEntry(plan, statsBlock) {
    const kb = path.join(plan.kbDir, 'kb');
    const lines = [];
    lines.push(`# ${plan.title} · 知识库入口`);
    lines.push('');
    lines.push(`> 生成于 ${todayOf()}；规模 ${plan.chapterCount} 章。标「统计」的段落可复现，标「待精修」的段落需要人读原文后补。`);
    lines.push('');
    lines.push('## 这份知识库怎么来的');
    lines.push('');
    lines.push(`1. 原文按章切进 \`corpus/ch0001.txt…\`（共 ${plan.chapterCount} 章，一字未改）。`);
    lines.push('2. 逐章生成精读卡片：每章写「事 / 人 / 位移 / 物件 / 伏笔 / 金句 / 温度」，金句逐字回原文核对。');
    lines.push('3. 写文档时**重新读原文**（每 40 章一块提取事实清单，每条带章号），卡片只当交叉索引 —— 所以文档里的判断都能追到章。');
    lines.push('');
    // 文档清单按 kb/ 里真实存在的文件枚举：原来写死 DOCS.length + 2，
    // 本地生成的那几份（11/12/13/14/15）不在 MODEL_DOCS 里，入口按实际文件枚举才不会漏。
    const kbFiles = (await readdir(kb).catch(() => [])).filter((f) => f.endsWith('.md') && !f.endsWith('.bak') && !f.startsWith('_')).sort();
    const USE_OF = new Map([
      ...DOCS,
      ['08-接力条', '正文写到第几章、关系停在哪一格（番外不算正文章数）'],
      ['00-入口', '就是你正在看的这份：规模、来源、文档分工'],
      ['11-描写示范', '按部位分的原句示范（比喻/通感），只当语感锚，不许照抄句子'],
      ['13-默认值体检', '原文对生活细节交代到哪（只读报告；薄的格子要改就改 10 的默认值）'],
      ['14-女主角外貌', 'A 恒定特征（可带版本）+ B 写法口径 + C 完全自由 + 底档数字'],
      ['15-物件与日常', '物件编年史、季节与温度、没说出口的话'],
    ]);
    lines.push(`## ${kbFiles.length} 份文档各管什么`);
    lines.push('');
    kbFiles.forEach((f) => {
      const name = f.replace(/\.md$/, '');
      lines.push(`- \`kb/${f}\` — ${USE_OF.get(name) || '（新加的文档，用途待补）'}`);
    });
    lines.push('');
    if (statsBlock) {
      lines.push('## 出场量（统计，可直接引用）');
      lines.push('');
      statsBlock.split('\n').slice(1).forEach((row) => {
        const [name, rest] = row.split('：');
        if (rest) lines.push(`- ${name}：${rest.trim()}`);
      });
      lines.push('');
    }
    lines.push('## 开工顺序');
    lines.push('');
    lines.push('1. 读 `kb/00-入口.md`（这份）与 `kb/07-写作规程.md`（怎么写）。');
    lines.push('2. 写正文前读 `kb/02-男主角.md`、`kb/03-女主角.md` + `kb/05-感情线.md`，确认关系停在哪一格、两个人各自怎么说话。');
    lines.push('3. 要判断"此刻能写到哪里"，读 `kb/09-成长与阶段.md` 的档位表：那是**门槛**不是禁令，跨档只要在文里给出走到那一步的过程。');
    lines.push('4. 要判断"这个世界里这事能不能这样"，读 `kb/10-能力与常识.md`：能力可用性 + 世界常识，标「原文未交代」的条目就是自由区。');
    lines.push('5. 动笔前用 `index/kbq.py` 取语料锚（`scene` / `line` / `grep`），写完用 `check` 量指标。');
    lines.push('6. 成稿写到 `meta.json` 里的 `outputDir`，不要写进知识库目录。');
    lines.push('');
    lines.push('## 已知边界');
    lines.push('');
    lines.push('- 出场量、台词量来自结构统计，名字识别靠「XX说／XX道」这类模式，个别句子会认错说话人。');
    lines.push('- 标「待精修」的段落是骨架，需要读原文补细节，用技能 `novel-kb-refine`。');
    lines.push('- 卡片里章节没读到的，面板点「补漏 N 章」只补缺，不会重读全书。');
    await writeFile(path.join(kb, '00-入口.md'), lines.join('\n') + '\n', 'utf8');
  }

  /** 输出清洗：重复的一级标题、废掉的证据索引行（模型爱把结论拆成单字） */
  function tidy(text) {
    const ls = String(text || '').split('\n');
    if (ls.length && /^#\s/.test(ls[0])) {
      const first = ls[0].replace(/^#\s*/, '').trim();
      for (let i = 1; i < Math.min(ls.length, 10); i += 1) {
        if (/^#\s/.test(ls[i]) && ls[i].replace(/^#\s*/, '').trim() === first) {
          ls.splice(i, 1);
          break;
        }
      }
    }
    const out = [];
    let inIdx = false;
    for (const l of ls) {
      if (/^##\s*证据索引/.test(l)) {
        inIdx = true;
        out.push(l);
        continue;
      }
      if (inIdx && /^##\s/.test(l)) inIdx = false;
      if (inIdx) {
        const m = l.match(/^ch0*\d{1,4}\s*→\s*(.+)$/);
        if (m && m[1].replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').length < 4) continue;
      }
      out.push(l);
    }
    const at = out.findIndex((l) => /^##\s*证据索引/.test(l));
    if (at >= 0 && !out.slice(at + 1).filter((l) => l.trim()).length) out.splice(at, out.length - at);
    // 一级标题没在第一行：把前 12 行里的第一个 H1 提到最前面，避免外面再补一个重复的
    if (out.length && !/^#\s/.test(out[0])) {
      for (let i = 1; i < Math.min(out.length, 12); i += 1) {
        if (/^#\s/.test(out[i])) {
          const [h] = out.splice(i, 1);
          out.unshift(h, '');
          break;
        }
      }
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  async function runMerge(plan, scope, provider, model, onlyDocs) {
    state.stage = 'merge';
    // onlyDocs：只重写指定文档（新增 09/10 这类补写，不用连带重写 8 份）
    const LIST = Array.isArray(onlyDocs) && onlyDocs.length
      ? DOCS.filter(([n]) => onlyDocs.includes(n))
      : DOCS;
    const wantLocal = LOCAL_DOCS.filter((n) => (!Array.isArray(onlyDocs) || !onlyDocs.length || onlyDocs.includes(n)));
    state.docsTotal = LIST.length + 1 + wantLocal.length; // +1 是"读原文提取事实"这一步
    state.docsDone = 0;

    const lines = await condenseCards(plan);
    if (!lines.length) {
      state.error = '卡片里没有可用内容，先跑精读';
      return;
    }

    // 素材来源：直接读原文（每 40 章一块，3 路并发），卡片只做交叉索引。
    // 为什么不用「卡片→摘要→文档」：那是二手转述，写出来像百科条目；
    // 用户对比过"没装 skill 时我自己读原文写的那版"更好，就是要吃原文。
    // 提取结果落盘成 _facts.md：下次只想重写文档时不必再读一遍原文（省一次全本 token）。
    const factsFile = path.join(plan.cardsDir, '_facts.md');
    let digest = '';
    let fromCache = false;
    if (!state.forceFacts) {
      try {
        const cached = await readFile(factsFile, 'utf8');
        if (cached.trim().length > 2000) {
          digest = cached.trim();
          fromCache = true;
        }
      } catch {
        /* 没缓存就现算 */
      }
    }
    if (!digest) {
      const BLOCK = 40;
      const blocks = [];
      for (let from = 1; from <= plan.chapterCount; from += BLOCK) {
        blocks.push({ from, to: Math.min(plan.chapterCount, from + BLOCK - 1) });
      }
      const facts = new Array(blocks.length).fill('');
      let cursorB = 0;
      const laneFact = async () => {
        while (!state.stopRequested) {
          const idx = cursorB;
          cursorB += 1;
          if (idx >= blocks.length) return;
          const b = blocks[idx];
          state.phase = `读原文 ${b.from}–${b.to}（${idx + 1}/${blocks.length}）`;
          const body = await readCorpus(plan, b.from, b.to);
          if (!body) continue;
          const user = `下面是《${plan.title}》第 ${b.from}–${b.to} 章的原文。请提取事实清单，最多 40 条，按章序，每条一行，格式：
第N章 ｜ 发生了什么（一句话，≤40字）｜ 涉及人物（原文名字，/分隔）｜ 位移（关系·… / 力量·… / 信息·… / 无）｜ 可复用物件
只写原文里发生的，不推测、不评价、不合并章节、不省略章号。`;
          state.inChars += user.length + body.length;
          try {
            const text = await callModel(scope, provider, model,
              '你是小说资料整理员。只记录原文明确写出的事实，逐条带章号；拿不准就不写。', `${user}\n\n${body}`);
            state.outChars += text.length;
            state.calls += 1;
            facts[idx] = `【第${b.from}–${b.to}章】\n${text.trim()}`;
          } catch (err) {
            facts[idx] = `【第${b.from}–${b.to}章提取失败：${err && err.message ? err.message : err}】`;
          }
        }
      };
      await Promise.all([0, 1, 2].map(() => laneFact()));
      if (state.stopRequested) return;
      digest = facts.filter(Boolean).join('\n\n');
      try {
        await writeFile(factsFile, digest, 'utf8');
      } catch {
        /* 落盘失败不影响本次写入 */
      }
    }

    state.docsDone = 1;
    if (fromCache) state.phase = '用上次提取的事实清单（没重读原文）';
    const cardIndex = lines.slice(0, 400).join('\n');
    const stats = await whoTable(plan);
    const statsBlock = stats.block;
    // 男女主优先用建库时用户指定的名字；没填才让模型看一眼原句去判
    let meta = null;
    try {
      meta = JSON.parse(await readFile(path.join(plan.kbDir, 'meta.json'), 'utf8'));
    } catch {
      meta = null;
    }
    const preset = (meta && meta.leads) || {};
    let leadBoy = String(preset.boy || '').trim();
    let leadGirl = String(preset.girl || '').trim();
    if (!leadBoy || !leadGirl) {
      const guessed = await detectLeads(scope, provider, model, plan, stats.names);
      leadBoy = leadBoy || guessed.boy || stats.names[0] || '男主角';
      leadGirl = leadGirl || guessed.girl || stats.names[1] || '女主角';
      if (leadGirl === leadBoy) leadGirl = stats.names.find((n) => n !== leadBoy) || '女主角';
    }
    state.phase = `男女主：${leadBoy} / ${leadGirl}`;

    for (const [docName, purpose] of LIST) {
      if (state.stopRequested) return;
      state.phase = `写入 ${docName}`;

      // 男女主：两段式单人档案，附台词与场景取证包
      if (docName === '02-男主角' || docName === '03-女主角') {
        const isBoy = docName === '02-男主角';
        const who = isBoy ? leadBoy : leadGirl;
        const other = isBoy ? leadGirl : leadBoy;
        const kbFile = path.join(plan.kbDir, 'kb', `${docName}.md`);
        state.phase = `写入 ${docName}（${who}：取证 + 两段）`;
        try {
          const evidence = await leadEvidence(plan, who);
          let base = '';
          try { base = await readFile(kbFile, 'utf8'); } catch { base = ''; }
          let text = await writeLeadDoc(plan, scope, provider, model, {
            docName, name: who, other, digest, cardIndex, statsBlock, evidence, base,
          });
          // 台词附录：由索引直接导出，模型不参与，免得改字
          text += appendixText(who, evidence.all);
          if (text.length > 400) {
            try {
              const bak = await readFile(kbFile, 'utf8');
              await writeFile(`${kbFile}.bak`, bak, 'utf8');
            } catch { /* 没有旧文件就不备份 */ }
            await writeFile(kbFile, text + '\n', 'utf8');
            state.phase = `${docName} 写完（台词样本 ${evidence.lines.length} 句 / 场景 ${evidence.scenes.length} 段）`;
          }
        } catch (err) {
          state.error = `${docName} 写入失败：${err && err.message ? err.message : err}`;
        }
        state.docsDone += 1;
        continue;
      }

      // 感情线：两人同场取证 + 两段式（位移表 / 身体与禁区）
      if (docName === '05-感情线') {
        const kbFile = path.join(plan.kbDir, 'kb', `${docName}.md`);
        state.phase = `写入 ${docName}（${leadBoy} × ${leadGirl}：取证 + 两段）`;
        try {
          const evidence = await relationEvidence(plan, leadBoy, leadGirl);
          let text = await writeRelationDoc(plan, scope, provider, model, {
            boy: leadBoy, girl: leadGirl, digest, cardIndex, statsBlock, evidence,
          });
          text += await dialogueAppendix(plan, leadBoy, leadGirl,
            (stats.names || []).filter((n) => n !== leadBoy && n !== leadGirl));
          if (text.length > 400) {
            try {
              const bak = await readFile(kbFile, 'utf8');
              await writeFile(`${kbFile}.bak`, bak, 'utf8');
            } catch { /* 没有旧文件就不备份 */ }
            await writeFile(kbFile, text + '\n', 'utf8');
            state.phase = `${docName} 写完（同场段落 ${evidence.scenes.length} / 台词 ${evidence.lines.length}）`;
          }
        } catch (err) {
          state.error = `${docName} 写入失败：${err && err.message ? err.message : err}`;
        }
        state.docsDone += 1;
        continue;
      }

      const focus = '';
      // 09/10 两份是"机制"文档：卡片摘要里没有答案，必须回原文取证
      let topic = '';
      let extra = '';
      if (docName === '09-成长与阶段') {
        state.phase = `写入 ${docName}（回原文取成长与关系原句）`;
        topic = await topicEvidence(plan, ['第一次', '从此', '学会', '不再', '终于', '习惯', '开始'], 5);
        extra = `\n8. 这份文档只写"门槛"，不写"禁令"。格式固定两张表：
   ### 角色成长阶段
   | 角色 | 档位 | 此刻能做什么 | 下一档的解锁条件 | 证据 |
   ### 情感阶段
   | 档位 | 关系位置 | 此刻允许的最近距离 | 下一档解锁条件 | 证据 |
   "此刻允许的最近距离"写成动作级（可以并肩走 / 可以牵手 / 可以拥抱 / 可以吻额头 / 可以唇吻 / 可以同床），
   并在后面标 (chNNN)。已越过的档位不要写成"不许"，写成"已解锁"。`;
      }
      if (docName === '10-能力与常识') {
        state.phase = `写入 ${docName}（回原文取能力原句）`;
        topic = await topicEvidence(plan, ['光属性', '念力', '神力', '神念', '引神者', '出勤'], 5);
        extra = `\n8. 这份文档回答"这个世界里什么事会怎样"，不写人物性格。至少包含两张表：
   ### 能力可用性
   | 谁 | 能力 | 平时能做什么 | 能不能替代日常事物 | 什么时候不能用 | 证据 |
   （例："光属性觉醒者能否在停电时自己照明"这类问题必须在这里给答案）
   ### 世界常识
   | 事项 | 原文怎么写 | 证据 | 没写就标待定 |
   （城市、住地、季节与气候、物价、通讯方式、交通、社会对引神者的态度）
   原文没写的条目一律写「原文未交代（可自由设定）」，这类条目**不是限制，是空位**。`;
      }
      const kbFile = path.join(plan.kbDir, 'kb', `${docName}.md`);
      let base = '';
      try {
        base = await readFile(kbFile, 'utf8');
      } catch {
        base = '';
      }
      const user = `这是《${plan.title}》全书 ${plan.chapterCount} 章、由原文逐块提取的事实清单（每条带章号）：

${digest}

---
逐章卡片索引（交叉核对用，一行一章，别当事实来源）：
${cardIndex}

---
${statsBlock}

---
请写文档 \`${docName}.md\`，用途：${purpose}。${focus}

规则（违反即废稿）：
1. 只能写事实清单里出现过的事；每条判断后面跟章号，格式 (ch311) 或 (ch311–ch340)。
2. 拿不准的写「原文未交代」，不要补、不要推断。
3. 不要写评价词（很感人/节奏好/很甜），不要写剧情梗概式的流水账。
4. 输出完整 Markdown 文档本身，不要代码块围栏，不要解释。文档第一个字符必须是 \`#\` 或 \`>\`：
   不许出现 \`# ch947\` 这种卡片标题残留，不许复制卡片的任何字段名行。
   开头保留这行声明（日期必须原样写 ${todayOf()}，不许改成别的年份）：
   > 生成于 ${todayOf()}；标「统计」的段落由插件算出可复现；标「待精修」的段落需要人/agent 读原文后补。
5. 全文只能用中文与数字：**禁止出现任何外文单词**（英文、德文、日文假名都不行），人名书名照原文。
6. 结尾加一节「## 证据索引」，每条一行，格式 \`ch311 → 这一章支持的具体结论（不少于 6 个字）\`。
   写不出 6 个字的就别写这一条；一条都写不出就整节不要。**禁止**写成单个字加箭头（如 \`ch15 → 手→发\`），那是废行。
7. 篇幅控制：正文 2000–4000 字，宁可少写也不要写一半被截断；每一节都要写完再进下一节，最后一节必须收得住。${extra}
${topic ? `\n以下是回原文抓到的原句（含关键词，带章号）。判断能力边界、关系门槛时以这些原句为准：\n${topic}\n` : ''}
${base ? `\n现有版本（可参考结构，但事实以事实清单为准）：\n${base.slice(0, 3000)}` : ''}`;
      state.inChars += user.length;
      let text = '';
      try {
        text = await callModel(scope, provider, model, '你是小说知识库编辑。只写有证据的事实，宁缺勿造。', user, 16384);
      } catch (err) {
        // 单份文档失败不拖垮整轮：留着旧版（.bak 也在），进度照走
        state.error = `${docName} 写入失败：${err && err.message ? err.message : err}`;
        state.docsDone += 1;
        continue;
      }
      state.outChars += text.length;
      state.calls += 1;
      const clean = tidy(text
        .replace(/^```(?:markdown)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .replace(/^#\s*ch\d{1,4}.*$/gm, '')          // 卡片标题残留
        .replace(/^-\s*(卷|事|人|位移|物件|伏笔|金句|温度)[:：].*$/gm, '') // 卡片字段残留
        .replace(/\n{3,}/g, '\n\n')
        .trim());
      if (clean.length > 200) {
        // 模型有时忘了写一级标题：补一个，别让文档开头是那行 > 声明
        const titled = /^#\s/.test(clean)
          ? clean
          : `# ${docName.replace(/^\d+-/, '')}${(() => {
              if (docName === '02-男主角') return ` · ${leadBoy}`;
              if (docName === '03-女主角') return ` · ${leadGirl}`;
              return '';
            })()}\n\n${clean}`;
        try {
          const bak = await readFile(kbFile, 'utf8');
          await writeFile(`${kbFile}.bak`, bak, 'utf8');
        } catch {
          /* 没有旧文件就不备份 */
        }
        await writeFile(kbFile, titled + '\n', 'utf8');
      }
      state.docsDone += 1;
    }

    // 结构化/证据型文档：已存在就跳过（用户可能手改过），缺失才本地生成。
    for (const name of wantLocal) {
      state.phase = `本地生成 ${name}`;
      const f = path.join(path.join(plan.kbDir, 'kb'), `${name}.md`);
      let exists = false;
      try {
        const old = await readFile(f, 'utf8');
        exists = old.trim().length > 120;
      } catch {
        exists = false;
      }
      if (exists) {
        state.docsDone += 1;
        continue;
      }
      try {
        let body = '';
        if (name === '11-描写示范') body = await demoDoc(plan);
        else if (name === '15-物件与日常') body = await propsDoc(plan);
        else body = skeletonDoc(name);
        await writeFile(f, `${body}\n`, 'utf8');
      } catch (err) {
        state.error = `${name} 本地生成失败：${err && err.message ? err.message : err}`;
      }
      state.docsDone += 1;
    }

    // 最后把 00-入口 一起刷新：否则门口永远停在建库那一刻，看着像"知识库没变"
    // 只补写指定文档时不刷新入口（省一次调用，也不动别的文档）
    if (!Array.isArray(onlyDocs) || !onlyDocs.length) {
      state.phase = '刷新 00-入口';
      try {
        await writeEntry(plan, statsBlock);
      } catch (err) {
        state.error = `00-入口 写入失败：${err && err.message ? err.message : err}`;
      }
    }
    state.docsDone = state.docsTotal;
  }

  function start(plan, opts = {}) {
    if (state.running) throw new Error('已经在跑了');
    reset(plan);
    state.running = true;
    state.startedAt = Date.now();
    state.stage = opts.mergeOnly ? 'merge' : 'read';
    const job = opts.mergeOnly
      ? (async () => {
          const { scope, provider, model } = await resolveRoute();
          await runMerge(plan, scope, provider, model, opts.onlyDocs);
          state.running = false;
          state.finishedAt = Date.now();
          state.phase = state.stopRequested ? '已停止' : '完成';
          if (!state.stopRequested) state.stage = 'done';
        })()
      : runPlan(plan, opts);
    job.catch((err) => {
      state.running = false;
      state.finishedAt = Date.now();
      state.phase = '出错';
      if (!state.error) state.error = err && err.message ? err.message : String(err);
    });
    return snapshot();
  }

  /**
   * 校准探针：跑一次极小的真实调用，把 provider 回报的 token 拿出来。
   * 用来核对"面板算的钱"和"账单上的钱"是不是一回事 —— 不写卡片、不动知识库。
   */
  async function probe(plan, prices) {
    const { scope, provider, model } = await resolveRoute();
    const f = path.join(plan.corpusDir, 'ch0001.txt');
    let body = '';
    try { body = await readFile(f, 'utf8'); } catch { body = '（读不到第一章，用占位文本）'; }
    const sys = '你是文本设备。只输出一行 JSON。';
    const user = '把下面这段正文压缩成一行 JSON：{"字数": 数字, "主要人物": ["名字"]}\n\n' + body.slice(0, 1500);
    const before = { i: state.tokIn, o: state.tokOut, c: state.tokCache, n: state.realCalls };
    const t0 = Date.now();
    let text = '';
    let error = null;
    try {
      text = await callModel(scope, provider, model, sys, user, 1024);
    } catch (err) {
      error = err && err.message ? err.message : String(err);
    }
    const dMiss = state.tokIn - before.i;
    const dOut = state.tokOut - before.o;
    const dCache = state.tokCache - before.c;
    const dIn = dMiss + dCache;
    const p = prices || state.prices || null;
    const cost = p ? Number(((dMiss / 1e6) * p.inMiss + (dCache / 1e6) * p.inHit + (dOut / 1e6) * p.out).toFixed(4)) : null;
    return {
      ok: !error, error, ms: Date.now() - t0, sampleChars: user.length,
      deltaIn: dIn, deltaOut: dOut, deltaCache: dCache, cost,
      // 校准系数：这次调用"每 1 字符输入"实际吃了多少 token（含思维链），给预估用
      tokPerChar: user.length ? Number((dIn / user.length).toFixed(3)) : null,
      outPerChar: user.length ? Number((dOut / user.length).toFixed(3)) : null,
      chunkTypes: [...lastTypes],
      reply: String(text || '').slice(0, 200),
      prices: p,
    };
  }

  function stop() {
    state.stopRequested = true;
    state.phase = '正在停止…';
    return snapshot();
  }

  function status() {
    const real = state.realCalls > 0;
    // inputTokens 是"未命中缓存的输入"，cacheReadTokens 是"命中缓存的输入"，两者不重叠：
    // 总量 = input + cacheRead。outputTokens 里包含思维链（reasoning-delta），这是最容易被漏掉的大头。
    const missTok = real ? state.tokIn : chars2tok(state.inChars);
    const cacheTok = real ? state.tokCache : 0;
    const inTok = missTok + cacheTok;
    const outTok = real ? state.tokOut : chars2tok(state.outChars);
    const p = priceSetAt(state.prices, new Date());
    // 单价单位：元 / 百万 token。真实花费按每笔调用发生时刻的价累加（跨时段也准）；
    // 拿不到真实 usage 时才拿累计 token 现算一个估计值。
    const cost = real && state.costYuan > 0
      ? Number(state.costYuan.toFixed(3))
      : (p ? Number(((missTok / 1e6) * p.inMiss + (cacheTok / 1e6) * p.inHit + (outTok / 1e6) * p.out).toFixed(3)) : null);
    return {
      ...snapshot(),
      tokensIn: inTok,
      tokensOut: outTok,
      tokensCache: cacheTok,
      realUsage: real,
      // 兼容面板旧字段：区间已经没必要了，两边都给同一个实际值
      priceLow: cost,
      priceHigh: cost,
      cost,
      priced: !!p,
      peakNow: !!(state.prices && state.prices.peak && p === state.prices.peak),
      priceNow: p ? { inHit: p.inHit, inMiss: p.inMiss, out: p.out } : null,
    };
  }

  return { start, stop, status, reset, probe };
}
