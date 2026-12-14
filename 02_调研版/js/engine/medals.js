/* ============================================================
 * medals.js — 阶段勋章系统（底部 Tab / 高阶玩法的唯一解锁钥匙）
 *
 * 与 achievements.js 的分工（两套并存，互不干扰）：
 *   achievements.js = 知识成就（12 枚，教学内容，未解锁也可见，不做门禁）
 *   medals.js       = 阶段勋章（6 枚，里程碑，唯一的解锁门禁）
 *
 * 递进顺序（不可跳级）：
 *   初创店主(主页) → 连锁拓张(连锁经营) → 产业深耕(产业体系)
 *   → 资本入局(资本市场) → 全球化巨头(全球市场) → 政策调控(全球市场·三级页)
 *
 * 纪律：
 *   - check/progress 只读引擎既有数据 + 本实例累计量，零记账、不改账本、不改守恒。
 *   - 持久化只写 localStorage['gp_medals']（引擎层不碰 localStorage）。
 *   - 豁免：URL 带 ?demo=1 或 ?survey=1 时全解锁（答辩演示 / 调研版不能被门禁挡住）。
 * ============================================================ */
(function (root) {
  'use strict';

  /* ---------------- 阈值（集中可调） ---------------- */
  const T = {
    chainRevenue: 30000,     // 连锁拓张：累计营收
    chainStreak: 3,          // 连锁拓张：连续盈利天数
    industryStores: 3,       // 产业深耕：门店总数
    globalInfluence: 0.35,   // 全球化巨头：市场影响力（市占率）
  };

  /* ---------------- 6 枚阶段勋章 ---------------- */
  const MEDALS = [
    {
      id: 'startup', stage: 1, name: '初创店主勋章', icon: '🥐', tab: 'home',
      desc: '你盘下街角第一家面包店。所有伟大的商业故事，都从每天揉面、定价、算清一笔账开始。',
      target: '进入游戏自动获得',
      check: function () { return true; },
      progress: function () { return 1; },
    },
    {
      id: 'chain', stage: 2, name: '连锁拓张勋章', icon: '🏪', tab: 'chain',
      desc: '单店模型跑通了：稳定盈利、现金流为正。现在你有资格把这一套复制到第二条街。',
      target: '累计营收 ≥ ' + T.chainRevenue + ' 且连续 ' + T.chainStreak + ' 天盈利',
      check: function (e, s) { return s.cumRevenue >= T.chainRevenue && s.profitStreak >= T.chainStreak; },
      progress: function (e, s) {
        return 0.5 * Math.min(1, s.cumRevenue / T.chainRevenue) + 0.5 * Math.min(1, s.profitStreak / T.chainStreak);
      },
    },
    {
      id: 'industry', stage: 3, name: '产业深耕勋章', icon: '🏭', tab: 'industry',
      desc: '门店铺开后，成本不再由别人说了算。向上游走一步，把面粉和原料攥在自己手里。',
      target: '门店总数 ≥ ' + T.industryStores + ' 家',
      check: function (e) { return (e.player && e.player.stores || 1) >= T.industryStores; },
      progress: function (e) { return Math.min(1, ((e.player && e.player.stores) || 1) / T.industryStores); },
    },
    {
      id: 'capital', stage: 4, name: '资本入局勋章', icon: '💹', tab: 'capital',
      desc: '产业链成型，你不再只是"卖面包的"，而是一个可以估值、可以融资、可以被并购的行业玩家。',
      target: '产业链成型：建成面粉厂 + 启用中央厨房',
      check: function (e) {
        const f = e.player; if (!f) return false;
        return !!(f.facilities && f.facilities.mill) && !!f.centralKitchen;
      },
      progress: function (e) {
        const f = e.player; if (!f) return 0;
        return 0.5 * (f.facilities && f.facilities.mill ? 1 : 0) + 0.5 * (f.centralKitchen ? 1 : 0);
      },
    },
    {
      id: 'global', stage: 5, name: '全球化巨头勋章', icon: '🌍', tab: 'global',
      desc: '国内市场竞争格局已定，你的名字出现在海关的报关单上。接下来是汇率、关税与世界市场。',
      target: '完成一次资本运作（上市 / 发债 / 并购）且市场影响力 ≥ ' + Math.round(T.globalInfluence * 100) + '%',
      check: function (e) {
        const f = e.player; if (!f) return false;
        const fs = (e.finance && e.finance.snapshot ? e.finance.snapshot()[f.id] : null) || {};
        const didCapital = !!fs.listed || (fs.bondDebt || 0) > 0 || !!fs.acquired;
        return didCapital && (f.influence || 0) >= T.globalInfluence;
      },
      progress: function (e) {
        const f = e.player; if (!f) return 0;
        const fs = (e.finance && e.finance.snapshot ? e.finance.snapshot()[f.id] : null) || {};
        const didCapital = !!fs.listed || (fs.bondDebt || 0) > 0 || !!fs.acquired;
        return 0.6 * (didCapital ? 1 : 0) + 0.4 * Math.min(1, (f.influence || 0) / T.globalInfluence);
      },
    },
    {
      id: 'policy', stage: 6, name: '政策调控权限', icon: '⚖️', tab: 'global', sub: 'policy',
      desc: '规模大到能影响一国福利，你就拿到了政策实验台钥匙：关税、配额、补贴，随手可调，代价实时可见。',
      target: '获得「全球化巨头勋章」后自动解锁',
      check: function (e, s) { return !!s.unlocked.global; },
      progress: function (e, s) { return s.unlocked.global ? 1 : 0; },
    },
  ];

  const KEY = 'gp_medals';

  /* ---------------- 豁免：测评 / 调研 / 演示 不被门禁挡住 ----------------
     survey = 用户调研测试版（?survey=1，走「新手关税关 → 关税实验台」链路）。 */
  function isExempt() {
    try {
      const q = (root.location && root.location.search) || '';
      return /(\?|&)(demo|survey)=/i.test(q);
    } catch (err) { return false; }
  }

  class Medals {
    constructor(engine) {
      this.e = engine;
      this.exempt = isExempt();
      this._pending = [];               // 待播报（UI 层消费）
      const st = this._load();
      this.state = st;                  // { unlocked:{}, cumRevenue, profitStreak, lastDay }
      // 第一枚勋章：进游戏即拥有
      if (!this.state.unlocked.startup) {
        this.state.unlocked.startup = Date.now();
        this._pending.push(MEDALS[0]);
        this._save();
      }
    }

    /* ---------- 持久化 ---------- */
    _load() {
      let raw = null;
      try { raw = JSON.parse(root.localStorage.getItem(KEY) || 'null'); } catch (err) { raw = null; }
      const base = { unlocked: {}, cumRevenue: 0, profitStreak: 0, lastDay: -1 };
      if (raw && typeof raw === 'object') {
        base.unlocked = raw.unlocked && typeof raw.unlocked === 'object' ? raw.unlocked : {};
        base.cumRevenue = Number(raw.cumRevenue) || 0;
        base.profitStreak = Number(raw.profitStreak) || 0;
        base.lastDay = Number(raw.lastDay) || -1;
      }
      return base;
    }
    _save() {
      try { root.localStorage.setItem(KEY, JSON.stringify(this.state)); } catch (err) { /* 忽略 */ }
    }

    /* ---------- 每日判定（引擎挂钩点，与 achievements.checkAll 同位置调用） ---------- */
    checkAll(e) {
      if (!e) return;
      const s = this.state;
      try {
        const p = e.player;
        // 同一天重复调用不重复累计
        if (p && e.day !== s.lastDay) {
          s.cumRevenue = Math.round((s.cumRevenue + (p.revenue || 0)) * 100) / 100;
          s.profitStreak = (p.profit > 0) ? s.profitStreak + 1 : 0;
          s.lastDay = e.day;
        }
      } catch (err) { /* 静默 */ }

      for (const m of MEDALS) {
        if (s.unlocked[m.id]) continue;
        // 不可跳级：前一阶段未解锁则本阶段不判定
        const prev = MEDALS[m.stage - 2];
        if (prev && !s.unlocked[prev.id]) continue;
        let hit = false;
        try { hit = !!m.check.call(this, e, s); } catch (err) { hit = false; }
        if (!hit) continue;
        s.unlocked[m.id] = Date.now();
        this._pending.push(m);
      }
      this._save();
    }

    /* ---------- 查询 ---------- */
    /** 是否已解锁（豁免模式恒为 true） */
    has(id) {
      if (this.exempt) return true;
      return !!this.state.unlocked[id];
    }
    /** 进度 0..1 */
    progress(id) {
      if (this.has(id)) return 1;
      const m = MEDALS.find(x => x.id === id);
      const e = this.e;
      if (!m || !e) return 0;
      try { return Math.max(0, Math.min(1, m.progress.call(this, e, this.state))); }
      catch (err) { return 0; }
    }
    /** 某 Tab 能否进入 */
    tabUnlocked(tabId) {
      if (this.exempt) return true;
      const m = MEDALS.find(x => x.tab === tabId && !x.sub);
      return m ? this.has(m.id) : true;
    }
    /** 某 Tab 对应的勋章 */
    medalOfTab(tabId) {
      return MEDALS.find(x => x.tab === tabId && !x.sub) || null;
    }
    /** 下一枚待解锁勋章（用于「即将解锁」提示） */
    nextMedal() {
      for (const m of MEDALS) if (!this.state.unlocked[m.id]) return m;
      return null;
    }
    /** 取走待播报队列 */
    drainPending() {
      const p = this._pending.slice();
      this._pending.length = 0;
      return p;
    }
    /** 荣誉墙用：全部勋章 + 状态 */
    list() {
      return MEDALS.map(m => ({
        id: m.id, stage: m.stage, name: m.name, icon: m.icon,
        desc: m.desc, target: m.target, tab: m.tab, sub: m.sub,
        unlocked: this.has(m.id),
        progress: this.progress(m.id),
        at: this.state.unlocked[m.id] || 0,
      }));
    }
    /** 复位（测试/重开用） */
    reset() {
      this.state = { unlocked: { startup: Date.now() }, cumRevenue: 0, profitStreak: 0, lastDay: -1 };
      this._save();
    }
  }

  root.GP = root.GP || {};
  root.GP.Medals = Medals;
  root.GP.MEDALS = MEDALS;
  root.GP.MEDAL_THRESHOLDS = T;
})(typeof window !== 'undefined' ? window : globalThis);
