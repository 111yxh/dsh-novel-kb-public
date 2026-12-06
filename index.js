/**
 * @local/dsh-novel-kb — 侧边栏小说知识库的宿主半边。
 *
 * 职责：
 *  - 项目仓库：<DSH_HOME>/novel-kb/projects/<id>/
 *      meta.json            项目元数据
 *      corpus/full.txt      导入的原文（合并）
 *      corpus/ch0001.txt…   切好的单章
 *      index/chapters.tsv   章节目录索引
 *      index/dialogue.tsv   台词索引（含归属置信度）
 *      index/scenes.json    场景切片索引
 *      index/stats.json     文体指标
 *      kb/*.md              可编辑的知识库文档
 *  - HTTP 路由 /novel-kb/api/<method>，只服务本机 GUI。
 *  - 一键把知识库"应用"出去：新建会话并代发一段方向明确的提示词。
 *
 * 确定性的事（切章、统计、索引）在这里用代码算；
 * 需要理解与判断的事（人物灵魂、写作规程）留给知识库文档，由 agent 或用户填写。
 */
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDocs } from './kbdocs.js';
import { KBQ_PY, KBQ_VER } from './kbtool.js';
import { decodeText, mergeParts, normalize, cn2int } from './clean.js';
import {
  buildPlan,
  buildBrief,
  buildStartPrompt,
  planFilePath,
  briefPath,
  checkScriptPath,
  CHECK_CARDS_PY,
  cardTemplate,
} from './deepread.js';
import { createWorker } from './worker.js';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';

const execFileP = promisify(execFile);

export const name = 'dsh-novel-kb';
export const inject = ['webServer'];

/** 浏览器半边最近的自检上报（页面刷新后重新累积）。 */
let lastClientReport = [];

const ROUTE_PREFIX = '/novel-kb';

// “应用知识库”默认把新会话开在这个工作区（用户自己的写作工作区）；
// 可用 cordis.patch.yml 的 config.workspacePath 或界面上的输入框改。
const DEFAULT_WORKSPACE = '';  // 留空：用 config / 环境变量 / 当前目录，不把某个人的路径写死
let configuredWorkspace = '';

/* 写作工作区记在用户目录，重启后不用重填；也可用 DSH_NOVEL_KB_WORKSPACE 覆盖。 */
const WORKSPACE_MEMO = path.join(homedir(), '.dsh-novel-kb.json');
function rememberWorkspace(value) {
  configuredWorkspace = value;
  try {
    writeFileSync(WORKSPACE_MEMO, JSON.stringify({ workspace: value }, null, 2), 'utf8');
  } catch {
    /* 用户目录不可写就算了，功能不受影响 */
  }
}
function recalledWorkspace() {
  try {
    const raw = JSON.parse(readFileSync(WORKSPACE_MEMO, 'utf8'));
    return typeof raw.workspace === 'string' ? raw.workspace.trim() : '';
  } catch {
    return '';
  }
}

function resolveWorkspace(explicit) {
  const tries = [explicit, configuredWorkspace, process.env.DSH_NOVEL_KB_WORKSPACE, recalledWorkspace(), DEFAULT_WORKSPACE, process.cwd()];
  for (const candidate of tries) {
    const value = typeof candidate === 'string' ? candidate.trim() : '';
    if (!value) continue;
    try {
      if (statSync(value).isDirectory()) return value;
    } catch {
      /* 不存在就试下一个 */
    }
  }
  return homedir();
}

/**
 * 知识库不往 ~/.dsh 里丢，全部落在写作工作区内：
 *   <workspace>/小说知识库/projects/<id>/   语料 + 索引 + 七份文档
 *   <workspace>/续写稿/<书名>/              skill 产出的正文、大纲、改写稿
 * 需要换位置就设 DSH_NOVEL_KB_DIR。
 */
function kbRoot() {
  const explicit = process.env.DSH_NOVEL_KB_DIR;
  if (explicit && explicit.trim()) return explicit.trim();
  return path.join(resolveWorkspace(), '小说知识库');
}

function projectsRoot() {
  return path.join(kbRoot(), 'projects');
}

function sanitizeDirName(name) {
  const raw = String(name || '').trim().replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '');
  return raw || '未命名作品';
}

function draftsDir(title) {
  return path.join(resolveWorkspace(), '续写稿', sanitizeDirName(title));
}

/* ------------------------------------------------------- 交稿体检 */

// 工具目录：<工作区>/.dsh/tools（continuity.py / deai_report.py / diff_learn.py）
function toolsDir() {
  return path.join(resolveWorkspace(), '.dsh', 'tools');
}

// 人味语料库（第三方，MIT）：不随本项目分发，点了才从上游拉一份。
const CORPUS_RAW = 'https://raw.githubusercontent.com/MAXCUK/renwei/main/skills/renwei-deai/data/rules.json';

// 下载器：先直连，不通就走代理（环境变量优先，再试本机常见端口）。
// 不依赖第三方包：CONNECT 隧道 + tls 自己手写。
function proxyCandidates() {
  const out = [];
  for (const k of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
    const v = process.env[k];
    if (v && !out.includes(v)) out.push(v);
  }
  for (const v of ['http://127.0.0.1:7890', 'http://127.0.0.1:10809', 'http://127.0.0.1:1080']) {
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

function dechunk(body) {
  if (!/^[0-9a-fA-F]+\r\n/.test(body)) return body;
  let out = '';
  let i = 0;
  while (i < body.length) {
    const j = body.indexOf('\r\n', i);
    if (j < 0) break;
    const n = parseInt(body.slice(i, j), 16);
    if (!n) break;
    out += body.slice(j + 2, j + 2 + n);
    i = j + 2 + n + 2;
  }
  return out || body;
}

function fetchViaProxy(url, proxy, timeout = 20000) {
  return new Promise((resolve, reject) => {
    let target;
    let p;
    try { target = new URL(url); p = new URL(proxy); } catch { reject(new Error('代理地址不合法')); return; }
    const port = Number(target.port || 443);
    const headers = {};
    if (p.username) {
      headers['proxy-authorization'] = 'Basic ' + Buffer.from(decodeURIComponent(p.username) + ':' + decodeURIComponent(p.password)).toString('base64');
    }
    const creq = http.request({
      host: p.hostname, port: Number(p.port || 80), method: 'CONNECT',
      path: target.hostname + ':' + port, headers,
    });
    creq.setTimeout(timeout, () => creq.destroy(new Error('代理连接超时')));
    creq.on('connect', (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); reject(new Error('代理拒绝 CONNECT ' + res.statusCode)); return; }
      const s = tls.connect({ socket, servername: target.hostname }, () => {
        s.write('GET ' + target.pathname + target.search + ' HTTP/1.1\r\n'
          + 'Host: ' + target.hostname + '\r\n'
          + 'User-Agent: dsh-novel-kb\r\n'
          + 'Accept-Encoding: identity\r\n'
          + 'Connection: close\r\n\r\n');
      });
      let raw = '';
      s.setEncoding('utf8');
      s.on('data', (c) => { raw += c; });
      s.on('end', () => {
        const i = raw.indexOf('\r\n\r\n');
        const head = i >= 0 ? raw.slice(0, i) : '';
        let body = i >= 0 ? raw.slice(i + 4) : raw;
        const m = head.match(/^HTTP\/1\.[01] (\d{3})/);
        if (!m || m[1] !== '200') { reject(new Error('HTTP ' + (m ? m[1] : '?'))); return; }
        if (/transfer-encoding:\s*chunked/i.test(head)) body = dechunk(body);
        resolve(body);
      });
      s.on('error', reject);
    });
    creq.on('error', reject);
    creq.end();
  });
}

async function fetchText(url, timeout = 20000) {
  try {
    return await new Promise((resolve, reject) => {
      const req = https.get(url, { headers: { 'user-agent': 'dsh-novel-kb', 'accept-encoding': 'identity' } }, (res) => {
        if (res.statusCode !== 200) { res.resume(); reject(new Error('HTTP ' + res.statusCode)); return; }
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { buf += c; });
        res.on('end', () => resolve(buf));
      });
      req.setTimeout(timeout, () => req.destroy(new Error('下载超时')));
      req.on('error', reject);
    });
  } catch (e) {
    const errs = [String((e && e.message) || e)];
    for (const proxy of proxyCandidates()) {
      try {
        return await fetchViaProxy(url, proxy, timeout);
      } catch (e2) {
        errs.push(proxy + ' → ' + String((e2 && e2.message) || e2));
      }
    }
    throw new ApiError('bad-gateway', '下载失败：' + errs.join(' ｜ '));
  }
}

async function installCorpus() {
  const dir = path.join(toolsDir(), 'renwei', 'data');
  const file = path.join(dir, 'rules.json');
  const body = await fetchText(CORPUS_RAW);
  let rules = 0;
  try {
    const data = JSON.parse(body);
    rules = Array.isArray(data) ? data.length
      : (data && Array.isArray(data.rules) ? data.rules.length : Object.keys(data || {}).length);
  } catch {
    throw new ApiError('bad-gateway', '下载到的不是合法 JSON，可能被代理页面拦截');
  }
  await mkdir(dir, { recursive: true });
  await writeFile(file, body, 'utf8');
  // 顺带把上游许可证也存下来（MIT 要求保留版权声明）；拿不到也不影响使用。
  let license = '';
  try {
    const lic = await fetchText(CORPUS_RAW.replace(/\/skills\/.*$/, '/LICENSE'), 8000);
    if (lic && lic.length > 20) {
      await writeFile(path.join(toolsDir(), 'renwei', 'LICENSE'), lic, 'utf8');
      license = 'LICENSE';
    }
  } catch {
    license = '';
  }
  return { file, bytes: body.length, rules, source: CORPUS_RAW, license };
}

// 找一个能跑的 python：优先 py 启动器（Windows 上最稳），其次 python3 / python。
async function pyExe() {
  const cands = ['py', 'python3', 'python'];
  for (const c of cands) {
    try {
      await execFileP(c, ['-c', 'print(1)'], { timeout: 8000, windowsHide: true });
      return c;
    } catch { /* 试下一个 */ }
  }
  return null;
}

