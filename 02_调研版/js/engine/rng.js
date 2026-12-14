/* ============================================================
 * rng.js — 种子随机数（确定性重放的基础）
 * 同一个 seed → 完全相同的随机序列 → 实验可复现
 * 算法：mulberry32（轻量、快速、质量足够仿真用）
 * ============================================================ */
(function (root) {
  'use strict';

  class RNG {
    constructor(seed) {
      this.seed = (seed >>> 0);
      this._s = (seed >>> 0);
    }
    /** 返回 [0,1) 均匀随机数 */
    next() {
      this._s = (this._s + 0x6D2B79F5) >>> 0;
      let t = this._s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }
    /** 返回 [min,max) 均匀随机数 */
    range(min, max) { return min + this.next() * (max - min); }
    /** 围绕 x 上下浮动 pct 比例，如 around(100, 0.1) → [90,110) */
    around(x, pct) { return x * this.range(1 - pct, 1 + pct); }
  }

  root.GP = root.GP || {};
  root.GP.RNG = RNG;
})(typeof window !== 'undefined' ? window : globalThis);
