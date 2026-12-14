/* ============================================================
 * transport.js — 贸易 pane 内「运输」子页签渲染
 *
 * 版本：两步式选择（任务书《运输方式两步式选择与成本计算》）
 *   「先选运输方式（海 / 陆 / 空）→ 再选国家 → 实时显示
 *     该方式 × 该国 × 各商品的 FOB / 单位运费 / 单位关税 / CIF / 在途天数」
 *   + ④ 确认发货：把报价变成真实在途货（出口立即扣库存 / 进口到港付款入库），
 *     方式真实影响在途天数与运费——口径与引擎结算一致（所见即所付）。
 *
 * 红线纪律（与全局一致，绝不违反）：
 *   - 不引用 main.js / story-ui.js 里的局部 engine；
 *   - 不修改任何现有 DOM 节点的 id / data-*，不改其它控制器（新增节点除外）；
 *   - 成本「原料」全部来自引擎已暴露到全局 window.GP 上的内容：
 *       GP.WORLD_COUNTRIES / GP.domesticCost / GP.WORLD_GOOD_LABEL
 *       GP.Market.WHEAT_BASE / FLOUR_MARGIN
 *       GP.Firm.CONST.WAGE / PRODUCTIVITY / PASTRY_VAR
 *     这些是引擎自身也在用的常量与公式，本脚本只是「复算展示」。
 *   - 真实下单（出口/进口）只走引擎 command 通道：
 *       window.__gp.getEngine().command('p', {type:'exportGoods'|'importGoods', …, mode})
 *     与 #btnExport/#btnImport 同一条结算链，守恒 / 记账 / BOP 全部由引擎负责，
 *     本脚本不直接碰账本、不改守恒。
 *   - 活的经济状态（运价指数 / 汇率 / 关税）从引擎每步已经写到 DOM 上的
 *     节点反读：#worldCountries（含运价指数文字）、#fxRange、#tariffRange。
 *     → 这样无需把引擎挂全局，也不碰控制器逻辑。
 *   - 亲密度分类（国内/友好/中立/疏远/紧张）为 transport.js 内部默认值
 *     （engine 未暴露 stance 字段，未来可替换，不改 world.js）；
 *     「我/本」市场势力份额为真实数据——读引擎快照 world.share
 *     （引擎按「玩家对该国累计出口货值 ÷ 该国累计需求」计算，
 *     份额只分我方/本土；随我国企业倾销能力变化），只读展示，不写经济副作用。
 * ============================================================ */