async function runPy(script, args, timeout = 120000) {
  const py = await pyExe();
  if (!py) return { ok: false, text: '这台机器上找不到能用的 python（试过 py / python3 / python）' };
  const full = path.join(toolsDir(), script);
  if (!existsSync(full)) return { ok: false, text: '缺少工具：' + full };
  try {
    const real = py === 'py' ? ['-3', full] : [full];
    const { stdout, stderr } = await execFileP(py, real.concat(args), {
      timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    return { ok: true, text: (stdout || '') + (stderr ? '\n[stderr]\n' + stderr : '') };
  } catch (e) {
    return {
      ok: false,
      text: (e && (e.stdout || '')) + (e && e.stderr ? '\n[stderr]\n' + e.stderr : '') || String(e && e.message || e),
    };
  }
}

// 体检一份稿子：接力（接续锚/债/专名）+ 人味（超限几条）。不写文件、不改稿。
/** 体检结果落盘：index/inspect.json（localStorage 只是缓存，重进插件靠它） */
// ---- 工具自愈：换了新书、换了新工作区，都不该再手动 dump 一遍 ----
function assetsDir() {
  return path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets');
}

async function ensureKbq(dir) {
  const p = path.join(dir, 'index', 'kbq.py');
  try {
    const cur = await readFile(p, 'utf8');
    if (cur.indexOf('kbq-ver: ' + KBQ_VER) >= 0) return { updated: false };
  } catch {
    // 没有就写
  }
  await mkdir(path.join(dir, 'index'), { recursive: true });
  // 新工作区第一次导入时，把体检/去味这套工具和全局 17 一起铺好
  await ensureAssets();
  await writeFile(p, KBQ_PY, 'utf8');
  return { updated: true };
}

async function ensureAssets() {
  const ws = resolveWorkspace();
  const out = { tools: [], common: [] };
  const sdir = path.join(ws, '.dsh', 'tools');
  const cdir = path.join(ws, '.dsh', 'common');
  await mkdir(sdir, { recursive: true });
  await mkdir(cdir, { recursive: true });
  const tsrc = path.join(assetsDir(), 'tools');
  if (existsSync(tsrc)) {
    for (const name of readdirSync(tsrc)) {
      if (!name.endsWith('.py') && !name.endsWith('.mjs')) continue;
      const dst = path.join(sdir, name);
      if (!existsSync(dst)) {
        await writeFile(dst, await readFile(path.join(tsrc, name), 'utf8'), 'utf8');
        out.tools.push(name);
      }
    }
  }
  const csrc = path.join(assetsDir(), 'common', '17-我的改法.md');
  const cdst = path.join(cdir, '17-我的改法.md');
  if (existsSync(csrc) && !existsSync(cdst)) {
    await writeFile(cdst, await readFile(csrc, 'utf8'), 'utf8');
    out.common.push('17-我的改法.md');
  }
  // 技能：插件里那份是源头，工作区 .dsh/skills 里的是运行副本。
  // 会话被限制在工作区（workspace-write）时，agent 自己写不进 D:，只能由宿主进程来同步。
  out.skills = [];
  const srcSkills = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills');
  const dstSkills = path.join(ws, '.dsh', 'skills');
  if (existsSync(srcSkills)) {
    for (const name of readdirSync(srcSkills)) {
      const a = path.join(srcSkills, name, 'SKILL.md');
      if (!existsSync(a)) continue;
      const md = await readFile(a, 'utf8');
      const dst = path.join(dstSkills, name, 'SKILL.md');
      let cur = null;
      try { cur = await readFile(dst, 'utf8'); } catch { cur = null; }
      if (cur === md) continue;
      await mkdir(path.dirname(dst), { recursive: true });
      await writeFile(dst, md, 'utf8');
      out.skills.push(name);
    }
  }
  return out;
}

async function envCheck() {
  const cdir = path.join(toolsDir(), 'renwei', 'data', 'rules.json');
  const corpus = { file: cdir, exists: existsSync(cdir), bytes: existsSync(cdir) ? statSync(cdir).size : 0 };
  const ws = resolveWorkspace();
  const sdir = path.join(ws, '.dsh', 'tools');
  const tsrc = path.join(assetsDir(), 'tools');
  const tools = [];
  if (existsSync(tsrc)) {
    for (const name of readdirSync(tsrc)) {
      if (!name.endsWith('.py') && !name.endsWith('.mjs')) continue;
      const src = await readFile(path.join(tsrc, name), 'utf8');
      let cur = null;
      try { cur = await readFile(path.join(sdir, name), 'utf8'); } catch { /* 没有 */ }
      tools.push({ name, exists: !!cur, same: cur === src, chars: cur ? cur.length : 0, assetChars: src.length });
    }
  }
  const c17 = path.join(ws, '.dsh', 'common', '17-我的改法.md');
  let c17chars = 0;
  try { c17chars = (await readFile(c17, 'utf8')).length; } catch { /* 没有 */ }
  const projects = [];
  const root = projectsRoot();
  for (const name of (existsSync(root) ? readdirSync(root) : [])) {
    const d = path.join(root, name);
    if (!existsSync(path.join(d, 'meta.json'))) continue;
    let ver = 'missing';
    try {
      const code = await readFile(path.join(d, 'index', 'kbq.py'), 'utf8');
      const m = code.match(/kbq-ver:\s*([0-9][0-9.\-]*)/);
      ver = m ? m[1] : 'no-ver';
    } catch { /* 没有 */ }
    projects.push({ id: name, kbq: ver, stale: ver !== KBQ_VER });
  }
  return { workspace: ws, want: KBQ_VER, tools, global17: { chars: c17chars, ok: c17chars > 100 }, projects,
    corpus,
  };
}

async function envFix({ forceTools } = {}) {
  const ws = resolveWorkspace();
  const sdir = path.join(ws, '.dsh', 'tools');
  await mkdir(sdir, { recursive: true });
  const tsrc = path.join(assetsDir(), 'tools');
  const wrote = [];
  if (existsSync(tsrc)) {
    for (const name of readdirSync(tsrc)) {
      if (!name.endsWith('.py') && !name.endsWith('.mjs')) continue;
      const dst = path.join(sdir, name);
      if (forceTools || !existsSync(dst)) {
        await writeFile(dst, await readFile(path.join(tsrc, name), 'utf8'), 'utf8');
        wrote.push(name);
      }
    }
  }
  const assets = await ensureAssets();
  const kbq = [];
  const root = projectsRoot();
  for (const name of (existsSync(root) ? readdirSync(root) : [])) {
    const d = path.join(root, name);
    if (!existsSync(path.join(d, 'meta.json'))) continue;
    const r = await ensureKbq(d);
    if (r.updated) kbq.push(name);
  }
  return { tools: wrote, assets, kbq };
}


/** 变更日志对不上：kb 里的文档比 _changes.md 新，说明有人改了文档但没记账 */
async function kbDrift(id) {
  const dir = path.join(projectDir(id), 'kb');
  const c = path.join(dir, '_changes.md');
  let ctime = 0;
  try { ctime = (await stat(c)).mtimeMs; } catch { return { files: [], changesAt: 0 }; }
  const out = [];
  for (const name of (existsSync(dir) ? readdirSync(dir) : [])) {
    if (!name.endsWith('.md') || name.startsWith('_')) continue;
    const mt = (await stat(path.join(dir, name))).mtimeMs;
    if (mt > ctime + 1000) out.push({ name: name.replace(/\.md$/, ''), at: new Date(mt).toISOString() });
  }
  return { files: out, changesAt: ctime };
}

async function readInspectMap(id) {
  try {
    const p = path.join(projectDir(id), 'index', 'inspect.json');
    return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8') || '{}') : {};
  } catch (error) { return {}; }
}

/** 把某一章「记成 X 档」：检查器以后按这个档位判它，并在变更日志里留痕。 */
// 「作者改法」是全局文件：不分书，所有作品共用。放在工作区 .dsh/common/ 下。
function global17Path() {
  return path.join(path.dirname(kbRoot()), '.dsh', 'common', '17-我的改法.md');
}

const R17_BLOCK = /```rules17\n([\s\S]*?)```/;

function rules17Parse(text) {
  const m = R17_BLOCK.exec(String(text || ''));
  if (!m) return { rules: [], disabled: 0 };
  const rules = [];
  for (const raw of m[1].split('\n')) {
    const s = raw.trim();
    if (!s || s.indexOf(' :: ') < 0) continue;
    const off = s.startsWith('#');
    const core = off ? s.replace(/^#+\s*/, '') : s;
    const [head, pat] = core.split(' :: ');
    const parts = head.trim().split(' ');
    const no = parts[0];
    const name = parts.slice(1).join(' ') || ('第 ' + no + ' 条');
    if (!/^[0-9]{1,2}$/.test(no)) continue;
    rules.push({ no, name, pattern: (pat || '').trim(), on: !off });
  }
  return { rules, disabled: rules.filter((r) => !r.on).length };
}

async function rules17List() {
  const r = await global17Read();
  const { rules, disabled } = rules17Parse(r.text);
  return { path: r.path, rules, disabled, total: rules.length, enabled: rules.length - disabled };
}

async function rules17Toggle({ no, on }) {
  const p = global17Path();
  const r = await global17Read();
  const m = R17_BLOCK.exec(r.text || '');
  if (!m) throw new ApiError('not-found', '17 号里还没有 rules17 代码块');
  const want = String(no).padStart(2, '0');
  const out = m[1].split('\n').map((raw) => {
    const s = raw.trim();
    const core = s.replace(/^#+\s*/, '');
    const head = core.split(' :: ')[0] || '';
    const num = head.trim().split(' ')[0];
    if (num !== want && num !== String(no)) return raw;
    const body = core;
    return on ? body : '# ' + body;
  });
  const text = r.text.slice(0, m.index) + '```rules17\n' + out.join('\n') + '\n```' + r.text.slice(m.index + m[0].length);
  await writeFile(p, text, 'utf8');
  return await rules17List();
}

async function global17Read() {
  const p = global17Path();
  try {
    const text = await readFile(p, 'utf8');
    return { path: p, text, chars: text.length };
  } catch {
    return { path: p, text: '', chars: 0, missing: true };
  }
}

async function global17Save({ text }) {
  const p = global17Path();
  await mkdir(path.dirname(p), { recursive: true });
  const body = String(text == null ? '' : text);
  await writeFile(p, body, 'utf8');
  return { path: p, chars: body.length };
}

/** 变更日志里那些「章已经删了」的条目：核对 + 可选清掉。 */
async function pruneChanges({ id, apply }) {
  const meta = await loadMeta(id);
  const dir = meta.outputDir || draftsDir(meta.title);
  let files = [];
  try {
    files = readdirSync(dir).filter((f) => /^ch[0-9]{3,4}.*\.md$/.test(f) && !/\.(orig|p[0-9])\.md$/.test(f));
  } catch (error) { files = []; }
  const have = {};
  for (const f of files) {
    const m = f.match(/^ch0*([0-9]{1,4})/);
    if (m) have[String(Number(m[1]))] = true;
  }
  const p = path.join(projectDir(id), 'kb', '_changes.md');
  const text = existsSync(p) ? await readFile(p, 'utf8') : '';
  if (!text) return { ok: true, stale: [], removed: 0, text: '' };
  const lines = text.split('\n');
  const stale = [];
  const kept = [];
  for (const ln of lines) {
    const trim = ln.trim();
    // 只看「条目」：表格行以 | 开头，普通条目以 - 开头；表头与分隔行不动
    const isRow = trim.startsWith('|');
    const isItem = trim.startsWith('-');
    if (!isRow && !isItem) { kept.push(ln); continue; }
    if (/^\|[\s-]+\|/.test(trim)) { kept.push(ln); continue; }
    const firstCell = isRow ? (trim.split('|')[1] || '') : trim;
    // 「953–957 大纲」这种是计划，不是已写章节，一律保留
    if (firstCell.indexOf('大纲') >= 0) { kept.push(ln); continue; }
    const nums = (firstCell.match(/(?<![0-9])[0-9]{1,4}(?![0-9])/g) || []).map((x) => String(Number(x)));
    if (!nums.length) { kept.push(ln); continue; }
    const alive = nums.some((n) => have[n]);
    if (alive) { kept.push(ln); continue; }
    stale.push('ch' + nums[0]);
  }
  const uniq = Array.from(new Set(stale));
  if (apply && uniq.length) {
    await writeFile(p, kept.join('\n'), 'utf8');
  }
  return { ok: true, stale: uniq, removed: apply ? uniq.length : 0, text: apply ? kept.join('\n') : text };
}

async function inspectDraft({ id, file, name, only }) {
  const meta = await loadMeta(id);
  const out = draftsRoot(meta);
  let target = file ? path.join(out, file) : '';
  if (!target) {
    const files = existsSync(out)
      ? readdirSync(out).filter((f) => /^ch[0-9]{3,4}.*\.md$/.test(f) && !/\.(orig|p[0-9])\.md$/.test(f))
      : [];
    files.sort();
    if (!files.length) {
      return { ok: false, error: '成稿目录里还没有章节：' + out, draft: '', sections: [] };
    }
    target = path.join(out, files[files.length - 1]);
  }
  if (!existsSync(target)) return { ok: false, error: '找不到这个文件：' + target, draft: '', sections: [] };

  const [cont, deai] = await Promise.all([
    runPy('continuity.py', ['check', target, '--project', id]),
    runPy('deai_report.py', [target]),
  ]);
  // 只跑人味文档（面板「人味报告」按钮），不触发接力检查
  if (only === 'deai') {
    const deaiOnly = await runPy('deai_report.py', [target]);
    return {
      draft: path.basename(target), verdict: null, level: null,
      sections: [{ title: '人味报告（deai_report.py）', ok: deaiOnly.ok,
        text: String(deaiOnly.text || '').trim() || '（没有输出）' }],
    };
  }
  // 两句判词：能一眼看出过没过
  const t = cont.text + '\n' + deai.text;
  const verdict = [];
  verdict.push(/《接上了》/.test(t) ? '接力：接上了' : /《偏弱》/.test(t) ? '接力：偏弱（上一章的落点没接住）' : /《断链》/.test(t) ? '接力：断链（开头与上一章无关）' : '接力：没判出来');
  verdict.push(/超本书上限 0 条 · 超人类对照 0 条/.test(t)
    ? '人味：过了（两栏都空）'
    : /超本书上限 0 条/.test(t) ? '人味：只超人类对照（可改可不改）' : '人味：有超限条目，看下面两栏');
  const unknown = (name || meta.leads && meta.leads.girl || '') && /新专名：查了 [0-9]+ 个高频串，原文里没有的 0 个/.test(t);
  if (!unknown) verdict.push('专名：注意看「新专名」那行有没有报名字');
  let files = [];
  try {
    files = readdirSync(out)
      .filter((f) => /^ch[0-9]{3,4}.*\.md$/.test(f) && !/\.(orig|p[0-9])\.md$/.test(f) && !/\.check\.json$/.test(f))
      .sort();
  } catch { files = []; }
  const result = { ok: true, draft: path.basename(target), sections, verdict, level };
  try {
    const p = path.join(projectDir(id), 'index', 'inspect.json');
    await mkdir(path.dirname(p), { recursive: true });
    const oldMap = await readInspectMap(id);
    oldMap[path.basename(target)] = {
      at: Date.now(), verdict,
      level: level && level.ok ? { level: level.level, bad: (level.violations || []).length } : null,
    };
    await writeFile(p, JSON.stringify(oldMap, null, 2), 'utf8');
  } catch (error) { /* 存不下不影响返回 */ }
  return result;
}

/* 项目专用规程：写进 <工作区>/.dsh/skills。
   这正是 dsh-skill-filesystem 的 project-dsh 根（rank 100）：cwd 在这个工作区的
   会话能像普通技能一样看到并按名字触发；别的项目看不到，天然隔离。 */
function skillsRoot() {
  return path.join(resolveWorkspace(), '.dsh', 'skills');
}

function skillFile(name) {
  return path.join(skillsRoot(), name, 'SKILL.md');
}

// 精读成本估算：中文按 1 token ≈ 1.5 字；一张卡（含金句逐字）约 350 output token。
// 单价**不再写死**：从 meta.prices 读（{inHit, inMiss, out}，元/百万 token）。
// 没有配置就只报 token 数、不报金额——宁可说不出钱，也不拿旧模型的价糊弄人。
const PRICE_DEFAULT = null;

// 错峰时段：北京时间每天 00:30–08:30（DeepSeek-V3 打 5 折，R1 2.5 折）。
// 面板里存两套价：prices=高峰价，pricesOff=空闲价；没填空闲价就按高峰价的一半算。
const OFF_PEAK_WINDOW = { from: '00:30', to: '08:30' };

function minutesOf(hhmm, fallback) {
  const m = /^([0-9]{1,2}):([0-9]{2})$/.exec(String(hhmm || '').trim());
  if (!m) return fallback;
  const h = Number(m[1]); const mi = Number(m[2]);
  if (!isFinite(h) || !isFinite(mi) || h > 24 || mi > 59) return fallback;
  return h * 60 + mi;
}

// 现在是不是错峰（空闲）时段。用本机时钟，用户在中国就自动对得上。
function isOffPeakNow(meta, when = new Date()) {
  const w = (meta && meta.offPeak) || OFF_PEAK_WINDOW;
  const a = minutesOf(w.from, 30);
  const b = minutesOf(w.to, 510);
  const m = when.getHours() * 60 + when.getMinutes();
  return a <= b ? (m >= a && m < b) : (m >= a || m < b);
}

function priceNow(meta) {
  const p = pricesOf(meta);
  const off = isOffPeakNow(meta);
  return { set: off ? p.off : p.peak, peak: !off, prices: p };
}

function pricesOf(meta) {
  const p = meta && meta.prices;
  if (!p) return PRICE_DEFAULT;
  const num = (v) => (typeof v === 'number' && isFinite(v) && v >= 0 ? v : null);
  const inHit = num(p.inHit);
  const inMiss = num(p.inMiss);
  const out = num(p.out);
  if (inHit === null || inMiss === null || out === null) return PRICE_DEFAULT;
  const peak = { inHit, inMiss, out };
  const o = (meta && meta.pricesOff) || {};
  const half = (v) => Math.round(v * 5) / 10;
  const off = {
    inHit: typeof o.inHit === 'number' && o.inHit >= 0 ? o.inHit : half(inHit),
    inMiss: typeof o.inMiss === 'number' && o.inMiss >= 0 ? o.inMiss : half(inMiss),
    out: typeof o.out === 'number' && o.out >= 0 ? o.out : half(out),
  };
  const window = (meta && meta.offPeak) || OFF_PEAK_WINDOW;
  return { peak, off, window };
}

/**
 * 全书精读的钱怎么估。
 * 真实账单由两块组成：① 每批都要重发一次系统指令（输入，按字数×实测密度）；
 * ② 每次调用都会先想一大段再写卡片——思维链按 output 计费，而且它是大头。
 * 所以有校准数据（meta.calib）就用实测，没有就按保守系数，并把"未校准"传给面板。
 */
function estimateCost(chars, chapters, prices, calib) {
  const perCallOut = calib ? Number(calib.thinkTokens || 0) + 350 : 1200;
  const calls = Math.ceil(Number(chapters || 0) / 2) + 8; // 每 2 章一次调用 + 写库那几次
  const inputTokens = Math.round(Number(chars || 0) * (calib ? Number(calib.inTokPerChar || 0.67) : 1 / 1.5));
  const outputTokens = Math.round(calls * perCallOut);
  // prices 可能是 {peak,off,window}（新）也可能还是扁平三格（旧），两种都认
  const p = (prices && prices.peak) ? (isOffPeakNow(null) ? prices.off : prices.peak) : (prices || PRICE_DEFAULT);
  if (!p) {
    return { chars, chapters, inputTokens, outputTokens, priceLow: null, priceHigh: null, priced: false };
  }
  const out = (outputTokens / 1e6) * p.out;
  const hi = (inputTokens / 1e6) * p.inMiss + out;
  const lo = (inputTokens / 1e6) * p.inHit + out;
  return {
    chars,
    chapters,
    inputTokens,
    outputTokens,
    priceLow: Math.round(lo * 100) / 100,
    priceHigh: Math.round(hi * 100) / 100,
    priced: true,
    calibrated: !!calib,
    calls,
  };
}


const KB_DOCS = [
  ['00-入口', '入口与目录'],
  ['01-世界与主线', '世界设定·主线·时间线'],
  ['02-男主角', '男主角：经历线·语言·称呼·先例门槛'],
  ['03-女主角', '女主角：经历线·语言·称呼·先例门槛'],
  ['04-群像', '配角与关系网'],
  ['05-感情线', '感情线节拍表'],
  ['06-文体基线', '文体指标与标点硬规则'],
  ['07-写作规程', '动笔流程与门禁'],
  ['09-成长与阶段', '成长档位与情感阶段（门槛，不是禁令）'],
  ['10-能力与常识', '能力可用性 + 世界常识'],
  ['11-描写示范', '原文三档原句示范（写描写时照节奏）'],
  ['13-默认值体检', '这个世界平时怎么运转：26 类证据与薄格，写场景前先看'],
  ['14-女主角外貌', '她的脸、身段、衣着、妆造：A 不该乱变（可带版本）/ B 写法口径 / C 完全自由层'],
  ['15-物件与日常', '物件编年史 / 时间与季节 / 没说出口的话：一章至少一个可复述的具体物件'],
  ['16-人味基线', '人味基线（两本书量出来的频率表，改稿时对照）'],
  ['18-伏笔与债', '伏笔台账：埋了什么、打算哪章收、账龄多少'],
    ['_changes', '续写产生的变更（人物状态/能力/新角色/世界/关系），逐条带章号，等你确认'],
];

/* ------------------------------------------------------------------ 基础 */

function slugify(input) {
  const base = String(input || '').trim() || 'project';
  return base
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'project';
}

async function ensureDir(dir) {
  await mkdir(dir, { recursive: true });
  return dir;
}

async function writeJson(file, data) {
  await writeFile(file, JSON.stringify(data, null, 2), 'utf8');
  return true;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeText(file, text) {
  await ensureDir(path.dirname(file));
  await writeFile(file, text, 'utf8');
}

function projectDir(id) {
  const raw = String(id ?? '').trim();
  // 只挡目录穿越：项目 id 由导入时生成，可能含中文（如「人如妖，亦神-k4e7」），不能按 ASCII 白名单过滤，
  // 否则 id 会被改写成另一个目录名，导致 meta 读不到、删除删不动。
  if (!raw || raw === '.' || raw === '..' || /[\\/\0]/.test(raw)) {
    throw new ApiError('bad-request', '缺少或非法项目 id');
  }
  return path.join(projectsRoot(), raw);
}

async function loadMeta(id) {
  const dir = projectDir(id);
  const meta = await readJson(path.join(dir, 'meta.json'), null);
  if (!meta) throw new ApiError('not-found', `项目不存在：${id}`, 404);
  return meta;
}

class ApiError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/* -------------------------------------------------------------- 切章/统计 */

const CHAPTER_MARK = /^(?:===CH\d+===|第[0-9０-９一二三四五六七八九十百千零两]{1,8}[章回节].{0,40})$/;

/**
 * 按「第 N 章」的号排序。
 * 盗版站经常把后半本贴在文件开头（501–710 在前、1–500 在后），直着读就是乱序。
 * 只有当绝大多数标题都能解析出号时才重排，否则保持原顺序（免得把无编号的散文集打乱）。
 */
function sortByChapterNo(list) {
  const numOf = (title) => {
    const m = /第\s*([0-9]+|[一二三四五六七八九十百千零两]{1,8})\s*[章回节]/.exec(String(title || ''));
    if (!m) return null;
    const seen = /^[0-9]+$/.test(m[1]) ? Number(m[1]) : cn2int(m[1]);
    return Number.isFinite(seen) && seen > 0 ? seen : null;
  };
  const nums = list.map((c) => numOf(c.title));
  const parsed = nums.filter((n) => n !== null).length;
  if (parsed < list.length * 0.8) return list;
  const idx = list.map((c, i) => i);
  idx.sort((a, b) => {
    const na = nums[a]; const nb = nums[b];
    if (na === null && nb === null) return a - b;
    if (na === null) return 1;
    if (nb === null) return -1;
    return na === nb ? a - b : na - nb;
  });
  // 同一个章号出现多次（盗版站目录 + 正文各来一遍），只留正文最长的那一份
  const best = new Map();
  for (const i of idx) {
    const n = nums[i];
    if (n === null) continue;
    const cur = best.get(n);
    // 章名更长的那份更像真章节（「第1章 引子 穿越的唐家三少」胜过「第一章，求月票。」），
    // 章名一样长再比正文长度，避免正文比目录更"长"就选错。
    const scoreA = (list[i].title || '').length * 1000 + (list[i].body || '').length;
    const scoreB = cur === undefined ? -1 : (list[cur].title || '').length * 1000 + (list[cur].body || '').length;
    if (cur === undefined || scoreA > scoreB) best.set(n, i);
  }
  const drop = new Set();
  for (const i of idx) {
    const n = nums[i];
    if (n === null) continue;
    if (best.get(n) !== i) drop.add(i);
  }
  const kept = idx.filter((i) => !drop.has(i));
  const reordered = kept.some((v, k) => v !== k) || drop.size > 0;
  const out = kept.map((i) => list[i]);
  out.droppedDupChapters = drop.size;
  out.reordered = reordered;
  out.chapterNos = nums;
  return out;
}

function splitChapters(text) {
  const lines = text.split(/\r?\n/);
  // 关键：已经有 ===CHn=== 时，只认它，别把紧随其后的「第N章 xxx」也当成分章点。
  // 否则一章会被拆成两半（第一半只有标题、第二半才有正文），章数平白少一半。
  const onlyMark = /^===CH\d+===$/;
  const hasMark = lines.some((l) => onlyMark.test(l.trim()));
  const matcher = hasMark ? onlyMark : CHAPTER_MARK;
  const marks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const t = lines[i].trim();
    if (t && t.length <= 60 && matcher.test(t)) marks.push({ line: i, title: t });
  }
  // 已经有 ===CHn=== 就一定按它切（乃至只有 2 章的测试书）；
  // 没有 mark 时才要求至少 3 个标题，避免把散文集的一两行误当章名。
  if (hasMark || marks.length >= 3) {
    const out = [];
    for (let k = 0; k < marks.length; k += 1) {
      const start = marks[k].line + 1;
      const end = k + 1 < marks.length ? marks[k + 1].line : lines.length;
      let chunk = lines.slice(start, end);
      // 标记行之后的第一行常常是「【第一卷：初见诡异】第一章 待宰羔羊」
      let volume = '';
      let realTitle = '';
      for (let j = 0; j < chunk.length; j += 1) {
        const t = chunk[j].trim();
        if (!t) continue;
        const m = /^【([^】]{1,24})】\s*(.{1,40})$/.exec(t);
        if (m) {
          volume = m[1].trim();
          realTitle = m[2].trim();
          chunk = chunk.slice(j + 1);
        } else if (!realTitle && /^第[0-9０-９一二三四五六七八九十百千零两]{1,8}[章回节]/.test(t)) {
          // ===CHn=== 后面的第一行就是这一章的标题，用它当章名并从正文里去掉
          realTitle = t.slice(0, 60);
          chunk = chunk.slice(j + 1);
        }
        break;
      }
      const body = chunk.join('\n').trim();
      const fallback = marks[k].title.replace(/^===CH\d+===$/, `第${k + 1}章`);
      if (body) out.push({ title: realTitle || fallback, volume, body });
    }
    if (!out.length) return [{ title: '正文', body: text.trim() }];
    return sortByChapterNo(out);
  }
  // 没有章节标记：按空行聚合到约 2000 字一段
  const paras = text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
  const out = [];
  let buf = [];
  let size = 0;
  for (const p of paras) {
    buf.push(p);
    size += p.length;
    if (size >= 2000) {
      out.push({ title: `第${out.length + 1}段`, body: buf.join('\n\n') });
      buf = [];
      size = 0;
    }
  }
  if (buf.length) out.push({ title: `第${out.length + 1}段`, body: buf.join('\n\n') });
  return out.length ? out : [{ title: '正文', body: text.trim() }];
}

function paragraphsOf(text) {
  return text.split(/\n+/).map((s) => s.replace(/^[\s　]+|[\s　]+$/g, '')).filter(Boolean);
}

// 兼容直角引号：原作与多数 txt 用 “”，但手抄稿、繁体源常用 「」『』。
const DIALOGUE = /[“「『]([^”」』\n]{1,160})[”」』]/g;

// 与 fq/check_style.py 完全同口径：无引号、无第一/第三人称代词、长度≥8
// （口径一致才能拿插件算出来的数字去对照 书库/06-文体基线.md 的基线）
function isSceneParagraph(p) {
  if (!p) return false;
  if (/[“「『]/.test(p)) return false;
  if (/[我你他她它]/.test(p)) return false;
  return p.length >= 8;
}

// 纯对话段：整段就是一句引号台词（作者常把台词写成“人名：……”剧本式，那种不算纯对话）
function isPureDialogueParagraph(p) {
  if (p.length <= 1) return false;
  const pair = p.charAt(0) + p.charAt(p.length - 1);
  return pair === '“”' || pair === '「」' || pair === '『』';
}

function statsOf(text, names) {
  const paras = paragraphsOf(text);
  const chars = text.replace(/\s/g, '').length || 1;
  let parChars = 0;
  let oneSentence = 0;
  let dialogueParas = 0;
  let sceneParas = 0;
  let halfEll = 0;
  let fullEll = 0;
  for (const p of paras) {
    parChars += p.length;
    const trimmed = p.replace(/[。！？!?]+$/, '');
    if (!/[。！？!?]/.test(trimmed)) oneSentence += 1;
    if (isPureDialogueParagraph(p)) dialogueParas += 1;
    if (isSceneParagraph(p)) sceneParas += 1;
    halfEll += (p.match(/\.\.\./g) || []).length;
    fullEll += (p.match(/……/g) || []).length;
  }
  const n = paras.length || 1;
  return {
    字数: chars,
    段数: paras.length,
    段均字数: Number((parChars / n).toFixed(1)),
    单句成段百分比: Number(((oneSentence / n) * 100).toFixed(1)),
    纯对话段百分比: Number(((dialogueParas / n) * 100).toFixed(1)),
    景物段百分比: Number(((sceneParas / n) * 100).toFixed(1)),
    半角三点: halfEll,
    全角六点: fullEll,
    每千字半角三点: Number(((halfEll / chars) * 1000).toFixed(1)),
  };
}

function indexOf(chapters, names) {
  const chapterRows = [];
  const dialogueRows = [];
  const scenes = {
    夜与灯: [], 战斗: [], 疼与伤: [], 笑: [], 触碰: [], 拥抱: [], 沉默: [], 学校: [],
    吃饭: [], 牵手: [], 做饭下厨: [], 称呼: [], 酒: [], 雨: [], 哭: [], 吻: [],
  };
  const KEYWORDS = {
    夜与灯: /夜|月光|灯光|灯|深夜|凌晨/,
    战斗: /拳|刀|剑|爆|轰|血|撕|冲击/,
    疼与伤: /疼|痛|伤|血|裂|骨/,
    笑: /笑/,
    触碰: /指尖|手指|掌心|握住|碰|拇指/,
    拥抱: /抱|揽|搂/,
    沉默: /沉默|没有出声|没有说话|安静/,
    学校: /教室|学校|晚自习|上课/,
    吃饭: /吃|饭|菜|面|粥/,
    牵手: /牵|握手|十指/,
    做饭下厨: /厨房|炒|锅|下厨|做菜|煮/,
    称呼: /称呼|叫|喊/, // 下面会换成「本书人名 + 师」的动态正则
    酒: /酒|醉|瓶/,
    雨: /雨|伞/,
    哭: /哭|泪/,
    吻: /吻/,
  };
  if (names.length) {
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    KEYWORDS.称呼 = new RegExp(names.map(esc).join('|') + '|老师|名字', 'g');
    KEYWORDS.称呼.lastIndex = 0;
  }

  chapters.forEach((ch, idx) => {
    const no = idx + 1;
    const paras = paragraphsOf(ch.body);
    const present = names.filter((n) => ch.body.includes(n));
    chapterRows.push([
      no,
      ch.volume || '',
      ch.title,
      ch.body.replace(/\s/g, '').length,
      paras.length,
      paras.filter((p) => isPureDialogueParagraph(p)).length,
      present.join(','),
    ].join('\t'));

    for (const p of paras) {
      DIALOGUE.lastIndex = 0;
      let m;
      while ((m = DIALOGUE.exec(p)) !== null) {
        const before = p.slice(Math.max(0, m.index - 24), m.index);
        const after = p.slice(m.index + m[0].length, m.index + m[0].length + 16);
        // 1) 名字紧贴引号前：「某人：“…”」/「他歪了歪脑袋：“…”」
        let speaker = '';
        for (const n of names) {
          if (new RegExp(`${n}[^“”「」『』:：]{0,10}[:：]\\s*$`).test(before)) { speaker = n; break; }
        }
        // 2) 名字出现在引号后：「“…”他说」
        if (!speaker) {
          for (const n of names) {
            if (new RegExp(`^\\s*${n}`).test(after)) { speaker = n; break; }
          }
        }
        // 3) 段内最近的名字（取离引号最近的那个）
        if (!speaker) {
          let bestPos = -1;
          for (const n of names) {
            const pos = before.lastIndexOf(n);
            if (pos > bestPos) { bestPos = pos; speaker = n; }
          }
          if (bestPos < 0) speaker = '';
        }
        dialogueRows.push([no, speaker, m[1].replace(/\s+/g, ' '), before.replace(/\s+/g, ' ')].join('\t'));
      }
      for (const [kind, re] of Object.entries(KEYWORDS)) {
        if (re.test(p) && !/[“”「」『』"]/.test(p) && p.length >= 8 && p.length <= 200) {
          if (scenes[kind].length < 4000) scenes[kind].push({ 章: no, 段: p.slice(0, 200) });
        }
      }
    }
  });

  const fullStats = statsOf(chapters.map((c) => c.body).join('\n'), names);

  return {
    chaptersTsv: ['章号\t卷名\t章名\t字数\t段数\t对话段数\t出场人物', ...chapterRows].join('\n'),
    dialogueTsv: ['章号\t说话人\t台词\t前文', ...dialogueRows].join('\n'),
    dialogue: dialogueRows.map((line) => line.split('\t')),
    scenes,
    stats: { 全书: fullStats, 章数: chapters.length, 台线条数: dialogueRows.length },
  };
}

/* ---------------------------------------------------------------- 文档骨架 */

function scaffoldDocs(meta, stats) {
  const title = meta.title || '未命名作品';
  const s = stats.全书 || {};
  return {
    '00-入口': `# ${title} · 知识库入口

## 这个库是什么
一本长篇小说的可续写底座：原文、索引、人物、文体基线、写作规程、未收伏笔。
**确定性数字由插件算出，判断与风格由人/agent 填。**

## 原文在哪
- 合并全文：\`corpus/full.txt\`
- 单章：\`corpus/ch0001.txt\` … \`corpus/ch${String(stats.章数).padStart(4, '0')}.txt\`
- 章节目录：\`index/chapters.tsv\`
- 台词索引：\`index/dialogue.tsv\`（含归属置信度，引用前必须回原文核对）
- 场景切片：\`index/scenes.json\`
- 文体指标：\`index/stats.json\`

## 规模
- 章数：${stats.章数}
- 字数：${s.字数 ?? '?'}
- 段均字数：${s.段均字数 ?? '?'}　单句成段：${s.单句成段百分比 ?? '?'}%
- 纯对话段：${s.纯对话段百分比 ?? '?'}%（景物段 ${s.景物段百分比 ?? '?'}%，只统计不判定）
- 半角三点 \`...\`：${s.半角三点 ?? '?'} 次（每千字 ${s.每千字半角三点 ?? '?'}）
- 全角六点 \`……\`：${s.全角六点 ?? '?'} 次

## 文档清单
${KB_DOCS.map(([k, t]) => `- \`kb/${k}.md\` — ${t}`).join('\n')}

## 接手须知（给新对话）
1. 先读 \`kb/00-入口.md\` 与 \`kb/06-文体基线.md\`，再读 \`kb/02-男主角.md\`。
2. 写任何场景前，先从 \`index/scenes.json\` / \`index/dialogue.tsv\` 抽 3–5 段同类原文当语感锚。
3. 只用知识库里写明的设定；没写的一律先查原文，查不到就留空，不要编。
4. 判断"此刻能写到哪一步"看 \`kb/09-成长与阶段.md\`（门槛，不是禁令）；判断"这个世界里这事能不能这样"看 \`kb/10-能力与常识.md\`（标「原文未交代」的就是自由区）。
5. 交付前用 \`kb/07-写作规程.md\` 的门禁表自检。
`,
    '01-世界与主线': `# 世界·主线·时间线

> 待填。建议结构：
> ## 力量体系
> ## 势力
> ## 卷结构
> ## 主线时间线
> ## 结局状态
> ## 未兑现的伏笔（每条写出章节号与最后一处原文）
`,
    '02-男主角': `# 男主角

> 待填。只写一个人（出场量第一的那位）。四块：
> ## 经历锚点（章节号 + 一句话）
> ## 语言规律（给 5–10 条原句，标章节号）
> ## 身体与习惯（动作、饮食、手艺、偏好）
> ## 先例门槛（想让他做原文没做过的事，先要补什么）
`,
    '03-女主角': `# 女主角

> 待填。只写一个人（出场量第二的那位）。四块：
> ## 经历锚点（章节号 + 一句话）
> ## 语言规律（给 5–10 条原句，标章节号）
> ## 身体与习惯（动作、饮食、手艺、偏好）
> ## 先例门槛（想让她做原文没做过的事，先要补什么）
`,
    '14-女主角外貌': `# 女主角外貌

> 三层：**A 不该乱变（可带版本）** / **B 写法口径** / **C 完全自由层**。
> A 层可以变（发色、瞳色、从小到大的身材、受伤留下的印），但必须记"版本 + 触发事件 + 生效点"，旧描写当场作废。
> B 层是写法与视角：主线一章 0–1 处（可以为零）/ 平时 0–2 处；腰腿手脚本就可写，限的是几处。
> C 层完全自由：这一场穿什么、内衣袜子鞋、妆造、当下身体状态、身上有什么痕迹——每场都可以不同。
> 词库是下限不是白名单：不够就自造，不许退回"美丽漂亮"，也不许四个成语连用。完整方法论见技能 \`novel-heroine-look\`。
`,
    '15-物件与日常': `# 物件与日常
> 三块：**物件编年史**（能被复述的具体东西：菜刀、钥匙、伞、一件起球的毛衣）、**时间与季节**（几月、冷不冷、有没有暖气）、**没说出口的话**（每人一句）。
> 用法：动笔前挑一件物件用；一章至少一个可复述的具体物件，回执里报一句。
`,
    '04-群像': `# 群像与关系网

> 待填。每条关系写：称呼方式 / 亲密度 / 互动惯性 / 一句话记忆点。
`,
    '05-感情线': `# 感情线节拍表

> 待填。建议表格：| 章 | 事件 | 关系位移 | 原文关键句 |
> 只记录**有原文支撑**的位移；含糊的地方标"未确认"。
`,
    '06-文体基线': `# 文体基线

本项目的实测指标（由插件计算）：

| 指标 | 实测 |
|---|---|
| 字数 | ${s.字数 ?? '?'} |
| 段均字数 | ${s.段均字数 ?? '?'} |
| 单句成段 | ${s.单句成段百分比 ?? '?'}% |
| 纯对话段 | ${s.纯对话段百分比 ?? '?'}% |
| 景物段 | ${s.景物段百分比 ?? '?'}% |
| 半角三点 | ${s.半角三点 ?? '?'}（每千字 ${s.每千字半角三点 ?? '?'}） |
| 全角六点 | ${s.全角六点 ?? '?'} |

## 待填
- 标点硬规则（句内用哪个省略号、转场用哪个）
- 句段骨架（动作 / 环境 / 内心 / 对话的排列）
- 高频词与惯用件
- 禁用清单（这本书里从不出现的表达）
- 伪禁忌（看起来像 AI 腔、其实作者高频使用，禁用会失真）
`,
    '07-写作规程': `# 写作规程

## 三条铁律
1. **不发明反应**：人物的反应必须是原文出现过的类型，否则不写。
2. **不概括，只给句子**：不要"两人聊了很久"，要写他们说了什么、手在做什么。
3. **设定只从原文来**：任何数字、习惯、称呼都要能指到章节号。

## 动笔流程
1. 定场景类型 → 从 \`index/scenes.json\` 取 3–5 段同类原文。
2. 从 \`index/dialogue.tsv\` 取该人物 5–8 句台词，对齐句长与口气。
3. 写草稿（先写完，不修）。
4. 用 \`index/stats.json\` 的指标自检，偏离就补，不要重写。
5. 逐句核对：这句里的设定，原文哪一章支持？

## 门禁表（按本项目实测填阈值）
| 指标 | 允许区间 | 说明 |
|---|---|---|
| 段均字数 | 见 05 | 低于下限说明你把每句话都劈成段 |
| 单句成段% | 见 05 | 过高 = 没有叙述流 |
| 纯对话段% | 见 05 | 过高 = 变成剧本 |
| 景物段%（只统计，不判定） | 见 05 | 误判率高，别拿它下结论 |
| 半角三点/千字 | ≥ 3 | 极性写反是最明显的串味信号 |
`,
    '09-成长与阶段': `# 成长与阶段

> 这份表回答"此刻能写到哪一步"。**只写门槛，不写禁令**：越过一档不是错，是需要在文里交代走到那一步的过程。

## 角色成长阶段
| 角色 | 档位 | 此刻能做什么 | 下一档的解锁条件 | 证据 |
|---|---|---|---|---|
| 待精修 | 待精修 | 待精修 | 待精修 | 待精修 |

## 情感阶段
| 档位 | 关系位置 | 此刻允许的最近距离 | 下一档解锁条件 | 证据 |
|---|---|---|---|---|
| 待精修 | 待精修 | 待精修 | 待精修 | 待精修 |

## 怎么用这张表
1. 动笔前先定位：现在的档位是第几档。
2. 想写更高一档的事，就在这一篇/这一章里补出解锁过程（几句话、一个事件、一次失控都算）。
3. 想写同档的事，随便写，不用交代。
`,
    '10-能力与常识': `# 能力与常识

> 这份表回答"这个世界里这件事会怎样"。标「原文未交代」的条目不是限制，是**空位**，可以自由设定。

## 能力可用性
| 谁 | 能力 | 平时能做什么 | 能不能替代日常物件 | 什么时候不能用 | 证据 |
|---|---|---|---|---|---|
| 待精修 | 待精修 | 待精修 | 待精修 | 待精修 | 待精修 |

## 世界常识
| 事项 | 原文怎么写 | 证据 |
|---|---|---|
| 城市与住地 | 待精修 | 待精修 |
| 季节与气候 | 待精修 | 待精修 |
| 通讯方式 | 待精修 | 待精修 |
| 社会对引神者的态度 | 待精修 | 待精修 |
`,
  };
}

/* -------------------------------------------------------------- 提示词生成 */


/* 接力三件套：接续锚（上一章最后 200 字原文）与未收的债（08 的下一步 / 15 的沉默账本） */
function latestChapterTail(meta) {
  const out = draftsRoot(meta);
  const pick = (dir) => {
    try {
      const fs = readdirSync(dir).filter((f) => /^ch[0-9]{4}.*\.md$/.test(f)).sort();
      return fs.length ? path.join(dir, fs[fs.length - 1]) : null;
    } catch { return null; }
  };
  let file = pick(out);
  if (!file) {
    const side = path.join(out, '番外集');
    if (existsSync(side)) {
      try {
        const sets = readdirSync(side).filter((d) => !d.startsWith('.')).sort().reverse();
        for (const s of sets) { const f = pick(path.join(side, s)); if (f) { file = f; break; } }
      } catch {}
    }
  }
  if (!file) return null;
  try {
    const t = readFileSync(file, 'utf8').replace(/\r/g, '').trim();
    return { name: path.basename(file), tail: t.slice(-200) };
  } catch { return null; }
}

function debtLines(meta) {
  const kb = path.join(projectsRoot(), meta.id, 'kb');
  const lines = [];
  try {
    const t08 = readFileSync(path.join(kb, '08-接力条.md'), 'utf8');
    const m = /下一步三件事[：:]\s*([^\n]+)/.exec(t08);
    if (m) {
      m[1].split(/[①②③④⑤]|[；;]/).map((x) => x.trim()).filter((x) => x.length >= 4)
        .forEach((x) => lines.push('- [下一步] ' + x));
    }
  } catch {}
  try {
    const t15 = readFileSync(path.join(kb, '15-物件与日常.md'), 'utf8');
    const seg = t15.split(/^#{2,3}\s*六、/m)[1] || '';
    for (const line of seg.split('\n')) {
      const s1 = line.trim();
      if (!s1.startsWith('|') || s1.includes('---')) continue;
      const cells = s1.replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
      if (cells.length >= 3 && cells[0] && !['章', '章号', '谁'].includes(cells[0])) {
        lines.push('- [沉默账本] ' + cells.slice(0, 4).join(' / '));
      }
    }
  } catch {}
  return lines.slice(0, 6);
}


/* 骨架自查：上一章的「开头类型 / 收尾类型」，本章必须换一种 */
const TIME_WORDS = ['清晨', '早上', '上午', '中午', '下午', '傍晚', '夜里', '晚上', '半夜', '凌晨',
  '第二天', '那天', '后来', '一路', '车上', '回来', '到家'];
const END_WORDS = ['就这样', '以后', '从此', '终于', '一切', '慢慢', '后来', '原来'];

function proseOf(text) {
  let t = String(text || '').split('\n## 本章自检')[0];
  t = t.split('\n## 自检')[0];
  return t;
}

function parasOf(text) {
  return proseOf(text).split('\n').map((x) => x.trim())
    .filter((x) => x && !x.startsWith('#'));
}

function openType(p) {
  if (/^[“「]/.test(p)) return '对白';
  if (TIME_WORDS.some((w) => p.slice(0, 14).includes(w))) return '时间';
  if (END_WORDS.some((w) => p.slice(0, 14).includes(w))) return '回望';
  if (/[他她]?(把|拿|推|拉|走|坐|站|看|摸|抬|低|转|伸)/.test(p.slice(0, 18))) return '动作';
  return '物件/描写';
}

function endType(p) {
  const s = p.trim();
  if (/[”」]$/.test(s)) return '对白';
  if (s.replace(/[^\u4e00-\u9fff]/g, '').length <= 12) return '短句';
  if (END_WORDS.some((w) => s.endsWith(w) || s.endsWith(w + '。'))) return '回望';
  return '叙述收束';
}

function shapeHint(meta) {
  if (!meta || !meta.id) return null;
  const out = draftsRoot(meta);
  let file = null;
  try {
    const fs = readdirSync(out)
      .filter((f) => /^ch[0-9]{4}.*\.md$/.test(f) && !/\.(orig|p[0-9])\.md$/.test(f)).sort();
    file = fs.length ? path.join(out, fs[fs.length - 1]) : null;
  } catch { return null; }
  if (!file) return null;
  try {
    const ps = parasOf(readFileSync(file, 'utf8'));
    if (!ps.length) return null;
    return { name: path.basename(file), open: openType(ps[0]), end: endType(ps[ps.length - 1]) };
  } catch { return null; }
}

/* 最早的一条未回收伏笔（18 号台账）；没有就返回 null */
function foreshadowHint(meta) {
  if (!meta || !meta.id) return null;
  const kb = path.join(projectsRoot(), meta.id, 'kb');
  let text = '';
  try { text = readFileSync(path.join(kb, '18-伏笔与债.md'), 'utf8'); } catch { return null; }
  let best = null;
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('|') || s.includes('---') || s.includes('编号')) continue;
    const cells = s.replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
    if (cells.length < 6) continue;
    if (/回收/.test(cells[5])) continue;
    const m = /ch?0*([0-9]{1,4})/.exec(cells[1] || '');
    const laid = m ? Number(m[1]) : 0;
    if (!best || (laid && laid < best.laid)) best = { no: cells[0], laid, what: cells[2], plan: cells[3] };
  }
  return best;
}


/* 这一章的两条硬要求（宿主实时算，供技能提示词与「复制要求」用） */
function nudgesOf(meta) {
  if (!meta || !meta.id) return [];
  const sh = shapeHint(meta);
  const fs = foreshadowHint(meta);
  const lines = [];
  if (sh) {
    lines.push('骨架：上一章 ' + sh.name + ' 是「' + sh.open + '开头 → ' + sh.end + '收尾」；本章开头不许再用' + sh.open + '，收尾不许再用' + sh.end + '（开头四类：时间/动作/对白/物件描写；收尾四类：对白/短句/叙述收束/回望）。');
  } else {
    lines.push('骨架：还没有上一章，开头收尾随意挑，但写完在 08 记一行「本章骨架：开头=X / 收尾=Y」。');
  }
  if (fs) {
    lines.push('伏笔：最早一条未回收是 ' + String(fs.no) + '（ch' + String(fs.laid) + ' 埋的：' + String(fs.what) + '，原打算 ' + String(fs.plan) + '）；这一章至少给它回声，能收就收。');
  } else {
    lines.push('伏笔：台账里没有未回收的；本章最多新增一条（跑 foreshadow.py add）。');
  }
  // 这两条命令必须跟着一起给：光给结论，旧对话里的 agent 会照上面的旧结论写。
  const py = 'python "' + path.join(toolsDir(), 'shape.py') + '"';
  const fy = 'python "' + path.join(toolsDir(), 'foreshadow.py') + '"';
  const kb = path.join(projectsRoot(), meta.id, 'kb');
  lines.push('动笔前先跑这两条，把输出原样贴进回执，再开始写：');
  lines.push('  ' + py + ' --drafts "' + draftsRoot(meta) + '" --n 4');
  lines.push('  ' + fy + ' list --kb "' + kb + '"');
  return lines;
}

/* 一键落账：把宿主能机械完成的三件事做掉（agent 那边被沙箱挡住时用这个） */
const RCPT_KEYS = ['骨架', '债', '沉默', '改动', '按你的改法', '17 号自查', '人味', '接力'];

function rcptOf(text) {
  let body = String(text || '').split('\n## 本章自检')[1] || '';
  if (!body) body = String(text || '').split('\n## 回执')[1] || '';
  if (!body) body = String(text || '').slice(-1800);
  const out = {};
  for (const line of body.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    for (const k of RCPT_KEYS) {
      if (s.indexOf(k) >= 0 && !out[k]) out[k] = s.replace(/^[-*]\s*/, '').slice(0, 200);
    }
  }
  return out;
}

async function settleAll({ id }) {
  // 必须 await：readProject 是 async，少一个 await 时它抛的 ApiError 会变成
  // 没人 await 的 rejected promise —— 宿主把它当 unhandledRejection 直接 exit(1)。
  const pr = await readProject({ id: id });
  if (!pr || !pr.meta) throw new ApiError('not-found', '项目不存在：' + id);
  const meta = pr.meta;
  const kb = path.join(projectsRoot(), meta.id, 'kb');
  const tc = path.join(kb, '_changes.md');
  const log = existsSync(tc) ? readFileSync(tc, 'utf8') : '';
  const out = [];
  for (const d of chapterFiles(meta)) {
    const stamp = 'ch' + String(chapterNoOfFile(d.file) || 0).padStart(5, '0');
    if (log.indexOf('[落账] ' + stamp) >= 0) continue;
    try {
      const r = await settleDraft({ id: meta.id, file: d.file });
      out.push({ file: d.file, done: (r && r.done) || [] });
    } catch (e) {
      out.push({ file: d.file, error: String((e && e.message) || e) });
    }
  }
  // 「跑过但什么都没做」也是跳过，不要算成已落账（否则面板会报 9 章都补了，其实一行没动）
  return {
    settled: out.filter((x) => !x.error && (x.done || []).length).length,
    skipped: out.filter((x) => x.error || !(x.done || []).length).length,
    rows: out,
  };
}

async function settleDraft({ id, file }) {
  // readProject 给的是信封 { meta, docs, stats, dir }，不是 meta 本身。
  // 早先这里直接把信封当 meta 用，meta.outputDir 是 undefined，于是
  // draftsRoot 退到 draftsDir(undefined) → path.join 抛 TypeError / 扫到空目录。
  const pr = await readProject({ id: id });
  if (!pr || !pr.meta) throw new ApiError('not-found', '项目不存在：' + id);
  const meta = pr.meta;
  const root = draftsRoot(meta);
  const name = file || (() => {
    const fs = chapterFiles(meta);
    return fs.length ? fs[fs.length - 1].file : '';
  })();
  if (!name) throw new ApiError('bad-request', '成稿目录里还没有正文');
  const full = path.join(root, name);
  if (!existsSync(full)) throw new ApiError('not-found', '找不到这一篇：' + name);
  const text = readFileSync(full, 'utf8');
  const no = chapterNoOfFile(name) || 0;
  const rc = rcptOf(text);
  const shape = shapeHint(meta);
  const done = [];
  const kb = path.join(projectsRoot(), meta.id, 'kb');

  // 1) 08 不动：08-接力条 的规则是「每写完一章整份重写一次，不要追加」。
  //    早先这里往文件尾追加「- 骨架：…」「- 债：…」，把文件尾弄成垃圾场，
  //    还把最后一章的骨架重复写了三遍。骨架与债由写手在重写时自己写进去。

  // 2) 15：回执里有「沉默」就记进沉默账本
  // 回执里那行长这样：`> 沉默账本：姜淤泥——看见侧兜里那包头发，没问`
  // 早先直接把整行塞进单元格，于是表里出现「> 沉默账本：…」和一串 待补。
  if (rc['沉默']) {
    const t15 = path.join(kb, '15-物件与日常.md');
    if (existsSync(t15)) {
      let s = readFileSync(t15, 'utf8');
      let raw = String(rc['沉默']).trim();
      raw = raw.replace(/^[>\-\s]+/, '').replace(/^(沉默账本|沉默)\s*[:：]\s*/, '');
      let who = '';
      let why = raw;
      const sp = raw.indexOf('——');
      if (sp > 0 && sp <= 12) { who = raw.slice(0, sp).trim(); why = raw.slice(sp + 2).trim(); }
      else {
        const sp2 = raw.search(/[:：]/);
        if (sp2 > 0 && sp2 <= 12) { who = raw.slice(0, sp2).trim(); why = raw.slice(sp2 + 1).trim(); }
      }
      why = why.replace(/\|/g, '／').slice(0, 90);
      who = who.replace(/\|/g, '／').slice(0, 16);
      const tag = 'ch' + String(no).padStart(4, '0');
      const head = s.indexOf('沉默账本');
      // 一章只记一行：本章已有任何一行就不再加。另外「参照：静物三句…」不是沉默，跳过。
      const hasRow = s.indexOf('| ' + tag + ' |') >= 0;
      const notSilence = /参照|静物三句|沉默计量/.test(raw);
      if (head >= 0 && !hasRow && !notSilence && why) {
        const end2 = s.indexOf('\n## ', head + 4);
        const seg = s.slice(head, end2 > 0 ? end2 : s.length);
        const row = '| ' + tag + ' | ' + (who || '（未写）') + ' | ' + (why || '（未写）') + ' | （待补：两三章后填） |';
        const lines = seg.split('\n');
        // 表格最后一行之后插入；末尾若只有空行，插在空行前
        let lastRow = -1;
        for (let i2 = 0; i2 < lines.length; i2 += 1) if (lines[i2].trim().startsWith('|')) lastRow = i2;
        if (lastRow >= 0) lines.splice(lastRow + 1, 0, row);
        else lines.push('', row);
        s = s.slice(0, head) + lines.join('\n') + (end2 > 0 ? s.slice(end2) : '');
        writeFileSync(t15, s, 'utf8');
        done.push('15 记了一条沉默');
      }
    }
  }

  // 3) _changes + 债表版本
  const tc = path.join(kb, '_changes.md');
  if (existsSync(tc)) {
    const cleanRc = (v) => String(v || '').replace(/^[>\-\s]+/, '').replace(/\s+/g, ' ').replace(/\|/g, '／').slice(0, 80);
    const line = '- [落账] ch' + String(no).padStart(4, '0') + ' 已跑一键落账（' +
      (cleanRc(rc['17 号自查']) || cleanRc(rc['人味']) || cleanRc(rc['接力']) || '回执未见关键行') + '）';
    let s = readFileSync(tc, 'utf8').replace(/\n+$/, '');
    if (s.indexOf(line) < 0) {
      writeFileSync(tc, s + '\n' + line + '\n', 'utf8');
      done.push('_changes 记了一行');
    }
  }
  if (no) {
    const { execFile } = await import('node:child_process');
    const py = await pyExe();
    const kbq = path.join(kb, 'index', 'kbq.py');
    if (py && existsSync(kbq)) {
      await new Promise((res) => {
        execFile(py, [kbq, 'bump', String(no)], { cwd: kb, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }, () => res());
      });
      done.push('债表版本 → ch' + no);
    }
  }
  return { draft: name, no, parsed: rc, done };
}

/* ------------------------------------------------------- 成稿与接力 */

// 正文统一放在 <outputDir>/正文/；老库还散在根目录，两种都认（新写的往 正文/ 里写）。
function draftsRoot(meta) {
  const base = meta.outputDir || draftsDir(meta.title);
  const sub = path.join(base, '正文');
  try { if (statSync(sub).isDirectory()) return sub; } catch { /* 还没有 */ }
  return base;
}

function strayDrafts(meta) {
  const root = path.resolve(meta.outputDir || draftsDir(meta.title));
  const sub = path.resolve(draftsRoot(meta));
  if (root === sub || !existsSync(root)) return [];
  return readdirSync(root)
    .filter((f) => /^ch[0-9]{3,4}[^/]*\.md$/.test(f))
    .map((f) => ({ from: path.join(root, f), name: f }));
}

async function collectDrafts(meta) {
  const list = strayDrafts(meta);
  const dir = draftsRoot(meta);
  if (!existsSync(dir)) await mkdir(dir, { recursive: true });
  const moved = [];
  for (const it of list) {
    await rename(it.from, path.join(dir, it.name));
    moved.push(it.name);
  }
  return { moved, dir };
}
function chapterFiles(meta) {
  const out = draftsRoot(meta);
  let names = [];
  try { names = readdirSync(out); } catch { return []; }
  return names
    .filter((f) => /^ch[0-9]{3,4}.*\.md$/.test(f) && !/\.(orig|p[0-9])\.md$/.test(f))
    .map((f) => {
      let st = null;
      try { st = statSync(path.join(out, f)); } catch { return null; }
      return {
        file: f,
        chapter: chapterNoOfFile(f),
        title: f.replace(/^ch[0-9]{3,4}-?/, '').replace(/\.md$/, ''),
        chars: Math.round(st.size / 3),
        mtime: st.mtime.toISOString().slice(0, 16).replace('T', ' '),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.chapter - b.chapter);
}

// 接力条对齐：08 里的「债表版本：chNNNN」应等于最新已写章号；不等就红。
function batonState(meta) {
  const out = meta.outputDir || draftsDir(meta.title);
  const chs = chapterFiles(meta);
  const latest = chs.length ? chs[chs.length - 1].chapter : 0;
  let text = '';
  try { text = readFileSync(path.join(projectsRoot(), meta.id, 'kb', '08-接力条.md'), 'utf8'); } catch { /* 没这份 */ }
  const m = text.match(/债表版本[：:]\s*ch?0*([0-9]{1,4})/);
  const version = m ? Number(m[1]) : null;
  const aligned = version !== null && latest !== 0 ? version === latest : null;
  // 面板读的是 writtenChapter / diskChapter / mismatch；只回 version / latest 的话
  // 它会一直显示「接力条还没写『已写到』· 磁盘：还没有正文」。
  const wm = text.match(/已写到[：:]\s*第?\s*0*([0-9]{1,4})/);
  const writtenChapter = wm ? Number(wm[1]) : 0;
  const diskChapter = latest || 0;
  const mismatch = Boolean(writtenChapter && diskChapter && writtenChapter !== diskChapter);
  return { latest, version, aligned, writtenChapter, diskChapter, mismatch, hasBaton: Boolean(text), text };
}

/* ------------------------------------------------------------ 大纲 */

// 成稿目录里的大纲：大纲-953-957.md、大纲-第5卷.md 都认；也认 大纲/ 子目录。
function isOutlineName(f) {
  return /\.md$/i.test(f) && /^大纲/.test(f) && !f.includes('.bak');
}

function outlineRange(name) {
  // 1-4 位都认（1-2、953-957 都算）；范围写反了自动对调。
  const m = String(name).match(/([0-9]{1,4})\D+([0-9]{1,4})/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!a || !b) return null;
  return a <= b ? [a, b] : [b, a];
}

function chapterNoOfFile(name) {
  const m = String(name).match(/^ch([0-9]{3,4})/);
  return m ? Number(m[1]) : 0;
}

function nextChapterNo(meta) {
  const out = draftsRoot(meta);
  let max = 0;
  try {
    for (const f of readdirSync(out)) {
      const n = chapterNoOfFile(f);
      if (n > max && /\.md$/.test(f) && !/\.(orig|p[0-9])\.md$/.test(f)) max = n;
    }
  } catch { /* 目录还不存在 */ }
  return max + 1;
}

function outlineFiles(meta) {
  const out = meta.outputDir || draftsDir(meta.title);
  const list = [];
  const scan = (dir, prefix) => {
    let names = [];
    try { names = readdirSync(dir); } catch { return; }
    for (const f of names) {
      if (!isOutlineName(f)) continue;
      const full = path.join(dir, f);
      let st = null;
      try { st = statSync(full); } catch { continue; }
      if (!st.isFile()) continue;
      const r = outlineRange(f);
      list.push({
        file: prefix ? prefix + '/' + f : f,
        title: f.replace(/\.md$/i, ''),
        from: r ? r[0] : null,
        to: r ? r[1] : null,
        chars: Math.round(st.size / 3),
        mtime: st.mtime.toISOString().slice(0, 16).replace('T', ' '),
      });
    }
  };
  scan(out, '');
  scan(path.join(out, '大纲'), '大纲');
  list.sort((a, b) => (a.from || 0) - (b.from || 0));
  return list;
}


function pickOutline(meta) {
  const next = nextChapterNo(meta);
  const all = outlineFiles(meta);
  if (!all.length) return { next, pick: null, all };
  const hit = all.find((o) => o.from && o.to && next >= o.from && next <= o.to);
  // 没命中范围就用章号最小的那份（多半是"从头往后"）
  const pick = hit || all.slice().sort((a, b) => (a.from || 9999) - (b.from || 9999))[0];
  return { next, pick, all };
}

// 只取本段大纲里有用的那一段：文件不大就整份给，太大就砍到 6000 字。
function outlineExcerpt(meta, pick) {
  const p = outlineFilePathed(meta, pick.file);
  let t = '';
  try { t = readFileSync(p, 'utf8'); } catch { return null; }
  const trimmed = t.length > 6000 ? t.slice(0, 6000) + '\n\n（后面省略，全文见文件）' : t;
  return { path: p, text: trimmed, chars: t.length };
}

function outlineFilePathed(meta, file) {
  const out = meta.outputDir || draftsDir(meta.title);
  return file.includes('/') ? path.join(out, ...file.split('/')) : path.join(out, file);
}

function buildPrompt(meta, skill, opts) {
  const TOOLS_P = toolsDir();
  const G17_P = global17Path();
  const pickOpt = (opts && opts.outline) || '';
  const id = meta.id;
  const anchor = latestChapterTail(meta);
  const debts = debtLines(meta);
  const dir = path.join(projectsRoot(), id);
  const out = meta.outputDir || draftsDir(meta.title);
  const droot = draftsRoot(meta);
  const isDeai = skill === 'novel-kb-deai';
  const head = isDeai
    ? `# 任务：改稿《${meta.title}》（去 AI 味，不动情节）\n\n这一趟不是写新章，是改一篇已经写完的稿：先跑 deai_report.py 拿数字，再按技能的三遍（删 / 换 / 错位）改，回执报「改前 N → 改后 M」。\n\n`
    : `# 任务：续写《${meta.title}》\n`;
  return head + `

## 你的资料在哪
知识库：\`${dir}\`
- 入口：\`kb/00-入口.md\`（先读它）
- 原文：\`corpus/full.txt\` 与 \`corpus/ch0001.txt\` …
- 索引：\`index/chapters.tsv\`、\`index/dialogue.tsv\`、\`index/scenes.json\`、\`index/stats.json\`\n- 取数工具：\`index/kbq.py\`（scene / line / grep / chapter / who / list / stats，见文件头注释）
- 规则：\`kb/06-文体基线.md\`（指标）、\`kb/07-写作规程.md\`（流程与门禁）
- 人物：\`kb/02-男主角.md\`、\`kb/03-女主角.md\`、\`kb/04-群像.md\`、\`kb/05-感情线.md\`

${(() => {
    if (skill === 'novel-kb-side-story') {
      return `## 大纲\n这一趟是番外，正文大纲不适用（番外是独立时间线）。按番外集自己那一集的 00-这一集.md / 备忘.md / 自检.md 写。\n`;
    }
    let { next, pick, all } = pickOutline(meta);
    if (pickOpt === 'none') {
      return `## 大纲（这一卷怎么走）
**用户选了「不用大纲」**：这一章按 kb/08-接力条.md 的"下一步三件事"自己定，不许自己找大纲凑，回执写「本章无大纲，按接力走：<选了哪件>」。\n`;
    }
    if (pickOpt) {
      const forced = all.find((o) => o.file === pickOpt);
      if (!forced) {
        const list = all.map((o) => `- \`${o.file}\`（覆盖 ch${o.from || '?'}–${o.to || '?'}）`).join('\n');
        return `## 大纲（这一卷怎么走）
**用户指定了 \`${pickOpt}\`，但成稿目录里没有这份文件。** 现有：
${list}
先按接力条写，并在回执里说明「指定的大纲不存在」；不要自己新建同名文件。\n`;
      }
      pick = forced;
    }
    if (!pick) {
      return `## 大纲（这一卷怎么走）
**没有大纲文件。** 这一章自己定：按 kb/08-接力条.md 的"下一步三件事"往下走，并在回执里写清你选了哪件。
如果要写大纲，用技能 novel-kb-outline，存到成稿目录的 大纲\\大纲-<起章>-<止章>.md。\n`;
    }
    const ex = outlineExcerpt(meta, pick);
    if (!ex) return '## 大纲（这一卷怎么走）\n大纲文件读不出来：' + pick.file + '\n';
    const known = !!(pick.from && pick.to);
    const inRange = known ? next >= pick.from && next <= pick.to : false;
    if (known && !inRange) {
      // 大纲存在但不覆盖这一章：不贴正文，免得模型把别的段硬套过来。
      const others = all.map((o) => `- \`${o.file}\`（覆盖 ch${o.from || '?'}–${o.to || '?'}）`).join('\n');
      return `## 大纲（这一卷怎么走）
**有 ${all.length} 份大纲，但都不覆盖第 ${next} 章**，所以这一章不按大纲写：
${others}
这一章自己定：按 kb/08-接力条.md 的"下一步三件事"往下走，并在回执里写「本章无大纲覆盖，按接力走：<选了哪件>」。
如果想让它落在某份大纲里，用技能 novel-kb-outline 补一份覆盖第 ${next} 章的（存到 \`${out}\\大纲\\大纲-${next}-<止章>.md\`），或者把现有大纲的范围改到含第 ${next} 章。\n`;
    }
    if (!known) {
      return `## 大纲（这一卷怎么走）
**先读这份大纲**（文件名里没写章号范围）：

@${ex.path}

现在是第 **${next}** 章，看不出这份大纲管不管这一章：读完它的「一句话定位」和章节清单再判断——
- 如果它写的就是第 ${next} 章这一段，按它写，不许越界；
- 如果它写的是别的段落，**不要硬套**：按 kb/08-接力条.md 自己定，并在回执写「大纲范围不明/不覆盖，按接力走：<选了哪件>」。
更好的做法：用技能 novel-kb-outline 把这份改名成 大纲-<起章>-<止章>.md 放进 \`大纲\\\` 目录，面板就能自动认章号。\n`;
    }
    return `## 大纲（这一卷怎么走）
**这一章的大纲在这里，先读它**（覆盖 ch${pick.from || '?'}–${pick.to || '?'}，${pick.chars} 字）：

@${ex.path}

现在是第 **${next}** 章，在这一份大纲的范围内：**按它写，不许越界、不许自己编主线**。
**对不上就报，别硬套**：如果大纲写的某一件事，和上一章已经发生的事、或 kb/08-接力条 冲突，以正文与接力条为准，并在回执里写「大纲第X条作废：因为…」。\n`;
  })()}

## 成稿写到哪（不许改）
成稿目录：\`${out}\`
- 正文：\`${droot}\\ch0948-章名.md\`，一章一个文件（**正文统一放 正文\\ 这个子文件夹**；老库没有它才写根目录）
- 大纲：\`${out}\\大纲\\大纲-<起章>-<止章>.md\`（例 大纲\\大纲-953-957.md；面板左栏「大纲」可直接看和改）
- 改写 / 诊断 / 语料卡：\`${out}\\<类型>-<范围>.md\`
- **不要往默认工作区或知识库目录里写成品**；只有知识库自己的 \`kb/\` 会被精修技能回写。

## 开工顺序
1. 读 \`kb/00-入口.md\`、\`kb/06-文体基线.md\`、\`kb/02-男主角.md\`。
2. 用索引取语料：写哪类场景，就先从 \`index/scenes.json\` 该类别里挑 3–5 段原文读，再从 \`index/dialogue.tsv\` 取该人物 5–8 句台词对齐口气。
3. 写之前先列这一章的三件事：谁想要什么、被什么挡住、最后停在哪一句。


- 旧版里的「中档」= 含蓄、「直白」= 明写；看到旧稿里的这两种叫法按此换算。

## 读什么（开工前照这张表读，别跳）
- **必须读**：\`kb/08-接力条.md\`（上次写到哪）→ \`kb/05-感情线.md\`（关系走到哪一步，含 STATE 行）→ \`kb/09-成长与阶段.md\`（此刻上限）→ \`kb/10-能力与常识.md\`（体力、常识、能力对日常的影响）→ \`kb/06-文体基线.md\`（节奏与标点）→ \`kb/07-写作规程.md\`（交付门禁）→ \`kb/03-女主角.md\` 与 \`kb/02-男主角.md\`（语言指纹与称呼）。
- **按条件读**（出现就必读，不出现可以不读）：
  - 女主出场、被看见、被夸、换装、身上有伤 → \`kb/14-女主角外貌.md\`（A 层照当前版本，C 层照这一场自选，词不够自己造）。
  - 要写景、写动作、写人、觉得句子干 → \`kb/11-描写示范.md\`（取一两句对语感，别整段挪用）。
  - 每一篇 → \`kb/15-物件与日常.md\`（挑一个可复述的物件，顺手核时间与季节）。
  - 有配角出场 → \`kb/04-群像.md\`（只用「性格与外貌」表里那句取人）。
  - 需要世界观数字/时间线 → \`kb/01-世界与主线.md\`。
  - 不确定生活默认值 → \`kb/13-默认值体检.md\`（只读，要改就改 10 的默认值）。
  - 每章都读 → ${G17_P}（作者本人的判据，全书共用、不在 kb 里；他删什么、改什么、否掉过什么——学判据不学文笔）
- 尝试判断「这一段像不像 AI」、或改完稿要复查 → kb/16-人味基线.md（跑 python ${TOOLS_P}\\deai_report.py <稿子>，看「超本书上限」与「超人类对照」两栏；两栏都空就算过）。
  - **没有这几份文件时**：先看 \`kb/00-入口.md\` 的文档表，再按名字找；找不到就在回执里写明缺哪份，不要凭印象编。

## 接续锚（上一章最后 200 字原文：第一段必须接住其中一个具体动作）
${anchor ? ("来源：" + anchor.name + "\n\n" + anchor.tail) : "（还没有上一章：这是第一篇，从知识库里的现状起笔）"}

## 未收的债（本章至少动一条；一条都不动，就写明为什么）
${debts.length ? debts.join("\n") : "（债表是空的：先去 kb/08 与 kb/15 补上）"}

## 这一章的两条硬要求（先自己量；量不到就用下面的现值）
- 只读命令（不受沙箱影响，能跑就跑）：
  - 骨架：python "${TOOLS_P}\\shape.py" --drafts "<上面那个正文目录>" --n 4 —— 看最后两行，本章开头/收尾必须与上一章不同。
  - 伏笔：python "${TOOLS_P}\\foreshadow.py" list --kb "<KB>" —— 取账龄最长的一条（标了「长线」的不催，只要求每 20 章给一次回声）。
- 下面是宿主此刻算出来的现值（命令跑不了就按它写，写完照样在 08 记一行）：
${(() => {
  const sh = shapeHint(meta);
  const fs = foreshadowHint(meta);
  const out = [];
  if (sh) {
    out.push('- 骨架：上一章 ' + sh.name + ' 是「' + sh.open + '开头 → ' + sh.end + '收尾」。**本章开头不许再用' + sh.open + '，收尾不许再用' + sh.end + '**（四个开头类型：时间 / 动作 / 对白 / 物件描写；四个收尾：对白 / 短句 / 叙述收束 / 回望）。写完在 08 记一行「本章骨架：开头=X / 收尾=Y / 场景数=N」。');
  } else {
    out.push('- 骨架：（还没有上一章，随意挑一个开头，但要在 08 记一行「本章骨架：开头=X / 收尾=Y」。）');
  }
  if (fs) {
    out.push('- 伏笔：最早一条还没收的是 **' + String(fs.no) + '（ch' + String(fs.laid) + ' 埋的：' + String(fs.what) + '，原打算 ' + String(fs.plan) + '）**。这一章至少要给它**回声**（让它露一次面、被提一句、被人碰一下），能收就收；收完跑 foreshadow.py close。**不许完全不理它**。');
  } else {
    out.push('- 伏笔：（台账里没有未回收的。本章可以新增一条，最多一条，跑 foreshadow.py add 记下。）');
  }
  return out.join('\n');
})()}

## 硬规则
- 设定只从原文与知识库来；知识库没写的，先查原文；原文也没有，就留空，不许编。
- 不发明人物反应；不概括情节；每一处亲密/情绪都要给身体动作。
- 交付前按 \`kb/07-写作规程.md\` 的门禁表自检，偏离就补写段落，不要整章重写。

- **接续锚是硬的**：第一段先接住上一章最后那个动作（谁放下了什么、谁还没回答哪句），不许开篇就另起一个时间或地点。
- **债要动**：上面列的债，本章至少动一条；一条不动就在自检里写「这一章不动债，因为…」。
- **新名字要报备**：本章出现的新人名/地名/招式/物件，写进 kb/_changes.md 并说明从哪来；不报备就算自己发明世界。

- **只写不改（2026-12-06 定，作者明确要求）**：这一遍只把场面写出来。**交稿前不许自己回头重写**——不合并对白、不删解释句、不替读者下结论、不修标点、不换词。写完原样交，回执里写「本章未自改」。
- **交稿后只量不改**：跑 check_all.py 与 deai_report.py，把数字抄进回执；就算不过也不许自己动手改，等作者说「去改」再走 /novel-kb-deai。理由：自我修订会让审计失效，作者的改法也永远收不到新料。

- **用户这轮提的新写法要求，先落账再动笔**：写进 ${G17_P}（全局文件，所有书共用，不在 kb 里）——文风归第一节、结构归第二节、他否掉过的归第四节；只在聊天里答应不算数。
- **收尾三连（不许省）**：python "<KB>/index/kbq.py" change chNNNN|这次改了什么|细节 → bump NNNN → guard，把 guard 的三行抄进回执；没跑就说「写了」，下一章会对着旧债写。
- **被沙箱挡住时**：不要在聊天里说「写了」；把稿子留在原处、在回执里写「待落账」，让作者点面板「一键落账」——那一步在插件宿主里跑，不受工作区沙箱限制。
- **回执要带一行「按你的改法」**：接住了哪句、删了哪几处解释、把哪句转述改成了对白，并报 17 号第几节第几条。

## 交付
- 正文写到上面的成稿目录，一章一个文件，文件名带章号。
- 结尾附一段"本章自检"：各项指标实测值 + 你从原文引用的锚点章节号。
`;
}

