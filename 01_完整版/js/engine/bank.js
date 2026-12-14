/* ============================================================
 * bank.js — 银行与信贷系统（货币内生化的核心）
 *
 * 职责：
 *  - 放贷 = 货币创造（ledger.createMoney）：企业拿到现金，M 上升
 *  - 收息 = 纯转移（不改变 M）
 *  - 还贷 = 货币消灭（ledger.destroyMoney）：企业把钱还给银行，M 下降
 *  - 坏账核销：企业破产时银行资产归零，资本金被侵蚀 → 触发紧缩情绪
 *  - 情绪状态机：正常 / 谨慎 / 恐慌，由不良贷款率驱动（简化版明斯基）
 *
 * 每个引擎持有一个独立 Bank 实例（不再用全局单例，避免多世界互相污染）。
 * 银行只通过 ledger 的 create/destroy/transfer 动钱，不直接改任何余额；
 * 与 firm.js 也不互相 import（架构纪律）。
 * ============================================================ */
(function (root) {
  'use strict';

  const INTEREST_RATE = 0.003;    // 日利率 0.3%（≈年化 110%，高利贷感——让债务在坏日子真正咬人）
  const BANK_CAPITAL = 60000;     // 银行初始资本金（约束放贷杠杆）

  class Bank {
    constructor() {
      this.INTEREST_RATE = INTEREST_RATE;
      this.CAPITAL = BANK_CAPITAL;
      this.reset();
    }

    /** 重置银行状态（引擎 reset 时调用） */
    reset() {
      this.loans = {};       // firmId -> 贷款余额（本金）
      this.npl = 0;          // 累计坏账
      this.capital = this.CAPITAL;
      this.mood = 'normal';  // normal | cautious | panic
      this.creditAvailability = 1; // 宏观信用松紧（指令1 传导乘数，引擎每日同步）
      this.reserveRatio = 0.10;    // 存款准备金率（指令7 政策旋钮；越高放贷能力越弱）
    }

    /** 放贷：货币创造。返回实际放款额（受资本金/情绪约束） */
    lend(ledger, firmId, amount) {
      amount = Math.round(amount * 100) / 100;
      if (!(amount > 0)) return 0;
      if (this.mood === 'panic') {
        ledger.lastError = '银行恐慌，拒绝放贷';
        return 0;
      }
      const factor = this.mood === 'cautious' ? 0.5 : 1;
      const cur = this.loans[firmId] || 0;
      const reserveMult = 0.3 / Math.max(0.01, this.reserveRatio); // 准备金率越高，货币乘数越小，放贷能力越弱
      const maxByCapital = this.capital * reserveMult * factor * this.creditAvailability; // 简化资本充足约束 × 宏观信用松紧
      amount = Math.min(amount, Math.max(0, maxByCapital - cur));
      if (amount <= 0) return 0;
      const ok = ledger.createMoney(firmId, amount, `银行贷款给 ${firmId}`);
      if (ok > 0) {
        this.loans[firmId] = Math.round(((this.loans[firmId] || 0) + ok) * 100) / 100;
        return ok;
      }
      return 0;
    }

    /** 还贷：货币消灭。返回实际偿还本金 */
    repay(ledger, firmId, amount) {
      const loan = this.loans[firmId] || 0;
      if (loan <= 0) return 0;
      const pay = Math.round(amount * 100) / 100;
      const done = ledger.transfer(firmId, 'bank', Math.min(pay, loan), `还贷 ${firmId}`);
      if (done > 0) this.loans[firmId] = Math.round((loan - done) * 100) / 100;
      return done; // 货币消灭量
    }

    /** 每日清算：收息 + 坏账计提 + 情绪状态机 */
    daily(ledger, firms) {
      for (const f of firms) {
        if (!f.alive) continue;
        const loan = this.loans[f.id] || 0;
        if (loan <= 0) continue;
        const interest = Math.ceil(loan * this.INTEREST_RATE * 100) / 100;
        const paid = ledger.transfer(f.id, 'bank', interest, `利息 ${f.id}`);
        if (paid < interest - 1e-9) {
          // 利息都还不起 → 银行资本金被侵蚀（坏账计提）
          this.capital -= (interest - paid);
          this.npl += (interest - paid);
        }
      }
      // 情绪状态机：不良贷款率越高越紧张
      const totalLoan = this.totalLoans();
      const nplRatio = totalLoan > 0 ? this.npl / (totalLoan + 1) : 0;
      if (nplRatio > 0.12 || this.capital < this.CAPITAL * 0.4) this.mood = 'panic';
      else if (nplRatio > 0.05 || this.capital < this.CAPITAL * 0.7) this.mood = 'cautious';
      else this.mood = 'normal';
    }

    totalLoans() {
      let s = 0;
      for (const k in this.loans) s += this.loans[k];
      return Math.round(s * 100) / 100;
    }

    /** 企业破产时核销其贷款（银行资产归零 → 资本金侵蚀，留作教学讨论点） */
    writeoffOnBankruptcy(firmId) {
      const loan = this.loans[firmId] || 0;
      if (loan > 0) {
        this.capital -= loan;
        this.npl += loan;
        this.loans[firmId] = 0;
      }
      return loan;
    }
  }

  root.GP = root.GP || {};
  root.GP.Bank = Bank;
})(typeof window !== 'undefined' ? window : globalThis);
