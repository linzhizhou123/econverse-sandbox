/* ============================================================
 * firm.js — 企业主体（玩家与 AI 共用同一套规则，包括破产规则）
 *
 * 企业是纯数据+自身行为，动钱必须通过传入的 ledger，
 * 不 import 其他模块 —— 模块间禁止直接互调（架构纪律）。
 *
 * P0 产业链：买面粉 → 雇工人烤面包 → 卖给居民
 * ============================================================ */
(function (root) {
  'use strict';

  // 全局经济常数（P0 写死；教学版将开放为可调参数）
  const CONST = {
    WAGE: 60,          // 每工人每日工资
    PRODUCTIVITY: 12,  // 每工人每日产量（个面包）
    PRICE_MIN: 6,      // 定价下限
    PRICE_MAX: 30,     // 定价上限
    DIVIDEND_BUFFER: 12000, // 现金超过此数部分分红给股东（居民）——回流快慢决定货币环流是否淤死
    FIXED_COST: 100,        // 每日固定开销（房租+水电，与工人数无关，第3章起生效）
    SEVERANCE_PER_WORKER: 60, // 每裁1人遣散费（1天工资）
    BREAD_SPOILAGE: 0.2,    // 面包隔夜损耗率（囤货有代价）
    BRANCH_COST: 8000,      // 开分店一次性投入（指令5：开新店沿用）
    BRANCH_BUILD_DAYS: 3,   // 分店建设期天数（期间只烧房租，无额外客流）
    // 指令5：多门店 + 中央厨房（规模经济核心）
    // 固定成本模型：每家"额外店"在无中央厨房时自带本地小厨房；建中央厨房后，本地小厨房取消，
    // 改为「单店房租 + 配送」+ 一笔共享的中央厨房固定（随门店数 N 摊薄）→ 单店成本随 N 下降。
    STORE_RENT: 120,          // 单店每日房租（有/无中央厨房都收）
    LOCAL_KITCHEN: 80,        // 无中央厨房时，每店自带本地小厨房的每日固定（与房租叠加）
    DELIVERY_PER_STORE: 30,   // 有中央厨房时，单店每日配送成本（从中央厨房运到店）
    CENTRAL_KITCHEN_COST: 6000, // 建中央厨房一次性投入
    CENTRAL_KITCHEN_FIXED: 80,  // 中央厨房每日固定（集中烘焙，一次，由全部门店摊薄）
    STORE_EXTRA_SALES: 55,    // 每家额外店每日额外客流（×需求冲击，营业期直接归玩家）
    // 指令4：产业链设施（自建上游 / 精加工）。自产比外购便宜，但需一次性投入 + 每日固定成本
    MILL_BUILD: 3000, MILL_FIXED: 25, MILL_VAR: 0.3,   // 磨坊：1 小麦→1 面粉，变动磨粉成本 +0.3（外购价差为 +1.5）
    FARM_BUILD: 4000, FARM_FIXED: 30, FARM_VAR: 1.0,   // 麦田：自产 1 小麦成本 1.0（市场小麦 1.5）
    PASTRY_BUILD: 3000, PASTRY_FIXED: 20, PASTRY_VAR: 2.0, // 糕点线：1 面包→1 糕点，变动加工 +2.0（糕点参考价 14 vs 面包 10）
    FOREIGN_FACTORY_COST: 10000, // 指令6：海外建厂一次性直接投资（资本金融账户流出）
  };

  class Firm {
    constructor(o) {
      this.id = o.id;                    // 'p' | 'a1' ...
      this.name = o.name;
      this.isPlayer = !!o.isPlayer;
      this.personality = o.personality;  // 'player'|'aggr'|'cons'|'follow'
      this.price = o.price || 10;
      this.workers = o.workers || 0;
      this.flourInv = o.flour ? [{ qty: o.flour, price: (o.flourPrice != null ? o.flourPrice : 0) }] : []; // 面粉库存（FIFO 分层：{qty, price}）
      this.bread = o.bread || 0;         // 面包库存（个）
      this.sales = 0;                    // 今日销量
      this.madeToday = 0;                // 今日产量（面粉→面包）
      this.revenue = 0;                  // 今日营收
      this.profit = 0;                   // 今日利润（营收-工资-消耗面粉成本）
      this.cash = 0;                     // 由账本同步（账本是唯一真相）
      this.alive = true;
      this.unpaidDays = 0;               // 连续发不出工资天数
      this.salesHist = [];               // 销量历史（AI 预期用）
      this.age = 0;                      // 存活天数
      this.pendingHires = 0;             // 待入职工人（招聘次日到岗）
      this.stores = 1;                   // 门店总数（含总店；指令5 多门店）
      this.storesBuilding = 0;           // 建设中的门店数（建设期只烧固定，无额外客流）
      this.centralKitchen = false;       // 是否启用中央厨房（指令5 规模经济开关）
      this.influence = 0;                // 系统影响力权重（= 营收份额滚动均值，0~1；指令2）
      // 指令4：产业链设施与库存（自建上游 / 精加工；默认全部外购，玩家/AI 可逐步自建）
      this.facilities = { mill: false, farm: false, pastry: false };
      this.pastry = 0;                   // 糕点库存（个）
      // 销售模式：'auto'（自动，引擎每日替企业卖出）| 'manual'（手动，玩家自己决定卖国内还是出口）
      // 手动模式下引擎市场撮合跳过该企业，由玩家主动发 sellDomestic / exportGoods 清库存
      this.salesMode = o.salesMode || 'auto';
    }

    /** 近 3 日平均销量 = AI 对明日销量的朴素预期 */
    expectedSales() {
      const h = this.salesHist.slice(-3);
      if (!h.length) return 30;
      return h.reduce((a, b) => a + b, 0) / h.length;
    }

    /** 面粉总库存（个）——对外仍暴露 .flour，向后兼容 UI / 引擎读取 */
    get flour() {
      let q = 0;
      for (const l of this.flourInv) q += l.qty;
      return q;
    }

    /** 入库：记录这批面粉的买入价（FIFO 分层） */
    addFlour(qty, price) {
      if (qty > 0) this.flourInv.push({ qty, price: price || 0 });
    }

    /** 重置库存（初始 / 破产重启的赠予库存，成本记 0） */
    resetFlour(qty, price) {
      this.flourInv = qty > 0 ? [{ qty, price: price || 0 }] : [];
    }

    /** 按 FIFO（先买先吃）消耗 upTo 个面粉，返回这些面粉的成本 */
    consumeFlour(upTo) {
      let need = upTo, cost = 0;
      while (need > 0 && this.flourInv.length) {
        const layer = this.flourInv[0];
        const take = Math.min(layer.qty, need);
        cost += take * layer.price;
        layer.qty -= take; need -= take;
        if (layer.qty <= 0) this.flourInv.shift();
      }
      return cost;
    }

    /** 当前库存的加权平均买入价（UI 成本线用；无库存返回 null） */
    avgFlourCost() {
      let q = 0, c = 0;
      for (const l of this.flourInv) { q += l.qty; c += l.qty * l.price; }
      return q > 0 ? c / q : null;
    }

    /** 单个面包的成本（面粉价由引擎传入） */
    unitCost(flourPrice) {
      return flourPrice + CONST.WAGE / CONST.PRODUCTIVITY;
    }

    /** 今日总成本（发出去的工资 + 买面粉花的钱，由引擎记账后回填） */
    // profit = revenue - costToday，引擎在 step 内回填

    /** 序列化（快照用） */
    toJSON() {
      return {
        id: this.id, name: this.name, isPlayer: this.isPlayer,
        personality: this.personality, alive: this.alive,
        cash: Math.round(this.cash * 100) / 100,
        workers: this.workers, flour: this.flour, flourAvgCost: this.avgFlourCost(), bread: this.bread,
        price: this.price, sales: this.sales, madeToday: this.madeToday,
        revenue: Math.round(this.revenue * 100) / 100,
        profit: Math.round(this.profit * 100) / 100,
        unpaidDays: this.unpaidDays, age: this.age,
        stores: this.stores, storesBuilding: this.storesBuilding,
        centralKitchen: this.centralKitchen,
        influence: Math.round((this.influence || 0) * 1000) / 1000,
        facilities: Object.assign({}, this.facilities), pastry: this.pastry,
        salesMode: this.salesMode,
        markup: Math.round((this.markup || 0) * 1000) / 1000,   // 指令8：垄断加价
        antitrustHit: !!this.antitrustHit,
      };
    }

    /** 指令5：门店层每日固定成本（不含企业基础固定 FIXED_COST=100，不含产业链设施固定）。
     *  这是规模经济的不变量来源：建中央厨房后，本地小厨房(LOCAL_KITCHEN)取消，
     *  改为「单店房租+配送」+ 一笔共享中央厨房固定，随门店数摊薄。 */
    storeFixedDaily() {
      const extra = Math.max(0, this.stores - 1); // 额外店数（总店的基础固定已由企业 FIXED_COST 覆盖）
      if (this.centralKitchen) {
        return extra * (CONST.STORE_RENT + CONST.DELIVERY_PER_STORE) + CONST.CENTRAL_KITCHEN_FIXED;
      }
      return extra * (CONST.STORE_RENT + CONST.LOCAL_KITCHEN);
    }

    /** 指令5：单店平均门店固定成本（含共享中央厨房摊薄），用于规模经济展示/测试 */
    perStoreFixed() {
      const n = Math.max(1, this.stores);
      return (this.storeFixedDaily() + CONST.FIXED_COST) / n; // 把企业基础固定也摊到单店，便于对比
    }
  }

  Firm.CONST = CONST;
  root.GP = root.GP || {};
  root.GP.Firm = Firm;
})(typeof window !== 'undefined' ? window : globalThis);
