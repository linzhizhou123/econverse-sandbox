/* ============================================================
 * crisis.js — 指令8（M5 巨头与金融）：系统性危机与跨国传染
 *
 * 三类危机（全部是「系统涌现」，不写脚本触发）：
 *   ① 银行危机：国内不良贷款率过高 → 信贷冻结
 *   ② 货币危机：外国净头寸过度赤字（或银行危机）→ 本币贬值（浮动汇率下）
 *   ③ 债务危机：企业债券/贷款大面积违约（并入银行危机触发条件）
 *
 * 跨国传染「双通道」（大纲明确要求）：
 *   - 贸易通道：国内危机 → 全球运价指数飙升（运力紧张）→ 各国进口成本普涨
 *   - 金融通道：国内危机 → 伙伴国风险升水上升 + 本币承压贬值
 * 危机只在「参数层面」改变世界（运价/汇率/伙伴风险/宏观乘数），不直接造钱或灭钱，
 * 因此货币守恒不变式天然成立。
 * ============================================================ */
(function (root) {
  'use strict';

  class Crisis {
    constructor(e) {
      this.e = e;
      this.domestic = false;     // 国内是否处于危机
      this.type = null;          // 'bank' | 'currency' | 'debt' | null（最近触发的类型）
      this.partnerRisk = {};     // countryId -> 0~1 风险升水（金融通道传染强度）
      this.day = 0;
      this.episodes = 0;         // 危机爆发次数（供统计）
    }

    /** 每日推进：检测国内危机并沿双通道向伙伴国传染 */
    tick() {
      const e = this.e, L = e.ledger, w = e.world, bank = e.bank;
      // ── 国内危机判定（滞后指标，避免单日波动误判）──
      const totalLoans = bank.totalLoans();
      const nplRatio = totalLoans > 0 ? bank.npl / totalLoans : 0;
      const depression = e.macro.phase === 'depression';
      const wasDomestic = this.domestic;
      this.domestic = nplRatio > 0.15 || depression;

      if (this.domestic && !wasDomestic) {
        this.episodes++;
        this.type = nplRatio > 0.15 ? 'bank' : 'depression';
        e.log('crisis', `🏦 国内${this.type === 'bank' ? '银行' : '经济'}危机爆发：信贷冻结，经贸易与金融双通道向伙伴国传染`);
      }

      if (this.domestic) {
        // 贸易通道：全球运价指数飙升（运力紧张），所有在途/未来进口成本普涨
        w.freightIndex = Math.min(3.0, Math.round((w.freightIndex + 0.4) * 100) / 100);
        // 金融通道：伙伴国风险升水上升
        for (const c of w.countries) {
          this.partnerRisk[c.id] = Math.min(1, Math.round(((this.partnerRisk[c.id] || 0) + 0.25) * 100) / 100);
        }
        // 金融通道（对内）：浮动汇率下本币承压贬值
        if (e.fxRegime === 'floating') e.fx = Math.min(11, Math.round((e.fx + 0.3) * 100) / 100);
      } else {
        // 危机缓和：风险升水缓慢回落
        for (const c of w.countries) {
          this.partnerRisk[c.id] = Math.max(0, Math.round(((this.partnerRisk[c.id] || 0) - 0.02) * 100) / 100);
        }
      }

      // ── 货币危机（金融通道，独立于银行危机）──
      // 记账约定（见 engine.js 快照）：foreignNet>0 = 我国贸易逆差（对外负债累积）；<0 = 顺差。
      // 持续逆差 → 对外负债堆积 → 本币承压贬值（浮动汇率下）。
      const foreignNet = L.balance('foreign');
      if (foreignNet > 8000 && e.fxRegime === 'floating') {
        e.fx = Math.min(11, Math.round((e.fx + 0.2) * 100) / 100);
        if (!this.domestic) { this.type = 'currency'; e.log('crisis', '💱 货币危机：持续贸易逆差致对外负债累积，本币贬值'); }
      }

      this.day = e.day;
    }

    /** 伙伴国风险是否高（UI/引擎可用于压低该国对我国的需求或抬高其进口成本） */
    riskOf(countryId) { return this.partnerRisk[countryId] || 0; }

    snapshot() {
      return {
        domestic: this.domestic,
        type: this.type,
        partnerRisk: Object.assign({}, this.partnerRisk),
        episodes: this.episodes,
      };
    }

    toJSON() { return { domestic: this.domestic, type: this.type, partnerRisk: this.partnerRisk, episodes: this.episodes }; }
    fromJSON(d) { if (d) { this.domestic = !!d.domestic; this.type = d.type; this.partnerRisk = d.partnerRisk || {}; this.episodes = d.episodes || 0; } }
  }

  root.GP = root.GP || {};
  root.GP.Crisis = Crisis;
})(typeof window !== 'undefined' ? window : globalThis);