/* -------------------------------------------------------------- HTTP 路由 */

function sendJson(res, status, payload) {
  // 这一层必须绝对安全：写头/写体抛出来（重复响应、客户端已断开）会冒到宿主，
  // 上一次进程被打挂就是死在“catch 里再抛”这条路上。
  let body = '';
  try {
    body = JSON.stringify(payload);
  } catch {
    body = '{"ok":false,"error":{"code":"stringify","message":"响应无法序列化"}}';
  }
  try {
    if (res.headersSent || res.writableEnded) return;
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.end(body);
  } catch {
    try {
      res.end();
    } catch {
      /* 已经没救了，吞掉 */
    }
  }
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) throw new ApiError('too-large', '请求体过大', 413);
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError('bad-request', '请求体不是合法 JSON');
  }
}

async function manualText() {
  try {
    return await readFile(path.join(path.dirname(fileURLToPath(import.meta.url)), 'docs', '使用手册.md'), 'utf8');
  } catch {
    return '# 使用手册\n\n手册文件缺失：novel-kb-plugin/docs/使用手册.md';
  }
}


async function listProjects() {
  await ensureDir(projectsRoot());
  const dirs = await readdir(projectsRoot(), { withFileTypes: true });
  const out = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const meta = await readJson(path.join(projectsRoot(), d.name, 'meta.json'), null);
    if (meta) out.push(meta);
  }
  out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  return out;
}

