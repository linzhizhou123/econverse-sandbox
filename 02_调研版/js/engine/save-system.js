/* ============================================================
 * save-system.js — 存档系统（序列化 + localStorage）
 * 为引擎和剧本管理器添加序列化/反序列化方法，
 * 提供基于 localStorage 的多槽位存档管理。
 * ============================================================ */
(function (root) {
  'use strict';
  var GP = root.GP || {};

  /* ---------- Engine 序列化 ---------- */
  GP.Engine.prototype.serialize = function () {
    return {
      seed: this.seed, day: this.day, rngState: this.rng._s,
      ledger: {
        accounts: Object.assign({}, this.ledger.accounts),
        entries: this.ledger.entries.slice(),
        moneyCreated: this.ledger.moneyCreated,
        moneyDestroyed: this.ledger.moneyDestroyed,
      },
      bank: {
        loans: Object.assign({}, this.bank.loans),
        npl: this.bank.npl, capital: this.bank.capital, mood: this.bank.mood,
      },
      firms: this.firms.map(function (f) {
        return {
          id: f.id, name: f.name, isPlayer: f.isPlayer,
          personality: f.personality, price: f.price, workers: f.workers,
          flourInv: f.flourInv.map(function (l) { return { qty: l.qty, price: l.price }; }),
          bread: f.bread, sales: f.sales, madeToday: f.madeToday,
          revenue: f.revenue, profit: f.profit, cash: f.cash,
          alive: f.alive, unpaidDays: f.unpaidDays,
          salesHist: f.salesHist.slice(), age: f.age, costToday: f.costToday || 0,
          pendingHires: f.pendingHires || 0,
          stores: f.stores || 1, storesBuilding: f.storesBuilding || 0, centralKitchen: !!f.centralKitchen,
          salesMode: f.salesMode || 'auto',
        };
      }),
      M0: this.M0, flourPrice: this.flourPrice, avgPrice: this.avgPrice,
      lastDemand: this.lastDemand, lastSold: this.lastSold,
      lastExport: this.lastExport, lastImport: this.lastImport, lastNetExport: this.lastNetExport,
      fx: this.fx, fxRegime: this.fxRegime, fxPeg: this.fxPeg,
      tradeRegime: this.tradeRegime, tariff: this.tariff,
      foreignBase: this.foreignBase, foreignPrice: this.foreignPrice, importCoef: this.importCoef,
      demandShock: this.demandShock, flourShock: this.flourShock,
      tradeEnabled: this.tradeEnabled, creditBoom: this.creditBoom,
      aiLoanCap: this.aiLoanCap, aiPriceHack: Object.assign({}, this.aiPriceHack),
      fixedCostEnabled: this.fixedCostEnabled,
      macro: {
        phase: this.macro.phase, prevPhase: this.macro.prevPhase, phaseDays: this.macro.phaseDays,
        inflation: this.macro.inflation, unemployment: this.macro.unemployment,
        creditGrowth: this.macro.creditGrowth, interestRate: this.macro.interestRate,
        naturalEmployment: this.macro.naturalEmployment, history: this.macro.history.slice(),
        _pendingPhase: this.macro._pendingPhase, _pendingDays: this.macro._pendingDays,
        demandMultiplier: this.macro.demandMultiplier, costMultiplier: this.macro.costMultiplier,
        creditAvailability: this.macro.creditAvailability, wageLevel: this.macro.wageLevel,
      },
      history: this.history.slice(), events: this.events.slice(),
      world: this.world.toJSON(),
      policy: this.policy.snapshot(),
      finance: this.finance.toJSON(),
      crisis: this.crisis.toJSON(),
      playerAuto: this.playerAuto, conserved: this.conserved,
      // 【挂钩点·历史时代种子】时代字段（局内固定；读档恢复时代环境）
      eraId: this.eraId || 'modern',
      scenarioId: (this.scenario && this.scenario.id) || null,
      openMarketNet: this.openMarketNet || 0,   // 实验模式外生净注入
      // 【挂钩点·教学智能体】学伴状态（画像计数/诊断历史/掌握状态/介入记录）
      agentState: this.agentState || null,
    };
  };

  GP.Engine.deserialize = function (data) {
    var engine = new GP.Engine({ seed: data.seed });
    engine.rng._s = data.rngState;
    engine.ledger.accounts = Object.assign({}, data.ledger.accounts);
    engine.ledger.entries = data.ledger.entries.slice();
    engine.ledger.moneyCreated = data.ledger.moneyCreated;
    engine.ledger.moneyDestroyed = data.ledger.moneyDestroyed;
    engine.bank.loans = Object.assign({}, data.bank.loans);
    engine.bank.npl = data.bank.npl; engine.bank.capital = data.bank.capital; engine.bank.mood = data.bank.mood;
    engine.firms = data.firms.map(function (fd) {
      var f = new GP.Firm({ id: fd.id, name: fd.name, isPlayer: fd.isPlayer,
        personality: fd.personality, price: fd.price, workers: fd.workers, flour: 0 });
      f.flourInv = fd.flourInv.map(function (l) { return { qty: l.qty, price: l.price }; });
      f.bread = fd.bread; f.sales = fd.sales; f.madeToday = fd.madeToday;
      f.revenue = fd.revenue; f.profit = fd.profit; f.cash = fd.cash;
      f.alive = fd.alive; f.unpaidDays = fd.unpaidDays;
      f.salesHist = fd.salesHist.slice(); f.age = fd.age; f.costToday = fd.costToday;
      f.pendingHires = fd.pendingHires || 0;
      f.stores = fd.stores || 1; f.storesBuilding = fd.storesBuilding || 0; f.centralKitchen = !!fd.centralKitchen;
      f.salesMode = fd.salesMode || 'auto';   // 旧档无此字段 → 默认 auto，不破坏历史行为
      return f;
    });
    engine.M0 = data.M0; engine.flourPrice = data.flourPrice; engine.avgPrice = data.avgPrice;
    engine.lastDemand = data.lastDemand; engine.lastSold = data.lastSold;
    engine.lastExport = data.lastExport; engine.lastImport = data.lastImport; engine.lastNetExport = data.lastNetExport;
    engine.fx = data.fx; engine.fxRegime = data.fxRegime; engine.fxPeg = data.fxPeg;
    engine.tradeRegime = data.tradeRegime; engine.tariff = data.tariff;
    engine.foreignBase = data.foreignBase; engine.foreignPrice = data.foreignPrice; engine.importCoef = data.importCoef;
    engine.demandShock = data.demandShock; engine.flourShock = data.flourShock;
    engine.tradeEnabled = data.tradeEnabled; engine.creditBoom = data.creditBoom;
    engine.aiLoanCap = data.aiLoanCap; engine.aiPriceHack = Object.assign({}, data.aiPriceHack);
    engine.fixedCostEnabled = data.fixedCostEnabled !== undefined ? data.fixedCostEnabled : false;
    if (data.macro) {
      engine.macro.phase = data.macro.phase; engine.macro.prevPhase = data.macro.prevPhase;
      engine.macro.phaseDays = data.macro.phaseDays;
      engine.macro.inflation = data.macro.inflation; engine.macro.unemployment = data.macro.unemployment;
      engine.macro.creditGrowth = data.macro.creditGrowth; engine.macro.interestRate = data.macro.interestRate;
      engine.macro.naturalEmployment = data.macro.naturalEmployment; engine.macro.history = data.macro.history.slice();
      engine.macro._pendingPhase = data.macro._pendingPhase; engine.macro._pendingDays = data.macro._pendingDays;
      engine.macro.demandMultiplier = data.macro.demandMultiplier; engine.macro.costMultiplier = data.macro.costMultiplier;
      engine.macro.creditAvailability = data.macro.creditAvailability; engine.macro.wageLevel = data.macro.wageLevel;
    }
    engine.history = data.history.slice(); engine.events = data.events.slice();
    if (data.world) engine.world.fromJSON(data.world);
    if (data.policy) engine.policy.fromJSON(data.policy);
    if (data.finance) engine.finance.fromJSON(data.finance);
    if (data.crisis) engine.crisis.fromJSON(data.crisis);
    engine.playerAuto = data.playerAuto; engine.conserved = data.conserved;
    // 【挂钩点·教学智能体】恢复学伴状态（旧档无此字段 → agent.js 绑定时补默认值，不破坏旧档）
    engine.agentState = data.agentState || null;
    // 【挂钩点·历史时代种子】恢复时代（读档后环境与开局一致；无时代则现代基线）
    engine.openMarketNet = data.openMarketNet || 0;
    if (data.eraId && data.eraId !== 'modern' && data.scenarioId && GP.applyScenario) {
      engine.eraId = 'modern'; engine.scenario = null;   // 先复位再应用（deserialize 后引擎为新建状态）
      GP.applyScenario(engine, data.scenarioId);
    } else {
      engine.eraId = data.eraId || 'modern';
    }
    engine._takeSnapshot(false);
    return engine;
  };

  /* ---------- Story 序列化 ---------- */
  GP.Story.prototype.serialize = function () {
    return {
      idx: this.idx, chDay: this.chDay, profitSum: this.profitSum,
      pricesTried: Array.from(this.pricesTried),
      workersTried: Array.from(this.workersTried),
      shareDays: this.shareDays, loanTaken: this.loanTaken, goalDone: this.goalDone,
      awaitingAdvance: this.awaitingAdvance, sawBankruptcy: this.sawBankruptcy,
      sawBankTighten: this.sawBankTighten, reliefs: this.reliefs,
      timeline: this.timeline.slice(), chEvents: this.chEvents.slice(),
      chStartDay: this.chStartDay, chPI0: this.chPI0,
    };
  };

  GP.Story.deserialize = function (engine, data) {
    // 用 Object.create 跳过 constructor（避免 enterChapter(0) 扰乱已反序列化的引擎状态）
    var story = Object.create(GP.Story.prototype);
    story.e = engine;
    story.queue = [];
    story.idx = data.idx; story.chDay = data.chDay; story.profitSum = data.profitSum;
    story.pricesTried = new Set(data.pricesTried);
    story.workersTried = new Set(data.workersTried);
    story.shareDays = data.shareDays; story.loanTaken = data.loanTaken;
    story.goalDone = data.goalDone; story.awaitingAdvance = data.awaitingAdvance;
    story.sawBankruptcy = data.sawBankruptcy; story.sawBankTighten = data.sawBankTighten;
    story.reliefs = data.reliefs;
    story.timeline = data.timeline.slice(); story.chEvents = data.chEvents.slice();
    story.chStartDay = data.chStartDay; story.chPI0 = data.chPI0;
    story.goalStats = {};
    return story;
  };

  /* ---------- Save System (localStorage) ---------- */
  /* 前缀区分档位：story 用默认前缀；game/demo 可传独立前缀避免槽位串档 */
  var DEFAULT_PREFIX = 'huan-ce-save-story-';
  GP.SaveSystem = {
    MAX_SLOTS: 6,
    _key: function (slot, prefix) { return (prefix || DEFAULT_PREFIX) + slot; },
    getSave: function (slot, prefix) {
      try { var raw = localStorage.getItem(this._key(slot, prefix)); return raw ? JSON.parse(raw) : null; }
      catch (e) { return null; }
    },
    save: function (slot, name, data, prefix) {
      var save = { name: name || ('\u5b58\u6863 ' + (slot + 1)), timestamp: Date.now(), data: data };
      try { localStorage.setItem(this._key(slot, prefix), JSON.stringify(save)); return true; }
      catch (e) { return false; }
    },
    deleteSave: function (slot, prefix) {
      try { localStorage.removeItem(this._key(slot, prefix)); return true; } catch (e) { return false; }
    },
    formatTime: function (ts) {
      if (!ts) return '';
      var d = new Date(ts), p = function (n) { return n < 10 ? '0' + n : '' + n; };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    },
  };
})(typeof window !== 'undefined' ? window : globalThis);
