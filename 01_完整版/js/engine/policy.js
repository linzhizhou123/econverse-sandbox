/* ============================================================
 * policy.js — 指令 7：M4 政策实验台（引擎层）
 *
 * 让教师/学生做「如果……会怎样」的政策推演。本模块只算参数、做局部均衡
 * 福利计算、把政策旋钮写回引擎（利率/准备金/财政/产业补贴），绝不凭空
 * 创造或消灭货币——所有政府收支都走 ledger 的 gov 账户（纯转移），货币
 * 守恒不变式自然成立。
 *
 * 两块职责：
 *   1. PolicyBench（政策状态 + 接入实时仿真）
 *      - 贸易政策工具箱：从价税 / 从量税 / 配额 / 出口补贴 / 非关税壁垒 /
 *        贸易协定(自贸=互免、关税同盟=共同对外关税) / 反倾销调查
 *      - 政府/央行视角：政策利率 / 存款准备金率 / 财政支出 / 产业补贴 /
 *        泰勒规则(自动加息抗通胀)
 *      - effectiveTariff / effectiveSpecific 喂给 world.js 的 importCIF，
 *        使每一项政策真实改变跨国贸易流量（而非只算福利图）
 *   2. 局部均衡福利模型 welfare() + 福利图 SVG 生成 welfareDiagram()
 *      —— 关税调整时实时显示消费者剩余/生产者剩余/政府收入/无谓损失
 *         （哈伯格三角）。按马歇尔需求/供给曲线（线性）计算。
 *
 * 铁律：UI 不算经济数字，只调用本模块的纯函数渲染；本模块不写任何 UI。
 * ============================================================ */
