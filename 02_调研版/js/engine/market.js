/* ============================================================
 * market.js — 市场撮合（P0：单一面包市场）
 *
 * 消费者按"代表性主体"处理（潮汐，不模拟个体）：
 *   总需求 = 基础需求 × 价格因素 × 收入因素 × 信心 × 随机波动
 *
 * 份额分配：价格越低越有吸引力（价格竞争力的幂函数），带随机扰动
 * 成交顺序：便宜者优先成交，受居民支付能力（现金）约束 ——
 *   "没钱就不买东西"是真实约束，不是装饰
 * ============================================================ */
(function (root) {
  'use strict';

  const Market = {
    REF_PRICE: 10,       // 参考价（物价指数基期）
    BASE_DEMAND: 380,    // 基准日需求（参考价下）
    ELASTICITY: 1.4,     // 需求价格弹性
    INCOME_BASE: 80000,  // 居民部门现金的"正常水位"
    FLOUR_BASE: 3,       // 面粉基准价（指令4 起由小麦价派生，此值仅作兜底）
    WHEAT_BASE: 1.5,     // 指令4：小麦（最上游原料）基准价
    FLOUR_MARGIN: 1.5,   // 指令4：外部磨粉的附加值（1 小麦→1 面粉的市场加价），小麦涨价会沿此传导到面粉

    /** 今日小麦基准价（最上游；引擎再叠加随机波动 / 剧本冲击 / 宏观成本乘数） */
    wheatBasePrice() { return this.WHEAT_BASE; },

    /** 今日面粉基准价（指令4：由小麦价 + 磨粉价差派生，保证上游传导自然涌现） */
    flourBasePrice() { return this.WHEAT_BASE + this.FLOUR_MARGIN; },

    /** 今日总需求（个面包） */
    demand(householdCash, avgPrice, rng, confidence) {
      if (confidence === undefined) confidence = 1; // P0 恒为1，P2 接情绪冲击
      const pf = Math.pow(this.REF_PRICE / Math.max(avgPrice, 1), this.ELASTICITY);
      const income = Math.min(1.3, Math.max(0.6, householdCash / this.INCOME_BASE));
      const noise = rng.range(0.92, 1.08); // 每日 ±8% 波动，重玩有变化、锁种子可复现
      return Math.max(0, Math.round(this.BASE_DEMAND * pf * income * confidence * noise));
    },

    /** 各企业吸引力权重（份额 ∝ (参考价/定价)^2 × 扰动） */
    weights(firms, rng) {
      const w = {};
      for (const f of firms) {
        if (!f.alive) { w[f.id] = 0; continue; }
        w[f.id] = Math.pow(this.REF_PRICE / Math.max(f.price, 1), 2) * rng.range(0.9, 1.1);
      }
      return w;
    },

    /** 按权重把总需求分配到各企业（返回 id -> 期望购买量，可为小数） */
    allocate(firms, totalDemand, weights) {
      const alive = firms.filter(f => f.alive);
      let wsum = 0;
      for (const f of alive) wsum += weights[f.id] || 0;
      const alloc = {};
      for (const f of alive) {
        alloc[f.id] = wsum > 0 ? totalDemand * ((weights[f.id] || 0) / wsum) : totalDemand / alive.length;
      }
      return alloc;
    },
  };

  root.GP = root.GP || {};
  root.GP.Market = Market;
})(typeof window !== 'undefined' ? window : globalThis);
