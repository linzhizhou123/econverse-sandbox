/* ============================================================
 * theory.js — 理论匹配器（部件②，★核心，纯逻辑零副作用）
 *
 * 知识库 18 条：玩家操作 → 现象 → 课本理论（含出处）。
 * 规则两档触发：windowDays=0 立即型 / N 观察窗口型。
 * 防刷屏：命中一次入 pendingTheories + hitTheories（一局只弹一次）。
 * 纪律：when 只读引擎既有数据（snapshot / macro.history / bank / world / policy）；
 *       不新增引擎机制、不调账本、不改守恒。
 * ============================================================ */
(function (root) {
  'use strict';

  const domCost = root.GP.domesticCost;

  /* ---------- 工具 ---------- */
  // 窗口内是否有 on 类型决策。立即型（windowDays 0/undefined）按最近 1 天算：
  // command 成功在 step 前记日志（day=N），step 后 day=N+1，故起点用 e.day-1。
  function hasOp(e, on, windowDays) {
    const winStart = e.day - Math.max(1, windowDays || 1);
    return e.decisionLog.some(d => d.day >= winStart && on.includes(d.type));
  }
  // 窗口内 on 类型决策的某参数累计（如 qty）
  function sumOpParam(e, on, windowDays, key) {
    const winStart = e.day - Math.max(1, windowDays || 1);
    return e.decisionLog
      .filter(d => d.day >= winStart && on.includes(d.type))
      .reduce((s, d) => s + (Number((d.params || {})[key]) || 0), 0);
  }
  // priceIndex 相对 N 天前的涨幅（macro.history 提供逐日 priceIndex）
  function priceRise(e, days) {
    const now = e.snapshot().market.priceIndex;
    const h = e.macro.history || [];
    const past = [...h].reverse().find(x => x.day <= e.day - days);
    const base = past ? past.priceIndex : h.length ? h[h.length - 1].priceIndex : now;
    return base > 0 ? (now / base - 1) : 0;
  }
  function welfareDwl(e) {
    try {
      const ft = e.world.freeTradeUnitPrice('bread');
      const wf = e.policy.welfare(ft.price, 'bread');
      return wf ? wf.dwl : 0;
    } catch (err) { return 0; }
  }

  /* ---------- 知识库（19 条） ----------
   * 规则字段约定：
   *   - on: 触发操作类型数组（matchAll 据此缩小检查范围）
   *   - windowDays: 回溯窗口天数
   *   - when(e): 命中条件（返回 true 则自动弹理论）
   *   - kw: 关键词数组（因果链「看理论」按钮据此检索）
   *   - keywordOnly: 仅关键词触发，不自动弹（when 恒返回 false）
   */
  const THEORY_RULES = [
    {
      id: 'export_inflation', on: ['exportGoods'], windowDays: 5,
      // 阈值 60：5 天累计出口 60+ 且物价涨 2%+（教学可达、不刷屏；任务书允许微调）
      when(e) { return priceRise(e, 5) > 0.02 && sumOpParam(e, ['exportGoods'], 5, 'qty') >= 60; },
      title: '需求拉动型通胀（出口版）',
      explain: '你大量向外输出商品，国内供给减少，买家抢购推高国内物价——这就是需求拉动型通胀。',
      deep: '现实中，产油国/出口大国常因出口旺盛而国内通胀（荷兰病的一种侧面）。',
      book: '国际经济学 · 通货膨胀',
    },
    {
      id: 'money_creation', on: ['borrow'], windowDays: 0,
      when(e) { return hasOp(e, ['borrow'], 0); },
      kw: ['货币创造', '借款', '借钱', '放贷', '银行'],
      title: '内生货币创造',
      explain: '银行放贷不是把你的存款借给别人——它直接在账本上凭空多出一笔钱，货币总量 M 随之上升。',
      deep: '这就是"贷款创造存款"：还贷时这笔钱又被抹掉。M = M0 + 净放贷。另一种借钱方式是「金融 → 资本市场 → 发行债券」，那是直接融资：钱只是从居民手里转到企业，不增不减货币总量。',
      book: '货币银行学 · 货币供给',
    },
    {
      id: 'money_destruction', on: ['repay'], windowDays: 0,
      when(e) { return hasOp(e, ['repay'], 0); },
      kw: ['货币消灭', '还贷', '核销', '还款', '紧缩'],
      title: '货币消灭（还贷紧缩）',
      explain: '还贷时，银行把借出去的货币从账上抹掉——街上流通的钱变少，是"扩张的镜像"。',
      deep: '全街集中还贷 → 货币紧缩 → 物价承压（与借贷潮正好相反）。',
      book: '货币银行学 · 货币供给',
    },
    {
      id: 'deadweight_tariff', on: ['setPolicy'], windowDays: 3,
      when(e) { return e.policy.tariffPct >= 0.2 && welfareDwl(e) > 0; },
      title: '哈伯格三角（无谓损失）',
      explain: '关税保护了国内生产者，但消费者付出更高价格，中间凭空蒸发的部分叫无谓损失——保护有代价。',
      deep: '福利图上四块：消费者剩余↓、生产者剩余↑、政府收入↑、无谓损失（谁也没拿到）。',
      book: '国际贸易 · 关税福利',
    },
    {
      id: 'comparative_advantage', on: ['importGoods'], windowDays: 5,
      when(e) { return hasOp(e, ['importGoods'], 5); },
      title: '比较优势与国际分工',
      explain: '从禀赋最合适的国家进口便宜原料，比自己生产更划算——这就是比较优势：各干自己最擅长的，再交换。',
      deep: '利穗国小麦便宜是资源禀赋；你买它的小麦、卖你的面包，双方都变好。',
      book: '国际贸易理论',
    },
    {
      id: 'devaluation_export', on: ['setFx'], windowDays: 5,
      when(e) {
        const fxDec = [...e.decisionLog].reverse().find(d => d.type === 'setFx');
        // 比较 setFx 操作前后汇率方向：操作后 fx > 操作前 fx = 玩家贬值
        return fxDec && fxDec.prevWorld && fxDec.world.fx > fxDec.prevWorld.fx && sumOpParam(e, ['exportGoods'], 5, 'qty') > 0;
      },
      title: '本币贬值促进出口',
      explain: '本币贬值后，你的商品对外变便宜，出口竞争力上升——贬值是出口的助推器。',
      deep: '汇率上升（本币贬值）→ 外国买家花更少的本币就能买走你的货。',
      book: '国际金融 · 汇率',
    },
    {
      id: 'appreciation_import', on: ['setFx'], windowDays: 5,
      when(e) {
        const fxDec = [...e.decisionLog].reverse().find(d => d.type === 'setFx');
        // 比较 setFx 操作前后汇率方向：操作后 fx < 操作前 fx = 玩家升值
        return fxDec && fxDec.prevWorld && fxDec.world.fx < fxDec.prevWorld.fx && sumOpParam(e, ['importGoods'], 5, 'qty') > 0;
      },
      title: '本币升值促进进口',
      explain: '本币升值后，进口商品变便宜——升值让"买买买"更划算。',
      deep: '汇率下降（本币升值）→ 海外商品折成本币更少。',
      book: '国际金融 · 汇率',
    },
    {
      id: 'diminishing_returns', on: ['hire'], windowDays: 3,
      when(e) {
        const hire = [...e.decisionLog].reverse().find(d => d.type === 'hire');
        const me = e.snapshot().firms[0];
        return hire && me && me.sales <= (hire.me.sales || 0) && me.workers > (hire.me.workers || 0);
      },
      kw: ['雇工', '裁员', '招人', '用工', '工人', '边际'],
      title: '边际报酬递减',
      explain: '多雇的工人没有带来更多销量——追加的投入，效果会递减，直到"再投就亏"。',
      deep: '任何生意都有个"刚刚好"的规模：第 4 个工人多卖几个，第 8 个可能一个都多卖不了。',
      book: '微观经济学 · 生产论',
    },
    {
      id: 'leverage_effect', on: ['borrow', 'openStore'], windowDays: 5,
      when(e) {
        const me = e.snapshot().firms[0];
        return e.macro.demandMultiplier < 1 && me && me.profit < 0 && hasOp(e, ['borrow', 'openStore'], 5);
      },
      kw: ['杠杆', '负债', '借', '双刃'],
      title: '杠杆的双刃',
      explain: '坏日子里，负债越多摔得越狠：收入塌了，利息和固定成本却一分不少——杠杆放大赚，也放大亏。',
      deep: '好日子它是摇钱树，坏日子它变成吞金兽。',
      book: '公司金融 · 资本结构',
    },
    {
      id: 'economies_of_scale', on: ['openCentralKitchen'], windowDays: 0,
      when(e) {
        const me = e.snapshot().firms[0];
        return me && (me.stores || 1) >= 2;
      },
      title: '规模经济',
      explain: '中央厨房把固定成本摊到多家店：店越多，单店成本越低——规模经济。',
      deep: '固定成本（房租/设备）不随产量变，摊得越薄越划算。',
      book: '微观经济学 · 成本论',
    },
    {
      id: 'vertical_integration', on: ['buildFacility'], windowDays: 0,
      when(e) {
        const s = e.snapshot();
        const me = e.firmById('p');
        return me && me.facilities && me.facilities.mill &&
          s.chain && s.chain.flourSelf != null && s.chain.flourSelf < s.chain.flourMarket;
      },
      title: '纵向一体化',
      explain: '自建磨坊后，自产面粉成本低于外购——把供应链关键环节握在自己手里，抢回成本定价权。',
      deep: '后向一体化（买上游）控成本、稳供应；代价是一次性投入大。',
      book: '产业组织理论',
    },
    {
      id: 'credit_cycle', on: ['borrow', 'hire', 'fire'], windowDays: 10,
      when(e) {
        const hot = ['overheat', 'recession', 'depression'];
        return hot.includes(e.macro.phase) && hasOp(e, ['borrow', 'hire', 'fire'], 10);
      },
      kw: ['信贷周期', '过热', '衰退', '萧条', '繁荣', '周期'],
      title: '信贷周期',
      explain: '繁荣期大家借钱扩张 → 过热 → 转冷后收入不够还债 → 更冷。借得越多，摔得越狠。',
      deep: '"稳定本身制造不稳定"——好日子越长，胆子越大，离悬崖越近。',
      book: '宏观经济学 · 经济周期',
    },
    {
      id: 'business_cycle', on: [], windowDays: 0,
      when(e) { return false; },  // keywordOnly：仅用于因果链「看理论」关键词匹配，不自动弹
      keywordOnly: true,           // 标记：本规则只经 kw 关键词检索触发（openByKeyword），不进 matchAll 自动弹出
      title: '经济周期（复苏→繁荣→过热→衰退→萧条）',
      explain: '经济像四季轮转：复苏时生意好做，繁荣时大家一起借钱花钱，过热时物价飞涨、成本吃紧，转冷后需求萎缩、信贷收紧。每一次宏观变化，几乎都能追溯到某次借贷或用工的微观操作。',
      deep: '繁荣期借贷扩张→杠杆堆高→转冷时收入不够还债→衰退更深。所以「稳定本身制造不稳定」。',
      book: '宏观经济学 · 经济周期',
      kw: ['市场趋势', '复苏', '繁荣', '过热', '衰退', '萧条', '惯性延续', '周期', '趋势'],
    },
    {
      id: 'monopoly_power', on: ['acquireFirm', 'issueIPO'], windowDays: 5,
      when(e) {
        const me = e.snapshot().firms[0];
        return me && me.influence >= 0.4 && sumOpParam(e, ['setPrice'], 5, 'price') > 0;
      },
      title: '市场势力与定价权',
      explain: '市占率越高，你越敢定高价——市场势力 = 定价权。但注意，反垄断盯着呢。',
      deep: '垄断加价 0→30% 随市占率上升；"一家独大"最终伤害顾客。',
      book: '产业组织 · 垄断',
    },
    {
      id: 'antitrust_penalty', on: ['acquireFirm', 'issueIPO'], windowDays: 0,
      when(e) {
        const me = e.snapshot().firms[0];
        return me && me.antitrustHit === true;
      },
      title: '反垄断监管',
      explain: '市占率越过阈值，反垄断介入、罚没超额利润——监管防止"一家独大"吃掉竞争。',
      deep: '反垄断法是竞争的朋友：并购要申报，滥用支配地位要处罚。',
      book: '产业组织 · 监管',
    },
    {
      id: 'fiscal_multiplier', on: ['setPolicy'], windowDays: 5,
      when(e) { return e.policy.fiscalSpend > 0; },
      title: '财政乘数',
      explain: '政府支出每花一块钱，会通过"谁收到谁再花"层层放大，拉动远超 1 倍的需求。',
      deep: '财政支出的钱来自关税收入（余额内），不是凭空印的——是转移，不是创造。',
      book: '宏观经济学 · 财政政策',
    },
    {
      id: 'taylor_stabilizer', on: ['setPolicy'], windowDays: 5,
      when(e) { return e.policy.taylorRule === true; },
      title: '泰勒规则（自动稳定器）',
      explain: '央行按泰勒规则自动加息抗通胀：通胀越高、利率越紧——机器自动踩刹车。',
      deep: '利率政策不是拍脑袋，而是"通胀偏离目标越远，加息越多"的规则。',
      book: '宏观经济学 · 货币政策',
    },
    {
      id: 'crisis_contagion', on: [], windowDays: 5,
      when(e) {
        return e.world.freightIndex > 1.5 &&
          (e.events || []).some(ev => ev.type === 'crisis');
      },
      title: '危机跨国传染',
      explain: '危机不会停在国境线：银行危机 → 金融通道传染伙伴国 + 贸易通道推高运价 → 各国成本普涨。',
      deep: '双通道传染：贸易联系（运价/需求）+ 金融联系（风险升水）。',
      book: '国际金融 · 危机',
    },
    {
      id: 'fdi_repatriation', on: ['buildForeignFactory'], windowDays: 0,
      when(e) { return hasOp(e, ['buildForeignFactory'], 0); },
      title: '国际直接投资（FDI）',
      explain: '海外建厂是直接投资：资本流出（KA 借方），换来子公司每日汇回利润（经常账户贷方）+ 产地折扣。',
      deep: 'FDI 不是"买股票"（那是热钱），而是建厂经营——收益稳定、风险也更重。',
      book: '国际金融 · 资本账户',
    },
  ];

  class Theory {
    constructor(engine) { this.e = engine; }

    /* 每日匹配：遍历规则 → 窗口条件 → 命中入队（防刷屏） */
    matchAll(e) {
      if (!e || !e.hitTheories || !e.pendingTheories) return;
      for (const r of THEORY_RULES) {
        if (r.keywordOnly) continue;             // 仅关键词触发的规则，不参与自动弹出
        if (e.hitTheories.has(r.id)) continue;
        let hit = false;
        try { hit = r.when(e); } catch (err) { hit = false; }
        if (!hit) continue;
        e.hitTheories.add(r.id);
        e.pendingTheories.push({
          id: r.id, title: r.title, explain: r.explain,
          deep: r.deep || '', book: r.book, day: e.day,
        });
      }
    }
  }

  root.GP = root.GP || {};
  root.GP.Theory = Theory;
  root.GP.THEORY_RULES = THEORY_RULES;
})(typeof window !== 'undefined' ? window : globalThis);
