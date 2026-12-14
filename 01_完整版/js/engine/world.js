/* ============================================================
 * world.js — 指令 6：M3 多国贸易世界
 *
 * 把单个「外国」扩展为 4 个贸易伙伴国（本国 home 由引擎单独持有），
 * 做完整的全球贸易：禀赋矩阵 + 六环贸易链（在途 N 天）+ 国际收支 BOP 三账户。
 *
 * 设计铁律（与全局一致）：
 *   - 本模块只算参数/记账，绝不直接 createMoney/destroyMoney；
 *     所有跨国钱的流动都走 ledger 的 foreign / household / gov 账户，
 *     其中 foreign 代表「世界其他部门净头寸」（国际收支对手方，不计入 M），
 *     因此货币守恒不变式 M = M0 + 净创造 − 银行 − 外国净头寸 自然成立。
 *   - 比较优势由禀赋乘数「自然涌现」，不写死谁出口什么。
 *
 * 六环贸易链（每条在途货记录完整六环）：
 *   ① 报价(FOB 离岸价) → ② 汇率换算 + 关税(到岸价 CIF)
 *   → ③ 运输在途(N 天) → ④ 到港 → ⑤ 结算入账 → ⑥ BOP 记账
 *   货物有「出发日 + 到货日」，不是瞬时转移。
 * ============================================================ */
