/* ============================================================
 * agent.js — 教学智能体（学伴核心，纯逻辑 + 轻量 UI，零引擎改动）
 *
 * 定位（对齐比赛任务书与《智能体说明》F1–F6）：
 *   F1 学习者画像：从既有 decision-log / hitTheories / 助教求助计数
 *      直接计算一页式画像，不新增任何数据采集。
 *   F2 学情诊断：6 条可解释诊断规则 → 诊断卡（结论/证据/置信度/建议），
 *      证据直接引用决策日志原文（可回看当天状态）。
 *   F3 个性化推荐：诊断卡提供「去实验室 / 开始训练」两个真实入口，
 *      训练由 GP.applyScenario 现场装配单变量剧本（真实改变学习环境）。
 *   F4 主动介入：同一规则连续命中 ≥3 次时，学伴主动发起提问
 *      （自由沙盘：阻断式提问；新手村：仅提示，不打断剧情与测评）。
 *   F5 复评闭环：训练后答对检验题 → 知识点状态「疑似未掌握 → 已掌握」。
 *   F6 离线与隐私：全规则本地运行，状态随引擎存档保存，不联网。
 *
 * 纪律：只读引擎既有数据（decisionLog / snapshot / macro / policy / world），
 *       不改结算、不调账本、不改守恒；所有 UI 挂在助教面板内。
 * ============================================================ */
