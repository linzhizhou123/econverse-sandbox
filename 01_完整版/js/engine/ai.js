/* ============================================================
 * ai.js — AI 企业决策（人格化规则，简单透明可讲解）
 *
 * 【单人沙盘用 · 三种基础人格】
 * 激进 aggr ：低价抢份额、大量备货、满员雇佣 → 繁荣时最猛，危机时最惨
 * 保守 cons ：高毛利定价、少备货、少雇人 → 赚得慢但活得久
 * 跟随 follow：盯着市场均价走，市场啥样它啥样 → 放大趋势
 *
 * 【课堂对战用 · 四种策略人格】（见 arena.js）
 * 高价 premium      ：高价高毛利、少备货、产能克制 → 份额小但单价厚，现金最稳
 * 低价 lowprice     ：贴成本抢客、重备货、超配产能 → 份额第一，但毛利薄、货损重
 * 扩产 expansion    ：跟随定价、超配产能、有钱就开店 → 规模效应 vs 固定成本刚性
 * 保守 conservative ：温和定价、低储备、绝不扩张 → 活得最久，做不大
 *
 * 四种人格构成"冲突三角"：没有一种是全对的，这正是课堂讨论的燃料。
 *
 * 玩家的"托管"模式也走这里（用跟随人格）。
 * 依据《单人系统动态化设计》：AI 用满意化规则而非完美优化（有限理性）。
 * ============================================================ */
