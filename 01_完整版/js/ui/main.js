/* ============================================================
 * main.js — UI 控制器
 *
 * 纪律：UI 不算任何经济数字，只做两件事——
 *   1. 读引擎每日快照（engine.snapshot()）渲染
 *   2. 把玩家操作翻译成指令（engine.command()）发给引擎
 * 表格里出现的百分比等只是快照数据的展示换算。
 * ============================================================ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  /* 模块可插拔：收支账户 / 政策工具两块已从页面移除，对应 DOM 可能不存在。
     所有对它们的赋值与事件绑定统一走这两个安全包装，删模块不再牵连渲染。 */
  const setTxt = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  const onEvt = (id, ev, fn) => { const e = $(id); if (e) { e[ev] = fn; } return e; };
  const fmt = (n) => Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  const fmt2 = (n) => Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 2 });

  // 自由沙盘：玩家默认「手动销售」——点下一天不自动卖货，售卖/出口由玩家自己决定
  let engine = new GP.Engine({ seed: 42, playerSalesMode: 'manual' });
  let autoTimer = null;
  let gameOverShown = false;
  let policyGood = 'bread';  // 政策实验台：当前分析的商品
  let policyView = 'observer';  // 政策实验台：四视角（observer/firm/gov/cb）
  let profitHist = [];        // 逐日利润快照（点「日利润」解释用）
  let lastProfitDay = -1;

  /* ---------- 渲染 ---------- */
  function render() {
    const s = engine.snapshot();
    const me = s.firms[0];

    // 头部
    $('dayNum').textContent = s.day;
    $('seedNum').textContent = s.seed;

    // 宏观 chips
    $('cPI').textContent = s.market.priceIndex;
    $('cAvg').textContent = fmt2(s.market.avgPrice);
    $('cDemand').textContent = s.market.demand;
    $('cSold').textContent = s.market.sold;
    $('cFlour').textContent = fmt2(s.market.flourPrice);
    $('cGdp').textContent = fmt(s.macro.gdp);

    // 我的企业
    $('sCash').textContent = fmt(me.cash);
    $('sProfit').textContent = (me.profit > 0 ? '+' : '') + fmt(me.profit);
    $('sProfit').className = 'v ' + (me.profit > 0 ? 'up' : me.profit < 0 ? 'down' : '');
    recordProfit(s, me);
    $('sWorkers').textContent = me.workers;
    $('sSales').textContent = me.sales;
    $('sFlour').textContent = me.flour;
    // 面粉库存预警（自由沙盘也要提示，与新手村口径一致）
    const fw = $('flourWarn');
    if (fw) {
      if (me.workers > 0 && me.flour === 0) {
        fw.style.display = 'block';
        fw.innerHTML = '⚠ 面粉用完了！烤不出面包 → 今天没有收入。点「买面粉」补货就能继续赚钱。';
      } else if (me.workers > 0 && me.flour > 0 && me.flour < me.workers * 12) {
        fw.style.display = 'block';
        fw.innerHTML = `⚠ 面粉只剩 ${me.flour} 个，不够明天 ${me.workers} 个工人烤（需要 ${me.workers * 12} 个）——今天就补货，否则明天断粮、白付一天工资。`;
      } else {
        fw.style.display = 'none';
      }
    }
    $('sBread').textContent = me.bread;
    $('firmState').textContent = me.alive
      ? (engine.playerAuto ? '（托管中）' : '')
      : '⚠ 已破产';
    $('flourPriceLab').textContent = '@' + fmt2(s.market.flourPrice) + '/个';

    // 转化链提示：只留随回合变化的数字；不变的规则说明收进「销售」问号，不常驻占地方
    const convTip = $('convTip');
    if (convTip) {
      const made = me.madeToday != null ? me.madeToday : 0;
      convTip.innerHTML = `转化：面粉库存 →（工人×12/天）→ 今日烤出 <b>${made}</b> → 面包库存（1 面粉烤 1 面包）。`;
    }
    // 销售模式按钮状态 + 售卖按钮显隐
    const smRow = $('salesModeRow');
    if (smRow) {
      const manual = me.salesMode === 'manual';
      $('btnSalesAuto').classList.toggle('primary', !manual);
      $('btnSalesManual').classList.toggle('primary', manual);
      $('btnSellDomestic').hidden = !manual;
      $('btnSellPastry').hidden = !manual || me.pastry <= 0;
      const hint = $('salesModeHint');
      if (hint) hint.textContent = manual
        ? '手动模式：烤出的面包全部进库存，卖国内还是出口由你决定——点「下一天」不会替你卖货。清库存点「卖面包」，出口走「② 国际收支 → 运输」。'
        : '自动模式：每天结束引擎自动卖光，当天卖不掉的才进库存（默认不推荐，适合托管/挂机）。';
    }

    // 玩家操作区可用性
    const ops = $('playerOps').querySelectorAll('button, input');
    ops.forEach(el => { el.disabled = !me.alive || engine.playerAuto; });
    $('priceRange').disabled = $('priceInput').disabled = !me.alive || engine.playerAuto;

    // 市场表
    const totalSold = s.firms.reduce((t, f) => t + f.sales, 0) || 1;
    $('firmRows').innerHTML = s.firms.map(f => {
      const share = Math.round(f.sales / totalSold * 100);
      const cls = f.isPlayer ? 'me' : '';
      const dead = f.alive ? '' : 'dead';
      return `<tr class="${cls} ${dead}">
        <td>${f.name}${f.alive ? '' : ' †'}</td>
        <td>${fmt2(f.price)}</td>
        <td>${f.sales}</td>
        <td>${fmt(f.revenue)}</td>
        <td class="${f.profit > 0 ? 'num-up' : f.profit < 0 ? 'num-down' : ''}">${fmt(f.profit)}</td>
        <td>${f.workers}</td><td>${f.flour}</td><td>${f.bread}</td>
        <td>${fmt(f.cash)}</td><td>${share}%</td>
      </tr>`;
    }).join('');

    // 账本总览
    const rows = [
      ['居民部门', s.accounts.household],
      ['面粉厂', s.accounts.flourMill],
      ...s.firms.map(f => [f.name, s.accounts.firmCash[f.id]]),
    ];
    $('ledgerRows').innerHTML =
      rows.map(([n, v]) => `<div class="ledger-row"><span>${n}</span><span>${fmt(v)}</span></div>`).join('') +
      `<div class="ledger-row total"><span>货币总量 M</span><span>${fmt(s.macro.M)}</span></div>`;
    $('mTotal').textContent = fmt(s.macro.M);
    const badge = $('conservBadge');
    badge.textContent = s.macro.conserved ? '守恒 ✓' : '守恒 ✗ 不变式被破坏！';
    badge.className = 'badge ' + (s.macro.conserved ? 'ok' : 'bad');

    // 银行面板（货币创造/消灭的源头）
    const bankMoodText = { normal: '正常', cautious: '谨慎', panic: '恐慌' };
    const bankMoodCls = { normal: 'ok', cautious: 'warn', panic: 'bad' };
    $('bankLoans').textContent = fmt(s.bank.totalLoans);
    $('bankNpl').textContent = fmt(s.bank.npl);
    const bm = $('bankMood');
    bm.textContent = '银行情绪：' + (bankMoodText[s.bank.mood] || s.bank.mood);
    bm.className = 'badge ' + (bankMoodCls[s.bank.mood] || '');
    // 各企业贷款余额
    $('loanRows').innerHTML = s.firms.map(f =>
      `<div class="ledger-row"><span>${f.name}</span><span${f.loan > 0 ? ' style="color:#b45309"' : ''}>贷款 ${fmt(f.loan)}</span></div>`
    ).join('') || '';

    // 国际贸易（收支账户模块已移除，这些 stat 可能不存在 → 安全赋值）
    setTxt('tExport', s.trade.exportQ);
    setTxt('tImport', s.trade.importQ);
    setTxt('tNet', fmt(s.trade.netExport));
    const tNet = $('tNet'); if (tNet) tNet.className = 'v ' + (s.trade.netExport > 0 ? 'up' : s.trade.netExport < 0 ? 'down' : '');
    setTxt('tImpPrice', fmt2(s.trade.importPrice));
    setTxt('tForeign', fmt(s.trade.foreignNet));
    setTxt('tGov', fmt(s.accounts.gov));
    setTxt('fxLab', (+s.trade.fx).toFixed(1));
    const fxRegTxt = { floating: '浮动', fixed: '固定(钉住 ' + (+s.trade.fxPeg).toFixed(1) + ')' };
    // 贸易制度：'fta' 已并入政策协定字段（policy.agreement），此处仅 open/sanction
    const tradeTxt = { open: '开放', fta: '自贸协定', sanction: '制裁禁运' };
    setTxt('tFxRegime', fxRegTxt[s.trade.fxRegime] || s.trade.fxRegime);
    setTxt('tTradeRegime', tradeTxt[s.trade.regime] || s.trade.regime);
    // 贸易协定唯一字段（政策工具箱）：④国际收支页只读联动展示
    const ab = $('agreementBadge');
    if (ab) {
      const agrTxt = { none: '无协定', fta: '自贸协定 ✓（进口免税）', union: '关税同盟（共同对外关税）' };
      ab.textContent = agrTxt[(s.policy && s.policy.agreement) || 'none'] || '无协定';
      if (s.policy && s.policy.agreement === 'fta') ab.style.color = 'var(--ok)';
      else if (s.policy && s.policy.agreement === 'union') ab.style.color = 'var(--gold)';
      else ab.style.color = 'var(--muted)';
    }
    // 下拉框与引擎状态同步（玩家改过则保持玩家值）
    const syncVal = (id, v) => { const e = $(id); if (e && document.activeElement !== e) e.value = v; };
    syncVal('fxRegime', s.trade.fxRegime);
    syncVal('tradeRegime', s.trade.regime);
    syncVal('fxRange', s.trade.fx);   /* 滑块与快照同步（玩家改过则保持玩家值）*/

    // 今日流水
    $('flow').innerHTML = engine.ledger.todayEntries().slice(-15).reverse().map(e =>
      `<div class="ledger-row" style="border:none;padding:3px 0">
        <span style="color:var(--muted)">${e.from} → ${e.to}</span>
        <span>${fmt2(e.amount)} <span style="color:#9ca3af">${e.reason}</span></span>
      </div>`).join('') || '<div style="color:var(--muted)">暂无流水</div>';

    // 事件流（最新在上）
    $('events').innerHTML = s.events.slice().reverse().slice(0, 50).map(e => {
      const txt = e.type === 'causal' ? (e.trigger || '') : (e.msg || '');
      return `<div class="ev ${e.type}"><span class="d">D${e.day}</span>${esc(txt)}</div>`;
    }).join('')
      || '<div class="ev"><span class="d">D0</span>世界已创建。点击「下一天」开始经营。</div>';

    // 指令1-4 同步：宏观阶段/乘数、影响力、因果链、产业链
    renderMacro(s);
    renderCausal(s);
    renderChain(s);
    renderStores(s);
    renderWorld(s); // 指令6：多国贸易世界
    renderPolicy(s); // 指令7：政策实验台
    renderFinance(s); // 指令8：资本市场
    renderCrisis(s); // 指令8：系统性危机与跨国传染

    // 曲线
    drawChart($('chartPI'), engine.history.map(h => h.priceIndex), '#4f46e5', hh => hh.toFixed(1));
    drawChart($('chartCash'), engine.history.map(h => h.playerCash), '#059669', v => fmt(v));
    drawChart($('chartM'), engine.history.map(h => h.M), '#d97706', v => fmt(v)); // 货币总量 M
    drawChart($('chartNX'), engine.history.map(h => h.netExport || 0), '#2563eb', v => fmt(v)); // 净出口

    // 破产弹窗
    if (!me.alive && !gameOverShown) {
      gameOverShown = true;
      stopAuto();
      $('overlayText').textContent =
        `经营了 ${me.age} 天。教训：现金低于每日工资开支时就会欠薪，连续 3 天发不出工资即倒闭。` +
        `这次积累了 ${fmt(engine.history.length)} 天经验，换个定价策略再试一次？`;
      $('overlay').style.display = 'flex';
    }
  }

  /* ---------- 折线图（纯展示） ---------- */
  function drawChart(canvas, data, color, fmtFn) {
    if (!canvas) return;            /* 图表所属模块可能已被移除（如收支账户的净出口图） */
    const ctx = canvas.getContext('2d');
    const W = canvas.width = canvas.clientWidth || 640;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    if (!data.length) return;
    const pad = { l: 6, r: 52, t: 8, b: 8 };
    let lo = Math.min(...data), hi = Math.max(...data);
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

  /* ---------- 指令1-4 同步自新手村：宏观阶段/乘数、影响力、因果链、产业链 ---------- */
  function esc(t) {
    return String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function renderMacro(s) {
    const m = s.macro;
    const badge = $('macroPhaseBadge');
    if (badge) { badge.textContent = m.phaseLabel; badge.className = 'badge ' + m.phase; }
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
  let moneyHintShown = false;
  function renderCausal(s) {
    const box = $('causalList');
    if (!box) return;
    const list = (s.events || []).filter(ev => ev.type === 'causal').slice(-6).reverse();
    if (!list.length) {
      box.innerHTML = '<div class="causal-empty">你向银行借钱、招人后，这里会记录「你的操作 → 整条街的反应 → 你的处境」。</div>';
      return;
    }
    box.innerHTML = list.map(causalCardHTML).join('');
    if (!moneyHintShown) {
      const top = list[0];
      if (top && top.trigger && top.trigger.includes('你') && /过热/.test(top.response)) {
        moneyHintShown = true;
        toast('💡 你借的钱，银行其实凭空“造”了出来——街上钱变多 → 物价涨 → 你的面粉、工资成本也跟着涨。借钱容易的代价，是通胀悄悄爬上来。', true);
      }
    }
  }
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
    const facDefs = [['mill', 'facMill', 'btnBuildMill'], ['farm', 'facFarm', 'btnBuildFarm'], ['pastry', 'facPastry', 'btnBuildPastry']];
    const costs = { mill: 3000, farm: 4000, pastry: 3000 };
    for (const [k, stId, btnId] of facDefs) {
      const on = !!fac[k];
      const st = $(stId); st.textContent = on ? '已建 ✓' : '未建'; st.className = 'fs' + (on ? ' on' : '');
      const btn = $(btnId);
      if (btn) { btn.disabled = on; btn.hidden = on; if (!on) btn.textContent = '建' + ({ mill: '磨坊', farm: '麦田', pastry: '糕点线' }[k]) + ' ¥' + costs[k]; }
    }
    $('millActions').hidden = !fac.mill;
    $('pastryActions').hidden = !fac.pastry;
    // 糕点线耗面包提示：让玩家一眼看到「做 20 糕点要吃掉多少面包库存」
    const pbi = $('pastryBreadInfo');
    if (pbi) {
      const bd = (s.firms.find(f => f.isPlayer) || {}).bread || 0;
      pbi.textContent = `面包库存 ${bd}${bd >= 20 ? '，够做 20' : bd > 0 ? '，不够做 20' : '，没面包做不了'}`;
      pbi.style.color = bd >= 20 ? 'var(--ok)' : 'var(--red)';
    }
  }
  /* 指令5：门店经营（多门店 + 中央厨房规模经济） */
  function renderStores(s) {
    const p = s.firms.find(f => f.isPlayer) || {};
    $('storeCount').textContent = p.stores;
    $('kitchenStatus').textContent = p.centralKitchen ? '已建 ✓' : '未建';
    $('kitchenStatus').style.color = p.centralKitchen ? 'var(--ok)' : 'var(--muted)';
    $('perStoreFixed').textContent = '¥' + (p.perStoreFixed ? p.perStoreFixed().toFixed(0) : '0') + '/天';
    $('buildingCount').textContent = p.storesBuilding || 0;
    $('storeTip').textContent = p.storesBuilding > 0
      ? `有 ${p.storesBuilding} 家店建设中，开业前只烧固定成本。`
      : (p.centralKitchen ? '中央厨房已启用：固定成本随门店数摊薄。' : '想压低单店成本？开到 2 家店以上再建中央厨房。');
    const btnStore = $('btnOpenStore');
    if (btnStore) btnStore.disabled = !p.alive;
    const btnKitchen = $('btnCentralKitchen');
    if (btnKitchen) {
      btnKitchen.disabled = p.centralKitchen || p.stores < 2 || !p.alive;
      btnKitchen.hidden = p.centralKitchen;
    }
  }

  /* 指令6：多国贸易世界面板（国家概览 / 六环在途 / BOP 三账户） */
  function renderWorld(s) {
    const w = s.world; if (!w) return;
    const GOOD = GP.WORLD_GOOD_LABEL || { wheat: '小麦', flour: '面粉', bread: '面包', pastry: '糕点' };
    const selC = $('wCountry');
    if (selC && selC.options.length === 0) {
      w.countries.forEach(c => { const o = document.createElement('option'); o.value = c.id; o.textContent = c.flag + ' ' + c.name; selC.appendChild(o); });
    }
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
        ${sh ? `<div class="wc-share" data-my="${sh.my}" data-home="${sh.home}" title="我方企业累计出口值 ¥${fmt(sh.exportValue)} ÷ 该国累计需求 ¥${fmt(sh.demand)}">市场势力 · 我 <b>${sh.my}%</b> · 本 <b>${sh.home}%</b></div>` : ''}
      </div>`;
    }).join('');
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
    const blocked = engine._noTrade ? engine._noTrade() : false;
    // 下单已收敛到「运输」子页签（可选手动方式）；本页仅保留海外建厂
    const bf = $('btnBuildFactory'); if (bf) bf.disabled = blocked;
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
    const dia = $('polDiagram');
    /* 福利图改走 tariff-teach.js：与分步教学模块同源同款（双模式零断层、样式同源）。
       教学进行中 dia.id 被摘掉 → $('polDiagram') 为 null → 自动让位给分步绘制的图形。
       初始层级可被外层路由临时指定（调研测试版要求「关税=0 时图形空白」，只画供需曲线+世界价线，
       与答辩演示页一致）；不设该全局变量时行为与本行原样完全一致（stage 7）。 */
    const initStage = (window.GP_TARIFF_INIT_STAGE != null && typeof window.GP_TARIFF_INIT_STAGE === 'number')
      ? window.GP_TARIFF_INIT_STAGE : null;
    if (dia) dia.innerHTML = GP.TariffTeach
      ? GP.TariffTeach.svg(wf, initStage == null ? undefined : { stage: initStage })
      : GP.welfareDiagram(wf);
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
    // B1 福利实时快照（固定在面包，政策工具页即看即得；福利图子页签可换商品深挖）
    const lw = $('polLiveWelfare');
    if (lw) {
      try {
        const ftB = engine.world.freeTradeUnitPrice('bread');
        const wfB = engine.policy.welfare(ftB.price, 'bread');
        lw.innerHTML = `
          <div><span>世界价 Pw</span><b>¥${wfB.Pw}</b></div>
          <div><span>国内价 Pd</span><b>¥${wfB.Pd}</b></div>
          <div><span>消费者剩余</span><b>${wfB.CS}</b></div>
          <div><span>生产者剩余</span><b>${wfB.PS}</b></div>
          <div><span>政府收入</span><b>${wfB.govRev}</b></div>
          <div><span>无谓损失</span><b class="down">${wfB.dwl}</b></div>
          <div style="grid-column:1/-1;font-size:11px;color:var(--muted)">← 每调一个旋钮，这里立即变化：谁受益、谁受损一目了然。想换商品/看图解 → 切「福利图」。</div>`;
      } catch (_) { lw.innerHTML = '<div style="color:var(--muted)">福利计算中…</div>'; }
    }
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

  /* ---------- 操作 ---------- */
  function toast(msg, ok) {
    const t = $('toast');
    t.textContent = msg;
    t.style.background = ok === false ? '#b91c1c' : '#1f2937';
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), 2200);
  }
  /* ---------- 信息弹窗 + 利润解释（点击「日利润」或 ? 按钮） ---------- */
  function openInfo(title, bodyHtml) {
    const t = $('infoTitle'), b = $('infoBody'), p = $('infoPopup');
    if (t) t.textContent = title;
    if (b) b.innerHTML = bodyHtml;
    if (p) p.classList.add('open');
  }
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
    const sel = $('mnaTarget');
    if (sel) {
      const targets = s.firms.filter(f => !f.isPlayer && f.alive && !((fin[f.id] || {}).acquired));
      const want = targets.map(f => f.id).join(',');
      if (sel.dataset.cache !== want) {
        sel.dataset.cache = want;
        sel.innerHTML = '<option value="">— 选择 —</option>' + targets.map(f => `<option value="${f.id}">${f.name}</option>`).join('');
      }
    }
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

  /* 浏览器端：把引擎逐日快照导出为 CSV 并触发下载 */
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

  /* 指令8：蒙特卡洛对照运行（多种子批量跑，叠加货币 M 曲线 + 分布统计） */
  function runMontecarlo() {
    const SEEDS = [1, 7, 42, 99, 2026, 313, 777, 8888];
    const DAYS = 90;
    const series = [];
    let finalMs = [];
    for (const seed of SEEDS) {
      const e = new GP.Engine({ seed });
      const ms = [];
      for (let d = 0; d < DAYS; d++) { e.step(); ms.push(e.snapshot().macro.M); }
      series.push({ seed, ms });
      finalMs.push(ms[ms.length - 1]);
    }
    finalMs.sort((a, b) => a - b);
    const avg = finalMs.reduce((a, b) => a + b, 0) / finalMs.length;
    const lo = finalMs[0], hi = finalMs[finalMs.length - 1];
    const mc = $('mcStat');
    if (mc) mc.textContent = `终值 M：均 ${fmt(avg)} · 区间 [${fmt(lo)}, ${fmt(hi)}]`;
    drawMC($('chartMC'), series);
  }
  function drawMC(canvas, series) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width = canvas.clientWidth || 640;
    const H = canvas.height || 120;
    ctx.clearRect(0, 0, W, H);
    if (!series.length) return;
    let lo = Infinity, hi = -Infinity;
    series.forEach(s => s.ms.forEach(v => { lo = Math.min(lo, v); hi = Math.max(hi, v); }));
    if (lo === hi) { lo -= 1; hi += 1; }
    const span = hi - lo; lo -= span * 0.08; hi += span * 0.08;
    const x = (i, n) => 6 + (W - 12) * (n === 1 ? 0.5 : i / (n - 1));
    const y = (v) => 8 + (H - 16) * (1 - (v - lo) / (hi - lo));
    const cols = ['#4f46e5', '#0891b2', '#059669', '#d97706', '#dc2626', '#7c3aed', '#db2777', '#65a30d'];
    series.forEach((s, idx) => {
      ctx.beginPath();
      s.ms.forEach((v, i) => i ? ctx.lineTo(x(i, s.ms.length), y(v)) : ctx.moveTo(x(0, s.ms.length), y(v)));
      ctx.strokeStyle = cols[idx % cols.length]; ctx.lineWidth = 1.3; ctx.globalAlpha = 0.85; ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }

  function sendCmd(cmd) {
    const r = engine.command('p', cmd);
    toast(r.msg, r.ok);
    render();
  }
  function stepOnce() { engine.step(); render(); }

  function stopAuto() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; $('btnAuto').textContent = '自动运行'; }
  }
  function toggleAuto() {
    if (autoTimer) { stopAuto(); return; }
    if (!engine.player.alive) return;
    $('btnAuto').textContent = '⏸ 暂停';
    autoTimer = setInterval(() => {
      if (!engine.player.alive && !engine.playerAuto) { stopAuto(); return; }
      stepOnce();
    }, Number($('speed').value));
  }

  /* ---------- 事件绑定 ---------- */
  $('btnStep').onclick = stepOnce;
  $('btnAuto').onclick = toggleAuto;
  $('speed').onchange = () => { if (autoTimer) { stopAuto(); toggleAuto(); } };
  $('btnReset').onclick = () => {
    stopAuto(); gameOverShown = false;
    const seed = Number($('seedInput').value) || 42;
    engine = new GP.Engine({ seed, playerSalesMode: 'manual' });
    $('chkAuto').checked = false;
    $('overlay').style.display = 'none';
    toast(`世界已重置（种子 ${seed}）`);
    render();
  };
  $('chkAuto').onchange = (e) => {
    engine.playerAuto = e.target.checked;
    toast(engine.playerAuto ? '已托管：你的企业交给跟随型 AI 经营' : '已收回经营权');
    render();
  };

  // 教师工具：强制切换宏观相位（演示衰退/萧条等难触发的状态）
  const teacherPhaseSel = $('teacherPhase');
  if (teacherPhaseSel) {
    teacherPhaseSel.onchange = () => {
      const phase = teacherPhaseSel.value;
      if (!phase) return;
      const r = engine.macro.forcePhase(phase);
      toast(r.ok ? r.msg : r.msg);
      teacherPhaseSel.value = ''; // 复位，便于下次再选
      render();
    };
  }

  // 定价
  const syncPrice = (v) => {
    v = Math.min(30, Math.max(6, Number(v) || 10));
    $('priceRange').value = v; $('priceInput').value = v;
  };
  $('priceRange').oninput = (e) => { $('priceInput').value = e.target.value; };
  $('priceInput').oninput = (e) => { if (e.target.value) $('priceRange').value = e.target.value; };
  $('btnPrice').onclick = () => {
    sendCmd({ type: 'setPrice', price: Number($('priceInput').value) });
    syncPrice($('priceInput').value);
  };

  // 买面粉
  document.querySelectorAll('[data-flour]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'buyFlour', qty: Number(b.dataset.flour) });
  });
  $('btnFlourCustom').onclick = () => sendCmd({ type: 'buyFlour', qty: Number($('flourQty').value) });

  // 利润解释（点击「日利润」或 ? 按钮）
  const bpBtn = $('btnInfoProfit'), spBtn = $('sProfit');
  if (bpBtn) bpBtn.onclick = explainProfit;
  if (spBtn) spBtn.onclick = explainProfit;
  const icBtn = $('infoClose'), ipPop = $('infoPopup');
  if (icBtn) icBtn.onclick = () => { if (ipPop) ipPop.classList.remove('open'); };
  if (ipPop) ipPop.addEventListener('click', (e) => { if (e.target === ipPop) ipPop.classList.remove('open'); });

  // 用工
  document.querySelectorAll('[data-hire]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'hire', qty: Number(b.dataset.hire) });
  });
  document.querySelectorAll('[data-fire]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'fire', qty: Number(b.dataset.fire) });
  });

  // 借贷
  document.querySelectorAll('[data-borrow]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'borrow', qty: Number(b.dataset.borrow) });
  });
  $('btnRepay').onclick = () => sendCmd({ type: 'repay', qty: Number($('repayQty').value || 1000) });

  // 汇率（政府政策旋钮；关税已收敛到政策工具箱 #polTariff 唯一入口）
  $('fxRange').oninput = (e) => {
    $('fxLab').textContent = (+e.target.value).toFixed(1);
    sendCmd({ type: 'setFx', fx: Number(e.target.value) });
  };

  // 汇率制度 / 贸易制度（政府政策旋钮；'fta' 已并入政策协定字段）
  $('fxRegime').onchange = (e) => {
    sendCmd({ type: 'setFxRegime', regime: e.target.value });
  };
  $('tradeRegime').onchange = (e) => {
    sendCmd({ type: 'setRegime', regime: e.target.value });
  };

  // 产业链：自建上游 / 精加工（指令4）
  document.querySelectorAll('[data-build]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'buildFacility', facility: b.dataset.build });
  });
  document.querySelectorAll('[data-millflour]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'millFlour', qty: Number(b.dataset.millflour) });
  });
  document.querySelectorAll('[data-pastry]').forEach(b => {
    b.onclick = () => sendCmd({ type: 'makePastry', qty: Number(b.dataset.pastry) });
  });
  // 门店经营：开新店 / 中央厨房（指令5）
  $('btnOpenStore').onclick = () => sendCmd({ type: 'openStore' });
  $('btnCentralKitchen').onclick = () => sendCmd({ type: 'openCentralKitchen' });

  // 销售模式（自动/手动）+ 手动售卖（卖国内清库存；出口走「② 国际收支 → 运输」）
  $('btnSalesAuto').onclick = () => sendCmd({ type: 'setSalesMode', mode: 'auto' });
  $('btnSalesManual').onclick = () => sendCmd({ type: 'setSalesMode', mode: 'manual' });
  $('btnSellDomestic').onclick = () => sendCmd({ type: 'sellDomestic', good: 'bread' });
  $('btnSellPastry').onclick = () => sendCmd({ type: 'sellDomestic', good: 'pastry' });

  // 指令6：多国贸易 —— 出口 / 进口 / 海外建厂
  // A3：下单已收敛到「运输」子页签确认发货区（transport.js shipAction），世界面板不再有 btnExport/btnImport；
  // 加空守卫避免老 DOM 缺失时整个控制器崩溃（回归：游戏.html 需 4 tab 可正常初始化）。
  const bExport = $('btnExport'); if (bExport) bExport.onclick = () => sendCmd({ type: 'exportGoods', country: $('wCountry').value, good: $('wGood').value, qty: Number($('wQty').value) || 10 });
  const bImport = $('btnImport'); if (bImport) bImport.onclick = () => sendCmd({ type: 'importGoods', country: $('wCountry').value, good: $('wGood').value, qty: Number($('wQty').value) || 10 });
  const bFactory = $('btnBuildFactory'); if (bFactory) bFactory.onclick = () => sendCmd({ type: 'buildForeignFactory', country: $('wCountry').value });

  // 指令7：政策实验台 —— 各旋钮实时生效（oninput → setPolicy）
  const setPol = (patch) => sendCmd({ type: 'setPolicy', patch });
  /* 政策工具页已移除：配额/补贴/壁垒/协定/反倾销没有 UI 入口了，
     这里全部走 onEvt —— DOM 不存在就静默跳过，不影响其余旋钮。 */
  onEvt('polTariff', 'oninput', (e) => { setTxt('polTariffV', (Number(e.target.value) * 100).toFixed(0) + '%'); setPol({ tariffPct: Number(e.target.value) }); });
  onEvt('polSpecific', 'oninput', (e) => setPol({ specificTariff: Number(e.target.value) || 0 }));
  onEvt('polQuota', 'oninput', (e) => setPol({ quota: Number(e.target.value) || 0 }));
  onEvt('polExportSub', 'oninput', (e) => setPol({ exportSubsidy: Number(e.target.value) || 0 }));
  onEvt('polNtb', 'oninput', (e) => setPol({ ntbCost: Number(e.target.value) || 0 }));
  onEvt('polAgreement', 'onchange', (e) => setPol({ agreement: e.target.value }));
  onEvt('polAnti', 'onchange', (e) => setPol({ antiDumping: e.target.checked }));
  onEvt('polRate', 'oninput', (e) => { setTxt('polRateV', (Number(e.target.value) * 100).toFixed(1) + '%'); setPol({ interestRate: Number(e.target.value) }); });
  onEvt('polReserve', 'oninput', (e) => { setTxt('polReserveV', (Number(e.target.value) * 100).toFixed(0) + '%'); setPol({ reserveRatio: Number(e.target.value) }); });
  onEvt('polFiscal', 'oninput', (e) => setPol({ fiscalSpend: Number(e.target.value) || 0 }));
  onEvt('polIndSub', 'oninput', (e) => setPol({ industrialSubsidy: Number(e.target.value) || 0 }));
  onEvt('polTaylor', 'onchange', (e) => setPol({ taylorRule: e.target.checked }));
  onEvt('polGood', 'onchange', () => { const g = $('polGood'); if (g) { policyGood = g.value; render(); } });
  const pv = $('polViews');
  if (pv) pv.querySelectorAll('button').forEach(b => {
    b.onclick = () => { policyView = b.dataset.view; render(); };
  });
  onEvt('btnResetPolicy', 'onclick', () => setPol({
    tariffPct: 0, specificTariff: 0, quota: 0, exportSubsidy: 0, ntbCost: 0,
    agreement: 'none', antiDumping: false, interestRate: 0.003, reserveRatio: 0.10,
    fiscalSpend: 0, industrialSubsidy: 0, taylorRule: false,
  }));

  // 指令8：资本市场（上市 / 发债 / 并购 / 反垄断 / 导出 CSV / 蒙特卡洛）
  $('btnIPO').onclick = () => sendCmd({ type: 'issueIPO', shares: Math.floor(Number($('ipoShares').value) || 0), price: Number($('ipoPrice').value) || 0 });
  $('btnBond').onclick = () => sendCmd({ type: 'issueBond', principal: Math.floor(Number($('bondPrincipal').value) || 0), couponRate: (Number($('bondCoupon').value) || 0) / 100 });
  $('btnMNA').onclick = () => {
    const t = $('mnaTarget').value;
    if (!t) { toast('请先选择并购目标', false); return; }
    sendCmd({ type: 'acquireFirm', target: t, premium: Math.floor(Number($('mnaPremium').value) || 0) });
  };
  const atOn2 = $('antitrustOn');
  if (atOn2) atOn2.onchange = () => {
    const lab = $('antitrustLab'); if (lab) lab.textContent = atOn2.checked ? '开启（压制巨头）' : '关闭';
    sendCmd({ type: 'setPolicy', patch: { antitrustActive: atOn2.checked } });
  };
  const atThr2 = $('antitrustThr');
  if (atThr2) {
    const syncThr = () => { const v = $('antitrustThrV'); if (v) v.textContent = Math.round(atThr2.value * 100) + '%'; };
    atThr2.oninput = syncThr;
    atThr2.onchange = () => { syncThr(); sendCmd({ type: 'setPolicy', patch: { antitrustThreshold: Number(atThr2.value) } }); };
  }
  $('btnExportCSV').onclick = downloadCSV;
  $('btnMontecarlo').onclick = () => { toast('正在跑蒙特卡洛对照（8 种子 × 90 天）…'); runMontecarlo(); };

  // 键盘空格 = 下一天
  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target.tagName !== 'INPUT') { e.preventDefault(); stepOnce(); }
  });

  // 测试钩子（与 story-ui 对称）：暴露引擎与 render，供冒烟测试读取政策快照
  try {
    window.__gp = window.__gp || {};
    window.__gp.getEngine = () => engine;
    window.__gp.render = render;
    // 三档切换：恢复自动存档（替换引擎实例 + 重渲染）
    window.__gp.restoreSave = (data) => {
      try {
        stopAuto();
        engine = GP.Engine.deserialize(data);
        gameOverShown = false;
        $('overlay').style.display = 'none';
        render();
      } catch (e) { /* 恢复失败忽略 */ }
    };
  } catch (_) {}

  render();
})();