async function createProject({ name, source }) {
  const id = `${slugify(name)}-${Date.now().toString(36).slice(-4)}`;
  const dir = await ensureDir(path.join(projectsRoot(), id));
  const meta = {
    id,
    title: name || '未命名作品',
    source: source || '',
    characters: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    chapterCount: 0,
    wordCount: 0,
    hasIndex: false,
  };
  await writeText(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
  await ensureDir(path.join(dir, 'corpus'));
  await ensureDir(path.join(dir, 'index'));
  await ensureDir(path.join(dir, 'kb'));
  await ensureDir(path.join(dir, 'drafts'));
  return meta;
}

async function reindexProject({ id }) {
  const meta = await loadMeta(id);
  if (!meta) throw new Error('项目不存在');
  const dir = projectDir(meta.id);
  const full = await readFile(path.join(dir, 'corpus', 'full.txt'), 'utf8');
  const chapters = splitChapters(full);
  const index = indexOf(chapters, meta.characters || []);
  await writeText(path.join(dir, 'index', 'chapters.tsv'), index.chaptersTsv);
  await writeText(path.join(dir, 'index', 'dialogue.tsv'), index.dialogueTsv);
  await writeText(path.join(dir, 'index', 'scenes.json'), JSON.stringify(index.scenes, null, 1));
  await writeText(path.join(dir, 'index', 'stats.json'), JSON.stringify(index.stats, null, 2));
  await writeText(path.join(dir, 'corpus', 'full.txt'), full);
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    await writeText(path.join(dir, 'corpus', `ch${String(i + 1).padStart(4, '0')}.txt`), `${ch.title}\n\n${ch.body}`);
  }
  return { id: meta.id, chapters: chapters.length, lines: index.dialogue.length };
}

