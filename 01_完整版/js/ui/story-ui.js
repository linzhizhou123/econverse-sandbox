/* ============================================================
 * story-ui.js — 体验版（新手村）UI 控制器
 *
 * 纪律同 main.js：UI 不算任何经济数字，只做两件事——
 *   1. 读引擎每日快照 + 剧本管理器状态渲染
 *   2. 把玩家操作翻译成指令（engine.command()）发给引擎
 *
 * 剧本流程：engine.step() → story.onStep() → render()
 *   卡片队列（story.queue）非空时弹 overlay，自动运行暂停
 *   discovery 卡 → story.next() 进入下一章；intro/event 卡 → shift
 *   章节门控：按 story.chapter.ui 数组显隐界面块（渐进披露）
 * ============================================================ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  const fmt2 = (n) => Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 });

  /* ---------- 世界与剧本 ---------- */
  let engine = new GP.Engine({ seed: 42 });
  let story = new GP.Story(engine);

  let autoTimer = null;
  let demandPoints = [];   // 本章 {p: 定价, q: 销量} 散点（第 2 章起画）
  let guideShown = false;  // 第四章卡关攻略（只弹一次）
  let lastPhase = null;    // 上次渲染的宏观状态（经济周期切换弹卡用）
  let policyGood = 'bread';  // 政策实验台：当前分析的商品
  let policyView = 'observer';  // 政策实验台：四视角（observer/firm/gov/cb）

  const ALL_BLOCKS = [
    'statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
    'opPrice', 'opFlour', 'opWorkers', 'opBank', 'opBranch',
    'panelBranch', 'panelLoan', 'panelRival', 'panelDemand', 'panelPriceIndex', 'panelM', 'panelTrade', 'panelMacro',
    'panelChain', 'panelWorld', 'panelPolicy',
    'panelFinance', 'panelCrisis',
    /* 国贸重组后新增的两个入口：运输发货、贸易福利分析（关税滑块所在卡）。
       不放进 ALL_BLOCKS 的话，launchPad 的关键词入口会一直停在 hidden。 */
    'transportCard', 'card-policy-welfare',
  ];

  /* ---------- 章节门控（渐进披露） ---------- */
  function applyChapterGating() {
    const ch = story.chapter;
    const show = new Set(story.finished ? ALL_BLOCKS : ch.ui);
    for (const id of ALL_BLOCKS) {
      const el = $(id);
      if (el) el.hidden = !show.has(id);
    }
  }

  /* ---------- 经营诊断（把"为什么亏/为什么没收入/为什么加人没用"用大白话讲出来） ---------- */
  function diagnose(me, s, story) {
    if (!me.alive) return null;                     // 破产走 overlay，不重复提示
    // 每个面包成本 = 面粉库存均价 + 工资摊（FIFO：用库存实际买入价，而非当日市价）
    const invCost = me.flourAvgCost != null ? me.flourAvgCost : s.market.flourPrice;
    const cost = invCost + 5;

    // ① 面粉用完（所有章节都提示）
    if (me.workers > 0 && me.flour === 0) {
      if (me.bread === 0) return { cls: 'bad', msg: `面粉用完了！烤不出面包 → 今天没有收入（利润 ${fmt(me.profit)}）。点「买面粉」补货就能继续赚钱。` };
      return { cls: 'warn', msg: '面粉用完了，只剩存货在卖。快买面粉，否则明天就烤不出新面包、没得卖了。' };
    }

    // ①b 面粉不足（不够明天烤的）
    if (me.workers > 0 && me.flour > 0 && me.flour < me.workers * 12) {
      return { cls: 'warn', msg: `面粉只剩 ${me.flour} 个，不够明天 ${me.workers} 个工人烤（需要 ${me.workers * 12} 个）——今天就补货，否则明天要断粮、白付一天工资。` };
    }

    // ② 定价不高于成本
    if (me.workers > 0 && me.flour > 0 && me.price <= cost) {
      return { cls: 'warn', msg: `你的定价 ${fmt2(me.price)} 已经不高于成本 ${fmt2(cost)}（面粉库存均价 ${fmt2(invCost)} + 工资 5）——卖一个亏一个。把定价调高到成本以上。` };
    }

    // ③ 产能过剩 / 边际递减（第 3 章重点）：烤出来的卖不掉，多雇的人在白拿工资
    if (story.idx === 2 && me.workers >= 4 && me.bread > 0 && me.sales > 0) {
      return { cls: 'warn', msg: `你有 ${me.workers} 个工人，但今天烤的面包还剩 ${me.bread} 个没人买——多雇的人烤出来的货卖不掉，工资却照付 60/人。加人带来的增量在递减，人不是越多越好。` };
    }

    // ④ 定价太高，一个没卖
    if (me.workers > 0 && me.bread > 0 && me.sales === 0) {
      return { cls: 'warn', msg: '面包一个都没卖出去——定价太高了，客人被吓跑。把价格往下调一点。' };
    }

    // ⑤ 卖价低于成本亏本（兜底）
    if (me.sales > 0 && me.profit < 0) {
      return { cls: 'warn', msg: '卖价低于成本，卖一个亏一个。把价格往上调，至少高于「面粉价 + 5」的成本线。' };
    }
    return null;
  }

  /* ---------- 对手小贴士：销量压不过对手时，指出真正卡在哪 ----------
   * 机制（与引擎一致，UI 不算经济数字，只引用快照）：
   *   ① 份额 ∝ (参考价10/定价)² × ±10% 扰动 —— 便宜一点点份额优势也很小
   *   ② 销量 = min(分到的需求, 面包库存) —— 货不够，价格再低也卖不出量
   *   ③ 对手(激进人格)贴着市场均价×0.87 跟进降价，死缠着你不放 */
  function rivalTip(me, a1, s, story) {
    if (!a1 || !a1.alive || !me.alive) return null;
    if (story.chDay < 1) return null;            // 还没结算过任何一天
    if (me.sales >= a1.sales) return null;       // 已压过或打平，不打扰
    // 每个面包成本 = 面粉库存均价 + 工资摊（FIFO：以你实际买入价计，而非当日市价）
    const invCost = me.flourAvgCost != null ? me.flourAvgCost : s.market.flourPrice;
    const cost = invCost + 5;
    const PROD = GP.Firm.CONST.PRODUCTIVITY;

    // ① 价格其实不比对手低（降价没生效，或被对手跟着降了回去）
    if (me.price >= a1.price) {
      return { cls: 'bad', msg: `小贴士：你的定价 ¥${fmt2(me.price)} 并没有比对手 ¥${fmt2(a1.price)} 低——降价没生效，或对手又跟着降回去了。要压量先真正压价（但别低于成本 ¥${fmt2(cost)}，否则赢了份额亏了钱）。` };
    }

    // ② 面包卖光了：销量被产能/备货卡住，不是价格问题
    if (me.bread === 0) {
      return { cls: 'warn', msg: `小贴士：价格压下去了，货却卖光了——你今天 ${me.sales} 个全部售罄，销量被产能卡住，不是价格不够低。对手 ${a1.workers} 个工人（日产 ${a1.workers * PROD}），你 ${me.workers} 个（日产 ${me.workers * PROD}）。多雇工人 + 备足面粉，产量上去了量才压得过它。` };
    }

    // ③ 差价太小：份额按价格平方算，便宜一点点只能多抢一点点
    const gap = a1.price - me.price;
    const wMe = Math.pow(10 / me.price, 2), wR = Math.pow(10 / a1.price, 2);
    const share = wMe / (wMe + wR);
    if (gap < 0.8) {
      return { cls: 'warn', msg: `小贴士：你只比对手便宜 ¥${gap.toFixed(1)}——客人按"价格越低越有吸引力（吸引力与价格平方成反比）"分摊到两家店，这么小的差价只能换到约 ${Math.round(share * 100)}% 的份额，压不过它。要么再拉开差价（守住成本线 ¥${fmt2(cost)}），要么把产量提上来用备货吃掉份额。对手是激进人格，会贴着市场均价跟进降价，别跟它贴身肉搏${story.idx === 3 ? '——等它"犯困涨价"那两天（每 6 天一次）你原地不动就自动最便宜' : ''}。` };
    }

    // ④ 兜底：差价够了、也有存货，还输——多半是备货不足或当日随机扰动
    return { cls: 'info', msg: `小贴士：今天你 ${me.sales} 个 vs 对手 ${a1.sales} 个。你已比它便宜 ¥${gap.toFixed(1)}，差距多半来自备货不足（客人想买买不到）或当日 ±10% 的随机客流。把面包备足再坚持两天，用「压过对手天数」目标的连续过夜来兑现份额优势。` };
  }

  /* ---------- 渲染 ---------- */
  function render() {
    const s = engine.snapshot();
    const me = s.firms[0];
    const ch = story.chapter;

    // 头部
    $('dayNum').textContent = s.day;
    renderDots();

    // 章节标签
    $('chapterTag').textContent = story.finished ? '自由经营' : (ch.title + ' · ' + ch.time);
    $('goalTime').textContent = story.finished ? '∞' : ch.time;

    // 我的面包店
    $('sCash').textContent = fmt(me.cash);
    $('sPrice').textContent = fmt2(me.price);
    $('sProfit').textContent = (me.profit > 0 ? '+' : '') + fmt(me.profit);
    $('sProfit').className = 'v ' + (me.profit > 0 ? 'up' : me.profit < 0 ? 'down' : '');
    recordProfit(s, me);
    $('sWorkers').textContent = me.workers;
    const hp = $('hirePending');
    if (hp) hp.textContent = me.pendingHires > 0 ? ('待入职 ' + me.pendingHires + ' 人（明天到岗）') : '';
    $('sBread').textContent = me.bread;
    $('sFlour').textContent = me.flour;
    $('breadSub').textContent = `今日产出 ${me.madeToday} · 售出 ${me.sales} · 隔夜损耗20%`;
    $('cfFlour').textContent = me.flour;
    $('cfMade').textContent = me.madeToday;
    $('cfBread').textContent = me.bread;
    $('flourPriceLab').textContent = '@' + fmt2(s.market.flourPrice) + '/个';

    // 成本线：每个面包成本 = 面粉库存均价 + 工资摊(5)（FIFO：用实际买入价，而非当日市价）
    const invCost = me.flourAvgCost != null ? me.flourAvgCost : s.market.flourPrice;
    const costPer = invCost + 5;
    $('costLine').textContent = '每个面包 ≈ ¥' + fmt2(costPer) + (me.flourAvgCost != null && Math.abs(me.flourAvgCost - s.market.flourPrice) > 0.05 ? '（库存均价）' : '');
    $('costLine').style.color = me.price > costPer ? 'var(--ok)' : 'var(--up)';

    // 定价控件与引擎实际价格同步（玩家没点设价就过夜时，滑块自动弹回真实价，明确提示"没生效"）
    if (document.activeElement !== $('priceRange') && document.activeElement !== $('priceInput')) {
      $('priceRange').value = me.price;
      $('priceInput').value = me.price;
    }

    // 操作可用性（倒闭时全禁用；大批量买面粉前几章锁定，避免一次囤货无视成本通关）
    const bigUnlocked = story.finished || story.idx >= 3;
    const ops = document.querySelectorAll('.opgroup button, .opgroup input');
    ops.forEach(el => {
      const locked = el.hasAttribute('data-big') && !bigUnlocked;
      el.disabled = !me.alive || locked;
      if (el.hasAttribute('data-big')) el.title = locked ? '第 4 章起解锁（避免一次囤货无视成本通关）' : '';
    });

    // 经营诊断
    const d = diagnose(me, s, story);
    const diagEl = $('diag');
    if (d) { diagEl.hidden = false; diagEl.className = 'diag ' + d.cls; diagEl.textContent = d.msg; }
    else diagEl.hidden = true;

    // 负债卡（第 5 章起）
    $('loanAmt').textContent = fmt(me.loan);
    $('loanInt').textContent = fmt2(me.loan * engine.bank.INTEREST_RATE);

    // 指令5：门店经营（多门店 + 中央厨房）
    $('storeCount').textContent = me.stores;
    $('kitchenStatus').textContent = me.centralKitchen ? '已建 ✓' : '未建';
    $('kitchenStatus').style.color = me.centralKitchen ? 'var(--ok)' : 'var(--muted)';
    $('perStoreFixed').textContent = '¥' + fmt2(me.perStoreFixed ? me.perStoreFixed() : 0) + '/天';
    $('buildingCount').textContent = me.storesBuilding || 0;
    $('storeTip').textContent = me.storesBuilding > 0
      ? `有 ${me.storesBuilding} 家店建设中，开业前只烧固定成本、无额外客流。`
      : (me.centralKitchen ? '中央厨房已启用：固定成本随门店数摊薄。' : '想压低单店成本？开到 2 家店以上再建中央厨房。');
    const btnStore = $('btnOpenStore');
    if (btnStore) btnStore.disabled = !me.alive;
    const btnKitchen = $('btnCentralKitchen');
    if (btnKitchen) {
      btnKitchen.disabled = me.centralKitchen || me.stores < 2 || !me.alive;
      btnKitchen.hidden = me.centralKitchen;
    }

    // 对手情报（第 4 章起）
    const a1 = s.firms.find(f => f.id === 'a1');
    if (a1) {
      $('rPrice').textContent = a1.alive ? fmt2(a1.price) : '已歇业';
      $('rSales').textContent = a1.alive ? a1.sales : '-';
      const tot = (me.sales + a1.sales) || 1;
      $('rMe').textContent = me.sales;
      $('rRival').textContent = a1.sales;
      $('rBarMe').style.width = Math.round(me.sales / tot * 100) + '%';
      $('rBarRival').style.width = Math.round(a1.sales / tot * 100) + '%';

      // 对手状态：第4章对手"犯困涨价"（每6天第4天），让规律可见
      const rsEl = $('rivalState');
      if (story.idx === 3 && a1.alive && story.chDay % 6 === 4) {
        rsEl.style.display = '';
        rsEl.textContent = '对手犯困涨价中，趁机抢客';
      } else { rsEl.style.display = 'none'; }

      // 小贴士：销量压不过对手时，指出真正卡在哪（价格 / 产能 / 差价太小）
      const rt = rivalTip(me, a1, s, story);
      const rtEl = $('rivalTip');
      if (rt) { rtEl.hidden = false; rtEl.className = 'rival-tip ' + rt.cls; rtEl.textContent = rt.msg; }
      else rtEl.hidden = true;
    }

    // 本章任务
    if (story.finished) {
      $('goalText').textContent = '新手村已毕业 — 自由经营，无目标。';
      $('goalRows').innerHTML = '';
      $('goalTip').textContent = '想玩完整的汇率制度、贸易政策、制裁与自贸协定？去自由沙盘。';
    } else if (ch.goal) {
      $('goalText').textContent = ch.goal.text;
      const rows = ch.goal.status(story);
      $('goalRows').innerHTML = rows.map(([k, v, done]) =>
        `<div class="goal-row${done ? ' done' : ''}"><span>${k}</span><span class="val">${v}</span></div>`
      ).join('');
      /* 首屏只留一句行动指令；完整攻略折进「?」，同时交给 AI 助教当本章锦囊 */
      $('goalTip').textContent = ch.tip || '';
      const deep = ch.tipDeep || '';
      const deepBox = $('goalTipDeep'), moreBtn = $('goalTipMore'), aiBtn = $('goalAskAI');
      if (deepBox) deepBox.textContent = deep;
      if (moreBtn) { moreBtn.hidden = !deep; moreBtn.setAttribute('aria-expanded', 'false'); }
      if (aiBtn) aiBtn.hidden = false;
      if (deepBox) deepBox.classList.remove('on');
      /* 存一份在 window 上：AI 助教脚本在本脚本之后加载，它启动时会自己来取 */
      window.__GP_CHAPTER_BRIEF = { title: (ch.title || '') + '：' + (ch.goal.text || ''), deep: deep };
      if (window.GPAssistant && window.GPAssistant.setChapterBrief) {
        window.GPAssistant.setChapterBrief(window.__GP_CHAPTER_BRIEF.title, deep);
      }
    }

    // 剧情事件流（本章 story 日志 + 引擎危机事件，最新在上）
    const evs = story.chEvents.slice().reverse();
    $('chEvents').innerHTML = evs.length
      ? evs.map(e => `<div class="ev"><span class="d">D${e.day}</span>${e.msg}</div>`).join('')
      : '<div class="ev"><span class="d">D0</span>世界已创建。</div>';

    // 银行情绪徽章
    const moodTxt = { normal: '银行情绪：正常', cautious: '银行情绪：谨慎', panic: '银行情绪：恐慌' };
    const moodCls = { normal: 'ok', cautious: 'warn', panic: 'bad' };
    $('bankMood').textContent = moodTxt[s.bank.mood] || ('银行情绪：' + s.bank.mood);
    $('bankMood').className = 'badge ' + (moodCls[s.bank.mood] || '');

    // 图表：需求曲线用模型理论值（绿线），红点=每天实际卖出
    const rivalWeight = s.firms.filter(f => !f.isPlayer && f.alive)
      .reduce((sum, f) => sum + Math.pow(GP.Market.REF_PRICE / Math.max(f.price, 1), 2), 0);
    drawScatter($('chartDemand'), demandPoints, {
      demandShock: engine.demandShock,
      householdCash: s.accounts.household,
      avgPrice: s.market.avgPrice,
      rivalWeight,
    });
    drawLine($('chartPI'), engine.history.map(h => h.priceIndex), '#4f46e5',
      v => v.toFixed(1), story.finished ? null : story.chPI0, '本章起点');
    drawLine($('chartM'), engine.history.map(h => h.M), '#d97706', v => fmt(v),
      story.finished ? null : engine.history.length ? engine.M0 : null, null);

    // 经济周期仪表盘（第 7 章起）
    renderMacro(s);
    // 指令3：因果链回放（三段式）
    renderCausal(s);
    // 指令4：产业链面板（小麦→面粉→面包→糕点）
    renderChain(s);
    // 指令6：多国贸易世界面板
    renderWorld(s);
    // 指令7：政策实验台（关税工具箱 + 福利图 + 四视角）
    renderPolicy(s);
    // 指令8：资本市场（上市/发债/并购/反垄断）与系统性危机跨国传染
    renderFinance(s);
    renderCrisis(s);

    // 贸易台（尾声）与引擎状态同步
    if (!story.finished && ch.ui.includes('panelTrade')) {
      if (document.activeElement !== $('fxRange')) $('fxRange').value = s.trade.fx;
      $('fxLab').textContent = (+s.trade.fx).toFixed(1);
      if (document.activeElement !== $('tariffRange')) $('tariffRange').value = s.trade.tariff;
      $('tariffLab').textContent = (s.trade.tariff * 100).toFixed(0) + '%';
    }
  }

  /* 章节进度点 */
  function renderDots() {
    const total = GP.CHAPTERS.length;
    let html = '';
    for (let i = 0; i < total; i++) {
      const c = GP.CHAPTERS[i];
      const isEnd = c.key === 'graduation';
      const cls = i < story.idx ? 'dot done' : (i === story.idx ? 'dot cur' : 'dot');
      const label = isEnd ? '∞' : c.id;
      html += `<div class="${cls}${isEnd ? ' end' : ''}" title="${c.title}">${label}</div>`;
    }
    $('chDots').innerHTML = html;
  }

  /* ---------- 折线图（纯展示，同 main.js 风格；可叠加基准虚线） ---------- */
  function drawLine(canvas, data, color, fmtFn, baseline, baselineLabel) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width = canvas.clientWidth || 640;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!data.length) return;
    const pad = { l: 6, r: 56, t: 8, b: 8 };
    let lo = Math.min(...data), hi = Math.max(...data);
    if (baseline !== null && baseline !== undefined && baseline > 0) {
      lo = Math.min(lo, baseline); hi = Math.max(hi, baseline);
    }
    if (lo === hi) { lo -= 1; hi += 1; }
    const span = hi - lo;
    lo -= span * 0.08; hi += span * 0.08;
    const x = (i) => pad.l + (W - pad.l - pad.r) * (data.length === 1 ? 0.5 : i / (data.length - 1));
    const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
    // 网格
    ctx.strokeStyle = '#f0f1f3'; ctx.lineWidth = 1;
    for (let g = 0; g <= 3; g++) {
      const gy = pad.t + (H - pad.t - pad.b) * g / 3;
      ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(W - pad.r, gy); ctx.stroke();
    }
    // 基准虚线（如本章起点物价）
    if (baseline !== null && baseline !== undefined && baseline > 0) {
      ctx.save();
      ctx.strokeStyle = '#9ca3af'; ctx.setLineDash([4, 4]); ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(pad.l, y(baseline)); ctx.lineTo(W - pad.r, y(baseline)); ctx.stroke();
      ctx.restore();
      if (baselineLabel) {
        ctx.fillStyle = '#9ca3af'; ctx.font = '11px sans-serif'; ctx.textBaseline = 'bottom';
        ctx.fillText(baselineLabel + ' ' + fmtFn(baseline), pad.l + 2, y(baseline) - 2);
      }
    }
    // 面积 + 线
    ctx.beginPath();
    data.forEach((v, i) => { i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(0), y(v)); });
    ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.stroke();
    ctx.lineTo(x(data.length - 1), H - pad.b); ctx.lineTo(x(0), H - pad.b); ctx.closePath();
    ctx.globalAlpha = 0.07; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
    // 最新值标签
    const last = data[data.length - 1];
    ctx.fillStyle = color; ctx.font = 'bold 12px sans-serif'; ctx.textBaseline = 'middle';
    ctx.fillText(fmtFn(last), W - pad.r + 6, Math.max(12, Math.min(H - 12, y(last))));
  }

  /* ---------- 经济周期仪表盘（指令1：状态机 + 四曲线 + 乘数） ---------- */
  const PHASE_HINT = {
    recovery: '复苏：经济回暖，生意慢慢好做',
    boom: '繁荣：大家一起借钱花钱，需求旺盛',
    overheat: '过热：物价涨太快，成本压力大，银行开始谨慎',
    recession: '衰退：需求转冷，街上的钱变紧',
    depression: '萧条：失业高企、信贷收缩，最难熬的日子',
  };
  function renderMacro(s) {
    const badge = $('macroPhaseBadge');
    if (!badge) return;
    const m = s.macro;
    // 状态徽章
    badge.textContent = m.phaseLabel;
    badge.className = 'badge ' + m.phase;
    // 四个滞后指标（快照里通胀/失业/信贷已是百分比数值；利率为小数）
    $('mInflation').textContent = (m.inflation >= 0 ? '+' : '') + m.inflation.toFixed(1) + '%';
    $('mInflation').className = 'v ' + (m.inflation >= 0 ? 'up' : 'down');
    $('mUnemployment').textContent = m.unemployment.toFixed(0) + '%';
    $('mCredit').textContent = (m.creditGrowth >= 0 ? '+' : '') + m.creditGrowth.toFixed(0) + '%';
    $('mCredit').className = 'v ' + (m.creditGrowth >= 0 ? 'up' : 'down');
    $('mRate').textContent = (m.interestRate * 100).toFixed(2) + '%';
    // 经营环境乘数（宏观→微观）
    const chips = [
      ['需求', '×' + m.demandMultiplier, m.demandMultiplier < 1 ? 'cold' : (m.demandMultiplier > 1 ? 'hot' : '')],
      ['成本', '×' + m.costMultiplier, m.costMultiplier > 1 ? 'hot' : (m.costMultiplier < 1 ? 'cold' : '')],
      ['信贷', '×' + m.creditAvailability, m.creditAvailability < 1 ? 'cold' : ''],
      ['工资', '¥' + m.wageLevel, ''],
    ];
    $('mMult').innerHTML = chips.map(([k, v, cls]) =>
      `<span class="mult-chip ${cls}">${k} <b>${v}</b></span>`).join('');
    // 指令2：系统影响力进度条
    const inf = Math.max(0, Math.min(1, engine.player.influence || 0));
    const pct = Math.round(inf * 100);
    $('mInfluenceVal').textContent = pct + '%';
    $('mInfluenceBar').style.width = pct + '%';
    let tip;
    if (pct < 5) tip = '现在你还太小，涨价基本没人跟着动——安心练手。';
    else if (pct < 30) tip = `你一家占全街 ${pct}% 的生意，开始能对物价施加一点影响了。`;
    else if (pct < 60) tip = `你占全街 ${pct}% 的生意，你涨价，这条街的物价会被你拉动。`;
    else tip = `你已占全街 ${pct}% 的生意，近乎垄断——你涨价大家跟着涨，但危机时你也被这条街深度绑定、受伤更重。`;
    $('mInfluenceTip').textContent = tip;
    // 四曲线
    drawMacro($('chartMacro'), engine.history);
    // 状态切换 → 弹提示卡（轻提示不阻塞；尾声自由经营不再弹）
    if (lastPhase !== null && lastPhase !== m.phase && !story.finished) {
      toast('📊 经济进入「' + m.phaseLabel + '」期 — ' + (PHASE_HINT[m.phase] || ''), true);
    }
    lastPhase = m.phase;
  }

  /* ---------- 指令3：因果链回放（三段式卡片：起因操作 / 系统反应 / 玩家处境） ---------- */
  function esc(t) {
    return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function causalCardHTML(ev) {
    const sub = { player: ['你', 'player'], ai: ['AI', 'ai'], market: ['市场', 'market'] }[ev.subject] || ['市场', 'market'];
    return `<details class="causal-card"${ev.subject === 'player' ? ' open' : ''}>
      <summary><span class="sub ${sub[1]}">${sub[0]}</span><span class="trg">起因：${esc(ev.trigger)}</span></summary>
      <div class="seg resp"><span class="lab">系统反应</span><span class="val">${esc(ev.response)}</span></div>
      <div class="seg cons"><span class="lab">你的处境</span><span class="val">${esc(ev.consequence)}</span></div>
      <button class="theory-why" data-theory="${esc(ev.trigger || '')}">为什么？→ 看理论</button>
    </details>`;
  }
  let moneyHintShown = false;   // 反常识教学提示（借钱→过热→成本涨）只弹一次
  /* ---------- 指令4：产业链面板（小麦→面粉→面包→糕点；自建上游/精加工） ---------- */
  function renderChain(s) {
    const ch = s.chain || {};
    const p = s.firms.find(f => f.isPlayer) || {};
    const fac = p.facilities || {};
    $('cWheat').textContent = '¥' + (ch.wheatPrice != null ? ch.wheatPrice.toFixed(2) : '-');
    $('cFlourM').textContent = '¥' + (ch.flourMarket != null ? ch.flourMarket.toFixed(2) : '-');
    if (ch.flourSelf != null) {
      $('cFlourS').textContent = '¥' + ch.flourSelf.toFixed(2);
      const save = (ch.flourMarket != null ? ch.flourMarket : 0) - ch.flourSelf;
      $('cSelfNote').textContent = save > 0.01 ? `自产比外购省 ¥${save.toFixed(2)}/个面粉` : '自产与外购成本接近';
    } else {
      $('cFlourS').textContent = '—';
      $('cSelfNote').textContent = '建磨坊后即可自磨面粉（成本更低）';
    }
    // 设施状态 + 建造按钮
    const facDefs = [['mill', 'facMill', 'btnBuildMill'], ['farm', 'facFarm', 'btnBuildFarm'], ['pastry', 'facPastry', 'btnBuildPastry']];
    const costs = { mill: 3000, farm: 4000, pastry: 3000 };
    for (const [k, stId, btnId] of facDefs) {
      const on = !!fac[k];
      const st = $(stId); st.textContent = on ? '已建 ✓' : '未建'; st.className = 'fs' + (on ? ' on' : '');
      const btn = $(btnId);
      if (btn) { btn.disabled = on; btn.hidden = on; if (!on) btn.textContent = '建' + ({ mill: '磨坊', farm: '麦田', pastry: '糕点线' }[k]) + ' ¥' + costs[k]; }
    }
    // 操作区：建好磨坊/糕点线才显示对应操作
    $('millActions').hidden = !fac.mill;
    $('pastryActions').hidden = !fac.pastry;
  }

  /* 指令6：多国贸易世界面板（国家概览 / 六环在途 / BOP 三账户） */
  function renderWorld(s) {
    const w = s.world; if (!w) return;
    const GOOD = GP.WORLD_GOOD_LABEL || { wheat: '小麦', flour: '面粉', bread: '面包', pastry: '糕点' };
    // 国家下拉（仅首次填充，保留玩家选择）
    const selC = $('wCountry');
    if (selC && selC.options.length === 0) {
      w.countries.forEach(c => { const o = document.createElement('option'); o.value = c.id; o.textContent = c.flag + ' ' + c.name; selC.appendChild(o); });
    }
    const selG = $('wGood');
    if (selG && selG.options.length === 0) {
      [['wheat', '小麦'], ['flour', '面粉'], ['bread', '面包'], ['pastry', '糕点']].forEach(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; selG.appendChild(o); });
    }
    // 国家概览卡片
    const cc = $('worldCountries');
    if (cc) cc.innerHTML = w.countries.map(c => {
      const sh = (w.share && w.share[c.id]) || null;
      return `
      <div class="wc">
        <div class="wc-h">${c.flag} ${c.name} <span class="wc-type">${c.typeLabel}</span></div>
        <div class="wc-row"><span>比较优势</span><b>${GOOD[c.advantage] || c.advantage}</b></div>
        <div class="wc-row"><span>运价指数</span><b>${w.freightIndex}</b></div>
        <div class="wc-row"><span>小麦价</span><span>¥${c.costs.wheat}</span></div>
        <div class="wc-row"><span>面粉价</span><span>¥${c.costs.flour}</span></div>
        <div class="wc-row"><span>面包价</span><span>¥${c.costs.bread}</span></div>
        ${c.hasFactory ? '<div class="wc-fac">✓ 已建厂（产地折扣）</div>' : ''}
        ${sh ? `<div class="wc-share" data-my="${sh.my}" data-rival="${sh.rival}" data-home="${sh.home}" title="我方企业累计出口值 ¥${sh.exportValue.toLocaleString('zh-CN')} ÷ 该国累计需求 ¥${sh.demand.toLocaleString('zh-CN')}">市场势力 · 我 <b>${sh.my}%</b> 敌 <b>${sh.rival}%</b> 本 <b>${sh.home}%</b></div>` : ''}
      </div>`;
    }).join('');
    // 六环在途
    const ss = $('worldShipments');
    if (ss) {
      if (!w.shipments.length) {
        ss.innerHTML = '<div class="muted-sm">暂无在途货。出口/进口下单后，这里显示「在途 N 天，还有 X 天到港」。</div>';
      } else {
        ss.innerHTML = w.shipments.map(sh => {
          const dir = sh.side === 'export' ? '出口 ▶' : '◀ 进口';
          const total = Math.max(1, sh.arriveDay - sh.departDay);
          const left = sh.daysLeft;
          const progress = sh.done ? 100 : Math.round((total - left) / total * 100);
          const ring = sh.done ? '✅ 已到港：结算入账 + BOP 记账完成' : '⏳ 运输在途（环节①②③完成，到港才结算）';
          return `<div class="ws">
            <div class="ws-h">${dir} ${GOOD[sh.good] || sh.good} ×${sh.qty} → ${sh.country} <span class="ws-days">${sh.done ? '已送达' : ('还有 ' + left + ' 天到港')}</span></div>
            <div class="bar"><div class="bar-fill" style="width:${progress}%"></div></div>
            <div class="ws-ring">${ring}</div>
          </div>`;
        }).join('');
      }
    }
    // BOP 三账户
    const bp = $('worldBop');
    if (bp) {
      const b = w.bop;
      bp.innerHTML = `
        <table class="bop">
          <tr><td>经常账户（贸易差额 + 投资收益）</td><td class="${b.current >= 0 ? 'up' : 'down'}">${b.current >= 0 ? '+' : ''}${b.current}</td></tr>
          <tr><td class="sub">货物贸易净额</td><td>${b.caTrade >= 0 ? '+' : ''}${b.caTrade}</td></tr>
          <tr><td class="sub">投资收益（海外子公司汇回）</td><td>${b.income >= 0 ? '+' : ''}${b.income}</td></tr>
          <tr><td>资本金融账户（直接投资 / 热钱）</td><td class="${b.capital >= 0 ? 'up' : 'down'}">${b.capital >= 0 ? '+' : ''}${b.capital}</td></tr>
          <tr><td>储备资产变动（ΔR）</td><td class="${b.reserve >= 0 ? 'up' : 'down'}">${b.reserve >= 0 ? '+' : ''}${b.reserve}</td></tr>
          <tr class="bop-id"><td>恒等检验 CA + KA + ΔR</td><td>${b.identity === 0 ? '= 0 ✓ 平衡' : '≠ 0 ✗'}</td></tr>
        </table>`;
    }
    // 操作时同步控件可用性（制裁/未开放 → 禁用）
    const blocked = engine._noTrade ? engine._noTrade() : false;
    ['btnExport', 'btnImport', 'btnBuildFactory'].forEach(id => { const b = $(id); if (b) b.disabled = blocked; });
  }

  /* 指令7：政策实验台渲染（关税工具箱 + 福利图 + 四视角）。
   * UI 不计算经济数字：福利图与读数全部来自引擎 policy.welfare() 与 world.freeTradeUnitPrice()。 */
  function renderPolicy(s) {
    const p = s.policy; if (!p) return;
    const GOOD = GP.WORLD_GOOD_LABEL || { wheat: '小麦', flour: '面粉', bread: '面包', pastry: '糕点' };
    const gSel = $('polGood');
    if (gSel && document.activeElement !== gSel) { gSel.value = policyGood; }
    if (gSel) policyGood = gSel.value || 'bread';
    const ft = engine.world.freeTradeUnitPrice(policyGood);
    const wf = engine.policy.welfare(ft.price, policyGood);
    // 福利图
    const dia = $('polDiagram');
    if (dia) dia.innerHTML = GP.welfareDiagram(wf);
    // 读数
    const ro = $('polReadout');
    if (ro) ro.innerHTML = `
      <div><span>世界价 Pw</span><b>¥${wf.Pw}</b></div>
      <div><span>国内价 Pd</span><b>¥${wf.Pd}</b></div>
      <div><span>自由贸易进口</span><b>${wf.mFree}</b></div>
      <div><span>征税后进口</span><b class="${wf.mT < wf.mFree ? 'down' : ''}">${wf.mT}</b></div>
      <div><span>消费者剩余</span><b>${wf.CS}</b></div>
      <div><span>生产者剩余</span><b>${wf.PS}</b></div>
      <div><span>政府收入</span><b>${wf.govRev}</b></div>
      <div><span>无谓损失</span><b class="down">${wf.dwl}</b></div>`;
    // 同步控件（守卫当前正在编辑的）
    const sync = (id, val) => { const el = $(id); if (el && document.activeElement !== el) el.value = val; };
    sync('polTariff', p.tariffPct);
    const tv = $('polTariffV'); if (tv) tv.textContent = (p.tariffPct * 100).toFixed(0) + '%';
    sync('polSpecific', p.specificTariff);
    sync('polQuota', p.quota);
    sync('polExportSub', p.exportSubsidy);
    sync('polNtb', p.ntbCost);
    const ag = $('polAgreement'); if (ag && document.activeElement !== ag) ag.value = p.agreement;
    const anti = $('polAnti'); if (anti) anti.checked = p.antiDumping;
    sync('polRate', p.interestRate);
    const rv = $('polRateV'); if (rv) rv.textContent = (p.interestRate * 100).toFixed(1) + '%';
    sync('polReserve', p.reserveRatio);
    const sv = $('polReserveV'); if (sv) sv.textContent = (p.reserveRatio * 100).toFixed(0) + '%';
    sync('polFiscal', p.fiscalSpend);
    sync('polIndSub', p.industrialSubsidy);
    const taylor = $('polTaylor'); if (taylor) taylor.checked = p.taylorRule;
    // 视角提示
    const banner = $('polBanner');
    if (banner) {
      const tips = {
        observer: '观察者视角：综合看全部政策对经济的整体影响（贸易流量 + 福利 + 宏观）。',
        firm: '企业视角：关税/非关税壁垒抬高你进口原料成本；出口补贴与产业补贴直接增厚利润；利率决定你的融资成本。',
        gov: '政府视角：关税与配额带来财政收入但造成无谓损失；财政支出来自关税收入（余额内），可刺激需求。',
        cb: '央行视角：政策利率与存款准备金率决定信贷松紧（货币乘数）；泰勒规则会按通胀自动加息抗通胀。',
      };
      banner.textContent = tips[policyView] || tips.observer;
    }
    const views = $('polViews');
    if (views) views.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.view === policyView));
  }

  function renderCausal(s) {
    const box = $('causalList');
    if (!box) return;
    const list = (s.events || []).filter(ev => ev.type === 'causal').slice(-6).reverse();
    if (!list.length) {
      box.innerHTML = '<div class="causal-empty">你向银行借钱、招人后，这里会记录「你的操作 → 整条街的反应 → 你的处境」。</div>';
      return;
    }
    box.innerHTML = list.map(causalCardHTML).join('');
    // ch12：看过经济因果链（渲染过一次即算看过）
    if (story) story.causalSeen = true;
    // 反常识教学：玩家自己的借钱首次把经济推入「过热」（成本反而上涨）时，用大白话讲清机制
    if (!moneyHintShown) {
      const top = list[0];
      if (top && top.trigger.includes('你') && /过热/.test(top.response)) {
        moneyHintShown = true;
        toast('💡 你借的钱，银行其实凭空“造”了出来——街上钱变多 → 物价涨 → 你的面粉、工资成本也跟着涨。借钱容易的代价，是通胀悄悄爬上来。', true);
      }
    }
  }

  /* ---------- 指令8：资本市场面板（上市 / 发债 / 并购 / 反垄断 / 导出） ---------- */
  function renderFinance(s) {
    const fin = s.finance || {};
    const pf = fin['p'] || {};
    const me = s.firms[0] || {};
    const ro = $('finReadout');
    if (ro) {
      const mk = me.markup || 0;
      ro.innerHTML = `
        <div><span>上市状态</span><b>${pf.listed ? '已上市 ✓' : '未上市'}</b></div>
        <div><span>股价</span><b>¥${pf.sharePrice || '-'}</b></div>
        <div><span>债券余额</span><b>¥${fmt(pf.bondDebt || 0)}</b></div>
        <div><span>市场份额</span><b>${Math.round((me.influence || 0) * 100)}%</b></div>
        <div><span>垄断加价</span><b class="${mk > 0 ? 'up' : ''}">+${Math.round(mk * 100)}%</b></div>
        <div><span>反垄断命中</span><b>${me.antitrustHit ? '是（被罚）' : '否'}</b></div>`;
    }
    // 并购目标下拉（仅活着的、未被并购的对手）
    const sel = $('mnaTarget');
    if (sel) {
      const targets = s.firms.filter(f => !f.isPlayer && f.alive && !((fin[f.id] || {}).acquired));
      const want = targets.map(f => f.id).join(',');
      if (sel.dataset.cache !== want) {
        sel.dataset.cache = want;
        sel.innerHTML = '<option value="">— 选择 —</option>' + targets.map(f => `<option value="${f.id}">${f.name}</option>`).join('');
      }
    }
    // 反垄断旋钮同步（守卫当前正在编辑的）
    const atOn = $('antitrustOn');
    if (atOn && document.activeElement !== atOn) atOn.checked = !!(s.policy && s.policy.antitrust && s.policy.antitrust.active);
    const atThr = $('antitrustThr');
    if (atThr && document.activeElement !== atThr) {
      const thr = (s.policy && s.policy.antitrust) ? s.policy.antitrust.threshold : 0.4;
      atThr.value = thr;
      const v = $('antitrustThrV'); if (v) v.textContent = Math.round(thr * 100) + '%';
    }
  }

  /* ---------- 指令8：系统性危机与跨国传染面板（双通道可视化） ---------- */
  function renderCrisis(s) {
    const cz = s.crisis || {};
    const st = $('crisisState');
    if (st) {
      const dom = !!cz.domestic;
      const typeLab = { bank: '银行危机', currency: '货币危机', debt: '债务危机' }[cz.type] || (dom ? '危机' : '平静');
      st.innerHTML = `<span class="badge ${dom ? 'bad' : 'ok'}">国内：${dom ? '危机中' : '平静'}</span>` +
        `<span class="badge ${cz.type ? 'bad' : ''}">${typeLab}</span>` +
        `<span class="badge">爆发 ${cz.episodes || 0} 次</span>`;
    }
    const fr = $('crisisFreight'); if (fr) fr.textContent = (s.world ? s.world.freightIndex : 1).toFixed(2);
    const fx = $('crisisFx'); if (fx) fx.textContent = (s.trade ? s.trade.fx : 7).toFixed(2);
    const pl = $('crisisPartners');
    if (pl) {
      const pr = cz.partnerRisk || {};
      const items = Object.keys(pr).filter(k => pr[k] > 0).map(k => {
        const c = (s.world && s.world.countries || []).find(x => x.id === k);
        return `<span>${c ? c.flag + c.name : k} +${Math.round(pr[k] * 100)}%</span>`;
      });
      pl.innerHTML = items.length ? '伙伴国风险升水：' + items.join('') : '暂无跨国传染（伙伴国风险 0）';
    }
    const ev = $('crisisEvents');
    if (ev) {
      const list = (s.events || []).filter(e => e.type === 'crisis').slice(-8).reverse();
      ev.innerHTML = list.length ? list.map(e => `<div class="ev"><span class="d">D${e.day}</span>${esc(e.msg)}</div>`).join('') : '<div class="ev">暂无危机事件。</div>';
    }
  }

  /* 浏览器端：把引擎逐日快照导出为 CSV 并触发下载（带 BOM 以防 Excel 乱码） */
  function downloadCSV() {
    try {
      const csv = engine.exportCSV();
      const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'Econverse全球经济模拟沙盘-快照-Day' + engine.day + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
      toast('已导出逐日快照 CSV（' + csv.split('\n').length + ' 行）');
    } catch (e) { toast('导出失败：' + e.message, false); }
  }

  /* 四根体温计曲线：物价指数 / 货币 M / 失业率 / 日利率（2×2 sparkline） */
  function drawMacro(canvas, hist) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width = canvas.clientWidth || 640;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const series = [
      { key: 'priceIndex', label: '物价指数', color: '#4f46e5', fmt: v => v.toFixed(0) },
      { key: 'M', label: '货币 M', color: '#d97706', fmt: v => fmt(v) },
      { key: 'unemployment', label: '失业率 %', color: '#dc2626', fmt: v => (v * 100).toFixed(0) },
      { key: 'interestRate', label: '日利率 %', color: '#059669', fmt: v => (v * 100).toFixed(2) },
    ];
    const cols = 2, rows = 2;
    const cw = W / cols, ch = H / rows;
    series.forEach((sr, idx) => {
      const cx = (idx % cols) * cw, cy = Math.floor(idx / cols) * ch;
      const data = hist.map(h => h[sr.key]).filter(v => v !== undefined && isFinite(v));
      ctx.fillStyle = '#6b7280'; ctx.font = '10px sans-serif'; ctx.textBaseline = 'top';
      ctx.fillText(sr.label, cx + 6, cy + 4);
      if (!data.length) return;
      const pad = { l: 6, r: 10, t: 16, b: 4 };
      let lo = Math.min(...data), hi = Math.max(...data);
      if (lo === hi) { lo -= 1; hi += 1; }
      const span = hi - lo; lo -= span * 0.1; hi += span * 0.1;
      const x = i => pad.l + (cw - pad.l - pad.r) * (data.length === 1 ? 0.5 : i / (data.length - 1));
      const y = v => pad.t + (ch - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
      ctx.beginPath();
      data.forEach((v, i) => i ? ctx.lineTo(cx + x(i), cy + y(v)) : ctx.moveTo(cx + x(0), cy + y(v)));
      ctx.strokeStyle = sr.color; ctx.lineWidth = 1.5; ctx.stroke();
      const last = data[data.length - 1];
      ctx.fillStyle = sr.color; ctx.font = 'bold 11px sans-serif'; ctx.textBaseline = 'middle';
      ctx.fillText(sr.fmt(last), cx + cw - 8, Math.max(cy + pad.t + 2, Math.min(cy + ch - 6, cy + y(last))));
    });
  }

  /* ---------- 散点图：价格 vs 卖出数量（第 2 章核心教具） ---------- */
  function drawScatter(canvas, pts, theory) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width = canvas.clientWidth || 640;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!pts.length) {
      ctx.fillStyle = '#9ca3af'; ctx.font = '12px sans-serif';
      ctx.fillText('过一天多一个点…', 10, 20);
      return;
    }
    const pad = { l: 8, r: 8, t: 8, b: 8 };
    const MP = GP.Market;
    theory = theory || {};
    const income = Math.min(1.3, Math.max(0.6, (theory.householdCash || MP.INCOME_BASE) / MP.INCOME_BASE));
    const rivalWeight = theory.rivalWeight || 0;
    // 理论需求曲线（无噪声）：独家=总需求随你的价走；竞争=总需求≈恒定 × 你的份额随价走
    const qd = (p) => {
      const pr = Math.max(p, 1);
      if (rivalWeight <= 0) {
        return MP.BASE_DEMAND * Math.pow(MP.REF_PRICE / pr, MP.ELASTICITY) * income * (theory.demandShock || 1);
      }
      const T = MP.BASE_DEMAND * Math.pow(MP.REF_PRICE / Math.max(theory.avgPrice, 1), MP.ELASTICITY) * income * (theory.demandShock || 1);
      const myW = Math.pow(MP.REF_PRICE / pr, 2);
      return T * myW / (myW + rivalWeight);
    };
    // 固定价格轴 [6,16]，让理论需求曲线完整、稳定地呈现，不被当天的点牵着跑
    const xlo = 6, xhi = 16;
    const ys = pts.map(p => p.q);
    let ylo = 0, yhi = Math.max(...ys, 1, qd(xlo), qd(xhi));
    const x = (v) => pad.l + (W - pad.l - pad.r) * (v - xlo) / (xhi - xlo);
    const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - ylo) / (yhi - ylo));
    // 网格
    ctx.strokeStyle = '#f0f1f3'; ctx.lineWidth = 1;
    for (let g = 0; g <= 3; g++) {
      const gy = pad.t + (H - pad.t - pad.b) * g / 3;
      ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(W - pad.r, gy); ctx.stroke();
    }
    // 轴标签
    ctx.fillStyle = '#9ca3af'; ctx.font = '11px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('¥' + xlo.toFixed(0), pad.l, H - pad.b + 6 > H ? H - 6 : H - 4);
    ctx.fillText('¥' + xhi.toFixed(0), W - pad.r - 18, H - 4);
    ctx.fillText(String(Math.round(yhi)), W - pad.r + 2, pad.t + 4);
    // 理论需求曲线（绿线）
    ctx.strokeStyle = '#0F6E56'; ctx.lineWidth = 2.4;
    ctx.beginPath();
    for (let px = xlo; px <= xhi + 1e-9; px += 0.5) {
      const X = x(px), Y = Math.max(pad.t, Math.min(H - pad.b, y(qd(px))));
      if (px === xlo) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    ctx.fillStyle = '#0F6E56'; ctx.font = '12px sans-serif'; ctx.textBaseline = 'middle';
    ctx.fillText('理论需求曲线（模型）', x(xlo) + 4, Math.max(pad.t + 6, Math.min(H - pad.b - 6, y(qd(xlo)) - 10)));
    // 我的需求曲线：把玩家每天（价格×销量）连成红色实线
    ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 2;
    ctx.beginPath();
    pts.forEach((p, i) => { i ? ctx.lineTo(x(p.p), y(p.q)) : ctx.moveTo(x(p.p), y(p.q)); });
    ctx.stroke();
    const lp = pts[pts.length - 1];
    ctx.fillStyle = '#dc2626'; ctx.font = '12px sans-serif'; ctx.textBaseline = 'middle';
    ctx.fillText('我的需求曲线', Math.max(pad.l + 2, x(lp.p) - 92), Math.max(pad.t + 6, Math.min(H - pad.b - 6, y(lp.q) - 10)));
    // 红点 = 每天实际卖出（落在绿线下方 = 烤得不够多 / 被对手分走）
    pts.forEach((p, i) => {
      const isLast = i === pts.length - 1;
      ctx.beginPath();
      ctx.arc(x(p.p), y(p.q), isLast ? 5 : 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.globalAlpha = isLast ? 1 : 0.55 + 0.45 * i / pts.length; // 越新越实
      ctx.fill();
      ctx.globalAlpha = 1;
    });
  }

  /* ---------- overlay 卡片系统 ---------- */
  function cardVisible() { return story.queue.length > 0; }

  function showCard() {
    if (!cardVisible()) {
      // 队列清空：隐藏 overlay 并清理残留内容，避免旧卡文案/回放残留
      $('overlay').style.display = 'none';
      $('ovKicker').textContent = '';
      $('ovTitle').textContent = '';
      $('ovBody').innerHTML = '';
      $('ovDeep').hidden = true;
      $('ovDeepText').textContent = '';
      $('ovReplay').hidden = true;
      $('ovReplayRows').innerHTML = '';
      return;
    }
    stopAuto(); // 剧情卡出现时暂停自动运行
    const c = story.queue[0];
    const kicker = c.kind === 'intro' ? '剧本 · ' + (story.chapter ? story.chapter.title : '')
      : c.kind === 'discovery' ? '目标达成'
      : c.kind === 'guide' ? '卡关提示' : '剧情事件';
    const is07 = /🤖\s*07/.test(c.html || '') || /🤖\s*07/.test(c.title || '');
    $('ovKicker').textContent = kicker;
    $('ovTitle').textContent = is07 ? String(c.title || '').replace(/🤖\s*07：/g, '') : c.title;
    $('ovBody').innerHTML = c.html;
    /* 07 的卡：换上和右下角同一个形象、同一个署名，并把这段话记进 07 的对话流 */
    const whoBox = $('ovWho');
    if (whoBox) {
      whoBox.hidden = !is07 || !window.GPAssistant;
      if (is07) {
        const avBox = $('ovAvatar');
        if (avBox && !avBox.firstChild && window.GPAssistant && window.GPAssistant.avatarInto) {
          window.GPAssistant.avatarInto(avBox, 'av-mini', 'read');
        }
      }
    }
    if (is07) {
      const plain = String(c.html || '').replace(/🤖\s*07：/g, '');
      $('ovBody').innerHTML = plain;
      if (window.GPAssistant && window.GPAssistant.say) {
        const tmp = document.createElement('div');
        tmp.innerHTML = plain;
        window.GPAssistant.say((tmp.textContent || '').replace(/\s+/g, ' ').trim());
      }
    }
    // 深挖折叠
    if (c.deep) {
      $('ovDeep').hidden = false;
      $('ovDeepText').textContent = c.deep;
    } else { $('ovDeep').hidden = true; }
    // 回放时间线（指令3：三段式因果链；卡片触发时弹出，可折叠深挖）
    const causal = (engine.snapshot().events || []).filter(ev => ev.type === 'causal').slice(-5).reverse();
    const notes = (c.replay || []).map(r => `<div class="ov-note">${esc(r)}</div>`).join('');
    const causalHTML = causal.map(causalCardHTML).join('');
    if (notes || causalHTML) {
      $('ovReplay').hidden = false;
      $('ovReplayRows').innerHTML = notes + (notes && causalHTML ? '<div class="rt-sep">— 因果链 —</div>' : '') + causalHTML;
    } else { $('ovReplay').hidden = true; }
    // 按钮文案
    $('ovBtn').textContent = c.kind === 'discovery' ? '进入下一章 →'
      : (story.chapter && story.chapter.key === 'graduation' && c.kind === 'intro') ? '开始自由经营'
      : '继续';
    $('overlay').style.display = 'flex';
  }

  $('ovBtn').onclick = () => {
    const c = story.queue[0];
    if (!c) { $('overlay').style.display = 'none'; return; }
    if (c.kind === 'discovery') {
      saveProgress(story.chapter.id); // 本章目标达成 → 记录通关进度（沙盘解锁依据）
      story.next();           // 清队列 + 进入下一章（新 intro 已入队）
      demandPoints = [];      // 散点图换章重置
      applyChapterGating();
    } else {
      story.queue.shift();
      if (c.kind === 'intro' && story.chapter && story.chapter.id === 13) saveProgress(13); // 毕业章
    }
    render();
    showCard();               // 队列里还有卡（如新章 intro）则继续弹
  };

  /* ---------- 第四章卡关攻略（经营超过 10 天仍未通关，自动弹一次） ---------- */
  function maybeShowGuide() {
    if (guideShown || story.goalDone || story.finished) return;
    const ch = story.chapter;
    if (!ch || ch.key !== 'ch4' || story.chDay <= 10) return;
    guideShown = true;
    story.pushCard({
      kind: 'guide',
      title: '攻略 · 第四章通关四步',
      html: `你在第四章已经 ${story.chDay} 天了。直接照这四步做，两三天就能过：<br><br>
<b>① 先招人，产能盖过对手</b><br>
对手会自己扩张工人。你只有 3~6 人时每天烤不出多少面包，价格再低也卖不过它——<b>把工人招到 9 人左右</b>。<br><br>
<b>② 备足面粉，别断货</b><br>
保持面粉库存 ≥ 60，否则烤不出面包，这一天就白给。<br><br>
<b>③ 薄利抢份额（凑「压过对手 4 天」）</b><br>
把定价调到 <b>8.2 左右</b>，连续几天卖得比对手多，把目标卡里的「压过对手天数」凑满 4。<br><br>
<b>④ 提价赚利润（凑「累计利润 600」）</b><br>
份额凑满 4 后，<b>裁员到 6 人</b>，再把定价提到 <b>9.5 左右</b>——人少不亏工资、价高有利润，几天就赚够 600。<br><br>
盯好右下角「对手情报」：对手犯困涨价那天，你更轻松就能压过它。`,
    });
  }

  /* ---------- 推进一天 ---------- */
  function stepOnce() {
    if (cardVisible()) return; // 卡片未确认时不推进
    engine.step();
    story.onStep();
    maybeShowGuide(); // 卡关攻略：经营超过 10 天仍未过，直接弹攻略
    // 收集散点（玩家当日定价 × 当日销量）
    const s = engine.snapshot();
    demandPoints.push({ p: s.firms[0].price, q: s.firms[0].sales });
    render();
    showCard();
  }

  function stopAuto() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('btnAuto').textContent = '自动运行'; }
  }
  function toggleAuto() {
    if (autoTimer) { stopAuto(); return; }
    if (cardVisible()) return;
    $('btnAuto').textContent = '⏸ 暂停';
    autoTimer = setInterval(() => {
      if (cardVisible()) { stopAuto(); return; }
      stepOnce();
    }, Number($('speed').value));
  }

  /* ---------- 操作（翻译成引擎指令） ---------- */
  function toast(msg, ok) {
    const t = $('toast');
    t.textContent = msg;
    t.style.background = ok === false ? '#b91c1c' : '#1f2937';
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), 2200);
  }
  /* 通关进度写入 localStorage：自由沙盘据此逐步解锁 ③产业 ④贸易 ⑤政策 ⑥金融 */
  function saveProgress(chId) {
    try {
      const cur = JSON.parse(localStorage.getItem('gp_story_progress') || 'null') || {};
      cur.maxChapter = Math.max(cur.maxChapter || 0, chId);
      cur.updatedAt = new Date().toISOString();
      localStorage.setItem('gp_story_progress', JSON.stringify(cur));
    } catch (e) { /* 忽略（无头环境等） */ }
  }

  function sendCmd(cmd) {
    const r = engine.command('p', cmd);
    toast(r.msg, r.ok);
    if (r.ok) {
      story.noteApplied(cmd);   // 指令成功即登记（目标卡立刻反馈）
      // ch8 追踪：自磨量累计 / 磨坊建成（真实指令路径）
      if (story.chapter && story.chapter.key === 'ch8') {
        if (cmd.type === 'millFlour') story.selfFlourTotal += cmd.qty;
        if (cmd.type === 'buildFacility' && cmd.facility === 'mill') story.millBuilt = true;
      }
    }
    render();
  }

  /* ---------- 事件绑定 ---------- */
  $('btnStep').onclick = stepOnce;
  $('btnAuto').onclick = toggleAuto;
  $('speed').onchange = () => { if (autoTimer) { stopAuto(); toggleAuto(); } };
  $('btnReset').onclick = () => {
    stopAuto();
    engine = new GP.Engine({ seed: Math.floor(Math.random() * 1e9) }); // 随机种子：每次重开世界都不同，无法背板
    story = new GP.Story(engine);
    demandPoints = [];
    guideShown = false;
    lastPhase = null;
    $('overlay').style.display = 'none';
    applyChapterGating();
    toast('剧本已重开（世界已刷新）');
    render();
    showCard();
  };

  // 定价：滑块松手 / 输入框回车失焦 / 点按钮 —— 三条路径都直接生效
  function applyPrice() {
    const raw = Number($('priceInput').value);
    if (!isFinite(raw) || raw < 6 || raw > 16) {
      toast('价格要在 6 ~ 16 之间', false);
      return;
    }
    sendCmd({ type: 'setPrice', price: raw });
  }
  $('priceRange').oninput = (e) => { $('priceInput').value = e.target.value; };
  $('priceRange').onchange = applyPrice;
  $('priceInput').oninput = (e) => { if (e.target.value) $('priceRange').value = e.target.value; };
  $('priceInput').onchange = applyPrice;
  $('btnPrice').onclick = applyPrice;

  // 买面粉 / 用工 / 借贷
  document.querySelectorAll('[data-flour]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'buyFlour', qty: Number(b.dataset.flour) });
  });
  document.querySelectorAll('[data-hire]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'hire', qty: Number(b.dataset.hire) });
  });
  document.querySelectorAll('[data-fire]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'fire', qty: Number(b.dataset.fire) });
  });
  document.querySelectorAll('[data-borrow]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'borrow', qty: Number(b.dataset.borrow) });
  });
  $('btnRepay').onclick = () => sendCmd({ type: 'repay', qty: Number($('repayQty').value || 1000) });
  $('btnOpenStore').onclick = () => sendCmd({ type: 'openStore' });
  $('btnCentralKitchen').onclick = () => sendCmd({ type: 'openCentralKitchen' });

  // 指令4：产业链 —— 自建上游 / 精加工
  document.querySelectorAll('[data-build]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'buildFacility', facility: b.dataset.build });
  });
  document.querySelectorAll('[data-millflour]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'millFlour', qty: Number(b.dataset.millflour) });
  });
  document.querySelectorAll('[data-pastry]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'makePastry', qty: Number(b.dataset.pastry) });
  });

  // 指令8：资本市场（上市 / 发债 / 并购 / 反垄断 / 导出 CSV）
  $('btnIPO').onclick = () => sendCmd({ type: 'issueIPO', shares: Math.floor(Number($('ipoShares').value) || 0), price: Number($('ipoPrice').value) || 0 });
  $('btnBond').onclick = () => sendCmd({ type: 'issueBond', principal: Math.floor(Number($('bondPrincipal').value) || 0), couponRate: (Number($('bondCoupon').value) || 0) / 100 });
  $('btnMNA').onclick = () => {
    const t = $('mnaTarget').value;
    if (!t) { toast('请先选择并购目标', false); return; }
    sendCmd({ type: 'acquireFirm', target: t, premium: Math.floor(Number($('mnaPremium').value) || 0) });
  };
  const atOn = $('antitrustOn');
  if (atOn) atOn.onchange = () => {
    $('antitrustLab').textContent = atOn.checked ? '开启（压制巨头）' : '关闭';
    sendCmd({ type: 'setPolicy', patch: { antitrustActive: atOn.checked } });
  };
  const atThr = $('antitrustThr');
  if (atThr) {
    const syncThr = () => { const v = $('antitrustThrV'); if (v) v.textContent = Math.round(atThr.value * 100) + '%'; };
    atThr.oninput = syncThr;
    atThr.onchange = () => { syncThr(); sendCmd({ type: 'setPolicy', patch: { antitrustThreshold: Number(atThr.value) } }); };
  }
  $('btnExportCSV').onclick = downloadCSV;

  // 信息弹窗：两个"?"按钮共用，点之前先设置标题和内容
  function openInfo(title, bodyHtml) {
    $('infoTitle').textContent = title;
    $('infoBody').innerHTML = bodyHtml;
    $('infoPopup').classList.add('open');
  }
  /* ---------- 利润解释（点击「日利润」或 ? 按钮） ---------- */
  let profitHist = [];
  let lastProfitDay = -1;
  function recordProfit(s, me) {
    if (s.day !== lastProfitDay) {
      profitHist.push({ day: s.day, profit: me.profit, revenue: me.revenue, sales: me.sales, price: me.price, flourAvgCost: me.flourAvgCost, workers: me.workers, flour: me.flour });
      if (profitHist.length > 90) profitHist.shift();
      lastProfitDay = s.day;
    }
  }
  function explainProfit() {
    const s = engine.snapshot();
    const me = s.firms[0];
    const cur = { day: s.day, profit: me.profit, revenue: me.revenue, sales: me.sales, price: me.price, flourAvgCost: me.flourAvgCost, workers: me.workers, flour: me.flour };
    const prev = profitHist.length >= 2 ? profitHist[profitHist.length - 2] : null;
    const costOf = (r, p) => Math.round((r - p) * 100) / 100;
    const curCost = costOf(cur.revenue, cur.profit);
    const curWage = cur.workers * 60;
    const curFlour = Math.max(0, curCost - curWage);
    const trend = cur.profit > 0 ? '赚钱' : cur.profit < 0 ? '亏损' : '持平';
    let html = `<b>今日利润 = 营收 − 成本 = ${fmt(cur.revenue)} − ${fmt(curCost)} = ${cur.profit >= 0 ? '+' : ''}${fmt(cur.profit)}</b>（${trend}）。<br><br>`;
    html += '拆解：<br>';
    html += `· 营收 = 销量 ${cur.sales} × 定价 ${fmt2(cur.price)} = ${fmt(cur.revenue)}<br>`;
    html += `· 成本 ≈ 工资 ${fmt(curWage)}（${cur.workers}人×60） + 面粉 ${fmt(curFlour)}（库存均价 ${fmt2(cur.flourAvgCost)}） + 固定<br><br>`;
    if (!prev) {
      html += `这是你经营的第 ${cur.day} 天。再走一天，我就能用「今天 vs 昨天」帮你对比，告诉你是哪个环节让利润涨了或掉了。`;
    } else {
      const dProfit = Math.round((cur.profit - prev.profit) * 100) / 100;
      const pCost = costOf(prev.revenue, prev.profit);
      const pWage = prev.workers * 60;
      const pFlour = Math.max(0, pCost - pWage);
      const reasons = [];
      if (cur.price !== prev.price) reasons.push(`定价 ${fmt2(prev.price)} → ${fmt2(cur.price)}（${cur.price < prev.price ? '降价→需求可能变多' : '涨价→需求可能变少'}）`);
      if (cur.sales !== prev.sales) reasons.push(`销量 ${prev.sales} → ${cur.sales} 个`);
      if (Math.abs(cur.flourAvgCost - prev.flourAvgCost) > 0.01) reasons.push(`面粉均价 ${fmt2(prev.flourAvgCost)} → ${fmt2(cur.flourAvgCost)}（${cur.flourAvgCost > prev.flourAvgCost ? '成本被推高' : '成本改善'}）`);
      if (cur.workers !== prev.workers) reasons.push(`工人 ${prev.workers} → ${cur.workers} 人（工资 ${fmt(pWage)} → ${fmt(curWage)}）`);
      if (cur.flour === 0) reasons.push('面粉已耗尽，今天烤不出面包、没有收入');
      else if (cur.flour < cur.workers * 12) reasons.push(`面粉只剩 ${cur.flour} 个，不够明天满产`);
      html += `对比昨天：利润 ${prev.profit >= 0 ? '+' : ''}${fmt(prev.profit)} → ${cur.profit >= 0 ? '+' : ''}${fmt(cur.profit)}（<b>${dProfit >= 0 ? '+' : ''}${fmt(dProfit)}</b>）。<br><br>`;
      html += '变动环节：<br>' + (reasons.length ? reasons.map(r => '· ' + r).join('<br>') : '· 各项基本没变，利润波动很小') + '<br><br>';
      let verdict;
      if (dProfit > 0) {
        if (cur.sales > prev.sales) verdict = '销量上去了是主因——要么降价吸引了更多人，要么扩产/对手缺货让你抢到更多生意。';
        else if (cur.flourAvgCost < prev.flourAvgCost) verdict = '成本控制得好（面粉均价下降、工资没涨），同样的卖法利润更厚。';
        else verdict = '成本或销量里有一项改善，利润因此变厚。';
      } else if (dProfit < 0) {
        if (cur.flour === 0) verdict = '面粉断了→烤不出面包→直接没收入，这是今天亏的主因。赶紧买面粉。';
        else if (cur.price > prev.price && cur.sales < prev.sales) verdict = '涨价把客人劝退了，销量掉得比单价涨的多，总收入反而少。';
        else if (cur.flourAvgCost > prev.flourAvgCost) verdict = '面粉涨价抬高了成本，卖价没跟上，利润被吃掉。';
        else if (cur.workers > prev.workers && cur.sales <= prev.sales) verdict = '工人多了但销量没跟上，多付的工资成了纯成本。';
        else verdict = '成本或销量里有一项恶化，利润因此变薄。';
      } else verdict = '今天和昨天差不多，利润基本持平。';
      html += `<b>一句话：${verdict}</b>`;
    }
    openInfo('为什么今天利润' + (cur.profit >= 0 ? '涨了' : '亏了') + '？', html);
  }
  // 面粉库存旁的"?"：解释"每天卖出多少怎么算"
  $('btnInfoSell').onclick = () => openInfo(
    '每天卖出多少，是怎么算的？',
    `每天实际卖出的面包数 = <b>三个数里取最小</b>：<br>
     <span class="step">① <b>今天想买的人有多少</b>（需求）——价格越贵，想买的人越少。</span>
     <span class="step">② <b>你烤出来的面包库存</b>——工人 × 12，还要有足够面粉才烤得出来。</span>
     <span class="step">③ <b>居民现金够买几个</b>——大家手头紧时也买不动。</span>
     <br>所以：<br>
     · <b>面粉用完</b> → 烤不出面包 → 卖出 0 个；<br>
     · <b>价格太高</b> → 需求跌到比库存还少 → 剩下的堆在货架；<br>
     · <b>多加一个人</b> → 只在"烤得出来卖得掉"时才有用。`
  );
  // 现金旁的"?"：解释"现金 vs 利润"
  $('btnInfoCash').onclick = () => openInfo(
    '现金和利润，到底差在哪？',
    `<b>现金</b> = 你账上现在还有多少钱（用来买面粉、发工资）。<br>
     <b>今日利润</b> = 今天赚了多少 = 收入 − 成本。<br><br>
     两者经常不一致，最常见的是：<br>
     · 你<b>今天买了一大堆面粉</b>（现金变少），但面粉还没用完，<b>不算今天的成本</b>——所以利润看着是正的，现金却在减少。<br>
     · 反过来，你<b>用囤的便宜面粉</b>烤面包卖，成本低、利润高，但现金没怎么动。<br><br>
     一句话：<b>利润是"这单赚没赚"，现金是"兜里还有没有"</b>。现金见底就发不出工资，跟利润高低是两码事。`
  );
  $('infoClose').onclick = () => { $('infoPopup').classList.remove('open'); };
  $('infoPopup').addEventListener('click', (e) => { if (e.target === $('infoPopup')) $('infoPopup').classList.remove('open'); });
  // 利润解释（点击「日利润」或 ? 按钮）
  if ($('btnInfoProfit')) $('btnInfoProfit').onclick = explainProfit;
  if ($('sProfit')) $('sProfit').onclick = explainProfit;

  // 尾声贸易台：汇率 / 关税
  $('fxRange').oninput = (e) => {
    $('fxLab').textContent = (+e.target.value).toFixed(1);
    sendCmd({ type: 'setFx', fx: Number(e.target.value) });
  };
  $('tariffRange').oninput = (e) => {
    $('tariffLab').textContent = (Number(e.target.value) * 100).toFixed(0) + '%';
    sendCmd({ type: 'setTariff', tariff: Number(e.target.value) });
  };

  // 指令6：多国贸易 —— 出口 / 进口 / 海外建厂
  $('btnExport').onclick = () => sendCmd({ type: 'exportGoods', country: $('wCountry').value, good: $('wGood').value, qty: Number($('wQty').value) || 10 });
  $('btnImport').onclick = () => sendCmd({ type: 'importGoods', country: $('wCountry').value, good: $('wGood').value, qty: Number($('wQty').value) || 10 });
  $('btnBuildFactory').onclick = () => sendCmd({ type: 'buildForeignFactory', country: $('wCountry').value });

  // 指令7：政策实验台 —— 各旋钮实时生效（oninput → setPolicy）
  const setPol = (patch) => sendCmd({ type: 'setPolicy', patch });
  $('polTariff').oninput = (e) => { $('polTariffV').textContent = (Number(e.target.value) * 100).toFixed(0) + '%'; setPol({ tariffPct: Number(e.target.value) }); };
  $('polSpecific').oninput = (e) => setPol({ specificTariff: Number(e.target.value) || 0 });
  $('polQuota').oninput = (e) => setPol({ quota: Number(e.target.value) || 0 });
  $('polExportSub').oninput = (e) => setPol({ exportSubsidy: Number(e.target.value) || 0 });
  $('polNtb').oninput = (e) => setPol({ ntbCost: Number(e.target.value) || 0 });
  $('polAgreement').onchange = (e) => setPol({ agreement: e.target.value });
  $('polAnti').onchange = (e) => setPol({ antiDumping: e.target.checked });
  $('polRate').oninput = (e) => { $('polRateV').textContent = (Number(e.target.value) * 100).toFixed(1) + '%'; setPol({ interestRate: Number(e.target.value) }); };
  $('polReserve').oninput = (e) => { $('polReserveV').textContent = (Number(e.target.value) * 100).toFixed(0) + '%'; setPol({ reserveRatio: Number(e.target.value) }); };
  $('polFiscal').oninput = (e) => setPol({ fiscalSpend: Number(e.target.value) || 0 });
  $('polIndSub').oninput = (e) => setPol({ industrialSubsidy: Number(e.target.value) || 0 });
  $('polTaylor').onchange = (e) => setPol({ taylorRule: e.target.checked });
  $('polGood').onchange = () => { policyGood = $('polGood').value; render(); };
  $('polViews').querySelectorAll('button').forEach(b => {
    b.onclick = () => { policyView = b.dataset.view; render(); };
  });
  $('btnResetPolicy').onclick = () => setPol({
    tariffPct: 0, specificTariff: 0, quota: 0, exportSubsidy: 0, ntbCost: 0,
    agreement: 'none', antiDumping: false, interestRate: 0.003, reserveRatio: 0.10,
    fiscalSpend: 0, industrialSubsidy: 0, taylorRule: false,
  });

  // 空格 = 下一天
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target.tagName !== 'INPUT') {
      e.preventDefault();
      if (!cardVisible()) stepOnce();
    } else if (e.code === 'Space' || e.code === 'Enter') {
      if (cardVisible() && e.target.tagName !== 'INPUT') { e.preventDefault(); $('ovBtn').click(); }
    }
  });

  /* ---------- 存档系统 ---------- */
  function serializeGame() {
    return {
      engine: engine.serialize(),
      story: story.serialize(),
      demandPoints: demandPoints.slice(),
    };
  }

  function loadGame(data) {
    stopAuto();
    try {
      engine = GP.Engine.deserialize(data.engine);
      story = GP.Story.deserialize(engine, data.story);
      demandPoints = data.demandPoints ? data.demandPoints.slice() : [];
      guideShown = false;
      $('overlay').style.display = 'none';
      applyChapterGating();
      toast('存档已读取');
      render();
      showCard();
    } catch (e) {
      toast('读取失败：' + e.message, false);
    }
  }

  function refreshSaveSlots() {
    var html = '';
    for (var i = 0; i < GP.SaveSystem.MAX_SLOTS; i++) {
      var save = GP.SaveSystem.getSave(i);
      if (save) {
        var s = save.data.engine ? save.data.engine : null;
        var st = save.data.story ? save.data.story : null;
        var dayInfo = s && s.day !== undefined ? '第 ' + s.day + ' 天' : '';
        var chInfo = '';
        if (st && st.idx !== undefined && GP.CHAPTERS && st.idx < GP.CHAPTERS.length) {
          chInfo = GP.CHAPTERS[st.idx].title;
        }
        var cashInfo = s && s.firms && s.firms[0] ? '现金 ' + Number(s.firms[0].cash).toLocaleString('zh-CN', { maximumFractionDigits: 0 }) : '';
        var meta = GP.SaveSystem.formatTime(save.timestamp)
          + (dayInfo ? ' &middot; ' + dayInfo : '')
          + (chInfo ? ' &middot; ' + chInfo : '')
          + (cashInfo ? ' &middot; ' + cashInfo : '');
        html += '<div class="save-slot">' +
          '<div class="slot-num">' + (i + 1) + '</div>' +
          '<div class="slot-info">' +
            '<div class="slot-name">' + save.name + '</div>' +
            '<div class="slot-meta">' + meta + '</div>' +
          '</div>' +
          '<div class="slot-actions">' +
            '<input type="text" placeholder="新名称">' +
            '<button class="btn-sm primary" data-save="' + i + '">保存</button>' +
            '<button class="btn-sm" data-load="' + i + '">读取</button>' +
            '<button class="btn-sm" data-del="' + i + '" style="color:var(--up)">删除</button>' +
          '</div>' +
        '</div>';
      } else {
        html += '<div class="save-slot">' +
          '<div class="slot-num">' + (i + 1) + '</div>' +
          '<div class="slot-info"><span class="slot-empty">空槽位</span></div>' +
          '<div class="slot-actions">' +
            '<input type="text" placeholder="存档名称">' +
            '<button class="btn-sm primary" data-save="' + i + '">保存</button>' +
          '</div>' +
        '</div>';
      }
    }
    $('saveSlots').innerHTML = html;
  }

  $('saveBar').onclick = function () {
    var content = $('saveContent');
    var toggle = $('saveToggle');
    if (content.classList.contains('open')) {
      content.classList.remove('open');
      toggle.textContent = '展开 \u25bc';
    } else {
      content.classList.add('open');
      toggle.textContent = '收起 \u25b2';
      refreshSaveSlots();
    }
  };

  $('saveSlots').addEventListener('click', function (e) {
    var t = e.target;
    if (t.tagName !== 'BUTTON') return;
    if (t.dataset.save !== undefined) {
      var slot = Number(t.dataset.save);
      var input = t.parentElement.querySelector('input[type=text]');
      var name = input && input.value.trim() ? input.value.trim() : null;
      if (GP.SaveSystem.save(slot, name, serializeGame())) {
        toast('已保存到槽位 ' + (slot + 1));
        refreshSaveSlots();
      } else { toast('保存失败', false); }
    } else if (t.dataset.load !== undefined) {
      var slot = Number(t.dataset.load);
      var save = GP.SaveSystem.getSave(slot);
      if (save) { loadGame(save.data); refreshSaveSlots(); }
      else { toast('该槽位无存档', false); }
    } else if (t.dataset.del !== undefined) {
      var slot = Number(t.dataset.del);
      GP.SaveSystem.deleteSave(slot);
      toast('存档已删除');
      refreshSaveSlots();
    }
  });

  refreshSaveSlots();

  /* ---------- 启动 ---------- */
  applyChapterGating();
  render();
  showCard(); // 第 1 章 intro

  // 暴露给无头测试/调试（指令3 冒烟测试确定性驱动用）
  /* 暴露给无头测试/调试 + 外部编排（需要重排章节后刷新门控与弹层） */
  try {
    window.__gp = window.__gp || {};
    window.__gp.getEngine = () => engine;
    window.__gp.render = render;
    window.__gp.getStory = () => story;
    window.__gp.gating = applyChapterGating;   // 章节门控：按当前章节开关面板
    window.__gp.showCard = showCard;           // 弹层：显示队首剧情卡
  } catch (_) {}

  // 三档切换：新手村自动存档/恢复（切档时保存，回来可继续）
  window.__storyAutosave = function () {
    try {
      localStorage.setItem('gp_story_autosave', JSON.stringify(serializeGame()));
      localStorage.setItem('gp_last_mode', 'story');
    } catch (e) { /* 忽略 */ }
  };
  window.__storyRestore = function () {
    try {
      const d = JSON.parse(localStorage.getItem('gp_story_autosave') || 'null');
      if (d && d.engine) loadGame(d);
    } catch (e) { /* 忽略 */ }
  };
})();
