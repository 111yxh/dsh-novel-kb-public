window.__ModuleLoader__.load({
  id: '@local/dsh-novel-kb',
  factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
    try {
      fetch(`${location.origin}/novel-kb/api/clientReport`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ stage: 'factory-enter', at: Date.now() }),
      }).catch(() => {});
    } catch (e) { /* 上报失败不影响插件 */ }
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useRef } = React;

    /** 随内容自动长高的输入框：写满了就往下扩，滚动条不出现。 */
    function AutoText({ value, onChange, placeholder, style, rows }) {
      const ref = useRef(null);
      const grow = () => {
        const el = ref.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = Math.max(30, el.scrollHeight + 2) + 'px';
      };
      useEffect(grow, [value]);
      return h('textarea', {
        ref,
        rows: rows || 1,
        value: value || '',
        placeholder,
        onChange: (e) => { onChange(e.target.value); grow(); },
        style: Object.assign({ resize: 'none', overflow: 'hidden', lineHeight: 1.6, fontFamily: 'inherit' }, style || {}),
      });
    }

    /** 面板里的小记忆（顶栏收起状态等）。localStorage 在沙箱/隐私模式下会抛，一律当没有。 */
    function localGet(key) {
      try { return window.localStorage.getItem(key); } catch (error) { return null; }
    }
    function localSet(key, value) {
      try { window.localStorage.setItem(key, value); } catch (error) { /* 忽略 */ }
    }

    /* --------------------------------------------------------------- 样式表 */

    // 只用一个前缀 nkb- 的局部样式表：hover / focus / 滚动条用内联样式做不到，
    // 颜色一律走 DSH 主题变量并带兜底，避免宿主换主题时看不见。
    const CSS = `
.nkb-root *{scrollbar-width:thin;scrollbar-color:color-mix(in srgb,currentColor 22%,transparent) transparent}
.nkb-root *::-webkit-scrollbar{width:6px;height:6px}
.nkb-root *::-webkit-scrollbar-track{background:transparent}
.nkb-root *::-webkit-scrollbar-thumb{background:color-mix(in srgb,currentColor 18%,transparent);border-radius:999px}
.nkb-root *::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,currentColor 32%,transparent)}
.nkb-root *::-webkit-scrollbar-corner{background:transparent}
.nkb-root{--fg:var(--dsh-text-primary,#e7e7e8);--fg2:color-mix(in srgb,currentColor 62%,transparent);
  --line:color-mix(in srgb,currentColor 14%,transparent);--line2:color-mix(in srgb,currentColor 8%,transparent);
  --soft:color-mix(in srgb,currentColor 5%,transparent);--soft2:color-mix(in srgb,currentColor 9%,transparent);
  --accent:var(--dsh-accent,#4a8cff);
  --bg:var(--dsw-alias-bg-layer-1,var(--dsw-alias-bg-base,#1b1b1f));
  display:flex;flex-direction:column;height:100%;min-height:0;color:var(--fg);font-size:13px;line-height:1.7}
.nkb-root *{box-sizing:border-box}
.nkb-btn{display:inline-flex;align-items:center;gap:5px;padding:5px 11px;border-radius:7px;border:1px solid var(--line);
  background:transparent;color:var(--fg);font-size:12px;line-height:1.5;cursor:pointer;transition:.14s ease;white-space:nowrap;font-family:inherit}
.nkb-btn:hover{background:var(--soft2);border-color:color-mix(in srgb,currentColor 26%,transparent)}
.nkb-btn:active{transform:translateY(.5px)}
.nkb-btn:disabled{opacity:.42;cursor:not-allowed}
.nkb-btn.pri{background:var(--accent);border-color:var(--accent);color:#fff}
.nkb-btn.pri:hover{filter:brightness(1.08)}
.nkb-btn.ghost{border-color:transparent;color:var(--fg2)}
.nkb-btn.ghost:hover{color:var(--fg)}
.nkb-sel option{background:#22242a;color:#e8e8ea}
.nkb-input{width:100%;padding:7px 10px;border-radius:7px;border:1px solid var(--line);background:transparent;
  color:var(--fg);font-size:12.5px;font-family:inherit;outline:none;transition:.14s}
.nkb-input::placeholder{color:color-mix(in srgb,currentColor 42%,transparent)}
.nkb-input:focus{border-color:color-mix(in srgb,var(--accent) 62%,transparent);background:var(--soft)}
.nkb-body{flex:1;min-height:0;display:flex;overflow:hidden}
.nkb-scroll{overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,currentColor 22%,transparent) transparent}
.nkb-scroll::-webkit-scrollbar{width:6px;height:6px}
.nkb-scroll::-webkit-scrollbar-track{background:transparent}
.nkb-scroll::-webkit-scrollbar-thumb{background:color-mix(in srgb,currentColor 18%,transparent);border-radius:999px}
.nkb-scroll::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,currentColor 34%,transparent)}
.nkb-card{border:1px solid var(--line);border-radius:10px;padding:12px 14px;background:var(--soft);transition:.16s;cursor:pointer}
.nkb-card:hover{border-color:color-mix(in srgb,var(--accent) 48%,transparent);background:var(--soft2);transform:translateY(-1px)}
.nkb-nav{width:212px;flex:0 0 212px;border-right:1px solid var(--line2);padding:8px 6px 14px;overflow-y:auto}
.nkb-flow{overflow-y:auto;overflow-x:hidden;scrollbar-width:thin}
.nkb-flow > .nkb-body{flex:0 0 auto;min-height:auto;overflow:visible;align-items:flex-start}
.nkb-flow .nkb-body > div:last-child{min-height:auto}
.nkb-flow .nkb-body .nkb-scroll{overflow:visible}
.nkb-flow .nkb-nav{overflow-y:auto;align-self:flex-start;position:sticky;top:0;padding-top:0;margin-top:0;
  border-right:1px solid var(--line2);background:var(--bg,#1b1b1f)}
.nkb-flow .nkb-navfilter{position:sticky;top:0}
/* 整页滚动模式下，精读进度条也跟着一起滚（它原来 sticky 在顶上，用户要它走） */
.nkb-flow > .nkb-sticky{position:static;backdrop-filter:none}
.nkb-flow > .nkb-head{position:sticky;top:0;z-index:9;background:var(--bg,#1b1b1f);
  box-shadow:0 6px 12px -10px rgba(0,0,0,.7)}
.nkb-flow > .nkb-head::before{content:'';position:absolute;left:0;right:0;top:-16px;height:16px;
  background:inherit}

.nkb-flow .nkb-doc{max-width:1100px}
.nkb-topbar{display:flex;align-items:center;gap:8px;padding:5px 14px;border-bottom:0;
  cursor:pointer;user-select:none;background:color-mix(in srgb,currentColor 3%,var(--bg,#1b1b1f))}
.nkb-topbar:hover{background:color-mix(in srgb,currentColor 7%,var(--bg,#1b1b1f))}
.nkb-navfilter{position:sticky;top:0;z-index:7;padding:2px 3px 8px;background:var(--bg,#1b1b1f);
  box-shadow:none;border-bottom:1px solid var(--line2)}
.nkb-navfilter .nkb-input{height:26px;min-height:26px}
/* 搜索框占 14+26+8=48px，从 -10px 起吸 → 底边正好在 38px；
   分组标题就钉在这条线下面，一起不动，中间不留空带 */
.nkb-hstick{position:sticky;top:36px;z-index:6;background:var(--bg,#1b1b1f);
  padding:8px 0 6px;margin:0}

.nkb-navfilter .nkb-input{font-size:11.5px;padding:5px 8px;border-radius:6px}

.nkb-navcount{margin-left:auto;font-size:10px;color:color-mix(in srgb,currentColor 46%,transparent);
  font-variant-numeric:tabular-nums;flex:0 0 auto}
.nkb-navitem{display:flex;align-items:center;gap:7px;padding:6px 9px;border-radius:7px;cursor:pointer;font-size:12.5px;
  color:var(--fg2);transition:.12s;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nkb-navitem:hover{background:var(--soft2);color:var(--fg)}
.nkb-navitem.on{background:color-mix(in srgb,var(--accent) 14%,transparent);color:var(--fg);font-weight:600}
.nkb-navitem.on .nkb-dot{background:var(--accent)}
.nkb-dot{width:5px;height:5px;border-radius:50%;background:color-mix(in srgb,currentColor 28%,transparent);flex:0 0 auto}
.nkb-bar{height:6px;border-radius:99px;background:color-mix(in srgb,currentColor 12%,transparent);overflow:hidden}
.nkb-barfill{height:100%;background:var(--accent,#4a8cff);transition:width .3s}
.nkb-sticky{position:sticky;top:0;z-index:6;padding:7px 14px;border-bottom:1px solid var(--line2);background:var(--bg,#1b1b1f);cursor:pointer}
.nkb-sticky:hover{background:color-mix(in srgb,currentColor 5%,var(--bg,#1b1b1f))}
.nkb-batch{min-width:26px;text-align:center;padding:3px 5px;border-radius:6px;font-size:10.5px;
  background:color-mix(in srgb,currentColor 8%,transparent);color:var(--fg2)}
.nkb-batch.part{background:color-mix(in srgb,#e0a92a 28%,transparent);color:var(--fg)}
.nkb-batch.on{background:color-mix(in srgb,#2ea36b 32%,transparent);color:var(--fg)}
.nkb-h{font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:color-mix(in srgb,currentColor 46%,transparent);
  padding:10px 9px 4px;font-weight:600}
  .nkb-md-h{font-weight:600;letter-spacing:.1px;line-height:1.6}
  .nkb-hint{font-size:11px;color:var(--fg2);margin-bottom:10px}
  .nkb-doc mark{background:color-mix(in srgb,var(--accent,#4a8cff) 28%,transparent);color:inherit;border-radius:3px;padding:0 1px}
  .nkb-histitem{cursor:pointer;font-size:12px;padding:5px 6px;border-radius:6px}
  .nkb-histitem:hover{background:var(--hover,rgba(255,255,255,.06))}
  .nkb-md-h1{font-size:18px;margin:2px 0 14px}
  .nkb-md-h2{font-size:15px;margin:22px 0 10px;padding-bottom:6px;border-bottom:1px solid var(--line2)}
  .nkb-md-h3{font-size:13.5px;margin:16px 0 8px;color:var(--dsh-accent,#4a8cff)}
  .nkb-md-h4{font-size:13px;margin:12px 0 6px}
  .nkb-md-p{font-size:13.4px;line-height:1.95;margin:2px 0}
  .nkb-md-gap{height:9px}
  .nkb-md-quote{margin:8px 0;padding:8px 12px;border-left:3px solid var(--line2);background:var(--soft);border-radius:0 6px 6px 0;font-size:12.6px;line-height:1.85;color:var(--fg2)}
  .nkb-md-list{margin:6px 0 10px;padding-left:20px;font-size:13.2px;line-height:1.9}
  .nkb-md-list li{margin:3px 0}
  .nkb-md-hr{border:none;border-top:1px solid var(--line2);margin:20px 0}
  .nkb-tablewrap{margin:12px 0 18px;overflow-x:auto;overflow-y:visible;max-width:100%;border:1px solid var(--line2);border-radius:8px}
  .nkb-table{border-collapse:collapse;width:100%;font-size:12.4px;line-height:1.75}
  .nkb-tablewrap::-webkit-scrollbar{height:8px}
.nkb-tablewrap::-webkit-scrollbar-thumb{background:color-mix(in srgb,currentColor 22%,transparent);border-radius:4px}
.nkb-table th{position:sticky;top:0;background:var(--soft);font-weight:600;text-align:left;padding:8px 11px;white-space:normal;border-bottom:1px solid var(--line2)}
  .nkb-table td{padding:8px 12px;vertical-align:top;border-bottom:1px solid color-mix(in srgb,currentColor 8%,transparent)}
  .nkb-table tbody tr:nth-child(even) td{background:color-mix(in srgb,currentColor 3.5%,transparent)}
  .nkb-table tbody tr:last-child td{border-bottom:none}
  .nkb-table tbody tr:hover td{background:var(--soft)}
  .nkb-table td:first-child{white-space:nowrap}
.nkb-table td:last-child{white-space:normal;word-break:break-word}
  .nkb-table td:first-child{font-weight:600}
  .nkb-table td:nth-child(3),.nkb-table td:nth-child(4){min-width:210px}
.nkb-hero{display:inline-flex;align-items:center;gap:6px;border-color:color-mix(in srgb,var(--accent) 55%,transparent);background:color-mix(in srgb,var(--accent) 13%,transparent);color:var(--accent);font-weight:600}
        .nkb-hero:hover{background:color-mix(in srgb,var(--accent) 22%,transparent)}
        .nkb-hero-ico{font-size:11px;line-height:1}
        .nkb-danger{margin:6px 18px 26px;padding:13px 15px;border:1px solid color-mix(in srgb,#e05252 42%,transparent);border-radius:9px;background:color-mix(in srgb,#e05252 7%,transparent)}
        .nkb-chip{padding:3px 11px;border-radius:999px;border:1px solid var(--line);font-size:11px;cursor:pointer;color:var(--fg2)}
        .nkb-chip:hover{border-color:var(--accent);color:var(--fg)}
        .nkb-chip-on{background:color-mix(in srgb,var(--accent) 18%,transparent);border-color:var(--accent);color:var(--accent);font-weight:600}
        .nkb-doc{padding:22px 30px 60px;max-width:860px;margin:0 auto;white-space:pre-wrap;word-break:break-word;
  font-size:13.5px;line-height:1.92;letter-spacing:.01em}
.nkb-pre{margin:0;padding:14px 16px;font-size:12px;line-height:1.7;font-family:ui-monospace,Menlo,Consolas,monospace;
  white-space:pre;overflow-x:auto;color:var(--fg2)}
.nkb-metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:10px;padding:16px 18px}
.nkb-metric{border:1px solid var(--line2);border-radius:10px;padding:11px 13px;background:var(--soft)}
.nkb-metric b{display:block;font-size:20px;font-weight:600;letter-spacing:-.01em;line-height:1.35}
.nkb-metric span{display:block;font-size:11px;color:var(--fg2);margin-top:2px}
.nkb-metric i{display:block;font-size:10.5px;font-style:normal;margin-top:5px;color:color-mix(in srgb,currentColor 45%,transparent)}
.nkb-ok{color:#3fae6a}.nkb-warn{color:#e0a23c}
.nkb-step{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line2);border-radius:10px;
  background:var(--soft);transition:.16s}
.nkb-step b{display:block;font-size:13px;font-weight:600}
.nkb-step p{margin:3px 0 0;font-size:11.5px;color:var(--fg2);line-height:1.75}
.nkb-num{flex:0 0 auto;width:23px;height:23px;border-radius:7px;display:flex;align-items:center;justify-content:center;
  font-size:12px;font-weight:600;background:color-mix(in srgb,var(--accent) 16%,transparent);color:var(--accent)}
.nkb-drop{border:1.5px dashed var(--line);border-radius:12px;padding:26px 20px;text-align:center;transition:.18s;cursor:pointer}
.nkb-drop:hover{border-color:color-mix(in srgb,var(--accent) 55%,transparent);background:var(--soft)}
.nkb-drop.on{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent)}
.nkb-toast{position:fixed;right:18px;bottom:18px;z-index:9999;display:flex;gap:8px;align-items:flex-start;
  padding:8px 12px;font-size:12px;max-width:360px;border-radius:8px;pointer-events:none;
  background:rgba(35,37,48,.96);border:1px solid var(--line2);box-shadow:0 8px 24px rgba(0,0,0,.35)}
.nkb-tag{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:20px;font-size:10.5px;
  border:1px solid var(--line);color:var(--fg2);background:var(--soft)}
.nkb-root.nkb-locked{overflow:hidden!important}
.nkb-root.nkb-locked>.nkb-body>.nkb-nav{overflow:hidden!important}
.nkb-mask{position:absolute;inset:0;background:color-mix(in srgb,#000 34%,transparent);display:flex;align-items:center;
  justify-content:center;z-index:60;backdrop-filter:blur(2px)}
.nkb-modal{width:min(760px,88%);max-height:84%;display:flex;flex-direction:column;border:1px solid var(--line);border-radius:14px;
  background:var(--dsh-bg-elevated,Canvas);padding:16px 18px;gap:12px;box-shadow:0 18px 48px color-mix(in srgb,#000 28%,transparent)}
/* ---- 界面刷新：更松弛的留白、圆角卡片、选中态胶囊 ---- */
.nkb-root{padding:2px 0}
.nkb-card{border-radius:12px;padding:14px 16px;transition:transform .14s ease,box-shadow .14s ease,border-color .14s ease}
.nkb-card:hover{transform:translateY(-1px);box-shadow:0 8px 20px color-mix(in srgb,#000 10%,transparent);border-color:color-mix(in srgb,var(--accent) 45%,transparent)}
.nkb-navitem{padding:6px 9px;border-radius:8px;transition:background .12s ease}
.nkb-navitem.on{background:color-mix(in srgb,var(--accent) 15%,transparent);box-shadow:inset 2px 0 0 var(--accent)}
.nkb-h{font-size:9.5px;letter-spacing:1.6px;opacity:.72;margin:16px 0 6px}
.nkb-btn{border-radius:8px;padding:5px 11px;transition:background .12s ease,border-color .12s ease}
.nkb-step{border-radius:11px;padding:12px 14px;background:color-mix(in srgb,currentColor 3.5%,transparent);border:1px solid var(--line2)}
.nkb-metric{border-radius:11px;padding:12px 14px}
.nkb-sticky{border-bottom:1px solid var(--line2);background:color-mix(in srgb,var(--dsh-bg,Canvas) 92%,transparent);backdrop-filter:blur(6px)}
.nkb-modal{border-radius:16px}
`;

    /* ------------------------------------------------------------------ API */

    function report(payload) {
      try {
        fetch(`${location.origin}/novel-kb/api/clientReport`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ at: new Date().toISOString(), ...payload }),
        }).catch(() => {});
      } catch { /* 上报失败不影响功能 */ }
    }

    async function call(method, body) {
      const res = await fetch(`${location.origin}/novel-kb/api/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      });
      const json = await res.json().catch(() => ({ ok: false, error: { message: '响应不是 JSON' } }));
      if (!json.ok) throw new Error((json.error && json.error.message) || `请求失败（${res.status}）`);
      return json.data;
    }

    /* 搜索高亮：只在非编辑态、有查询词时走这条，纯文本切片，不解析 Markdown。 */
    function renderHighlighted(text, q) {
      if (!q) return renderMarkdown(text);
      const src = String(text || '');
      const key = q.toLowerCase();
      const parts = [];
      const blocks = src.split(/\n{2,}/);
      let hits = 0;
      blocks.forEach((blk, bi) => {
        const low = blk.toLowerCase();
        let at = 0;
        let idx = low.indexOf(key, at);
        if (idx < 0) {
          parts.push(h('p', { key: 'p' + bi, className: 'nkb-md-p' }, blk));
          return;
        }
        const seg = [];
        let k = 0;
        while (idx >= 0) {
          if (idx > at) seg.push(blk.slice(at, idx));
          seg.push(h('mark', { key: 'm' + bi + '_' + k }, blk.slice(idx, idx + key.length)));
          hits += 1;
          k += 1;
          at = idx + key.length;
          idx = low.indexOf(key, at);
        }
        if (at < blk.length) seg.push(blk.slice(at));
        parts.push(h('p', { key: 'p' + bi, className: 'nkb-md-p' }, seg));
      });
      return h(React.Fragment, null,
        h('div', { className: 'nkb-hint' }, `「${q}」命中 ${hits} 处`),
        ...parts);
    }

    /* ---------------------------------------------------------------- 小件 */

    function Icon(size) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true', style: { display: 'block' } },
        h('path', { d: 'M4 4.5A1.5 1.5 0 0 1 5.5 3H10l1.6 2H18a1.5 1.5 0 0 1 1.5 1.5v12A1.5 1.5 0 0 1 18 20H5.5A1.5 1.5 0 0 1 4 18.5z', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
        h('path', { d: 'M8 11h7M8 15h5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }));
    }

    function Btn(props) {
      const cls = 'nkb-btn' + (props.kind === 'pri' ? ' pri' : props.kind === 'ghost' ? ' ghost' : '');
      const rest = { ...props };
      delete rest.kind;
      delete rest.children;
      return h('button', { ...rest, className: cls, type: 'button' }, props.children);
    }

    function Tag(props) {
      return h('span', { className: 'nkb-tag' }, props.children);
    }

    function fmt(n) {
      if (typeof n !== 'number' || !isFinite(n)) return '—';
      return n >= 10000 ? (n / 10000).toFixed(n >= 100000 ? 0 : 1) + ' 万' : String(n);
    }

    const WS_KEY = 'dsh-novel-kb:workspace';
    const AUTODEEP_KEY = 'dsh-novel-kb:autodeep';
    // uiWorkspace 是 DSH 的导航服务（选会话 / 开工作区）。它可能晚于本插件就绪，
    // 所以运行时 inject 而不是写进 exports.inject —— 写进去会让整个插件等它。
    let uiWs = null;
    let wsSvc = null;
    function adoptServices(ctx) {
      // 运行时 inject：这两个服务由 DSH 的 workspace UI 提供，可能晚于本插件就绪；
      // 写进 exports.inject 会让整个插件等它们，侧边栏入口反而注册不上。
      try {
        ctx.inject(['uiWorkspace'], (scope) => {
          uiWs = scope.uiWorkspace;
          report({ stage: 'uiWorkspace-ready' });
        });
      } catch (error) {
        report({ stage: 'uiWorkspace-inject-failed', error: String((error && error.message) || error) });
      }
      try {
        ctx.inject(['workspaces'], (scope) => {
          wsSvc = scope.workspaces;
          report({ stage: 'workspaces-ready' });
        });
      } catch (error) {
        report({ stage: 'workspaces-inject-failed', error: String((error && error.message) || error) });
      }
    }
    function workspaceIdOf(created) {
      if (!created) return null;
      if (typeof created.workspaceId === 'string') return created.workspaceId;
      if (created.workspace && typeof created.workspace.workspaceId === 'string') return created.workspace.workspaceId;
      if (typeof created.id === 'string') return created.id;
      return null;
    }
    async function ensureWorkspaceId(path) {
      if (!wsSvc) return null;
      try {
        if (typeof wsSvc.create === 'function') {
          const made = await wsSvc.create({ path });
          const id = workspaceIdOf(made);
          if (id) return id;
        }
      } catch (error) {
        report({ stage: 'workspace-create-failed', error: String((error && error.message) || error) });
      }
      try {
        const listed = wsSvc.list && typeof wsSvc.list.getSnapshot === 'function' ? wsSvc.list.getSnapshot() : null;
        const items = (listed && listed.items) || [];
        const hit = items.find((item) => String(item.path || '').toLowerCase() === String(path || '').toLowerCase());
        return hit && hit.workspaceId ? hit.workspaceId : null;
      } catch (error) {
        report({ stage: 'workspace-list-failed', error: String((error && error.message) || error) });
        return null;
      }
    }
    // 原生路径：DSH 自己的「New Session in workspace」——建会话 + 连工作区 + 切视图 +
    // 把提示词预填进输入框，一次完成（dsh-guizang-design 用的就是这条）。
    async function openNative(path, prompt) {
      if (!uiWs || typeof uiWs.startSession !== 'function') return 'no-uiWorkspace';
      const workspaceId = await ensureWorkspaceId(path);
      if (!workspaceId) return 'no-workspace';
      uiWs.startSession(workspaceId, { prompt, whenDraftExists: 'replace' });
      report({ stage: 'session-native', workspaceId, path });
      return 'ok';
    }
    function jumpToSession(sessionId) {
      if (!sessionId) return 'no-id';
      if (!uiWs || typeof uiWs.openSession !== 'function') return 'no-service';
      try {
        uiWs.openSession(sessionId);
        report({ stage: 'session-jump', sessionId });
        return 'ok';
      } catch (error) {
        report({ stage: 'session-jump-failed', sessionId, error: String((error && error.message) || error) });
        return 'failed';
      }
    }
    function readWs() {
      try { return window.localStorage.getItem(WS_KEY) || ''; } catch { return ''; }
    }
    function writeWs(value) {
      try { window.localStorage.setItem(WS_KEY, value || ''); } catch { /* 隐私模式忽略 */ }
    }
    const LAST_KEY = 'dsh-novel-kb:last';
    function readLast() {
      try { return window.localStorage.getItem(LAST_KEY) || ''; } catch { return ''; }
    }
    function writeLast(id) {
      try { window.localStorage.setItem(LAST_KEY, id || ''); } catch { /* 忽略 */ }
    }

    // 与 fq/check_style.py 同口径的门禁区间：落在区间内才算"像原文"
    const GATE = [
      ['段均字数', 15, 32, '', '每个自然段平均多少字'],
      ['单句成段百分比', 55, 88, '%', '一句话独立成段的比例（作者的呼吸感）'],
      ['纯对话段百分比', 4, 26, '%', '整段只有一句台词的密度'],
      ['景物段百分比', 25, 46, '%', '没有人物、没有对话的环境描写'],
      ['每千字半角三点', 5, 999, '', '「...」而非「……」的偏好'],
    ];

    const DOC_KEYS = [
      ['00-入口', '入口', '这个知识库怎么用'],
      ['01-世界与主线', '世界·主线', '力量体系、势力、五卷结构、结局状态'],
      ['02-男主角', '男主角', '他的经历线、语言、称呼、身体与先例门槛'],
      ['03-女主角', '女主角', '她的经历线、语言、称呼、身体与先例门槛'],
      ['04-群像', '群像', '配角关系网、出场量与下场'],
      ['05-感情线', '感情线', '关系位移表、亲密上限、做过/没做过'],
      ['06-文体基线', '文体基线', '分卷指标、标点硬规则、禁用清单'],
      ['07-写作规程', '写作规程', '动笔六步、自检清单、情绪与距离'],
      ['09-成长与阶段', '成长与阶段', '成长档位、情感阶段：门槛不是禁令'],
      ['10-能力与常识', '能力与常识', '能力可用性、世界常识、哪些是自由区'],
      ['_changes', '变更日志', '续写产生的新设定：人物状态 / 能力 / 新角色 / 世界 / 关系'],
  ['11-描写示范', '描写示范', '原文三档原句：环境/身体/情绪/日常，照着写不照着套'],
      ['13-默认值体检', '默认值体检', '26 类生活证据与空位：写场景前先看这一页'],
      ['14-女主角外貌', '女主角外貌', '原文确证 / 写法规矩 / 空位（脸型眼型胸腿脚衣着）'],
      ['15-物件与日常', '物件与日常', '物件编年史 / 时间与季节 / 没说出口的话'],
      ['16-人味基线', '人味基线', '两本原作的人味上限、零容忍清单、怎么看像不像 AI'],
  ['18-伏笔与债', '伏笔与债', '埋了什么、打算哪章收、账龄多少'],
    ];

    /* ---------------------------------------------------------------- 面板 */

    /* --------------------------------------------------------------- 技能库 */
    // 每个技能 = 一句"要 agent 干什么" + 现成的资料路径 + 可继续补充的个性化需求。
    // 点技能 → 提示词预填 → 在这里补需求 → 开新对话（新会话第一句就是它）。
    // 每个技能都对应 ~/.dsh/skills 下一个真实存在的 skill（可用 /名字 触发）。
    // 面板只负责：把 /技能名 + 知识库绝对路径 + 你的那句需求 拼成一句短提示词。
    const SKILLS = [
      {
        id: 'side',
        name: '编写番外',
        tag: '外',
        group: '番外',
        skill: 'novel-kb-side-story',
        desc: '写一篇独立的单元剧：篇内连贯、篇间不必接续，落在 续写稿/<书名>/番外集/<篇名>/。不算正文章数。',
        need: '想要什么场景、谁的视角、多长、甜的/苦的/日常的，要不要指定篇名',
      },
      {
        id: 'continue',
        name: '续写正文',
        tag: '写',
        group: '正文',
        skill: 'novel-kb-continue',
        desc: '按原作文风往下写：先取语料锚点，再动笔，交付前跑指标门禁。',
        need: '写第几章、什么场景、谁的视角、要不要推进感情、长度多少',
      },
      {
        id: 'outline',
        name: '续写大纲',
        tag: '谋',
        group: '正文',
        skill: 'novel-kb-outline',
        desc: '往后规划若干章：主线阶段、感情节拍、线头回收，一章一句。',
        need: '规划多少章、要不要跳时间、要不要写婚后、保留多少压迫感',
      },
      {
        id: 'deai',
        name: '去 AI 味',
        tag: '改',
        group: '正文',
        skill: 'novel-kb-deai',
        desc: '稿子已写好、只去 AI 味：三遍（删 / 换 / 错位），情节与人物口吻不动，交稿报「改前 N → 改后 M」。',
        need: '哪一篇/哪一章、哪几句最假、能不能动对话、要不要保留排比',
      },
      {
        id: 'rewrite',
        name: '改写剧情',
        tag: '改',
        group: '正文',
        skill: 'novel-kb-rewrite',
        desc: '指定章节区间重写：改动机、改节奏、改推进，人物声音不动。',
        need: '第几章到第几章、哪一段、为什么想改、想改成什么样',
      },
      {
        id: 'diagnose',
        name: '拆书诊断',
        tag: '读',
        group: '诊断',
        skill: 'novel-kb-diagnose',
        desc: '结构 / 人物弧光 / 感情台阶 / 未兑现伏笔，四份带章号的结论。',
        need: '你最想搞清楚的那一件事（例如为什么结局没吻）',
      },
      {
        id: 'refine',
        name: '精修知识库',
        tag: '补',
        group: '知识库',
        skill: 'novel-kb-refine',
        desc: '把七份文档里标「待精修」的段落读原文补实：性格、动机、伏笔。',
        need: '先补哪几份（默认全补）、要不要顺手把长句都改成能直接引用的原句',
      },
      {
        id: 'corpus',
        name: '抽语料卡',
        tag: '料',
        group: '知识库',
        skill: 'novel-kb-corpus',
        desc: '从索引里抽同类场景原文 + 台词，做成一张能抄语感的卡。',
        need: '要哪一类（夜与灯 / 吃饭 / 触碰 / 沉默 / 雨 / 酒 / 哭 …）',
      },
    ];

    // 规程装在 <工作区>/.dsh/skills，是本项目的注册技能：
    // 在小说创作的会话里可以像普通技能一样按名字触发，别的项目看不到（天然隔离）。
    // 情节卡：用户填的几个格子，最后拼成 6-8 行，不是一大段散文。
    // 番外不注入大纲，所以情节卡里也不给它选大纲。
    const isSideOk = (sk) => sk !== 'novel-kb-side-story';

    const BRIEF_FIELDS = [
      ['origin', '这一集从哪开始（番外专用）', '正文 948 之后第二天／去年冬天，她还没改口', 'side'],
      ['time', '时间', '948 之后第二天清晨 / 七月中旬的晚上'],
      ['place', '地点', '广城公寓·厨房 / 学校后门 / 卧龙山'],
      ['plot', '大致情节', '他做糖醋排骨，她在旁边择菜，中间停一次电'],
      ['look', '外貌侧重（勾了才写）', '只看脸／只看脚／只写衣着；留空=自由发挥'],
      ['gazeWho', '欲念段·谁在看（可留空）', '写一个具体的人（名字或身份，如：同事／一个醉汉）；留空=这一章不写这种段'],
      ['gazeAt', '欲念段·看哪一处', '看腿／看领口／看脚踝'],
      ['gazeDebt', '欲念段·留下什么后果', '他后来被人堵在巷子里／她记住了这张脸'],
      ['nextWant', '下一章想往哪走（可留空）', '留空就按 05 与大纲自定；填了就按它留钩'],
      ['words', '篇幅', '约 2500 字'],
      ['hook', '想停在哪', '她说了半句没说完'],
    ];
    function briefBlock(b, loose) {
      if (!b) return [];
      const out = [];
      const put = (k, v) => { const s = String(v || '').trim(); if (s) out.push(k + '：' + s); };
      const origin = String(b.origin || '').trim();
      if (loose && origin) {
        out.push('时间线起点：' + origin + '（这一集就从这一刻开始；起点之前发生过什么按知识库推，**不许改这个起点**）');
      }
      put('时间', b.time);
      put('地点', b.place);
      put('大致情节', b.plot);
      const lookOn = !!b.lookOn;
      const look = String(b.look || '').trim();
      if (lookOn) {
        out.push('外貌描写：这一篇要写。先调用 /novel-heroine-look —— A 层照 14 号底档的当前版本，C 层照这一场；交稿按它的自查报数。');
        out.push(look ? '外貌侧重：' + look : '外貌侧重：自由发挥（挑这一场里有意义的一两处，别报简历）');
      } else {
        out.push('外貌描写：无要求（想写就写；真要写就调用 /novel-heroine-look）');
      }
      const w = String(b.words || '').trim();
      if (w) out.push('篇幅：约 ' + w.replace(/^约\s*/, '') + ' 字');
      else if (loose) out.push('篇幅：不限，按这一篇内容需要来（番外可以比正文长）');
      put('停在哪', b.hook);
      const gw = String(b.gazeWho || '').trim();
      if (gw) {
        out.push('欲念段（用户要的，必须写）：谁在看＝' + gw
          + (String(b.gazeAt || '').trim() ? ' · 看哪儿＝' + String(b.gazeAt).trim() : '')
          + ' · 视角锁在起念的人身上，写他盯住哪一处与身体反应；她若察觉给一个反应。');
        out.push('这一段的后果（必须留债，后文要还）：' + (String(b.gazeDebt || '').trim() || '未指定——你自己定一个可复述的后果，并在回执里写出来'));
      } else {
        out.push('欲念段：不写（用户没要求，不要自己加）');
      }
      const nw = String(b.nextWant || '').trim();
      if (nw) out.push('下一章想往哪走：' + nw + '（这一章结尾往这个方向留钩，但不许提前写完它）');
      return out.length ? [''].concat(out) : [];
    }


    let NUDGE_TEXT = '';

    function skillPrompt(i, s, need, brief) {
      const tail = (need || '').trim();
      const isSide = s.id === 'side' || s.skill === 'novel-kb-side-story';
      const lines = ['/' + s.skill, '', '知识库：`' + i.dir + '`'];
      if (NUDGE_TEXT && !isSide) {
        lines.push('');
        lines.push('动笔前跑这两条，把输出贴进回执：');
        for (const one of NUDGE_TEXT.split('\n')) if (one.trim()) lines.push('- ' + one.trim());
      }

      if (isSide) {
        // 番外：只给这一集，不提别的集，也不提接力条——提了它就会去读。
        lines.push('这一集：`' + (i.sideDir || i.dir) + '\\<集名>\\`（用户没指定集名就新开一个，不要浏览番外集根目录，同级别的集与你无关）');
        lines.push('篇文件：`番外集\\<集名>\\<篇名>.md`，开头写 `# 番外·<篇名>`，**不许出现"第N章"**（正文章号只到 947）');
        lines.push('只读：`kb/02-男主角.md`、`kb/03-女主角.md`、`kb/05-感情线.md`、`kb/06-文体基线.md`、`kb/07-写作规程.md`、本集 `00-这一集.md` 与本集已写篇。**其余一律不读**：别的番外集、任何记正文进度的文件、整本原文。');
        lines.push('独立性：这一篇只与知识库和本集有关，别的集里写过什么不参与判断。');

      }

      if ((s.skill === 'novel-kb-continue' || s.skill === 'novel-kb-rewrite' || s.skill === 'novel-kb-deai') && i.outputDir) {
        // 正文统一在 <成稿目录>\正文\；番外另在 番外集\，互不混。
        lines.push('正文目录：`' + i.outputDir + '\\正文\\`（正文一律写这里；大纲在 \\大纲\\，番外另在 \\番外集\\）');
      }
      if (s.skill === 'novel-kb-continue' && i.outputDir) {
        // 废弃稿目录：读进去就会把废设定当既定事实带回来。
        lines.push('**不看 `' + i.outputDir + '\\_废除\\`**：那是废弃稿，任何情况下都不许打开、不许参照、不许引用它的情节或设定。');
      }
      if (s.skill === 'novel-kb-deai' && i.outputDir) {
        // 改稿技能只拿到文件名，没有目录就找不到稿子。
        lines.push('成稿目录：`' + i.outputDir + '`');
      }
      const wantOl = brief && brief.outline;
      if (!isSide) {
        if (wantOl === 'none') lines.push('大纲：这一章不用大纲，按 `kb/08-接力条.md` 的下一步自己定');
        else if (wantOl) {
          const abs = (i.outputDir || '') + '\\' + String(wantOl).replace(/\//g, '\\');
          lines.push('大纲：先读这一份，按它写，不许越界；对不上就报，别硬套');
          lines.push('@' + abs);
        } else lines.push('大纲：自动判断（有覆盖本章的就按它，没有就按接力条）');
      }
      // 写法文档：直接 @ 文件，不在这里复述档位释义——复述会跟文档走偏。
      lines.push(...briefBlock(brief, isSide));
      lines.push('');
      if (!tail) {
        lines.push('（没有别的了，按规程默认做完，先给我一版我能改的）');
      } else if (tail.length > 200 || tail.indexOf('\n') >= 0) {
        // 体检报告这类长文本：单独成段，否则挤成一行、agent 容易只看到前半句。
        lines.push('');
        lines.push('其他要求（照这段执行，不要自己改判据）：');
        lines.push(tail);
      } else {
        lines.push('其他要求：' + tail);
      }
      return lines.join('\n');
    }

    // ---- 极简 Markdown 渲染：只处理标题 / 表格 / 引用 / 列表 / 分割线 / 粗体 ----
    // 面板原来是纯文本 pre-wrap，表格只能看到一排竖线，很难看。这里按行解析，
    // 用 flex/grid 把表格排成真正的表格，其余内容保持原样阅读节奏。
    function inlineMd(text, key) {
      const parts = [];
      const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
      let last = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) parts.push(text.slice(last, m.index));
        const tok = m[0];
        if (tok.startsWith('**')) parts.push(h('b', { key: `b${key}-${m.index}` }, tok.slice(2, -2)));
        else parts.push(h('code', { key: `c${key}-${m.index}`, style: { background: 'var(--soft)', padding: '1px 4px', borderRadius: 4, fontSize: '0.94em' } }, tok.slice(1, -1)));
        last = m.index + tok.length;
      }
      if (last < text.length) parts.push(text.slice(last));
      return parts;
    }

    function renderMarkdown(src) {
      const lines = String(src || '').split('\n');
      const out = [];
      let i = 0;
      let key = 0;
      while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();
        // 表格：当前行以 | 开头且下一行是 |---|
        if (/^\|/.test(trimmed) && i + 1 < lines.length && /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())) {
          const head = trimmed.replace(/^\||\|$/g, '').split('|').map((s) => s.trim());
          const body = [];
          i += 2;
          while (i < lines.length && /^\|/.test(lines[i].trim())) {
            body.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map((s) => s.trim()));
            i += 1;
          }
          out.push(h('div', { key: `t${key++}`, className: 'nkb-tablewrap' },
            h('table', { className: 'nkb-table' },
              h('thead', null, h('tr', null, head.map((c, ci) => h('th', { key: ci }, inlineMd(c, `${key}-h${ci}`))))),
              h('tbody', null, body.map((row, ri) => h('tr', { key: ri },
                row.map((c, ci) => h('td', { key: ci }, inlineMd(c, `${key}-${ri}-${ci}`)))))))));
          continue;
        }
        if (/^#{1,4}\s/.test(trimmed)) {
          const level = trimmed.match(/^#+/)[0].length;
          const text = trimmed.replace(/^#+\s*/, '');
          out.push(h('div', { key: `h${key++}`, className: `nkb-md-h nkb-md-h${level}` }, inlineMd(text, `h${key}`)));
          i += 1;
          continue;
        }
        if (/^>\s?/.test(trimmed)) {
          const buf = [];
          while (i < lines.length && /^>\s?/.test(lines[i].trim())) { buf.push(lines[i].trim().replace(/^>\s?/, '')); i += 1; }
          out.push(h('div', { key: `q${key++}`, className: 'nkb-md-quote' }, inlineMd(buf.join(' '), `q${key}`)));
          continue;
        }
        if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
          const ordered = /^\d+\./.test(trimmed);
          const items = [];
          while (i < lines.length && (/^[-*]\s+/.test(lines[i].trim()) || /^\d+\.\s+/.test(lines[i].trim()) || /^\s{2,}\S/.test(lines[i]))) {
            const raw = lines[i];
            if (/^\s{2,}\S/.test(raw) && items.length) items[items.length - 1] += ` ${raw.trim()}`;
            else items.push(raw.trim().replace(/^([-*]|\d+\.)\s+/, ''));
            i += 1;
          }
          out.push(h(ordered ? 'ol' : 'ul', { key: `l${key++}`, className: 'nkb-md-list' },
            items.map((it, ii) => h('li', { key: ii }, inlineMd(it, `l${ii}`)))));
          continue;
        }
        if (/^-{3,}$/.test(trimmed)) { out.push(h('hr', { key: `r${key++}`, className: 'nkb-md-hr' })); i += 1; continue; }
        if (!trimmed) { out.push(h('div', { key: `s${key++}`, className: 'nkb-md-gap' })); i += 1; continue; }
        out.push(h('div', { key: `p${key++}`, className: 'nkb-md-p' }, inlineMd(line, `p${key}`)));
        i += 1;
      }
      return out;
    }
    function Panel() {
      const [state, setState] = useState({
        loading: true, projects: [], root: '',
        active: null, docs: {}, stats: null, dir: '',
        docKey: '00-入口', editing: false, draft: '',
        busy: '', error: '', note: '',
        promptModal: null,
    inspect: null,
    outline: null, outlineEditing: false,
    drafts: null,
    draftsRootStray: 0,
    rules17: null,
    baton: null,
    draftText: null,
    inspectMap: {},
        skillModal: null,
        workspace: readWs(),
        plan: null, cardsDir: '', cards: [], deepFilled: 0, deepPending: 0, estimate: null, deepAfter: null,
        worker: null, workerRunning: false,
        cardNo: null, cardDraft: '', cardEditing: false, cardQuery: '', side: null,
        baton: null, batonDraft: '', batonModal: false,
        q: '', hist: null, histKey: '', histText: '', histPick: '', sideFile: null, histMode: null, readFile: null, clicks: 0,
      });
      const [newName, setNewName] = useState('');
      const [chars, setChars] = useState('');
      const [leadBoy, setLeadBoy] = useState('');
      const [leadGirl, setLeadGirl] = useState('');
      const [leadEdit, setLeadEdit] = useState({ boy: '', girl: '' });
      const [prices, setPrices] = useState({ inHit: '', inMiss: '', out: '' });
      // 错峰：prices 存高峰价，pricesOff 存空闲价（北京时间 00:30–08:30，V3 五折）
      const [pricesOff, setPricesOff] = useState({ inHit: '', inMiss: '', out: '' });
      const [peakNow, setPeakNow] = useState(false);
        // 顶栏（工作区/男女主/入库体检/单价/下限/接力条）可整体收起，只留一行把手。
      // 记在 localStorage 里，下次进来还是你上次的样子。
      const [topOpen, setTopOpen] = useState(() => {
        try { return localGet('nkb:topOpen') !== '0'; } catch { return true; }
      });
      // 整页滚动：竖着滚的是整个面板（顶栏、设置行、左栏、正文一起走），
      // 不是只有正文那一格在滚。默认开；想看分栏就把把手右侧的按钮点回去。
      const [pageFlow, setPageFlow] = useState(() => {
        try { return localGet('nkb:pageFlow') !== '0'; } catch { return true; }
      });
      const toggleFlow = () => {
        const next = !pageFlow;
        setPageFlow(next);
        try { localSet('nkb:pageFlow', next ? '1' : '0'); } catch { /* 忽略 */ }
      };
      const toggleTop = () => {
        const next = !topOpen;
        setTopOpen(next);
        try { localSet('nkb:topOpen', next ? '1' : '0'); } catch { /* 忽略 */ }
      };
      const [autoDeep, setAutoDeep] = useState(() => {
        try { return (localStorage.getItem(AUTODEEP_KEY) || '1') === '1'; } catch { return true; }
      });
      const [pathText, setPathText] = useState('');
      const [pending, setPending] = useState(null);
      const [dragging, setDragging] = useState(false);
      const [copied, setCopied] = useState(false);
      const fileRef = useRef(null);

      const patch = useCallback((p) => setState((s) => ({ ...s, ...p })), []);
      // 体检结果的镜面 ref：runInspect 可能在同一个渲染帧里连续写多次，
      // 用 state 里的值当底会拿到旧的，一写就把别的章抹成「未体检」。
      const mapRef = useRef({});
      // 点技能时先给一版短提示词（秒开），随后向宿主取完整版（含读什么/大纲/接续锚），
      // 取到就原地换掉。这里缓存每个技能拿到的完整底稿，输入需求时重算也用它。
      const stateRef = useRef(state);
      stateRef.current = state;

      const refresh = useCallback(async () => {
        try {
          const data = await call('list');
          patch({ projects: data.projects, root: data.root, loading: false, error: '' });
        } catch (error) {
          patch({ loading: false, error: String(error.message || error) });
        }
      }, [patch]);

      useEffect(() => { refresh(); }, [refresh]);

      useEffect(() => {
        let alive = true;
        call('workspace', { cwd: readWs() })
          .then((data) => { if (alive && !readWs()) patch({ workspace: data.path }); })
          .catch(() => {});
        return () => { alive = false; };
      }, [patch]);

    
  const loadChk = useCallback(async (id) => {
    if (!id) return;
    try {
      const d = await call('defaults', { id, per: 4 });
      patch({ chk: d });
    } catch (err) {
      patch({ chk: { error: String(err.message || err) } });
    }
  }, [patch]);
  const loadCost = useCallback(async (id, kind) => {
    if (!id) return;
    try {
      const d = await call('cost', { id, kind: kind || '日常', words: 2500 });
      patch({ cost: d, costKind: kind || '日常' });
    } catch (err) {
      patch({ cost: { error: String(err.message || err) } });
    }
  }, [patch]);
  const fillDefault = useCallback(async (group) => {
    const id = state.active && state.active.id;
    const value = ((state.fill || {})[group] || '').trim();
    if (!id || !value) return;
    try {
      await call('fillDefault', { id, group, value });
      patch({ note: '已写进 10-能力与常识：' + group + ' → ' + value, fill: Object.assign({}, state.fill || {}, { [group]: '' }) });
      await loadChk(id);
    } catch (err) {
      patch({ note: '写入失败：' + String(err.message || err) });
    }
  }, [state.active, state.fill, patch, loadChk]);

  const loadBaton = useCallback(async (id) => {
        if (!id) { patch({ baton: null }); return; }
        try {
          const data = await call('baton', { action: 'get', id });
          patch({ baton: data });
        } catch (error) {
          patch({ baton: null });
        }
      }, [patch]);

      const openProject = useCallback(async (id) => {
        patch({ busy: '打开知识库…', error: '', note: '' });
        try {
          const data = await call('get', { id });
          patch({ side: null });
          call('drafts', { id: data.meta.id }).then((d) => patch({ drafts: d.drafts || [], baton: d.baton || null, next: d.next, draftsRootStray: d.rootStray || 0 })).catch(() => {});
          call('outline', { id: data.meta.id, action: 'list' })
            .then((d) => patch({ outline: { files: d.files || [], pick: d.pick || '', text: '', next: d.next, dirty: false } }))
            .catch(() => {});
      call('side', { id: data.meta.id }).then((d) => patch({ side: d })).catch((e) => patch({ side: { sets: [], error: String((e && e.message) || e) } }));
      patch({
        active: Object.assign({}, data.meta, { skillsDir: data.skillsDir, dir: data.dir }),
        docs: data.docs, stats: data.stats, dir: data.dir,
        docKey: '00-入口', editing: false, busy: '', cardNo: null, cardDraft: '',
        // 体检结果按项目存在本机：重进项目时读回来，不会显示成「未体检」
        // 体检结果两份：宿主落盘的 index/inspect.json（重进插件也还在）+ 本机缓存
        inspectMap: (() => {
          try {
            const raw = localGet('nkb:inspect:' + data.meta.id);
            return { ...(data.inspectMap || {}), ...(raw ? JSON.parse(raw) : {}) };
          } catch { return { ...(data.inspectMap || {}) }; }
        })(),
      });
          const leads = (data.meta && data.meta.leads) || {};
          setLeadEdit({ boy: leads.boy || '', girl: leads.girl || '' });
          call('prices', { action: 'get', id: data.meta.id }).then((d) => {
            const p = (d && d.prices) || {};
            setPrices({ inHit: p.inHit ?? '', inMiss: p.inMiss ?? '', out: p.out ?? '' });
            const o = (d && d.pricesOff) || {};
            setPricesOff({ inHit: o.inHit ?? '', inMiss: o.inMiss ?? '', out: o.out ?? '' });
            if (d && typeof d.peakNow === 'boolean') setPeakNow(d.peakNow);
          }).catch(() => {});
          writeLast(data.meta.id);
          loadDeep(data.meta.id);
          loadBaton(data.meta.id);
        } catch (error) {
          patch({ busy: '', error: String(error.message || error) });
        }
      }, [patch]);

      const doImport = useCallback(async (text, name) => {
        if (!text) return;
        patch({ busy: '正在切章、建索引…（百万字大约十几秒）', error: '', note: '' });
        try {
          const list = chars.split(/[，,、\s]+/).map((s) => s.trim()).filter(Boolean);
          const data = await call('import', { name: name || '未命名作品', text, characters: list, leadBoy: leadBoy.trim(), leadGirl: leadGirl.trim() });
          await refresh();
          await openProject(data.meta.id);
          patch({
            note: `已导入 ${data.meta.chapterCount} 章 / ${data.meta.wordCount} 字：索引、场景切片、七份文档骨架都好了。` +
              (autoDeep ? '马上开工精读，请稍等（会新开一个会话）。' : '下一步去「精读卡片」点开始精读，或去「提示词」开新对话。'),
            deepAfter: autoDeep ? data.meta.id : null,
          });
        } catch (error) {
          patch({ error: String(error.message || error) });
        } finally {
          patch({ busy: '', pending: null });
        }
      }, [chars, leadBoy, leadGirl, openProject, patch, refresh]);

      const onPickFiles = useCallback(async (fileList) => {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        patch({ busy: '读取文件…' });
        try {
          const parts = [];
          for (const f of files) parts.push(await f.text());
          const text = parts.join('\n\n');
          const guess = files[0].name.replace(/\.[^.]+$/, '');
          setNewName((n) => n || guess);
          setPending({ text, guess });
          patch({ busy: '', note: `已读入 ${files.length} 个文件、${text.length} 字。确认下面两栏后点「开始建库」。` });
        } catch (error) {
          patch({ busy: '', error: String(error.message || error) });
        }
      }, [patch]);

      // 按本机路径导入：Electron 外壳会把文件拖放吃掉（DOM 收不到 drop），
      // 这条通道由宿主直接读盘，最稳。
      const importByPath = useCallback(async () => {
        const raw = (pathText || '').trim();
        if (!raw) return;
        patch({ busy: '读文件、切章、建索引…（百万字大约十几秒）', error: '', note: '' });
        try {
          const list = chars.split(/[，,、\s]+/).map((s) => s.trim()).filter(Boolean);
          // 允许一次给多个路径（上下册 / 分卷）：换行、分号、竖线都算分隔符。
          const paths = raw.split(/[\n;|]+/).map((s) => s.trim().replace(/^"|"$/g, '')).filter(Boolean);
          const method = paths.length > 1 ? 'importFiles' : 'importFile';
          const payload = { name: newName || '', characters: list, leadBoy: leadBoy.trim(), leadGirl: leadGirl.trim() };
          if (paths.length > 1) payload.paths = paths; else payload.path = paths[0] || raw;
          const data = await call(method, payload);
          setPathText('');
          setPending(null);
          await refresh();
          await openProject(data.meta.id);
          patch({
            note: `${data.sources && data.sources.length > 1 ? '已合并 ' + data.sources.length + ' 个文件并重排章号，' : ''}已从磁盘导入 ${data.meta.chapterCount} 章 / ${data.meta.wordCount} 字。` +
              (data.encoding ? `（识别编码 ${data.encoding}）` : '') +
              (data.meta.clean ? ` 清洗：删广告 ${data.meta.clean.droppedAd} 行、删重复 ${data.meta.clean.droppedDup} 行` +
                (data.meta.clean.missingCount ? `；⚠ 缺章 ${data.meta.clean.missingCount} 个` : '；章号连续') : '') +
              (autoDeep ? '马上开工精读，请稍等（会新开一个会话）。' : '下一步去「精读卡片」或「提示词」。'),
            deepAfter: autoDeep ? data.meta.id : null,
          });
        } catch (error) {
          patch({ error: String(error.message || error) });
        } finally {
          patch({ busy: '' });
        }
      }, [chars, leadBoy, leadGirl, newName, openProject, patch, pathText, refresh]);

      // 兜底：把监听挂到 window 捕获阶段，尽量抢在宿主外壳之前拿到 drop。
      // 拿不到也不影响使用 —— 面板里还有"选文件"和"按路径导入"两条路。
      useEffect(() => {
        const onWinDragOver = (e) => { e.preventDefault(); };
        const onWinDrop = (e) => {
          const files = e.dataTransfer && e.dataTransfer.files;
          report({ stage: 'window-drop', count: files ? files.length : 0 });
          if (!files || !files.length) return;
          e.preventDefault();
          e.stopPropagation();
          setDragging(false);
          onPickFiles(files);
        };
        window.addEventListener('dragover', onWinDragOver, true);
        window.addEventListener('drop', onWinDrop, true);
        return () => {
          window.removeEventListener('dragover', onWinDragOver, true);
          window.removeEventListener('drop', onWinDrop, true);
        };
      }, [onPickFiles]);

      const saveDoc = useCallback(async () => {
        if (!state.active) return;
        patch({ busy: '保存…' });
        try {
          await call('saveDoc', { id: state.active.id, key: state.docKey, content: state.draft });
          const data = await call('get', { id: state.active.id });
          patch({ docs: data.docs, editing: false, busy: '', note: '已保存。' });
        } catch (error) {
          patch({ busy: '', error: String(error.message || error) });
        }
      }, [patch, state.active, state.docKey, state.draft]);

      const showPrompt = useCallback(async () => {
        if (!state.active) return;
        try {
          const data = await call('prompt', { id: state.active.id });
          patch({ promptModal: data.prompt });
        } catch (error) {
          patch({ error: String(error.message || error) });
        }
      }, [patch, state.active]);

      const loadDrafts = useCallback(async () => {
        if (!state.active) return;
        try {
          const data = await call('drafts', { id: state.active.id });
          patch({ drafts: data.drafts || [], baton: data.baton || null, next: data.next, draftsRootStray: data.rootStray || 0 });
          // 体检结果存在宿主（index/inspect.json）。进「正文成稿」时主动拉一次，
          // 不依赖「打开项目」那一刻的时序——之前就是没赶上，列表全显示「未体检」。
          try {
            const im = await call('inspectMap', { id: state.active.id });
            const n = im ? Object.keys(im).length : 0;
              patch({ inspectSrv: n });
            if (n) { mapRef.current = { ...(mapRef.current || {}), ...im }; patch({ inspectMap: { ...mapRef.current } }); }
          } catch (error) { /* 拉不到维持现状 */ }
          // 生成成稿后自动体检一次：最新一章还没查过就先查它（用户不用手点）
          const last = (data.drafts || []).slice(-1)[0];
          if (last && !((state.inspectMap || {})[last.file])) {
            runInspect(last.file, { silent: true }).catch(() => {});
          }
        } catch (error) {
          patch({ error: '读成稿列表失败：' + String(error.message || error) });
        }
      }, [patch, state.active]);

      const openDraftText = useCallback(async (file) => {
        if (!state.active) return;
        try {
          const data = await call('drafts', { id: state.active.id, file, withText: true });
          patch({ draftText: { file, text: data.text || '' }, docKey: '__draftfile', editing: false });
        } catch (error) {
          patch({ error: '读稿失败：' + String(error.message || error) });
        }
      }, [patch, state.active]);

      const openOutline = useCallback(async (file) => {
        if (!state.active) return;
        patch({ busy: '读大纲…' });
        try {
          const list = await call('outline', { id: state.active.id, action: 'list' });
          const pick = file || list.pick || (list.files[0] && list.files[0].file) || '';
          const one = pick ? await call('outline', { id: state.active.id, action: 'get', file: pick }) : { text: '', path: '' };
          patch({
            busy: null,
            outline: { files: list.files || [], next: list.next, pick, text: one.text || '', path: one.path || '', dirty: false },
          });
        } catch (error) {
          patch({ busy: null, error: '读大纲失败：' + String(error.message || error) });
        }
      }, [patch, state.active]);

      const saveOutline = useCallback(async () => {
        const o = state.outline;
        if (!state.active || !o || !o.pick) return;
        patch({ busy: '保存大纲…' });
        try {
          const r = await call('outline', { id: state.active.id, action: 'save', file: o.pick, text: o.text });
          patch({ busy: null, note: '大纲已保存（' + (r.chars || o.text.length) + ' 字）', outline: { ...o, dirty: false } });
        } catch (error) {
          patch({ busy: null, error: '保存失败：' + String(error.message || error) });
        }
      }, [patch, state.active, state.outline]);

      const runInspect = useCallback(async (file, opts) => {
        if (!state.active) return;
        const silent = !!(opts && opts.silent);
        patch(silent ? { error: null } : { busy: '体检中（接力 + 人味）…', error: null, note: null });
        try {
          const data = await call('inspect', { id: state.active.id, file: file || undefined, only: (opts && opts.only) || undefined });
          const m = { ...(mapRef.current || {}) };
          const onlyDeai = !!(opts && opts.only === 'deai');
          const prev = m[data.draft] || {};
          const keepV = onlyDeai && !(data.verdict && data.verdict.length) ? (prev.verdict || []) : (data.verdict || []);
          // 人味单独查：保留上次的判定，另记一个 deaiAt，行内显示「人味已查」而不是「未体检」。
          m[data.draft] = {
            ...prev,
            at: Date.now(),
            level: data.level || prev.level || null,
            verdict: keepV,
            deaiAt: onlyDeai ? Date.now() : prev.deaiAt,
          };
          mapRef.current = m;
          // 按项目存一份：重进「正文成稿」不该把查过的章又变回未体检
          localSet('nkb:inspect:' + state.active.id, JSON.stringify(m));
          patch(silent ? { inspectMap: m } : { busy: null, inspect: data, inspectMap: m });
        } catch (error) {
          patch(silent ? { error: '体检失败：' + String(error.message || error) } : { busy: null, error: '体检失败：' + String(error.message || error) });
        }
        // 依赖里必须有 inspectMap：否则第二次体检拿到的是上一次渲染时的旧 map，
        // 写回去就把上一章的体检结果抹成「未体检」。
      }, [patch, state.active, state.inspectMap]);

      /* ---- 深度精读（章卡） ---- */

      const loadDeep = useCallback(async (id) => {
        try {
          const [status, cards] = await Promise.all([
            call('deepread', { action: 'status', id }),
            call('cards', { id }),
          ]);
          patch({
            plan: status.plan, cardsDir: status.cardsDir, estimate: status.estimate || null,
            cards: cards.cards, deepFilled: status.filled, deepPending: status.pending,
            worker: status.worker || null, workerRunning: !!(status.worker && status.worker.running),
          });
        } catch (error) {
          patch({ error: String(error.message || error) });
        }
      }, [patch]);

      // 任何来路（打开项目 / 拉服务端 / 单章体检）更新了 map，都把 ref 对齐。
  useEffect(() => {
    mapRef.current = state.inspectMap || {};
  }, [state.inspectMap]);
  const doCollect = useCallback(async () => {
    if (!state.active) return;
    try {
      const r = await call('collectDrafts', { id: state.active.id });
      await loadDrafts();
      patch({ toast: '已收进 正文/：' + ((r.moved || []).length) + ' 份' });
    } catch (e) {
      patch({ toast: '收不进去：' + ((e && e.message) || e) });
    }
  }, [state.active, loadDrafts]);


  // 体检结果存在服务端（index/inspect.json）。面板重新挂载、切栏回来时都要拉一次，
  // 不能只在「打开项目」那一刻读——那时项目还没加载完，读到的是空。
  useEffect(() => {
    const id = state.active && state.active.id;
    if (!id) return undefined;
    let alive = true;
    call('inspectMap', { id })
      .then((im) => {
        if (alive && im && Object.keys(im).length) patch({ inspectMap: im });
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [state.active && state.active.id]);

  // 切到这三栏时重新读盘：写完新章再切回来，不能还拿进入前那份旧 state。
  useEffect(() => {
    if (!state.active) return;
    const k = state.docKey;
    if (k !== '__drafts' && k !== '__outline' && k !== '_changes') return;
    let alive = true;
    (async () => {
      try {
        if (k === '__drafts') {
          const d = await call('drafts', { id: state.active.id });
          if (alive) patch({ drafts: d.drafts || [], next: d.next || 0, baton: d.baton || state.baton });
        } else if (k === '__outline') {
          const l = await call('outline', { id: state.active.id, action: 'list' });
          if (alive) patch({ outline: { ...(state.outline || {}), files: l.files || [], pick: l.pick || '' } });
        } else {
          const dr = await call('drift', { id: state.active.id });
          if (alive) patch({ drift: dr });
        }
      } catch { /* 读盘失败就保留旧值，不打断阅读 */ }
    })();
    return () => { alive = false; };
  }, [state.docKey, state.active && state.active.id]);

  useEffect(() => {
    if (state.docKey !== '__meta' || !state.active) return;
    if (!state.chk) loadChk(state.active.id);
    if (!state.cost) loadCost(state.active.id, state.costKind || '日常');
  }, [state.docKey, state.active, state.chk, state.cost, state.costKind, loadChk, loadCost]);

  const startDeep = useCallback(async (idArg, mode) => {
        const id = idArg || (state.active && state.active.id);
        if (!id) return false;
        const how = mode === 'fill' ? '补漏' : mode === 'merge' ? '重写知识库' : '后台精读';
        patch({ busy: `${how}中…`, error: '' });
        try {
          // 后台跑：宿主里的 worker 直接调模型写卡片，不建会话、不跳视图、不用回车。
          // 进度与花费在顶部吸顶条和「精读卡片」里看。
          // mode='fill' 只补没卡的章（不碰知识库）；mode='merge' 只重写知识库。
          const data = await call('deepread', { action: 'run', id, batchSize: 25, mode: mode || 'all' });
          await loadDeep(id);
          patch({
            busy: '',
            note: data && data.worker && data.worker.error
              ? `开工失败：${data.worker.error}`
              : mode === 'merge'
                ? '正在按原文重写知识库 6 份文档，进度看顶部吸顶条的「知识库 X/7」。'
                : mode === 'fill'
                  ? '只补没读到的章，不重写知识库。'
                  : `后台精读已开工（不占会话，不用回车）。进度看顶部吸顶条，可随时刷新或停止。`,
          });
          return true;
        } catch (error) {
          patch({ busy: '', error: String((error && error.message) || error) });
          return false;
        }
      }, [loadDeep, patch, state.active]);

      const stopDeep = useCallback(async () => {
        const id = state.active && state.active.id;
        if (!id) return;
        try {
          await call('deepread', { action: 'stop', id });
          patch({ note: '已请求停止，当前这一小批跑完就停。' });
        } catch (error) {
          patch({ error: String((error && error.message) || error) });
        }
      }, [patch, state.active]);

      // worker 在跑时每 4 秒刷一次进度（页面关了也会继续跑，刷新后能接上）
      useEffect(() => {
        if (!state.workerRunning || !state.active) return undefined;
        const timer = setInterval(() => {
          loadDeep(state.active.id);
        }, 4000);
        return () => clearInterval(timer);
      }, [state.workerRunning, state.active, loadDeep]);

      // 导入成功后自动开工（deepAfter 由 doImport / importByPath 设置）
      useEffect(() => {
        if (!state.deepAfter) return;
        const id = state.deepAfter;
        patch({ deepAfter: null });
        startDeep(id);
      }, [state.deepAfter, startDeep, patch]);

      // 刷新页面后自动回到上次的项目：面板一打开就能看到吸顶进度条
      useEffect(() => {
        let alive = true;
        (async () => {
          const want = readLast();
          if (!want) return;
          try {
            const data = await call('get', { id: want });
            if (!alive || !data || !data.meta) return;
            patch({
              active: Object.assign({}, data.meta, { skillsDir: data.skillsDir, dir: data.dir }),
              docs: data.docs, stats: data.stats, dir: data.dir,
              docKey: '00-入口', editing: false, loading: false, cardNo: null, cardDraft: '',
            });
            // 恢复上次项目时必须把「单价」「男女主」一起填回去，
            // 否则离开页面再回来，这两处会被清空（单价填了看不见的真因）。
            {
              const pr = (data.meta && data.meta.prices) || {};
              setPrices({ inHit: pr.inHit ?? '', inMiss: pr.inMiss ?? '', out: pr.out ?? '' });
              const po = (data.meta && data.meta.pricesOff) || {};
              setPricesOff({ inHit: po.inHit ?? '', inMiss: po.inMiss ?? '', out: po.out ?? '' });
              const ld = (data.meta && data.meta.leads) || {};
              setLeadEdit({ boy: ld.boy || '', girl: ld.girl || '' });
            }
            loadDeep(data.meta.id);
            loadBaton(data.meta.id);
            // 这两样也要拉：不拉，左栏「正文成稿 / 大纲」就一直显示「—」。
            call('drafts', { id: data.meta.id })
              .then((d) => patch({ drafts: d.drafts || [], baton: d.baton || null, next: d.next }))
              .catch(() => {});
            call('outline', { id: data.meta.id, action: 'list' })
              .then((d) => patch({ outline: { files: d.files || [], pick: d.pick || '', text: '', next: d.next, dirty: false } }))
              .catch(() => {});
            call('side', { id: data.meta.id }).then((d) => patch({ side: d })).catch((e) => patch({ side: { sets: [], error: String((e && e.message) || e) } }));
          } catch { /* 项目已删就忽略 */ }
        })();
        return () => { alive = false; };
      }, [patch, loadDeep]);

      async function openHistory(key) {
      patch({ busy: '读历史…', error: '' });
      try {
        const data = await call('history', { id: state.active.id, key, action: 'list' });
        patch({ busy: '', histMode: { key, items: data.items || [], text: '', pick: '' }, hist: data.items || [], histKey: key });
      } catch (error) {
        patch({ busy: '', error: error.message });
        }
      }

      async function readHistory(stamp) {
      try {
        const data = await call('history', { id: state.active.id, key: state.histKey, action: 'get', stamp });
        patch({ histText: data.text || '', histPick: stamp, histMode: Object.assign({}, state.histMode, { text: data.text || '', pick: stamp }) });
      } catch (error) {
        patch({ error: error.message });
        }
      }

      async function restoreHistory(stamp) {
      try {
        await call('history', { id: state.active.id, key: state.histKey, action: 'restore', stamp });
        patch({ hist: null, histText: '', busy: '', histMode: null });
        await openProject(state.active.id);
        patch({ note: `已恢复 ${state.histKey} 的 ${stamp} 版本。` });
      } catch (error) {
        patch({ error: error.message });
        }
      }

      async function openSideFile(set, file) {
      patch({ busy: '读番外…' });
      try {
        const data = await call('sideFile', { id: state.active.id, set, file });
        patch({ busy: '', sideFile: data, readFile: data });
      } catch (error) {
        patch({ busy: '', error: error.message });
        }
      }


      const openCard = useCallback(async (no) => {
        if (!state.active) return;
        patch({ busy: '读卡片…', cardEditing: false });


        try {
          const data = await call('card', { id: state.active.id, no });
          patch({ busy: '', cardNo: no, cardDraft: data.content });
        } catch (error) {
          patch({ busy: '', error: String(error.message || error), cardNo: no, cardDraft: '' });
        }
      }, [patch, state.active]);

      const saveCard = useCallback(async () => {
        if (!state.active || !state.cardNo) return;
        patch({ busy: '保存卡片…' });
        try {
          await call('saveCard', { id: state.active.id, no: state.cardNo, content: state.cardDraft });
          patch({ busy: '', cardEditing: false, note: `ch${String(state.cardNo).padStart(4, '0')} 已保存（人工修改不回写计划状态）。` });
          await loadDeep(state.active.id);
        } catch (error) {
          patch({ busy: '', error: String(error.message || error) });
        }
      }, [loadDeep, patch, state.active, state.cardDraft, state.cardNo]);

      const applyToSession = useCallback(async () => {
        if (!state.active) return;
        patch({ busy: '新建会话…' });
        try {
          const data = await call('prompt', { id: state.active.id });
          const prompt = typeof data === 'string' ? data : data && data.prompt ? data.prompt : '';
          // 先走原生：真的在这个工作区里开一个会话并把视图切过去。
          const native = await openNative(state.workspace, prompt);
          if (native === 'ok') {
            patch({ busy: '', note: `已在「${state.workspace}」开好新会话，提示词已填进输入框，回车就发。` });
            return;
          }
          // 原生不可用时退回宿主建会话（提示词直接发出去），再尝试选中它。
          const created = await call('openSession', { id: state.active.id, cwd: state.workspace });
          report({ stage: 'session-created', sessionId: created.sessionId, cwd: created.cwd, promptSent: !!created.promptSent, registered: !!created.workspaceRegistered, native });
          const jump = jumpToSession(created.sessionId);
          patch({
            busy: '',
            note: jump === 'ok'
              ? `已在「${created.cwd}」新建会话并切过去${created.promptSent ? '，提示词已发进去。' : '。'}`
              : `已在「${created.cwd}」新建会话 ${created.sessionId}${created.promptSent ? '，提示词已发进去' : ''}。自动切换 ${native} / ${jump}，去左侧会话列表里找它。`,
          });
        } catch (error) {
          patch({ busy: '', error: String(error.message || error) });
        }
      }, [patch, state.active, state.workspace]);

      // 技能：把"要 agent 干什么 + 资料在哪 + 我的个性化需求"拼成一句话交给新会话。
      const openEnv = useCallback(async () => {
        patch({ busy: '查环境…', error: null, note: null });
        try {
          const r = await call('envcheck', {});
          patch({ busy: null, env: r });
        } catch (error) {
          patch({ busy: null, error: '查环境失败：' + String(error.message || error) });
        }
      }, [patch]);

      const installCorpus = useCallback(async () => {
    patch({ busy: '下载人味语料库…', error: null, note: null });
    try {
      const r = await call('installCorpus', {});
      const kb = r && r.bytes ? Math.round(r.bytes / 1024) : 0;
      patch({ busy: null, note: '已安装：' + (r && r.file ? r.file : '') + '（' + kb + ' KB，' + (r && r.rules ? r.rules : 0) + ' 条）' });
      const d = await call('envcheck', {});
      patch({ env: d });
    } catch (e) {
      patch({ busy: null, note: null, error: '下载失败：' + ((e && e.message) || e) + '（需要能访问 githubusercontent，或开代理）' });
    }
  }, [patch, state.active]);

  const fixEnv = useCallback(async (forceTools) => {
        patch({ busy: forceTools ? '覆盖工具…' : '补齐缺失…', error: null, note: null });
        try {
          const r = await call('envfix', { forceTools: !!forceTools });
          const n = (r.tools || []).length + (r.kbq || []).length;
          patch({ busy: null, note: forceTools ? ('已覆盖 ' + n + ' 个文件') : ('补齐 ' + n + ' 个文件') });
          const again = await call('envcheck', {});
          patch({ env: again });
        } catch (error) {
          patch({ busy: null, error: '修环境失败：' + String(error.message || error) });
        }
      }, [patch]);

      const openSkillList = useCallback(() => {
        if (!state.active) return;
        patch({ skillModal: { mode: 'list' } });
      }, [patch, state.active]);

      const openSkill = useCallback((skill) => {
        if (!state.active) return;
        call('nudges', { id: state.active.id }).then((r) => {
          const ls = (r && r.lines) || [];
          NUDGE_TEXT = ls.join('\n');
          patch((s0) => (s0.skillModal
            ? { skillModal: { ...s0.skillModal, text: skillPrompt(info0, { id: skill.id, skill: skill.skill }, s0.skillModal.need, s0.skillModal.brief) } }
            : {}));
        }).catch(() => {});
        const info = {
          title: state.active.title || '未命名作品',
          dir: state.dir || '',
          workspace: state.workspace || '',
          skillsDir: state.active.skillsDir || '',
          outputDir: state.active.outputDir || '',
          sideDir: (state.active.outputDir
            || ((state.workspace || '') && '\\续写稿\\' + (state.active.title || '')
                ? (state.workspace || '') + '\\续写稿\\' + (state.active.title || '')
                : '')) + ((state.active.outputDir || state.workspace) ? '\\番外集' : ''),
          chapters: state.active.chapterCount || 0,
          side: state.side || null,
          words: state.active.wordCount || 0,
        };
        // seed 进「我的需求」输入框；append 直接贴进提示词（体检报告这种长文本
        // 塞进单行 input 里既看不见也不好改，用户会以为没带进去）。
        const seed = (skill && skill.seed) || '';
        const extra = (skill && skill.append) ? '\n\n' + skill.append : '';
        patch({
          skillModal: {
            mode: 'edit',
            id: skill.id,
            name: skill.name,
            skill: skill.skill,
            need: seed,
            needHint: skill.needHint || skill.need || '',
            info,
            brief: (skill.id === 'continue' || skill.id === 'side')
              ? { time: '', place: '', plot: '', outline: '', look: '', lookOn: false, words: '', hook: '', }
              : null,
            text: skillPrompt(info, skill, seed + extra, null),
          },
        });
        const pid = state.active.id;
        if (!pid) return;
        call('outline', { id: pid, action: 'list' }).then((d) => {
          if (!d) return;
          patch({ outline: { ...(stateRef.current.outline || {}), files: d.files || [], next: d.next } });
        }).catch(() => {});
        // 提示词保持短版（用户要求）：只给技能名、路径、情节卡；正文规程写在技能文件里。
        // 宿主现算的两条硬要求（骨架、伏笔）拉一次就刷新，
        // 这样第二轮、第三轮复制相同提示词也能拿到新建议。
        call('nudges', { id: pid }).then((r) => {
          const ls = (r && r.lines) || [];
          NUDGE_TEXT = ls.join('\n');
          patch((s0) => {
            const m = s0.skillModal;
            if (!m || m.mode !== 'edit') return {};
            return { skillModal: { ...m, text: skillPrompt(m.info || {}, { id: m.id, skill: m.skill }, m.need, m.brief) } };
          });
        }).catch(() => {});
      }, [patch, state.active, state.dir, state.workspace, call]);

      const runSkill = useCallback(async () => {
        const modal = state.skillModal;
        if (!modal || modal.mode !== 'edit') return;
        patch({ busy: '开新会话…', error: '', note: '' });
        try {
          const native = await openNative(state.workspace, modal.text);
          if (native === 'ok') {
            patch({ busy: '', skillModal: null, note: `已用「${modal.name}」在「${state.workspace}」开好新会话，提示词已填进输入框。` });
            return;
          }
          if (navigator.clipboard) navigator.clipboard.writeText(modal.text);
          patch({ busy: '', error: `自动开新会话失败（${native}）。提示词已复制到剪贴板，去写作工作区粘贴即可。` });
        } catch (error) {
          patch({ busy: '', error: String(error.message || error) });
        }
      }, [patch, state.skillModal, state.workspace]);

      const removeProject = useCallback(async (id, title) => {
        if (!window.confirm(`删除知识库「${title}」？文件夹会一起删掉，原文没了要重导。`)) return;
        try {
          await call('remove', { id });
          if (state.active && state.active.id === id) patch({ active: null, docs: {} });
          await refresh();
        } catch (error) {
          patch({ error: String(error.message || error) });
        }
      }, [patch, refresh, state.active]);

      // 剧情卡：把用户填的格子渲染成表单；改任何一格都即时重算提示词。
      const briefEditor = (modal) => {
        const setBrief = (k, v) => {
          const brief = { ...modal.brief, [k]: v };
          patch({ skillModal: { ...modal, brief, text: skillPrompt(modal.info, { skill: modal.skill }, modal.need, brief) } });
        };
        const setAdult = (k, v) => {
          const adult = { ...(modal.brief.adult || {}), [k]: v };
          const brief = { ...modal.brief, adult };
          patch({ skillModal: { ...modal, brief, text: skillPrompt(modal.info, { skill: modal.skill }, modal.need, brief) } });
        };
        const lookOn = !!modal.brief.lookOn;
        const shown = BRIEF_FIELDS.filter(([k, label, hint, only]) => {
          if (only === 'side' && modal.skill !== 'novel-kb-side-story') return false;
              if (k === 'look' && !lookOn) return false;
          return true;
        });
        return h('div', { style: { margin: '12px 0 2px' } },
          h('div', { style: { fontSize: 11, color: 'var(--fg2)' } }, '情节卡（填几格就行，空着不写）'),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, margin: '0 0 10px', flexWrap: 'wrap' } },
            h('span', {
              key: 'lookOn',
              className: 'nkb-chip' + (modal.brief.lookOn ? ' nkb-chip-on' : ''),
              onClick: () => setBrief('lookOn', !modal.brief.lookOn),
            }, modal.brief.lookOn ? '✓ 本篇须写外貌描写' : '本篇须写外貌描写'),
            h('span', { style: { fontSize: 10.5, color: 'var(--fg2)' } },
              modal.brief.lookOn ? '已勾：会调外貌技能，可填侧重' : '点一下勾上；不勾就是「无要求」'))),
          modal.skill === 'novel-kb-side-story' ? null : (() => {
            const cur = modal.brief.outline || '';
            const files = (state.outline && state.outline.files) || [];
            return h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 10px' } }, [
              h('span', { key: 'olb', style: { fontSize: 10.5, color: 'var(--fg2)', whiteSpace: 'nowrap', width: 52 } }, '大纲'),
              h('select', {
                key: 'ols',
                className: 'nkb-input nkb-sel',
                value: cur,
                style: { flex: 1, minWidth: 0, height: 28, padding: '0 8px', fontSize: 12 },
                onChange: (e) => setBrief('outline', e.target.value),
              }, [
                h('option', { key: 'auto', value: '' }, '自动判断（有就用，先看覆不覆盖本章）'),
                h('option', { key: 'none', value: 'none' }, '不用大纲（按接力条自己走）'),
                ...files.map((f) => h('option', { key: 'f-' + f.file, value: f.file },
                  f.file + ((f.from && f.to) ? '（ch' + f.from + '–' + f.to + '）' : '') + ' · ' + f.chars + ' 字')),
              ]),
            ]);
          })(),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 8 } },
            shown.map(([k, label, hint]) => h('div', {
              key: k, style: { gridColumn: (k === 'plot' || k === 'origin' || k === 'gazeDebt' || k === 'nextWant') ? '1 / -1' : 'auto' },
            },
              h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginBottom: 3 } }, label),
              h(AutoText, {
                value: modal.brief[k] || '',
                placeholder: (k === 'words' && modal.skill === 'novel-kb-side-story') ? '可留空（番外不限）' : hint,
                onChange: (v) => setBrief(k, v),
                style: {
                  width: '100%', boxSizing: 'border-box', padding: '7px 9px', borderRadius: 8,
                  border: '1px solid var(--line)', background: 'color-mix(in srgb,currentColor 4%,transparent)',
                  color: 'inherit', fontSize: 11.5, outline: 'none',
                },
              }))));
      };

      /* ------------------------------------------------------------- 顶部栏 */

      const headRef = useRef(null);
      const [headH, setHeadH] = useState(0);
      // 注意：大纲是普通栏目（docKey === '__outline'），不是弹层。
      // 早先把它算进 overlayOpen，点大纲就给根节点加 nkb-locked（overflow hidden），
      // 于是整块面板立刻滚不动，而弹层又早被关掉——看起来就是「点大纲就死」。
      const overlayOpen = !!state.inspect || !!state.env || !!(
        (state.hist && state.active)
        || state.sideFile
        || (state.batonModal && state.active)
        || state.promptModal
        || state.skillModal
      );

      const header = h('div', {
        ref: headRef,
        className: 'nkb-head',
        style: {
          display: 'flex', alignItems: 'center', gap: 8, padding: '11px 16px',
          borderBottom: '1px solid var(--line2)', flexWrap: 'wrap',
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
          h('span', { style: { display: 'flex', color: 'var(--accent)' } }, Icon(17)),
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { fontSize: 13, fontWeight: 600, letterSpacing: .1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              state.active ? state.active.title : '小说知识库'),
            h('div', { style: { fontSize: 10, color: 'var(--fg2)', marginTop: 1 } }, 'panel v4 · 点击 ' + (state.clicks || 0) + ' 次' + (state.lastTag ? '（' + state.lastTag + '）' : '')),
            h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 1 } },
              state.active
                ? `${fmt(state.active.chapterCount)}章 · ${fmt(state.active.wordCount)}字 · 原文与索引已就位`
                : '拖原文进来 → 自动建索引 → 开新对话接着写'))),
        h('span', { style: { flex: 1 } }),
        state.active
          ? h(React.Fragment, null,
              h(Btn, { kind: 'ghost', onClick: () => patch({ active: null, docs: {}, editing: false }), title: '回到知识库列表' }, '← 列表'),
              h(Btn, { onClick: () => startDeep(null, 'fill'), title: '只补没读到卡片的那几章，不重读已有、不动知识库' }, '补漏'),
              h(Btn, { onClick: openEnv, title: '工具 / 全局改法 / kbq 版本是否一致（新书复刻靠它）' }, '环境'),
              
              h('button', {
                className: 'nkb-btn nkb-hero',
                onClick: openSkillList,
                title: '挑一个技能：番外 / 续写正文 / 大纲 / 改写 / 诊断 / 精修 / 语料卡',
              }, h('span', { className: 'nkb-hero-ico' }, '✦'), h('span', null, '技能')),
              h(Btn, { onClick: showPrompt, title: '看将要交给新会话的提示词' }, '提示词'),
              h(Btn, { kind: 'pri', onClick: applyToSession, title: '在写作工作区新建会话并发送提示词' }, '开新对话'))
          : h(Btn, { onClick: refresh }, '刷新'));

      const toast = state.error
        ? h('div', { className: 'nkb-toast', style: { color: '#e05252' } }, '⚠ ' + state.error)
        : state.busy
          ? h('div', { className: 'nkb-toast', style: { color: 'var(--fg2)' } }, '⏳ ' + state.busy)
          : state.note
            ? h('div', { className: 'nkb-toast', style: { color: 'var(--fg2)' } }, '✓ ' + state.note)
            : null;

      /* ------------------------------------------------------------ 列表页 */

      const steps = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 } },
        h('div', { className: 'nkb-step' },
          h('span', { className: 'nkb-num' }, '1'),
          h('div', null, h('b', null, '把整本原文拖进来'),
            h('p', null, '支持 txt / md，几十个文件一起拖也行。章节按「第X章」标题切，切不开就按 2000 字分段。'))),
        h('div', { className: 'nkb-step' },
          h('span', { className: 'nkb-num' }, '2'),
          h('div', null, h('b', null, '自动建索引，几秒出结果'),
            h('p', null, '四张索引表 + 七份知识库文档：章节表、台词表（带说话人归属）、17 类场景切片、文体指标。'))),
        h('div', { className: 'nkb-step' },
          h('span', { className: 'nkb-num' }, '3'),
          h('div', null, h('b', null, '在这里开新对话，接着写'),
            h('p', null, '「开新对话」会在你的写作工作区建一条会话，把知识库路径、开工顺序、硬规则一起发过去。'))));

      const drop = h('div', {
        className: 'nkb-drop' + (dragging ? ' on' : ''),
        onClick: () => fileRef.current && fileRef.current.click(),
        onDragEnter: () => setDragging(true),
        onDragLeave: () => setDragging(false),
      },
        h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, dragging ? '松手就导入' : '拖原文到这里，或点一下选文件'),
        h('div', { style: { fontSize: 11, color: 'var(--fg2)', marginTop: 4 } },
          pending ? `已就绪：${pending.text.length} 字 · ${(pending.guess || '未命名')}` : 'txt / md · 可多选 · 不联网，全部在本机处理'));

      const importPanel = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        drop,
        h('input', { ref: fileRef, type: 'file', multiple: true, style: { display: 'none' }, accept: '.txt,.md,text/plain', onChange: (e) => onPickFiles(e.target.files) }),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
          h('span', { style: { fontSize: 10.5, color: 'var(--fg2)', whiteSpace: 'nowrap' } }, '或给路径'),
          h('input', {
            className: 'nkb-input', placeholder: 'D:\\books\\人如妖亦神.txt（本机路径，最稳）',
            value: pathText, onChange: (e) => setPathText(e.target.value),
            onKeyDown: (e) => { if (e.key === 'Enter') importByPath(); },
            style: { flex: 1, fontSize: 11.5, padding: '5px 8px' },
          }),
          h(Btn, { onClick: importByPath, disabled: !pathText.trim(), style: { padding: '4px 9px' } }, '读它')),
        h('input', {
          className: 'nkb-input', placeholder: '作品名（例如：人如妖，亦神）', value: newName,
          onChange: (e) => setNewName(e.target.value),
        }),
        h('div', { style: { display: 'flex', gap: 8 } },
          h('input', {
            className: 'nkb-input', placeholder: '男主角（谁被写进 02-男主角）', value: leadBoy,
            onChange: (e) => setLeadBoy(e.target.value),
            style: { flex: 1 },
          }),
          h('input', {
            className: 'nkb-input', placeholder: '女主角（谁被写进 03-女主角）', value: leadGirl,
            onChange: (e) => setLeadGirl(e.target.value),
            style: { flex: 1 },
          })),
        h('div', { style: { fontSize: 11, color: 'var(--fg2)', marginTop: -2 } },
          (leadBoy.trim() || leadGirl.trim())
            ? `知识库会按这两个人各写一份档案：${leadBoy.trim() || '（未填）'} / ${leadGirl.trim() || '（未填）'}`
            : '先填男女主名字，知识库的「男主角」「女主角」两份档案就按他们写；不填则写库时自动判一次（会猜错，建议填）。'),
        h('input', {
          className: 'nkb-input',
          placeholder: '其他角色名，逗号分隔（用于台词归属与场景切片；如：林某,陈某,同事小王）',
          value: chars, onChange: (e) => setChars(e.target.value),
        }),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
          h(Btn, { kind: pending ? 'pri' : undefined, disabled: !pending, onClick: () => pending && doImport(pending.text, newName || pending.guess) }, '开始建库'),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--fg2)', cursor: 'pointer' } },
            h('input', {
              type: 'checkbox', checked: autoDeep,
              onChange: (e) => { setAutoDeep(e.target.checked); try { localStorage.setItem(AUTODEEP_KEY, e.target.checked ? '1' : '0'); } catch { /* 忽略 */ } },
            }),
            '建库后自动开工精读（在新会话里跑，会花钱）'),
          h('span', { style: { fontSize: 11, color: 'var(--fg2)' } },
            pending ? '索引写到 小说知识库/projects/' : '先选文件或粘贴路径')));
      const projectCards = state.projects.map((p) => h('div', {
        key: p.id, className: 'nkb-card', onClick: () => openProject(p.id),
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
          h('b', { style: { fontSize: 13.5, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, p.title),
          h('span', { style: { flex: 1 } }),
          h(Tag, null, `${p.chapterCount || 0} 章`),
          h(Tag, null, `${fmt(p.wordCount || 0)} 字`)),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginTop: 7 } },
          h('span', { style: { fontSize: 11, color: 'var(--fg2)' } },
            p.updatedAt ? '更新于 ' + new Date(p.updatedAt).toLocaleString() : ''),
          h('span', { style: { flex: 1 } }),
          h(Btn, { kind: 'ghost', style: { padding: '2px 7px' }, onClick: (e) => { e.stopPropagation(); removeProject(p.id, p.title); } }, '删除'))));

      const openManual = () => {
        call('manual', {}).then((r) => patch({ manual: (r && r.text) || '# 使用手册\n\n（读取失败）' }))
          .catch(() => patch({ manual: '# 使用手册\n\n（读取失败）' }));
      };
      const manualView = h('div', { className: 'nkb-body' },
        h('div', { style: { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '12px 20px', borderBottom: '1px solid var(--line2)', flex: '0 0 auto' } },
            h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--fg2)' } }, '小说知识库'),
            h('span', { style: { flex: 1 } }),
            h(Btn, { onClick: () => patch({ manual: null }) }, '← 返回')),
          h('div', { className: 'nkb-scroll', style: { flex: 1, padding: '10px 24px 28px' } },
            h('div', { className: 'nkb-doc', style: { maxWidth: 900, margin: '0 auto' } }, renderMarkdown(state.manual || '')))));

      const listView = h('div', { className: 'nkb-body' },
        h('div', { className: 'nkb-scroll', style: { flex: 1, padding: '18px 20px', maxWidth: 760, margin: '0 auto', width: '100%' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14, padding: '10px 12px', borderRadius: 8, background: 'color-mix(in srgb,var(--dsw-alias-brand-primary,#4f8cff) 12%,transparent)', border: '1px solid color-mix(in srgb,var(--dsw-alias-brand-primary,#4f8cff) 40%,transparent)' } },
            h('div', { style: { fontSize: 12.5, color: 'var(--fg)' } }, '第一次用？先看手册：建库 → 精读 → 开对话 → 写完体检'),
            h('span', { style: { flex: 1 } }),
            h(Btn, { kind: 'pri', onClick: openManual, style: { padding: '5px 16px', fontWeight: 700 } }, '📖 使用手册')),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 14, marginBottom: 16 } },
            h('div', null,
              h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 8, color: 'var(--fg2)' } }, '新建知识库'),
              importPanel),
            h('div', null,
              h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 8, color: 'var(--fg2)' } }, '三步就走完'),
              steps)),
          h('div', { style: { fontSize: 12, fontWeight: 600, margin: '4px 0 10px', color: 'var(--fg2)' } },
            `已有知识库${state.projects.length ? '（' + state.projects.length + '）' : ''}`),
          state.loading
            ? h('div', { style: { fontSize: 12, color: 'var(--fg2)' } }, '读取中…')
            : state.projects.length
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, projectCards)
              : h('div', { style: { fontSize: 12, color: 'var(--fg2)', padding: '10px 0' } }, '还没有。左边拖一本进来即可。'),
          h('div', { style: { fontSize: 10.5, color: 'color-mix(in srgb,currentColor 40%,transparent)', marginTop: 18 } },
            '数据都在本机：', state.root || '~/.dsh/novel-kb/projects')));

      /* ------------------------------------------------------------ 项目页 */

      const stats = state.stats || {};
      const book = stats['全书'] || {};

      const metric = (label, value, unit, min, max, hint) => {
        const n = typeof value === 'number' ? value : Number(value);
        const ok = isFinite(n) && n >= min && n <= max;
        return h('div', { className: 'nkb-metric' },
          h('b', { className: ok ? 'nkb-ok' : 'nkb-warn' }, (isFinite(n) ? n : '—') + (unit || '')),
          h('span', null, label),
          h('i', null, hint));
      };

      const chkView = h('div', { className: 'nkb-card', style: { margin: '0 18px 16px' } },
    h('div', { className: 'nkb-h' }, '默认值体检（扫原文，零模型成本）'),
    h('div', { className: 'nkb-dim', style: { padding: '0 0 8px' } },
      '仅供参考：命中数是关键词粗扫，有噪声。薄格不等于没写过，回原文核一句；只有你确认过的才算设定。'),
    state.chk && state.chk.error
      ? h('div', { className: 'nkb-tag', style: { color: 'var(--danger,#e5484d)' } }, state.chk.error)
      : (state.chk && state.chk.groups
        ? h('div', { style: { display: 'grid', gap: 10 } },
          state.chk.groups.map((g) => h('div', { key: g.name, style: { paddingBottom: 6 } },
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'baseline' } },
              h('strong', null, g.name),
              h('span', { className: 'nkb-dim' }, g.count + ' 句'),
              g.empty ? h('span', { className: 'nkb-tag', style: { background: 'color-mix(in srgb,var(--danger,#e5484d) 18%,transparent)' } }, '薄·锚点少（仅供参考）') : null),
            (g.samples || []).map((s, i) => h('div', { key: i, className: 'nkb-dim', style: { paddingLeft: 10 } }, '(ch' + s.no + ') ' + s.text)),
            g.empty
              ? h('div', { style: { display: 'flex', gap: 6, paddingLeft: 10, paddingTop: 4 } },
                h('input', {
                  className: 'nkb-input',
                  placeholder: '给它定一个（' + g.name + '）',
                  value: (state.fill && state.fill[g.name]) || '',
                  onChange: (e) => patch({ fill: Object.assign({}, state.fill || {}, { [g.name]: e.target.value }) }),
                  style: { flex: 1, maxWidth: 420 },
                }),
                h(Btn, {
                  onClick: () => fillDefault(g.name),
                }, '存进 10'))
              : null)))
        : h('div', { className: 'nkb-dim', style: { padding: '4px 0 8px' } }, '正在扫…')));

  const costView = h('div', { className: 'nkb-card', style: { margin: '0 18px 18px' } },
    h('div', { className: 'nkb-h' }, '写一章大概多少钱'),
    h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', padding: '0 0 8px', flexWrap: 'wrap' } },
      ['日常', '感情', '打斗', '主线', '番外'].map((k) => h(Btn, {
        key: k,
        variant: k === (state.costKind || '日常') ? 'primary' : undefined,
        onClick: () => loadCost(state.active && state.active.id, k),
      }, k)),
      h('span', { className: 'nkb-dim' }, '按 2500 字、最小读取集算'),
      h(Btn, {
        onClick: async () => {
          const pid = state.active && state.active.id;
          if (!pid) return;
          patch({ busy: '跑一次校准调用（约 ¥0.03，等半分钟）…', error: '', note: '' });
          try {
            const r = await call('deepread', { action: 'probe', id: pid });
            const pr = (r && r.probe) || {};
            await loadCost(pid, state.costKind || '日常');
            patch({
              busy: '',
              note: pr.ok
                ? `校准完成：输入 ${pr.deltaIn} token（其中 ${pr.deltaCache} 命中缓存）· 输出 ${pr.deltaOut} token（含思维链）· 这一次 ¥${pr.cost ?? '?'}`
                : `校准失败：${pr.error || '没拿到用量'}`,
            });
          } catch (error) {
            patch({ busy: '', error: String(error.message || error) });
          }
        },
        title: '真跑一次极小的调用，量出"每字多少 token、思维链多少 token"，之后预估就准了',
      }, state.cost && state.cost.calibrated ? '重新校准' : '校准一次')),
    state.cost && state.cost.error
      ? h('div', { className: 'nkb-tag', style: { color: 'var(--danger,#e5484d)' } }, state.cost.error)
      : (state.cost
        ? h('div', null,
          h('div', { className: 'nkb-dim' },
            '读 ' + state.cost.docs.length + ' 份文档（' + state.cost.inChars.toLocaleString() + ' 字符）· 输出约 '
            + state.cost.outChars.toLocaleString() + ' 字符 · 合计约 '
            + (state.cost.inTokens + state.cost.outTokens).toLocaleString() + ' token'),
          h('div', { style: { paddingTop: 6 } },
            state.cost.priced
              ? h('span', null,
                h('strong', null, '预计 ¥' + state.cost.cost),
                h('span', { className: 'nkb-dim' },
                  `（全未命中；若前缀命中缓存最多能省到 ¥${state.cost.priceLow}）`))
              : h('span', { className: 'nkb-dim' }, '（未填单价，去项目页「估算单价」填三格后显示金额）')),
          h('div', { className: 'nkb-dim', style: { paddingTop: 4 } },
            state.cost.calibrated
              ? `已按实测校准（${state.cost.calibAt}）：输入 ${state.cost.inTokens.toLocaleString()} · 输出 ${state.cost.outTokens.toLocaleString()} token（输出里包含思维链，这块才是大头）`
              : 'token 按 1 字≈0.67 token 估；未校准，实际会更高（思维链按输出计费）。去项目页点「校准一次」用真实账单对齐。'))
        : h('div', { className: 'nkb-dim' }, '选一个类型看看')));

      const metricsView = h('div', { className: 'nkb-scroll', style: { flex: 1 } },
        h('div', { className: 'nkb-metrics' },
          GATE.map(([label, min, max, unit, hint]) => metric(label, book[label], unit, min, max, hint)),
          h('div', { className: 'nkb-metric' },
            h('b', null, fmt(book['字数'])),
            h('span', null, '全书字数'),
            h('i', null, `${stats['章数'] || 0} 章 · ${stats['台线条数'] || 0} 条台词`))),
        h('div', { style: { padding: '0 18px 8px', fontSize: 11, color: 'var(--fg2)' } },
          '绿色=落在原文基线区间内，黄色=偏离。续写稿交给 fq/check_style.py 会用同一套阈值判定。'),
        h('div', { style: { padding: '0 18px 24px' } },
          h('details', null,
            h('summary', { style: { fontSize: 11, color: 'var(--fg2)', cursor: 'pointer', marginBottom: 8 } }, '原始 stats.json'),
            h('pre', { className: 'nkb-pre' }, JSON.stringify(stats, null, 2)))), chkView, costView);

      // 面板可视高度：整页滚动模式下左栏要"吸顶 + 自己滚"，
      // 就得知道它能有多高，否则 sticky 元素没有高度约束，滚不动。
      const rootRef = useRef(null);
      const barRef = useRef(null);
      const [paneH, setPaneH] = useState(0);
      const maskStyle = () => {
        const r = rootRef.current && rootRef.current.getBoundingClientRect();
        return r && r.width
          ? { position: 'fixed', top: r.top, left: r.left, width: r.width, height: r.height }
          : { position: 'fixed', inset: 0 };
      };
      useEffect(() => {
        const el = rootRef.current;
        if (!el) return undefined;
        const upd = () => {
          setPaneH(el.clientHeight || 0);
          const hd = headRef.current;
          setHeadH(hd ? Math.round(hd.getBoundingClientRect().height || 0) : 0);
        };
        upd();
        let ro = null;
        try {
          if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(upd); ro.observe(el); }
        } catch (error) { ro = null; }
        window.addEventListener('resize', upd);
        return () => {
          try { if (ro) ro.disconnect(); } catch (error) { /* 忽略 */ }
          window.removeEventListener('resize', upd);
        };
      }, []);

      // 峰谷判断放本地：北京时间 00:30–08:30 是空闲时段（DeepSeek-V3 五折），
      // 其余全高峰。之前用服务端回包里的 peakNow，回包没到之前会先显示"空闲"，看着像判断错了。
      const peakNowVal = (() => {
        const now = new Date();
        const m = now.getHours() * 60 + now.getMinutes();
        const off = m >= 30 && m < 8 * 60 + 30;
        return !off;
      })();

      const navItem = (key, label, hint) => h('div', {
        key, className: 'nkb-navitem' + (state.docKey === key ? ' on' : ''),
        onClick: () => patch({ docKey: key, editing: false }), title: hint || key,
      }, h('span', { className: 'nkb-dot' }), h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, label));

      const docLen = (key) => (state.docs && typeof state.docs[key] === 'string' ? state.docs[key].length : 0);
      const shortLen = (n) => (n >= 10000 ? (n / 10000).toFixed(1) + ' 万' : n >= 1000 ? (n / 1000).toFixed(1) + 'k' : String(n));
      // 左侧搜索：直接在已加载的文档里数命中，点结果跳过去。
      // 不动用后端——十几份文档也就几十万字，本地数一遍是毫秒级。
      const navQ = String(state.navQ || '').trim();
      const navHits = navQ
        ? Object.keys(state.docs || {})
            .map((key) => {
              const text = state.docs[key] || '';
              const low = text.toLowerCase();
              const q = navQ.toLowerCase();
              let n = 0;
              let at = low.indexOf(q);
              let first = -1;
              while (at >= 0 && n < 999) { if (first < 0) first = at; n += 1; at = low.indexOf(q, at + q.length); }
              return n ? { key, n, at: first } : null;
            })
            .filter(Boolean)
            .sort((a, b) => b.n - a.n)
        : [];

      const labelOf = (key) => (DOC_KEYS.find((d) => d[0] === key) || [])[1] || key;
      const navResults = h('div', null,
        h('div', { className: 'nkb-h' }, navHits.length ? `命中 ${navHits.length} 份` : '没有命中'),
        navHits.slice(0, 8).map((hit) => h('div', {
          key: hit.key,
          className: 'nkb-navitem',
          title: labelOf(hit.key),
          onClick: () => patch({ docKey: hit.key, editing: false, navQ: '' }),
        },
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, labelOf(hit.key)),
          h('span', { className: 'nkb-navcount' }, hit.n + ' 处'))));

      const nav = h('div', {
        className: 'nkb-nav',
        style: pageFlow && paneH
          ? { maxHeight: Math.max(240, paneH - headH - 10), top: headH || 0 }
          : undefined,
      },
        h('div', { className: 'nkb-navfilter' },
          h('input', {
            className: 'nkb-input',
            placeholder: '搜文档 · 关键词',
            value: state.navQ || '',
            onChange: (e) => patch({ navQ: e.target.value }),
          })),
        navQ ? navResults : h('div', null,
          h('div', { className: 'nkb-h nkb-hstick' }, '知识库'),
          DOC_KEYS.map(([key, label, hint]) => {
            const len = docLen(key);
            return h('div', {
              key, className: 'nkb-navitem' + (state.docKey === key ? ' on' : ''),
              title: (hint || key) + (len ? ` · ${len} 字` : ' · 还没写'),
              onClick: () => patch({ docKey: key, editing: false }),
            },
              h('span', { className: 'nkb-dot' }),
              h('span', { style: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' } }, label),
              h('span', { className: 'nkb-navcount' }, len ? shortLen(len) : '—'));
          }),
          h('div', { className: 'nkb-h nkb-hstick' }, '索引'),
          navItem('__meta', '实测指标', 'index/stats.json'),
      h('div', {
        key: '__global17',
        className: 'nkb-navitem' + (state.docKey === '__global17' ? ' on' : ''),
        title: '所有书共用：<工作区>\\.dsh\\common\\17-我的改法.md',
        onClick: async () => {
          patch({ docKey: '__global17', editing: false });
          try {
            const r = await call('global17', {});
            patch({ global17: r.text || '', global17Draft: r.text || '' });
            try {
              const q = await call('rules17', {});
              patch({ rules17: q });
            } catch (e) { patch({ rules17: null }); }
          } catch (error) { patch({ error: '读全局改法失败：' + String(error.message || error) }); }
        },
      }, [h('span', { className: 'nkb-dot' }), h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, '作者改法（全局）')]),
          h('div', { className: 'nkb-h nkb-hstick' }, '精读与番外'),
          navItem('__cards', '精读卡片', '逐章卡片 · 可手改'),
          navItem('__side', '番外集', '每一集、每一篇 · 字数与时间'),
          h('div', { className: 'nkb-h nkb-hstick' }, '成稿'),
          h('div', {
            key: '__drafts', className: 'nkb-navitem' + (state.docKey === '__drafts' ? ' on' : ''),
            title: '续写出来的正文：每章都能看、能体检、能去 AI 味',
            onClick: () => { patch({ docKey: '__drafts' }); loadDrafts(); },
          }, h('span', { className: 'nkb-dot' }), h('span', { style: { flex: 1 } }, '正文成稿'),
             h('span', { className: 'nkb-navcount' }, state.drafts ? String(state.drafts.length) : '—')),
          h('div', {
            key: '__outline', className: 'nkb-navitem' + (state.docKey === '__outline' ? ' on' : ''),
            title: '这一卷要写什么（点了能看能改）',
            onClick: () => { patch({ docKey: '__outline' }); openOutline(null); },
          }, h('span', { className: 'nkb-dot' }), h('span', { style: { flex: 1 } }, '大纲'),
             h('span', { className: 'nkb-navcount' }, state.outline && state.outline.files ? String(state.outline.files.length) : '—')),
          navItem('08-接力条', '接力条', state.baton && state.baton.aligned === false
            ? '⚠ 债表版本 ch' + state.baton.version + '，最新一章是 ch' + state.baton.latest + '：对不上，要重写'
            : '每章的三件事 + 债表版本'),
          h('div', { className: 'nkb-h' }, '正文与番外')));

      const currentDoc = state.docs[state.docKey] || '';

  const docTitle = state.docKey === '__draftfile' ? ((state.draftText && state.draftText.file) || '正文')
        : state.docKey === '__global17' ? '作者改法（全局）' : state.docKey === '__drafts' ? '正文成稿' : state.docKey === '__outline' ? '大纲' : state.docKey === '__meta' ? '实测指标' : state.docKey === '__cards' ? '精读卡片' : state.docKey === '__side' ? '番外集' : (DOC_KEYS.find((d) => d[0] === state.docKey) || [])[1] || state.docKey;

      const histItems = state.histMode && state.histMode.items && state.histMode.items.length
        ? state.histMode.items.map((it) => {
            const label = String(it.stamp).replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3 $4:$5:$6');
            const on = state.histMode.pick === it.stamp;
            return h('div', {
              key: it.stamp,
              className: 'nkb-histitem' + (on ? ' on' : ''),
              onClick: () => readHistory(it.stamp),
            }, label);
          })
        : h('div', { style: { fontSize: 11.5, color: 'var(--fg2)' } }, '还没有历史版本（第一次保存后才开始记）');

      const copyHistText = () => {
        try {
          navigator.clipboard.writeText(state.histMode.text);
          patch({ note: '已复制这一版全文。' });
        } catch {
          patch({ note: '复制失败，请手动选中。' });
        }
      };

      const histRight = state.histMode && state.histMode.text
        ? h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' } },
            h('div', { className: 'nkb-scroll', style: { flex: 1, fontSize: 12.5, lineHeight: 1.9, whiteSpace: 'pre-wrap' } }, state.histMode.text),
            h('div', { style: { display: 'flex', gap: 8, paddingTop: 10 } },
              h(Btn, { kind: 'pri', onClick: () => restoreHistory(state.histMode.pick) }, '恢复这一版'),
              h(Btn, { onClick: copyHistText }, '复制全文')))
        : h('div', { style: { fontSize: 12, color: 'var(--fg2)' } }, '左边点一个版本，右边看内容。');

      const histLeft = h('div', { style: { width: 210, flexShrink: 0 } },
        h('div', { style: { fontSize: 12, fontWeight: 600, marginBottom: 6 } }, '历史版本 · ' + (state.histMode ? state.histMode.key : '')),
        h(Btn, { onClick: () => patch({ histMode: null }) }, '返回正文'),
        h('div', { style: { marginTop: 8 } }, histItems));

      const histView = state.histMode
        ? h('div', { className: 'nkb-scroll', style: { flex: 1, display: 'flex', gap: 14, padding: '14px 18px' } }, histLeft, histRight)
        : null;

      const copyText = (text, msg) => () => {
        try {
          navigator.clipboard.writeText(text);
          patch({ note: msg });
        } catch {
          patch({ note: '复制失败，请手动选中。' });
        }
      };

      const readHead = state.readFile
        ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 18px', borderBottom: '1px solid var(--line2)' } },
            h(Btn, { onClick: () => patch({ readFile: null }) }, '返回列表'),
            h('div', { style: { minWidth: 0 } },
              h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, state.readFile.set + ' / ' + state.readFile.name),
              h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', wordBreak: 'break-all' } },
                state.readFile.path + ' · ' + state.readFile.bytes + ' 字节')),
            h('span', { style: { flex: 1 } }),
            h(Btn, { onClick: copyText(state.readFile.path, '路径已复制。') }, '复制路径'),
            h(Btn, { onClick: copyText(state.readFile.text, '正文已复制。') }, '复制正文'))
        : null;

      const readView = state.readFile
        ? h('div', { className: 'nkb-scroll', style: { flex: 1, display: 'flex', flexDirection: 'column' } },
            readHead,
            h('div', { className: 'nkb-doc', style: { padding: '16px 22px' } }, renderMarkdown(state.readFile.text || '')))
        : null;


      const b = state.baton;
      const batonWarn = (state.docKey === '08-接力条' && b)
        ? h('div', {
            key: 'bcard',
            style: {
              margin: '8px 16px 0', padding: '8px 10px', borderRadius: 8, fontSize: 11.5,
              border: '1px solid ' + (b.mismatch ? '#8a3a3a' : 'var(--line2)'),
              background: b.mismatch ? 'rgba(138,58,58,.12)' : 'transparent',
              color: b.mismatch ? '#e08a8a' : 'var(--fg2)',
            },
          }, [
            h('div', { key: 'l' },
              (b.writtenChapter ? ('接力条写的：第 ' + b.writtenChapter + ' 章') : '接力条还没写「已写到」')
              + '　·　'
              + (b.diskChapter ? ('磁盘：第 ' + b.diskChapter + ' 章') : '磁盘：还没有正文')),
            b.mismatch
              ? h('div', { key: 'm', style: { marginTop: 4, lineHeight: 1.6 } },
                  '⚠ 对不上：接力条说写到第 ' + b.writtenChapter + ' 章，正文目录里最新是第 ' + b.diskChapter
                  + ' 章。要么它漏了回写，要么这一章没落盘——点「对齐到磁盘」改版本号，再手工补下面三件事。')
              : null,
            h('div', { key: 'btn', style: { display: 'flex', gap: 8, marginTop: 6 } }, [
              b.mismatch
                ? h(Btn, {
                    key: 'a',
                    style: { padding: '4px 9px' },
                    onClick: () => {
                      const fixed = String(b.text || '').replace(
                        /(- 已写到：)[^\n]*/,
                        '$1第' + b.diskChapter + '章（已按磁盘对齐，下面几项请人工补）',
                      );
                      patch({ batonDraft: fixed, batonModal: true });
                    },
                    title: '把「已写到」直接改成磁盘上的第 ' + b.diskChapter + ' 章',
                  }, '对齐到磁盘')
                : null,
              h(Btn, {
                key: 'e',
                style: { padding: '4px 9px' },
                disabled: !!state.busy,
                onClick: () => patch({ batonDraft: b.text || '', batonModal: true }),
              }, '编辑'),
            ]),
          ])
        : (state.docKey === '08-接力条' && state.baton && state.baton.aligned === false)
        ? h('div', {
            key: 'bwarn',
            style: {
              margin: '8px 16px 0', padding: '8px 10px', borderRadius: 8, fontSize: 11.5,
              border: '1px solid #8a3a3a', background: 'rgba(138,58,58,.12)', color: '#e08a8a',
            },
          }, '⚠ 这份接力条的「债表版本」写的是 ch' + state.baton.version + '，最新一章已经是 ch' + state.baton.latest
            + '。把版本号和下面三件事改成最新的，否则下一章会对着旧债写。')
        : null;

      const docHead = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderBottom: '1px solid var(--line2)' },
      },
        h('div', { style: { minWidth: 0 } },
          h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, docTitle),
          h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 1 } },
            state.docKey === '__drafts' ? ((state.active && (state.active.outputDir || '')) || '续写稿目录')
              : state.docKey === '__outline' ? ('续写稿目录 · ' + ((state.outline && state.outline.pick) || '大纲文件'))
              : state.docKey === '__meta' ? 'index/stats.json'
              : state.docKey === '__draftfile' ? ((state.draftText && state.draftText.file) || '正文')
      : state.docKey === '__side' ? '续写稿/番外集'
      : state.docKey === '__cards' ? (state.cardsDir || '精读卡片目录')
              : `kb/${state.docKey}.md · ${currentDoc.length} 字`)),
        h('span', { style: { flex: 1 } }),
        (state.docKey === '__meta' || state.docKey === '__cards' || state.docKey === '__side' || state.docKey === '__drafts' || state.docKey === '__outline' || state.docKey === '__draftfile')
          ? null
          : h('input', {
              className: 'nkb-input',
              placeholder: '搜…',
              value: state.q || '',
              onChange: (e) => patch({ q: e.target.value }),
              style: { width: 130, height: 26, fontSize: 12 },
            }),
        (state.docKey === '__meta' || state.docKey === '__side' || state.docKey === '__cards' || state.docKey === '__drafts' || state.docKey === '__outline' || state.docKey === '__draftfile' || state.docKey === '__global17')
          ? null
          : h(Btn, { onClick: () => openHistory(state.docKey) }, '历史'),
        (state.docKey === '__meta' || state.docKey === '__cards' || state.docKey === '__side' || state.docKey === '__drafts' || state.docKey === '__outline' || state.docKey === '__draftfile')
          ? null
          : state.editing
            ? h(React.Fragment, null,
                h(Btn, { onClick: () => patch({ editing: false }) }, '取消'),
                h(Btn, { kind: 'pri', onClick: saveDoc }, '保存'))
            : h(Btn, { onClick: () => patch({ editing: true, draft: currentDoc }) }, '编辑'));

      /* ---- 正文成稿视图 ---- */
      const inspectVerdictOf = (file) => {
        const map = state.inspectMap || {};
        // 键名容错：服务端落盘带 .md，列表里 d.file 也可能不带，两种都试。
        let raw = map[file];
        if (raw === undefined) raw = map[file + '.md'];
        if (raw === undefined) raw = map[String(file || '').replace(/\.md$/, '')];
        // 两种形状都要认：数组（本机缓存 / 旧格式），或服务端落盘的 {at, level, verdict}
        const v = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.verdict) ? raw.verdict : null);
        if (!v || !v.length) return null;
        const bad = v.some((x) => /断链|超限条目|有超限/.test(x));
        const warn = v.some((x) => /偏弱|只超人类/.test(x));
        return { text: v.join(' · '), bad, warn, level: raw && raw.level };
      };

      const draftsView = h('div', { className: 'nkb-scroll', style: { flex: 1, minHeight: 0 } }, [
        h('div', { key: 'bar', style: { padding: '14px 18px 6px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('div', { key: 't', style: { minWidth: 0 } }, [
            h('div', { key: 'a', style: { fontSize: 12.5, fontWeight: 600 } }, '正文成稿'),
            h('div', { key: 'b', style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 2 } },
              (state.drafts || []).length
                ? (state.drafts.length + ' 章 · 下一章 ch' + (state.next || '?'))
                : '还没有正文：用「技能 → 续写正文」开新对话，写完的稿会落进成稿目录下的「正文」子文件夹（老库则落在成稿目录本身）'),
            h('div', { key: 'c', style: { fontSize: 10, color: 'var(--fg2)', marginTop: 2, fontFamily: 'ui-monospace,Menlo,monospace' } },
              '体检缓存 ' + Object.keys(state.inspectMap || {}).length + ' 条'
              + (typeof state.inspectSrv === 'number' ? '（服务端 ' + state.inspectSrv + ' 条）' : '（服务端未拉到）')),
          ]),
            h('div', { key: 'keep', style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 4 } },
              '想原样保留某一段：在段首打一个 ￥（中文输入法 Shift+4）。去 AI 味时这一整段会跳过、一个字都不改，交稿前把 ￥ 删掉。'),
          h('span', { key: 'f', style: { flex: 1 } }),
          h(Btn, {
            key: 'lr',
            title: '复制一段话给 agent：先把它写进我的改法，再动稿',
            onClick: () => {
              const txt = '先落账再改：把我的要求写进我的改法（走 kbq.py learn，或直接改 17-我的改法.md），再按它改这一章。\n要求：';
              const done = (ok) => {
                patch({ note: ok ? '已复制，去对应章节的对话里粘贴' : null, error: ok ? null : '复制失败，请手动选中提示词' });
                if (ok) setTimeout(() => { try { patch({ note: null }); } catch (e) {} }, 2200);
              };
              if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(() => done(true), () => done(false));
              else done(false);
            },
          }, '改稿话术'),
          h(Btn, {
            key: 'nud',
            title: '把「这一章不许用的开头/收尾 + 最早一条伏笔」复制出来；在旧对话里直接粘贴',
            onClick: () => {
              call('nudges', { id: state.active.id }).then((r) => {
                const txt = ((r && r.lines) || []).map((x) => '- ' + x).join('\n');
                const done = (ok) => patch({ note: ok ? '已复制本章两条硬要求，粘到旧对话里就行' : '复制失败，请手动选中复制' });
                if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(() => done(true), () => done(false));
                else done(false);
                setTimeout(() => patch({ note: null }), 2400);
              }).catch(() => patch({ note: '取不到硬要求' }));
            },
          }, '复制本章要求'),
          h(Btn, {
            key: 'settle',
            title: 'agent 写不进 kb 时用这个：宿主代你把 08/骨架/15/_changes/债表版本 落一遍',
            onClick: async () => {
              patch({ busy: '一键落账…' });
              try {
                const r = await call('settle', { id: state.active.id });
                patch({ busy: null, note: '落账 ' + r.draft + '：' + (r.done || []).join('、') });
                loadDrafts();
              } catch (e) {
                patch({ busy: null, error: e.message || String(e) });
              }
              setTimeout(() => patch({ note: null }), 3600);
            },
          }, '一键落账'),
          h(Btn, {
            key: 'settleAll',
            title: '把「有回执但没记进账」的章节一次补齐（沙箱挡过、漏点的都在这里补）',
            onClick: async () => {
              patch({ busy: '补齐落账…' });
              try {
                const r = await call('settleAll', { id: state.active.id });
                const bad = (r.rows || []).filter((x) => x.error);
                patch({ busy: null, note: bad.length ? ('补齐 ' + r.settled + ' 章，失败 ' + bad.length + '：' + bad[0].error) : ('补齐 ' + r.settled + ' 章') });
                loadDrafts();
              } catch (e) {
                patch({ busy: null, error: e.message || String(e) });
              }
              setTimeout(() => patch({ note: null }), 4200);
            },
          }, '补齐落账'),
          h(Btn, { key: 'r', onClick: loadDrafts }, '刷新'),
          h(Btn, {
            key: 'deai',
            onClick: () => {
              const d = (state.drafts || [])[(state.drafts || []).length - 1];
              openSkill({ id: 'deai', name: '去 AI 味', skill: 'novel-kb-deai', need: d ? '改 ' + d.file : '改最新一章' });
            },
          }, '去 AI 味'),
          h(Btn, {
            key: 'hr',
            title: '只跑人味基线（deai_report.py），看这一章超没超两栏',
            onClick: async () => {
              const d = (state.drafts || [])[(state.drafts || []).length - 1];
              if (!d) { patch({ error: '还没有成稿' }); return; }
              patch({ busy: '跑人味报告…' });
              try {
                const r = await call('inspect', { id: state.active.id, file: d.file, only: 'deai' });
                patch({ busy: null, inspect: r });
              } catch (error) { patch({ busy: null, error: '人味报告失败：' + String(error.message || error) }); }
            },
          }, '人味报告'),
        ]),
        h('div', { key: 'rows', style: { padding: '4px 12px 18px' } },
          (state.drafts || []).length
            ? state.drafts.map((d) => {
                const v = inspectVerdictOf(d.file);
                return h('div', {
                  key: d.file,
                  style: {
                    display: 'flex', alignItems: 'center', gap: 10, padding: '9px 10px', marginBottom: 4,
                    border: '1px solid var(--line2)', borderRadius: 8,
                    borderLeft: '3px solid ' + (v ? (v.bad ? '#8a3a3a' : v.warn ? '#8a6d1f' : '#2f7d4f') : 'var(--line2)'),
                  },
                }, [
                  h('span', { key: 'n', style: { fontSize: 11, color: 'var(--fg2)', width: 40 } }, 'ch' + d.chapter),
                  h('span', { key: 't', style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, d.title || d.file),
                  h('span', { key: 'c', style: { fontSize: 10.5, color: 'var(--fg2)', width: 64, textAlign: 'right' } }, d.chars + ' 字'),
                  h('span', {
                    key: 'v',
                    style: {
                      fontSize: 10.5, width: 150, textAlign: 'right',
                      color: v ? (v.bad ? '#e05252' : v.warn ? '#c9a227' : '#3fa36b') : 'var(--fg2)',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    },
                    title: v ? v.text : '还没体检',
                  }, v ? (v.bad ? '不合格' : v.warn ? '偏弱' : '合格') : ((state.inspectMap || {})[d.file] && (state.inspectMap || {})[d.file].deaiAt ? '人味已查' : '未体检')),
                  v && (v.bad || v.warn)
                    ? h(Btn, {
                        key: 'fix',
                        title: '照体检报告改这一章（开「去 AI 味」，带上这份稿的路径与问题）',
                        onClick: async () => {
                          // 「去改」必须带完整报告：只写一句判词，改稿 agent 等于在猜。
                          let extra = v.text;
                          if (state.active) {
                            patch({ busy: '取体检报告…' });
                            try {
                              const r = await call('inspect', { id: state.active.id, file: d.file });
                              const body = (r.sections || []).map((s) => '【' + (s.title || '') + '】\n' + (s.text || '')).join('\n\n');
                              if (body.trim()) extra = body.slice(0, 2400);
                              const m = { ...(mapRef.current || {}) };
                              m[r.draft] = { at: Date.now(), level: r.level || null, verdict: r.verdict || [] };
                              mapRef.current = m;
                              localSet('nkb:inspect:' + state.active.id, JSON.stringify(m));
                              patch({ busy: null, inspectMap: m });
                            } catch (error) {
                              patch({ busy: null, error: '取体检报告失败：' + String(error.message || error) });
                            }
                          }
                          openSkill({
                            id: 'deai', name: '去 AI 味', skill: 'novel-kb-deai',
                            seed: '改 ' + d.file + '，按下面这份体检报告逐条改，不要凭印象',
                            needHint: '改 ' + d.file + '，按体检报告逐条改',
                            append: '—— 体检报告（这一章刚跑出来的原文）——\n' + extra,
                          });
                        },
                      }, '去改')
                    : null,
                  h(Btn, {
                    key: 'hr',
                    title: '只跑人味基线（deai_report.py），看这一章超没超两栏',
                    onClick: () => runInspect(d.file, { only: 'deai' }),
                  }, '人味'),
                  h(Btn, { key: 'i', onClick: () => runInspect(d.file) }, '体检'),
                  h(Btn, { key: 'o', onClick: () => openDraftText(d.file) }, '打开'),
                ]);
              })
            : h('div', { key: 'empty', style: { fontSize: 12, color: 'var(--fg2)', padding: '10px 6px' } },
                state.drafts === null
                  ? '正在读成稿目录…（一直停在这里就点右上「刷新」）'
                  : [
                    h('div', { key: 'l1' }, '这个目录里还没有正文。'),
                    h('div', { key: 'l2', style: { marginTop: 4, opacity: 0.75 } },
                      '正文要放在成稿目录下的 正文\\ 这个文件夹里（面板读的就是它）；文件名写成 ch0953-章名.md，章号会自动认。'),
                    (state.draftsRootStray || 0) > 0
                      ? h(Btn, { key: 'cl', onClick: doCollect }, '把根目录的 ' + state.draftsRootStray + ' 份稿收进 正文/')
                      : null,
                    h('div', { key: 'l3', style: { marginTop: 6, opacity: 0.65 } },
                      '也可以点「技能 → 续写正文」开新对话，写完的稿会直接落进 正文\\。'),
                  ])),
      ]);

      /* ---- 大纲视图 ---- */
      // 整页滚动模式下 .nkb-flow .nkb-scroll 会被设成 overflow:visible，
      // 大纲这一栏因此滚不动。这里用内联样式压住，保证它自己一定滚。
      // 这里不要自己开滚动条：给固定高度会把后面所有栏的滚动一起撑坏。
      // 跟文档栏一样做普通块，由外层滚动。
      const outlineView = h('div', { className: 'nkb-doc', style: { padding: 0 } }, [
        h('div', { key: 'bar', style: { padding: '14px 18px 6px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('div', { key: 't', style: { minWidth: 0 } }, [
            h('div', { key: 'a', style: { fontSize: 12.5, fontWeight: 600 } }, '大纲'),
            h('div', { key: 'b', style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 2 } },
              !state.outline
                ? '正在读大纲文件…'
                : ((state.outline.pick || '未选中文件') + ' · ' + (state.outline.text || '').length + ' 字 · 下一章 ch' + (state.outline.next || state.next || '?'))),
          ]),
          h('span', { key: 'f', style: { flex: 1 } }),
          h(Btn, { key: 'r', onClick: () => openOutline(null) }, '刷新'),
          h(Btn, { key: 'sk', kind: 'pri', onClick: () => openSkill({ id: 'outline', name: '续写大纲', skill: 'novel-kb-outline', need: '规划多少章、要不要跳时间、要不要写婚后、保留多少压迫感' }) }, '续写大纲'),
          h(Btn, {
            key: 'new',
            onClick: async () => {
              const from = (state.outline && state.outline.next) || state.next || 1;
              const name = '大纲-' + from + '-' + (from + 4) + '.md';
              try {
                await call('outline', { id: state.active.id, action: 'save', file: name, create: true, text: '# 大纲 · 第' + from + '–' + (from + 4) + '章\n\n## 一句话定位\n\n（这一段的定位）\n' });
                await openOutline(name);
                patch({ docKey: '__outline', outlineEditing: false });
              } catch (error) {
                patch({ error: '新建大纲失败：' + String(error.message || error) });
              }
            },
          }, '新建大纲'),
          state.outlineEditing
            ? h(React.Fragment, { key: 'ed' }, [
                h(Btn, { key: 'c', onClick: () => { openOutline(state.outline && state.outline.pick); patch({ outlineEditing: false }); } }, '取消'),
                h(Btn, { key: 's', kind: 'pri', disabled: !(state.outline && state.outline.dirty), onClick: saveOutline }, state.outline && state.outline.dirty ? '保存' : '已保存'),
              ])
            : h(Btn, { key: 'e', onClick: () => patch({ outlineEditing: true }) }, '编辑'),
        ]),
        h('div', { key: 'chips', style: { display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 18px 10px' } },
          ((state.outline && state.outline.files) || []).map((f) => h('div', {
            key: f.file,
            className: 'nkb-chip' + (state.outline && state.outline.pick === f.file ? ' nkb-chip-on' : ''),
            title: (f.from ? 'ch' + f.from + '–' + f.to : '未标范围') + ' · ' + f.chars + ' 字 · ' + f.mtime,
            onClick: () => { openOutline(f.file); patch({ outlineEditing: false }); },
          }, f.from ? f.from + '–' + f.to : f.file))),
        state.outlineEditing
          ? h('textarea', {
              key: 'ta',
              className: 'nkb-textarea',
              style: { flex: 1, minHeight: 320, margin: '0 18px 18px', padding: '12px 14px', borderRadius: 8, border: '1px solid var(--line2)', background: 'transparent', color: 'inherit', fontSize: 13.5, lineHeight: 1.9, fontFamily: 'inherit', resize: 'vertical' },
              value: (state.outline && state.outline.text) || '',
              spellCheck: false,
              onChange: (e) => patch({ outline: { ...state.outline, text: e.target.value, dirty: true } }),
            })
          : h('div', { key: 'body', className: 'nkb-doc', style: { padding: '0 22px 24px' } },
              !state.outline
                ? '正在读大纲…（一直停在这里就点右上「刷新」）'
                : (state.outline.files || []).length === 0
                  ? '还没有大纲。点「新建大纲」，或者点「续写大纲」用技能生成一份（文件名要写成 大纲-<起章>-<止章>.md）。'
                  : (state.outline.text ? renderMarkdown(state.outline.text) : '（这份大纲还是空的，点「编辑」补上。）')),
      ]);

      /* ---- 精读卡片视图 ---- */
      const plan = state.plan;
      const total = plan ? plan.chapterCount : 0;
      const pct = total ? Math.round((state.deepFilled / total) * 100) : 0;
      const missing = total ? Math.max(0, total - Number(state.deepFilled || 0)) : 0;
      const filter = (state.cardQuery || '').trim();
      const cardRows = (state.cards || []).filter((c) => !filter || String(c.no).includes(filter));

      const cardsView = h('div', { className: 'nkb-scroll', style: { flex: 1, minHeight: 0 } },
        h('div', { style: { padding: '14px 18px 4px' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
            h('div', { style: { minWidth: 0 } },
              h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, '深度精读 · 逐章卡片'),
              h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 2, wordBreak: 'break-all' } },
                plan
                  ? `${plan.batchSize} 章/批 · 共 ${plan.batches.length} 批 · 待处理 ${state.deepPending} 批 · ${state.cardsDir}`
                  : '还没有计划：点右边「开始精读」会自动建计划 + 开会话。')),
            h('span', { style: { flex: 1 } }),
            missing > 0
              ? h(Btn, { kind: 'pri', onClick: () => startDeep(null, 'fill') }, `补漏（${missing} 章）`)
              : null,
            h(Btn, { onClick: () => startDeep(null, 'all') }, state.deepFilled ? '继续精读' : '开始精读（全量）'),
            h(Btn, { onClick: () => state.active && loadDeep(state.active.id) }, '刷新')),
          h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 6 } },
            missing > 0
              ? `有 ${missing} 章没读到：点「补漏」只跑这些章，已有的不会重读、知识库也不会动。`
              : '全部章节都有卡片了。改过卡片想更新知识库，用技能「精修知识库」或 /novel-kb-merge（不再放按钮，避免误触）。'),
          h('div', { className: 'nkb-bar', style: { marginTop: 10 } },
            h('div', { className: 'nkb-barfill', style: { width: `${pct}%` } })),
          h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 4 } },
            `${state.deepFilled} / ${total} 章有内容（${pct}%）· 绿=整批完成，黄=部分完成`),
          state.estimate
            ? h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 3 } },
                `费用估算：输入约 ${fmt(state.estimate.inputTokens)} token · 输出约 ${fmt(state.estimate.outputTokens)} token · 合计约 ¥${state.estimate.priceLow}–¥${state.estimate.priceHigh}（按 DeepSeek V3 单价粗算，含子 agent 与重跑余量前；实际按你所用模型计价）`)
            : null),
        plan
          ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, padding: '8px 18px 10px' } },
              plan.batches.map((b) => h('div', {
                key: b.no,
                className: 'nkb-batch' + (b.status === 'done' ? ' on' : b.status === 'partial' ? ' part' : ''),
                title: `第 ${b.no} 批 · ch${b.from}–ch${b.to} · ${b.done}/${b.total}`,
              }, String(b.no))))
          : null,
        h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', padding: '0 18px 10px' } },
          h('input', {
            className: 'nkb-input', style: { width: 110, fontSize: 11.5 }, placeholder: '章号筛选',
            value: state.cardQuery, onChange: (e) => patch({ cardQuery: e.target.value }),
          }),
          h('span', { style: { fontSize: 10.5, color: 'var(--fg2)' } }, '点左边章名看卡片；卡片能直接改，保存不影响批次状态。')),
        h('div', { style: { display: 'flex', alignItems: 'flex-start', padding: '0 18px 28px' } },
          h('div', { style: { width: 172, maxHeight: 380, overflow: 'auto', borderRight: '1px solid var(--line2)' } },
            cardRows.length
              ? cardRows.map((c) => h('div', {
                  key: c.no,
                  className: 'nkb-navitem' + (state.cardNo === c.no ? ' on' : ''),
                  title: c.title,
                  onClick: () => openCard(c.no),
                },
                  h('span', { className: 'nkb-dot' }),
                  h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                    `ch${String(c.no).padStart(4, '0')} ${c.title || ''}`)))
              : h('div', { style: { padding: 10, fontSize: 11, color: 'var(--fg2)' } }, '没有匹配的章')),
          h('div', { style: { flex: 1, minWidth: 0, paddingLeft: 12 } },
            state.cardNo
              ? h(React.Fragment, null,
                  h('div', { style: { display: 'flex', gap: 8, marginBottom: 6 } },
                    h(Btn, { onClick: () => patch({ cardEditing: !state.cardEditing }) },
                      state.cardEditing ? '只读' : '编辑'),
                    state.cardEditing ? h(Btn, { kind: 'pri', onClick: saveCard }, '保存') : null),
                  h('textarea', {
                    className: 'nkb-scroll', spellCheck: false,
                    style: {
                      width: '100%', minHeight: 320, padding: 12, borderRadius: 10, border: '1px solid var(--line)',
                      background: 'color-mix(in srgb,currentColor 4%,transparent)', color: 'inherit',
                      fontSize: 12, lineHeight: 1.75, resize: 'vertical', outline: 'none',
                      fontFamily: 'ui-monospace,Menlo,Consolas,monospace',
                    },
                    value: state.cardDraft, readOnly: !state.cardEditing,
                    onChange: (e) => patch({ cardDraft: e.target.value }),
                  }))
              : h('div', { style: { fontSize: 11.5, color: 'var(--fg2)' } },
                  '左边挑一章看卡。卡片是「索引」不是摘要：事 / 人 / 位移 / 物件 / 伏笔 / 3–5 句逐字金句 / 温度。'))));

      // 正文成稿点「打开」：和番外集一样是一个真面板，不是只把文字塞进 state。
      const dfFile = (state.draftText && state.draftText.file) || '';
      const dfText = (state.draftText && state.draftText.text) || '';
      const saveDraftText = async () => {
        if (!state.active || !dfFile) return;
        patch({ busy: '保存正文…' });
        try {
          const r = await call('saveDraft', { id: state.active.id, file: dfFile, text: state.draftEdit });
          patch({
            draftText: { file: dfFile, text: state.draftEdit },
            draftEditing: false,
            busy: '',
            note: '已保存 ' + dfFile + '（' + r.before + ' → ' + r.after + ' 字）',
          });
          setTimeout(() => patch({ note: null }), 2600);
        } catch (error) {
          patch({ busy: '', error: '保存失败：' + String(error.message || error) });
        }
      };
      // 这一行不放进滚动内容里，挂在 docHead 下面（见 projectView），所以永远看得见
      const barInner = [
        h('b', { key: 't', style: { fontSize: 13 } }, dfFile || '正文'),
        h('span', { key: 'c', style: { fontSize: 11, color: 'var(--fg2)' } },
          (state.draftEditing ? state.draftEdit.length : dfText.length) + ' 字'),
        h('span', { key: 's', style: { flex: 1 } }),
        state.draftEditing
          ? h(Btn, { key: 'sv', kind: 'pri', onClick: saveDraftText }, '保存')
          : h(Btn, { key: 'e', onClick: () => patch({ draftEditing: true, draftEdit: dfText }) }, '编辑'),
        state.draftEditing
          ? h(Btn, { key: 'cx', onClick: () => patch({ draftEditing: false }) }, '取消')
          : null,
        h(Btn, { key: 'i', onClick: () => runInspect(dfFile) }, '体检'),
        h(Btn, { key: 'b', onClick: () => { patch({ docKey: '__drafts', draftEditing: false }); loadDrafts(); } }, '回目录'),
      ];
      const draftBar = h('div', {
        ref: barRef,
        style: {
          display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap',
          padding: '10px 20px', borderBottom: '1px solid var(--line2)', flex: '0 0 auto',
        },
      }, [
      ].concat(barInner));

      const draftFileView = h('div', { className: 'nkb-doc', style: { padding: 0 } },
        h('div', { key: 'body', className: 'nkb-doc', style: { padding: '8px 22px 26px' } },
          state.draftEditing
            ? h('textarea', {
              key: 'ta',
              value: state.draftEdit,
              onChange: (e) => patch({ draftEdit: e && e.target ? e.target.value : '' }),
              style: {
                width: '100%', minHeight: 'calc(100vh - 270px)', resize: 'vertical',
                lineHeight: 1.95, fontSize: 13.5, padding: '12px 14px',
                fontFamily: 'inherit', color: 'var(--fg)',
                background: 'var(--soft)', border: '1px solid var(--line)', borderRadius: 8,
              },
            })
            : (dfText ? renderMarkdown(dfText) : '（这一章还没读到内容，点「回目录」再打开一次。）')));

      const globalView = h('div', { className: 'nkb-doc', style: { padding: 0 } }, [
        h('div', { key: 'bar', style: { padding: '14px 22px 6px', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } }, [
          h('div', { key: 't', style: { minWidth: 0 } }, [
            h('div', { key: 'a', style: { fontSize: 12.5, fontWeight: 600 } }, '作者改法（全局）'),
            h('div', { key: 'b', style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 2 } },
              '所有书共用 · ' + ((state.global17 || '').length) + ' 字 · 改它等于改全部作品'),
          ]),
          h('span', { key: 'f', style: { flex: 1 } }),
          state.editing
            ? h(React.Fragment, { key: 'ed' }, [
                h(Btn, { key: 'c', onClick: () => patch({ editing: false }) }, '取消'),
                h(Btn, {
                  key: 's', kind: 'pri',
                  onClick: async () => {
                    try {
                      const r = await call('global17', { text: state.draft || '' });
                      patch({ editing: false, global17: state.draft || '', global17Draft: state.draft || '', note: '已保存（' + r.chars + ' 字）' });
                    } catch (error) { patch({ error: '保存失败：' + String(error.message || error) }); }
                  },
                }, '保存'),
              ])
            : h(Btn, { key: 'e', onClick: () => patch({ editing: true, draft: state.global17 || '' }) }, '编辑'),
        ]),
        h('div', { key: 'r17', style: { padding: '0 22px 12px' } },
          h('div', { style: { fontSize: 11, color: 'var(--fg2)', marginBottom: 6 } },
            !state.rules17
              ? '机器判据：读不到（点上面「编辑」看一眼第七节的 rules17 代码块还在不在）'
              : '机器判据：启用 ' + state.rules17.enabled + ' / ' + state.rules17.total + ' 条 · 过半算过（≥' + Math.ceil(state.rules17.total / 2) + ' 条）· 点一行就是开关'),
          (state.rules17 && state.rules17.rules || []).map((r) => h('div', {
            key: 'r' + r.no,
            style: { display: 'flex', gap: 8, alignItems: 'baseline', padding: '5px 0', borderBottom: '1px solid var(--line2)' },
          }, [
            h('span', { style: { fontSize: 11, opacity: 0.6, width: 22 } }, r.no),
            h('button', {
              className: 'nkb-chip' + (r.on ? ' nkb-chip-on' : ''),
              style: { fontSize: 11, padding: '1px 7px' },
              onClick: async () => {
                try {
                  const q = await call('rules17', { action: 'toggle', no: r.no, on: !r.on });
                  patch({ rules17: q, note: '第 ' + r.no + ' 条：' + (r.on ? '已停用' : '已启用') });
                  setTimeout(() => { try { patch({ note: null }); } catch (e) {} }, 1800);
                } catch (error) { patch({ error: '改不动：' + String(error.message || error) }); }
              },
            }, r.on ? '启用' : '停用'),
            h('span', { style: { fontSize: 11.5, flex: '0 0 auto' } }, r.name),
            h('code', { style: { fontSize: 10.5, opacity: 0.55, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, r.pattern),
          ]))),
        state.editing
          ? h('textarea', {
              key: 'ta', className: 'nkb-scroll',
              style: { flex: '1 1 auto', height: 'calc(100vh - 190px)', minHeight: 320, margin: '0 22px 22px', padding: 14, borderRadius: 10, border: '1px solid var(--line)', background: 'transparent', color: 'inherit', fontSize: 12.5, lineHeight: 1.9, resize: 'vertical', outline: 'none' },
              value: state.draft || '', spellCheck: false,
              onChange: (e) => patch({ draft: e.target.value }),
            })
          : h('div', { key: 'body', style: { padding: '0 22px 24px' } }, renderMarkdown(state.global17 || '（还没有这份文件）')),
      ]);

      const sideView = h('div', { className: 'nkb-scroll', style: { flex: 1, padding: '18px 26px' } },
        h('div', { style: { fontSize: 12, color: 'var(--fg2)', marginBottom: 10 } },
          '番外集：一层是集，一层是篇。写新的番外时，用技能「编写番外」，它会落到这里。'),
        !state.side || !state.side.sets || !state.side.sets.length
          ? h('div', { style: { fontSize: 12, color: 'var(--fg2)' } },
              state.side && state.side.error
                ? `读不到番外集：${state.side.error}（宿主多半是旧版本，重载插件后再刷新）`
                : '还没有番外集。')
          : state.side.sets.map((set) => h('div', { key: set.name, style: { marginBottom: 18 } },
              h('div', { style: { fontSize: 12.5, fontWeight: 600, marginBottom: 6 } }, set.name),
              set.files.length
                ? set.files.map((fl) => h('div', {
                    key: fl.name,
                    style: { display: 'flex', gap: 10, alignItems: 'baseline', padding: '4px 0', borderBottom: '1px solid var(--line2)' },
                  },
                    h('span', { style: { flex: 1, fontSize: 12 } }, fl.name),
                  h('span', { style: { fontSize: 11, color: 'var(--fg2)' } }, `${fl.bytes} 字节`),
                    h(Btn, {
                      kind: 'p',
                      onClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); openSideFile(set.name, fl.name); },
                    }, '打开'),
                  ))
                : h('div', { style: { fontSize: 11.5, color: 'var(--fg2)' } }, '（这一集还没有正文）'))));

      const docBody = state.readFile
        ? readView
        : state.histMode
        ? histView
        : state.docKey === '__cards'
        ? cardsView
        : state.docKey === '__side'
        ? sideView
        : state.docKey === '__meta'
        ? metricsView
        : state.docKey === '__draftfile'
        ? draftFileView
        : state.docKey === '__drafts'
        ? draftsView
        : state.docKey === '__outline'
        ? outlineView
        : state.docKey === '__global17'
        ? globalView
        : state.editing
          ? h('textarea', {
              className: 'nkb-scroll',
              // 整页滚动模式下父容器高度是 auto，textarea 的 flex:1 拿不到高度，
              // 会退回浏览器默认的"两行高"，看起来就是点编辑后编辑区突然变小。
              // 所以给一个视口相关的最小高度，两种滚动模式都够用。
              style: {
                flex: '1 1 auto', height: 'calc(100vh - 150px)', minHeight: 420,
                width: '100%', padding: '18px 24px', border: 'none', outline: 'none',
                resize: 'vertical', background: 'transparent', color: 'inherit', fontSize: 13.5,
                lineHeight: 1.9, fontFamily: 'inherit',
              },
              value: state.draft, spellCheck: false,
              onChange: (e) => patch({ draft: e.target.value }),
            })
          : h('div', { className: 'nkb-scroll', style: { flex: 1 } },
              h('div', { className: 'nkb-doc' }, currentDoc
                ? (state.q || '').trim() ? renderHighlighted(currentDoc, state.q.trim()) : renderMarkdown(currentDoc)
                : '（这份文档还是空的，点右上「编辑」补上。）'));

      const workspaceRow = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px 10px', borderBottom: '1px solid var(--line2)' },
      },
        h('span', { style: { fontSize: 11, color: 'var(--fg2)', whiteSpace: 'nowrap' } }, '开新对话的工作区'),
        h('input', {
          className: 'nkb-input',
          style: { flex: 1, fontSize: 11.5 },
          placeholder: '写作工作区路径，例如 D:\\novel-work',
          value: state.workspace,
          title: '「开新对话」会在这个目录下建会话；改完立即生效',
          onChange: (e) => { patch({ workspace: e.target.value }); writeWs(e.target.value); },
        }));

      // 入库体检：编码 / 字数 / 章数 / 删了多少垃圾 / 章号连不连续
      const cleanInfo = (state.active && state.active.clean) || null;
      const cleanRow = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px 8px', flexWrap: 'wrap' },
      },
        h('span', { style: { fontSize: 11, color: 'var(--fg2)', whiteSpace: 'nowrap' } }, '入库体检'),
        cleanInfo
          ? h('span', { style: { fontSize: 11, color: 'var(--fg)', lineHeight: 1.6 } },
            `章 ${cleanInfo.chapters}（${cleanInfo.from}–${cleanInfo.to}）` +
            `${cleanInfo.chars ? ' · ' + cleanInfo.chars + ' 字' : ''}` +
            ` · 删广告 ${cleanInfo.droppedAd} / 删重复 ${cleanInfo.droppedDup}` +
            (cleanInfo.missingCount ? ` · ⚠ 缺章 ${cleanInfo.missingCount} 个${cleanInfo.missing && cleanInfo.missing.length ? '：' + cleanInfo.missing.join('、') : ''}` : ' · 章号连续') +
            (cleanInfo.dup && cleanInfo.dup.length ? ` · ⚠ 重号 ${cleanInfo.dup.join('、')}` : '') +
            (cleanInfo.dupTitleCount ? ` · ⚠ 重名标题 ${cleanInfo.dupTitleCount} 个（两册可能重叠：${cleanInfo.dupTitles.join('、')}）` : '') +
            (cleanInfo.parts ? ` · 合并自 ${cleanInfo.parts} 个文件` : '') +
            (cleanInfo.unnumbered && cleanInfo.unnumbered.length ? ` · 无法解析的标题 ${cleanInfo.unnumbered.length} 个` : ''))
          : h('span', { style: { fontSize: 11, color: 'var(--fg2)' } }, '这份是旧库，没有清洗记录（重新导入即可生成）'),
      );

      const leadsRow = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 16px 10px', borderBottom: '1px solid var(--line2)' },
      },
        h('span', { style: { fontSize: 11, color: 'var(--fg2)', whiteSpace: 'nowrap' } }, '男女主'),
        h('input', {
          className: 'nkb-input', style: { flex: 1, fontSize: 11.5 }, placeholder: '男主角名字',
          value: leadEdit.boy, onChange: (e) => setLeadEdit((s) => ({ ...s, boy: e.target.value })),
          title: '决定 02-男主角 写谁；改完点右侧「保存」，再用技能「精修知识库」按新名字重写 02/03',
        }),
        h('input', {
          className: 'nkb-input', style: { flex: 1, fontSize: 11.5 }, placeholder: '女主角名字',
          value: leadEdit.girl, onChange: (e) => setLeadEdit((s) => ({ ...s, girl: e.target.value })),
          title: '决定 03-女主角 写谁',
        }),
        h(Btn, {
          style: { padding: '4px 9px' },
          disabled: !!state.busy,
          onClick: async () => {
            patch({ busy: '保存男女主…', error: '', note: '' });
            try {
              await call('leads', { id: state.active.id, leadBoy: leadEdit.boy.trim(), leadGirl: leadEdit.girl.trim() });
              await openProject(state.active.id);
              patch({ busy: '', note: '已保存。要按新名字重写 02/03，用技能「精修知识库」或 /novel-kb-merge。' });
            } catch (error) {
              patch({ busy: '', error: String(error.message || error) });
            }
          },
        }, '保存'));

      const pricesRow = h('div', {
        style: { display: 'flex', alignItems: 'center', gap: 8, padding: '0 16px 10px', borderBottom: '1px solid var(--line2)' },
      },
        h('span', { style: { fontSize: 11, color: 'var(--fg2)', whiteSpace: 'nowrap' } },
          peakNowVal ? '高峰价' : '空闲价'),
        h('input', {
          className: 'nkb-input', style: { flex: 1, fontSize: 11.5 }, placeholder: pricesOff.inHit === '' ? '输入（命中）' : '输入（命中）· 空闲 ' + pricesOff.inHit,
          value: prices.inHit, onChange: (e) => setPrices((s) => ({ ...s, inHit: e.target.value })),
          title: '元 / 百万 token。缓存命中的输入价',
        }),
        h('input', {
          className: 'nkb-input', style: { flex: 1, fontSize: 11.5 }, placeholder: pricesOff.inMiss === '' ? '输入（未命中）' : '输入（未命中）· 空闲 ' + pricesOff.inMiss,
          value: prices.inMiss, onChange: (e) => setPrices((s) => ({ ...s, inMiss: e.target.value })),
          title: '元 / 百万 token。未命中的输入价',
        }),
        h('input', {
          className: 'nkb-input', style: { flex: 1, fontSize: 11.5 }, placeholder: pricesOff.out === '' ? '输出' : '输出 · 空闲 ' + pricesOff.out,
          value: prices.out, onChange: (e) => setPrices((s) => ({ ...s, out: e.target.value })),
          title: '元 / 百万 token。输出价',
        }),
        h('span', {
          style: { fontSize: 10.5, color: peakNowVal ? '#c96' : '#3a6', whiteSpace: 'nowrap' },
          title: '北京时间 00:30–08:30 是空闲时段（DeepSeek-V3 五折）。面板按当前时钟自动挑这一栏的价。',
        }, peakNowVal ? '● 高峰' : '● 空闲'),
        h(Btn, {
          style: { padding: '4px 9px' },
          disabled: !!state.busy,
          onClick: async () => {
            patch({ busy: '保存单价…', error: '', note: '' });
            try {
              const res = await call('prices', {
                id: state.active.id,
                inHit: prices.inHit, inMiss: prices.inMiss, out: prices.out,
                offInHit: pricesOff.inHit, offInMiss: pricesOff.inMiss, offOut: pricesOff.out,
              });
              if (res && typeof res.peakNow === 'boolean') setPeakNow(res.peakNow);
              if (res && res.pricesOff) setPricesOff({ ...res.pricesOff });
              await loadDeep(state.active.id).catch(() => {});
              patch({ busy: '', note: '已保存。估价按你填的单价重算；三项留空就只报 token 数、不报金额。' });
            } catch (error) {
              patch({ busy: '', error: String(error.message || error) });
            }
          },
        }, '保存'));


      const topHandle = h('div', {
        className: 'nkb-topbar',
        onClick: toggleTop,
        title: topOpen ? '收起上面的设置行，把地方留给正文' : '展开设置行（工作区/男女主/入库体检/单价/下限/接力条）',
      },
        h('span', { style: { fontSize: 10.5, color: 'var(--fg2)' } }, topOpen ? '▾ 收起顶栏' : '▸ 顶栏已收起'),
        h('span', { style: { flex: 1 } }),
        topOpen ? null : h('span', { style: { fontSize: 10.5, color: 'var(--fg2)' } },
          (state.active ? state.active.title + ' · ' : '') + (state.stats && state.stats['章数'] ? state.stats['章数'] + ' 章' : '')),
        h('span', {
          className: 'nkb-chip' + (pageFlow ? ' nkb-chip-on' : ''),
          style: { fontSize: 10.5, padding: '2px 8px' },
          onClick: (e) => { e.stopPropagation(); toggleFlow(); },
          title: pageFlow ? '现在是整页滚动：滚轮滑的是整个面板。点一下切成只滚正文' : '现在是只滚正文：点一下切成整页滚动',
        }, pageFlow ? '整页滚动' : '只滚正文'));

      // 变更日志里常留着"那一章已经删了"的条目：给一条提示和一个清理按钮，
      // 不自动删（用户可能还想看），点了才动文件。
      const changesBar = state.docKey === '_changes'
        ? h('div', {
            key: 'changesbar',
            style: {
              display: 'flex', gap: 10, alignItems: 'center', padding: '6px 18px',
              borderBottom: '1px solid var(--line2)', background: 'rgba(138,109,31,.08)', fontSize: 11.5,
            },
          }, [
            h('span', { key: 't', style: { flex: 1, color: '#c9a227' } }, [
              '写手改完 kb 要在这里记一行。**认可**就在对话里说「kb 里的变动我已确认」；**驳回**说「kb 里 05 的这次变动驳回，改成 …」——它会把驳回理由写回文档并补一行。',
              h('div', { key: 'd', style: { marginTop: 3, color: state.drift && state.drift.files && state.drift.files.length ? '#e08a8a' : 'var(--fg2)' } },
                state.drift && state.drift.files && state.drift.files.length
                  ? ('⚠ 有 ' + state.drift.files.length + ' 份文档比这份日志新（没记账）：' + state.drift.files.map((f) => f.name).join('、') + '。让写手补一行，或自己确认后忽略。')
                  : '文档与日志目前对得上。'),
            ]),
            h(Btn, {
              key: 'note',
              style: { padding: '4px 9px' },
              disabled: !!state.busy || !(state.drift && state.drift.files && state.drift.files.length),
              title: '把「这几份是我手动改的」记进日志，提醒就消了',
              onClick: async () => {
                if (!state.active) return;
                const names = ((state.drift && state.drift.files) || []).map((f) => f.name).join('、') || 'kb（面板编辑）';
                patch({ busy: '记一笔…' });
                try {
                  await call('noteChange', { id: state.active.id, what: '作者手动改了 ' + names });
                  const dr = await call('drift', { id: state.active.id });
                  patch({ busy: null, drift: dr, note: '已记一行「[手改]」' });
                } catch (e) {
                  patch({ busy: null, note: '记账失败：' + ((e && e.message) || e) });
                }
              },
            }, '记一笔（我改的）'),
            h(Btn, {
              key: 'p',
              disabled: !!state.busy,
              onClick: async () => {
                if (!state.active) return;
                patch({ busy: '核对变更日志…' });
                try {
                  const chk = await call('pruneChanges', { id: state.active.id });
                  if (!chk.stale || !chk.stale.length) {
                    patch({ busy: null, note: '没有过时条目：日志里提到的章都还在' });
                    return;
                  }
                  const go = window.confirm('检测到 ' + chk.stale.length + ' 条指向已删章节：' + chk.stale.join('、') + '\n\n要清掉这些行吗？（只删这些行，其余不动）');
                  if (!go) { patch({ busy: null }); return; }
                  const r = await call('pruneChanges', { id: state.active.id, apply: true });
                  patch({ busy: null, note: '已清掉 ' + r.removed + ' 条', docs: { ...state.docs, _changes: r.text } });
                } catch (error) {
                  patch({ busy: null, error: '核对失败：' + String(error.message || error) });
                }
              },
            }, '核对并清理已删章节'),
          ])
        : null;

      // 按钮行跟着整页滚；一旦它要滚出面板顶，就浮一份固定在面板顶部（不改滚动手感）
      useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        let raf = 0;
        const measure = () => {
          raf = 0;
          try {
            const root = rootRef.current;
            const bar = barRef.current;
            if (!root || !bar) { if (state.pinBar) patch({ pinBar: null }); return; }
            const rr = root.getBoundingClientRect();
            const br = bar.getBoundingClientRect();
            const stuck = br.top < rr.top;
            const next = stuck ? { top: Math.round(rr.top), left: Math.round(br.left), width: Math.round(br.width) } : null;
            const cur = state.pinBar;
            const same = (!cur && !next) || (cur && next && cur.top === next.top && cur.left === next.left && cur.width === next.width);
            if (!same) patch({ pinBar: next });
          } catch (error) { /* 量不到就不浮 */ }
        };
        const onScroll = () => { if (!raf) raf = window.requestAnimationFrame(measure); };
        window.addEventListener('scroll', onScroll, true);
        window.addEventListener('resize', onScroll);
        onScroll();
        return () => {
          window.removeEventListener('scroll', onScroll, true);
          window.removeEventListener('resize', onScroll);
          if (raf) window.cancelAnimationFrame(raf);
        };
      });

      const projectView = h(React.Fragment, null,
        topHandle,
        // 编辑正文时自动收起设置行，把整屏让给编辑框；退出编辑就回到你原来的展开状态
        topOpen && !state.editing ? h(React.Fragment, null,
          workspaceRow,
          leadsRow,
          cleanRow,
            pricesRow) : null,
        h('div', { className: 'nkb-body' }, nav, h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 } }, docHead, batonWarn, changesBar, state.docKey === '__draftfile' ? draftBar : null, docBody)),
        (state.docKey === '__draftfile' && state.pinBar)
          ? h('div', {
            style: {
              position: 'fixed', top: state.pinBar.top + 8, left: state.pinBar.left,
              width: state.pinBar.width, zIndex: 30,
              background: 'var(--bg)', borderBottom: '1px solid var(--line2)',
              boxShadow: '0 8px 16px -12px rgba(0,0,0,.9)',
              display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap',
              padding: '10px 20px', borderRadius: 8,
            },
          }, barInner)
          : null);

      const fmtStamp = (s) => String(s || '').replace(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/, '$1-$2-$3 $4:$5:$6');

      const histList = state.hist && state.hist.length
        ? state.hist.map((it) => h('div', {
            key: it.stamp,
            className: 'nkb-histitem',
            onClick: () => readHistory(it.stamp),
          }, fmtStamp(it.stamp)))
        : h('div', { style: { fontSize: 11.5, color: 'var(--fg2)' } }, '还没有历史版本（第一次保存后才开始记）');

      const histCopy = () => {
        try {
          navigator.clipboard.writeText(state.histText);
          patch({ note: '已复制这一版全文。' });
        } catch {
          patch({ note: '复制失败，请手动选中。' });
        }
      };

      const histBody = state.histText
        ? h(React.Fragment, null,
            h('div', { className: 'nkb-scroll', style: { flex: 1, fontSize: 12.5, lineHeight: 1.85, whiteSpace: 'pre-wrap' } }, state.histText),
            h('div', { style: { display: 'flex', gap: 8, paddingTop: 8 } },
              h(Btn, { onClick: histCopy }, '复制全文'),
              h(Btn, { kind: 'pri', onClick: () => restoreHistory(state.histPick) }, '恢复这一版')))
        : h('div', { style: { fontSize: 11.5, color: 'var(--fg2)' } }, '左边点一个版本看内容；满意就恢复它。');

      const closeHist = () => patch({ hist: null, histText: '', histPick: '' });

      const historyOverlay = state.hist && state.active
        ? h('div', { className: 'nkb-mask', style: maskStyle(), onClick: closeHist },
            h('div', { className: 'nkb-modal', onClick: (e) => e.stopPropagation() },
              h('div', { className: 'nkb-modal-head' },
                h('div', { style: { fontSize: 13, fontWeight: 600 } }, '历史版本 · ' + state.histKey),
                h('span', { style: { flex: 1 } }),
                h(Btn, { onClick: closeHist }, '关闭')),
              h('div', { className: 'nkb-modal-body', style: { display: 'flex', gap: 12, minHeight: 260 } },
                h('div', { style: { width: 190, borderRight: '1px solid var(--line2)', paddingRight: 8, overflow: 'auto' } }, histList),
                h('div', { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' } }, histBody))))
        : null;

      const copyPath = () => {
        try {
          navigator.clipboard.writeText(state.sideFile.path);
          patch({ note: '路径已复制。' });
        } catch {
          patch({ note: '复制失败。' });
        }
      };

      const sideFileOverlay = state.sideFile
        ? h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => patch({ sideFile: null }) },
            h('div', { className: 'nkb-modal', style: { width: 'min(880px, 92vw)', height: '78vh' }, onClick: (e) => e.stopPropagation() },
              h('div', { className: 'nkb-modal-head' },
                h('div', { style: { minWidth: 0 } },
                  h('div', { style: { fontSize: 13, fontWeight: 600 } }, state.sideFile.set + ' / ' + state.sideFile.name),
                  h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', wordBreak: 'break-all', marginTop: 2 } },
                    state.sideFile.path + ' · ' + state.sideFile.bytes + ' 字节')),
                h('span', { style: { flex: 1 } }),
                h(Btn, { onClick: copyPath }, '复制路径'),
                h(Btn, { onClick: () => patch({ sideFile: null }) }, '关闭')),
              h('div', { className: 'nkb-doc nkb-scroll', style: { flex: 1, padding: '16px 22px' } },
                renderMarkdown(state.sideFile.text || ''))))
        : null;

      const batonOverlay = state.batonModal && state.active
        ? h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => patch({ batonModal: false }) },
            h('div', { className: 'nkb-modal', onClick: (e) => e.stopPropagation() },
              h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, '接力条 · ' + state.active.title),
              h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', margin: '3px 0 10px' } },
                '这份文件是跨会话的唯一事实来源。改完保存，下一次开新对话的 agent 读到的就是这一版。'),
              h('textarea', {
                className: 'nkb-ta',
                style: { minHeight: 320, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 11.8, lineHeight: 1.75 },
                value: state.batonDraft,
                onChange: (e) => patch({ batonDraft: e.target.value }),
              }),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 10 } },
                h(Btn, {
                  kind: 'pri',
                  disabled: !!state.busy,
                  onClick: async () => {
                    patch({ busy: '保存接力条…', error: '' });
                    try {
                      await call('baton', { action: 'save', id: state.active.id, text: state.batonDraft });
                      await loadBaton(state.active.id);
                      patch({ busy: '', batonModal: false, note: '接力条已保存，已重新核对章号。' });
                    } catch (error) {
                      patch({ busy: '', error: String(error.message || error) });
                    }
                  },
                }, '保存'),
                h(Btn, { onClick: () => patch({ batonModal: false }) }, '关闭'),
                h('span', { style: { flex: 1 } }),
                h('span', { style: { fontSize: 10.5, color: 'var(--fg2)', alignSelf: 'center' } },
                  state.batonDraft.length + ' 字')))) : null;

      const inspectVerdictChip = (v, i) => {
        const good = /过了|接上了/.test(v);
        const warn = /偏弱|只超人类/.test(v);
        return h('span', {
          key: i,
          style: {
            fontSize: 11.5, padding: '4px 10px', borderRadius: 999,
            border: '1px solid ' + (good ? '#2f7d4f' : warn ? '#8a6d1f' : '#8a3a3a'),
            background: good ? 'rgba(47,125,79,.12)' : warn ? 'rgba(138,109,31,.12)' : 'rgba(138,58,58,.12)',
            color: good ? '#3fa36b' : warn ? '#c9a227' : '#e05252',
          },
        }, (good ? '✓ ' : warn ? '! ' : '× ') + v);
      };

      const inspectSection = (sec, i) => h('div', {
        key: i,
        style: { border: '1px solid var(--line2)', borderRadius: 8, overflow: 'hidden' },
      }, [
        h('div', {
          key: 'h',
          style: { display: 'flex', gap: 8, alignItems: 'center', padding: '6px 10px', background: 'rgba(255,255,255,.03)', fontSize: 11.5 },
        }, [
          h('b', { key: 't' }, sec.title),
          h('span', { key: 's', style: { flex: 1 } }),
          h('span', { key: 'ok', style: { fontSize: 10.5, color: sec.ok ? '#3fa36b' : '#e05252' } }, sec.ok ? '已运行' : '出错'),
          ...((sec.actions || []).map((a, j) => h(Btn, {
            key: 'a' + j,
            style: { padding: '2px 8px', fontSize: 10.5 },
            onClick: a.onClick,
          }, a.label))),
        ]),
        h('div', {
          key: 'b',
          style: { padding: '8px 10px', fontSize: 11.5, lineHeight: 1.85, whiteSpace: 'pre-wrap', fontFamily: 'ui-monospace,Consolas,monospace', maxHeight: 260, overflowY: 'auto' },
        }, sec.text),
      ]);

      const inspectOverlay = state.inspect
        ? h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => patch({ inspect: null }) },
            h('div', {
              className: 'nkb-modal',
              onClick: (e) => e.stopPropagation(),
              style: { width: 'min(780px, 95vw)', display: 'flex', flexDirection: 'column', maxHeight: '86vh', padding: '16px 18px' },
            }, [
              h('div', { key: 'head', style: { display: 'flex', alignItems: 'baseline', gap: 10 } }, [
                h('b', { key: 't', style: { fontSize: 14, letterSpacing: .2 } }, '交稿体检'),
                h('span', { key: 's', style: { fontSize: 11, color: 'var(--fg2)' } }, '只读，不改稿'),
                h('span', { key: 'f', style: { flex: 1 } }),
                h(Btn, { key: 'x', ghost: true, onClick: () => patch({ inspect: null }) }, '关闭'),
              ]),
              h('div', { key: 'ctl', style: { display: 'flex', gap: 8, alignItems: 'center', margin: '10px 0 12px', flexWrap: 'wrap' } }, [
                h('span', { key: 'l', style: { fontSize: 11.5, color: 'var(--fg2)' } }, '查哪一章'),
                h('div', { key: 'chips', style: { display: 'flex', gap: 5, flexWrap: 'wrap' } },
                  (state.inspect.files || []).map((f) => h('button', {
                    key: f,
                    type: 'button',
                    className: 'nkb-chip' + (state.inspect.draft === f ? ' nkb-chip-on' : ''),
                    title: f,
                    onClick: () => runInspect(f),
                  }, f.replace(/^ch0*/, '').replace(/-.*$/, '')))),
                h(Btn, { key: 'again', onClick: () => runInspect(state.inspect.draft || null) }, '重跑'),
              ]),
              state.inspect.error
                ? h('div', { key: 'err', style: { color: '#e05252', fontSize: 12 } }, '⚠ ' + state.inspect.error)
                : h('div', { key: 'body', style: { display: 'flex', flexDirection: 'column', gap: 10, overflowY: 'auto' } }, [
                    h('div', { key: 'chips', style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
                      (state.inspect.verdict || []).map(inspectVerdictChip)),
                    (state.inspect.sections || []).map((sec) => inspectSection(sec, 0)),
                  ]),
            ]))
        : null;

      const outlineOverlay = false && state.outline
        ? h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => patch({ outline: null }) },
            h('div', {
              className: 'nkb-modal',
              onClick: (e) => e.stopPropagation(),
              style: { width: 'min(860px, 96vw)', display: 'flex', flexDirection: 'column', maxHeight: '88vh', padding: '16px 18px' },
            }, [
              h('div', { key: 'head', style: { display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' } }, [
                h('b', { key: 't', style: { fontSize: 14 } }, '大纲'),
                h('span', { key: 's', style: { fontSize: 11, color: 'var(--fg2)' } }, '下一章 ch' + (state.outline.next || '?') + ' · 改完保存，下一次开新对话就按它走'),
                h('span', { key: 'f', style: { flex: 1 } }),
                h(Btn, { key: 'save', kind: 'pri', disabled: !state.outline.dirty, onClick: saveOutline }, state.outline.dirty ? '保存' : '已保存'),
                h(Btn, { key: 'x', ghost: true, onClick: () => patch({ outline: null }) }, '关闭'),
              ]),
              h('div', { key: 'chips', style: { display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0' } },
                (state.outline.files || []).map((f) => h('span', {
                  key: f.file,
                  className: 'nkb-chip' + (state.outline.pick === f.file ? ' nkb-chip-on' : ''),
                  title: (f.from ? 'ch' + f.from + '–' + f.to : '未标范围') + ' · ' + f.chars + ' 字',
                  onClick: () => openOutline(f.file),
                }, (f.from ? f.from + '–' + f.to : f.title)))),
              (state.outline.files || []).length
                ? null
                : h('div', { key: 'empty', style: { fontSize: 12, color: 'var(--fg2)', marginBottom: 8 } },
                    '还没有大纲。用「技能 → 大纲」生成，它会存成 大纲-<起章>-<止章>.md。'),
              h('textarea', {
                key: 'ta',
                className: 'nkb-input',
                style: { flex: 1, minHeight: '46vh', fontFamily: 'ui-monospace,Consolas,monospace', fontSize: 12, lineHeight: 1.8, resize: 'vertical' },
                spellCheck: false,
                value: state.outline.text,
                onChange: (e) => patch({ outline: { ...state.outline, text: e.target.value, dirty: true } }),
              }),
              h('div', { key: 'path', style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 6 } }, state.outline.path || ''),
            ]))
        : null;

      const overlay = state.promptModal
        ? h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => { patch({ promptModal: null }); setCopied(false); } },            h('div', { className: 'nkb-modal', onClick: (e) => e.stopPropagation() },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                h('div', null,
                  h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, '将要交给新会话的提示词'),
                  h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 1 } }, `${state.promptModal.length} 字 · 含知识库路径、开工顺序、硬规则`)),
                h('span', { style: { flex: 1 } }),
                h(Btn, {
                  onClick: () => {
                    if (navigator.clipboard) navigator.clipboard.writeText(state.promptModal);
                    setCopied(true);
                  },
                }, copied ? '已复制' : '复制'),
                h(Btn, { kind: 'pri', onClick: () => { patch({ promptModal: null }); applyToSession(); } }, '复制并开新对话'),
                h(Btn, { kind: 'ghost', onClick: () => { patch({ promptModal: null }); setCopied(false); } }, '关闭')),
              h('textarea', {
                readOnly: true, value: state.promptModal, spellCheck: false,
                className: 'nkb-scroll',
                style: {
                  minHeight: 380, padding: 14, borderRadius: 10, border: '1px solid var(--line)',
                  background: 'color-mix(in srgb,currentColor 4%,transparent)', color: 'inherit',
                  fontSize: 12, lineHeight: 1.75, resize: 'vertical', outline: 'none',
                  fontFamily: 'ui-monospace,Menlo,Consolas,monospace',
                },
              })))
        : null;

      const envData = state.env;
      const envOverlay = !envData
        ? null
        : h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => patch({ env: null }) },
            h('div', { className: 'nkb-modal', style: { maxWidth: 660 }, onClick: (e) => e.stopPropagation() }, [
              h('div', { key: 'hd', style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 } }, [
                h('div', { key: 't', style: { minWidth: 0 } }, [
                  h('div', { key: 'a', style: { fontSize: 12.5, fontWeight: 600 } }, '环境体检'),
                  h('div', { key: 'b', style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 1, wordBreak: 'break-all' } },
                    '工作区 ' + (envData.workspace || '') + ' · kbq 期望版本 ' + envData.want),
                ]),
                h('span', { key: 'f', style: { flex: 1 } }),
                h(Btn, { key: 'r', onClick: openEnv }, '重新检查'),
                h(Btn, { key: 'x', kind: 'ghost', onClick: () => patch({ env: null }) }, '关闭'),
              ]),
              h('div', { key: 'bd', className: 'nkb-scroll', style: { maxHeight: '58vh', overflowY: 'auto' } }, [
                h('div', { key: 'h1', style: { fontSize: 11.5, fontWeight: 600, margin: '8px 0 4px' } }, '工具脚本（.dsh/tools）'),
                ...(envData.tools || []).map((x) => h('div', {
                  key: 'tl' + x.name,
                  style: { display: 'flex', gap: 8, fontSize: 11.5, padding: '3px 0', borderBottom: '1px solid var(--line2)' },
                }, [
                  h('span', { key: 'n', style: { width: 170 } }, x.name),
                  h('span', {
                    key: 's',
                    style: { color: x.same ? '#3fa36b' : x.exists ? '#c9a227' : '#e05252' },
                  }, x.same ? '最新' : x.exists ? '与本插件版本不同' : '缺失'),
                  h('span', { key: 'c', style: { color: 'var(--fg2)' } }, x.chars + ' 字'),
                ])),
                h('div', { key: 'h2', style: { fontSize: 11.5, fontWeight: 600, margin: '12px 0 4px' } }, '全局改法（.dsh/common/17-我的改法.md）'),
                h('div', { key: 'g17', style: { fontSize: 11.5, color: envData.global17.ok ? '#3fa36b' : '#e05252' } },
                  envData.global17.ok ? ('在，' + envData.global17.chars + ' 字') : '缺失（所有书都会失去「按你的改法」那一行）'),
                h('div', { key: 'h3', style: { fontSize: 11.5, fontWeight: 600, margin: '12px 0 4px' } }, '各书的 kbq.py'),
                ...(envData.projects || []).map((p) => h('div', {
                  key: 'pj' + p.id,
                  style: { display: 'flex', gap: 8, fontSize: 11.5, padding: '3px 0', borderBottom: '1px solid var(--line2)' },
                }, [
                  h('span', { key: 'i', style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' } }, p.id),
                  h('span', { key: 'v', style: { color: p.stale ? '#c9a227' : '#3fa36b' } }, p.kbq),
                  h('span', { key: 'w', style: { color: 'var(--fg2)' } }, p.stale ? '需要更新' : '一致'),
                ])),
              ]),
              h('div', { key: 'ft', style: { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' } }, [
                h(Btn, { key: 'fx', kind: 'pri', onClick: () => fixEnv(false) }, '补齐缺失'),
                (envData && envData.corpus && envData.corpus.exists ? null
                : h(Btn, { key: 'ic', onClick: () => installCorpus() }, '本机缺人味语料库，一键获取（第三方 MIT）')),
              h(Btn, { key: 'fo', onClick: () => fixEnv(true) }, '强制覆盖工具（用插件自带版本）'),
                h('span', { key: 'sp', style: { flex: 1 } }),
                h('span', { key: 'tip', style: { fontSize: 10.5, color: 'var(--fg2)', alignSelf: 'center' } },
                  '缺了才补；覆盖会盖掉你手改过的脚本'),
              ]),
            ]));

      const skillModal = state.skillModal;
      const skillOverlay = !skillModal
        ? null
        : skillModal.mode === 'list'
          ? h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => patch({ skillModal: null }) },
              h('div', { className: 'nkb-modal', style: { maxWidth: 640 }, onClick: (e) => e.stopPropagation() },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 } },
                  h('div', null,
                    h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, '挑一个技能'),
                    h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 1 } },
                      '点开就能补个性化需求；开新会话时这段话会作为第一句发进去')),
                  h('span', { style: { flex: 1 } }),
                  h(Btn, { kind: 'ghost', onClick: () => patch({ skillModal: null }) }, '关闭')),
                h('div', { className: 'nkb-scroll', style: { maxHeight: 440 } },
                  ['番外', '正文', '诊断', '知识库'].map((g) => {
                    const items = SKILLS.filter((x) => x.group === g);
                    if (!items.length) return null;
                    return h('div', { key: g, style: { marginBottom: 14 } },
                      h('div', {
                        style: {
                          fontSize: 10, letterSpacing: 1.4, color: 'var(--fg2)',
                          margin: '2px 0 7px', fontWeight: 600,
                        },
                      }, g),
                      h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 8 } },
                        items.map((s) => h('div', {
                          key: s.id, className: 'nkb-card', style: { padding: '11px 13px' }, onClick: () => openSkill(s),
                        },
                          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7 } },
                            h('span', {
                              style: {
                                fontSize: 10, padding: '1px 6px', borderRadius: 5,
                                background: 'color-mix(in srgb,var(--accent) 16%,transparent)',
                                color: 'var(--accent)', fontWeight: 600,
                              },
                            }, s.tag),
                            h('b', { style: { fontSize: 12.5 } }, s.name)),
                          h('div', { style: { fontSize: 11, color: 'var(--fg2)', marginTop: 5, lineHeight: 1.6 } }, s.desc)))));
                  }))))
          : h('div', { className: 'nkb-mask', style: maskStyle(), onClick: () => patch({ skillModal: null }) },
              h('div', { className: 'nkb-modal', style: { maxWidth: 620 }, onClick: (e) => e.stopPropagation() },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                  h('div', null,
                    h('div', { style: { fontSize: 12.5, fontWeight: 600 } }, `技能 · ${skillModal.name}`),
                    h('div', { style: { fontSize: 10.5, color: 'var(--fg2)', marginTop: 1 } },
                      `会按 /${skillModal.skill} 执行 · 知识库路径已带上`)),
                  h('span', { style: { flex: 1 } }),
                  h(Btn, { kind: 'ghost', onClick: () => patch({ skillModal: { mode: 'list' } }) }, '换一个'),
                  h(Btn, { kind: 'pri', onClick: runSkill }, '开新对话'),
                  h(Btn, { kind: 'ghost', onClick: () => patch({ skillModal: null }) }, '关闭')),
                h('div', {
                  className: 'nkb-scroll',
                  style: { maxHeight: '62vh', overflowY: 'auto', paddingRight: 4, marginTop: 4 },
                },
                skillModal.brief ? briefEditor(skillModal) : null,
                h('div', { style: { fontSize: 11, color: 'var(--fg2)', margin: '12px 0 6px' } }, '我的需求（一句话就够）'),
                h('input', {
                  value: skillModal.need || '',
                  placeholder: skillModal.needHint || '例如：写第 948 章，清晨，两人在公寓里',
                  onChange: (e) => {
                    const need = e.target.value;
                    patch({ skillModal: { ...skillModal, need, text: skillPrompt(skillModal.info, { skill: skillModal.skill }, need, skillModal.brief) } });
                  },
                  onKeyDown: (e) => { if (e.key === 'Enter') runSkill(); },
                  style: {
                    width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8,
                    border: '1px solid var(--line)', background: 'color-mix(in srgb,currentColor 4%,transparent)',
                    color: 'inherit', fontSize: 12, outline: 'none',
                  },
                }),
                h('div', { style: { fontSize: 11, color: 'var(--fg2)', margin: '12px 0 6px' } }, '将发出的提示词（可改）'),
                h('textarea', {
                  value: skillModal.text, spellCheck: false, className: 'nkb-scroll',
                  onChange: (e) => patch({ skillModal: { ...skillModal, text: e.target.value } }),
                  style: {
                    width: '100%', boxSizing: 'border-box', minHeight: 190, padding: 12, borderRadius: 10,
                    border: '1px solid var(--line)', background: 'color-mix(in srgb,currentColor 4%,transparent)',
                    color: 'inherit', fontSize: 11.5, lineHeight: 1.7, resize: 'vertical', outline: 'none',
                    fontFamily: 'ui-monospace,Menlo,Consolas,monospace',
                  },
                }))));

      /* 置顶进度条：任何页面都能看到精读进度与花费，点一下进「精读卡片」 */
      const deepPct = total ? Math.round((state.deepFilled / total) * 100) : 0;
      // 花费：worker 有 provider 回报的真实用量就用真实值，没有才按进度折算估算
      const realCost = state.worker && state.worker.realUsage && state.worker.cost != null
        && (!state.worker.id || state.worker.id === (state.active && state.active.id))
        ? Number(state.worker.cost) : null;
      const spent = realCost != null
        ? realCost
        : (state.estimate && total
          ? ((state.estimate.priceLow + state.estimate.priceHigh) / 2) * (state.deepFilled / total)
          : 0);
      const spentLabel = realCost != null ? '已花' : '估算';
      // worker 是宿主里的单例：只显示「属于当前这个项目」的那一份
      const workerOwner = state.worker && state.worker.id ? state.worker.id : '';
      const workerMine = !workerOwner || workerOwner === (state.active && state.active.id);
      const otherRun = state.worker && state.worker.running && !workerMine ? state.worker : null;
      const stickyBar = state.active && state.plan && otherRun
        ? h('div', {
            className: 'nkb-sticky',
            title: '这个进度属于另一个项目，点一下打开它',
            onClick: async () => {
              try { await openProject(otherRun.id); patch({ docKey: '__cards' }); } catch { /* 忽略 */ }
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
              h('span', { style: { fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', color: 'var(--dsh-accent,#4a8cff)' } }, '后台在跑'),
              h('span', { style: { fontSize: 11, color: 'var(--fg2)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
                `《${otherRun.title}》${otherRun.done || 0}/${otherRun.total || 0} 章 · ${otherRun.phase || ''} · 点这里打开`)))
        : state.active && state.plan
        ? h('div', {
            className: 'nkb-sticky',
            onClick: () => patch({ docKey: '__cards' }),
            title: '点一下进「精读卡片」看每一张卡',
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
              h('span', { style: { fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap' } }, '精读'),
              h('div', { className: 'nkb-bar', style: { flex: 1, minWidth: 60 } },
                h('div', { className: 'nkb-barfill', style: { width: deepPct + '%' } })),
              h('span', { style: { fontSize: 10.5, color: 'var(--fg2)', whiteSpace: 'nowrap' } },
                state.worker && state.worker.stage === 'merge' && state.worker.docsTotal
                  ? `${state.deepFilled}/${total} 章 · 知识库 ${state.worker.docsDone || 0}/${state.worker.docsTotal}`
                  : `${state.deepFilled}/${total} 章 · ${deepPct}%`),
              h('span', { style: { fontSize: 10.5, color: 'var(--fg2)', whiteSpace: 'nowrap' } },
                realCost != null
                  ? `${spentLabel} ¥${spent.toFixed(2)}（真实 ${(state.worker.tokensIn || 0).toLocaleString()} in / ${(state.worker.tokensOut || 0).toLocaleString()} out）`
                  : (state.estimate
                    ? `${spentLabel} ¥${spent.toFixed(2)} / 预计 ¥${state.estimate.priceHigh}`
                    : '')),
              state.worker && state.worker.running
                ? h('span', { style: { fontSize: 10.5, color: 'var(--dsh-accent,#4a8cff)', whiteSpace: 'nowrap' } },
                    `${state.worker.phase || '跑着'} · ${state.worker.calls || 0} 次调用`)
                : (state.worker && state.worker.error
                  ? h('span', { style: { fontSize: 10.5, color: '#e5534b', whiteSpace: 'nowrap' } }, state.worker.error.slice(0, 60))
                  : null),
              h('span', { style: { flex: 1 } }),
              state.workerRunning
                ? h(Btn, { onClick: (e) => { e.stopPropagation(); stopDeep(); }, title: '跑完当前这一小批就停' }, '停止')
                : h('div', { style: { display: 'flex', gap: 6 } },
                    total - Number(state.deepFilled || 0) > 0
                      ? h(Btn, {
                          onClick: (e) => { e.stopPropagation(); startDeep(null, 'fill'); },
                          title: `只补没读到的 ${total - Number(state.deepFilled || 0)} 章，不重读已有的、不动知识库`,
                        }, `补漏 ${total - Number(state.deepFilled || 0)} 章`)
                      : null,
                    h(Btn, {
                      kind: state.deepPending ? 'pri' : undefined,
                      onClick: (e) => { e.stopPropagation(); startDeep(null, 'all'); },
                      title: '在插件里后台跑，不建会话、不跳视图',
                    }, state.deepFilled ? '继续精读' : '开工'))))
        : null;

      return h('div', {
        ref: rootRef,
                className: 'nkb-root' + (state.active && pageFlow ? ' nkb-flow' : '') + (overlayOpen ? ' nkb-locked' : ''),
        style: { position: 'relative' },
        onClickCapture: (e) => {
          const tag = e && e.target && e.target.tagName ? String(e.target.tagName).toLowerCase() : '?';
          patch({ clicks: (state.clicks || 0) + 1, lastTag: tag });
        },
        onDragOver: (e) => { e.preventDefault(); if (!dragging) setDragging(true); },
        onDragLeave: (e) => { if (e.currentTarget === e.target) setDragging(false); },
        onDrop: (e) => { e.preventDefault(); setDragging(false); onPickFiles(e.dataTransfer && e.dataTransfer.files); },
        // 鼠标停在标题行/设置行上时也能滚正文：把滚轮增量转给右侧那个滚动容器。
        // 左栏自己有滚动条，不动它；正文已经滚到边界时把剩余的交给原生，不抢。
        onWheel: (e) => {
          const root = e.currentTarget;
          const body = root.querySelector('.nkb-body');
          if (!body) return;
          if (e.target.closest && e.target.closest('.nkb-nav')) return;
          const list = Array.prototype.slice.call(body.querySelectorAll('.nkb-scroll'));
          if (!list.length) return;
          const pick = list.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0];
          if (!pick || pick.scrollHeight - pick.clientHeight <= 1) return;
          const inside = e.target.closest && e.target.closest('.nkb-scroll') === pick;
          const atTop = pick.scrollTop <= 0;
          const atBottom = pick.scrollTop + pick.clientHeight >= pick.scrollHeight - 1;
          if (inside && ((e.deltaY < 0 && !atTop) || (e.deltaY > 0 && !atBottom))) return;
          if (e.deltaY < 0 && atTop) return;
          if (e.deltaY > 0 && atBottom) return;
          pick.scrollTop += e.deltaY;
        },
      },
        h('style', { dangerouslySetInnerHTML: { __html: CSS } }),
        header,
        stickyBar,
        toast,
        state.active ? projectView : (state.manual ? manualView : listView),
        historyOverlay,
        sideFileOverlay,
        batonOverlay,
        inspectOverlay,
        envOverlay,
        outlineOverlay,
        overlay,
        skillOverlay);
    }

    /* ---------------------------------------------------------------- 注册 */

    function PanellistGlyph(props) {
      return Icon((props && props.size) || 16);
    }

    function MainPage() {
      return h('div', { style: { height: '100%', overflow: 'hidden' } }, h(SafePanel));
    }

    // 面板任何渲染异常都收成一张红字卡片，而不是让整个视图变黑。
    // 注意：这里必须直接调用 Panel(props)，不能 h(Panel) —— 只有同一次渲染里的
    // 同步调用，try/catch 才接得住；交给 React 之后再抛就变成了整棵子树崩。
    function SafePanel(props) {
      try {
        return Panel(props);
      } catch (error) {
        const message = String((error && error.message) || error);
        try { report({ stage: 'render-error', error: message }); } catch (e) { /* 忽略 */ }
        return h('div', { style: { padding: '18px 20px', fontSize: 12.5, lineHeight: 1.8 } },
          h('div', { style: { color: '#ff6b6b', fontWeight: 600, marginBottom: 6 } }, '小说知识库面板渲染出错'),
          h('div', { style: { opacity: 0.85, wordBreak: 'break-all' } }, message),
          h('div', { style: { opacity: 0.6, marginTop: 8 } }, '窗口 Ctrl+R 可重试；这条信息也会出现在 /novel-kb/api/diagnose 的 clientReport 里。'));
      }
    }

    const inject = ['slots'];
    const PANEL_LABEL = '小说知识库';

    function apply(ctx) {
      adoptServices(ctx);
      try {
        report({ stage: 'apply', hasSlots: !!ctx.slots });
        if (!ctx.slots) throw new Error('ctx.slots 不存在');
      } catch (error) {
        report({ stage: 'error-apply', error: String((error && error.message) || error) });
        return;
      }

      try {
        ctx.slots.inject('sidebar.panellist', () => {
          const dispose = ctx.slots.register({
            name: 'sidebar.panellist',
            id: 'novel-kb',
            order: 34,
            label: () => PANEL_LABEL,
          }, PanellistGlyph);
          report({ stage: 'register-cb-panellist' });
          return dispose;
        });
        report({ stage: 'injected-panellist' });
      } catch (error) {
        report({ stage: 'error-panellist', error: String((error && error.message) || error) });
      }

      try {
        ctx.slots.inject('main', () => {
          const dispose = ctx.slots.register({
            name: 'main',
            key: 'novel-kb',
            inject: () => ({ t: (k) => (k === 'panel' ? '小说知识库' : '小说知识库') }),
          }, MainPage);
          report({ stage: 'register-cb-main' });
          return dispose;
        });
        report({ stage: 'injected-main' });
      } catch (error) {
        report({ stage: 'error-main', error: String((error && error.message) || error) });
      }

      // 兼容路径：宿主若装了 better-sidebar，再额外注册一个右栏 tab（失败不影响上面）
      try {
        ctx.inject(['betterSidebar'], (scope) => {
          const service = scope.betterSidebar;
          if (!service || !service.registerTab) return;
          scope.effect(() => service.registerTab({
            id: 'novel-kb-side',
            title: '小说知识库',
            description: '导入原文、建索引、改知识库文档，一键开新对话带上提示词。',
            icon: (size) => Icon(size || 16),
            order: 34,
            single: true,
            component: () => h(Panel),
          }), 'dsh-novel-kb: sidebar tab');
          report({ stage: 'registered-better', tabs: (service.getTabs ? service.getTabs() : []).map((t) => t.id) });
        });
      } catch (error) {
        report({ stage: 'error-better', error: String((error && error.message) || error) });
      }
    }

    exports.isPlugin = true;
    exports.inject = inject;
    exports.apply = apply;
    return module.exports;
  },
});
