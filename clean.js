/**
 * 入库前的文本清洗：编码识别 → 去广告/去重复 → 章号体检 → 保证有 ===CHn=== 分隔。
 *
 * 为什么放在宿主里而不是浏览器里：
 *   1) 浏览器拿到的 File.text() 已经按 UTF-8 猜过了，GBK 的盗版 txt 会整本变乱码；
 *   2) 百万字级别的清洗放在宿主线程里跑，不卡面板。
 *
 * 这里只做"确定能判对"的事，不猜情节、不改字：
 *   - 编码：BOM → utf-16；能 utf-8 解就 utf-8；否则 gb18030（兼容 GBK/GB2312）；再不行 big5
 *   - 广告：URL、站名、"请记住本站""最新章节"之类；只在短行里删，避免误伤正文引用
 *   - 重复：整段完全相同的超长行（盗版站常把一章贴两遍）
 *   - 章号：第N章 / ===CHn===；中文数字转阿拉伯数字做连续性体检
 */

const AD_PAT = /(https?:\/\/|www\.|\.com|\.net|\.cn|\.la|\.tw|\.cc|\.org|请记住|本站|小说网|手机版|手机阅读|最新章节|无弹窗|全文阅读|免费阅读|百度搜索|加入书签|投推荐票|一秒记住|笔趣|顶点|章节错误|求收藏|求月票|下载app|微信公众号|关注公众号|uu看书|书友群)/i;

// 章标题允许带前缀：【第一卷 初见】第12章 铁棺 / 正文 第12章 / Chapter 12
const CH_HEAD = /^\s*(?:【[^】]{0,24}】\s*)?(?:第\s*[0-9０-９零一二三四五六七八九十百千两]{1,8}\s*[章节](?![合回归来])|chapter\s*\d+|===CH\d+===)/i;
const MARK = /^===CH(\d+)===$/;

export function decodeText(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b), encoding: 'utf-16le' };
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b), encoding: 'utf-16be' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(b), encoding: 'utf-8' };
  } catch { /* 继续猜 */ }
  try {
    return { text: new TextDecoder('gb18030').decode(b), encoding: 'gb18030' };
  } catch { /* 继续猜 */ }
  try {
    return { text: new TextDecoder('big5').decode(b), encoding: 'big5' };
  } catch { /* 兜底 */ }
  return { text: b.toString('utf8'), encoding: 'utf-8(可能乱码)' };
}

export function cn2int(s) {
  if (/^[0-9０-９]+$/.test(s)) return Number(s.replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10)));
  const d = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const unit = { 十: 10, 百: 100, 千: 1000, 万: 10000 };
  let total = 0; let cur = 0;
  for (const ch of s) {
    if (ch in d) cur = d[ch];
    else if (ch in unit) {
      const u = unit[ch];
      if (u === 10000) { total = (total + (cur || 1)) * u; cur = 0; }
      else { total += (cur || 1) * u; cur = 0; }
    } else return null;
  }
  return total + cur;
}

/** 去广告 / 去空行 / 去重复长行。只在短行里删广告，避免误伤正文。 */
export function cleanLines(text) {
  const seen = new Set();
  const out = [];
  let droppedAd = 0; let droppedDup = 0;
  for (const raw of String(text || '').split('\n')) {
    const s = raw.replace(/\u3000/g, ' ').replace(/\u00a0/g, ' ').trim();
    if (!s) continue;
    if (s.length <= 2 && !CH_HEAD.test(s)) continue;
    // 章标题永不按广告删：作者常把「第312章 …求月票」当标题，删掉那一章就整章没编号了
    if (s.length < 120 && AD_PAT.test(s) && !CH_HEAD.test(s)) { droppedAd += 1; continue; }
    // 短句重复是正常的（"他点了点头"一类的对话节奏），只有整段长文重复才是盗版站"贴两遍"
    if (s.length > 40 && !CH_HEAD.test(s)) {
      // 章标题不参与去重：有些书一章标题长得像正文（"第511章 重要公告，请…"），
      // 被当成重复行删掉的话，那一章就整章消失了。
      if (seen.has(s)) { droppedDup += 1; continue; }
      seen.add(s);
    }
    out.push(s);
  }
  return { lines: out, droppedAd, droppedDup };
}

export function analyze(lines) {
  const marks = [];
  const numbered = [];
  const unnumbered = [];
  const titles = [];
  for (const l of lines) {
    const m = l.match(MARK);
    if (m) { marks.push(Number(m[1])); continue; }
    if (CH_HEAD.test(l) && l.length <= 60) {
      // 章名去掉【卷名】和"第N章"之后的部分，用来发现"同一章被收进两册"
      const ttl = l.replace(/^【[^】]*】/, '').replace(/^第\s*[0-9０-９零一二三四五六七八九十百千两]{1,8}\s*[章节]/, '').replace(/^chapter\s*\d+/i, '').trim();
      if (ttl.length >= 2) titles.push(ttl);
      const n = l.match(/第\s*([0-9０-９零一二三四五六七八九十百千两]{1,8})\s*[章节]/);
      if (n) {
        const v = cn2int(n[1]);
        if (v) numbered.push(v); else unnumbered.push(l.slice(0, 40));
      } else if (!/^chapter/i.test(l)) unnumbered.push(l.slice(0, 40));
    }
  }
  const nums = marks.length ? marks : numbered;
  const set = new Set(nums);
  const dup = [...set].filter((n) => nums.filter((x) => x === n).length > 1);
  let missing = [];
  if (nums.length) {
    const lo = Math.min(...nums); const hi = Math.max(...nums);
    for (let i = lo; i <= hi; i += 1) if (!set.has(i)) missing.push(i);
  }
  const titleSeen = new Map();
  for (const x of titles) titleSeen.set(x, (titleSeen.get(x) || 0) + 1);
  const dupTitles = [...titleSeen.entries()].filter(([, n]) => n > 1).map(([x, n]) => `${x}×${n}`);
  return {
    dupTitleCount: dupTitles.length,
    dupTitles: dupTitles.slice(0, 8),
    chapters: nums.length,
    from: nums.length ? Math.min(...nums) : null,
    to: nums.length ? Math.max(...nums) : null,
    dup: dup.slice(0, 20),
    missingCount: missing.length,
    missing: missing.slice(0, 40),
    unnumbered: unnumbered.slice(0, 8),
  };
}

