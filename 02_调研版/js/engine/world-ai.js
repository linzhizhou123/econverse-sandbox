/* ============================================================
 * world-ai.js — 国际贸易：四个伙伴国的「决策」接入大模型
 *
 * 做什么：每隔若干天（默认 5 天），四个伙伴国各自决定下一阶段对本国的贸易姿态：
 *   priceAdj  出口报价调整（-0.2 让利促销 ~ +0.35 抬价；禁运时按 2.0 计）
 *   embargo   是否禁运（只在极端情况出现）
 *   stance    friendly / neutral / hostile
 *   reason    一句话理由（第一人称，体现该国禀赋性格）
 *
 * 怎么影响引擎：只改 World.ownPrice 的报价系数（见 world.js），
 *   钱仍然只在 firm:p ↔ foreign / household / gov 之间流动，守恒不变式不受影响。
 *   比较优势（domesticCost）保持纯净，不被政策污染——决策只改报价，不改禀赋。
 *
 * 降级：没 Key / 断网 / 返回不合法 → 用内置人格规则决策，课堂不会卡住。
 * ============================================================ */
(function (root) {
  'use strict';
  if (root.__GP_WORLD_AI__) return;
  root.__GP_WORLD_AI__ = true;

  var INTERVAL = 5;            /* 每几天开一次贸易会议 */
  var cfg = { auto: true, interval: INTERVAL };

  /* 四国人格：禀赋决定立场，模型与本地规则共用同一套画像 */
  var PERSONA = {
    resource: { name: '利穗国', flag: '🌾', persona: '资源型农业国，小麦成本全场最低，靠卖原料过日子。希望买家长期稳定采购，讨厌对方压价，也怕买家自建产能。' },
    labor:    { name: '丰工国', flag: '👷', persona: '劳动力便宜的制造业国，面包生产成本低，是玩家出口面包时最大的对手。格外警惕外来面包抢走本国工人饭碗。' },
    capital:  { name: '锐造国', flag: '🏭', persona: '资本密集型大国，设备效率高、产量大，喜欢大批量长期订单，对零散小单兴趣不大。' },
    tech:     { name: '智造国', flag: '💡', persona: '技术型国家，主打高附加值糕点，重视利润率而不拼价格，对低质低价竞争不屑一顾。' }
  };

  /* ---------- 工具 ---------- */
  function clamp(v, lo, hi, dft) {
    v = Number(v);
    if (!isFinite(v)) return dft;
    return Math.max(lo, Math.min(hi, v));
  }
  function getEngine() {
    try { return (root.__gp && root.__gp.getEngine) ? root.__gp.getEngine() : null; }
    catch (e) { return null; }
  }

  /* ---------- 采集世界状态（给模型看的事实，不掺判断） ---------- */
  function worldState(e) {
    var w = e && e.world;
    if (!w || !w.countries) return null;
    var costs = {};
    try { costs = w.costs(); } catch (err) { costs = {}; }
    var imp = {}, exp = {};
    (w.shipments || []).forEach(function (s) {
      var t = (s.side === 'import') ? imp : exp;
      t[s.country] = (t[s.country] || 0) + (s.qty || 0);
    });
    var rows = w.countries.map(function (c) {
      var adv = null;
      try { adv = w.advantageOf(c.id); } catch (err) { /* 忽略 */ }
      return {
        id: c.id,
        name: c.name,
        advantage: adv,
        costs: costs[c.id] || {},
        bought: imp[c.id] || 0,     /* 玩家累计从该国进口 */
        sold: exp[c.id] || 0,       /* 玩家累计出口到该国 */
        policy: c.policy || null
      };
    });
    var factories = [];
    try { factories = Object.keys(w.foreignFactories || {}).filter(function (k) { return w.foreignFactories[k]; }); }
    catch (err) { /* 忽略 */ }
    return {
      day: e.day, fx: e.fx, freight: w.freightIndex,
      countries: rows, factories: factories
    };
  }

  function stateText(st) {
    if (!st) return '（世界尚未初始化）';
    var L = [];
    L.push('第 ' + st.day + ' 天，汇率 1外币=' + (Math.round(st.fx * 100) / 100) + ' 本币，运价指数 ' + (Math.round(st.freight * 100) / 100));
    if (st.factories.length) L.push('玩家已在海外建厂的国家：' + st.factories.join('、'));
    st.countries.forEach(function (c) {
      var p = PERSONA[c.id] || {};
      L.push('- ' + (p.flag || '') + c.name + '（' + (p.persona || '') + '）' +
        '：最擅长 ' + (c.advantage || '-') +
        '，面包成本 ' + (c.costs.bread != null ? c.costs.bread : '-') +
        '，小麦成本 ' + (c.costs.wheat != null ? c.costs.wheat : '-') +
        '；至今卖给玩家 ' + c.bought + ' 件，从玩家买走 ' + c.sold + ' 件' +
        (c.policy ? '；上一轮姿态 ' + c.policy.stance + '，报价调整 ' + c.policy.priceAdj : ''));
    });
    return L.join('\n');
  }

  /* ---------- 本地人格规则（无 Key / 失败时的兜底） ---------- */
  function decideLocal(st) {
    if (!st) return [];
    return st.countries.map(function (c) {
      var adj = 0, stance = 'neutral', reason = '';
      var bought = c.bought || 0, sold = c.sold || 0;
      if (bought > 300) {
        adj += 0.06; stance = 'neutral';
        reason = '你最近大量采购，我方订单排得很满，报价小幅上调。';
      } else if (bought === 0) {
        adj -= 0.09; stance = 'friendly';
        reason = '你很久没来进货了，我方主动让利，欢迎重新开始采购。';
      } else {
        adj += 0.01; reason = '贸易关系平稳，我方维持现有报价。';
      }
      if (sold > bought && sold > 150) {
        adj += 0.08; stance = 'hostile';
        reason = '你在我方市场卖得比买得多，本国产业有压力，我方抬高报价作为回应。';
      }
      if (c.id === 'labor' && sold > 200) {
        adj += 0.05; stance = 'hostile';
        reason = '外来面包抢了本国工人的活，我方不得不加码壁垒。';
      }
      if (c.id === 'tech') { adj += 0.03; reason = '我方主打高附加值产品，不参与低价竞争，报价维持高位。'; }
      if (c.id === 'resource' && bought > 0 && bought < 100) {
        adj -= 0.04; stance = 'friendly';
        reason = '你采购量太小，我方给个起步价，希望你把量做起来。';
      }
      if (st.freight > 1.6) { adj += 0.03; reason += ' 运价高企，成本也要算进去。'; }
      return {
        id: c.id,
        priceAdj: Math.round(clamp(adj, -0.2, 0.35, 0) * 1000) / 1000,
        embargo: false,
        stance: stance,
        reason: reason
      };
    });
  }

  /* ---------- 大模型决策 ---------- */
  var SYS = '你是一场国际贸易沙盘里四个伙伴国的贸易部长联席会议。\n' +
    '每个国家根据自己的资源禀赋和当前贸易局面，决定下一阶段对玩家所在国的出口报价策略。\n' +
    '只返回一个 JSON 数组，不要任何解释、不要 Markdown 代码块、不要多余文字。格式：\n' +
    '[{"id":"resource","priceAdj":0.05,"embargo":false,"stance":"friendly","reason":"…"}]\n' +
    '约束：\n' +
    '- id 只能是 resource / labor / capital / tech，四个都要有，不要多也不要少。\n' +
    '- priceAdj 是出口报价调整比例，范围 -0.2 ~ 0.35（负数=让利促销，正数=抬价）。\n' +
    '- embargo 只有在被严重冒犯时才 true（例如对方长期只卖不买、且已 hostile），一般保持 false。\n' +
    '- stance 只能是 friendly / neutral / hostile。\n' +
    '- reason 用第一人称，25 字以内，必须体现这个国家的禀赋性格与具体数字。';

  function decideLLM(st) {
    return new Promise(function (resolve) {
      var A = root.GPAssistant;
      if (!A || !A.raw) { resolve(null); return; }
      A.raw([
        { role: 'system', content: SYS },
        { role: 'user', content: '【当前世界】\n' + stateText(st) + '\n\n请给出四国本轮决策。' }
      ], { temperature: 0.8, max_tokens: 700 }).then(function (r) {
        if (!r.ok) { resolve(null); return; }
        var list = parseJson(r.text);
        if (!list || !list.length) { resolve(null); return; }
        resolve(list);
      });
    });
  }

  function parseJson(text) {
    try {
      var s = String(text || '');
      var i = s.indexOf('['), j = s.lastIndexOf(']');
      if (i < 0 || j <= i) return null;
      var arr = JSON.parse(s.slice(i, j + 1));
      if (!Array.isArray(arr)) return null;
      var out = [];
      arr.forEach(function (d) {
        if (!d || !PERSONA[d.id]) return;
        var emb = !!d.embargo;
        var st = String(d.stance || 'neutral').toLowerCase();
        if (['friendly', 'neutral', 'hostile'].indexOf(st) < 0) st = 'neutral';
        out.push({
          id: d.id,
          priceAdj: Math.round(clamp(d.priceAdj, -0.2, 0.35, 0) * 1000) / 1000,
          embargo: emb,
          stance: st,
          reason: String(d.reason || '').slice(0, 60)
        });
      });
      return out.length ? out : null;
    } catch (e) { return null; }
  }

  /* ---------- 写入引擎（只改报价系数与记录，不碰账本） ---------- */
  function apply(w, list, day, source) {
    if (!w || !w.countries) return;
    list.forEach(function (d) {
      var c = null;
      for (var i = 0; i < w.countries.length; i++) if (w.countries[i].id === d.id) c = w.countries[i];
      if (!c) return;
      c.policy = {
        priceAdj: d.embargo ? 2.0 : d.priceAdj,
        embargo: !!d.embargo,
        stance: d.stance || 'neutral',
        reason: d.reason || '',
        day: day,
        source: source
      };
    });
    w.aiDecisions = w.aiDecisions || [];
    w.aiDecisions.unshift({ day: day, source: source, list: list });
    if (w.aiDecisions.length > 24) w.aiDecisions.length = 24;
  }

  /* ---------- 一轮会议 ---------- */
  var pending = false;
  function meet(opts) {
    var e = getEngine();
    if (!e || !e.world) return Promise.resolve(null);
    if (pending) return Promise.resolve(null);
    pending = true;
    var st = worldState(e);
    var day = e.day;
    return decideLLM(st).then(function (list) {
      var source = 'llm';
      if (!list) { list = decideLocal(st); source = 'rule'; }
      apply(e.world, list, day, source);
      pending = false;
      render();
      announce(list, day, source);
      return list;
    });
  }

  /* 决策播报：有助手面板就推一条，没有就静默 */
  function announce(list, day, source) {
    var A = root.GPAssistant;
    if (!A || !A.notify) return;
    var lines = list.map(function (d) {
      var p = PERSONA[d.id] || {};
      if (d.embargo) return (p.flag || '') + p.name + '：宣布禁运。「' + d.reason + '」';
      var pct = Math.round(d.priceAdj * 1000) / 10;
      var word = pct > 0 ? '报价上调 ' + pct + '%' : (pct < 0 ? '报价让利 ' + Math.abs(pct) + '%' : '报价不变');
      return (p.flag || '') + p.name + '：' + word + '。「' + d.reason + '」';
    });
    A.notify('🌐 第 ' + day + ' 天 · 四国贸易会议（' + (source === 'llm' ? '大模型决策' : '本地规则决策') + '）\n' + lines.join('\n'));
  }

  /* ---------- 界面：注入「四国决策」区块 ---------- */
  function ensureCss() {
    if (document.getElementById('worldAiCss')) return;
    var css = [
      '.world-ai { margin: 10px 0 12px; padding: 9px 11px; border: 1px solid var(--border); border-radius: 8px; background: var(--card); }',
      '.wa-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 7px; }',
      '.wa-head b { font-size: 13px; color: var(--text); }',
      '.wa-src { font-size: 11px; color: var(--muted); }',
      '.wa-sp { flex: 1 1 auto; }',
      '.wa-head .btn-sm { width: auto; }',
      '.wa-head label { font-size: 11px; color: var(--muted); display: inline-flex; align-items: center; gap: 3px; }',
      '.wa-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 7px; }',
      '.wa-c { border: 1px solid var(--border); border-radius: 7px; padding: 7px 9px; background: rgba(255,255,255,.02); }',
      '.wa-c .wa-n { font-size: 12.5px; font-weight: 700; color: var(--text); }',
      '.wa-c .wa-t { font-size: 10.5px; padding: 1px 7px; border-radius: 9px; margin-left: 5px; }',
      '.wa-c .wa-t.friendly { background: rgba(5,150,105,.18); color: var(--green-l); }',
      '.wa-c .wa-t.neutral { background: rgba(128,128,128,.18); color: var(--muted); }',
      '.wa-c .wa-t.hostile { background: rgba(220,38,38,.18); color: var(--red); }',
      '.wa-c .wa-p { font-size: 11.5px; margin-top: 3px; color: var(--gold); font-weight: 600; }',
      '.wa-c .wa-r { font-size: 11px; margin-top: 3px; color: var(--muted); line-height: 1.55; }',
      '.wa-hist { margin-top: 8px; font-size: 11px; color: var(--muted); line-height: 1.6; }',
      '.wa-hist summary { cursor: pointer; }'
    ].join('\n');
    var s = document.createElement('style');
    s.id = 'worldAiCss';
    s.textContent = css;
    document.head.appendChild(s);
  }

  function box() {
    var b = document.getElementById('worldAiBox');
    if (b) return b;
    var host = document.getElementById('panelWorld') || document.getElementById('worldMapWrap');
    if (!host) return null;
    b = document.createElement('div');
    b.className = 'world-ai';
    b.id = 'worldAiBox';
    b.innerHTML =
      '<div class="wa-head">' +
        '<b>🌐 四国贸易决策</b>' +
        '<span class="wa-src" id="waSrc"></span>' +
        '<span class="wa-sp"></span>' +
        '<label><input type="checkbox" id="waAuto" checked> 每 5 天自动开会</label>' +
        '<button class="btn-sm" id="waMeet" type="button">立即开会</button>' +
      '</div>' +
      '<div class="wa-list" id="waList"></div>' +
      '<details class="wa-hist"><summary>▶ 历史决策</summary><div id="waHist"></div></details>';
    var anchor = document.getElementById('worldMapWrap');
    if (anchor && host.contains(anchor)) host.insertBefore(b, anchor);
    else host.insertBefore(b, host.firstChild);
    var meetBtn = document.getElementById('waMeet');
    var autoChk = document.getElementById('waAuto');
    if (meetBtn) meetBtn.addEventListener('click', function () {
      meetBtn.disabled = true; meetBtn.textContent = '会议中…';
      meet({ manual: true }).then(function () { meetBtn.disabled = false; meetBtn.textContent = '立即开会'; });
    });
    if (autoChk) autoChk.addEventListener('change', function () { cfg.auto = autoChk.checked; });
    return b;
  }

  function render() {
    var e = getEngine();
    var b = box();
    if (!b) return;
    var list = document.getElementById('waList');
    var src = document.getElementById('waSrc');
    var hist = document.getElementById('waHist');
    var w = e && e.world;
    if (!w || !w.countries) {
      if (list) list.innerHTML = '<div class="wa-c"><div class="wa-n">世界尚未初始化</div></div>';
      return;
    }
    if (list) {
      list.innerHTML = '';
      w.countries.forEach(function (c) {
        var p = PERSONA[c.id] || {};
        var pol = c.policy || null;
        var d = document.createElement('div');
        d.className = 'wa-c';
        var stance = pol ? pol.stance : 'neutral';
        var pct = pol ? Math.round(pol.priceAdj * 1000) / 10 : 0;
        var priceText = pol && pol.embargo ? '⛔ 已宣布禁运（报价 3 倍）'
          : (pct > 0 ? '报价 ↑ ' + pct + '%' : (pct < 0 ? '报价 ↓ ' + Math.abs(pct) + '%' : '报价不变'));
        d.innerHTML =
          '<div class="wa-n">' + (p.flag || '') + ' ' + (p.name || c.name) +
            '<span class="wa-t ' + stance + '">' + ({ friendly: '友好', neutral: '中立', hostile: '敌意' }[stance] || stance) + '</span></div>' +
          '<div class="wa-p">' + priceText + (pol ? ' <span style="color:var(--muted);font-weight:400">· 第' + pol.day + '天' + (pol.source === 'llm' ? '· 模型' : '· 规则') + '</span>' : '') + '</div>' +
          '<div class="wa-r">' + (pol && pol.reason ? '「' + pol.reason + '」' : '尚未做出决策，点「立即开会」让四国表态。') + '</div>';
        list.appendChild(d);
      });
    }
    if (src) {
      var last = (w.aiDecisions && w.aiDecisions[0]) || null;
      src.textContent = last ? ('上次会议：第 ' + last.day + ' 天（' + (last.source === 'llm' ? '大模型' : '本地规则') + '）') : '尚未开会';
    }
    if (hist) {
      var h = (w.aiDecisions || []).slice(0, 10).map(function (rec) {
        var items = rec.list.map(function (d) {
          var p = PERSONA[d.id] || {};
          return (p.flag || '') + (p.name || d.id) + ' ' + (d.embargo ? '禁运' : (d.priceAdj >= 0 ? '+' : '') + Math.round(d.priceAdj * 1000) / 10 + '%') +
            '「' + (d.reason || '') + '」';
        }).join('；');
        return '第 ' + rec.day + ' 天（' + (rec.source === 'llm' ? '模型' : '规则') + '）：' + items;
      });
      hist.innerHTML = h.length ? h.join('<br>') : '暂无';
    }
  }

  /* ---------- 天数推进侦测 ---------- */
  var lastDay = null;
  function watch() {
    setInterval(function () {
      var e = getEngine();
      if (!e || !e.world) return;
      var d = e.day;
      if (d == null) return;
      if (lastDay == null) { lastDay = d; render(); return; }
      if (d !== lastDay) {
        lastDay = d;
        render();
        if (cfg.auto && d > 0 && d % cfg.interval === 0) meet({ auto: true });
      }
    }, 900);
  }

  /* ---------- 启动 ---------- */
  function boot() {
    ensureCss();
    render();
    watch();
    root.GPWorldAI = { meet: meet, render: render, state: function () { return worldState(getEngine()); } };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