(function (root) {
  'use strict';

  // 本国中性禀赋（用于福利图本国供给曲线截距）：资源/劳动/资本/技术均取 1，
  // 即一个「无特殊比较优势」的参照国成本。
  const HOME_NEUTRAL = { wheatMult: 1, wageMult: 1, equipMult: 1 };

  class PolicyBench {
    constructor() {
      // ── 贸易政策工具箱（逐项可调）──
      this.tariffPct = 0;        // 从价税 0~0.5（50%）
      this.specificTariff = 0;   // 从量税（每单位货物附加的本币成本）
      this.quota = 0;            // 配额（0 = 不限；>0 时进口量封顶，价格内生化）
      this.exportSubsidy = 0;    // 出口补贴（每单位出口，政府补给本国企业）
      this.ntbCost = 0;          // 非关税壁垒（技术标准/许可证 = 每件通关成本）
      this.agreement = 'none';   // 'none' | 'fta'(自贸互免) | 'union'(关税同盟·共同对外关税)
      this.antiDumping = false;  // 反倾销调查：对非比较优势出口国加征惩罚性关税

      // ── 政府 / 央行视角 ──
      this.interestRate = 0.003; // 政策利率（日利率；喂给 bank.INTEREST_RATE）
      this.reserveRatio = 0.10;  // 存款准备金率 0.05~0.30（越高放贷能力越弱）
      this.fiscalSpend = 0;      // 财政支出（每日 gov→居民，刺激需求；受 gov 余额约束）
      this.industrialSubsidy = 0;// 产业补贴（每日 每工人 gov→企业，降低用工成本）
      this.taylorRule = false;   // 泰勒规则：央行按通胀/产出缺口自动加息抗通胀

      // ── 指令8：市场势力 / 反垄断 ──
      // 市占率(influence)越高 → 垄断加价越高（引擎在 _updateInfluence 中按 influence×MAX_MARKUP 加成）；
      // 开启反垄断且 influence 超阈值 → 加价被强制压到 5% 上限并罚款，使价格回落。
      this.antitrust = { active: false, threshold: 0.40 };
    }

    /* ── 有效从价税率（喂给 world.importCIF 的 ad-valorem 部分）──
     * 自贸(fta) → 互免关税（0）；关税同盟(union) → 共同对外关税（至少 10%）；
     * 反倾销 → 对非比较优势出口国加征 25% 惩罚税。 */
    effAdValorem(good, countryId, world) {
      let t = this.tariffPct;
      if (this.agreement === 'fta') t = 0;
      else if (this.agreement === 'union') t = Math.max(t, 0.10);
      if (this.antiDumping && world && world.cheapest(good) !== countryId) t += 0.25;
      return Math.min(1, Math.max(0, t));
    }

    /* ── 有效从量成本（从量税 + 非关税壁垒，每单位）── */
    effSpecific() {
      return Math.max(0, this.specificTariff) + Math.max(0, this.ntbCost);
    }

    /* ── 出口补贴（每单位）── */
    effExportSubsidy() {
      return Math.max(0, this.exportSubsidy);
    }

    /* ── 泰勒规则：央行按通胀与产出缺口自动定政策利率（抗通胀）──
     *   r = r* + 1.5×(π−π*) + 0.5×产出缺口；r*=0.003(≈年化110%基准日利率) */
    taylorRate(inflation, outputGap) {
      const target = 0.003 + 1.5 * (inflation - 0.03) + 0.5 * (outputGap || 0);
      return Math.max(0.0005, Math.min(0.05, Math.round(target * 1000) / 1000));
    }

    /* ── 局部均衡福利模型（哈伯格三角）──
     * 输入：Pw = 自由贸易下该商品的「进口到岸基准价」（世界供给价，由 world 计算）；
     *       good = 商品（用于取本国中性成本作供给截距）。
     * 假设：小国模型——世界供给在 Pw 处完全弹性（水平线）；本国需求向下、供给向上（线性）。
     * 产出：自由贸易与征税后的  quantity / price / 消费者剩余 / 生产者剩余 /
     *       政府收入 / 无谓损失（DWL），供福利图与「政府收入先升后降」断言使用。 */
    welfare(Pw, good) {
      const home = root.GP.domesticCost(HOME_NEUTRAL, good); // 本国中性边际成本（供给截距）
      const Pmax = Pw * 2.5;        // 需求 choke 价（价格高到需求为 0）
      const Qref = 300;             // 参考需求量级（教学标定）
      const Qd = (P) => Math.max(0, Qref * (Pmax - P) / Pmax);
      // 供给斜率：若本国在自由贸易价有成本优势→给 30% 自给；否则纯进口国（关税后才进入）
      let d, Ps0 = home;
      if (home < Pw) {
        const qdPw = Qd(Pw);
        d = (0.3 * qdPw) / (Pw - home);
      } else {
        const qd2 = Qd(2 * Pw);
        d = Math.max(0.001, (0.8 * qd2) / (2 * Pw - home));
      }
      const Qs = (P) => Math.max(0, d * (P - Ps0));

      // 政策楔子（从价 + 从量 + NTB 折算成「价格楔」）
      const effAd = this.agreement === 'fta' ? 0
        : (this.agreement === 'union' ? Math.max(this.tariffPct, 0.10) : this.tariffPct);
      const wedge0 = Pw * effAd + this.specificTariff + this.ntbCost;

      // 自由贸易均衡
      const qdFree = Qd(Pw), qsFree = Qs(Pw), mFree = qdFree - qsFree;

      // 征税后国内价（配额内生化价格）
      let Pd = Pw + wedge0;
      let mT = Qd(Pd) - Qs(Pd);
      if (this.quota > 0 && mT > this.quota) {
        // 配额 binding：解 Pd 使 Qd(Pd)-Qs(Pd)=quota（线性反解）
        const b = Qref / Pmax;
        let Pqs = (Qref + d * Ps0 - this.quota) / (b + d);
        if (Pqs < Ps0) Pqs = Ps0;
        Pd = Pqs;
        mT = this.quota;
      }
      mT = Math.max(0, mT);

      const qdT = Qd(Pd), qsT = Qs(Pd);
      const wedge = Math.max(0, Pd - Pw);

      // 福利（三角形面积）
      const CSfree = 0.5 * (Pmax - Pw) * qdFree;
      const CS = 0.5 * (Pmax - Pd) * qdT;
      const PSfree = Ps0 < Pw ? 0.5 * (Pw - Ps0) * qsFree : 0;
      const PS = Ps0 < Pd ? 0.5 * (Pd - Ps0) * qsT : 0;
      const govRev = wedge * mT;                 // 关税 + 配额租（政府/牌照收入）
      const dwl = 0.5 * wedge * Math.max(0, mFree - mT); // 哈伯格三角（生产+消费无谓损失）

      return {
        good, Pw: round2(Pw), Pmax: round2(Pmax), Ps0: round2(Ps0),
        Pd: round2(Pd), wedge: round2(wedge), effAd: round2(effAd),
        home: round2(home),
        // ↓ 纯新增：供 tariff-teach.js 画曲线用（需求参考量级 + 供给斜率）。
        //   只是把函数内部已算好的量带出来，不改变任何既有字段与数值。
        Qref: Qref, d: d,
        qdFree: Math.round(qdFree), qsFree: Math.round(qsFree), mFree: Math.round(mFree),
        qdT: Math.round(qdT), qsT: Math.round(qsT), mT: Math.round(mT),
        CS: Math.round(CS), PS: Math.round(PS),
        CSfree: Math.round(CSfree), PSfree: Math.round(PSfree),
        govRev: Math.round(govRev), dwl: Math.round(dwl),
        quotaBinding: this.quota > 0 && mT >= this.quota,
      };
    }

    snapshot() {
      return {
        tariffPct: this.tariffPct, specificTariff: this.specificTariff, quota: this.quota,
        exportSubsidy: this.exportSubsidy, ntbCost: this.ntbCost, agreement: this.agreement,
        antiDumping: this.antiDumping,
        interestRate: this.interestRate, reserveRatio: this.reserveRatio,
        fiscalSpend: this.fiscalSpend, industrialSubsidy: this.industrialSubsidy,
        taylorRule: this.taylorRule,
        antitrust: { active: !!this.antitrust.active, threshold: this.antitrust.threshold },
      };
    }
    fromJSON(d) {
      if (!d) return;
      Object.assign(this, d);
    }
  }

  function round2(x) { return Math.round(x * 100) / 100; }

  /* ── 福利图 SVG（哈伯格三角可视化）──
   * 纯展示函数：输入 welfare() 的结果，输出一段 SVG 字符串。
   * 坐标轴：横=数量，纵=价格；画世界供给(水平Pw)、需求线、供给线，
   * 阴影 消费者剩余(绿) / 生产者剩余(蓝) / 政府收入(橙) / 无谓损失(红)。 */
  function welfareDiagram(wf) {
    const W = 320, H = 200, padL = 38, padB = 26, padT = 10, padR = 12;
    const x0 = padL, y0 = H - padB;
    const Pmax = wf.Pmax, Qmax = Math.max(wf.qdFree, wf.qdT, 1) * 1.08;
    const sx = (q) => x0 + (q / Qmax) * (W - padL - padR);
    const sy = (p) => y0 - (p / Pmax) * (y0 - padT);
    const line = (x1, y1, x2, y2, color, w) =>
      `<line x1="${sx(x1).toFixed(1)}" y1="${sy(y1).toFixed(1)}" x2="${sx(x2).toFixed(1)}" y2="${sy(y2).toFixed(1)}" stroke="${color}" stroke-width="${w || 1.5}"/>`;
    const poly = (pts, fill, op) =>
      `<polygon points="${pts.map(p => `${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(' ')}" fill="${fill}" fill-opacity="${op}" stroke="none"/>`;
    let s = `<svg viewBox="0 0 ${W} ${H}" width="100%" preserveAspectRatio="xMidYMid meet" style="background:#fff;border-radius:8px">`;
    // 轴
    s += line(0, Pmax, 0, 0, '#cbd5e1', 1);          // Y 轴
    s += line(0, 0, Qmax, 0, '#cbd5e1', 1);          // X 轴
    s += `<text x="${x0 - 6}" y="${sy(Pmax) + 4}" font-size="9" fill="#64748b" text-anchor="end">价</text>`;
    s += `<text x="${sx(Qmax) - 2}" y="${y0 + 14}" font-size="9" fill="#64748b" text-anchor="end">量</text>`;
    // 世界供给（水平 Pw）
    s += line(0, wf.Pw, Qmax, wf.Pw, '#94a3b8', 1.5);
    s += `<text x="${sx(Qmax) - 2}" y="${sy(wf.Pw) - 3}" font-size="9" fill="#64748b" text-anchor="end">世界价 Pw</text>`;
    // 需求线（Pmax→0）
    s += line(0, Pmax, Qmax, 0, '#16a34a', 2);
    // 供给线：过 (0, Ps0)，斜率由 (qsFree, Pw) 确定；纯进口国时给一个较陡斜率
    const slope = wf.qsFree > 0.5 ? (wf.Pw - wf.Ps0) / wf.qsFree
      : (wf.Pw - wf.Ps0) / Math.max(1, wf.qdFree * 0.3);
    const qEnd = wf.qdFree * 1.4;
    const pEnd = wf.Ps0 + qEnd / Math.max(0.001, slope);
    s += line(0, wf.Ps0, qEnd, pEnd, '#2563eb', 2);
    // 消费者剩余（自由贸易）：(Pmax,Pw) 与需求线、Pw 线围成
    s += poly([[0, wf.Pw], [wf.qdFree, wf.Pw], [wf.qdFree, Pmax]], '#16a34a', 0.18);
    // 生产者剩余（自由贸易）：(0,Ps0)-(qsFree,Ps0)-供给线
    if (wf.Ps0 < wf.Pw) s += poly([[0, wf.Ps0], [wf.qsFree, wf.Ps0], [wf.qsFree, wf.Pw]], '#2563eb', 0.18);
    // 征税后：国内价 Pd
    if (wf.Pd > wf.Pw + 1e-6) {
      s += line(0, wf.Pd, Qmax, wf.Pd, '#f59e0b', 1.2);
      // 政府收入矩形：(qdT..? )  实际为 [0,qdT]×[Pw,Pd] 中进口部分——简化为 (0,Pw)-(mT,Pw)-(mT,Pd)-(0,Pd) 的进口矩形
      s += poly([[0, wf.Pw], [wf.mT, wf.Pw], [wf.mT, wf.Pd], [0, wf.Pd]], '#f59e0b', 0.30);
      // 无谓损失三角形：(qdT,Pw)-(qdFree,Pw)-(qsFree? ) 近似用 (mFree 区间)
      s += poly([[wf.mT, wf.Pw], [wf.mFree, wf.Pw], [wf.mT, wf.Pd]], '#dc2626', 0.35);
      s += `<text x="${sx(wf.mT) + 2}" y="${sy((wf.Pw + wf.Pd) / 2)}" font-size="8" fill="#b45309">政府收入</text>`;
      s += `<text x="${sx((wf.mT + wf.mFree) / 2)}" y="${sy(wf.Pw) - 3}" font-size="8" fill="#dc2626">无谓损失</text>`;
    }
    // 关键点
    s += `<circle cx="${sx(wf.qdFree).toFixed(1)}" cy="${sy(wf.Pw).toFixed(1)}" r="2.5" fill="#16a34a"/>`;
    if (wf.Pd > wf.Pw + 1e-6)
      s += `<circle cx="${sx(wf.qdT).toFixed(1)}" cy="${sy(wf.Pd).toFixed(1)}" r="2.5" fill="#f59e0b"/>`;
    s += `</svg>`;
    return s;
  }

  root.GP = root.GP || {};
  root.GP.PolicyBench = PolicyBench;
  root.GP.welfareDiagram = welfareDiagram;
})(typeof window !== 'undefined' ? window : globalThis);