(function () {
  'use strict';
  const GP = window.GP;
  if (!GP) return;

  /* ---------- 常量（只读 engine 暴露字段做基线） ---------- */
  const $ = (id) => document.getElementById(id);

  // 三种运输方式：海运 = 基准 ×1.0（与引擎 world.TRANSIT_MODE 一致，展示=结算）；
  // 空运 ×2.0 更快更贵；陆运 ×0.9 居中。勿在此另立口径，改系数请同步引擎 world.js。
  const MODE_TABLE = {
    air:  { name: '空运', icon: '✈',  speedLabel: '1–2 天',  priceMult: 2.0, transitMult: 0.4, insuranceMult: 1.4, capTons: 100,   desc: '快·贵·限 100t' },
    sea:  { name: '海运', icon: '🚢', speedLabel: '5–15 天', priceMult: 1.0, transitMult: 1.0, insuranceMult: 1.0, capTons: 20000, desc: '慢·便宜·限 2万t' },
    land: { name: '陆运', icon: '🚂', speedLabel: '3–8 天',  priceMult: 0.9, transitMult: 0.7, insuranceMult: 1.0, capTons: 5000,  desc: '中·中·限 5000t' },
  };
  // 亲密度默认分配（engine 无 stance 字段，此处为 transport.js 内部占位）
  // 措辞避免歧义：friendly=友好（对我方友好）、rival=疏远（偏向对方阵营）、hostile=紧张（关系紧绷）
  const STANCE_DEFAULT = { resource: 'friendly', labor: 'neutral', capital: 'rival', tech: 'hostile' };
  const STANCE_LABEL   = { domestic: '国内', friendly: '友好', neutral: '中立', rival: '疏远', hostile: '紧张' };
  const STANCE_ORDER   = ['all', 'domestic', 'friendly', 'neutral', 'rival', 'hostile'];
  const STANCE_STYLE   = { friendly: 'stance-friendly', neutral: 'stance-neutral', rival: 'stance-rival', hostile: 'stance-hostile' };
  const CHIP_COUNTS    = { all: 5, domestic: 1, friendly: 1, neutral: 1, rival: 1, hostile: 1 };

  // 引擎 ownPrice 用 FX_REF=7，与 js/engine/world.js 保持一致（仅用于展示换算）
  const FX_REF = 7.0;

  const COUNTRIES = GP.WORLD_COUNTRIES || [];
  const GOOD_LABEL = GP.WORLD_GOOD_LABEL || { wheat: '小麦', flour: '面粉', bread: '面包', pastry: '糕点' };
  const GOODS = ['wheat', 'flour', 'bread', 'pastry'];

  const M = GP.Market;
  const F = (GP.Firm && GP.Firm.CONST) || {};

  /* ---------- 内部状态（切 tab 再切回保持；不持久化） ---------- */
  let curMode    = 'sea';     // 'air' | 'sea' | 'land'
  let curStance  = 'all';     // 'all' | 'domestic' | 'friendly' | 'neutral' | 'rival' | 'hostile'
  let curCountry = null;      // country.id 或 'domestic'，未选时 null
  // ④ 确认发货：方向 / 商品 / 数量（随选择实时联动）
  let curDir  = 'export';     // 'export' | 'import'
  let curGood = 'bread';      // 出口仅 'bread'|'pastry'；进口 4 品
  let curQty  = 100;          // 默认发货数量

  function getEngine() {
    try { return (window.__gp && window.__gp.getEngine) ? window.__gp.getEngine() : null; }
    catch (_) { return null; }
  }

  function domCost(c, good) {
    // 与引擎 domesticCost 同公式，用于展示国内等价成本
    if (good === 'wheat') return M.WHEAT_BASE * c.wheatMult;
    if (good === 'flour') return M.WHEAT_BASE * c.wheatMult + M.FLOUR_MARGIN;
    const flour = M.WHEAT_BASE * c.wheatMult + M.FLOUR_MARGIN;
    const laborPerBread = (F.WAGE * c.wageMult) / (F.PRODUCTIVITY * c.equipMult);
    if (good === 'bread') return flour + laborPerBread;
    if (good === 'pastry') return flour + laborPerBread + F.PASTRY_VAR;
    return 0;
  }

  // 从 DOM 反读活值（引擎每步已渲染到这些节点）
  function liveFreightIndex() {
    const cc = $('worldCountries');
    if (cc) {
      const b = cc.querySelector('b');
      if (b) {
        const v = parseFloat(b.textContent);
        if (!isNaN(v) && v > 0) return v;
      }
    }
    return 1.0; // 兜底
  }
  function liveFx() {
    const r = $('fxRange');
    const v = r ? parseFloat(r.value) : NaN;
    return isNaN(v) ? 7.0 : v;
  }
  function liveTariff() {
    const r = $('tariffRange');
    const v = r ? parseFloat(r.value) : NaN;
    return isNaN(v) ? 0 : v;
  }
  /* 单位关税的真实来源：引擎 policy.effAdValorem(good, countryId, world)
   * ——即 4 国多国贸易「实际结算」的有效从价税（含自贸协定/关税同盟/反倾销修正），
   * 与进口到岸价的关税口径完全同源；读不到时兜底回退 #tariffRange（旧口径）。 */
  function liveEffTariff(countryId, good) {
    try {
      const g = window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null;
      if (g && g.policy && g.world && typeof g.policy.effAdValorem === 'function') {
        const t = g.policy.effAdValorem(good, countryId, g.world);
        if (typeof t === 'number' && isFinite(t)) return t;
      }
    } catch (_) { /* 兜底 */ }
    return liveTariff();
  }

  // 从量税（单位税，政策工具箱；与引擎 importGoods 的 effSpecific 同源）
  function liveSpecific(countryId, good) {
    try {
      const g = getEngine();
      if (g && g.policy && typeof g.policy.effSpecific === 'function') {
        const t = g.policy.effSpecific(good, countryId);
        if (typeof t === 'number' && isFinite(t)) return t;
      }
    } catch (_) { /* 兜底 */ }
    return 0;
  }
  // 建厂产地折扣：该国比较优势品 + 已建厂 → 结算打 0.7 折（与引擎 importUnitPrice 同逻辑）
  function factoryDiscount(c, good) {
    try {
      const g = getEngine();
      if (g && g.world && g.world.foreignFactories && g.world.foreignFactories[c.id] && typeof g.world.cheapest === 'function') {
        if (g.world.cheapest(good) === c.id) return 0.7;
      }
    } catch (_) { /* 兜底 */ }
    return 1;
  }

  // 按方式计算某国某商品的运输价格分解。
  // 口径 = 引擎真实结算（world.importUnitPrice）：到岸价 = FOB × 运输系数 × (1 + 有效关税) + 从量税，
  // 再乘产地折扣 → 运输页所见 = 到港实际付款（所见即所付）。分解项相加恒等于 CIF。
  function calcRow(c, good, mode) {
    const m = MODE_TABLE[mode] || MODE_TABLE.sea;
    const fx = liveFx();
    const tariff = liveEffTariff(c.id, good);   // 真实结算关税（国别×商品，含协定修正）
    const specific = liveSpecific(c.id, good);  // 从量税（单位税，政策工具箱）
    const freightIndex = liveFreightIndex();
    const fob = domCost(c, good) / FX_REF * fx;                       // 离岸价（汇率换算）
    const transport = 1 + freightIndex * c.freightBase * m.priceMult + c.insurance * m.insuranceMult;
    const freightUnit = fob * (transport - 1);                        // 单位运费（含保险）
    const cifRaw = fob * transport * (1 + tariff) + specific;         // 到岸价（未含产地折扣）
    const disc = factoryDiscount(c, good);                            // 产地折扣（0.7 或 1）
    const cif = cifRaw * disc;
    const fobD = fob * disc, freightD = freightUnit * disc;
    const tariffUnit = cif - fobD - freightD;                         // 单位关税/税楔（含折扣，保证相加=CIF）
    const transit = Math.max(1, Math.round(c.transit * m.transitMult));
    return {
      fob: round2(fobD),
      freightUnit: round2(freightD),
      tariffUnit: round2(tariffUnit),
      cif: round2(cif),
      transit,
      disc,
    };
  }
  function round2(n) { return Math.round(n * 100) / 100; }

  function stanceOf(countryId) {
    const c = COUNTRIES.find(x => x.id === countryId);
    return c ? (STANCE_DEFAULT[c.type] || 'neutral') : 'neutral';
  }
  function availableCountries(mode) {
    // 本任务：所有 4 国海/空/陆都通。未来如需「岛国不可陆运」，加判断：return c.landBorder !== false;
    return COUNTRIES.slice();
  }

  /* 市场势力份额（我/本）——从引擎快照 world.share 读取（真实数据，
   * 由引擎按「玩家累计出口货值 ÷ 该国累计需求」计算，随倾销能力变化）。
   * 优先读 window.__gp 快照；兜底从 #worldCountries 的 .wc-share 反读。
   * 只读展示，不写经济副作用。 */
  function liveShare() {
    try {
      const g = window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null;
      if (g && g.snapshot) {
        const w = g.snapshot().world;
        if (w && w.share) return w.share;
      }
    } catch (_) { /* 快照不可用则走 DOM 兜底 */ }
    const cc = $('worldCountries');
    if (cc) {
      const first = cc.querySelector('.wc-share[data-my]');
      if (first) {
        const out = {};
        cc.querySelectorAll('.wc-share[data-my]').forEach(el => {
          const id = el.closest('.wc');
          if (!id) return;
          const nameEl = id.querySelector('.wc-h');
          const flag = nameEl ? nameEl.textContent.trim().charAt(0) : '';
          const c = COUNTRIES.find(x => x.flag === flag);
          if (c) out[c.id] = { my: el.dataset.my, rival: el.dataset.rival, home: el.dataset.home };
        });
        if (Object.keys(out).length) return out;
      }
    }
    return null;
  }
  function shareText(countryId) {
    const sh = liveShare();
    if (!sh || !sh[countryId]) return '';
    const s = sh[countryId];
    return `我 ${s.my}% 本 ${s.home}%`;
  }

  /* ---------- ① 运输方式选择 ---------- */
  function renderModePicker() {
    const mount = $('modePicker');
    if (!mount) return;
    const cards = Object.entries(MODE_TABLE).map(([k, m]) => {
      const active = k === curMode ? ' active' : '';
      return `
        <div class="mode-card${active}" data-mode="${k}">
          <div class="mc-icon">${m.icon}</div>
          <div class="mc-name">${m.name}</div>
          <div class="mc-desc">${m.desc}</div>
        </div>`;
    }).join('');
    mount.innerHTML = `<div class="mp-title">③ 运输方式 <span style="opacity:.6">（先选方式，再选国家）</span></div><div class="mp-grid">${cards}</div>`;
  }

  /* ---------- ② 目的地选择（亲密度 chips + 国家列表） ---------- */
  function renderCountryPicker() {
    const mount = $('countryPicker');
    if (!mount) return;
    const chips = STANCE_ORDER.map(s => {
      const active = s === curStance ? ' active' : '';
      const label = s === 'all' ? '全部' : STANCE_LABEL[s];
      return `<div class="stance-chip${active}" data-stance="${s}">${label} ${CHIP_COUNTS[s]}</div>`;
    }).join('');
    const list = [];
    if (curStance === 'all' || curStance === 'domestic') {
      const isActive = curCountry === 'domestic' ? ' active' : '';
      list.push(`<div class="country-card${isActive}" data-country="domestic">
        <span class="cc-flag">🏠</span>
        <span class="cc-name">国内（本城）</span>
        <span class="cc-stance stance-neutral">国内</span>
        <span class="cc-share">本土市场</span>
      </div>`);
    }
    availableCountries(curMode).forEach(c => {
      const st = STANCE_DEFAULT[c.type] || 'neutral';
      if (curStance !== 'all' && curStance !== st) return;
      const isActive = curCountry === c.id ? ' active' : '';
      list.push(`<div class="country-card${isActive}" data-country="${c.id}">
        <span class="cc-flag">${c.flag}</span>
        <span class="cc-name">${c.name}</span>
        <span class="cc-stance ${STANCE_STYLE[st]}">${STANCE_LABEL[st]}</span>
        <span class="cc-share">${shareText(c.id) || '市场势力统计中…'}</span>
      </div>`);
    });
    mount.innerHTML = `<div class="cp-title">② 目的地（5 个市场区域）</div>
      <div class="stance-chips">${chips}</div>
      <div class="country-list">${list.join('') || '<div class="lc-empty">该方式/亲密度下无国家</div>'}</div>`;
  }

  /* ---------- ③ 实时成本表 ---------- */
  function renderLiveCost() {
    const mount = $('liveCost');
    if (!mount) return;
    if (!curCountry) {
      mount.innerHTML = `<div class="lc-empty">↑ 先在上方选一个国家，查看该方式 × 该国 × 各商品的实时成本。</div>`;
      return;
    }
    const m = MODE_TABLE[curMode];
    let title, rows;
    if (curCountry === 'domestic') {
      title = `实时成本 · ${m.name} × 国内（本城）`;
      rows = GOODS.map(g => `
        <div class="tg-row">
          <span class="tg-co">${GOOD_LABEL[g]}</span>
          <span>—</span><span>¥0.00</span><span>¥0.00</span><span class="tg-cif">¥0.00</span><span class="tg-transit">0 天</span>
        </div>`);
    } else {
      const c = COUNTRIES.find(x => x.id === curCountry);
      title = `实时成本 · ${m.name} × ${c.flag} ${c.name}`;
      rows = GOODS.map(g => {
        const r = calcRow(c, g, curMode);
        return `
          <div class="tg-row">
            <span class="tg-co">${GOOD_LABEL[g]}</span>
            <span>¥${r.fob}</span>
            <span class="tg-freight">¥${r.freightUnit}</span>
            <span class="tg-tariff">¥${r.tariffUnit}</span>
            <span class="tg-cif">¥${r.cif}</span>
            <span class="tg-transit">${r.transit} 天</span>
          </div>`;
      });
    }
    const head = `
      <div class="tg-head">
        <span>商品</span><span>离岸价FOB</span><span>单位运费</span>
        <span>单位关税</span><span>到岸价CIF</span><span>在途</span>
      </div>`;
    const freightIndex = liveFreightIndex();
    const fx = liveFx();
    const c = COUNTRIES.find(x => x.id === curCountry);
    const transitBase = c ? c.transit : 0;
    const effTariffPct = c ? Math.round(liveEffTariff(c.id, 'wheat') * 100) : 0;
    const foot = `<div class="tg-foot">实时口径：运价指数 <b>${freightIndex.toFixed(2)}</b> · 汇率 <b>${fx.toFixed(1)}</b> · 有效关税 <b>${effTariffPct}%</b>（政策实验台，随国别×协定调整）。<br>运费 = FOB × (运价指数×运费基准×方式系数 + 保险×方式系数) · 在途 = ${transitBase} 天 × 方式时间系数 · 单位关税 = FOB × 有效关税。</div>`;
    mount.innerHTML = `<h4>${title}</h4><div class="transport-grid">${head}${rows.join('')}</div>${foot}`;
  }

  /* ---------- 折叠参考表：全部国家 × 全部商品（按当前方式） ---------- */
  function renderFullTable() {
    const mount = $('transportGrid');
    if (!mount) return;
    if (!COUNTRIES.length) { mount.innerHTML = '<div class="muted-sm">运输数据初始化中……</div>'; return; }
    const freightIndex = liveFreightIndex();
    const fx = liveFx();
    const head = `
      <div class="tg-head">
        <span>伙伴国</span><span>商品</span><span>离岸价FOB</span>
        <span>单位运费</span><span>单位关税</span><span>到岸价CIF</span><span>在途</span>
      </div>`;
    const rows = [];
    COUNTRIES.forEach(c => {
      GOODS.forEach(g => {
        const r = calcRow(c, g, curMode);
        rows.push(`
          <div class="tg-row">
            <span class="tg-co">${c.flag} ${c.name}</span>
            <span>${GOOD_LABEL[g] || g}</span>
            <span>¥${r.fob}</span>
            <span class="tg-freight">¥${r.freightUnit}</span>
            <span class="tg-tariff">¥${r.tariffUnit}</span>
            <span class="tg-cif">¥${r.cif}</span>
            <span class="tg-transit">${r.transit} 天</span>
          </div>`);
      });
    });
    mount.innerHTML =
      head + rows.join('') +
      `<div class="tg-foot">参考表：按当前方式 <b>${MODE_TABLE[curMode].name}</b> 计算 · 运价指数 <b>${freightIndex.toFixed(2)}</b> · 汇率 <b>${fx.toFixed(1)}</b> · 关税按政策实验台有效从价税逐国计算。</div>`;
  }

  /* ---------- ④ 确认发货（真实下单：把报价变成在途货；口径=引擎结算） ---------- */
  function livePlayer() {
    try { const g = getEngine(); return g ? g.player : null; } catch (_) { return null; }
  }
  function arriveDayOf(transit) {
    try { const g = getEngine(); return g ? (g.day + transit) : transit; } catch (_) { return transit; }
  }
  function setMsg(html, ok) {
    const el = $('shipMsg');
    if (el) { el.innerHTML = html; el.className = 'sa-msg ' + (ok ? 'ok' : 'err'); }
  }
  // 出口 FOB = 本店售价（引擎 exportGoods 按 player.price 结算）；进口 CIF = calcRow（引擎同公式）
  function shipUnitPrice(c, good, mode) {
    if (curDir === 'export') { const p = livePlayer(); return p ? p.price : 0; }
    const r = calcRow(c, good, mode);
    return r ? r.cif : 0;
  }

  function renderShipAction() {
    const mount = $('shipAction');
    if (!mount) return;
    if (!curCountry || curCountry === 'domestic') {
      mount.innerHTML = `<div class="sa-title">④ 确认发货</div>
        <div class="sa-empty">↑ 先在上方选一个<b>伙伴国</b>，再选方向 / 商品 / 数量，点「确认发货」即可真实下单：出口立即扣库存、进口到港付款入库，在途货在「全球贸易」页与下方在途列表实时可见。</div>`;
      return;
    }
    if (curDir === 'export' && !['bread', 'pastry'].includes(curGood)) curGood = 'bread';
    const m = MODE_TABLE[curMode];
    const c = COUNTRIES.find(x => x.id === curCountry);
    if (!c) return;
    const goods = curDir === 'export' ? ['bread', 'pastry'] : GOODS;
    const player = livePlayer();
    const qty = Math.max(0, Math.floor(curQty) || 0);
    const r = curDir === 'import' ? calcRow(c, curGood, curMode) : null;
    const transit = r ? r.transit : Math.max(1, Math.round(c.transit * m.transitMult));
    const arrive = arriveDayOf(transit);
    const unitPrice = shipUnitPrice(c, curGood, curMode);
    const total = unitPrice * qty;
    const stockInfo = curDir === 'export'
      ? (player ? `${GOOD_LABEL.bread} ${player.bread} / ${GOOD_LABEL.pastry} ${player.pastry}` : '—')
      : '到港后付款入库';
    const stockOk = curDir !== 'export' || (player && qty <= (curGood === 'bread' ? player.bread : player.pastry));
    // 出口库存不足时的原因引导（新手视角：为什么我没货可出）
    const lackReason = curDir === 'export' && player && qty > (curGood === 'bread' ? player.bread : player.pastry)
      ? `库存不足：当前 ${GOOD_LABEL[curGood]} 只有 <b>${curGood === 'bread' ? player.bread : player.pastry}</b> 个。${player.salesMode === 'manual'
          ? '你现在是<b>手动销售</b>——烤出的面包全进库存，不自动卖；想出口就先攒货：补面粉、加工人，或把数量改小。'
          : '先攒库存（多买面粉/多雇工人）或把数量改小。'}`
      : '';
    // 出口货款到港才结算（六环）；出口价 = 本店售价（在①经营可调）
    const exportNote = curDir === 'export'
      ? `<div class="sa-tip">💰 出口立即扣库存，货款在<b>到港时</b>结算（约 ${transit} 天后），并记入国际收支 BOP；出口单价 = 你定的售价（FOB），可在「① 经营 → 面包店」调价。</div>`
      : '';

    const dirBtns = ['export', 'import'].map(d => `
      <button class="sa-dir${curDir === d ? ' active' : ''}" data-dir="${d}">${d === 'export' ? '⬆ 出口' : '⬇ 进口'}</button>`).join('');
    const goodBtns = goods.map(g => `
      <button class="sa-good${curGood === g ? ' active' : ''}" data-good="${g}">${GOOD_LABEL[g]}</button>`).join('');

    mount.innerHTML = `
      <div class="sa-title">④ 确认发货 · 当前 ${m.name}${r && r.disc < 1 ? '（享产地折扣 ×0.7）' : ''}</div>
      <div class="sa-row">${dirBtns}</div>
      <div class="sa-row">${goodBtns}
        <span class="sa-qty">数量 <input id="shipQty" type="number" min="1" value="${curQty || 100}"></span>
        <span class="sa-stock">${curDir === 'export' ? '本店库存：' + stockInfo : stockInfo}</span>
      </div>
      <div class="sa-summary">
        <span>单价 ${curDir === 'export' ? 'FOB' : 'CIF 到岸'}：<b>¥${unitPrice ? unitPrice.toFixed(2) : '—'}</b></span>
        <span>总价：<b class="sa-cif">¥${total ? total.toFixed(2) : '—'}</b></span>
        <span>在途：<b>${transit} 天</b>（预计第 ${arrive} 天到港）</span>
      </div>
      <button id="btnShipOrder"${stockOk ? '' : ' disabled'} title="${stockOk ? '' : '库存不足'}">
        ${m.icon} 确认发货（${m.name} · ${transit} 天到港）${curDir === 'export' ? ' · 立即扣库存' : ' · 到港付款'}
      </button>
      ${lackReason ? `<div class="sa-tip" id="shipLackTip">⚠️ ${lackReason}</div>` : ''}
      ${exportNote}
      <div id="shipMsg" class="sa-msg"></div>`;
  }

  // 数量输入时只刷新汇总与按钮（不重建 DOM，避免输入框失焦）
  function updateShipSummary() {
    const sa = $('shipAction');
    if (!sa) return;
    const m = MODE_TABLE[curMode];
    const c = COUNTRIES.find(x => x.id === curCountry);
    if (!c) return;
    const qty = Math.max(0, Math.floor(curQty) || 0);
    const r = curDir === 'import' ? calcRow(c, curGood, curMode) : null;
    const player = livePlayer();
    const unitPrice = shipUnitPrice(c, curGood, curMode);
    const total = unitPrice * qty;
    const transit = r ? r.transit : Math.max(1, Math.round(c.transit * m.transitMult));
    const arrive = arriveDayOf(transit);
    const sum = sa.querySelector('.sa-summary');
    if (sum) {
      sum.innerHTML = `
        <span>单价 ${curDir === 'export' ? 'FOB' : 'CIF 到岸'}：<b>¥${unitPrice ? unitPrice.toFixed(2) : '—'}</b></span>
        <span>总价：<b class="sa-cif">¥${total ? total.toFixed(2) : '—'}</b></span>
        <span>在途：<b>${transit} 天</b>（预计第 ${arrive} 天到港）</span>`;
    }
    const btn = $('btnShipOrder');
    if (btn) {
      const stockOk = curDir !== 'export' || (player && qty <= (curGood === 'bread' ? player.bread : player.pastry));
      btn.disabled = !stockOk;
      btn.textContent = `${m.icon} 确认发货（${m.name} · ${transit} 天到港）${curDir === 'export' ? ' · 立即扣库存' : ' · 到港付款'}`;
      btn.title = stockOk ? '' : '库存不足';
    }
    // 数量变化时同步刷新「库存不足原因」提示
    const lackTip = $('shipLackTip');
    if (lackTip) {
      const need = curGood === 'bread' ? (player ? player.bread : 0) : (player ? player.pastry : 0);
      lackTip.innerHTML = qty > need
        ? `⚠️ 库存不足：当前 ${GOOD_LABEL[curGood]} 只有 <b>${need}</b> 个。${player && player.salesMode === 'manual'
            ? '你现在是<b>手动销售</b>——烤出的面包全进库存，不自动卖；想出口就先攒货：补面粉、加工人，或把数量改小。'
            : '先攒库存（多买面粉/多雇工人）或把数量改小。'}`
        : '';
      lackTip.style.display = qty > need ? '' : 'none';
    }
  }

  // 真实下单：走引擎 command 通道（与 #btnExport/#btnImport 同一条结算链），带方式 mode
  function placeOrder() {
    if (!curCountry || curCountry === 'domestic') { setMsg('请先在②选择伙伴国', false); return; }
    const qty = Math.max(1, Math.floor(curQty) || 0);
    const g = getEngine();
    if (!g) { setMsg('引擎未就绪，请稍后重试', false); return; }
    const cmd = {
      type: curDir === 'export' ? 'exportGoods' : 'importGoods',
      country: curCountry,
      good: curGood,
      qty,
      mode: curMode,
    };
    const r = g.command('p', cmd);
    if (r && r.ok) {
      setMsg('✅ ' + r.msg, true);
      if (window.__gp && window.__gp.render) { try { window.__gp.render(); } catch (_) {} }  // 刷新在途货/BOP/地图
      renderShipAction();
    } else {
      setMsg('⚠️ ' + ((r && r.msg) || '下单失败'), false);
    }
  }

  function renderTransport() {
    renderModePicker();
    renderCountryPicker();
    renderLiveCost();
    renderFullTable();
    renderShipAction();
  }

  // 引擎每步会重渲染 #worldCountries 等节点，运价指数随之更新；
  // 用 MutationObserver 监听 #worldCountries / #fxRange / #tariffRange 的变化来重算。
  // 若运输子页签当前隐藏，则不渲染（节省开销），切到该页时由 switch 主动触发。
  let scheduled = false;
  function scheduleRender() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; renderTransport(); });
  }
  function watch(id) {
    const el = $(id);
    if (!el) return;
    new MutationObserver(scheduleRender).observe(el, { childList: true, attributes: true, subtree: true, characterData: true });
  }

  function init() {
    // 方式选择（委托）
    const mp = $('modePicker');
    if (mp) mp.addEventListener('click', (e) => {
      const card = e.target.closest('.mode-card');
      if (!card) return;
      curMode = card.dataset.mode;
      renderModePicker(); renderCountryPicker(); renderLiveCost(); renderFullTable(); renderShipAction();
    });
    // 目的地选择（chip 过滤 + 国家卡片，委托）
    const cp = $('countryPicker');
    if (cp) cp.addEventListener('click', (e) => {
      const chip = e.target.closest('.stance-chip');
      if (chip) {
        curStance = chip.dataset.stance;
        renderCountryPicker();
        return;
      }
      const card = e.target.closest('.country-card');
      if (card) {
        curCountry = card.dataset.country;
        renderCountryPicker();
        renderLiveCost();
        renderShipAction();
      }
    });
    // ④ 确认发货（方向 / 商品切换 → 重绘；数量输入 → 只刷新汇总；确认 → 真实下单）
    const sa = $('shipAction');
    if (sa) {
      sa.addEventListener('click', (e) => {
        const dir = e.target.closest('.sa-dir');
        if (dir) {
          curDir = dir.dataset.dir;
          curGood = curDir === 'export' ? 'bread' : 'wheat';
          setMsg('', true);
          renderShipAction();
          return;
        }
        const good = e.target.closest('.sa-good');
        if (good) {
          curGood = good.dataset.good;
          setMsg('', true);
          renderShipAction();
          return;
        }
        if (e.target.closest('#btnShipOrder')) { placeOrder(); }
      });
      sa.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'shipQty') {
          curQty = Number(e.target.value);
          updateShipSummary();
        }
      });
    }

    renderTransport();
    watch('worldCountries');
    watch('fxRange');
    watch('tariffRange');
  }

  // 暴露给底层 tab 切换脚本：切到运输页时主动刷新一次
  window.__renderTransport = renderTransport;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
