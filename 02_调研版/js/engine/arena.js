/* ============================================================
 * arena.js — 课堂对战沙盒（教师端核心）
 *
 * 场景：高校经管课堂。全班分成四组，分别采用
 *   高价 / 低价 / 扩产 / 保守 四种策略，由 AI 按人格自动经营，
 *   四屏实时对照，可随时暂停讲解，30 天后出对比榜。
 *
 * 设计要点：
 *  1) 四种人格共用同一个世界（同 seed、同需求、同成本冲击）——
 *     差异只来自策略本身，这样课堂讨论才有因果可讲。
 *  2) 不可直接改写 firms 数组（macro/world/bank 都持有 engine 引用），
 *     而是就地改写现有 4 家企业的 personality，结构性风险为零。
 *  3) 外部冲击是"天气"，四组平等承受；不是给某一组发剧本。
 *  4) 讲解由规则生成（可复现、可离线）；如需大模型润色，挂 GP.Arena.llm 即可。
 * ============================================================ */
(function (root) {
  'use strict';

  /** 四组固定席位（顺序即四屏顺序） */
  const SLOTS = ['premium', 'lowprice', 'expansion', 'conservative'];

  /** 默认外部环境时间线：30 天里两次冲击，逼出四种策略的分化 */
  const DEFAULT_SHOCKS = [
    { day: 9,  key: 'demandDrop', title: '需求收缩',
      desc: '居民消费意愿下降，市场总需求 −45%',
      teach: '看谁的固定成本最刚性——卖不动时，房租工资一分不少。门店越多的组此刻越难受。',
      // 冲击力度按"能逼出策略差异"来定，不是拍脑袋：−30% 时扩产组的门店客流仍覆盖得住
      // 固定成本，五个阶段的冠军全是它，课堂就没有讨论点了。−45% 才压得动经营杠杆。
      apply(e) { e.demandShock = 0.55; } },
    { day: 14, key: 'demandBack', title: '需求回暖',
      desc: '需求回到常态',
      teach: '冲击过后看谁还能站起来——有些组的产能已经砍掉了。',
      apply(e) { e.demandShock = 1.0; } },
    { day: 19, key: 'flourUp', title: '原料涨价',
      desc: '小麦歉收，面粉价格 +60%',
      teach: '成本冲击考验毛利垫子：单价越低，涨价越难转嫁。看谁的利润率先转负。',
      apply(e) { e.flourShock = 1.60; } },
    { day: 24, key: 'flourBack', title: '原料回落',
      desc: '面粉价格恢复正常',
      teach: '最后 6 天：真正在牌桌上活下来的还剩谁。',
      apply(e) { e.flourShock = 1.0; } },
  ];

  /** 30 天的周期分段：不同阶段考验不同策略，每段的冠军往往不是同一组 */
  const PHASES = [
    { from: 1,  to: 8,  key: 'open',    name: '开局期',     desc: '需求平稳，各组按策略跑马圈地' },
    { from: 9,  to: 13, key: 'slump',   name: '需求收缩期', desc: '总需求 −30%，考验固定成本刚性' },
    { from: 14, to: 18, key: 'recover', name: '恢复期',     desc: '需求回到常态，看谁还留在牌桌上' },
    { from: 19, to: 23, key: 'cost',    name: '成本冲击期', desc: '面粉 +45%，考验毛利垫子的厚度' },
    { from: 24, to: 30, key: 'final',   name: '收官期',     desc: '最后冲刺，格局基本定型' },
  ];

  /** 按天预设的知识点序列（教师讲解的主线，不依赖随机局面） */
  const CONCEPTS = [
    { day: 1,  title: '开局：同起点，只差一个策略',
      text: '四家面包店现金、工人、库存完全一样，唯一区别是经营策略。先让全班押注：你押哪一组？' },
    { day: 3,  title: '价格 → 份额：第一次分化',
      text: '看「销量」那一列——便宜的组是不是卖得更多？价格是最直接的竞争武器，但它换来的东西有代价。' },
    { day: 5,  title: '份额第一 ≠ 利润第一',
      text: '把「销量」和「利润」两列并排看。利润 = 销量 × 单位毛利 − 成本。卖得最多的一组，单位毛利被自己压得最薄。' },
    { day: 7,  title: '库存是会烂的',
      text: '面包隔夜损耗 20%。囤货不是「存货」，是每天在蒸发的成本。看哪一组的库存天数明显偏高。' },
    { day: 11, title: '需求收缩：固定成本现形',
      text: '市场总需求掉了 30%，但房租和工资一分不少。产能越大、门店越多，此刻越难受——这就是经营杠杆。' },
    { day: 13, title: '利润 ≠ 现金',
      text: '破产不是因为亏损，是因为发不出工资。看「现金跑道」：现金还能撑几天的运营？' },
    { day: 17, title: '规模效应开始兑现',
      text: '熬过需求低谷的扩产组，门店的额外客流开始体现。规模效应来的前提是——你得先活到那一天。' },
    { day: 21, title: '成本冲击：毛利垫子的厚度',
      text: '面粉涨价 45%。单价最低的那组，涨价空间最小，成本几乎无法转嫁给顾客。' },
    { day: 26, title: '反直觉时刻',
      text: '回头看开局那天的押注。份额第一的那组现在怎么样了？活下来的和赚最多的，常常不是同一组。' },
    { day: 30, title: '复盘：没有唯一正确答案',
      text: '四组都没错，只是各自赌了一个未来。真实商业里，策略的价值取决于你处在周期的哪一段。' },
  ];

  class Arena {
    /**
     * @param opts { seed, days=30, shocks=true|Array }
     */
    constructor(opts) {
      opts = opts || {};
      this.seed = opts.seed !== undefined ? opts.seed : 20260925;
      this.totalDays = opts.days || 30;
      this.shocks = opts.shocks === false ? []
        : (Array.isArray(opts.shocks) ? opts.shocks : DEFAULT_SHOCKS.slice());

      const E = new root.GP.Engine({ seed: this.seed });
      this.engine = E;

      // 就地改写 4 家企业的人格（不动 firms 数组本身，避免破坏 macro/world/bank 的引用）
      this.teams = SLOTS.map((key, i) => {
        const f = E.firms[i];
        const meta = root.GP.AI.PERSONA[key];
        f.personality = key;
        f.name = meta.short + '组 · ' + meta.name.replace('策略', '');
        f.isPlayer = false;          // 全部交给 AI
        f.salesMode = 'auto';        // 自动卖货，排除手动销售差异
        f.price = 10;
        return {
          key, firmId: f.id, firm: f,
          name: meta.name, short: meta.short, color: meta.color,
          creed: meta.creed, risk: meta.risk,
          series: { profit: [], share: [], cash: [], revenue: [] },  // 逐日序列（画曲线）
          cumProfit: 0, cumRevenue: 0, bankruptcies: 0,
        };
      });

      this.day = 0;
      this.records = [];   // 每天的对照快照
      this.notes = [];     // 每天的讲解卡
      this.finished = false;
    }

    /* ── 指标 ───────────────────────────────────────────── */

    /** 单家企业的"每日烧钱速度"（工资 + 固定成本 + 门店固定），用于现金跑道 */
    _burn(f) {
      const C = root.GP.Firm.CONST;
      const wageLevel = this.engine.macro ? this.engine.macro.wageLevel : C.WAGE;
      const storeFixed = (f.storeFixedDaily && f.storeFixedDaily()) || 0;
      return Math.max(1, f.workers * wageLevel + C.FIXED_COST + storeFixed);
    }

    /** 采集四组当日指标 */
    _sample() {
      const E = this.engine;
      const alive = E.firms.filter(f => f.alive);
      const totalSales = alive.reduce((s, f) => s + (f.sales || 0), 0) || 1;
      const rows = this.teams.map(t => {
        const f = t.firm;
        const share = (f.sales || 0) / totalSales;
        const burn = this._burn(f);
        const runway = f.cash / burn;
        let riskLevel = 'low';
        if (f.unpaidDays >= 1 || runway < 1) riskLevel = 'high';
        else if (runway < 3) riskLevel = 'mid';
        t.cumProfit = Math.round((t.cumProfit + (f.profit || 0)) * 100) / 100;
        t.cumRevenue = Math.round((t.cumRevenue + (f.revenue || 0)) * 100) / 100;
        t.series.profit.push(f.profit || 0);
        t.series.share.push(share);
        t.series.cash.push(f.cash || 0);
        t.series.revenue.push(f.revenue || 0);
        return {
          key: t.key, short: t.short, name: t.name, color: t.color,
          price: f.price, sales: f.sales || 0, revenue: f.revenue || 0,
          profit: f.profit || 0, cumProfit: t.cumProfit, cumRevenue: t.cumRevenue,
          // 利润率：累计利润 / 累计营收。高价组的这一项通常最好——
          // 它赢不了规模，但每一块钱营收里留下的最多。课堂讨论需要这个维度，
          // 否则"利润总额"一个指标会让扩产组通吃所有榜单。
          margin: t.cumRevenue > 0 ? t.cumProfit / t.cumRevenue : 0,
          cash: f.cash || 0, bread: f.bread || 0,
          workers: f.workers || 0, stores: f.stores || 1,
          unpaid: f.unpaidDays || 0, bankruptcies: t.bankruptcies,
          share, runway: Math.round(runway * 10) / 10, risk: riskLevel,
          alive: f.alive,
        };
      });
      return { day: this.engine.day, rows, demandShock: E.demandShock, flourShock: E.flourShock };
    }

    /* ── 推进 ───────────────────────────────────────────── */

    /** 推进一天；返回 { rec, note, finished } */
    step() {
      if (this.finished) return null;
      const E = this.engine;

      // ① 外部环境（四组平等承受的"天气"）
      let shock = null;
      for (const s of this.shocks) {
        if (s.day === E.day + 1) { s.apply(E); shock = s; }
      }

      // ② AI 资本开支（只有扩产组会行动）
      const invests = [];
      for (const t of this.teams) {
        const plan = root.GP.AI.invest(t.firm, E);
        if (!plan) continue;
        const r = E.command(t.firm.id, Object.assign({}, plan, { internal: true }));
        if (r && r.ok) invests.push({ team: t.short, type: plan.type, msg: r.msg });
      }

      // ③ 走一天
      const before = this.teams.map(t => ({ cash: t.firm.cash, unpaid: t.firm.unpaidDays }));
      E.step();
      this.day = E.day;

      // ④ 记录破产（AI 破产由新老板接手，人格不变，策略延续）
      this.teams.forEach((t, i) => {
        if (before[i].unpaid >= 2 && t.firm.unpaidDays === 0) t.bankruptcies++;
      });

      const rec = this._sample();
      this.records.push(rec);
      const note = this._lecture(rec, shock, invests);
      this.notes.push(note);

      if (E.day >= this.totalDays) this.finished = true;
      return { rec, note, finished: this.finished };
    }

    /* ── 讲解生成 ───────────────────────────────────────── */

    _lecture(rec, shock, invests) {
      const points = [];
      const rows = rec.rows;
      const prev = this.records.length > 1 ? this.records[this.records.length - 2].rows : null;

      // 主线概念（按天）
      const concept = CONCEPTS.find(c => c.day === rec.day);
      if (concept) points.push({ type: 'concept', title: concept.title, text: concept.text });

      // 外部冲击
      if (shock) points.push({ type: 'shock', title: '⚡ ' + shock.title + '：' + shock.desc, text: shock.teach });

      // 扩产动作
      for (const iv of (invests || [])) {
        points.push({
          type: 'event',
          title: (iv.type === 'openStore' ? '🏪 ' : '🏭 ') + iv.team + '组' + (iv.type === 'openStore' ? '开新店' : '建中央厨房'),
          text: iv.msg + '。' + (iv.type === 'openStore'
            ? '注意：门店立刻增加固定成本，客流要等建设期结束才来——中间这段是纯烧钱。'
            : '中央厨房把各店的小厨房成本集中摊薄，门店越多越划算，这是规模效应的机制。'),
        });
      }

      // 份额与利润背离（教学上最值钱的一个瞬间）
      if (rows.length === 4) {
        const byShare = rows.slice().sort((a, b) => b.share - a.share)[0];
        const byProfit = rows.slice().sort((a, b) => b.cumProfit - a.cumProfit)[0];
        if (byShare && byProfit && byShare.key !== byProfit.key) {
          points.push({
            type: 'insight',
            title: '份额第一 ≠ 赚钱第一',
            text: `${byShare.short}组份额最高（${(byShare.share * 100).toFixed(0)}%），但累计利润第一是 ${byProfit.short}组。这正是本课要讨论的核心矛盾。`,
          });
        }
      }

      // 领先易主
      if (prev) {
        const now = rows.slice().sort((a, b) => b.cumProfit - a.cumProfit)[0];
        const was = prev.slice().sort((a, b) => b.cumProfit - a.cumProfit)[0];
        if (now && was && now.key !== was.key) {
          points.push({
            type: 'event',
            title: '🥇 领先易主',
            text: `累计利润第一从 ${was.short}组 变成 ${now.short}组。策略的优劣不是固定的，取决于周期阶段。`,
          });
        }
      }

      // 破产风险
      const danger = rows.filter(r => r.risk === 'high');
      if (danger.length) {
        points.push({
          type: 'warn',
          title: '⚠ 破产预警：' + danger.map(r => r.short + '组').join('、'),
          text: '连续 3 天发不出工资就会破产。看它们的现金跑道还剩几天——破产是现金问题，不是利润问题。',
        });
      }

      // 维持局面时的默认提示（保证每天都在讲东西）
      if (!points.length) {
        const lead = rows.slice().sort((a, b) => b.cumProfit - a.cumProfit)[0];
        points.push({
          type: 'concept',
          title: '当前格局',
          text: `累计利润领先的是 ${lead.short}组（${lead.cumProfit.toFixed(0)}）。可以暂停一下，让各组说说自己下一步会怎么调整。`,
        });
      }

      return { day: rec.day, points, shockKey: shock ? shock.key : null };
    }

    /* ── 终局榜 ─────────────────────────────────────────── */

    summary() {
      const rows = this.records.length ? this.records[this.records.length - 1].rows : [];
      const rank = (fn) => rows.slice().sort(fn);
      return {
        day: this.engine.day,
        byProfit: rank((a, b) => b.cumProfit - a.cumProfit),
        byShare: rank((a, b) => b.share - a.share),
        byCash: rank((a, b) => b.cash - a.cash),
        byMargin: rank((a, b) => b.margin - a.margin),   // 单位效率冠军（通常高价组）
        bankrupt: rows.filter(r => r.bankruptcies > 0),
        mostRisk: rank((a, b) => (b.bankruptcies - a.bankruptcies) || (a.runway - b.runway)),
        phases: this.phaseReport(),
      };
    }

    /**
     * 分阶段冠军：把 30 天切成五个周期段，算每段的期间利润冠军。
     * 这是本课最重要的实证——同一个策略在不同阶段表现不同，
     * "哪个策略最好"这个问题本身就没有脱离周期的答案。
     */
    phaseReport() {
      const prevGain = {};   // 上一期各组利润，用来算"较上期变化"
      return PHASES.map(p => {
        const to = Math.min(p.to, this.records.length);
        if (to < p.from) return null;
        const gains = this.teams.map(t => ({ key: t.key, short: t.short, color: t.color, name: t.name, gain: 0, sales: 0, change: null }));
        for (let d = p.from; d <= to; d++) {
          const rec = this.records[d - 1];
          if (!rec) continue;
          rec.rows.forEach((r, i) => { gains[i].gain += r.profit; gains[i].sales += r.sales; });
        }
        gains.forEach(g => {
          g.gain = Math.round(g.gain * 100) / 100;
          // 较上期变化率：绝对额看谁赢，变化率看谁"扛不住"——经营杠杆的证据就在这一列
          const pv = prevGain[g.key];
          if (pv !== undefined && Math.abs(pv) > 1) g.change = (g.gain - pv) / Math.abs(pv);
          // 该期本身是亏损：变化率的百分比会失真（从微利到亏损能算出 -298% 这种数），
          // 这种情况直接标记 loss，由 UI 显示成"转亏"更准确也更有冲击力。
          g.loss = g.gain < 0;
        });
        gains.forEach(g => { prevGain[g.key] = g.gain; });
        const sorted = gains.slice().sort((a, b) => b.gain - a.gain);
        const withChg = gains.filter(g => g.change !== null);
        const volatile = withChg.length
          ? withChg.slice().sort((a, b) => a.change - b.change)[0]
          : null;
        return { key: p.key, name: p.name, desc: p.desc, from: p.from, to: p.to,
          rows: sorted, champion: sorted[0], worst: sorted[sorted.length - 1],
          volatile: (volatile && volatile.change < -0.15) ? volatile : null };
      }).filter(Boolean);
    }

    /** 导出 CSV（教师存档 / 作业） */
    toCSV() {
      const head = ['天', '组', '定价', '销量', '份额', '营收', '当日利润', '累计利润', '现金', '库存', '工人', '门店', '欠薪天', '破产风险'];
      const lines = [head.join(',')];
      for (const rec of this.records) {
        for (const r of rec.rows) {
          lines.push([rec.day, r.short, r.price, r.sales, (r.share * 100).toFixed(1) + '%',
            r.revenue.toFixed(0), r.profit.toFixed(0), r.cumProfit.toFixed(0), r.cash.toFixed(0),
            r.bread, r.workers, r.stores, r.unpaid, r.risk].join(','));
        }
      }
      return lines.join('\n');
    }
  }

  root.GP = root.GP || {};
  root.GP.Arena = Arena;
  root.GP.Arena.SLOTS = SLOTS;
  root.GP.Arena.DEFAULT_SHOCKS = DEFAULT_SHOCKS;
  root.GP.Arena.CONCEPTS = CONCEPTS;
  // 【可选接线点】如要接大模型润色讲解：GP.Arena.llm = async (ctx) => string
  // ctx = { day, rows, points }；返回文本会被追加到当日讲解卡末尾。
  root.GP.Arena.llm = null;
})(typeof window !== 'undefined' ? window : globalThis);
