/* ============================================================
 * macro.js — 宏观状态机 + 微观↔宏观双向传导层
 *
 * 指令 1 的地基。职责（不直接动钱，只算参数/指标，账本守恒不受影响）：
 *  1. 宏观状态机 macroPhase ∈ {复苏, 繁荣, 过热, 衰退, 萧条}，由滞后指标判定
 *  2. 微观 → 宏观：汇总企业就业/信贷 → 派生失业率、信贷增速、物价涨幅等指标
 *  3. 宏观 → 微观：由当前状态计算「经营环境乘数」，写回引擎供企业使用
 *     demandMultiplier（需求）/ costMultiplier（面粉/工资/房租成本）
 *     / creditAvailability（银行放贷松紧）/ wageLevel（市场工资）
 *  4. 传导结果记入事件流（供指令 3 回放）
 *
 * 铁律：本模块只"读"引擎快照、只"写"乘数与指标，绝不 createMoney/destroyMoney——
 * 货币创造/消灭仍只走 bank 通道。乘数改变的是价格/需求/放贷松紧，钱仍经 ledger 流动。
 * ============================================================ */
(function (root) {
  'use strict';

  const PHASES = ['recovery', 'boom', 'overheat', 'recession', 'depression'];
  const PHASE_LABEL = {
    recovery: '复苏', boom: '繁荣', overheat: '过热', recession: '衰退', depression: '萧条',
  };

  /* 状态 → 经营环境乘数（宏观→微观）。
   * 保持温和，避免震荡：复苏/繁荣不折腾，过热/衰退/萧条才明显改变处境。 */
  const PHASE_ENV = {
    recovery:   { demand: 1.0,  cost: 1.0,  credit: 1.0, wage: 60 },
    boom:       { demand: 1.12, cost: 1.0,  credit: 1.0, wage: 60 },
    overheat:   { demand: 1.18, cost: 1.10, credit: 0.7, wage: 66 },
    recession:  { demand: 0.85, cost: 1.0,  credit: 0.5, wage: 60 },
    depression: { demand: 0.70, cost: 0.95, credit: 0.3, wage: 57 },
  };

  // 状态切换的驱动原因（指令3 因果链「起因」兜底文案：当没有当日微观操作却发生切换时，归因为市场趋势）
  const PHASE_REASON = {
    recovery:   '物价与就业回落到温和区间',
    boom:       '物价缓涨(3~8%)且信贷扩张',
    overheat:   '物价涨幅>8% 且信贷/GDP 高杠杆',
    recession:  '失业率突破 10%（真实裁员）',
    depression: '失业率高企(>20%)且信贷收缩',
  };

  class Macro {
    constructor(engine) {
      this.e = engine;
      this.phase = 'recovery';       // 当前宏观状态
      this.prevPhase = 'recovery';
      this.phaseDays = 0;            // 当前状态持续天数

      // ── 宏观指标（滞后指标）──
      this.inflation = 0;            // 物价同比涨幅（priceIndex 相对基期 100）
      this.unemployment = 0;         // 失业率 = 就业相对历史峰值的回落
      this.creditGrowth = 0;         // 信贷同比增速
      this.interestRate = 0.003;     // 日利率（指令 7 央行可调，现固定）

      // ── 经营环境乘数（宏观→微观，初始=复苏不折腾）──
      this.demandMultiplier = 1;
      this.costMultiplier = 1;
      this.creditAvailability = 1;
      this.wageLevel = root.GP.Firm.CONST.WAGE;

      // ── 滞后判定用状态 ──
      this.naturalEmployment = 0;    // 自然就业水平（EMA 平滑，失业率基准——避免正常用工调整被误判为衰退）
      this.history = [];             // 宏观历史 {day, priceIndex, totalLoans, employed}
      this._pendingPhase = null;     // 待切换目标状态（滞后 K 天）
      this._pendingDays = 0;
      this.HYSTERESIS = 5;           // 连续 N 天满足才切换，防震荡

      // ── 当日微观汇总（供事件流/指令3 因果链回放，按主体细分归因）──
      this.todayLending = { total: 0, player: 0, ai: 0 };  // 当日净借贷（借-还），按 玩家/AI 细分
      this.todayHiring = { total: 0, player: 0, ai: 0 };   // 当日净雇工（含 AI 与玩家），按主体细分
      this._phaseReason = '复苏';      // 最近一次状态切换的驱动原因（指令3 因果链起因）
    }

    /** 失业率：当前就业相对「自然就业水平」（EMA 平滑）的缺口。
     *  自然就业水平向当前就业缓慢靠拢（alpha=0.1），因此一天的裁员不会立即推高失业率，
     *  只有持续的衰退（就业持续低于自然水平）才会让失业率真正上升——契合"滞后指标"。 */
    computeUnemployment() {
      const employed = this.e.firms.filter(f => f.alive)
        .reduce((s, f) => s + f.workers, 0);
      if (this.naturalEmployment <= 0) this.naturalEmployment = employed; // 首次初始化
      const alpha = 0.1;
      this.naturalEmployment += alpha * (employed - this.naturalEmployment);
      const natural = Math.max(1, this.naturalEmployment);
      return Math.max(0, Math.min(1, (natural - employed) / natural));
    }

    /** 信贷同比增速：当前在贷余额相对 N 天前。 */
    computeCreditGrowth() {
      const cur = this.e.bank.totalLoans();
      const N = 10;
      if (this.history.length >= N) {
        const past = this.history[this.history.length - N].totalLoans;
        if (past > 0) return cur / past - 1;
      }
      return 0;
    }

    /** 每日传导（step 末尾 ⑥ 调用） */
    tick() {
      const e = this.e;

      // ① 微观 → 宏观：派生指标
      const s = e.snapshot();
      // 物价「同比」涨幅：当前 priceIndex 相对 N 天前（而非基期 100），
      // 这样才衡量"物价在涨还是跌"的趋势，避免把"均价低于基期"误判成通缩。
      const CPI_N = 10;
      if (this.history.length >= CPI_N) {
        const pastPI = this.history[this.history.length - CPI_N].priceIndex;
        this.inflation = pastPI > 0 ? (s.market.priceIndex / pastPI - 1) : 0;
      } else {
        this.inflation = 0; // 历史不足，无同比
      }
      this.unemployment = this.computeUnemployment();
      this.creditGrowth = this.computeCreditGrowth();

      // ② 判定宏观状态（滞后指标 + 滞回）
      this._updatePhase();

      // ③ 宏观 → 微观：更新经营环境乘数
      const env = PHASE_ENV[this.phase];
      this.demandMultiplier = env.demand;
      this.costMultiplier = env.cost;
      this.creditAvailability = env.credit;
      this.wageLevel = env.wage;

      // ④ 因果链回放（指令3）：把「微观驱动→宏观反应→玩家处境」三段式记入事件流
      const phaseChanged = this.phase !== this.prevPhase;
      if (phaseChanged) this.prevPhase = this.phase;
      this._emitCausal(phaseChanged);

      // ⑤ 记录宏观历史（滞后指标用）
      this.history.push({
        day: e.day,
        priceIndex: s.market.priceIndex,
        totalLoans: e.bank.totalLoans(),
        employed: e.firms.filter(f => f.alive).reduce((sum, f) => sum + f.workers, 0),
      });
      if (this.history.length > 60) this.history.shift();

      // 重置当日微观汇总（下一天重新累积）
      this.todayLending = { total: 0, player: 0, ai: 0 };
      this.todayHiring = { total: 0, player: 0, ai: 0 };
    }

    /** 滞后指标判定状态（优先级从高到低；带滞回防震荡） */
    _updatePhase() {
      const inf = this.inflation;
      const unemp = this.unemployment;
      const cg = this.creditGrowth;
      // 信贷/GDP 杠杆率：贷款是存量、GDP 是日度流量，需换算到同量纲（日度 GDP × 30 = 月化）
      const gdp = Math.max(1, this.e.snapshot().macro.gdp || 1);
      const creditGDP = this.e.bank.totalLoans() / (gdp * 30);

      // 市场广度：只有 ≥2 家在营企业时，物价涨跌/失业才代表真正的"经济-wide"现象。
      // 前几章（ch1~ch3）街上只有玩家一家，它自己调价探索会被「物价同比」误读成通缩→假衰退，
      // 进而压低需求、误伤教学。单体小店调价 ≠ 经济衰退，故此时宏观保持中性（复苏）。
      const aliveFirms = this.e.firms.filter(f => f.alive).length;
      const hasBreadth = aliveFirms >= 2;

      let target;
      if (!hasBreadth)                         target = 'recovery';   // 单体市场：宏观中性，不施加需求惩罚
      else if (unemp > 0.20 && cg < 0)         target = 'depression'; // 萧条：失业高 + 信贷收缩（真实 distress）
      else if (unemp > 0.10)                   target = 'recession';  // 衰退：以失业率（滞后指标）判定，而非物价单日下跌
      else if (inf > 0.08 && creditGDP > 1.0) target = 'overheat';   // 过热：物价 >8% 且高杠杆
      else if (inf > 0.03 && cg > 0.05)       target = 'boom';       // 繁荣：物价 3~8% + 信贷扩张
      else                                     target = 'recovery';   // 复苏：温和

      // 设计说明：衰退/萧条「只」由失业率（真实裁员=需求塌的滞后指标）触发，
      // 不再用「物价同比转负」触发。理由：前几章玩家与对手打价格战会让物价指数下行，
      // 那不是经济衰退而是竞争让利，若据此砍需求会形成死亡螺旋、误伤教学；
      // 真正的衰退应伴随裁员（失业率上升），恰好是 ch7 崩盘涌现的机制。

      // 滞回：连续 HYSTERESIS 天满足 target 才切换
      if (target === this.phase) {
        this._pendingPhase = null;
        this._pendingDays = 0;
        this.phaseDays++;
      } else if (this._pendingPhase === target) {
        this._pendingDays++;
        if (this._pendingDays >= this.HYSTERESIS) {
          this.phase = target;
          this.phaseDays = 0;
          this._phaseReason = PHASE_REASON[target] || '宏观指标越过阈值';
          this._pendingPhase = null;
          this._pendingDays = 0;
        }
      } else {
        this._pendingPhase = target;
        this._pendingDays = 1;
      }
    }

    /** 指令3：生成三段式因果链事件 {trigger(起因操作), response(系统反应), consequence(玩家处境)}。
     *  起因归因到主体（你/AI/市场），满足"每次宏观变化都能追溯到是什么操作导致的"。 */
    _emitCausal(phaseChanged) {
      const e = this.e;
      const L = this.todayLending, H = this.todayHiring;
      const lp = Math.round(L.player), la = Math.round(L.ai), lt = lp + la;
      const hp = H.player, ha = H.ai, ht = hp + ha;

      // ── 起因操作：当日微观主体行为 ──
      const trig = [];
      let subject = 'market';
      if (lt > 0) {
        if (lp > 0 && la > 0) trig.push(`你 借款 ${lp}，AI 店共借款 ${la}（全街净放贷 +${lt}）`);
        else if (lp > 0) { trig.push(`你 向银行借款 ${lp}（货币创造）`); subject = 'player'; }
        else { trig.push(`AI 店共向银行借款 ${la}（货币创造）`); subject = 'ai'; }
      } else if (lt < 0) {
        trig.push(`全街还贷/核销 ${Math.round(-lt)}（货币消灭）`);
      }
      if (ht > 0) {
        trig.push(`全街净雇工 +${ht} 人（你 +${hp}）`);
        if (subject === 'market') subject = hp !== 0 ? 'player' : 'ai';
      } else if (ht < 0) {
        trig.push(`全街净裁员 ${ht} 人（你 ${hp}）`);
        if (subject === 'market') subject = hp !== 0 ? 'player' : 'ai';
      }
      if (trig.length === 0) {
        trig.push(phaseChanged ? `市场趋势延续：${this._phaseReason}` : '市场惯性延续（无新增借贷/用工）');
      }
      const trigger = trig.join('；');

      // ── 系统反应：宏观状态与关键指标 ──
      const resp = [`经济处于「${PHASE_LABEL[this.phase]}」期`];
      if (Math.abs(this.inflation) >= 0.005) resp.push(`物价同比 ${(this.inflation * 100).toFixed(0)}%`);
      if (this.unemployment > 0.02) resp.push(`失业率 ${(this.unemployment * 100).toFixed(0)}%`);
      if (this.creditGrowth > 0.02) resp.push(`信贷增速 +${(this.creditGrowth * 100).toFixed(0)}%`);
      const response = resp.join('，');

      // ── 玩家处境：乘数改变如何落到你头上 ──
      const cons = [];
      if (this.costMultiplier > 1.001) cons.push(`成本 ×${this.costMultiplier.toFixed(2)}，利润被挤压`);
      if (this.demandMultiplier < 0.999) cons.push(`需求 ×${this.demandMultiplier.toFixed(2)}，生意更冷清`);
      else if (this.demandMultiplier > 1.001) cons.push(`需求 ×${this.demandMultiplier.toFixed(2)}，生意更旺`);
      if (this.creditAvailability < 0.999) cons.push(`放贷收紧 ×${this.creditAvailability.toFixed(2)}，再借更难`);
      if (this.wageLevel > 60) cons.push(`工资涨到 ${this.wageLevel}，用工更贵`);
      const consequence = cons.length ? cons.join('；') : '经营环境平稳，暂无明显冲击';

      // 有真实微观驱动，或宏观状态切换 → 记一条因果事件（避免每日无变化刷屏）
      if (phaseChanged || lt !== 0 || ht !== 0) {
        e.logCausal(trigger, response, consequence, subject);
      }
    }

    /** 记录一次微观行为（引擎在放贷/还贷/雇工时调用，供传导汇总 + 指令3 因果链归因）。
     *  subject: 'player'（玩家操作）| 'ai'（AI 企业操作），用于把宏观变化追溯到起因主体。 */
    noteLending(delta, subject) {
      const k = subject === 'player' ? 'player' : 'ai';
      this.todayLending.total += delta;
      this.todayLending[k] += delta;
    }
    noteHiring(delta, subject) {
      const k = subject === 'player' ? 'player' : 'ai';
      this.todayHiring.total += delta;
      this.todayHiring[k] += delta;
    }

    /** 教师工具：强制切换宏观相位（绕过滞后指标判定，直接演示衰退/萧条等难触发的状态）。
     *  仅改相位与乘数，不动钱、不改账本守恒。回调 phaseChanged 以刷新因果链。 */
    forcePhase(phase) {
      if (!PHASES.includes(phase)) return { ok: false, msg: '未知相位: ' + phase };
      this.phase = phase;
      this.phaseDays = 0;
      this._pendingPhase = null;
      this._pendingDays = 0;
      this._phaseReason = PHASE_REASON[phase] || '教师强制切换';
      const env = PHASE_ENV[phase];
      this.demandMultiplier = env.demand;
      this.costMultiplier = env.cost;
      this.creditAvailability = env.credit;
      this.wageLevel = env.wage;
      // 记录因果链事件（teacher 主体）
      this._emitCausal(true);
      // 刷新引擎快照，让 UI 立即读到新相位与乘数（宏观点位变化不影响账本守恒）
      try { if (this.e && typeof this.e._takeSnapshot === 'function') this.e._takeSnapshot(false); } catch (err) { /* 静默 */ }
      return { ok: true, msg: '已切换到「' + PHASE_LABEL[phase] + '」期' };
    }

    /** 快照用 */
    toJSON() {
      return {
        phase: this.phase,
        phaseLabel: PHASE_LABEL[this.phase],
        inflation: Math.round(this.inflation * 10000) / 100,
        unemployment: Math.round(this.unemployment * 10000) / 100,
        creditGrowth: Math.round(this.creditGrowth * 10000) / 100,
        interestRate: this.interestRate,
        demandMultiplier: this.demandMultiplier,
        costMultiplier: this.costMultiplier,
        creditAvailability: this.creditAvailability,
        wageLevel: this.wageLevel,
      };
    }
  }

  root.GP = root.GP || {};
  root.GP.Macro = Macro;
  root.GP.PHASES = PHASES;
  root.GP.PHASE_LABEL = PHASE_LABEL;
  root.GP.PHASE_ENV = PHASE_ENV;
})(typeof window !== 'undefined' ? window : globalThis);