(function (root) {
  'use strict';
  if (root.GP && root.GP.Agent) return;   /* 防重复加载 */
  var GP = root.GP || (root.GP = {});

  /* ---------------- 状态模型（随引擎存档序列化，见 save-system.js） ---------------- */
  function defaultState() {
    return {
      profile: { askCount: 0 },                     // 其余画像指标由 decisionLog 实时计算
      diagHits: {},        // 规则id → {count, lastDay, evidences:[{day,desc}]（最多5条）}
      knowledge: {},       // 规则id → 'suscept' | 'mastered'
      interventions: [],   // {day, ruleId, kind:'block'|'tip'}
      trained: {},         // 规则id → {scenarioId, day}
    };
  }

  /* ---------------- 六条诊断规则（可解释、可核对） ----------------
   * detect(e, d)：d 为最新一条决策日志（command 成功后调用）；
   *               prev 为同类型上一条日志（用于比较方向）。
   */
  var DIAG_RULES = [
    {
      id: 'r1_price_war', name: '亏损后立即降价', theoryId: 'demand_curve', theory: '需求价格弹性 · 价格战陷阱',
      conclusion: '疑似未掌握「需求价格弹性」：生意亏损时先降价打价格战，若需求对价格并不敏感（弹性小），降价只会让每单利润更薄、亏损更大。',
      advice: '亏损时先看销量对价格的反应（弹性），再决定是否调整价格；也可以试着提价一档观察销量变化。',
      expName: '需求曲线', scnId: 'oil1973', scnNote: '训练剧本：已注入「石油危机」低迷环境。请尝试小幅提价并观察 3 天销量变化——验证弹性，而不是本能降价。',
      quiz: { q: '销量下滑、出现亏损时，降价打价格战最可能导致：', opts: ['每单利润更薄，亏损可能扩大', '市场份额提升，一定扭亏', '没有任何影响'], ans: 0 },
    },
    {
      id: 'r2_overstock', name: '积压不调价', theoryId: 'cost_profit', theory: '供需均衡 · 成本与利润',
      conclusion: '疑似未掌握「供需均衡」：面包库存已积压到约 2 天销量，仍没有调整价格或产量——供给大于需求，积压会持续吃掉现金流。',
      advice: '库存 ≥ 2 天销量时，应下调价格促销或减产，让供给匹配需求。',
      expName: '成本与利润', scnId: 'modern', scnNote: '训练剧本：现代基线环境。请把价格下调一档、推进 3 天，观察库存与利润的此消彼长。',
      quiz: { q: '面包库存积压到 2 天销量时，最先该做的是：', opts: ['价格不动，等市场自然回暖', '重新审视价格与产量，让供给匹配需求', '开足马力继续生产'], ans: 1 },
    },
    {
      id: 'r3_cash_crisis', name: '现金告急不自救', theoryId: 'money_creation', theory: '现金流管理 · 借款自救',
      conclusion: '疑似未掌握「现金流管理」：现金已低于 500、且处于亏损，最近一周都没有借款或开源动作——现金流断裂比亏损更致命。',
      advice: '现金告急时先保命：借款过桥、削减成本（裁员/关店），先活下来再谈盈利。',
      expName: '内生货币创造', scnId: 'modern', scnNote: '训练剧本：现代基线环境。请向银行借款 2000 过桥，同时裁掉 2 名工人降成本，观察现金曲线。',
      quiz: { q: '现金即将断流时，正确做法是：', opts: ['什么都不做，等等看', '借款过桥 + 调整成本结构', '把库存直接扔掉'], ans: 1 },
    },
    {
      id: 'r4_boom_leverage', name: '繁荣期加杠杆', theoryId: 'leverage_effect', theory: '信贷周期 · 杠杆的双刃',
      conclusion: '疑似未掌握「杠杆的双刃」：经济繁荣/过热阶段大幅举债扩张——杠杆放大盈利，也同样放大亏损，周期一反转就摔得最狠。',
      advice: '繁荣期借债要问一句：如果明天需求塌了，这笔利息还扛得住吗？',
      expName: '杠杆的双刃', scnId: 'global90s', scnNote: '训练剧本：已注入「90 年代全球化」信贷狂潮。请借款扩张并推进 10 天，亲眼看泡沫如何形成与破裂。',
      quiz: { q: '经济繁荣期大量借债扩张，若随后转入衰退：', opts: ['收入会继续增长，不必担心', '利息与固定成本会放大亏损', '银行会自动免除债务'], ans: 1 },
    },
    {
      id: 'r5_tariff_harm', name: '加税不顾福利', theoryId: 'deadweight_tariff', theory: '关税与福利 · 哈伯格三角',
      conclusion: '疑似未掌握「关税的福利代价」：持续上调关税——关税保护了国内生产者，但消费者付出更高价格，还有一部分福利凭空蒸发（无谓损失）。',
      advice: '调关税前先看福利图：消费者剩余、生产者剩余、政府收入、无谓损失四块的变化。',
      expName: '关税的代价', scnId: 'modern', scnNote: '训练剧本：现代基线环境。请到「政策」页把关税上调到 20%，观察福利图中无谓损失三角的变化。',
      quiz: { q: '上调关税可能带来：', opts: ['国内生产者受益，但消费者支付更高价格，部分福利凭空损失', '所有人的福利都提高', '政府收入增加且没有任何副作用'], ans: 0 },
    },
    {
      id: 'r6_fx_blind', name: '汇率反向操作', theoryId: 'devaluation_export', theory: '汇率与国际贸易',
      conclusion: '疑似未掌握「汇率与贸易方向」：本币升值（汇率数值下降）后仍大量出口，或本币贬值（汇率上升）后大量进口——方向反了，白忙一场。',
      advice: '记口诀：贬（升）值促出口，升（贬）值促进口——先看汇率方向，再决定贸易方向。',
      expName: '贬值促出口', scnId: 'modern', scnNote: '训练剧本：现代基线环境。请把汇率设为 9（本币贬值）后出口 40，再设为 5（升值）后对比出口收益。',
      quiz: { q: '本币升值（汇率数值下降）后，你的出口商品对外国买家：', opts: ['变得更便宜，竞争力上升', '变得更贵，出口竞争力下降', '没有任何变化'], ans: 1 },
    },
  ];
  var RULE_BY_ID = {};
  DIAG_RULES.forEach(function (r) { RULE_BY_ID[r.id] = r; });

  /* ---------------- 工具 ---------------- */
  function getEngine() {
    try { return (root.__gp && root.__gp.getEngine) ? root.__gp.getEngine() : null; }
    catch (e) { return null; }
  }
  function st(e) { if (!e.agentState) e.agentState = defaultState(); return e.agentState; }
  function mode() { return root.__MODE_ID || 'game'; }
  function isStory() { return mode() === 'story'; }
  function recentOps(e, types, days) {
    var win = e.day - Math.max(1, days || 1);
    return (e.decisionLog || []).filter(function (d) { return d.day >= win && types.indexOf(d.type) >= 0; });
  }
  function fmtDesc(d) {
    var p = d.params || {}, me = d.me || {};
    var act = { setPrice: '把价格调到 ' + p.price, borrow: '借款 ' + p.qty, repay: '还款 ' + p.qty,
      hire: '招工 ' + p.qty, fire: '裁员 ' + p.qty, openStore: '开分店', setPolicy: '调整政策',
      setFx: '把汇率设为 ' + (p.fx != null ? p.fx : ''), exportGoods: '出口 ' + (p.good || '') + '×' + p.qty,
      importGoods: '进口 ' + (p.good || '') + '×' + p.qty, buildFacility: '建设施', openCentralKitchen: '建中央厨房' }[d.type] || d.type;
    return '第 ' + d.day + ' 天：' + act + '（当时现金 ' + Math.round(me.cash || 0) + '、当日利润 ' + Math.round(me.profit || 0) + '）';
  }

  /* ---------------- F1 画像 ---------------- */
  function buildProfile(e) {
    var log = e.decisionLog || [];
    var priceChanges = 0, borrowCount = 0, lossStreak = 0, askCount = st(e).profile.askCount || 0;
    log.forEach(function (d) {
      if (d.type === 'setPrice') priceChanges++;
      if (d.type === 'borrow') borrowCount++;
    });
    for (var i = log.length - 1; i >= 0; i--) {
      if ((log[i].me || {}).profit < 0) lossStreak++;
      else break;
    }
    var me = e.snapshot().firms[0] || {};
    var chapter = '—';
    try { if (isStory() && e.story && e.story.idx != null) chapter = '第 ' + (e.story.idx + 1) + ' 章'; } catch (err) {}
    return {
      day: e.day, chapter: chapter,
      priceChanges: priceChanges, borrowCount: borrowCount, askCount: askCount,
      lossStreak: lossStreak, cash: Math.round(me.cash || 0), share: Math.round((me.influence || 0) * 100),
      theoriesHit: Array.from(e.hitTheories || []),
      knowledge: st(e).knowledge,
    };
  }

  /* ---------------- F2 六条规则检测（每次指令成功后调用，同规则每日只计一次） ---------------- */
  function detectAll(e) {
    var log = e.decisionLog || [];
    if (!log.length) return;
    var d = log[log.length - 1];
    var s = st(e);

    DIAG_RULES.forEach(function (r) {
      if (s.knowledge[r.id] === 'mastered') return;
      var hit = false;
      try { hit = DETECT[r.id](e, d, log); } catch (err) { hit = false; }
      if (!hit) return;
      var h = s.diagHits[r.id] || (s.diagHits[r.id] = { count: 0, lastDay: 0, evidences: [] });
      if (h.lastDay === e.day) return;                  // 同日去重
      h.count++; h.lastDay = e.day;
      h.evidences.push({ day: e.day, desc: fmtDesc(d) });
      if (h.evidences.length > 5) h.evidences.shift();
      if (h.count === 1) s.knowledge[r.id] = 'suspect';
      /* F4 主动介入：连续命中 ≥3 次 */
      if (h.count >= 3) {
        var last = s.interventions[s.interventions.length - 1];
        if (!last || last.ruleId !== r.id || e.day - last.day >= 3) {
          s.interventions.push({ day: e.day, ruleId: r.id, kind: isStory() ? 'tip' : 'block' });
          intervene(e, r);
        }
      }
    });
  }

  var DETECT = {
    'r1_price_war': function (e, d, log) {
      if (d.type !== 'setPrice') return false;
      var prev = null;
      for (var i = log.length - 2; i >= 0; i--) { if (log[i].type === 'setPrice') { prev = log[i]; break; } }
      return !!prev && (d.me.price || 0) < (prev.me.price || 0) && (d.me.profit || 0) < 0;
    },
    'r2_overstock': function (e, d) {
      var me = d.me || {};
      return (me.bread || 0) >= 2 * Math.max(1, me.sales || 0) && (me.sales || 0) > 0 &&
        recentOps(e, ['setPrice'], 5).length === 0;
    },
    'r3_cash_crisis': function (e, d) {
      var me = d.me || {};
      return (me.cash || 0) < 500 && (me.profit || 0) < 0 && recentOps(e, ['borrow', 'repay', 'fire'], 7).length === 0;
    },
    'r4_boom_leverage': function (e, d) {
      var ph = (d.macro || {}).phase || '';
      return d.type === 'borrow' && (Number((d.params || {}).qty) || 0) >= 2000 && (ph === 'boom' || ph === 'overheat');
    },
    'r5_tariff_harm': function (e, d, log) {
      if (d.type !== 'setPolicy' && d.type !== 'setTariff') return false;
      var prev = null;
      for (var i = log.length - 2; i >= 0; i--) { if (log[i].type === d.type) { prev = log[i]; break; } }
      var prevT = prev ? ((prev.world || {}).tariff || 0) : 0;
      return ((d.world || {}).tariff || 0) > prevT;
    },
    'r6_fx_blind': function (e, d) {
      if (d.type !== 'setFx' || !d.prevWorld) return false;
      var fxDown = (d.world || {}).fx < d.prevWorld.fx;   // 升值
      var fxUp = (d.world || {}).fx > d.prevWorld.fx;     // 贬值
      var exp = recentOps(e, ['exportGoods'], 5).reduce(function (s, x) { return s + (Number((x.params || {}).qty) || 0); }, 0);
      var imp = recentOps(e, ['importGoods'], 5).reduce(function (s, x) { return s + (Number((x.params || {}).qty) || 0); }, 0);
      return (fxDown && exp >= 30) || (fxUp && imp >= 30);
    },
  };

  /* ---------------- F4 主动介入 ---------------- */
  function intervene(e, r) {
    var A = root.GPAssistant;
    var text = '学伴观察到你多次「' + r.name + '」——' + r.conclusion;
    if (isStory() || !A) {
      if (A && A.notify) A.notify('学伴提示', text);
      return;
    }
    /* 自由沙盘：阻断式提问（答对即视为已引起重视，不自动改状态；正式掌握仍需复评） */
    openQuiz(r, {
      blocking: true,
      title: '🧭 学伴介入 · 第 ' + e.day + ' 天',
      intro: text + '\n先停一下，回答这个问题：',
      onCorrect: function () { if (A && A.notify) A.notify('很好！更多细节可点面板右上「学情」查看诊断卡与训练任务。'); },
    });
  }

  /* ---------------- F3 训练剧本（GP.applyScenario 单变量装配） ---------------- */
  function startTraining(e, r) {
    var s = st(e);
    if (GP.applyScenario) GP.applyScenario(e, r.scnId);
    s.trained[r.id] = { scenarioId: r.scnId, day: e.day };
    var A = root.GPAssistant;
    if (A && A.notify) A.notify('训练剧本已装配', r.scnNote);
  }

  /* ---------------- F5 检验复评 ---------------- */
  function openQuiz(r, opts) {
    if (typeof document === 'undefined') return;   /* 无头环境跳过弹窗（检测继续） */
    opts = opts || {};
    var old = document.getElementById('agcQuiz'); if (old) old.remove();
    var ov = document.createElement('div'); ov.id = 'agcQuiz';
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(8,12,20,.55);display:flex;align-items:center;justify-content:center;';
    var card = document.createElement('div');
    card.style.cssText = 'max-width:420px;width:88vw;background:' + (opts.bg || '#fff') + ';color:' + (opts.fg || '#1c2430') +
      ';border-radius:12px;padding:18px 20px;box-shadow:0 18px 60px rgba(0,0,0,.4);font:14px/1.7 -apple-system,"Microsoft YaHei",sans-serif;';
    var html = '<div style="font-weight:600;margin-bottom:6px;">' + (opts.title || '检验复评') + '</div>';
    if (opts.intro) html += '<div style="margin-bottom:10px;">' + opts.intro.replace(/\n/g, '<br>') + '</div>';
    html += '<div style="margin-bottom:12px;">' + r.quiz.q + '</div>';
    card.innerHTML = html;
    r.quiz.opts.forEach(function (o, i) {
      var b = document.createElement('button');
      b.textContent = String.fromCharCode(65 + i) + '. ' + o;
      b.style.cssText = 'display:block;width:100%;text-align:left;margin:6px 0;padding:8px 12px;border:1px solid #cfd6df;border-radius:8px;background:transparent;cursor:pointer;font:13px/1.5 inherit;color:inherit;';
      b.onmouseenter = function () { b.style.background = 'rgba(22,163,74,.08)'; };
      b.onmouseleave = function () { b.style.background = 'transparent'; };
      b.onclick = function () {
        var ok = (i === r.quiz.ans);
        if (ok) {
          card.innerHTML = '<div style="font-weight:600;margin-bottom:8px;">✅ 回答正确</div><div style="margin-bottom:12px;">该知识点状态已更新为「已掌握」。诊断卡上会显示对应徽章。</div>';
          var done = document.createElement('button');
          done.textContent = '完成'; done.style.cssText = 'padding:6px 16px;border-radius:8px;border:0;background:#16a34a;color:#fff;cursor:pointer;';
          done.onclick = function () { ov.remove(); if (opts.onCorrect) opts.onCorrect(); };
          card.appendChild(done);
        } else {
          card.innerHTML = '<div style="font-weight:600;margin-bottom:8px;">💡 再想想</div><div style="margin-bottom:12px;">提示：' + r.advice + '</div>';
          var retry = document.createElement('button');
          retry.textContent = '再答一次'; retry.style.cssText = 'padding:6px 16px;border-radius:8px;border:1px solid #cfd6df;background:transparent;cursor:pointer;color:inherit;';
          retry.onclick = function () { ov.remove(); openQuiz(r, opts); };
          card.appendChild(retry);
        }
      };
      card.appendChild(b);
    });
    if (opts.blocking) {
      var skip = document.createElement('button');
      skip.textContent = '跳过'; skip.style.cssText = 'margin-top:10px;padding:2px 10px;border:0;background:transparent;color:#8a94a2;cursor:pointer;font-size:12px;';
      skip.onclick = function () { ov.remove(); };
      card.appendChild(skip);
    }
    ov.appendChild(card);
    document.body.appendChild(ov);
  }

  function runRecheck(e, r) {
    openQuiz(r, {
      title: '检验复评 · ' + r.name,
      intro: '完成训练后回答下面的问题，答对即标记「已掌握」。',
      onCorrect: function () {
        st(e).knowledge[r.id] = 'mastered';
        var A = root.GPAssistant;
        if (A && A.notify) A.notify('已掌握 ✔', '知识点「' + r.theory + '」状态更新为「已掌握」。');
        renderStudy();
      },
    });
  }

  /* ---------------- 学情 UI（挂在助教面板内） ---------------- */
  function ensureCSS() {
    if (document.getElementById('agcCSS')) return;
    var css = document.createElement('style'); css.id = 'agcCSS';
    css.textContent = [
      '.agc-wrap{font:13px/1.7 -apple-system,"Microsoft YaHei",sans-serif;}',
      '.agc-wrap h4{margin:2px 0 6px;font-size:14px;}',
      '.agc-prof{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:10px;}',
      '.agc-prof .m{background:rgba(127,127,127,.08);border-radius:8px;padding:6px 8px;}',
      '.agc-prof .m b{display:block;font-size:16px;}',
      '.agc-prof .m span{font-size:11px;opacity:.65;}',
      '.agc-card{border:1px solid rgba(127,127,127,.25);border-radius:10px;padding:10px 12px;margin:8px 0;}',
      '.agc-card .t{font-weight:600;font-size:13px;margin-bottom:4px;}',
      '.agc-tag{display:inline-block;font-size:10.5px;padding:1px 8px;border-radius:99px;background:rgba(217,119,6,.15);color:#b45309;margin-left:6px;}',
      '.agc-tag.ok{background:rgba(22,163,74,.15);color:#15803d;}',
      '.agc-ev{font-size:12px;opacity:.75;margin:4px 0;border-left:2px solid rgba(127,127,127,.3);padding-left:8px;}',
      '.agc-acts{display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;}',
      '.agc-acts button{font-size:12px;padding:4px 10px;border-radius:8px;border:1px solid rgba(127,127,127,.35);background:transparent;cursor:pointer;color:inherit;}',
      '.agc-acts button.pri{background:#16a34a;border-color:#16a34a;color:#fff;}',
      '.agc-empty{opacity:.7;font-size:12.5px;}',
    ].join('\n');
    document.head.appendChild(css);
  }

  function cardNode(e, r) {
    var s = st(e);
    var h = s.diagHits[r.id];
    var mastered = s.knowledge[r.id] === 'mastered';
    var conf = !h ? '' : (h.count >= 5 ? '高' : h.count >= 3 ? '中' : '低');
    var el = document.createElement('div'); el.className = 'agc-card';
    var head = '<div class="t">' + r.name + '<span class="agc-tag' + (mastered ? ' ok' : '') + '">' +
      (mastered ? '已掌握 ✔' : '疑似未掌握') + '</span>' + (h ? '<span class="agc-tag">置信度 ' + conf + '（' + h.count + ' 次）</span>' : '') + '</div>';
    var body = '<div>' + r.conclusion + '</div><div style="font-size:12px;opacity:.75;margin-top:4px;">对应理论：' + r.theory + ' · 建议：' + r.advice + '</div>';
    el.innerHTML = head + body;
    if (h) {
      h.evidences.slice(-3).forEach(function (ev) {
        var d = document.createElement('div'); d.className = 'agc-ev'; d.textContent = '证据 · ' + ev.desc;
        el.appendChild(d);
      });
    }
    var acts = document.createElement('div'); acts.className = 'agc-acts';
    function btn(label, cls, fn) {
      var b = document.createElement('button'); b.textContent = label; if (cls) b.className = cls;
      b.onclick = fn; acts.appendChild(b);
    }
    btn('🔬 去实验室', '', function () { root.open('现象实验室.html#exp=' + encodeURIComponent(r.expName), '_blank'); });
    btn('▶ 开始训练', 'pri', function () { startTraining(e, r); });
    btn('📝 检验复评', '', function () { runRecheck(e, r); });
    el.appendChild(acts);
    return el;
  }

  function renderStudy() {
    var e = getEngine(); if (!e) return;
    var panel = document.getElementById('aiPanel');
    var msgs = document.getElementById('aiMsgs');
    if (!panel || !msgs) return;
    if (panel.style.display === 'none') { try { root.GPAssistant.isPanelOpen && (panel.style.display = 'flex'); } catch (err) {} }
    ensureCSS();
    var p = buildProfile(e);
    var s = st(e);
    var hitIds = DIAG_RULES.filter(function (r) { return s.diagHits[r.id]; }).map(function (r) { return r.id; });
    var wrap = document.createElement('div'); wrap.className = 'agc-wrap';
    var prof = '<h4>📊 学习者画像（第 ' + p.day + ' 天 · ' + p.chapter + '）</h4><div class="agc-prof">' +
      '<div class="m"><b>' + p.priceChanges + '</b><span>调价次数</span></div>' +
      '<div class="m"><b>' + p.borrowCount + '</b><span>借款次数</span></div>' +
      '<div class="m"><b>' + p.lossStreak + '</b><span>连续亏损信号</span></div>' +
      '<div class="m"><b>' + p.cash + '</b><span>当前现金</span></div>' +
      '<div class="m"><b>' + p.share + '%</b><span>市场份额</span></div>' +
      '<div class="m"><b>' + p.askCount + '</b><span>向学伴求助次数</span></div>' +
      '</div><div style="font-size:11.5px;opacity:.7;margin-bottom:6px;">已触发理论 ' + p.theoriesHit.length + ' 条 · 知识点掌握状态：' +
      Object.keys(p.knowledge).length + ' 条记录 · 全部指标来自本机存档数据</div>';
    wrap.innerHTML = prof;
    if (!hitIds.length) {
      var em = document.createElement('div'); em.className = 'agc-empty';
      em.textContent = '暂未发现典型学习误区。继续经营，诊断卡会随你的操作自动出现。';
      wrap.appendChild(em);
    } else {
      var h4 = document.createElement('h4'); h4.textContent = '🩺 学情诊断卡（' + hitIds.length + '）';
      wrap.appendChild(h4);
      hitIds.forEach(function (id) { wrap.appendChild(cardNode(e, RULE_BY_ID[id])); });
    }
    var ex = document.createElement('button');
    ex.textContent = '📄 导出学情诊断报告'; ex.className = 'pri'; ex.style.cssText = 'margin-top:10px;padding:5px 12px;border-radius:8px;border:0;background:#16a34a;color:#fff;cursor:pointer;';
    ex.onclick = function () { exportReport(e); };
    wrap.appendChild(ex);
    msgs.appendChild(wrap);
    msgs.scrollTop = msgs.scrollHeight;
  }

  /* ---------------- 报告导出（结果核对用：学习要求—已有表现—学习建议） ---------------- */
  function buildReportHTML(e) {
    var p = buildProfile(e), s = st(e);
    var rows = DIAG_RULES.filter(function (r) { return s.diagHits[r.id]; }).map(function (r) {
      var h = s.diagHits[r.id];
      return '<tr><td>' + r.theory + '<br><small>要求：理解并正确运用</small></td>' +
        '<td><b>' + r.name + '（' + h.count + ' 次）</b><br><small>' +
        h.evidences.map(function (x) { return x.desc; }).join('<br>') + '</small></td>' +
        '<td>' + r.advice + '<br>推荐实验：' + r.expName + '<br>训练剧本：' + r.scnNote + '<br>复评状态：' +
        (s.knowledge[r.id] === 'mastered' ? '已掌握 ✔' : '疑似未掌握（待复评）') + '</td></tr>';
    }).join('');
    var html = '<!DOCTYPE html><html lang="zh"><head><meta charset="utf-8"><title>学情诊断报告 · 第 ' + p.day + ' 天</title>' +
      '<style>body{font:14px/1.8 -apple-system,"Microsoft YaHei",sans-serif;color:#1c2430;max-width:860px;margin:24px auto;padding:0 20px;}' +
      'h1{font-size:20px;}table{width:100%;border-collapse:collapse;margin:14px 0;}th,td{border:1px solid #d5dae2;padding:8px 10px;vertical-align:top;text-align:left;}' +
      'th{background:#f2f4f7;}small{color:#6b7280;}@media print{body{margin:0}}</style></head><body>' +
      '<h1>Econverse 学情诊断报告</h1>' +
      '<p>生成于第 ' + p.day + ' 天（' + p.chapter + '） · 数据全部来自学习者本机存档，可核对、可回放。</p>' +
      '<h3>一、学习者画像</h3>' +
      '<p>调价 ' + p.priceChanges + ' 次 · 借款 ' + p.borrowCount + ' 次 · 向学伴求助 ' + p.askCount + ' 次 · 连续亏损信号 ' + p.lossStreak +
      ' · 现金 ' + p.cash + ' · 市场份额 ' + p.share + '% · 已触发理论 ' + p.theoriesHit.length + ' 条</p>' +
      '<h3>二、学习要求 — 已有表现 — 学习建议（对应关系核对）</h3>' +
      '<table><tr><th style="width:22%">学习要求（知识点）</th><th style="width:40%">已有表现（证据）</th><th style="width:38%">学习建议（对应材料）</th></tr>' +
      (rows || '<tr><td colspan="3">暂未发现典型误区</td></tr>') + '</table>' +
      '<h3>三、适用范围说明</h3>' +
      '<p>本报告基于该存档截至第 ' + p.day + ' 天的操作记录自动生成，反映「在模拟经营情境下」对相关知识点的运用情况，供教师复核与个性化指导参考；不构成对真实学业水平的判定。</p>' +
      '<script>window.onload=function(){setTimeout(function(){window.print&&window.print();},400);}<\/script></body></html>';
    return html;
  }

  function exportReport(e) {
    var html = buildReportHTML(e);
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    root.open(url, '_blank');
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }

  /* ---------------- 接线：面板「学情」按钮 + 指令挂钩 + 存档挂钩 ---------------- */
  function addStudyButton() {
    var head = document.querySelector('#aiPanel .ai-head');
    if (!head || document.getElementById('agcStudyBtn')) return;
    var b = document.createElement('button');
    b.id = 'agcStudyBtn'; b.className = 'ai-icon-btn'; b.type = 'button';
    b.textContent = '学情'; b.title = '学习者画像与学情诊断（F1/F2）';
    b.style.cssText = 'font-size:12px;padding:0 8px;';
    b.onclick = renderStudy;
    head.insertBefore(b, head.querySelector('.ai-icon-btn'));
  }

  function boot() {
    addStudyButton();
  }

  GP.Agent = {
    defaultState: defaultState,
    rules: DIAG_RULES,
    buildProfile: function (e) { e = e || getEngine(); return e ? buildProfile(e) : null; },
    buildReportHTML: buildReportHTML,          /* 无头可用：node 直跑生成报告（结果核对用） */
    renderStudy: renderStudy,
    exportReport: function () { var e = getEngine(); return e ? exportReport(e) : null; },
    startTraining: function (id) { var e = getEngine(); if (e && RULE_BY_ID[id]) startTraining(e, RULE_BY_ID[id]); },
    runRecheck: function (id) { var e = getEngine(); if (e && RULE_BY_ID[id]) runRecheck(e, RULE_BY_ID[id]); },
    countAsk: function () { var e = getEngine(); if (e) st(e).profile.askCount = (st(e).profile.askCount || 0) + 1; },
    _wrapped: false,
  };

  /* 引擎指令成功后旁路检测（在 decision-log 包装之外再包一层，只读；浏览器/无头通用） */
  (function installCommandHook() {
    var orig = GP.Engine && GP.Engine.prototype && GP.Engine.prototype.command;
    if (orig && !GP.Agent._wrapped) {
      GP.Engine.prototype.command = function (firmId, cmd) {
        var r = orig.call(this, firmId, cmd);
        try { if (r && r.ok) detectAll(this); } catch (e) { /* 静默 */ }
        return r;
      };
      GP.Agent._wrapped = true;
    }
  })();

  /* DOM 接线仅浏览器执行（node 无头跑画像/报告生成时跳过） */
  if (typeof document === 'undefined') return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
