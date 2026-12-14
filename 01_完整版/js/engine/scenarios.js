/* ============================================================
 * scenarios.js — 历史时代种子（引擎层，纯参数注入，零记账副作用）
 *
 * 时代 = 实验变量：一局只属于一个时代（开局选定、局内固定）。
 * 注入只写引擎已有字段（demandShock / flourShock / policy 各旋钮 / world.freightIndex 等），
 * 不调 L.transfer、不 createMoney、不改守恒 —— 教学化复现，不追求历史数字精确。
 *
 * 挂钩点：engine.js 构造初始化 this.scenario=null（D）；step 末尾调用
 * this.scenario.script(e, day)（B）。applyScenario(e, id) 由本文件提供。
 * ============================================================ */
(function (root) {
  'use strict';

  /* ---------- 三个历史时代（教学化复现） ---------- */
  const HISTORY_SCENARIOS = [
    {
      id: 'oil1973', name: '1970 石油危机', era: '1970s', icon: '🛢',
      desc: '石油价格暴涨数倍，能源与食品成本飙升——通胀与衰退并存，经济学家称之为"滞胀"。面粉（能源传导成本）长期高位、需求持续低迷：涨价就没人买、不涨就亏。',
      setup(e) {
        e.demandShock = 0.7;  e.flourShock = 1.2;   e.tradeEnabled = true;
        e.creditBoom = false; e.aiLoanCap = 8000;
        e.policy.tariffPct = 0.20;  e.policy.taylorRule = true;  e.policy.fiscalSpend = 200;
        e.world.freightIndex = 1.5;                    // 能源运价本就高企
      },
      script(e, day) {
        if (day === 3)  { e.flourShock = 2.5;  e.demandShock = 0.45; }  // 石油冲击：成本暴涨 + 需求转冷
        if (day === 8)  { e.flourShock = 1.8;  e.demandShock = 0.50; }  // 高位持续（滞胀期）
        if (day === 15) { e.flourShock = 1.5;  e.demandShock = 0.55; }  // 缓慢回落，但物价仍高
        if (day === 25) { e.flourShock = 1.3;  e.demandShock = 0.6;  }  // 缓慢走出
      },
      tips: ['成本暴涨时先保住现金流：宁可少赚，别被利息拖垮'],
    },
    {
      id: 'covid2020', name: '疫情时期', era: '2020s', icon: '🦠',
      desc: '封控冲击需求骤降，政府财政货币双宽松托底，运价（供应链）高企——需求冲击 + 财政宽松 + 供应链扰动的复合环境。',
      setup(e) {
        e.demandShock = 0.5;  e.flourShock = 1.1;   e.tradeEnabled = true;
        e.creditBoom = false; e.aiLoanCap = 8000;
        e.policy.tariffPct = 0;   e.policy.fiscalSpend = 400;  e.policy.interestRate = 0.001;
        e.world.freightIndex = 1.3;                   // 供应链扰动
      },
      script(e, day) {
        if (day === 2)  e.demandShock = 0.30;                     // 封控冲击：需求骤降
        if (day === 5)  e.world.freightIndex = 2.0;               // 运价飙升：进口成本暴涨
        if (day === 8)  e.policy.fiscalSpend = 600;               // 财政加码
        if (day === 12) e.demandShock = 0.55;                     // 逐步解封
        if (day === 18) e.demandShock = 0.80;                     // 报复性需求
        if (day === 25) { e.demandShock = 1.0; e.world.freightIndex = 1.2; e.policy.fiscalSpend = 300; } // 正常化
      },
      tips: ['需求暴跌时不要急着裁员：政府的钱（财政支出）会来，撑住就是胜利'],
    },
    {
      id: 'global90s', name: '90 年代全球化繁荣', era: '1990s', icon: '🌍',
      desc: '集装箱革命让运价创低、贸易开放（自贸协定）+ 信贷宽松——全球化红利期：出口赚钱、进口便宜，是扩张的黄金窗口。',
      setup(e) {
        e.demandShock = 1.2;  e.flourShock = 1.0;   e.tradeEnabled = true;
        e.creditBoom = true;  e.aiLoanCap = 20000;
        e.policy.tariffPct = 0.05; e.policy.agreement = 'fta';  e.policy.interestRate = 0.002;
        e.world.freightIndex = 0.8;                   // 运输便宜（集装箱革命）
      },
      script(e, day) {
        if (day === 5)  e.demandShock = 1.3;                       // 全球需求旺盛
        if (day === 10) e.aiLoanCap = 25000;                       // 信贷继续宽松
        if (day === 15) e.world.freightIndex = 0.75;               // 运价创新低
        if (day === 25) e.demandShock = 1.1;                       // 温和回落（繁荣中段）
      },
      tips: ['运价便宜 + 关税减免 = 进口原料的窗口期；信贷宽松，敢借敢扩'],
    },
  ];

  const MODERN = {
    id: 'modern', name: '现代基线', era: 'modern', icon: '🌐',
    desc: '现代基线：无历史注入，参数全默认——作为对照实验的基准环境（同一策略跑不同时代，结果不同，对照出"时代环境如何改变企业经营"）。',
    setup: null, script: null, tips: [],
  };

  function findById(id) {
    if (id === 'modern') return MODERN;
    return HISTORY_SCENARIOS.find(s => s.id === id) || null;
  }

  /** 应用时代到引擎：调 setup（若有）→ 挂 scenario 脚本 → 同步政策台/引擎关税双写。
   *  幂等：时代已应用时直接返回（读档/重复调用安全）。 */
  function applyScenario(e, id) {
    if (!e) return { ok: false, msg: '引擎无效' };
    const isModern = id === 'modern' || id == null;
    const applied = isModern
      ? (e.eraId === 'modern' && e.scenario === null)   // 现代基线：scenario 恒为 null
      : (e.eraId === id && e.scenario && e.scenario.id === id);
    if (applied) return { ok: true, msg: '时代已应用', already: true };
    const sc = findById(id);
    if (!sc) return { ok: false, msg: '未知时代：' + id };
    try { if (sc.setup) sc.setup(e); } catch (err) { /* 时代 setup 失败不阻断游戏 */ }
    // 政策台与引擎关税双写同步（setPolicy 纪律：policy.tariffPct 与 engine.tariff 必须一致）
    e.tariff = e.policy.tariffPct;
    e.eraId = id;
    e.scenario = sc.setup || sc.script
      ? { id: sc.id, name: sc.name, icon: sc.icon, era: sc.era, desc: sc.desc, script: sc.script, tips: sc.tips || [] }
      : null;
    e.log('event', sc.setup || sc.script
      ? `🕰 时代开启：${sc.icon} ${sc.name}——${sc.desc}`
      : `🕰 时代：${sc.icon} ${sc.name}（现代基线，无历史注入）`);
    e._takeSnapshot(false);
    return { ok: true, msg: sc.name, era: id };
  }

  root.GP = root.GP || {};
  root.GP.HISTORY_SCENARIOS = HISTORY_SCENARIOS;
  root.GP.MODERN_SCENARIO = MODERN;
  root.GP.applyScenario = applyScenario;
})(typeof window !== 'undefined' ? window : globalThis);
