/* ============================================================
 * decision-log.js — 决策日志（部件①，纯逻辑零副作用）
 *
 * 玩家每一条成功指令记一条日志：{day, type, params, macro, me, world}。
 * 供理论匹配器（theory.js）与复盘报告（review.js）消费。
 * 纪律：不调 L.transfer、不 createMoney、不改守恒；只追加只读快照。
 * ============================================================ */
(function (root) {
  'use strict';

  const MAX_LOG = 500;

  /* 快照采集（操作后的宏观/自身/外贸状态） */
  function snapFields(e) {
    const s = e.snapshot();
    const me = s.firms[0] || {};
    return {
      day: s.day,
      macro: {
        phase: s.macro.phase || '',
        M: s.macro.M,
        priceIndex: s.market.priceIndex,
        inflation: s.macro.inflation != null ? s.macro.inflation : 0,
        unemployment: s.macro.unemployment != null ? s.macro.unemployment : 0,
        demandMultiplier: s.macro.demandMultiplier,
        costMultiplier: s.macro.costMultiplier,
        creditAvailability: s.macro.creditAvailability,
        wageLevel: s.macro.wageLevel,
      },
      me: {
        cash: me.cash, workers: me.workers, stores: me.stores || 1,
        bread: me.bread, flour: me.flour, influence: me.influence || 0,
        loan: me.loan || 0, profit: me.profit != null ? me.profit : 0,
        sales: me.sales || 0, price: me.price || 0,
      },
      world: {
        fx: s.trade ? s.trade.fx : 0,
        freightIndex: s.world ? s.world.freightIndex : 1,
        tariff: s.policy ? s.policy.tariffPct : 0,
        shipmentsInTransit: (s.world && s.world.shipments) ? s.world.shipments.filter(x => !x.done).length : 0,
        foreignFactories: (s.world && s.world.countries || []).filter(c => c.hasFactory).length,
      },
    };
  }

  root.GP.Engine.prototype.logDecision = function (cmd, prevSnap) {
    try {
      if (!cmd || !cmd.type) return;
      this.decisionLog.push(Object.assign({
        type: cmd.type,
        params: JSON.parse(JSON.stringify(cmd)),
      }, snapFields(this), prevSnap ? { prevWorld: prevSnap.world } : {}));
      if (this.decisionLog.length > MAX_LOG) this.decisionLog.shift();
    } catch (e) { /* 静默：日志失败不影响游戏 */ }
  };

  root.GP.Engine.prototype.exportDecisionLog = function () {
    const rows = this.decisionLog.map(d =>
      [d.day, d.type, JSON.stringify(d.params || {}), d.macro.priceIndex, d.macro.M, d.me.cash, d.me.influence].join(',')
    );
    return 'day,type,params,priceIndex,M,cash,influence\n' + rows.join('\n');
  };

  /* 挂钩点 A：包装 command —— 指令成功（ok=true）后旁路记日志。
   * 不改 engine.js 的 command 分支，成功判定与账本逻辑零接触。 */
  const origCommand = root.GP.Engine.prototype.command;
  root.GP.Engine.prototype.command = function (firmId, cmd) {
    // setFx 操作前捕获 prevWorld 快照（供理论匹配器判断汇率变化方向）
    let prevSnap = null;
    if (cmd && cmd.type === 'setFx') {
      try { prevSnap = snapFields(this); } catch (e) { /* 静默 */ }
    }
    const r = origCommand.call(this, firmId, cmd);
    try {
      if (r && r.ok && cmd && cmd.type && this.logDecision) this.logDecision(cmd, prevSnap);
    } catch (e) { /* 静默 */ }
    return r;
  };
})(typeof window !== 'undefined' ? window : globalThis);