(function (root) {
  'use strict';

  const AI = {
    /** 夹紧到 [lo, hi] */
    _clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); },

    /**
     * 为一家 AI 企业生成今日计划
     * 定价全部锚定在"成本加成区间"内，防止相对定价规则在需求收缩时
     * 形成涨价棘轮（无头测试发现的滞胀死局），这是基线稳定的关键约束。
     * @param firm  企业对象
     * @param world { avgPrice 昨日市场均价, flourPrice 今日面粉价 }
     * @returns { price, flourTarget 目标面粉库存, workerTarget 目标工人数 }
     */
    decide(firm, world) {
      const { WAGE, PRODUCTIVITY } = root.GP.Firm.CONST;
      const cost = world.flourPrice + WAGE / PRODUCTIVITY; // 单位成本
      const exp = Math.max(10, firm.expectedSales());       // 预期明日销量
      const C = this._clamp.bind(this);
      const round = (x) => Math.round(x * 10) / 10;

      // ── 库存刹车（满意化规则的关键一环）────────────────────
      // 没有这一条会形成死亡螺旋：AI 只看"卖了多少"，而销量 = min(产能, 分配需求)。
      // 只要产能还没超过分配需求，销量就等于产能 → 预期销量上涨 → 继续招人 → 产能继续涨，
      // 直到某天产能越过需求，库存一夜堆积，工资和面粉白付（实测可把工人堆到 31 人、日亏 639）。
      // 真实企业看的是库存周转，不是"昨天卖光了没"。库存够卖一天多就停止扩产并回撤。
      // 判定用两个证据：① 库存天数偏高；② 昨天烤的没卖光（madeToday > sales）。
      // 单看库存天数会漏判——面包每天烂 20%，积压根本攒不到高位就蒸发了，
      // 但"产量 > 销量"这个事实每天都留着，是产能过剩最直接的证据。
      const inv = firm.bread || 0;
      const invDays = exp > 0 ? inv / exp : 0;
      const overhang = (firm.madeToday || 0) > 0 && (firm.madeToday || 0) > (firm.sales || 0);
      const BRAKE = invDays > 0.8 || overhang;

      const plan = (function () {
      switch (firm.personality) {
        case 'aggr': // 激进：贴着成本抢客（但绝不亏本卖），备 3 天货，超配 25% 产能
          return {
            price: round(C(world.avgPrice * 0.87, cost * 1.02, cost * 1.30)),
            flourTarget: exp * 3,
            workerTarget: Math.ceil(exp * 1.25 / PRODUCTIVITY),
          };
        case 'cons': // 保守：高毛利定价，备 1.5 天货，留 15% 产能余量
          return {
            price: round(C(world.avgPrice * 1.06, cost * 1.30, cost * 1.55)),
            flourTarget: exp * 1.5,
            workerTarget: Math.ceil(exp * 0.85 / PRODUCTIVITY),
          };
        case 'follow': // 跟随：贴着均价走（同样锚定成本区间）
        default:
          return {
            price: round(C(world.avgPrice, cost * 1.05, cost * 1.35)),
            flourTarget: exp * 2,
            workerTarget: Math.ceil(exp / PRODUCTIVITY),
          };

        /* ── 课堂对战四种策略人格 ──────────────────────────
         * 设计原则：四者在同一套约束下（成本锚定、每日±1人招聘摩擦、20%隔夜损耗）
         * 必须能跑出可辨识的差异，否则课堂上没有讨论素材。
         * 差异来自三个旋钮：定价加成、备货天数、产能倍率。外加"是否扩张"。
         */
        /* ★ 产能倍率全部 ≥ 0.95，不能小于 1（除保守的 0.95）——这是踩过坑后定的：
         * expectedSales() 返回的是"昨天卖了多少"，而销量 = min(产能, 分配需求)。
         * 若产能目标 = 销量 × 0.7，就会陷入低水平陷阱：卖 24 → 目标 2 人 → 产能 24 → 又卖 24。
         * 高价组因此被锁死在 2 个工人，等于主动放弃九成市场，那不是"高价策略"，
         * 是自我阉割，跑出来的数据也没有讨论价值。
         * 正确做法：产能略高于历史销量做试探性扩张，让销量由"价格决定的需求分配"
         * 来决定——需求不足时刹车机制会自动把产能压回来。四种策略的区别应当
         * 体现在"定价"和"是否扩张"上，而不是谁的产能被自己掐死。
         */
        case 'premium': // 高价：单价最厚，份额由高价自然限制，但能卖多少就卖多少
          return {
            price: round(C(world.avgPrice * 1.16, cost * 1.34, cost * 1.75)),
            flourTarget: exp * 1.6,
            workerTarget: Math.ceil(exp * 1.05 / PRODUCTIVITY),
          };
        case 'lowprice': // 低价：贴着成本抢份额，薄利靠量补
          return {
            price: round(C(world.avgPrice * 0.84, cost * 1.02, cost * 1.22)),
            flourTarget: exp * 2.0,
            workerTarget: Math.ceil(exp * 1.15 / PRODUCTIVITY),
          };
        case 'expansion': // 扩产：跟随定价，产能与备货都最激进 —— 规模效应 vs 固定成本刚性
          return {
            price: round(C(world.avgPrice * 0.98, cost * 1.05, cost * 1.32)),
            flourTarget: exp * 2.4,
            workerTarget: Math.ceil(exp * 1.45 / PRODUCTIVITY),
          };
        case 'conservative': // 保守：温和定价、低储备、产能刻意留余量，绝不扩张
          return {
            price: round(C(world.avgPrice * 1.05, cost * 1.28, cost * 1.52)),
            flourTarget: exp * 1.5,
            workerTarget: Math.ceil(exp * 0.95 / PRODUCTIVITY),
          };
      }
      })();

      // 刹车生效：停止扩产并回撤 1 人，备货砍到 0.6 天（先把积压卖掉）
      if (BRAKE) {
        plan.workerTarget = Math.min(plan.workerTarget, Math.max(1, (firm.workers || 1) - 1));
        plan.flourTarget = exp * 0.6;
      }
      return plan;
    },

    /** 课堂对战人格的中文名与一句话教学定位（UI 与讲解卡共用） */
    PERSONA: {
      premium:      { name: '高价策略', short: '高价', color: '#d4af37', creed: '卖得少但要卖得贵，靠单位毛利赚钱', risk: '份额被挤掉，规模起不来' },
      lowprice:     { name: '低价策略', short: '低价', color: '#dc2626', creed: '薄利多销，用价格换市场份额',     risk: '毛利太薄，遇到成本冲击先亏' },
      expansion:    { name: '扩产策略', short: '扩产', color: '#3b82f6', creed: '押注规模，有钱就开新店',         risk: '固定成本刚性，需求一掉就被压死' },
      conservative: { name: '保守策略', short: '保守', color: '#059669', creed: '不借钱不扩张，先活下来',         risk: '活得久但做不大，错过繁荣期' },
    },

    /**
     * 课堂对战：人格是否要在今天做资本开支（扩产）。
     * 只有 expansion 会扩张——这是它与"跟随"人格唯一的本质区别，
     * 也是课堂上"规模效应 vs 固定成本"这组矛盾的具象化。
     * @returns null | { type:'openStore' } | { type:'openCentralKitchen' }
     */
    invest(firm, engine) {
      if (firm.personality !== 'expansion') return null;
      const cash = engine.ledger.balance('firm:' + firm.id);
      // 门槛必须与现金的现实区间匹配：AI 借款规则会把现金维持在 12000 附近
      // （低于 12000 就借 4000），所以门槛设 10000 —— 设成 14000 的话永远够不着，
      // 扩产组会"一店不开"，整个策略退化成跟随人格。
      // 中央厨房：门店够多才划算（摊薄固定成本），优先于继续开店
      if (!firm.centralKitchen && firm.stores >= 3 && cash > 10000) return { type: 'openCentralKitchen' };
      // 开新店：一次性 8000，留一点运营现金再投资。
      // 上限定为 3 家：实测开满 4 家时扩产组累计利润 1.8 万、是第二名的 7 倍，
      // 课堂上会变成"扩产就是标准答案"，讨论空间反而没了。3 家足够体现规模效应，
      // 又不会让其他三组显得毫无意义。
      if (firm.stores < 3 && cash > 10000) return { type: 'openStore' };
      return null;
    },
  };

  root.GP = root.GP || {};
  root.GP.AI = AI;
})(typeof window !== 'undefined' ? window : globalThis);