async function saveDraft(body) {
  const pr = await readProject(body || {});
  const meta = pr && pr.meta;
  if (!meta) throw new ApiError('bad-request', '缺少或非法项目 id');
  const name = String((body && body.file) || '').trim();
  if (!/^ch[0-9]{3,4}[^\\/]*\.md$/.test(name)) {
    throw new ApiError('bad-request', '文件名不合法（只能是 chNNNN-名字.md）：' + name);
  }
  const dir = draftsRoot(meta);
  const p = path.join(dir, name);
  const before = existsSync(p) ? readFileSync(p, 'utf8') : '';
  const text = String((body && body.text) || '');
  writeFileSync(p, text, 'utf8');
  return { file: name, dir, before: before.length, after: text.length, changed: before !== text };
}

async function importText({ id, text, name, characters, leadBoy, leadGirl }) {
  let meta = id ? await loadMeta(id) : await createProject({ name });
  if (name) meta.title = name;
  if (Array.isArray(characters) && characters.length) meta.characters = characters;
  // 男女主由建库时指定：知识库的 02/03 两份档案就按这两个名字写，不再猜
  const boy = String(leadBoy || '').trim();
  const girl = String(leadGirl || '').trim();
  if (boy || girl) meta.leads = { boy: boy || (meta.leads && meta.leads.boy) || '', girl: girl || (meta.leads && meta.leads.girl) || '' };

  // 入库前先清洗：编码已在 importFile 里定好；这里统一去广告/去重复/补 ===CHn===，
  // 并把体检结果（章数/缺章/重号/丢弃行）存进 meta.clean，面板上能直接看。
  const norm = normalize(text);
  text = norm.text;
  const chapters = splitChapters(text);
  const dir = projectDir(meta.id);
  const corpus = path.join(dir, 'corpus');
  await rm(corpus, { recursive: true, force: true });
  await ensureDir(corpus);
  await writeText(path.join(corpus, 'full.txt'), text);

  const names = meta.characters || [];
  for (let i = 0; i < chapters.length; i += 1) {
    const ch = chapters[i];
    const head = `${ch.title}\n\n`;
    await writeText(path.join(corpus, `ch${String(i + 1).padStart(4, '0')}.txt`), head + ch.body);
  }

  const index = indexOf(chapters, names);
  await writeText(path.join(dir, 'index', 'chapters.tsv'), index.chaptersTsv);
  await writeText(path.join(dir, 'index', 'dialogue.tsv'), index.dialogueTsv);
  await writeText(path.join(dir, 'index', 'scenes.json'), JSON.stringify(index.scenes, null, 1));
  await writeText(path.join(dir, 'index', 'stats.json'), JSON.stringify(index.stats, null, 2));
  // 检索器：让 skill 里只写「python index/kbq.py scene 夜与灯 -n 5」，不用每次现写取数脚本。
  await writeText(path.join(dir, 'index', 'kbq.py'), KBQ_PY);

  // 文档：优先用「真内容生成器」按原文算出统计段与骨架；出错才退回空壳模板。
  let docs;
  try {
    docs = buildDocs(meta, chapters, names, index, {
      paragraphsOf,
      isSceneParagraph,
      isPureDialogueParagraph,
      statsOf,
    });
  } catch (err) {
    console.error('[novel-kb] buildDocs 失败，退回模板：', err && err.message);
    docs = scaffoldDocs(meta, index.stats);
  }
  for (const [key, content] of Object.entries(docs)) {
    await writeText(path.join(dir, 'kb', `${key}.md`), content);
  }

  meta.clean = { ...norm.stats, reordered: chapters.reordered === true, droppedDupChapters: chapters.droppedDupChapters || 0 };
  meta.chapterCount = chapters.length;
  meta.wordCount = index.stats.全书?.字数 ?? 0;
  meta.hasIndex = true;
  // 成稿目录也写进 meta：所有 skill 都按它落盘，绝不落到 agent 的默认 cwd。
  // 模板：只补「缺这份 / 太短 / 缺关键小节」，不覆盖用户已经写好的内容
  const TPL_DOCS = [
    ['14-女主角外貌.md', (copy) => !copy || copy.length < 800 || !copy.includes('### B1')],
    ['15-物件与日常.md', (copy) => !copy || copy.length < 200 || !copy.includes('## 六、沉默账本')],
    ['04-群像.md', (copy) => !copy || !copy.includes('## 七、核心同伴：性格与外貌')],
    ['01-世界与主线.md', (copy) => !copy || copy.length < 200],
    ['02-男主角.md', (copy) => !copy || copy.length < 200],
    ['03-女主角.md', (copy) => !copy || copy.length < 200],
    ['05-感情线.md', (copy) => !copy || copy.length < 200],
    ['06-文体基线.md', (copy) => !copy || copy.length < 200],
    ['07-写作规程.md', (copy) => !copy || copy.length < 200],
    ['09-成长与阶段.md', (copy) => !copy || copy.length < 120],
    ['10-能力与常识.md', (copy) => !copy || copy.length < 120],
    ['11-描写示范.md', (copy) => !copy || copy.length < 120],
    ['18-伏笔与债.md', (copy) => !copy || copy.length < 80],
  ];
  for (const [name, needTpl] of TPL_DOCS) {
    try {
      const target = path.join(dir, 'kb', name);
      const has = await readFile(target, 'utf8').catch(() => null);
      if (!needTpl(has)) continue;
      const tpl = await readFile(path.join(TPL_DIR, name), 'utf8');
      await writeText(target, tpl);
    } catch { /* 模板缺失就算了 */ }
  }
  try { await defaultsDoc({ id: meta.id, per: 3 }); } catch {}
  const out = draftsDir(meta.title);
  await ensureDir(out);
  meta.outputDir = out;
  meta.updatedAt = new Date().toISOString();
  await writeText(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));

  return { meta, stats: index.stats };
}

