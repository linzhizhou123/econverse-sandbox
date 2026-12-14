/* ============================================================
 * finance.js — 指令8（M5 巨头与金融）：金融市场
 *
 * 三大机制（全部走 ledger 单一账本，货币守恒不变式自然成立）：
 *   ① 上市 IPO   ：企业向居民发行股票募资（居民→企业，属 M 内转移，不创造货币）
 *   ② 发债 Bond  ：企业向居民发行债券（每日付息；本金到期结构简化为持续在贷）
 *   ③ 并购 M&A   ：收购方接管目标现金 + 经营资产（库存/工人/门店/设施/影响力），
 *                  并向目标原股东（居民）支付溢价；目标退出市场。
 *
 * 与引擎其它模块一样：本文件不写一行 UI；只暴露方法 + snapshot。
 * 引擎每日 step 调用 dailyCoupons 付息；command 调用 issueIPO/issueBond/acquireFirm。
 * ============================================================ */
(function (root) {
  'use strict';
  const MAX_MARKUP = 0.30; // 市占率→垄断加价上限（influence 1.0 时 +30%）

  /** 每企业的金融市场状态 */
  class Finance {
    constructor(e) {
      this.e = e;
      this.state = {};        // firmId -> { listed, shares, sharePrice, bonds:[{principal,couponRate,outstanding}], acquired }
      this.lastAction = null; // 最近一次金融操作（供 UI 提示/日志）
    }

    _s(id) {
      if (!this.state[id]) this.state[id] = { listed: false, shares: 0, sharePrice: 0, bonds: [], acquired: false };
      return this.state[id];
    }

    /** 上市：向居民发行 shares 股、每股 price，筹资 = shares×price（居民→企业，M 内转移） */
    issueIPO(firmId, shares, price) {
      const e = this.e, L = e.ledger;
      const f = e.firmById(firmId);
      if (!f || !f.alive) return { ok: false, msg: '企业不存在或未运营' };
      const st = this._s(firmId);
      if (st.listed) return { ok: false, msg: '已上市' };
      shares = Math.floor(shares); price = Math.round(price * 100) / 100;
      if (shares <= 0 || price <= 0) return { ok: false, msg: '股数/股价无效' };
      const raise = Math.round(shares * price * 100) / 100;
      const got = L.transfer('household', 'firm:' + firmId, raise, `${f.name} IPO 募资`);
      if (got <= 0) return { ok: false, msg: '居民无钱认购' };
      st.listed = true; st.shares = shares; st.sharePrice = price;
      this.lastAction = `${f.name} 上市募资 ${got.toFixed(0)}（${shares}股@${price}）`;
      e.log('event', `📈 ${this.lastAction}`);
      return { ok: true, msg: this.lastAction };
    }

    /** 发债：向居民发行本金 principal、年化票息 couponRate 的债券（每日付息 = principal×couponRate/365） */
    issueBond(firmId, principal, couponRate) {
      const e = this.e, L = e.ledger;
      const f = e.firmById(firmId);
      if (!f || !f.alive) return { ok: false, msg: '企业不存在或未运营' };
      principal = Math.round(principal); couponRate = Math.round(couponRate * 1000) / 1000;
      if (principal <= 0) return { ok: false, msg: '本金无效' };
      if (couponRate < 0 || couponRate > 0.2) return { ok: false, msg: '票息需在 0~20%' };
      const got = L.transfer('household', 'firm:' + firmId, principal, `${f.name} 发行债券`);
      if (got <= 0) return { ok: false, msg: '居民无钱认购' };
      const st = this._s(firmId);
      st.bonds.push({ principal: got, couponRate, outstanding: got });
      this.lastAction = `${f.name} 发债 ${got.toFixed(0)}（票息 ${(couponRate * 100).toFixed(1)}%）`;
      e.log('event', `🏦 ${this.lastAction}`);
      return { ok: true, msg: this.lastAction };
    }

    /** 每日付息（企业→居民），在引擎 step ⑤ 银行清算后调用 */
    dailyCoupons(L, alive) {
      for (const f of alive) {
        const st = this.state[f.id]; if (!st) continue;
        for (const b of st.bonds) {
          if (b.outstanding <= 0) continue;
          const coupon = Math.round(b.principal * b.couponRate / 365 * 100) / 100;
          if (coupon > 0) L.transfer('firm:' + f.id, 'household', coupon, `${f.name} 债券付息`);
        }
      }
    }

    /** 并购：acquirer 收购 target（支付溢价给 target 原股东=居民），接管其现金与经营资产 */
    acquireFirm(acquirerId, targetId, premium) {
      const e = this.e, L = e.ledger;
      const a = e.firmById(acquirerId), t = e.firmById(targetId);
      if (!a || !a.alive) return { ok: false, msg: '收购方不存在或未运营' };
      if (!t || !t.alive || t.isPlayer) return { ok: false, msg: '目标不可被收购（不存在/已停业/是玩家）' };
      if (a.id === t.id) return { ok: false, msg: '不能收购自己' };
      premium = Math.round(premium);
      if (premium < 0) return { ok: false, msg: '溢价无效' };
      // ① 接管目标现金（账户间转账，不动 M）
      const tCash = L.balance('firm:' + targetId);
      if (tCash > 0) L.transfer('firm:' + targetId, 'firm:' + acquirerId, tCash, `并购接管 ${t.name} 现金`);
      // ② 支付收购溢价给目标原股东（居民）
      const bal = L.balance('firm:' + acquirerId);
      const pay = Math.min(premium, Math.max(0, bal));
      if (pay > 0) L.transfer('firm:' + acquirerId, 'household', pay, `收购 ${t.name} 溢价`);
      // ③ 合并经营资产（库存/工人/门店/设施/影响力 —— 非现金，不动账本）
      a.workers += t.workers;
      a.bread += t.bread;
      a.pastry += t.pastry;
      for (const layer of (t.flourInv || [])) a.addFlour(layer.qty, layer.price);
      a.stores += Math.max(1, t.stores);
      a.centralKitchen = a.centralKitchen || t.centralKitchen;
      for (const k of ['mill', 'farm', 'pastry']) if (t.facilities[k]) a.facilities[k] = true;
      a.influence = Math.min(1, (a.influence || 0) + (t.influence || 0));
      // ④ 目标退出
      this._s(targetId).acquired = true;
      t.alive = false; t.workers = 0; t.bread = 0; t.pastry = 0;
      this.lastAction = `${a.name} 收购 ${t.name}（接管现金 ${tCash.toFixed(0)}，溢价 ${pay.toFixed(0)}）`;
      e.log('event', `🤝 ${this.lastAction}`);
      return { ok: true, msg: this.lastAction };
    }

    snapshot() {
      const out = {};
      for (const f of this.e.firms) {
        const st = this.state[f.id] || {};
        const bonds = st.bonds || [];
        out[f.id] = {
          listed: !!st.listed, shares: st.shares || 0, sharePrice: st.sharePrice || 0,
          bondDebt: Math.round(bonds.reduce((s, b) => s + b.outstanding, 0) * 100) / 100,
          acquired: !!st.acquired,
        };
      }
      return out;
    }

    toJSON() { return { state: this.state, lastAction: this.lastAction }; }
    fromJSON(d) { if (d) { this.state = d.state || {}; this.lastAction = d.lastAction; } }
  }

  Finance.MAX_MARKUP = MAX_MARKUP;
  root.GP = root.GP || {};
  root.GP.Finance = Finance;
})(typeof window !== 'undefined' ? window : globalThis);