(function (root) {
  'use strict';

  const F = root.GP.Firm.CONST;
  const M = root.GP.Market;
  // 参考汇率：与引擎默认 fx(=7) 一致。用于把各国「本国货币成本」折算成可比较的
  // 国内等价成本（domestic-equiv）。比较优势比较用国内等价成本，与当前 fx 无关。
  const FX_REF = 7.0;

  /* 运输方式系数（空运 / 海运 / 陆运；海运 = 基准 1.0，与引擎既有公式一致）。
   * 展示（transport.js）与结算（引擎 exportGoods/importGoods）共用此表：
   * 运输页看到的价格 = 真实到岸价，方式真正影响在途天数与运费。勿在 UI 另立副本。 */
  const TRANSIT_MODE = {
    air:  { priceMult: 2.0, insuranceMult: 1.4, transitMult: 0.4 },
    sea:  { priceMult: 1.0, insuranceMult: 1.0, transitMult: 1.0 },
    land: { priceMult: 0.9, insuranceMult: 1.0, transitMult: 0.7 },
  };

  /* ── 4 个贸易伙伴国（禀赋矩阵）──
   * 禀赋用「成本乘数」表达（指令6 数值建议）：
   *   wheatMult 小麦(原料)成本乘数 —— 资源型低
   *   wageMult  工资乘数         —— 劳动型低
   *   equipMult 设备效率乘数(>1 更高效，面包人工成本更低) —— 资本/技术型高
   * 比较优势 = 由这些乘数推出的「国内等价成本」最低者自发成为该品出口国。 */
  const COUNTRIES = [
    { id: 'resource', name: '利穗国', type: 'resource', flag: '🌾',
      wheatMult: 0.6, wageMult: 1.0, equipMult: 0.80,
      freightBase: 0.06, insurance: 0.01, transit: 3, demandBase: 260 },
    { id: 'labor', name: '丰工国', type: 'labor', flag: '👷',
      wheatMult: 1.0, wageMult: 0.5, equipMult: 1.0,
      freightBase: 0.08, insurance: 0.01, transit: 4, demandBase: 340 },
    { id: 'capital', name: '锐造国', type: 'capital', flag: '🏭',
      wheatMult: 1.1, wageMult: 1.2, equipMult: 1.4,
      freightBase: 0.07, insurance: 0.01, transit: 5, demandBase: 300 },
    { id: 'tech', name: '智造国', type: 'tech', flag: '💡',
      wheatMult: 1.1, wageMult: 1.1, equipMult: 1.25,
      freightBase: 0.09, insurance: 0.02, transit: 6, demandBase: 260 },
  ];

  const TYPE_LABEL = {
    resource: '资源型', labor: '劳动型', capital: '资本型', tech: '技术型',
  };
  const GOOD_LABEL = { wheat: '小麦', flour: '面粉', bread: '面包', pastry: '糕点' };

  /* 各国某商品的「国内等价成本」（domestic-equiv，与 fx 无关）：
   * 用于比较比较优势。面包/糕点含人工（工资/设备效率）与面粉（小麦+磨粉价差）。 */
  function domesticCost(c, good) {
    if (good === 'wheat') return M.WHEAT_BASE * c.wheatMult;
    if (good === 'flour') return M.WHEAT_BASE * c.wheatMult + M.FLOUR_MARGIN;
    const flour = M.WHEAT_BASE * c.wheatMult + M.FLOUR_MARGIN;
    const laborPerBread = (F.WAGE * c.wageMult) / (F.PRODUCTIVITY * c.equipMult);
    if (good === 'bread') return flour + laborPerBread;
    if (good === 'pastry') return flour + laborPerBread + F.PASTRY_VAR;
    return 0;
  }

  /* 各国某商品的「本国货币报价」（对外报价，×fx 得国内到岸价）。
   * 把国内等价成本按参考汇率折算回该国本币，使 ×fx(=FX_REF) 时回到国内等价成本。 */
  function ownPrice(c, good) {
    /* 四国决策（world-ai.js）写入的报价系数：priceAdj 让利/抬价，禁运时按 3 倍价计。
       只动报价，不动 domesticCost —— 比较优势保持纯净、不受政策污染。
       钱仍在 firm:p ↔ foreign/household/gov 之间流动，守恒不变式不受影响。 */
    const adj = (c.policy && typeof c.policy.priceAdj === 'number') ? c.policy.priceAdj : 0;
    return domesticCost(c, good) / FX_REF * (1 + adj);
  }

  class World {
    constructor(engine) {
      this.e = engine;
      this.countries = COUNTRIES.map((c) => Object.assign({}, c));
      this.freightIndex = 1.0;          // 运价指数（1=基准；危机会飙升、运力紧张）
      this.shipments = [];              // 在途货（六环贸易链）
      this.seq = 0;
      // BOP 累计（自世界开始）：经常账户贸易余额 / 投资收益 / 资本金融账户
      this.bop = { caTrade: 0, income: 0, ka: 0 };
      this.foreignFactories = {};       // {countryId:true} 玩家在海外建的厂
      this.factoryInvest = 0;           // 累计海外直接投资（资本流出，KA 借方）
    }

    /* 运输方式系数（默认海运=基准；供引擎命令与 UI 展示共用） */
    modeCoef(mode) {
      return (mode && TRANSIT_MODE[mode]) || TRANSIT_MODE.sea;
    }

    /* 各国当前可比较的国内等价成本（快照/测试用） */
    costs() {
      const out = {};
      for (const c of this.countries) {
        out[c.id] = {
          wheat: Math.round(domesticCost(c, 'wheat') * 100) / 100,
          flour: Math.round(domesticCost(c, 'flour') * 100) / 100,
          bread: Math.round(domesticCost(c, 'bread') * 100) / 100,
          pastry: Math.round(domesticCost(c, 'pastry') * 100) / 100,
        };
      }
      return out;
    }

    /* 某商品的比较优势出口国（国内等价成本最低者）—— 自发涌现，不写死 */
    cheapest(good) {
      let best = null, bv = Infinity;
      for (const c of this.countries) {
        const v = domesticCost(c, good);
        if (v < bv) { bv = v; best = c.id; }
      }
      return best;
    }

    /* 某国最具比较优势的商品（它最该出口什么） */
    advantageOf(countryId) {
      const c = this.countries.find((x) => x.id === countryId);
      if (!c) return null;
      let best = null, bv = Infinity;
      for (const g of ['wheat', 'flour', 'bread', 'pastry']) {
        const v = domesticCost(c, g);
        if (v < bv) { bv = v; best = g; }
      }
      return best;
    }

    /* 某国某商品的进口到岸价(CIF, 国内货币)：
     *   ownPrice × 引擎fx（汇率换算：fx 涨=本币贬值=进口更贵）
     *   × (1 + 运价指数×运费基准×方式系数 + 保险×方式系数) × (1 + 关税)
     * 若该商品正是该国比较优势品且玩家已在此建厂 → 子公司产地折扣（建厂更划算）。 */
    importCIF(countryId, good, tariffEff, mode) {
      const c = this.countries.find((x) => x.id === countryId);
      if (!c) return 0;
      const coef = this.modeCoef(mode);
      const fob = ownPrice(c, good) * this.e.fx;            // 离岸价（汇率换算）
      const transport = 1 + this.freightIndex * c.freightBase * coef.priceMult + c.insurance * coef.insuranceMult;
      let price = fob * transport * (1 + (tariffEff || 0));
      if (this.foreignFactories[countryId] && this.cheapest(good) === countryId) {
        price *= 0.7; // 子公司产地折扣
      }
      return Math.round(price * 100) / 100;
    }

    /* 进口到岸单价（落地价，含从价税+从量税+运费保险+折扣）：
     *   base(FOB) = ownPrice × fx
     *   landed = base × (1 + 运价×运费基准×方式系数 + 保险×方式系数) × (1 + 从价税) + 从量税
     *   若该商品是该国比较优势品且玩家已建厂 → 子公司产地折扣 0.7× */
    importUnitPrice(countryId, good, adVal, specific, allowDiscount, mode) {
      const c = this.countries.find((x) => x.id === countryId);
      if (!c) return 0;
      const coef = this.modeCoef(mode);
      const base = ownPrice(c, good) * this.e.fx;
      const transport = 1 + this.freightIndex * c.freightBase * coef.priceMult + c.insurance * coef.insuranceMult;
      let price = base * transport * (1 + (adVal || 0)) + (specific || 0);
      if (allowDiscount && this.foreignFactories[countryId] && this.cheapest(good) === countryId) {
        price *= 0.7;
      }
      return Math.round(price * 100) / 100;
    }

    /* 自由贸易下某商品的「世界供给价」（小国模型：取各国最低落地价，零关税零壁垒） */
    freeTradeUnitPrice(good) {
      let best = Infinity, bestC = null;
      for (const c of this.countries) {
        const p = this.importUnitPrice(c.id, good, 0, 0, false);
        if (p < best) { best = p; bestC = c.id; }
      }
      return { price: best, countryId: bestC };
    }

    /* 进口拆分（供引擎建 shipment 用）：返回 {fob(FOB单价), transportRate, cif(落地单价,含折扣), tariffWedge(单位税楔=从价税+从量税,含折扣)} */
    importBreakdown(countryId, good, adVal, specific, discount, mode) {
      const c = this.countries.find((x) => x.id === countryId);
      if (!c) return null;
      const coef = this.modeCoef(mode);
      const fob = ownPrice(c, good) * this.e.fx;                 // FOB 单价（货物值，BOP 记账用）
      const transportRate = this.freightIndex * c.freightBase * coef.priceMult + c.insurance * coef.insuranceMult;
      const cif = this.importUnitPrice(countryId, good, adVal, specific, discount, mode); // 落地单价（含折扣）
      const disc = discount ? 0.7 : 1;
      const tariffWedge = Math.round((fob * (adVal || 0) + (specific || 0)) * disc * 100) / 100;
      return {
        fob: Math.round(fob * 100) / 100,
        transportRate: Math.round(transportRate * 100) / 100,
        cif,
        tariffWedge,
      };
    }

    /* 运价指数每日更新：随燃料/危机波动（危机期运力紧张→飙升）。平缓随机游走 + 宏观目标。 */
    updateFreight(rng, macro) {
      let target = 1.0;
      if (macro && macro.phase === 'overheat') target = 1.3;
      if (macro && (macro.phase === 'recession' || macro.phase === 'depression')) target = 1.5;
      const drift = (target - this.freightIndex) * 0.1;
      const noise = rng.range(-0.05, 0.05);
      this.freightIndex = Math.max(0.5, Math.min(2.5, this.freightIndex + drift + noise));
    }

    /* 创建在途货（发货时调用；钱暂不结算，到港才入账） */
    ship(opts) {
      const s = {
        id: ++this.seq,
        side: opts.side,                 // 'export' | 'import'
        good: opts.good,
        country: opts.country,
        qty: opts.qty,
        fob: opts.fob,                   // 离岸价（国内货币，FOB 单价）
        cif: opts.cif || 0,              // 到岸落地单价（进口用，亦作入库成本）
        departDay: this.e.day,
        arriveDay: this.e.day + opts.transit,
        transit: opts.transit,
        tariff: opts.tariff || 0,        // 兼容字段（从价税率，旧逻辑参照）
        transportRate: opts.transportRate || 0,
        tariffWedge: opts.tariffWedge || 0, // 单位税楔（从价+从量，含折扣），结算时×qty
        discount: opts.discount || 1,    // 建厂产地折扣（仅进口用）
        subsidyUnit: opts.subsidyUnit || 0, // 出口补贴（每单位），到港由政府支付
        mode: opts.mode || 'sea',        // 运输方式（air|sea|land，默认海运）
        done: false,
      };
      this.shipments.push(s);
      return s;
    }

    /* 到港结算（step 末尾调用）：遍历到港货，结算入账 + BOP 记账 + 海外子公司汇回 */
    resolveArrivals(L, e) {
      for (const s of this.shipments) {
        if (s.done) continue;
        if (e.day < s.arriveDay) continue;   // ③ 在途：未到港不结算
        s.done = true;
        if (s.side === 'export') {
          // ④⑤⑥：外国按 FOB 付款（流入国内，BOP 货物出口贷方）；运费保险由本国企业付给国内航运(household)
          const paid = L.transfer('foreign', 'firm:p', Math.round(s.fob * s.qty * 100) / 100, `出口到${s.country} ${s.good}×${s.qty} 货款`);
          if (paid > 0) {
            this.bop.caTrade += paid;         // 经常账户：货物出口（贷方）
            const freightAmt = Math.round(s.fob * s.transportRate * s.qty * 100) / 100;
            if (freightAmt > 0) L.transfer('firm:p', 'household', freightAmt, `出口运费保险`);
            // 出口补贴：政府补给本国企业（国内转移，刺激出口；不计入 BOP 贸易额）
            if (s.subsidyUnit > 0) {
              const sub = Math.round(s.subsidyUnit * s.qty * 100) / 100;
              L.transfer('gov', 'firm:p', sub, `出口补贴(${s.good})`);
            }
          }
        } else {
          // ④⑤⑥：企业付落地总价（FOB 货值 + 运费保险 + 关税/税楔）给三方；
          //   外国收 FOB 货值（BOP 货物进口借方）、household 收运费保险、gov 收税楔余额（精确拆分→守恒）
          const fobTotal = Math.round(s.fob * s.qty * s.discount * 100) / 100;     // FOB 货值（含产地折扣）
          const freightAmt = Math.round(s.fob * s.transportRate * s.qty * s.discount * 100) / 100;
          const cifTotal = Math.round(s.cif * s.qty * 100) / 100;                  // 落地总价
          const govAmt = Math.round((cifTotal - fobTotal - freightAmt) * 100) / 100; // 关税/税楔（政府收入）
          if (govAmt > 0) L.transfer('firm:p', 'gov', govAmt, `进口关税/税楔(${s.good})`);
          if (freightAmt > 0) L.transfer('firm:p', 'household', freightAmt, `进口运费保险`);
          const paid = L.transfer('firm:p', 'foreign', fobTotal, `从${s.country}进口 ${s.good}×${s.qty}`);
          if (paid > 0) {
            this.bop.caTrade -= paid;         // 经常账户：货物进口（借方，按 FOB 货值）
            this._deliver(e.player, s.good, s.qty, s.cif);
          }
        }
      }
      // 海外子公司每日汇回利润（投资收益，经常账户贷方）
      for (const cid in this.foreignFactories) {
        const c = this.countries.find((x) => x.id === cid);
        if (!c) continue;
        const good = this.advantageOf(c.id);
        const remit = Math.round(domesticCost(c, good) * 0.15 * 100) / 100; // 汇回成本优势对应的收益
        if (remit > 0) {
          const got = L.transfer('foreign', 'firm:p', remit, `海外子公司(${c.name})利润汇回`);
          if (got > 0) this.bop.income += got;
        }
      }
      // 清理早已送达的货（保留近 2 天供 UI 显示「已送达」）
      this.shipments = this.shipments.filter((s) => !s.done || (e.day - s.arriveDay) < 2);
    }

    _deliver(f, good, qty, price) {
      if (good === 'wheat' || good === 'flour') f.addFlour(qty, price);
      else if (good === 'bread') f.bread += qty;
      else if (good === 'pastry') f.pastry += qty;
    }

    /* BOP 三账户（累计，恒等 CA + KA + ΔR = 0） */
    bopSnapshot() {
      const ca = Math.round((this.bop.caTrade + this.bop.income) * 100) / 100;
      const ka = Math.round(this.bop.ka * 100) / 100;
      const reserve = Math.round(-(ca + ka) * 100) / 100;
      return {
        current: ca, capital: ka, reserve,
        identity: Math.round((ca + ka + reserve) * 100) / 100,
        caTrade: Math.round(this.bop.caTrade * 100) / 100,
        income: Math.round(this.bop.income * 100) / 100,
      };
    }

    /** 指令8：贸易流量矩阵——对各国累计 进口值/出口值（含在途与已结算 shipment） */
    tradeMatrix() {
      const m = {};
      for (const c of this.countries) m[c.id] = { import: 0, export: 0 };
      for (const s of this.shipments) {
        if (!m[s.country]) continue;
        if (s.side === 'import') m[s.country].import += (s.cif || s.fob || 0) * s.qty;
        else m[s.country].export += (s.fob || 0) * s.qty;
      }
      return m;
    }

    /** 各国市场势力份额（我/本土，两方口径；纯统计展示，不触账本、不改守恒）：
     *  - 累计需求  = demandBase × 运行天数（引擎需求基数，真实字段）
     *  - 我方渗透  = 玩家对该国累计出口货值 / 累计需求 —— 倾销能力越强
     *               （低价高量出口越多）→ 出口值越高 → 我方份额越高，随经营真实变化
     *  - 本土自给  = 100 − 我方渗透（小国开放经济：进口只补缺口，其余本土企业自给）
     *  暂不设计「对手国跨国企业」实体，故份额只有我/本土两方，两数合计恒为 100。 */
    marketShare() {
      const tm = this.tradeMatrix();
      const out = {};
      for (const c of this.countries) {
        const demand = c.demandBase * Math.max(1, this.e.day);
        const myVal = (tm[c.id] || {}).export || 0;
        const myPct = demand > 0 ? Math.min(100, Math.round((myVal / demand) * 100)) : 0;
        out[c.id] = {
          my: myPct,
          home: Math.max(0, 100 - myPct),
          demand: Math.round(demand),
          exportValue: Math.round(myVal * 100) / 100,
        };
      }
      return out;
    }

    toJSON() {
      return {
        freightIndex: this.freightIndex, seq: this.seq,
        shipments: this.shipments.map((s) => Object.assign({}, s)),
        bop: Object.assign({}, this.bop),
        foreignFactories: Object.assign({}, this.foreignFactories),
        factoryInvest: this.factoryInvest,
      };
    }
    fromJSON(d) {
      this.freightIndex = d.freightIndex; this.seq = d.seq;
      this.shipments = d.shipments.map((s) => Object.assign({}, s));
      this.bop = Object.assign({}, d.bop);
      this.foreignFactories = Object.assign({}, d.foreignFactories);
      this.factoryInvest = d.factoryInvest;
    }
  }

  root.GP = root.GP || {};
  root.GP.World = World;
  root.GP.WORLD_COUNTRIES = COUNTRIES;
  root.GP.WORLD_TYPE_LABEL = TYPE_LABEL;
  root.GP.WORLD_GOOD_LABEL = GOOD_LABEL;
  root.GP.domesticCost = domesticCost;
})(typeof window !== 'undefined' ? window : globalThis);
