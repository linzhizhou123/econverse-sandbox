/* ============================================================
 * achievements.js — 知识绑定成就系统（引擎层，判定纯逻辑零副作用）
 *
 * 12 个成就全部"知识绑定"：每条附经济学解释 + 课本出处（解释即教学内容，
 * 未解锁也可见）。checkAll 每日判定（引擎挂钩点 B），命中只入 pendingAchievements，
 * 不碰 localStorage（持久化/弹卡由 UI 层 achievements-ui.js 负责）。
 * 纪律：check 只读引擎既有数据（snapshot/macro/world/bank/decisionLog）；
 *       不调账本、不新增机制、不改守恒。
 * ============================================================ */
(function (root) {
  'use strict';

  /* 无谓损失（复用 theory.js 语义：自由贸易均衡 vs 关税后的福利损失） */
  function welfareDwl(e) {
    try {
      const ft = e.world.freeTradeUnitPrice('bread');
      const wf = e.policy.welfare(ft.price, 'bread');
      return wf ? wf.dwl : 0;
    } catch (err) { return 0; }
  }

  const ACHIEVEMENTS = [
    {
      id: 'stagflation', name: '滞胀亲历者', icon: '🌋',
      desc: '通胀与衰退同时降临：物价在高位，经济却在收缩。1970 年代石油危机后，经济学家用"滞胀"形容这个悖论——传统政策两难：压通胀加深衰退，救衰退推高通胀。',
      book: '宏观经济学 · 滞胀与供给冲击',
      check(e) { const m = e.snapshot().macro; return m.inflation >= 8 && ['recession', 'depression'].includes(m.phase); },
    },
    {
      id: 'money_magician', name: '货币魔术师', icon: '💸',
      desc: '一局内货币总量 M 增长超过五成。货币不是"印出来"的，而是银行放贷时在账本上凭空创造（存款派生）——信贷扩张就是货币扩张。',
      book: '货币银行学 · 货币供给',
      check(e) { return e.ledger.moneySupply() >= e.M0 * 1.5; },
    },
    {
      id: 'comparative_apprentice', name: '比较优势学徒', icon: '🌾',
      desc: '从至少 3 个不同国家完成进口。各国资源禀赋不同，从禀赋最合适的国家买原料比自己生产更划算——各干自己最擅长的，再交换，双方都变好。',
      book: '国际贸易理论 · 比较优势',
      check(e) {
        const c = new Set((e.decisionLog || []).filter(d => d.type === 'importGoods' && d.params && d.params.country).map(d => d.params.country));
        return c.size >= 3;
      },
    },
    {
      id: 'export_champion', name: '出口冠军', icon: '📦',
      desc: '单日出口货值达到 10000。出口导向型增长靠的是外部需求：内需不够，海外来凑——贸易顺差让本币升值压力与外汇储备积累相伴而来。',
      book: '国际贸易 · 贸易平衡',
      check(e) { return e.lastExport * e.avgPrice >= 10000; },
    },
    {
      id: 'tariff_czar', name: '关税沙皇', icon: '🛃',
      desc: '关税提到 30% 以上且出现无谓损失。关税保护了国内生产者，但消费者付出更高价格，中间凭空蒸发的部分（哈伯格三角）就是保护的成本——关税是双刃剑。',
      book: '国际贸易 · 关税福利',
      check(e) { return e.policy.tariffPct >= 0.3 && welfareDwl(e) > 0; },
    },
    {
      id: 'leverage_knight', name: '杠杆骑士', icon: '⚖️',
      desc: '累计借款达到 50000。金融杠杆放大收益，也放大风险：好日子它是摇钱树，坏日子它变成吞金兽——借得越多，摔得越狠。',
      book: '公司金融 · 资本结构',
      check(e) {
        const total = (e.decisionLog || []).filter(d => d.type === 'borrow').reduce((s, d) => s + (Number((d.params || {}).qty) || 0), 0);
        return total >= 50000;
      },
    },
    {
      id: 'market_giant', name: '巨头', icon: '🏛',
      desc: '系统影响力达到 40%。市占率越高，你越敢定高价——市场势力 = 定价权。但注意：垄断加价伤害消费者，反垄断监管正盯着你。',
      book: '产业组织 · 垄断',
      check(e) { const f = e.snapshot().firms[0]; return f && f.influence >= 0.4; },
    },
    {
      id: 'antitrust_target', name: '反垄断目标', icon: '⚡',
      desc: '被反垄断罚款。市场支配地位被认定为滥用时，监管介入、罚没超额利润——反垄断法是竞争的朋友：保护消费者，也保护后来者。',
      book: '产业组织 · 监管',
      check(e) { const f = e.snapshot().firms[0]; return f && f.antitrustHit === true; },
    },
    {
      id: 'crisis_survivor', name: '危机幸存者', icon: '🚨',
      desc: '在运价飙升（>2 倍）或银行恐慌中活下来。危机面前，流动性比利润更重要：现金是氧气——平时看不见，断供才知道命都靠它。',
      book: '国际金融 · 危机与流动性管理',
      check(e) { return (e.world.freightIndex > 2 || e.bank.mood === 'panic') && e.player.alive; },
    },
    {
      id: 'cycle_watcher', name: '周期玩家', icon: '🎢',
      desc: '亲眼经历至少 3 次宏观阶段切换。经济沿复苏→繁荣→过热→衰退→萧条轮动，借得越多摔得越狠——看懂周期，才能穿越周期。',
      book: '宏观经济学 · 经济周期',
      check(e) { return this._phaseSwitches >= 3; },
    },
    {
      id: 'globalization_engineer', name: '全球化工程师', icon: '🌍',
      desc: '在至少 2 个国家建成海外工厂。海外建厂是国际直接投资（FDI）：资本流出换来源源不断的利润汇回与产地折扣——把工厂开到离市场最近的地方。',
      book: '国际金融 · 资本账户',
      check(e) { return Object.keys(e.world.foreignFactories).length >= 2; },
    },
    {
      id: 'steady_hand', name: '理性玩家', icon: '🧭',
      desc: '连续 30 天盈利。稳健经营的本质是风险控制：不追涨杀跌、不赌单一策略——每天赚一点，复利是时间的朋友。',
      book: '微观经济学 · 企业家决策',
      check(e) { return this._profitStreak >= 30; },
    },
  ];

  class Achievements {
    constructor(engine) {
      this.e = engine;
      this._unlocked = new Set();   // 本局已解锁成就（防刷屏：一条一局一次）
      this._profitStreak = 0;       // 连续盈利天数（steady_hand 用）
      this._phaseSwitches = 0;      // 阶段切换次数（cycle_watcher 用）
      this._lastPhase = null;
    }

    /* 每日判定（引擎挂钩点 B 调用；只读状态 + 实例计数，零记账） */
    checkAll(e) {
      if (!e) return;
      // 实例计数（不写引擎字段）：连续盈利 / 阶段切换
      try {
        const p = e.player;
        this._profitStreak = (p && p.profit > 0) ? this._profitStreak + 1 : 0;
        const cur = e.macro.phase;
        if (this._lastPhase && cur !== this._lastPhase) this._phaseSwitches++;
        this._lastPhase = cur;
      } catch (err) { /* 静默 */ }
      for (const a of ACHIEVEMENTS) {
        if (this._unlocked.has(a.id)) continue;
        let hit = false;
        try { hit = a.check.call(this, e); } catch (err) { hit = false; }
        if (!hit) continue;
        this._unlocked.add(a.id);
        e.pendingAchievements.push({
          id: a.id, name: a.name, icon: a.icon, desc: a.desc, book: a.book, day: e.day,
        });
      }
    }

    unlocked() { return Array.from(this._unlocked); }
  }

  root.GP = root.GP || {};
  root.GP.Achievements = Achievements;
  root.GP.ACHIEVEMENTS = ACHIEVEMENTS;
})(typeof window !== 'undefined' ? window : globalThis);