/**
 * 从本机路径读原文再导入。
 * 浏览器拖放会被 Electron 外壳吃掉（DOM 收不到 drop），所以留一条按路径读盘的通道：
 * 文件本来就在这台机器上，直接由宿主读，不经过浏览器。
 */
async function importFile({ path: filePath, id, name, characters }) {
  const target = String(filePath || '').trim().replace(/^"|"$/g, '');
  if (!target) throw new Error('缺少文件路径');
  const info = await stat(target).catch(() => null);
  if (!info || !info.isFile()) throw new Error(`找不到文件：${target}`);
  if (info.size > 64 * 1024 * 1024) throw new Error(`文件太大（${(info.size / 1048576).toFixed(1)} MB），建议先在本地切分`);
  const buffer = await readFile(target);
  const dec = decodeText(buffer);
  // 去掉 BOM；顺手兼容 CRLF，切章与统计都按 \n 走
  const text = dec.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new Error('文件是空的（或编码不认识）');
  const fallback = path.basename(target).replace(/\.[^.]+$/, '');
  const result = await importText({ id, text, name: name || fallback, characters });
  return { ...result, source: target, bytes: info.size, encoding: dec.encoding };
}

/**
 * 多文件导入：上下册 / 分卷下载。
 * 每册章号都从 1 数，直接拼会重号 —— mergeParts 会丢掉各册原有标记再按顺序统一重编号。
 */
