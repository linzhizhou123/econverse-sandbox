/* ============================================================
 * ledger.js — 统一经济账本（全系统最重要的不变量）
 *
 * 铁律：
 * 1. 任何模块想动钱，只能走 transfer() / createMoney() / destroyMoney() 三个门
 * 2. 钱只在账户之间转移（transfer）时总量不变；
 *    钱的"从无到有"只允许 bank 放贷（createMoney），"从有到无"只允许还贷/核销（destroyMoney）
 * 3. 货币供应量 M = 所有非银行账户余额之和 = M0 + 净创造（moneyCreated - moneyDestroyed）
 *    → 守恒校验只比对这一个等式，货币创造/消灭只能在银行通道发生
 *
 * P0 账户：household(居民) / flourMill(面粉厂) / firm:p 等 / bank(银行,不计入M)
 * ============================================================ */
(function (root) {
  'use strict';

  class Ledger {
    constructor() {
      this.accounts = {};   // id -> 余额
      this.entries = [];    // 最近的流水（滚动窗口）
      this.entryLimit = 400;
      this.lastError = null;
      // 货币创造/消灭记账（只允许银行通道）：M = sum(非银行账户) = M0 + created - destroyed
      this.moneyCreated = 0;
      this.moneyDestroyed = 0;
    }

    /** 开户并注入初始资金（只在 reset 世界时调用一次） */
    open(id, initialBalance) {
      this.accounts[id] = Math.round(initialBalance * 100) / 100;
    }

    balance(id) { return this.accounts[id] || 0; }

    /**
     * 唯一的转账入口（仅账户间转移，不改变货币总量）。
     * 余额不足时拒绝转账（返回 0 并记录 lastError），绝不透支——
     * 这是"发不出工资→工人离职"等真实约束的机制来源。
     */
    transfer(from, to, amount, reason) {
      amount = Math.round(amount * 100) / 100;
      if (!(amount > 0)) return 0;
      const bf = this.balance(from);
      // 'foreign'(世界其他部门) 允许透支：它代表国际收支逆差，本币头寸可为负（对应我们的贸易顺差）
      if (bf < amount - 1e-9 && from !== 'foreign') {
        this.lastError = `账户[${from}]余额不足: ${bf.toFixed(1)} < ${amount.toFixed(1)} (${reason})`;
        return 0;
      }
      this.accounts[from] = Math.round((bf - amount) * 100) / 100;
      this.accounts[to] = Math.round((this.balance(to) + amount) * 100) / 100;
      this.entries.push({ from, to, amount, reason });
      if (this.entries.length > this.entryLimit) this.entries.shift();
      return amount;
    }

    /**
     * 货币创造（银行放贷时调用）：把钱凭空注入某账户，并登记净创造量。
     * 这是唯一允许"钱凭空出现"的通道 —— 对应真实世界的存款派生。
     */
    createMoney(to, amount, reason) {
      amount = Math.round(amount * 100) / 100;
      if (!(amount > 0)) return 0;
      this.accounts[to] = Math.round((this.balance(to) + amount) * 100) / 100;
      this.moneyCreated += amount;
      this.entries.push({ from: 'BANK', to, amount, reason });
      if (this.entries.length > this.entryLimit) this.entries.shift();
      return amount;
    }

    /**
     * 货币消灭（还贷/坏账核销时调用）：从某账户抹除货币，登记净消灭量。
     * 这是唯一允许"钱凭空消失"的通道 —— 对应贷款偿还、债务核销。
     */
    destroyMoney(from, amount, reason) {
      amount = Math.round(amount * 100) / 100;
      if (!(amount > 0)) return 0;
      const avail = this.balance(from);
      const real = Math.min(amount, avail);
      if (real <= 0) return 0;
      this.accounts[from] = Math.round((avail - real) * 100) / 100;
      this.moneyDestroyed += real;
      this.entries.push({ from, to: 'VOID', amount: real, reason });
      if (this.entries.length > this.entryLimit) this.entries.shift();
      return real;
    }

    /** 货币供应量 M = 所有「国内非银行、非外国」账户余额之和。
     *  银行是金融中介不计入 M；外国部门(世界其他)是国际收支对手方，也不计入 M。 */
    moneySupply() {
      let s = 0;
      for (const k in this.accounts) if (k !== 'bank' && k !== 'foreign') s += this.accounts[k];
      return Math.round(s * 100) / 100;
    }

    /** 守恒校验：国内货币 M === M0 + 净创造 − 银行余额 − 外国净头寸
     *  （M0 是初始开户注入的基数；出口使 foreign 转负、M 上升；进口使 foreign 转正、M 下降） */
    check(M0) {
      const M = this.moneySupply();
      const bankBal = this.balance('bank');
      const foreignBal = this.balance('foreign');
      const expect = Math.round((M0 + this.moneyCreated - this.moneyDestroyed - bankBal - foreignBal) * 100) / 100;
      return { ok: Math.abs(M - expect) < 0.01, total: M, expected: expect };
    }

    /** 今日流水明细（调试/教学用） */
    todayEntries() { return this.entries.slice(-60); }
  }

  root.GP = root.GP || {};
  root.GP.Ledger = Ledger;
})(typeof window !== 'undefined' ? window : globalThis);