/** 没有 ===CHn=== 时补上（插件切章最稳），并返回清洗统计。 */
/**
 * 盗版站常见毛病：一章的标题连贴两遍，正文跟在第二遍后面。
 * 结构是：  MARK / 标题 / MARK / 同一个标题 / 正文
 * 不修的话 splitChapters 会把第一组当成"只有标题没有正文"的空章丢掉，
 * 于是章数少掉近一半、顺序看着也乱（693 章就是这么来的）。
 */
export function fixHeadingPairs(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i];
    const t1 = (lines[i + 1] || '').trim();
    const m2 = (lines[i + 2] || '').trim();
    const t2 = (lines[i + 3] || '').trim();
    if (MARK.test(cur.trim()) && CH_HEAD.test(t1) && MARK.test(m2) && t2 === t1) {
      out.push(cur, lines[i + 1]);
      i += 3; // 跳过第二个 MARK 与重复的标题行
      continue;
    }
    // 没有 MARK 的情况：两行一模一样的标题，只留一行
    const nxt = (lines[i + 1] || '').trim();
    if (CH_HEAD.test(cur.trim()) && cur.trim().length <= 60 && nxt === cur.trim()) {
      out.push(cur);
      i += 1;
      continue;
    }
    out.push(cur);
  }
  return out;
}

/**
 * 给正文插 ===CHn=== 标记（normalize 与 mergeParts 共用）。
 * 两个坑都要在这里解决：
 *  1) 同一章的标题常被贴两遍（「第238章 xxx」紧接「第238章 XXX」），
 *     以前每行标题都算一章，第一份只有标题没有正文，被当成空章丢掉 → 章数少一截；
 *  2) 标题之间没有任何正文时，不该开新章。
 * 规则：只有"上一章已经有正文"时，下一行标题才开始新的一章。
 */
export function markChapters(lines, headRe) {
  const out = [];
  let n = 0;
  let lastTitle = '';
  const norm = (s) => s.replace(/\s+/g, ' ').toLowerCase();
  for (const line of lines) {
    const s = String(line).trim();
    const isHead = s && s.length <= 60 && headRe.test(s);
    if (isHead) {
      const key = norm(s);
      // 同一章的标题常被贴两遍（大小写都可能不一样），只认第一份
      if (key === lastTitle) continue;
      n += 1;
      lastTitle = key;
      out.push(`===CH${n}===`);
      out.push(line);
      continue;
    }
    out.push(line);
  }
  return out;
}

export function normalize(text) {
  const cleaned = cleanLines(text);
  const { droppedAd, droppedDup } = cleaned;
  const lines = fixHeadingPairs(cleaned.lines);
  const before = analyze(lines);
  let body = lines;
  if (!lines.some((l) => MARK.test(l)) && before.chapters > 0) {
    body = markChapters(lines, CH_HEAD);
  }
  const stats = Object.assign({}, analyze(body), {
    paragraphs: body.filter((l) => !MARK.test(l)).length,
    chars: body.reduce((a, l) => a + (MARK.test(l) ? 0 : l.length), 0),
    droppedAd,
    droppedDup,
    marked: body.some((l) => MARK.test(l)),
  });
  return { text: body.join('\n'), stats };
}

/**
 * 多文件合并（上下册 / 分卷下载）。
 * 关键：每册的章号都从 1 重新数，直接拼起来会"重号"。
 * 这里先丢掉各册原有的 ===CHn===，再按"出现的顺序"统一重编号，
 * 保证合并后的章号从 1 连续到 N（章名原文不动）。
 */
export function mergeParts(texts) {
  const parts = (texts || []).map((x) => String(x || ''));
  const chunks = [];
  let ad = 0; let dup = 0;
  for (const txt of parts) {
    const r = cleanLines(txt);
    ad += r.droppedAd; dup += r.droppedDup;
    chunks.push(fixHeadingPairs(r.lines));
  }
  const flat = chunks.flat().filter((l) => !MARK.test(l));
  const body = markChapters(flat, CH_HEAD);
  const stats = Object.assign({}, analyze(body), {
    paragraphs: body.filter((l) => !MARK.test(l)).length,
    chars: body.reduce((a, l) => a + (MARK.test(l) ? 0 : l.length), 0),
    droppedAd: ad,
    droppedDup: dup,
    marked: true,
    parts: parts.length,
  });
  return { text: body.join('\n'), stats };
}