async function importFiles({ paths, id, name, characters, leadBoy, leadGirl }) {
  const list = (Array.isArray(paths) ? paths : [])
    .map((x) => String(x || '').trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
  if (!list.length) throw new Error('缺少文件路径');
  const texts = [];
  const encodings = [];
  let bytes = 0;
  for (const target of list) {
    const info = await stat(target).catch(() => null);
    if (!info || !info.isFile()) throw new Error(`找不到文件：${target}`);
    if (info.size > 64 * 1024 * 1024) {
      throw new Error(`文件太大（${(info.size / 1048576).toFixed(1)} MB）：${target}`);
    }
    bytes += info.size;
    const dec = decodeText(await readFile(target));
    encodings.push(dec.encoding);
    texts.push(String(dec.text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  }
  const merged = mergeParts(texts);
  const fallback = path.basename(list[0]).replace(/\.[^.]+$/, '');
  const result = await importText({
    id, text: merged.text, name: name || fallback, characters, leadBoy, leadGirl,
  });
  // 把"几个文件"也记进体检，面板上能看出这是合并进来的
  try {
    const metaPath = path.join(projectsRoot(), result.meta.id, 'meta.json');
    const saved = JSON.parse(await readFile(metaPath, 'utf8'));
    if (saved.clean) {
      saved.clean.parts = list.length;
      saved.clean.sources = list.map((x) => path.basename(x));
      // 记下原始文件路径：以后想换个清洗规则重来一遍，不用再让用户找一遍文件
      saved.source = list.join('\n');
      await writeFile(metaPath, JSON.stringify(saved, null, 2), 'utf8');
      result.meta = saved;
    }
  } catch { /* 记录失败不影响导入 */ }
  return { ...result, sources: list, bytes, encoding: [...new Set(encodings)].join('/') };
}

async function readProject(arg) {
  // 这个函数历史上只收 { id }，但调用点有人传字符串（readProject(body.id)）。
  // 传字符串时解构出来是 undefined，projectDir 会抛「缺少或非法项目 id」，
  // 而插件 HTTP handler 里任何未捕获异常都会被宿主当成致命错误 —— 之前两次崩溃就是这么来的。
  // 所以这里统一收：字符串 / { id } / null 都接受。
  const id = typeof arg === 'string' ? arg : (arg && arg.id);
  // 没有 id 就当作“查无此项目”，绝不抛：这条路上抛一次，宿主就没了。
  if (!id) return null;
  const meta = await loadMeta(id);
  const dir = projectDir(id);
  const docs = {};
  // 08-接力条 不在 KB_DOCS 里（它不是"知识库文档"而是状态条），但面板左栏要能点开改，
  // 所以这里一并读出来。漏了它，左栏那条就显示「0 字 / 这份文档还是空的」。
  const docKeys = [...KB_DOCS.map((d) => d[0]), '08-接力条'];
  for (const key of docKeys) {
    try {
      docs[key] = await readFile(path.join(dir, 'kb', `${key}.md`), 'utf8');
    } catch {
      docs[key] = '';
    }
  }
  let stats = null;
  try {
    stats = JSON.parse(await readFile(path.join(dir, 'index', 'stats.json'), 'utf8'));
  } catch {
    stats = null;
  }
  return { meta, docs, stats, dir, skillsDir: await ensureSkills(), inspectMap: await readInspectMap(id) };
}

/* 把插件自带的规程复制到 <工作区>\.novel-skills\<name>\SKILL.md。
   它们不是全局技能：只有拿到提示词（里面写着绝对路径）的会话才会读，
   这样别的会话不会看到、也不会被这套写法污染。 */
const BUNDLE_SKILLS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'skills');

async function ensureSkills() {
  const root = skillsRoot();
  await ensureDir(root);
  const names = await readdir(BUNDLE_SKILLS).catch(() => []);
  for (const name of names) {
    const file = path.join(BUNDLE_SKILLS, name, 'SKILL.md');
    const text = await readFile(file, 'utf8').catch(() => null);
    if (!text) continue;
    const target = path.join(root, name, 'SKILL.md');
    const old = await readFile(target, 'utf8').catch(() => null);
    if (old !== text) await writeText(target, text);
  }
  return root;
}

/**
 * 每次覆盖前把旧版存一份，最多留 8 份。
 * 面板上改坏了自己回不去，是最难救的一类问题——所以这里不留坑。
 */
async function snapshotDoc(id, key, file) {
  try {
    const old = await readFile(file, 'utf8');
    if (!old.trim()) return;
    const dir = path.join(projectDir(id), 'kb', '_history');
    await ensureDir(dir);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    await writeText(path.join(dir, `${key}.${stamp}.md`), old);
    const all = (await readdir(dir)).filter((n) => n.startsWith(`${key}.`)).sort();
    for (const name of all.slice(0, Math.max(0, all.length - 8))) {
      await rm(path.join(dir, name), { force: true }).catch(() => {});
    }
  } catch {
    /* 首次保存、文件还不存在：不记快照 */
  }
}

/** 番外集：<成稿目录>/番外集/<集名>/<篇名>.md —— 一层集、一层篇，不递归。 */
async function sideStories({ id }) {
  const meta = await loadMeta(id);
  const root = path.join(meta.outputDir || draftsDir(meta.title), '番外集');
  const out = [];
  let dirs = [];
  try {
    dirs = await readdir(root, { withFileTypes: true });
  } catch {
    return { root, sets: [] };
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    const setDir = path.join(root, d.name);
    const files = [];
    let names = [];
    try {
      names = await readdir(setDir);
    } catch {
      continue;
    }
    for (const n of names.sort()) {
      if (!n.endsWith('.md') || n.startsWith('_')) continue;
      let size = 0;
      let mtime = 0;
      try {
        const info = await stat(path.join(setDir, n));
        size = info.size;
        mtime = info.mtimeMs;
      } catch {}
      files.push({ name: n, bytes: size, mtime });
    }
    let topic = '';
    try {
      const gist = await readFile(path.join(setDir, '00-这一集.md'), 'utf8');
      topic = gist
        .split('\n')
        .map((s) => s.trim().replace(/^[-*+>\s]+/, '').replace(/^`|`$/g, '').trim())
        .filter((s) => s && !/^[#|]/.test(s) && !/\.md/.test(s) && s.length >= 8
          && !/本集与其它番外集无关|唯一的外部依据|不读、不引用|不许/.test(s))[0] || '';
      topic = topic.slice(0, 90);
    } catch {}
    out.push({ name: d.name, topic, files });
  }
  return { root, sets: out };
}


/** 读一篇番外正文（面板预览用）。 */
async function sideFile({ id, set, file }) {
  const meta = await loadMeta(id);
  const root = path.join(meta.outputDir || draftsDir(meta.title), '番外集');
  const setName = String(set || '').trim();
  let name = String(file || '').trim();
  if (!setName || !name) throw new Error('缺少集名或篇名');
  if (/[\\/]/.test(setName) || /[\\/]/.test(name)) throw new Error('集名或篇名不合法');
  if (!name.endsWith('.md')) name += '.md';
  const full = path.join(root, setName, name);
  const text = await readFile(full, 'utf8').catch(() => null);
  if (text == null) throw new Error('读不到这个文件：' + full);
  return { path: full, set: setName, name, text, bytes: Buffer.byteLength(text, 'utf8') };
}

/** 保存历史：列 / 取某一版 / 恢复某一版。 */
async function historyOf({ id, key, action, stamp }) {
  const meta = await loadMeta(id);
  const root = projectDir(id);
  const dir = path.join(root, 'kb', '_history');
  const docKey = String(key || '').trim();
  if (!docKey) throw new Error('缺少文档名');
  const prefix = docKey + '.';
  let names = [];
  try {
    names = (await readdir(dir)).filter((n) => n.startsWith(prefix) && n.endsWith('.md')).sort().reverse();
  } catch {
    names = [];
  }
  const act = action || 'list';
  if (act === 'list') {
    return {
      dir,
      items: names.map((n) => ({ stamp: n.slice(prefix.length, -3), name: n })),
    };
  }
  const target = names.find((n) => n === prefix + String(stamp || '') + '.md');
  if (!target) throw new Error('没有这一版');
  const text = await readFile(path.join(dir, target), 'utf8');
  if (act === 'get') return { stamp: String(stamp), text };
  if (act === 'restore') {
    await writeText(path.join(root, 'kb', docKey + '.md'), text);
    return { restored: String(stamp), key: docKey, bytes: Buffer.byteLength(text, 'utf8') };
  }
  throw new Error('未知的 history 动作');
}

async function saveDoc({ id, key, content, text }) {
  const meta = await loadMeta(id);
  if (!KB_DOCS.some(([k]) => k === key)) throw new ApiError('bad-request', `未知文档：${key}`);
  const body = content ?? text;
  if (typeof body !== 'string') throw new ApiError('bad-request', '缺少 content');
  const file = path.join(projectDir(id), 'kb', `${key}.md`);
  await snapshotDoc(id, key, file);
  await writeText(file, body);
  meta.updatedAt = new Date().toISOString();
  await writeText(path.join(projectDir(id), 'meta.json'), JSON.stringify(meta, null, 2));
  const info = await stat(file);
  return { key, bytes: info.size, updatedAt: meta.updatedAt };
}

/** 建库之后改男女主：只动 meta.leads，不动原文与索引；下次「重写知识库」按新名字写 02/03。 */

/* ---------------- 默认值体检（零模型成本） ---------------- */
const DEFAULT_GROUPS = [
  ['气温与季节', ['天气', '降温', '零下', '闷热', '凉爽', '潮', '梅雨', '初雪', '下雪', '入秋', '回暖', '伏天', '三伏', '暑气']],
  ['天气现象', ['下雨', '下雪', '起雾', '台风', '雷', '闪电', '大风', '阴天', '太阳', '阳光']],
  ['住地结构', ['楼层', '六楼', '一楼', '电梯', '楼道', '阳台', '窗', '朝向', '租房', '房东', '邻居', '门牌', '客厅', '卧室', '厨房']],
  ['家什与电器', ['冰箱', '洗衣机', '热水器', '燃气', '煤气', '宽带', '微波炉', '电饭', '水壶', '沙发', '衣柜', '床垫']],
  ['照明与用电', ['停电', '跳闸', '灯泡', '台灯', '蜡烛', '手电', '关了灯', '插座', '电费', '电线']],
  ['交通与通勤', ['公交', '地铁', '出租', '高铁', '动车', '打车', '末班车', '单车', '自行车', '骑着', '车站', '几站', '走路']],
  ['吃与物价', ['块钱', '一斤', '一碗', '一顿', '早点', '早饭', '菜市场', '超市', '外卖', '贵', '便宜']],
  ['做饭与厨房', ['锅里', '灶', '油烟', '切菜', '炒', '炖', '煮', '蒸', '洗碗', '菜刀', '案板', '火候']],
  ['通讯与网络', ['手机', '微信', '电话', '信号', '充电', '短信', '视频通话', '群里', '语音']],
  ['学校与作息', ['上课', '下课', '晚自习', '作业', '考试', '成绩', '放假', '开学', '铃', '校服', '班主任', '教室']],
  ['工作与出勤', ['出勤', '任务', '工资', '报道', '领导', '单位', '国刃', '编制', '上班', '加班', '请假']],
  ['医疗与伤', ['医院', '缝针', '消炎', '创可贴', '药', '伤口', '血', '绷带', '诊所', '发烧', '体检']],
  ['钱与消费水平', ['工资', '存款', '借钱', '请客', '付钱', '结账', '红包', '攒']],
  ['法律与秩序', ['警察', '派出所', '报案', '条例', '规矩', '备案', '登记', '手续', '身份证']],
  ['称谓与礼貌', ['老师', '叔叔', '阿姨', '您', '先生', '同学', '师傅', '姐', '哥']],
  ['节日与日历', ['春节', '中秋', '端午', '生日', '元旦', '放假', '几号', '过年', '月饼', '粽子']],
  ['娱乐与消遣', ['电视', '电影', 'KTV', '游戏', '麻将', '公园', '逛街', '唱歌', '小说', '网吧']],
  ['衣着与季节感', ['外套', '羽绒', '短袖', '长袖', '毛衣', '围巾', '出汗', '袜子', '鞋']],
  ['卫生与洗浴', ['洗澡', '洗头', '毛巾', '牙刷', '马桶', '洗面奶', '洗发水', '吹风机', '搓']],
  ['宠物与动物', ['猫', '狗', '鸟', '鱼', '喂', '宠物']],
  ['身体与生理', ['身高', '体重', '疤', '瘦', '胖', '肌肉', '骨', '指尖', '手背', '肩膀']],
  ['时间与距离感', ['半小时', '十分钟', '一小时', '公里', '米', '分钟', '一大早', '傍晚', '深夜']],
  ['异能者与社会地位', ['引神者', '普通人', '尊者', '敬畏', '登记', '身份', '地位', '看不起', '特权']],
  ['口味与偏好', ['辣', '甜', '咸', '醋', '陈皮', '爱吃', '不吃', '嫌', '喜欢喝']],
  ['睡眠与作息', ['几点', '睡', '醒', '熬夜', '午睡', '打呼', '被子', '闹钟']],
  ['语言与口音', ['口音', '方言', '普通话', '说话', '念', '读', '字']],
];

async function defaultsScan({ id, per = 4 }) {
  const meta = await readJson(path.join(projectDir(id), 'meta.json'), null);
  if (!meta) throw new Error('项目不存在');
  const corp = path.join(projectDir(id), 'corpus');
  let files = [];
  try {
    files = (await readdir(corp)).filter((n) => /^ch[0-9]{1,4}\.txt$/.test(n)).sort();
  } catch { files = []; }
  const buckets = new Map(DEFAULT_GROUPS.map(([n]) => [n, []]));
  const counts = new Map(DEFAULT_GROUPS.map(([n]) => [n, 0]));
  const LIMIT = 40;
  for (const name of files) {
    const no = Number((name.match(/[0-9]+/) || ['0'])[0]);
    let text = '';
    try { text = await readFile(path.join(corp, name), 'utf8'); } catch { continue; }
    for (const raw of text.split('\n')) {
      const p = raw.trim();
      if (p.length < 8 || p.length > 90) continue;
      if (/[“”「」『』]/.test(p)) continue;
      for (const [gname, words] of DEFAULT_GROUPS) {
        if (!words.some((w) => p.includes(w))) continue;
        counts.set(gname, (counts.get(gname) || 0) + 1);
        const arr = buckets.get(gname);
        if (arr.length < LIMIT) arr.push({ no, text: p });
      }
    }
  }
  const groups = DEFAULT_GROUPS.map(([name]) => {
    const all = buckets.get(name) || [];
    const n = counts.get(name) || 0;
    const step = Math.max(1, Math.floor(all.length / (Number(per) || 4)));
    const picked = all.filter((_, i) => i % step === 0).slice(0, Number(per) || 4);
    return { name, count: n, empty: n < 30, samples: picked };
  });
  return { id, chapters: files.length, per: Number(per) || 4, groups };
}


/* 把体检结果写成知识库文档：agent 读得到，人才看得懂哪一格是空的 */
async function defaultsDoc({ id, per = 3 }) {
  const meta = await readJson(path.join(projectDir(id), 'meta.json'), null);
  if (!meta) throw new Error('项目不存在');
  const scan = await defaultsScan({ id, per });
  const lines = [
    '# 默认值体检 · ' + meta.title,
    '',
    '> 生成于 ' + new Date().toLocaleDateString('sv-SE') + '。这些不是剧情，是"这个世界平时怎么运转"的证据。',
    '> **仅供参考**：命中数是关键词粗扫，有噪声（如"度"会命中"把握一个度"）。薄格不等于"这本书没写过"，回原文核一句再说；只有用户确认过的才算设定。',
    '> 命中不足 30 段的类别 = **锚点薄**，写这类场景最容易写飘 → 要么照现有几句写，要么先定一个并写进 10 号文档标「本作设定」。',
    '',
    '| 类别 | 命中段落 | 状态 |',
    '| --- | --- | --- |',
  ];
  for (const g of scan.groups) {
    lines.push('| ' + g.name + ' | ' + g.count + ' | ' + (g.empty ? '**薄·锚点少**' : '有据') + ' |');
  }
  lines.push('');
  for (const g of scan.groups) {
    if (!g.samples.length) {
      lines.push('## ' + g.name + '（空位）', '', '原文没有可引的句子。这一格由你定。', '');
      continue;
    }
    lines.push('## ' + g.name + '（' + g.count + ' 段）', '');
    for (const s of g.samples) lines.push('- (ch' + s.no + ') ' + s.text);
    lines.push('');
  }
  lines.push('## 怎么用', '',
    '1. 写某一类场景之前，先看这一类是"有据"还是"空位"。',
    '2. 有据 → 照着证据写，别自己发明（比如有电梯就别写六楼没电梯）。',
    '3. 空位 → 可以先定，定完写在 10 号文档「生活默认值（本作设定）」里，并在本页的状态列改成"本作设定"。',
    '4. 定了的默认值全书要一致；改了要记进 `_changes.md`。');
  const body = lines.join('\n');
  await writeText(path.join(projectDir(id), 'kb', '13-默认值体检.md'), body);
  return { id, wrote: true, chars: body.length, empty: scan.groups.filter((g) => g.empty).map((g) => g.name) };
}

/* 空位回填：把用户定的默认值写进 10 号文档，只动那一个小节 */
async function fillDefault({ id, group, value }) {
  const name = String(group || '').trim();
  const val = String(value || '').trim();
  if (!name || !val) throw new Error('类别和设定值都要填');
  const file = path.join(projectDir(id), 'kb', '10-能力与常识.md');
  let text = '';
  try { text = await readFile(file, 'utf8'); } catch { text = '# 能力与常识\n'; }
  const HEAD = '## 生活默认值（本作设定，原文未交代）';
  const line = '- ' + name + '：' + val + '（本作设定）';
  if (text.includes(HEAD)) {
    const parts = text.split(HEAD);
    const tail = parts[1] || '';
    const stop = tail.search(/\n## /);
    const sec = stop === -1 ? tail : tail.slice(0, stop);
    const keep = stop === -1 ? '' : tail.slice(stop);
    const rows = sec.split('\n').filter((s) => s.trim() && !s.startsWith('- ' + name + '：'));
    rows.push(line);
    parts[1] = '\n\n' + rows.join('\n') + keep;
    text = parts.join(HEAD);
  } else {
    text = text.replace(/\s*$/, '') + '\n\n' + HEAD + '\n\n' + line + '\n';
  }
  await writeText(file, text);
  await defaultsDoc({ id, per: 3 });
  return { id, group: name, value: val, doc: '10-能力与常识.md' };
}

/* ---------------- 写一章大概多少钱（按最小读取集） ---------------- */
const READ_SETS = {
  日常: ['07-写作规程', '09-成长与阶段', '10-能力与常识', '11-描写示范'],
  感情: ['07-写作规程', '05-感情线', '09-成长与阶段', '11-描写示范'],
  打斗: ['07-写作规程', '10-能力与常识', '11-描写示范'],
  主线: ['07-写作规程', '01-世界与主线', '09-成长与阶段', '10-能力与常识'],
};

async function costEstimate({ id, kind = '日常', words = 2500 }) {
  const meta = await readJson(path.join(projectDir(id), 'meta.json'), null);
  if (!meta) throw new Error('项目不存在');
  const base = projectDir(id);
  const docs = READ_SETS[kind] || READ_SETS['日常'];
  const detail = [];
  let chars = 0;
  for (const key of docs) {
    let len = 0;
    try { len = (await readFile(path.join(base, 'kb', key + '.md'), 'utf8')).length; } catch { len = 0; }
    chars += len;
    detail.push({ key, chars: len });
  }
  const sysChars = 1800; // 指令 + 笔法库摘要
  const inChars = chars + sysChars;
  const outChars = Math.round(Number(words) * 1.6);
  const calib = (meta && meta.calib) || null;
  // 没有校准数据时按"1 字≈0.67 token"估文本，但那不含思维链 —— 实测思维链能是正文的十几倍，
  // 所以这里会明确标 calibrated，让面板把"未校准"写出来。
  // 输入 token：按实测密度（每字符多少 token）算
  const inTokens = calib ? Math.round(inChars * Number(calib.inTokPerChar || 0.67)) : Math.round(inChars / 1.5);
  // 输出 token：写出来的正文 + 一次调用的思维链。思维链不随输入等比放大（那是探针那次的量），
  // 但如果这次是"读 25 章再写卡片"，思维链会更大，所以按"每次调用的常数"再放大 1.5 倍兜底。
  const textOutTokens = Math.round(outChars / 1.5);
  const outTokens = calib
    ? textOutTokens + Math.round(Number(calib.thinkTokens || 0) * 1.5)
    : Math.round(outChars / 1.5);
  const p = await readJson(path.join(base, 'meta.json'), null);
  const nowP = priceNow(p || {});
  const prices = nowP.set || {};
  const priced = !!(prices.inHit !== undefined && prices.inMiss !== undefined && prices.out !== undefined);
  const hit = Number(prices.inHit) || 0;
  const miss = Number(prices.inMiss) || 0;
  const out = Number(prices.out) || 0;
  return {
    kind, words: Number(words), docs: detail, inChars, outChars, inTokens, outTokens, priced,
    peak: nowP.peak,
    priceNow: { inHit: hit, inMiss: miss, out },
    calibrated: !!calib, calibAt: calib ? calib.at || '' : '',
    // 命中的那一档只有在"同一段前缀反复出现"时才生效；一次性的长文档基本是全未命中，
    // 所以面板上的"预计"用 miss 这一档，命中价只是下界。
    priceLow: priced ? Number(((inTokens * hit + outTokens * out) / 1e6).toFixed(3)) : null,
    priceHigh: priced ? Number(((inTokens * miss + outTokens * out) / 1e6).toFixed(3)) : null,
    cost: priced ? Number(((inTokens * miss + outTokens * out) / 1e6).toFixed(3)) : null,
  };
}

async function savePrices({ id, inHit, inMiss, out, offInHit, offInMiss, offOut, offFrom, offTo }) {
  const meta = await readJson(path.join(projectDir(id), 'meta.json'), null);
  if (!meta) throw new Error('项目不存在');
  const num = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    if (!isFinite(n) || n < 0) throw new Error('单价必须是不小于 0 的数字');
    return n;
  };
  const keep = (next, prev) => (next === null ? prev : next);
  const prevPeak = (meta.prices || PRICE_DEFAULT.peak || PRICE_DEFAULT);
  const prevOff = (meta.pricesOff || null);
  const half = (v) => Math.round(Number(v || 0) * 5) / 10;
  meta.prices = {
    inHit: keep(num(inHit), prevPeak.inHit),
    inMiss: keep(num(inMiss), prevPeak.inMiss),
    out: keep(num(out), prevPeak.out),
  };
  // 空闲价：用户没填就按高峰价一半，DeepSeek-V3 的错峰折扣正好是 5 折
  meta.pricesOff = {
    inHit: keep(num(offInHit), prevOff ? prevOff.inHit : half(meta.prices.inHit)),
    inMiss: keep(num(offInMiss), prevOff ? prevOff.inMiss : half(meta.prices.inMiss)),
    out: keep(num(offOut), prevOff ? prevOff.out : half(meta.prices.out)),
  };
  const from = String(offFrom || '').trim();
  const to = String(offTo || '').trim();
  if (from || to) {
    meta.offPeak = {
      from: /^[0-9]{1,2}:[0-9]{2}$/.test(from) ? from : (meta.offPeak || OFF_PEAK_WINDOW).from,
      to: /^[0-9]{1,2}:[0-9]{2}$/.test(to) ? to : (meta.offPeak || OFF_PEAK_WINDOW).to,
    };
  }
  await writeJson(path.join(projectDir(id), 'meta.json'), meta);
  return { prices: meta.prices, pricesOff: meta.pricesOff, offPeak: meta.offPeak || OFF_PEAK_WINDOW, peakNow: priceNow(meta).peak };
}

async function saveLeads({ id, leadBoy, leadGirl }) {
  const meta = await loadMeta(id);
  const boy = String(leadBoy ?? (meta.leads && meta.leads.boy) ?? '').trim();
  const girl = String(leadGirl ?? (meta.leads && meta.leads.girl) ?? '').trim();
  if (boy && girl && boy === girl) throw new ApiError('bad-request', '男主角和女主角不能是同一个人');
  meta.leads = { boy, girl };
  meta.updatedAt = new Date().toISOString();
  await writeText(path.join(projectDir(meta.id), 'meta.json'), JSON.stringify(meta, null, 2));
  return { leads: meta.leads };
}

function resolveSessionFactories(ctx) {
  const read = (key) => {
    try {
      const direct = ctx[key];
      if (direct) return direct;
    } catch {
      /* ignore */
    }
    try {
      if (typeof ctx.get === 'function') return ctx.get(key);
    } catch {
      /* ignore */
    }
    return undefined;
  };
  const controller = read('sessionController') || read('sessions');
  const list = [];
  if (controller?.agents?.createSession) list.push({ label: 'sessionController.agents.createSession', fn: (cwd) => controller.agents.createSession({ cwd }) });
  if (controller?.commands?.create) list.push({ label: 'sessionController.commands.create', fn: (cwd) => controller.commands.create({ cwd }) });
  if (typeof controller?.createSession === 'function') list.push({ label: 'sessionController.createSession', fn: (cwd) => controller.createSession({ cwd }) });
  const agents = read('agents');
  if (typeof agents?.createSession === 'function') list.push({ label: 'agents.createSession', fn: (cwd) => agents.createSession({ cwd }) });
  return list;
}

async function ensureWorkspace(ctx, path) {
  const read = (key) => {
    try {
      const direct = ctx[key];
      if (direct) return direct;
    } catch {
      /* 未声明的服务读属性会抛 */
    }
    try {
      if (typeof ctx.get === 'function') return ctx.get(key);
    } catch {
      /* ignore */
    }
    return undefined;
  };
  const registry = read('workspaceRegistry');
  if (registry && typeof registry.create === 'function') {
    try {
      await registry.create(path);
      return true;
    } catch {
      /* 已存在或不支持注册：不阻塞建会话 */
    }
  }
  return false;
}

async function openSession(ctx, { id, cwd, prompt }) {
  const meta = await loadMeta(id);
  const factories = resolveSessionFactories(ctx);
  if (!factories.length) throw new ApiError('no-session-service', '当前 DSH 版本没有暴露建会话服务', 500);
  const target = resolveWorkspace(cwd);
  const registered = await ensureWorkspace(ctx, target);
  let created;
  const errors = [];
  for (const factory of factories) {
    try {
      created = await factory.fn(target);
      break;
    } catch (error) {
      errors.push(`${factory.label}: ${String(error?.message || error)}`);
    }
  }
  if (!created) throw new ApiError('session-failed', `新建会话失败：${errors.join('；')}`, 500);
  const agent = created.agent || created;
  const sessionId = agent?.id || agent?.session?.id || created?.sessionId;
  const text = prompt && prompt.trim() ? prompt : buildPrompt(meta);
  let sent = false;
  try {
    if (typeof agent?.followup === 'function') {
      await agent.followup(text);
      sent = true;
    }
  } catch (error) {
    throw new ApiError('prompt-failed', `会话已建（${sessionId}），但提示词没发进去：${String(error?.message || error)}`, 500);
  }
  return { sessionId, cwd: target, promptSent: sent, prompt: text, workspaceRegistered: registered };
}

/* ------------------------------------------------------- 深度精读（章卡） */

function planContext(meta) {
  const dir = projectDir(meta.id);
  return {
    ...meta,
    dir,
    safeTitle: sanitizeDirName(meta.title || '未命名作品'),
    workspace: resolveWorkspace(),
  };
}

async function readChaptersIndex(id) {
  const file = path.join(projectDir(id), 'index', 'chapters.tsv');
  const rows = [];
  try {
    const text = await readFile(file, 'utf8');
    for (const line of text.split('\n').slice(1)) {
      const f = line.split('\t');
      if (f.length < 7) continue;
      const no = Number(f[0]);
      if (!Number.isFinite(no)) continue;
      rows.push({ no, volume: f[1], title: f[2] });
    }
  } catch {
    /* 没有索引时返回空 */
  }
  return rows;
}

async function ensureDeepPlan({ id, batchSize }) {
  const meta = await loadMeta(id);
  const chapters = await readChaptersIndex(id);
  if (!chapters.length) throw new ApiError('no-corpus', '这个项目还没有切好章，先重新导入', 400);
  const ctxMeta = planContext(meta);
  let plan = null;
  const planFile = path.join(ctxMeta.workspace, '精读卡片', ctxMeta.safeTitle, '_plan.json');
  if (existsSync(planFile)) {
    try {
      plan = JSON.parse(await readFile(planFile, 'utf8'));
    } catch {
      plan = null;
    }
  }
  if (!plan || plan.chapterCount !== chapters.length || (batchSize && plan.batchSize !== Number(batchSize))) {
    plan = buildPlan(ctxMeta, chapters, { batchSize });
    await ensureDir(plan.cardsDir);
    await writeText(planFilePath(plan), JSON.stringify(plan, null, 2));
  }
  await ensureDir(plan.cardsDir);
  await writeText(briefPath(plan), buildBrief(plan));
  await writeText(checkScriptPath(plan), CHECK_CARDS_PY);
  // 空卡模板：让用户能立刻在界面里看到"这章要写什么"，也能手填。
  for (const ch of chapters) {
    const file = path.join(plan.cardsDir, `ch${String(ch.no).padStart(4, '0')}.md`);
    if (!existsSync(file)) await writeText(file, cardTemplate(ch.no, ch.title, ch.volume));
  }
  return { plan, meta: ctxMeta };
}

async function deepreadStatus({ id }) {
  const { plan } = await ensureDeepPlan({ id });
  const files = await readdir(plan.cardsDir).catch(() => []);
  const filled = [];
  for (const name of files) {
    if (!/^ch\d{4}\.md$/.test(name)) continue;
    const text = await readFile(path.join(plan.cardsDir, name), 'utf8');
    // 「事：一句话」还留着占位符的算没写
    if (!/- 事：（/.test(text)) filled.push(Number(name.slice(2, 6)));
  }
  const meta = await readJson(path.join(plan.kbDir, 'meta.json'), null);
  const estimate = estimateCost((meta && meta.wordCount) || 0, plan.chapterCount, pricesOf(meta), (meta && meta.calib) || null);
  const set = new Set(filled);
  const batches = plan.batches.map((b) => {
    let done = 0;
    for (let no = b.from; no <= b.to; no += 1) if (set.has(no)) done += 1;
    return { ...b, done, total: b.count, status: done >= b.count ? 'done' : done > 0 ? 'partial' : b.status };
  });
  return {
    plan: { ...plan, batches },
    cardsDir: plan.cardsDir,
    filled: set.size,
    chapterCount: plan.chapterCount,
    pending: batches.filter((b) => b.status !== 'done').length,
    estimate,
  };
}

async function deepreadStart(ctx, { id, batchSize, cwd, session }) {
  const { plan } = await ensureDeepPlan({ id, batchSize });
  const prompt = buildStartPrompt(plan, skillFile('novel-kb-deepread'));
  const summary = { cardsDir: plan.cardsDir, batches: plan.batches.length, chapterCount: plan.chapterCount };
  // session === 'none'：只出计划和提示词，由客户端用原生 startSession 在工作区里开会话
  if (session === 'none') {
    return { prompt, plan: summary, sessionId: '' };
  }
  // 会话必须建在写作工作区里：projectRoot 才等于工作区，.dsh/skills 里的规程技能才可见。
  const result = await openSession(ctx, { id, cwd: resolveWorkspace(cwd), prompt });
  return { ...result, prompt, plan: summary };
}

/** 在宿主里直接开跑（不建会话）。
 *  mode: 'all'（默认，读卡+写库）| 'fill'（只补没卡的章）| 'merge'（只重写知识库） */
async function deepreadRun(worker, { id, batchSize, batchNos, mode, onlyDocs }) {
  const { plan } = await ensureDeepPlan({ id, batchSize });
  const chapters = await readChaptersIndex(id);
  const opts = { batchNos };
  if (mode === 'fill') opts.skipMerge = true;
  if (mode === 'merge') opts.mergeOnly = true;
  if (Array.isArray(onlyDocs) && onlyDocs.length) {
    opts.onlyDocs = onlyDocs.map(String);
    opts.mergeOnly = true;
  }
  const _meta = await readJson(path.join(projectDir(id), 'meta.json'), null);
  const snap = worker.start({ ...plan, id, chapters, prices: pricesOf(_meta) }, opts);
  return { worker: snap, cardsDir: plan.cardsDir };
}

const BATON_NAME = '08-接力条.md';

function batonPath(meta) {
  return path.join(meta.dir || '', 'kb', BATON_NAME);
}

function batonTemplate(meta, machine) {
  const now = new Date().toLocaleString('sv-SE').slice(0, 16);
  const last = machine.lastChapter || 0;
  const next = last ? last + 1 : 1;
  return [
    '# 接力条',
    '',
    `- 更新时间：${now}`,
    `- 已写到：第${last}章${last > (meta.chapterCount || 0) ? `（正文续写；下一章：第${next}章）` : '（原文正文止于此；还没写新章）'}`,
    `- 番外：${(machine.sideStories || []).length ? (machine.sideStories.join('、') + '（番外不算正文，不影响上面的章号）') : '还没有'}`, 
    '- 时间线：原文未交代（下一次动笔前请按上一章结尾补）',
    '- 在场与去向：原文未交代',
    '- 上一章停在哪：原文未交代',
    '- 未收线头：原文未交代',
    '- 下一步三件事：① … ② … ③ …',
    '- 关系状态：以 `kb/05-感情线.md` 为准（第一次动笔时把这行抄成具体的 ✓/— 清单）',
    '',
    '> 这份文件是跨会话的唯一事实来源。每写完一章整份重写一次，不要追加。',
  ].join('\n');
}

async function ensureBaton(meta) {
  const target = batonPath(meta);
  await ensureDir(path.dirname(target));
  let exists = true;
  let text = '';
  try { text = await readFile(target, 'utf8'); } catch { exists = false; }
  const machine = await batonMachine(meta);
  if (!exists) {
    text = batonTemplate(meta, machine);
    await writeText(target, text);
  }
  return { path: target, exists, text, machine };
}

async function batonMachine(meta) {
  const base = Number(meta.chapterCount || 0);
  const out = { lastChapter: base, base, drafts: [], sideStories: [], cardsDone: 0, chapterCount: base };
  // 只扫续写稿根目录的 chNNNN= 正文续写；番外集是子目录，天然不计入。
  try {
    const files = await readdir(draftsRoot(meta));
    const chs = files
      .map((f) => { const m = /^ch0*(\d{1,4})/.exec(f); return m ? Number(m[1]) : 0; })
      .filter(Boolean);
    if (chs.length) out.lastChapter = Math.max(...chs);
    out.drafts = files.filter((f) => /\.md$/i.test(f)).slice(0, 20);
  } catch { /* 还没续写稿目录 */ }
  try {
    const side = await readdir(path.join(meta.outputDir || '', '番外集'), { withFileTypes: true });
    out.sideStories = side.filter((d) => d.isDirectory()).map((d) => d.name).sort();
  } catch { /* 还没有番外 */ }
  try {
    const cards = await readdir(path.join(meta.dir || '', 'kb')).then(() => null).catch(() => null);
    void cards;
  } catch { /* ignore */ }
  return out;
}

async function batonGet(body) {
  const proj = await readProject(body || {});
  const meta = { ...proj.meta, dir: proj.dir };
  const r = await ensureBaton(meta);
  const m = /已写到：第\s*0*(\d{1,4})\s*章/.exec(r.text || '');
  const written = m ? Number(m[1]) : 0;
  const disk = Number(r.machine.lastChapter || 0);
  return {
    path: r.path,
    exists: r.exists,
    text: r.text,
    machine: r.machine,
    writtenChapter: written,
    diskChapter: disk,
    mismatch: written > 0 && disk > 0 ? written !== disk : false,
  };
}

async function batonSave({ id, text }) {
  const proj = await readProject({ id });
  const target = batonPath({ dir: proj.dir });
  await ensureDir(path.dirname(target));
  await writeText(target, String(text || ''));
  return { path: target, chars: String(text || '').length };
}

async function cardList({ id }) {
  const { plan } = await ensureDeepPlan({ id });
  const chapters = await readChaptersIndex(id);
  const files = new Set(await readdir(plan.cardsDir).catch(() => []));
  return {
    cardsDir: plan.cardsDir,
    cards: chapters.map((ch) => {
      const name = `ch${String(ch.no).padStart(4, '0')}.md`;
      return { no: ch.no, title: ch.title, volume: ch.volume, exists: files.has(name) };
    }),
  };
}

async function cardGet({ id, no }) {
  const { plan } = await ensureDeepPlan({ id });
  const file = path.join(plan.cardsDir, `ch${String(Number(no)).padStart(4, '0')}.md`);
  if (!existsSync(file)) throw new ApiError('not-found', '这一章还没有卡片', 404);
  return { no: Number(no), content: await readFile(file, 'utf8') };
}

async function cardSave({ id, no, content }) {
  if (typeof content !== 'string') throw new ApiError('bad-request', '缺少 content');
  const { plan } = await ensureDeepPlan({ id });
  const file = path.join(plan.cardsDir, `ch${String(Number(no)).padStart(4, '0')}.md`);
  await writeText(file, content);
  return { no: Number(no), bytes: content.length, manual: true };
}

/* ------------------------------------------------------------------- 入口 */

export function apply(ctx, config = {}) {
  let llmScope = null;
  try {
    ctx.inject(['llm', 'agentDefaultModel'], (scope) => {
      llmScope = scope;
    });
  } catch {
    /* 没有 llm 服务时精读 worker 会在启动时报错，不影响其它功能 */
  }
  if (config && typeof config.workspacePath === 'string' && config.workspacePath.trim()) {
    rememberWorkspace(config.workspacePath.trim());
  }
  const worker = createWorker(() => llmScope);
  ctx.inject(['webServer'], (scope) => {
    const handler = async (req, res) => {
      try {
        if (req.method !== 'POST') {
          res.writeHead(405);
          res.end();
          return;
        }
        // 只接受本机同源页面发起（防别的站点拿浏览器当跳板打本地接口）
        const origin = req.headers.origin;
        if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin)) {
          sendJson(res, 403, { ok: false, error: { code: 'forbidden-origin', message: '只服务本机 GUI' } });
          return;
        }
        const pathname = new URL(req.url || '/', 'http://dsh.internal').pathname;
        const method = /^\/novel-kb\/api\/([A-Za-z0-9]+)$/.exec(pathname)?.[1];
        const raw = await readJsonBody(req);
        const body = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
        let data;
        switch (method) {
          case 'manual':
        data = { text: await manualText() };
        break;
      case 'list':
            data = { projects: await listProjects(), root: projectsRoot() };
            break;
          case 'workspace':
            if (body && typeof body.cwd === 'string' && body.cwd.trim()) rememberWorkspace(body.cwd.trim());
            data = { path: resolveWorkspace(body && body.cwd), default: DEFAULT_WORKSPACE, memo: WORKSPACE_MEMO };
            break;
          case 'get':
            data = await readProject(body);
            break;
          case 'create':
            data = { meta: await createProject(body) };
            break;
          case 'import':
            data = await importText(body);
            break;
          case 'reindex':
          data = await reindexProject(body);
          break;
        case 'importFile':
            data = await importFile(body);
            break;
          case 'importFiles':
            data = await importFiles(body);
            break;
          case 'side':
        data = await sideStories(body);
        break;
      case 'sideFile':
        data = await sideFile(body);
        break;
      case 'history':
        data = await historyOf(body);
        break;
      case 'saveDoc':
            data = await saveDoc(body);
            break;
          case 'defaultsDoc':
          data = await defaultsDoc(body);
          break;
        case 'fillDefault':
          data = await fillDefault(body);
          break;
        case 'defaults':
          data = await defaultsScan(body);
          break;
        case 'cost':
          data = await costEstimate(body);
          break;
        case 'prices':
      if (body.action === 'get') {
        const m0 = (await readJson(path.join(projectDir(body.id), 'meta.json'), {})) || {};
        const now0 = priceNow(m0);
        data = {
          prices: m0.prices || null,
          pricesOff: m0.pricesOff || now0.prices.off,
          offPeak: m0.offPeak || OFF_PEAK_WINDOW,
          peakNow: now0.peak,
          priceNow: now0.set,
        };
      } else {
        data = await savePrices(body);
      }
      break;
    case 'leads':
            data = await saveLeads(body);
            break;
          case 'prompt':
            data = { prompt: buildPrompt(await loadMeta(body.id), body.skill, { outline: body.outline || '' }) };
            break;
          case 'openSession':
            data = await openSession(scope, body);
            break;
          case 'deepread': {
            const action = body && body.action;
            if (action === 'start') data = await deepreadStart(scope, body);
            else if (action === 'run') data = await deepreadRun(worker, body);
            else if (action === 'stop') data = { worker: worker.stop() };
            else if (action === 'status') data = { ...(await deepreadStatus(body)), worker: worker.status() };
            else if (action === 'probe') {
              const { plan } = await ensureDeepPlan(body || {});
              let pricesNow = null;
              try {
                const mm = JSON.parse(await readFile(path.join(projectDir(body.id), 'meta.json'), 'utf8'));
                pricesNow = mm.prices || null;
              } catch { pricesNow = null; }
              const probe = await worker.probe(plan, pricesNow);
              // 把实测系数存进 meta.calib：以后所有预估都按真实 token 密度算
              try {
                if (probe && probe.ok && probe.tokPerChar) {
                  const mp = path.join(projectDir(body.id), 'meta.json');
                  const m = JSON.parse(await readFile(mp, 'utf8'));
                  m.calib = {
                    at: new Date().toLocaleString('sv-SE'),
                    inTokPerChar: Number(probe.tokPerChar),
                    outPerChar: Number(probe.outPerChar || probe.tokPerChar),
                    // 这次调用的输出里，扣掉真正写出来的那几个字，剩下的就是思维链
                    thinkTokens: Math.max(0, (probe.deltaOut || 0) - Math.round((probe.reply || '').length / 1.5)),
                    sampleChars: probe.sampleChars,
                    sampleTokens: { in: probe.deltaIn, out: probe.deltaOut, cache: probe.deltaCache },
                    model: plan.model || '',
                  };
                  await writeFile(mp, JSON.stringify(m, null, 2), 'utf8');
                }
              } catch { /* 校准失败不影响主流程 */ }
              data = { probe, worker: worker.status() };
            }
            else data = await ensureDeepPlan(body || {});
            break;
          }
          case 'reclean': {
            // 重新入库：把 corpus/full.txt 再走一遍 normalize + split（修标题重贴、修乱序），
            // 全部是确定性计算，不调模型、不花钱。
            const full = await readFile(path.join(projectDir(body.id), 'corpus', 'full.txt'), 'utf8');
            data = await importText({ id: body.id, text: full });
            break;
          }
          case 'pruneChanges':
            data = await pruneChanges(body);
            break;
          case 'inspectMap':
            data = await readInspectMap(body.id);
            break;
          case 'nudges': {
        const mid = body && body.id;
        if (!mid) { data = { lines: [] }; break; }
        let m = null;
        try { m = await readProject({ id: mid }); } catch { m = null; }
        // readProject 返回信封，nudgesOf 要的是 meta 本身
        data = { lines: m && m.meta ? nudgesOf(m.meta) : [] };
        break;
      }
      case 'settleAll': {
        if (!body || !body.id) { data = { settled: 0, skipped: 0, rows: [], message: '缺少项目 id' }; break; }
        data = await settleAll(body);
        break;
      }
      case 'settle': {
        if (!body || !body.id) { data = { drafts: [], message: '缺少项目 id' }; break; }
        data = await settleDraft(body);
        break;
      }
      case 'noteChange': {
        // 作者手动改了 kb（面板里编辑、或点了落账），补一行，让「文档比日志新」的提醒消掉。
        const mid = body && body.id;
        if (!mid) { data = { ok: false }; break; }
        const tc = path.join(projectDir(mid), 'kb', '_changes.md');
        if (!existsSync(tc)) { data = { ok: false, message: '没有 _changes.md' }; break; }
        const what = String((body && body.what) || '作者手动修改知识库（面板编辑）').replace(/\s+/g, ' ').slice(0, 120);
        const stamp = new Date().toISOString().slice(0, 10);
        const s = readFileSync(tc, 'utf8').replace(/\n+$/, '');
        writeFileSync(tc, s + '\n- [手改] ' + what + '（' + stamp + ' 作者手动，已确认）\n', 'utf8');
        data = { ok: true, what };
        break;
      }
      case 'drift':
            data = await kbDrift(body.id);
            break;
          case 'envcheck':
            data = await envCheck();
            break;
          case 'installCorpus':
            data = await installCorpus();
            break;
          case 'envfix':
            data = await envFix(body || {});
            break;
          case 'setup': {
            const assets = await ensureAssets();
            const kbqs = [];
            const root = projectsRoot();
            for (const name of (existsSync(root) ? readdirSync(root) : [])) {
              const d = path.join(root, name);
              if (!existsSync(path.join(d, 'meta.json'))) continue;
              const r = await ensureKbq(d);
              if (r.updated) kbqs.push(name);
            }
            data = { assets, kbqUpdated: kbqs };
            break;
          }
          case 'global17':
            data = (body && typeof body.text === 'string')
              ? await global17Save(body)
              : await global17Read();
            break;
          case 'rules17':
            data = (body && body.action === 'toggle')
              ? await rules17Toggle(body)
              : await rules17List();
            break;
          case 'saveDraft':
          data = await saveDraft(body);
          break;
        case 'inspect':
            data = await inspectDraft(body || {});
            break;
          case 'drafts': {
            const meta = await loadMeta(body.id);
            const list = chapterFiles(meta);
            data = { drafts: list, baton: batonState(meta), next: nextChapterNo(meta), rootStray: strayDrafts(meta).length };
            if (body.withText && body.file) {
              try { data.text = readFileSync(path.join(draftsRoot(meta), body.file), 'utf8'); } catch { data.text = ''; }
            }
            break;
          }
          case 'collectDrafts': {
            const meta = await loadMeta(body.id);
            data = await collectDrafts(meta);
            break;
          }
          case 'outline': {
            const act = String((body && body.action) || 'list');
            const meta = await loadMeta(body.id);
            if (act === 'get') {
              const p = outlineFilePathed(meta, body.file);
              data = { file: body.file, path: p, text: existsSync(p) ? readFileSync(p, 'utf8') : '' };
            } else if (act === 'save') {
              // 新建的一律进 大纲/ 子目录（正文目录只放 chNNNN 稿，机器好认路径）。
              if (body.create && !String(body.file || '').includes('/')) body.file = '大纲/' + body.file;
              const p = outlineFilePathed(meta, body.file);
              // 新建时绝不许盖掉已存在的文件：之前「新建大纲」把 4,000 字的正文大纲
              // 直接覆盖成 74 字骨架，只能从会话日志里捞回来。
              if (body.create && existsSync(p)) {
                throw new ApiError('conflict', '这份大纲已经存在，没有覆盖：' + body.file);
              }
              if (body.create === false && !existsSync(p)) {
                throw new ApiError('not-found', '这份大纲不在了，先刷新列表：' + body.file);
              }
              await mkdir(path.dirname(p), { recursive: true });
              await writeFile(p, String(body.text || ''), 'utf8');
              data = { file: body.file, path: p, chars: String(body.text || '').length };
            } else {
              const { next, pick, all } = pickOutline(meta);
              data = { files: all, next, pick: pick ? pick.file : null };
            }
            break;
          }
          case 'cards':
            data = await cardList(body || {});
            break;
          case 'card':
            data = await cardGet(body || {});
            break;
          case 'saveCard':
            data = await cardSave(body || {});
            break;
          case 'baton': {
            const act = String((body && body.action) || 'get');
            data = act === 'save' ? await batonSave(body || {}) : await batonGet(body || {});
            break;
          }
          case 'llmprobe2': {
            const s = llmScope;
            if (!s || !s.llm) { data = { error: 'no llm service' }; break; }
            const dir = path.join(projectsRoot(), '人如妖，亦神-h7sk', 'corpus');
            let body = '';
            try { body = await readFile(path.join(dir, 'ch0001.txt'), 'utf8'); } catch (e) { data = { error: 'no corpus', dir }; break; }
            const prompt = '请把下面这一章整理成三句要点，每句不超过 20 字。\n\n' + body.slice(0, 3000);
            const call = await s.llm.prepareCall({ provider: 'deepseek-account', model: 'deepseek-flash', maxTokens: 1024, reasoningEffort: 'low' }, undefined, (c) => ({ ...c }));
            const counts = {};
            let text = '';
            for await (const chunk of call.stream({ ...call.config, messages: [{ id: 'p2', role: 'user', content: [{ type: 'text', text: prompt }], source: { kind: 'probe' } }], maxTokens: 1024 })) {
              const t = (chunk && chunk.type) || 'none';
              counts[t] = (counts[t] || 0) + 1;
              if (t === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
            }
            data = { chars: body.length, promptChars: prompt.length, counts, textLen: text.length, text: text.slice(0, 200) };
            break;
          }
          case 'llmprobe': {
            const s = llmScope;
            if (!s || !s.llm) { data = { error: 'no llm service' }; break; }
            let cfg = null;
            try {
              const am = s.agentDefaultModel;
              if (am) {
                for (const k of ['read', 'get', 'current']) {
                  if (typeof am[k] === 'function') { try { const g = am[k](); if (g && typeof g === 'object') { cfg = g; break; } } catch {} }
                }
                if (!cfg && am.config) cfg = am.config;
              }
            } catch {}
            const provider = (cfg && typeof cfg.provider === 'string' && cfg.provider) || 'deepseek-account';
            const model = (cfg && typeof cfg.model === 'string' && cfg.model) || 'deepseek-flash';
            let call = null;
            try {
              call = await s.llm.prepareCall({ provider, model, maxTokens: 200 }, undefined, (c) => ({ ...c }));
            } catch (error) {
              data = { provider, model, stage: 'prepare', error: String(error?.message || error), keys: cfg ? Object.keys(cfg) : null };
              break;
            }
            const options = { ...call.config, messages: [{ id: 'p1', role: 'user', content: [{ type: 'text', text: '只回四个字：收到就好' }], source: { kind: 'dsh-novel-kb-probe' } }], maxTokens: 200 };
            const seen = [];
            let text = '';
            try {
              for await (const chunk of call.stream(options)) {
                if (seen.length < 12) seen.push({ type: chunk && chunk.type, keys: chunk ? Object.keys(chunk) : null, text: chunk && typeof chunk.text === 'string' ? chunk.text.slice(0, 40) : undefined });
                if (chunk && chunk.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text;
                if (chunk && chunk.type === 'block-end' && chunk.block && chunk.block.type === 'text') text += chunk.block.text || '';
              }
            } catch (error) {
              data = { provider, model, stage: 'stream', error: String(error?.message || error), config: call.config, seen };
              break;
            }
            data = { provider, model, text, seen, configKeys: Object.keys(call.config || {}) };
            break;
          }
          case 'diagnose': {
            const factories = resolveSessionFactories(scope);
            const clientModules = (() => {
              try { return scope.get ? scope.get('clientModules') : undefined; } catch { return undefined; }
            })();
            let clientGraph = null;
            try {
              if (clientModules && typeof clientModules.graph === 'function') {
                const g = clientModules.graph();
                clientGraph = {
                  keys: Object.keys(g || {}),
                  entries: (g?.entries || g?.modules || []).map?.((e) => ({ id: e.id, package: e.package, platform: e.platform })),
                  failures: g?.failures,
                };
              } else {
                clientGraph = { available: false, hasService: !!clientModules };
              }
            } catch (error) {
              clientGraph = { error: String(error?.message || error) };
            }
            data = {
              factories: factories.map((f) => f.label),
              workspace: resolveWorkspace(body && body.cwd),
              root: projectsRoot(),
              clientGraph,
              clientReport: lastClientReport,
            };
            break;
          }
          case 'clientReport': {
            const rows = Array.isArray(body?.reports) ? body.reports : [body];
            for (const row of rows) {
              if (!row || typeof row !== 'object') continue;
              delete row.reports;
              lastClientReport.push(row);
            }
            if (lastClientReport.length > 40) lastClientReport = lastClientReport.slice(-40);
            data = { received: lastClientReport.length };
            break;
          }
          case 'remove': {
            const meta = await loadMeta(body.id);
            await rm(projectDir(meta.id), { recursive: true, force: true });
            data = { removed: meta.id };
            break;
          }
          default:
            throw new ApiError('not-found', `未知接口：${method || '(空)'}`, 404);
        }
        sendJson(res, 200, { ok: true, data });
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 500;
        try {
          if (!res.writableEnded) {
            sendJson(res, status, {
              ok: false,
              error: { code: error?.code || 'internal', message: String(error?.message || error) },
            });
          }
        } catch {
          /* 响应已经不可写（客户端断开/重复写），吞掉；这里再抛会把宿主进程带走 */
        }
      }
    };

    scope.effect?.(() => scope.webServer.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler,
    }), 'dsh-novel-kb: /novel-kb API routes');
  });
}
