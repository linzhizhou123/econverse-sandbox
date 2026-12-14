/* ============================================================
 * engine.js — 仿真引擎（仿真时钟 + 每日六步循环 + 快照）
 *
 * 引擎不知道界面存在：可在浏览器跑，也可在 Node 无头批量跑。
 * UI 只做两件事：读每日快照渲染、发送玩家指令。
 *
 * 每日六步循环（所有模块的"交接班"顺序，模块间禁止直接互调）：
 *   ① 企业决策与要素结算 —— 定价/用工/发工资/买面粉
 *   ② 生产               —— 工人消耗面粉烤面包（纯库存变换，不动钱）
 *   ③ 市场撮合           —— 居民买面包（动钱）
 *   ④ 贸易结算           —— P0 无（P1 接入跨国贸易链）
 *   ⑤ 银行清算           —— P0 仅做分红回流（P1 接入信贷/货币创造）
 *   ⑥ 宏观统计 + 快照    —— 物价指数/货币总量/守恒校验
 *
 * 货币环流（P0 全程守恒，总量 M 恒定）：
 *   企业→居民：工资、分红     企业→面粉厂：采购面粉
 *   居民→企业：买面包         面粉厂→居民：分红
 * ============================================================ */
(function (root) {
  'use strict';
  const { RNG, Ledger, Firm, Market, AI } = root.GP;
  const FAC_NAME = { mill: '磨坊', farm: '麦田', pastry: '糕点线' };  // 指令4 设施中文名
  const MODE_NAME = { air: '空运', sea: '海运', land: '陆运' };       // 运输方式中文名（默认海运）

  class Engine {
    constructor(opts) {
      opts = opts || {};
      // 玩家默认销售模式：'auto'（引擎每日自动卖出）| 'manual'（玩家手动决定卖国内/出口）。
      // 教学 新手村.html 保持默认 'auto' 不扰动教学流；自由沙盘 自由沙盘.html 由 main.js 传入 'manual'。
      this.playerSalesMode = opts.playerSalesMode || 'auto';
      this.reset(opts.seed !== undefined ? opts.seed : 42);
    }

    /** 建世界：账户、企业、初始禀赋。同 seed = 完全同一个世界 */
    reset(seed) {
      this.seed = (seed >>> 0);
      this.rng = new RNG(this.seed);
      this.ledger = new Ledger();
      this.bank = new root.GP.Bank();   // 每引擎独立银行实例
      this.day = 0;
      this.events = [];        // 事件流（UI 展示 + 将来回放器的原料）
      this.history = [];       // 宏观历史（画曲线用）
      this.playerAuto = false; // 玩家托管开关（无头测试用跟随AI代管）
      this.conserved = true;   // 守恒状态

      // ── 部门账户 ──
      this.ledger.open('household', 100000); // 居民部门（消费者+工人+股东）
      this.ledger.open('flourMill', 20000);  // 面粉厂（外部磨粉供应商池：玩家/AI 外购面粉时收款，留存后分红）
      this.ledger.open('wheatSector', 10000); // 指令4：小麦上游部门（自磨面粉时收款，留存后分红回流）
      this.ledger.open('gov', 0);            // 政府（关税收入，属于国内 M）
      this.ledger.open('foreign', 0);        // 世界其他部门（可透支，代表国际收支逆差）

      // ── 企业（玩家 + 三种人格 AI）──
      this.firms = [
        new Firm({ id: 'p',  name: '我的面包店',       isPlayer: true,  price: 10.0, workers: 3, flour: 60, flourPrice: 3, personality: 'player', salesMode: this.playerSalesMode }),
        new Firm({ id: 'a1', name: '猛火烘焙(激进)',   isPlayer: false, price: 9.5,  workers: 3, flour: 60, flourPrice: 3, personality: 'aggr' }),
        new Firm({ id: 'a2', name: '稳稳坊(保守)',     isPlayer: false, price: 11.0, workers: 3, flour: 60, flourPrice: 3, personality: 'cons' }),
        new Firm({ id: 'a3', name: '跟风西饼屋(跟随)', isPlayer: false, price: 10.0, workers: 3, flour: 60, flourPrice: 3, personality: 'follow' }),
      ];
      for (const f of this.firms) {
        this.ledger.open('firm:' + f.id, 5000);
        f.cash = this.ledger.balance('firm:' + f.id);
        f.influence = 0;   // 指令2：系统影响力（营收份额滚动均值）；初值 0，首日退化用销量加权均价
      }

      // ── 宏观状态机 + 双向传导层（指令 1；乘数只改参数，不动钱）──
      this.macro = new root.GP.Macro(this);

      // ── 多国贸易世界（指令 6：禀赋矩阵 + 六环运输 + BOP）──
      this.world = new root.GP.World(this);

      // ── 政策实验台（指令 7：M4 贸易政策工具箱 + 政府/央行视角）──
      this.policy = new root.GP.PolicyBench();

      // ── 金融市场（指令 8：上市/发债/并购）──
      this.finance = new root.GP.Finance(this);

      // ── 系统性危机与跨国传染（指令 8：M5 双通道传染）──
      this.crisis = new root.GP.Crisis(this);

      // ── 国际贸易参数（P2/P3）──
      this.fx = 7.0;          // 汇率：1 外币 = 7 本币（玩家/政府可调控）
      this.fxRegime = 'floating'; // P3：汇率制度 floating(浮动) | fixed(固定钉住)
      this.fxPeg = 7.0;       // P3：固定汇率目标（fixed 时生效）
      this.tradeRegime = 'open';   // P3：贸易政策 open(开放) | fta(自贸协定) | sanction(制裁禁运)
      this.tariff = 0.0;      // 进口关税税率（0~0.3）
      this.foreignBase = 350; // 外国对本国面包的基础需求（数量，按汇率弹性缩放）——体验版平衡值：与进口规模匹配，净出口≈0
      this.foreignPrice = 1.4; // 外国面包在外国市场的单价（外币）
      this.importCoef = 0.12; // 进口份额系数（相对价格 importCoef×avgPrice/importPrice）——体验版平衡值

      // ── 剧本注入参数（体验版 T5 注入器；默认值=不影响沙盘）──
      this.demandShock = 1;     // 需求乘数（剧本：坏日子/街区繁荣/冬天）
      this.flourShock = 1;      // 面粉（含磨粉价差）乘数（剧本：原料冲击；ch4 用 0.35 使原料变便宜）
      this.wheatShock = 1;      // 指令4：小麦（最上游）独立冲击；默认 1，仅测试/剧本抬升上游时使用，保证「小麦涨价→面粉涨」传导
      this.tradeEnabled = true; // 贸易开关（体验版前几章关闭，尾声解锁）
      this.creditBoom = false;  // 信贷繁荣（AI 更激进借款，第 6 章用）
      this.aiLoanCap = 15000;   // AI 单户贷款上限
      this.aiPriceHack = {};    // 剧本临时改写某 AI 当日定价（id -> price，用后即焚）
      this.fixedCostEnabled = false; // 固定成本开关（第3章起开启；自由沙盘默认开启）

      // 宏观初值
      this.M0 = this.ledger.moneySupply();    // 初始货币总量（守恒基准，银行/外国不计入 M）
      this.wheatPrice = Market.wheatBasePrice(); // 指令4：今日小麦价（最上游，面粉价由它派生）
      this.flourPrice = Market.flourBasePrice(); // 今日面粉价（= 小麦价 + 磨粉价差，上行传导）
      this.avgPrice = 10;                     // 昨日市场均价
      this.lastDemand = 0;                    // 昨日国内总需求
      this.lastSold = 0;                      // 昨日国内成交
      this.lastExport = 0;                    // 昨日出口量
      this.lastImport = 0;                    // 昨日进口量
      this.lastNetExport = 0;                 // 昨日净出口（本币价值）
      this.lastExportDemand = 0;              // 昨日出口需求（汇率弹性，供不应求时大于实际出口量）
      this._takeSnapshot(true);                  // 第 0 天初始快照
      // 【挂钩点·决策复盘】决策日志 / 理论命中 / 待弹理论（只追加，不改现有初始化）
      this.decisionLog = [];
      this.hitTheories = new Set();
      this.pendingTheories = [];
      this.theory = new (root.GP.Theory)(this);
      // 【挂钩点·历史时代种子】时代字段（applyScenario 由 scenarios.js 提供；一局固定一个时代）
      this.eraId = 'modern';        // 当前时代 id（modern = 现代基线，无注入）
      this.scenario = null;         // 时代脚本 { id, script, tips }，由 applyScenario 挂载
      // 【挂钩点·知识成就】待弹成就队列（UI 轮询消费；判定结果缓存于 achievements 实例）
      this.pendingAchievements = [];
      this.achievements = root.GP.Achievements ? new (root.GP.Achievements)(this) : null;
      // 【挂钩点·阶段勋章】解锁门禁（6 枚里程碑勋章；UI 层消费 medals.drainPending()）
      this.medals = root.GP.Medals ? new (root.GP.Medals)(this) : null;
    }

    get player() { return this.firms[0]; }
    firmById(id) { return this.firms.find(f => f.id === id); }
    log(type, msg) { this.events.push({ day: this.day, type, msg }); }
    /** 指令3：三段式因果链事件（可被回放器渲染、可追溯到起因主体） */
    logCausal(trigger, response, consequence, subject) {
      this.events.push({ day: this.day, type: 'causal', trigger, response, consequence, subject });
    }

    /* ── 玩家指令（UI 调用；立即生效，边界校验在内） ── */
    command(firmId, cmd) {
      const f = this.firmById(firmId);
      // cmd.internal：内部通道，允许对 AI 企业下指令（课堂对战里 AI 自主扩产用）。
      // 外部 UI 永远不传这个标志，所以玩家侧的行为完全不变。
      if (!f || !f.alive || (!f.isPlayer && !cmd.internal)) return { ok: false, msg: '指令无效' };
      switch (cmd.type) {
        case 'setPrice': {
          const p = Math.min(Firm.CONST.PRICE_MAX, Math.max(Firm.CONST.PRICE_MIN, cmd.price));
          f.price = Math.round(p * 10) / 10;
          this._takeSnapshot(false);
          return { ok: true, msg: `定价调整为 ${f.price}` };
        }
        case 'setFx': {
          const x = Math.round(cmd.fx * 100) / 100;
          if (!(x > 0)) return { ok: false, msg: '汇率无效' };
          if (this.fxRegime === 'fixed') { this.fxPeg = x; this.fx = x; }
          else { this.fx = x; }
          this._takeSnapshot(false);
          return { ok: true, msg: `汇率${this.fxRegime === 'fixed' ? '目标(钉住)' : ''}调整为 ${this.fx}（1外币=${this.fx}本币）` };
        }
        case 'setRegime': {
          const r = cmd.regime;
          if (!['open', 'fta', 'sanction'].includes(r)) return { ok: false, msg: '未知制度' };
          // 指令7 合并口径：'fta' 不再是 tradeRegime 取值（防双字段分裂），映射到 policy.agreement
          // 唯一协定字段；tradeRegime 只承担 开放/制裁禁运。'fta' 保留入参仅为兼容旧命令/旧存档。
          if (r === 'fta') { this.policy.agreement = 'fta'; this.tradeRegime = 'open'; }
          else this.tradeRegime = r;
          this._takeSnapshot(false);
          const txt = { open: '开放', fta: '自贸协定', sanction: '制裁禁运' };
          return { ok: true, msg: r === 'fta'
            ? '已启用「自贸协定」（协定统一在 政策 → 政策工具 管理，贸易制度保持开放）'
            : `贸易政策切换为「${txt[r]}」` };
        }
        case 'setFxRegime': {
          const r = cmd.regime;
          if (!['floating', 'fixed'].includes(r)) return { ok: false, msg: '未知制度' };
          this.fxRegime = r;
          if (r === 'fixed') this.fxPeg = this.fx; // 以当前汇率为钉住锚
          this._takeSnapshot(false);
          return { ok: true, msg: '汇率制度：' + (r === 'fixed' ? `固定钉住(${this.fxPeg})` : '浮动') };
        }
        case 'setTariff': {
          const t = Math.round(cmd.tariff * 1000) / 1000;
          if (t < 0 || t > 0.5) return { ok: false, msg: '关税需在 0~50%' };
          this.tariff = t;
          this.policy.tariffPct = t;   // 同步政策工具箱（指令7）
          this._takeSnapshot(false);
          return { ok: true, msg: `进口关税率调整为 ${(this.tariff * 100).toFixed(1)}%` };
        }
        case 'setPolicy': {
          // 指令7：一次性合并写入政策实验台旋钮（逐项校验）
          const p = cmd.patch || {};
          const pol = this.policy;
          if (p.tariffPct !== undefined) { const t = Math.round(p.tariffPct * 1000) / 1000; if (t < 0 || t > 0.5) return { ok: false, msg: '从价税需在 0~50%' }; pol.tariffPct = t; this.tariff = t; }
          if (p.specificTariff !== undefined) pol.specificTariff = Math.max(0, p.specificTariff);
          if (p.quota !== undefined) pol.quota = Math.max(0, Math.floor(p.quota));
          if (p.exportSubsidy !== undefined) pol.exportSubsidy = Math.max(0, p.exportSubsidy);
          if (p.ntbCost !== undefined) pol.ntbCost = Math.max(0, p.ntbCost);
          if (p.agreement !== undefined) { if (!['none', 'fta', 'union'].includes(p.agreement)) return { ok: false, msg: '未知贸易协定' }; pol.agreement = p.agreement; }
          if (p.antiDumping !== undefined) pol.antiDumping = !!p.antiDumping;
          if (p.interestRate !== undefined) pol.interestRate = Math.max(0, Math.min(0.05, p.interestRate));
          if (p.reserveRatio !== undefined) pol.reserveRatio = Math.max(0.05, Math.min(0.30, p.reserveRatio));
          if (p.fiscalSpend !== undefined) pol.fiscalSpend = Math.max(0, p.fiscalSpend);
          if (p.industrialSubsidy !== undefined) pol.industrialSubsidy = Math.max(0, p.industrialSubsidy);
          if (p.taylorRule !== undefined) pol.taylorRule = !!p.taylorRule;
          // 指令8：市场势力 / 反垄断
          if (p.antitrustActive !== undefined) pol.antitrust.active = !!p.antitrustActive;
          if (p.antitrustThreshold !== undefined) pol.antitrust.threshold = Math.max(0.1, Math.min(0.9, p.antitrustThreshold));
          this._takeSnapshot(false);
          return { ok: true, msg: '政策实验台已更新' };
        }
        case 'buyFlour': {
          const qty = Math.floor(cmd.qty);
          if (qty <= 0) return { ok: false, msg: '数量无效' };
          const cost = Math.round(qty * this.flourPrice * 100) / 100;
          const paid = this.ledger.transfer('firm:' + f.id, 'flourMill', cost, `${f.name} 采购面粉×${qty}`);
          if (paid <= 0) return { ok: false, msg: '现金不足，采购失败' };
          f.addFlour(qty, this.flourPrice); // 记录买入价，FIFO 分层
          this._takeSnapshot(false);
          return { ok: true, msg: `买入面粉 ${qty}（支出 ${paid}）` };
        }
        case 'hire': {
          const raw = Number(cmd.qty != null ? cmd.qty : cmd.n);
          if (!Number.isFinite(raw)) return { ok: false, msg: '人数无效' };
          const real = Math.max(0, Math.min(Math.floor(raw), 50));
          if (real <= 0) return { ok: false, msg: '人数无效' };
          f.pendingHires += real;   // 招聘次日到岗
          this.macro.noteHiring(real, 'player');
          this._takeSnapshot(false);
          return { ok: true, msg: `已发布招聘 ${real} 人（明天到岗并开始发工资）` };
        }
        case 'fire': {
          const raw = Number(cmd.qty != null ? cmd.qty : cmd.n);
          if (!Number.isFinite(raw)) return { ok: false, msg: '人数无效' };
          const real = Math.max(0, Math.min(Math.floor(raw), f.workers));
          if (real <= 0) return { ok: false, msg: '人数无效' };
          const severance = real * Firm.CONST.SEVERANCE_PER_WORKER;
          const paid = this.ledger.transfer('firm:' + f.id, 'household', severance, `${f.name} 支付遣散费×${real}`);
          if (paid < severance - 1e-9) return { ok: false, msg: `现金不足，付不起遣散费 ${severance}` };
          f.workers -= real;
          this.macro.noteHiring(-real, 'player');
          this._takeSnapshot(false);
          return { ok: true, msg: `解雇 ${real} 人（付遣散费 ${severance}）` };
        }
        case 'borrow': {
          const qty = Math.floor(cmd.qty);
          if (qty <= 0) return { ok: false, msg: '金额无效' };
          const got = this.bank.lend(this.ledger, 'firm:' + f.id, qty);
          if (got <= 0) return { ok: false, msg: this.ledger.lastError || '银行拒绝放贷' };
          this.macro.noteLending(got, 'player');
          this._takeSnapshot(false);
          return { ok: true, msg: `向银行借款 ${got.toFixed(0)}（货币创造）` };
        }
        case 'repay': {
          const qty = Math.floor(cmd.qty);
          if (qty <= 0) return { ok: false, msg: '金额无效' };
          const done = this.bank.repay(this.ledger, 'firm:' + f.id, qty);
          if (done <= 0) return { ok: false, msg: '暂无贷款或现金不足' };
          this.macro.noteLending(-done, 'player');
          this._takeSnapshot(false);
          return { ok: true, msg: `偿还贷款 ${done.toFixed(0)}（货币消灭）` };
        }
        case 'openStore': {
          const cost = Firm.CONST.BRANCH_COST;
          const paid = this.ledger.transfer('firm:' + f.id, 'household', cost, `${f.name} 开新店投资`);
          if (paid < cost - 1e-9) return { ok: false, msg: `现金不足，开新店需要 ${cost}` };
          f.stores++;                 // 门店数 +1（总店之外的新店）
          f.storesBuilding++;         // 其中 1 家进入建设期
          this.log('event', `🏪 ${f.name} 开第 ${f.stores} 家店！投入 ${cost}，${Firm.CONST.BRANCH_BUILD_DAYS} 天后开业`);
          this._takeSnapshot(false);
          return { ok: true, msg: `新店动工！投入 ${cost}，${Firm.CONST.BRANCH_BUILD_DAYS} 天后开业（共 ${f.stores} 家店）` };
        }
        case 'openCentralKitchen': {
          if (f.centralKitchen) return { ok: false, msg: '中央厨房已建成' };
          if (f.stores < 2) return { ok: false, msg: '至少先开 2 家店再建中央厨房' };
          const cost = Firm.CONST.CENTRAL_KITCHEN_COST;
          const paid = this.ledger.transfer('firm:' + f.id, 'household', cost, `${f.name} 建设中央厨房`);
          if (paid < cost - 1e-9) return { ok: false, msg: `现金不足，中央厨房需要 ${cost}` };
          f.centralKitchen = true;
          this.log('event', `🏭 ${f.name} 中央厨房建成！集中烘焙摊薄固定成本`);
          this._takeSnapshot(false);
          return { ok: true, msg: `中央厨房建成！一次性投入 ${cost}，单店固定成本将随门店数下降` };
        }
        case 'buildFacility': {
          const t = cmd.facility;
          if (!['mill', 'farm', 'pastry'].includes(t)) return { ok: false, msg: '未知设施' };
          if (f.facilities[t]) return { ok: false, msg: '该设施已建成' };
          const cost = Firm.CONST[t.toUpperCase() + '_BUILD'];
          const paid = this.ledger.transfer('firm:' + f.id, 'household', cost, `${f.name} 投资建设${FAC_NAME[t]}`);
          if (paid < cost - 1e-9) return { ok: false, msg: `现金不足，建设${FAC_NAME[t]}需要 ${cost}` };
          f.facilities[t] = true;
          this._takeSnapshot(false);
          return { ok: true, msg: `${FAC_NAME[t]}建成！一次性投入 ${cost}` };
        }
        case 'millFlour': {
          if (!f.facilities.mill) return { ok: false, msg: '需先建造磨坊' };
          const qty = Math.floor(cmd.qty);
          if (qty <= 0) return { ok: false, msg: '数量无效' };
          // 自磨：消耗小麦（有麦田则自产成本更低）+ 变动磨粉成本，全部走账本（库存变换不动钱）
          const wheatCost = f.facilities.farm ? Firm.CONST.FARM_VAR : this.wheatPrice;
          const wheatAmt = Math.round(qty * wheatCost * 100) / 100;
          const millVarAmt = Math.round(qty * Firm.CONST.MILL_VAR * 100) / 100;
          const total = wheatAmt + millVarAmt;
          const paidW = f.facilities.farm
            ? this.ledger.transfer('firm:' + f.id, 'household', wheatAmt, `${f.name} 自产小麦×${qty}`)
            : this.ledger.transfer('firm:' + f.id, 'wheatSector', wheatAmt, `${f.name} 采购小麦×${qty}`);
          const paidM = this.ledger.transfer('firm:' + f.id, 'household', millVarAmt, `${f.name} 磨粉人工×${qty}`);
          if (paidW + paidM < total - 1e-9) return { ok: false, msg: '现金不足，磨粉失败' };
          f.addFlour(qty, Math.round((wheatCost + Firm.CONST.MILL_VAR) * 100) / 100); // 记录自产面粉成本（FIFO 分层）
          this._takeSnapshot(false);
          return { ok: true, msg: `自磨面粉 ${qty}（成本 ${(wheatCost + Firm.CONST.MILL_VAR).toFixed(1)}/个）` };
        }
        case 'makePastry': {
          if (!f.facilities.pastry) return { ok: false, msg: '需先建造糕点线' };
          const qty = Math.floor(cmd.qty);
          if (qty <= 0) return { ok: false, msg: '数量无效' };
          if (f.bread < qty) return { ok: false, msg: '面包库存不足' };
          const varAmt = Math.round(qty * Firm.CONST.PASTRY_VAR * 100) / 100;
          const paid = this.ledger.transfer('firm:' + f.id, 'household', varAmt, `${f.name} 糕点加工×${qty}`);
          if (paid < varAmt - 1e-9) return { ok: false, msg: '现金不足，加工失败' };
          f.bread -= qty;
          f.pastry += qty;
          this._takeSnapshot(false);
          return { ok: true, msg: `制作糕点 ${qty}（耗面包 ${qty}，加工费 ${varAmt}）` };
        }
        case 'setSalesMode': {
          // 销售模式切换：'auto'（引擎每日自动卖出国内+出口）| 'manual'（玩家手动决定卖国内/出口）
          // 手动模式下引擎市场撮合/自动出口跳过该企业，玩家用 sellDomestic / exportGoods 主动清库存
          const m = cmd.mode === 'manual' ? 'manual' : 'auto';
          f.salesMode = m;
          this._takeSnapshot(false);
          return { ok: true, msg: m === 'manual'
            ? '已切换为手动销售：点「下一天」不再自动卖货，库存由你决定——售卖清库存 或 出口赚外汇'
            : '已切换为自动销售：每天结束时引擎自动把面包/糕点卖光' };
        }
        case 'sellDomestic': {
          // 手动售卖：玩家主动把库存卖给国内居民（受居民现金硬约束），可指定 good（bread|pastry）与 qty
          const good = cmd.good === 'pastry' ? 'pastry' : 'bread';
          const have = good === 'bread' ? f.bread : f.pastry;
          if (have <= 0) return { ok: false, msg: good === 'bread' ? '没有可卖的面包库存' : '没有可卖的糕点库存' };
          // 与③市场撮合同口径：面包按有效售价（标价×(1+垄断加价)），糕点按溢价段固定参考价 14
          const price = good === 'bread'
            ? Math.round(f.price * (1 + (f.markup || 0)) * 100) / 100
            : 14;
          const cashLeft = this.ledger.balance('household');
          let q = cmd.qty !== undefined ? Math.max(0, Math.floor(cmd.qty)) : have;
          q = Math.min(q, have);
          q = Math.min(q, Math.floor(cashLeft / price));   // 居民现金硬约束：没钱就买不动
          if (q <= 0) return { ok: false, msg: '居民手里没钱了，卖不动' };
          const amt = this.ledger.transfer('household', 'firm:' + f.id, Math.round(q * price * 100) / 100, `${f.name} 手动售卖${good === 'bread' ? '面包' : '糕点'}×${q}`);
          if (amt > 0) {
            if (good === 'bread') f.bread -= q; else f.pastry -= q;
            f.sales += q; f.revenue += amt;
            this._syncFirmMoney(f);   // 同步：现金（到账本取真值）+ 利润（按当日口径重算）
            this._takeSnapshot(false);
            const left = good === 'bread' ? f.bread : f.pastry;
            return { ok: true, msg: `售出${good === 'bread' ? '面包' : '糕点'}×${q}，收入 ${amt.toFixed(2)}` + (left > 0 ? `（库存还剩 ${left}，可再卖或出口）` : '（库存已清空）') };
          }
          return { ok: false, msg: '售卖失败' };
        }
        case 'exportGoods': {
          // 出口面包/糕点到指定贸易伙伴国：货物立即离港（库存扣减），在途 N 天后到港才收款（六环）
          // 支持 cmd.mode（'air'|'sea'|'land'，默认海运）：方式真实影响在途天数与运费（展示=结算）
          const good = cmd.good;                       // 'bread' | 'pastry'
          const c = this.world.countries.find((x) => x.id === cmd.country);
          if (!c) return { ok: false, msg: '未知国家' };
          if (!['bread', 'pastry'].includes(good)) return { ok: false, msg: '该国只收面包/糕点' };
          if (this._noTrade()) return { ok: false, msg: '贸易中断（制裁/未开放）' };
          const qty = Math.floor(cmd.qty);
          if (qty <= 0) return { ok: false, msg: '数量无效' };
          const have = good === 'bread' ? f.bread : f.pastry;
          if (have < qty) return { ok: false, msg: `${good === 'bread' ? '面包' : '糕点'}库存不足` };
          if (good === 'bread') f.bread -= qty; else f.pastry -= qty;   // 离港：库存扣减（钱未结算）
          const fob = Math.round(qty * f.price * 100) / 100;            // ① 报价 FOB（按本店售价）
          const coef = this.world.modeCoef(cmd.mode);                   // 方式系数（默认海运=基准）
          const transit = Math.max(1, Math.round(c.transit * coef.transitMult));
          const transportRate = Math.round((this.world.freightIndex * c.freightBase * coef.priceMult + c.insurance * coef.insuranceMult) * 100) / 100;
          const subsidyUnit = this.policy.effExportSubsidy();            // 出口补贴（每单位，到港由政府支付）
          this.world.ship({ side: 'export', good, country: c.id, qty, fob, cif: 0, transit, tariff: 0, transportRate, subsidyUnit, mode: cmd.mode });
          this.log('event', `🚢 向 ${c.name} 发出${good === 'bread' ? '面包' : '糕点'}×${qty}（${MODE_NAME[cmd.mode] || '海运'}在途 ${transit} 天，到港结算货款 ${fob}）`);
          this._syncFirmMoney(f);   // 离港已扣库存，同步一次保持一致
          this._takeSnapshot(false);
          return { ok: true, msg: `发货 ${qty} 到 ${c.name}（${MODE_NAME[cmd.mode] || '海运'}），约 ${transit} 天后到港收款` };
        }
        case 'importGoods': {
          // 从指定贸易伙伴国进口小麦/面粉/面包/糕点：下单即在途，到港才付款+入库（六环④⑤）
          // 支持 cmd.mode（默认海运）：方式真实影响在途天数与运费（展示=结算）
          const good = cmd.good;                       // 'wheat'|'flour'|'bread'|'pastry'
          const c = this.world.countries.find((x) => x.id === cmd.country);
          if (!c) return { ok: false, msg: '未知国家' };
          if (!['wheat', 'flour', 'bread', 'pastry'].includes(good)) return { ok: false, msg: '不支持的进口品' };
          if (this._noTrade()) return { ok: false, msg: '贸易中断（制裁/未开放）' };
          const qty = Math.floor(cmd.qty);
          if (qty <= 0) return { ok: false, msg: '数量无效' };
          // ② 政策工具箱生效：从价税(含协定/反倾销) + 从量税 + NTB + 建厂产地折扣
          const adVal = this.policy.effAdValorem(good, c.id, this.world);
          const specific = this.policy.effSpecific(good, c.id);
          const discount = (this.world.foreignFactories[c.id] && this.world.cheapest(good) === c.id) ? 0.7 : 1;
          const coef = this.world.modeCoef(cmd.mode);
          const transit = Math.max(1, Math.round(c.transit * coef.transitMult));
          const bd = this.world.importBreakdown(c.id, good, adVal, specific, discount, cmd.mode);
          if (!bd) return { ok: false, msg: '报价失败' };
          const totalFob = Math.round(bd.fob * qty * 100) / 100;     // FOB 总价（结算用）
          this.world.ship({ side: 'import', good, country: c.id, qty, fob: totalFob, cif: bd.cif, transit, tariff: adVal, transportRate: bd.transportRate, tariffWedge: bd.tariffWedge, discount, mode: cmd.mode });
          this.log('event', `📥 从 ${c.name} 订购${good === 'wheat' ? '小麦' : good === 'flour' ? '面粉' : good === 'bread' ? '面包' : '糕点'}×${qty}（${MODE_NAME[cmd.mode] || '海运'}在途 ${transit} 天，到岸价 ${bd.cif}/单位${discount < 1 ? '，产地折扣' : ''}）`);
          this._takeSnapshot(false);
          return { ok: true, msg: `已下单进口 ${qty}，约 ${transit} 天后到港付款入库` };
        }
        case 'buildForeignFactory': {
          // 海外直接投资（资本金融账户流出）：在该国建厂后，其比较优势品进口享产地折扣 + 每日利润汇回
          const c = this.world.countries.find((x) => x.id === cmd.country);
          if (!c) return { ok: false, msg: '未知国家' };
          if (this.world.foreignFactories[c.id]) return { ok: false, msg: '已在该国建厂' };
          if (this._noTrade()) return { ok: false, msg: '贸易中断，无法海外投资' };
          const cost = Firm.CONST.FOREIGN_FACTORY_COST;
          const paid = this.ledger.transfer('firm:p', 'foreign', cost, `在 ${c.name} 建厂投资`);
          if (paid < cost - 1e-9) return { ok: false, msg: `现金不足，海外建厂需 ${cost}` };
          this.world.foreignFactories[c.id] = true;
          this.world.factoryInvest += cost;
          this.world.bop.ka -= cost;                  // 资本金融账户：直接投资流出（借方）
          this.log('event', `🏗 在 ${c.name} 建成海外工厂！每日汇回利润，该国比较优势品进口享产地折扣`);
          this._takeSnapshot(false);
          return { ok: true, msg: `海外建厂成功，投资 ${cost}（资本流出）` };
        }
        // ── 指令8：金融市场 ──
        case 'issueIPO': {
          const r = this.finance.issueIPO(firmId, cmd.shares, cmd.price);
          if (r.ok) this._takeSnapshot(false);
          return r;
        }
        case 'issueBond': {
          const r = this.finance.issueBond(firmId, cmd.principal, cmd.couponRate);
          if (r.ok) this._takeSnapshot(false);
          return r;
        }
        case 'acquireFirm': {
          const r = this.finance.acquireFirm(firmId, cmd.target, cmd.premium || 0);
          if (r.ok) this._takeSnapshot(false);
          return r;
        }
        // ── 实验模式：消费倾向 / 货币供给（对照实验面板；只追加分支，不改现有分支）──
        case 'setDemandShock': {
          const v = Math.round(Math.max(0.3, Math.min(2.0, cmd.level)) * 100) / 100;
          this.demandShock = v;
          this._takeSnapshot(false);
          return { ok: true, msg: '消费倾向调整为 ×' + v };
        }
        case 'openMarket': {
          const amt = Math.round(cmd.amount);
          if (!amt) return { ok: false, msg: '金额无效' };
          if (amt > 0) this.ledger.createMoney('household', amt, '央行公开市场操作（实验模式）');
          else this.ledger.destroyMoney('household', -amt, '央行公开市场回笼（实验模式）');
          this.openMarketNet = Math.round(((this.openMarketNet || 0) + amt) * 100) / 100; // 外生净注入（对照实验变量识别用）
          this._takeSnapshot(false);
          this.log('event', `🧪 央行公开市场操作：${amt > 0 ? '注入' : '回笼'} ${Math.abs(amt)} 元（M ${amt > 0 ? '↑' : '↓'}）`);
          return { ok: true, msg: `公开市场操作 ${amt > 0 ? '注入' : '回笼'} ${Math.abs(amt)}` };
        }
      }
      return { ok: false, msg: '未知指令' };
    }

    /** 贸易是否中断：制裁禁运 或 贸易未开放（新手村前几章关闭） */
    _noTrade() { return this.tradeRegime === 'sanction' || !this.tradeEnabled; }

    /* 手动交易（sellDomestic / exportGoods）后同步企业的现金与利润：
       账本是唯一真相 → 现金从账本重取；利润按当日口径（营收 - 今日成本）重算。
       不同步的话，玩家手动卖完看到的还是 step() 里算好的旧现金/旧利润。 */
    _syncFirmMoney(f) {
      f.cash = this.ledger.balance('firm:' + f.id);
      f.profit = Math.round((f.revenue - (f.costToday || 0)) * 100) / 100;
    }

    /* ── 推进一天（六步循环） ── */
    step() {
      this.day++;
      const L = this.ledger;
      const alive = this.firms.filter(f => f.alive);

      // 招聘到岗：昨日发布的招聘今天生效
      for (const f of this.firms) {
        if (f.pendingHires > 0) { f.workers += f.pendingHires; f.pendingHires = 0; }
      }

      // 指令4：小麦价（最上游）→ 面粉价 = 小麦价 + 磨粉价差，价差同样受 flourShock 缩放，
      // 以精确还原旧面粉公式（flourPrice = 3 × flourShock × …）从而零扰动剧本平衡；
      // 独立的 wheatShock 只缩放小麦，使「小麦涨价 → 面粉涨 → 面包成本涨」传导可被测试/剧本触发。
      const noise = this.rng.range(0.9, 1.1);
      const shock = this.flourShock * this.macro.costMultiplier * noise;
      this.wheatPrice = Math.round(Market.wheatBasePrice() * shock * (this.wheatShock || 1) * 100) / 100;
      this.flourPrice = Math.round((this.wheatPrice + Market.FLOUR_MARGIN * shock) * 100) / 100;

      // ⓪ 隔夜损耗：昨夜遗留的面包变质 ──────────────────
      // 必须排在①要素结算与②生产之前：否则今天刚烤出来的面包会在玩家还没来得及卖时
      // 就被扣掉 20%（手动销售模式下玩家的销售发生在两次 step 之间，会白白损失当天产量）。
      // 移到开头后语义也更准确——只有真正"过了一夜"的库存才会坏。
      for (const f of alive) {
        if (f.bread > 0) {
          const spoil = Math.floor(f.bread * Firm.CONST.BREAD_SPOILAGE);
          if (spoil > 0) {
            f.bread -= spoil;
            if (f.isPlayer) this.log('event', `📦 昨夜遗留面包变质 ${spoil} 个（货损 20%）`);
          }
        }
      }

      // ① 企业决策与要素结算 ─────────────────────────────
      for (const f of alive) {
        f.age++;
        const auto = !f.isPlayer || this.playerAuto;
        let plan = null;
        if (auto) {
          plan = AI.decide(f, { avgPrice: this.avgPrice, flourPrice: this.flourPrice });
          let p = plan.price;
          // 剧本注入器：临时改写该 AI 今日定价（用后即焚）
          if (this.aiPriceHack[f.id] !== undefined) {
            p = this.aiPriceHack[f.id];
            delete this.aiPriceHack[f.id];
          }
          f.price = Math.min(Firm.CONST.PRICE_MAX, Math.max(Firm.CONST.PRICE_MIN, p));
        }
        // 用工调整（AI 每日最多 ±1 人，模拟招聘摩擦；玩家走指令即时生效）
        if (plan) {
          const WAGE = this.macro.wageLevel;
          if (f.workers < plan.workerTarget && this.ledger.balance('firm:' + f.id) >= WAGE * 2) {
            f.workers++;
            this.macro.noteHiring(1, f.isPlayer ? 'player' : 'ai');
          }
          else if (f.workers > plan.workerTarget) {
            f.workers--;
            this.macro.noteHiring(-1, f.isPlayer ? 'player' : 'ai');
          }
        }
        // 发工资（发不出 → 工人离职，连续3天 → 破产，玩家AI一视同仁）
        const wage = f.workers * this.macro.wageLevel;
        const paid = L.transfer('firm:' + f.id, 'household', wage, `${f.name} 发工资`);
        f.costToday = paid;
        if (paid < wage - 1e-9) {
          f.unpaidDays++;
          if (f.workers > 0) { f.workers--; this.macro.noteHiring(-1, f.isPlayer ? 'player' : 'ai'); }
          this.log('warn', `⚠ ${f.name} 现金不足发不出工资，1 名工人离职（连续欠薪 ${f.unpaidDays} 天）`);
        } else {
          f.unpaidDays = 0;
        }
        // 固定成本（房租+水电）：第3章起生效，与工人数无关——缩产也躲不掉
        if (this.fixedCostEnabled) {
          const rent = Firm.CONST.FIXED_COST;
          const paidRent = L.transfer('firm:' + f.id, 'household', rent, `${f.name} 支付房租(固定成本)`);
          f.costToday = (f.costToday || 0) + paidRent;
          if (paidRent < rent - 1e-9) {
            f.unpaidDays++;
            this.log('warn', `⚠ ${f.name} 连房租都付不起了（固定成本 ${rent}）`);
          }
        }
        // 指令5：多门店结算（建设期只烧固定，无额外客流；营业期额外客流在③市场撮合后结算）
        if (f.storesBuilding > 0) {
          f.storesBuilding--; // 建设完成 1 家（建设期天数用 BRANCH_BUILD_DAYS 近似：每期完成 1 家）
          if (f.storesBuilding === 0) this.log('event', `🎉 ${f.name} 新店开业！每天带来额外客流`);
        }
        // 门店层固定成本（含中央厨房摊薄）：默认单店(stores=1)此项为 0，企业基础固定 100 已由上文房租覆盖 → 单店行为不变
        const storeFixed = f.storeFixedDaily();
        if (storeFixed > 0) {
          const paidStore = L.transfer('firm:' + f.id, 'household', storeFixed, `${f.name} 门店固定成本×${Math.max(1, f.stores - 1)}`);
          f.costToday = (f.costToday || 0) + paidStore;
          if (paidStore < storeFixed - 1e-9) {
            f.unpaidDays++;
            this.log('warn', `⚠ ${f.name} 门店固定成本都付不起了`);
          }
        }
        // 指令4：产业链设施每日固定成本（磨坊/麦田/糕点线）；投产才有，计入成本但不触发破产
        for (const key of ['mill', 'farm', 'pastry']) {
          if (f.facilities[key]) {
            const fc = Firm.CONST[key.toUpperCase() + '_FIXED'];
            f.costToday = (f.costToday || 0) + L.transfer('firm:' + f.id, 'household', fc, `${f.name} ${FAC_NAME[key]}固定成本`);
          }
        }
        // 买面粉（AI 按目标库存补货；玩家走指令手动买）
        if (plan) {
          const want = Math.max(0, Math.ceil(plan.flourTarget - f.flour));
          if (want > 0) {
            const afford = Math.floor(this.ledger.balance('firm:' + f.id) / this.flourPrice);
            const buy = Math.min(want, afford);
            if (buy > 0) {
              const amt = L.transfer('firm:' + f.id, 'flourMill', Math.round(buy * this.flourPrice * 100) / 100, `${f.name} 采购面粉×${buy}`);
              if (amt > 0) { f.addFlour(buy, this.flourPrice); }
            }
          }
        }
        // 借款（信贷创造货币）：现金紧张且想扩张时，AI 向银行借（玩家也适用同一条规则）
        // creditBoom（第 6 章剧本）：AI 借款更激进、上限翻倍 —— 信贷繁荣推高 M
        if (auto && plan) {
          const cashBal = L.balance('firm:' + f.id);
          const curLoan = this.bank.loans['firm:' + f.id] || 0;
          const wantCash = this.creditBoom ? 30000 : 12000;
          const cap = this.creditBoom ? this.aiLoanCap * 2 : this.aiLoanCap;
          const wantGrow = this.creditBoom || f.workers < plan.workerTarget;
          if (cashBal < wantCash && curLoan < cap && wantGrow) {
            const got = this.bank.lend(L, 'firm:' + f.id, 4000);
            if (got > 0) { this.macro.noteLending(got, 'ai'); this.log('event', `${f.name} 向银行借款 ${got.toFixed(0)}（货币创造）`); }
          }
        }
        f.revenue = 0; f.sales = 0; f.profit = 0; f.madeToday = 0;
      }

      // ② 生产（工人 × 生产率，受面粉约束；纯库存变换不动钱） ──
      for (const f of alive) {
        const produced = Math.min(f.workers * Firm.CONST.PRODUCTIVITY, f.flour);
        if (produced > 0) {
          f.bread += produced;
          f.madeToday = produced;
          // FIFO 成本：消耗的面粉按"买入时那批的价格"计（先买先吃）。
          // 提前囤的便宜面粉能对冲涨价——便宜库存吃完，才感受到新市价。
          f.costToday += Math.round(f.consumeFlour(produced) * 100) / 100;
        }
      }

      // ③ 市场撮合（居民买面包） ─────────────────────────
      const householdCash0 = L.balance('household');
      let totalDemand = Market.demand(householdCash0, this.avgPrice, this.rng);
      totalDemand = Math.max(0, Math.round(totalDemand * this.demandShock * this.macro.demandMultiplier)); // 剧本需求冲击 × 宏观需求乘数
      this.lastDemand = totalDemand;

      // ── 进口竞争（P2/P3）：sanction/剧本关贸易 均中断；协定 fta 关税优惠 ──
      const sanction = this.tradeRegime === 'sanction';
      const noTrade = sanction || !this.tradeEnabled;
      // 关税优惠口径与政策工具箱统一：协定（policy.agreement=fta）→ 居民进口线也享优惠（原 tradeRegime='fta' 语义合并至此）
      const effTariff = this.policy.agreement === 'fta' ? Math.min(this.tariff, 0.05) : this.tariff;
      const importPrice = noTrade ? 0 : Math.round(this.foreignPrice * this.fx * (1 + effTariff) * 100) / 100;
      // 进口份额随相对价格变动（无硬性运力上限，仅受居民支付能力约束）：
      // 本币贬值→进口变贵→份额下降，配合出口随贬值上升，体现马歇尔-勒纳式自发调节
      const importShare = noTrade ? 0 : Math.max(0, Math.min(0.6, this.importCoef * (this.avgPrice / importPrice)));
      let importQ = 0;
      if (!noTrade) {
        importQ = Math.floor(totalDemand * importShare);
        importQ = Math.min(importQ, Math.floor(householdCash0 / importPrice)); // 受居民现金硬约束
      }
      let importValue = 0;
      if (importQ > 0) {
        importValue = Math.round(importQ * importPrice * 100) / 100;
        const tariffAmt = Math.round(importValue * effTariff * 100) / 100;
        const toForeign = Math.round((importValue - tariffAmt) * 100) / 100;
        if (tariffAmt > 0) L.transfer('household', 'gov', tariffAmt, '进口关税');
        if (toForeign > 0) L.transfer('household', 'foreign', toForeign, '进口支付');
      }
      this.lastImport = importQ;

      // 剩余需求留给国产面包（便宜者优先成交；受居民现金硬约束）
      const domesticDemand = Math.max( 0, totalDemand - importQ);
      const weights = Market.weights(alive, this.rng);
      const alloc = Market.allocate(alive, domesticDemand, weights);
      // 指令8：市场势力——有效成交价 = 标价 ×(1 + 垄断加价 markup)；
      // 加价越高 → 排序越靠后（便宜者先卖）、单位可负担量越低 → 量减价增（巨头才有此权力）。
      const effPrice = (f) => Math.round(f.price * (1 + (f.markup || 0)) * 100) / 100;
      // 手动销售模式：玩家不走自动撮合（也不走自动出口），由玩家主动 sellDomestic / exportGoods 决定卖哪。
      // 例外：玩家开了「托管」(playerAuto) 时视为自动卖家——AI 全权经营，卖货也由 AI 代管，避免托管玩家断收破产。
      const autoSellers = alive.filter(f => f.salesMode !== 'manual' || (f.isPlayer && this.playerAuto));
      const order = autoSellers.slice().sort((a, b) => effPrice(a) - effPrice(b));
      let cashLeft = householdCash0 - Math.round(importValue * 100) / 100;
      let soldTotal = 0;
      for (const f of order) {
        const ep = effPrice(f);
        let q = Math.floor(Math.min(alloc[f.id] || 0, f.bread));
        if (q <= 0) continue;
        q = Math.min(q, Math.floor(cashLeft / ep));
        if (q <= 0) break;
        const amt = L.transfer('household', 'firm:' + f.id, Math.round(q * ep * 100) / 100, `顾客购买 ${f.name} 面包×${q}`);
        if (amt > 0) {
          f.bread -= q; f.sales += q; f.revenue += amt;
          cashLeft -= amt; soldTotal += q;
        }
      }
      this.lastSold = soldTotal;

      // 指令5：多门店营业额（营业期）：每家额外店带来额外客流，受需求冲击影响（已建成的店才计入）
      // 手动销售模式下跳过：玩家的销售全部由自己决定，不在「下一天」静默发生
      const activeStores = (f) => Math.max(1, f.stores - f.storesBuilding);
      for (const f of alive) {
        if (f.salesMode === 'manual' && !(f.isPlayer && this.playerAuto)) continue;
        const extraStores = Math.max(0, activeStores(f) - 1);
        if (extraStores > 0) {
          const extra = Math.floor(extraStores * Firm.CONST.STORE_EXTRA_SALES * this.demandShock);
          if (extra > 0) {
            const amt = L.transfer('household', 'firm:' + f.id, Math.round(extra * f.price * 100) / 100, `${f.name} 第2+门店营业额×${extra}`);
            if (amt > 0) { f.revenue += amt; f.sales += extra; }
          }
        }
      }

      // 指令4：糕点精加工销售（溢价段）—— 有糕点线的企业把糕点卖给居民高端需求（参考价 14）
      // 与面包共用同一居民现金池，不动面包市场的分配逻辑；走账本，守恒不受影响。
      // 手动销售模式的玩家跳过：糕点销售同样由玩家主动 sellDomestic('pastry') / 出口决定
      const pastryFirms = alive.filter(f => f.pastry > 0 && (f.salesMode !== 'manual' || (f.isPlayer && this.playerAuto)));
      if (pastryFirms.length) {
        const pastryDemand = Math.floor(totalDemand * 0.15);
        const pw = Market.weights(pastryFirms, this.rng);
        const palloc = Market.allocate(pastryFirms, pastryDemand, pw);
        const porder = pastryFirms.slice().sort((a, b) => a.price - b.price); // 同厂糕点随其面包价竞争力近似排序
        const PASTRY_PRICE = 14;
        for (const f of porder) {
          let q = Math.floor(Math.min(palloc[f.id] || 0, f.pastry));
          if (q <= 0) continue;
          q = Math.min(q, Math.floor(cashLeft / PASTRY_PRICE));
          if (q <= 0) break;
          const amt = L.transfer('household', 'firm:' + f.id, Math.round(q * PASTRY_PRICE * 100) / 100, `顾客购买 ${f.name} 糕点×${q}`);
          if (amt > 0) { f.pastry -= q; f.sales += q; f.revenue += amt; cashLeft -= amt; }
        }
      }

      // ④ 贸易结算（P2/P3）：贸易中断（制裁/剧本关闭）时跳过；否则外国按汇率弹性购买国产面包，付款进入国内企业账户（货币流入）
      // fx 定义为「1 外币 = fx 本币」；本币贬值(fx 变大) → 国产货在海外更便宜 → 出口增多
      let exportQ = 0, exportValue = 0;
      if (!noTrade) {
        const PPP_BASE = 7.0;
        const exportDemand = Math.max(0, Math.round(this.foreignBase * Math.pow(this.fx / PPP_BASE, 0.6) * this.rng.range(0.85, 1.15)));
        this.lastExportDemand = exportDemand;
        const expAlloc = Market.allocate(alive, exportDemand, weights);
        // 手动销售模式的玩家不自动出口（出口决定权在玩家，见 exportGoods 指令）
        for (const f of autoSellers) {
          let q = Math.floor(Math.min(expAlloc[f.id] || 0, f.bread));
          if (q <= 0) continue;
          const val = Math.round(q * Math.round(f.price * (1 + (f.markup || 0)) * 100) / 100 * 100) / 100; // 外国按该厂有效价格以本币支付
          const paid = L.transfer('foreign', 'firm:' + f.id, val, `出口 ${f.name} 面包×${q}`);
          if (paid > 0) { f.bread -= q; f.sales += q; f.revenue += paid; exportQ += q; exportValue += paid; }
        }
      }
      this.lastExport = exportQ;
      this.lastNetExport = Math.round((exportValue - importValue) * 100) / 100;
      if (exportQ > 0) this.log('event', `🌍 出口 ${exportQ} 个面包到国外（净出口 ${this.lastNetExport.toFixed(0)} 本币）`);

      // 指令 6：多国贸易世界 —— 运价指数更新 + 在途货到港结算（六环③→④→⑤→⑥）
      // 全部跨国资金走 foreign 账户（不计入 M），货币守恒不变式自然成立。
      this.world.updateFreight(this.rng, this.macro);
      this.world.resolveArrivals(this.ledger, this);

      // ⑤ 银行清算（收息 + 情绪状态机；货币创造已在①放贷时发生） ──
      // 指令7：央行政策工具接入银行（政策利率 / 存款准备金率 / 泰勒规则自动加息抗通胀）
      if (this.policy.taylorRule) {
        const infl = this.macro.inflation || 0;              // 通胀（物价同比）
        const gap = (this.macro.demandMultiplier - 1) * 2;    // 产出缺口近似（需求乘数偏离 1）
        this.policy.interestRate = this.policy.taylorRate(infl, gap);
      }
      this.bank.INTEREST_RATE = this.policy.interestRate;
      this.bank.reserveRatio = this.policy.reserveRatio;
      this.bank.daily(L, alive, this.rng);

      // 指令8：债券每日付息（企业→居民，纯转移，守恒）
      this.finance.dailyCoupons(L, alive);

      // 指令8：系统性危机检测 + 跨国双通道传染（只改参数不造钱）
      this.crisis.tick();

      // 指令7：政府/央行视角 —— 财政支出(刺激) 与 产业补贴：
      //   均为 gov 账户余额内的国内转移（gov 收入来自关税），不创造/消灭货币，守恒自然成立。
      if (this.policy.fiscalSpend > 0) {
        const avail = L.balance('gov');
        const amt = Math.min(this.policy.fiscalSpend, Math.max(0, avail));
        if (amt > 0) L.transfer('gov', 'household', Math.round(amt * 100) / 100, '财政支出(财政刺激)');
      }
      if (this.policy.industrialSubsidy > 0) {
        let budget = L.balance('gov');
        for (const f of alive) {
          if (budget <= 0) break;
          const sub = Math.min(this.policy.industrialSubsidy * f.workers, budget);
          if (sub > 0) { L.transfer('gov', 'firm:' + f.id, Math.round(sub * 100) / 100, `产业补贴(${f.name})`); budget -= sub; }
        }
      }

      // 分红回流，保证货币环流不淤死（P0 既有的货币环流机制保留） ──
      // 面粉厂：留存 8000 缓冲，其余分给居民（居民是最终股东）
      const millBal = L.balance('flourMill');
      if (millBal > 8000) {
        L.transfer('flourMill', 'household', Math.round((millBal - 8000) * 100) / 100, '面粉厂向居民分红');
      }
      // 指令4：小麦上游部门同样留存缓冲后分红回流（资金环流不淤死）
      const wheatBal = L.balance('wheatSector');
      if (wheatBal > 5000) {
        L.transfer('wheatSector', 'household', Math.round((wheatBal - 5000) * 100) / 100, '小麦部门向居民分红');
      }
      // 企业：现金超过 30000 的部分分红给居民
      for (const f of alive) {
        const b = L.balance('firm:' + f.id);
        if (b > Firm.CONST.DIVIDEND_BUFFER) {
          const d = L.transfer('firm:' + f.id, 'household', Math.round((b - Firm.CONST.DIVIDEND_BUFFER) * 100) / 100, `${f.name} 向股东分红`);
          if (d > 0) this.log('event', `${f.name} 现金充裕，向股东分红 ${d.toFixed(0)}`);
        }
      }

      // 破产与接班（连续欠薪 3 天；AI 企业由新老板从居民处筹资重开）
      for (const f of alive) {
        f.profit = Math.round((f.revenue - (f.costToday || 0)) * 100) / 100;
        f.salesHist.push(f.sales);
        if (f.salesHist.length > 10) f.salesHist.shift();
        if (f.unpaidDays >= 3) {
          const loan = this.bank.writeoffOnBankruptcy('firm:' + f.id);
          this.log('crisis', `💥 ${f.name} 连续 3 天发不出工资，破产倒闭${loan > 0 ? `（核销贷款 ${loan.toFixed(0)}）` : ''}`);
          if (f.isPlayer && !this.playerAuto) {
            f.alive = false;
            this.log('crisis', '你的面包店破产了。点击「重置世界」重新开始。');
          } else {
            const amt = L.transfer('household', 'firm:' + f.id, 8000, `新老板接手「${f.name}」注资`);
            if (amt > 0) {
              f.alive = true; f.resetFlour(30); f.bread = 0; f.workers = 1;
              f.price = 10; f.unpaidDays = 0; f.salesHist = []; f.age = 0;
              this.log('event', `一位新老板接手「${f.name}」，注资 8000 重新开张`);
            } else {
              f.alive = false;
              this.log('crisis', `「${f.name}」无人接手，永久歇业`);
            }
          }
        }
      }

      // （隔夜损耗已移到 step() 开头的 ⓪：先损耗昨夜遗留 → 再生产 → 再销售，见文件顶部注释）

      // ⑥ 宏观统计 + 快照 ────────────────────────────────
      // P3 汇率制度：浮动汇率由国际收支自动调节；固定汇率钉住 fxPeg（储备变动体现在 foreign 净头寸）
      if (this.fxRegime === 'floating') {
        const drift = Math.max(-0.15, Math.min(0.15, -this.lastNetExport / 6000));
        this.fx = Math.round(Math.max(5, Math.min(11, this.fx + drift)) * 100) / 100;
      } else {
        this.fx = this.fxPeg; // 固定汇率：钉住，央行维持
      }
      // 指令 2：先按今日营收份额刷新各企业「系统影响力」（物价指数将按其加权）
      this._updateInfluence();
      // 指令 1：双向传导（状态机 + 乘数更新，仅改参数不动钱）
      this.macro.tick();
      this.bank.creditAvailability = this.macro.creditAvailability; // 同步信用松紧到银行
      this._takeSnapshot(true);
      // 【挂钩点·决策复盘】每日理论匹配（只读引擎状态，命中入 pendingTheories；失败静默）
      try { if (this.theory) this.theory.matchAll(this); } catch (e) { /* 静默 */ }
      // 【挂钩点·知识成就】每日成就判定（只读引擎状态，命中入 pendingAchievements；失败静默）
      try { if (this.achievements) this.achievements.checkAll(this); } catch (e) { /* 静默 */ }
      // 【挂钩点·阶段勋章】每日里程碑判定（命中写 localStorage，不碰账本；失败静默）
      try { if (this.medals) this.medals.checkAll(this); } catch (e) { /* 静默 */ }
      // 【挂钩点·历史时代种子】每日时代脚本注入（只写引擎既有字段；失败静默）
      try { if (this.scenario && this.scenario.script) this.scenario.script(this, this.day); } catch (e) { /* 静默 */ }
    }

    /** 指令 2：刷新各企业「系统影响力」权重 = 当日营收份额的滚动均值（EMA 平滑）。
     *  归一化到 Σ alive influence = 1，便于宏观物价指数按份额加权；
     *  非在营企业影响力求零。不影响钱、不破坏守恒。 */
    _updateInfluence() {
      const alive = this.firms.filter(f => f.alive);
      let totalRev = 0;
      for (const f of alive) totalRev += Math.max(0, f.revenue);
      const alpha = 0.3; // 滚动平滑：越大越快跟上当日真实份额
      for (const f of alive) {
        const share = totalRev > 0 ? Math.max(0, f.revenue) / totalRev : 0;
        f.influence = (f.influence || 0) * (1 - alpha) + share * alpha;
      }
      // 归一化（避免数值漂移，保证加权物价指数权重和为 1）
      let sum = 0;
      for (const f of alive) sum += (f.influence || 0);
      if (sum > 1e-9) for (const f of alive) f.influence = (f.influence || 0) / sum;
      for (const f of this.firms) if (!f.alive) f.influence = 0;

      // 指令8：市场势力 → 垄断加价（市占率越高，定价权越强）
      //   仅「占据主导地位」的企业才拥有定价权：市占率低于 FLOOR 视为完全竞争，markup=0；
      //   markup = (influence - FLOOR)/(1 - FLOOR) × MAX_MARKUP(30%)。开启反垄断且超阈值 → 压到 5% 上限并罚款。
      const L = this.ledger;
      const MAX_MARKUP = root.GP.Finance.MAX_MARKUP;
      const FLOOR = 0.30; // 市场支配力门槛：低于此市占率 = 竞争性企业，无定价权
      const at = this.policy.antitrust;
      const nAlive = alive.length;
      for (const f of alive) {
        // 市场势力只在存在真实竞争（在营企业 ≥ 2）时生效：
        // 独此一家的教学/单体市场里，玩家只是"唯一的店"，谈不上支配市场，不应自动获得垄断加价
        // （否则教学第 0 章会凭空多赚 30%，破坏"成本涨了不涨价就亏"的闭环，见 T12）。
        if (nAlive < 2) { f.markup = 0; f.antitrustHit = false; continue; }
        const inf = Math.max(0, Math.min(1, f.influence));
        let mk = inf > FLOOR ? (inf - FLOOR) / (1 - FLOOR) * MAX_MARKUP : 0;
        if (at.active && f.influence > at.threshold) {
          mk = Math.min(mk, 0.05);
          const fine = Math.round(Math.max(0, f.revenue) * 0.02 * 100) / 100; // 超额市场势力罚没 2% 营收
          if (fine > 0) L.transfer('firm:' + f.id, 'gov', fine, `反垄断罚款(${f.name})`);
          f.antitrustHit = true;
        } else {
          f.antitrustHit = false;
        }
        f.markup = Math.round(mk * 1000) / 1000;
      }
    }

    /** 指令2：影响力加权物价（喂给物价指数）。总影响力趋近 0（早期/单体市场）时
     *  退化为销量加权均价，保证指数在玩家尚未成长前仍平稳≈基期。 */
    _weightedPriceIndex() {
      const alive = this.firms.filter(f => f.alive);
      let totInf = 0;
      for (const f of alive) totInf += (f.influence || 0);
      if (totInf <= 1e-6) return this.avgPrice;
      let w = 0;
      for (const f of alive) w += (f.influence || 0) * f.price;
      return w / totInf;
    }

    /** 生成快照；pushHistory=false 时只刷新不记历史（指令即时生效用） */
    _takeSnapshot(pushHistory) {
      const L = this.ledger;
      const alive = this.firms.filter(f => f.alive);
      // 市场均价 = 有成交企业的销量加权平均价
      const withSales = alive.filter(f => f.sales > 0);
      if (withSales.length) {
        const q = withSales.reduce((s, f) => s + f.sales, 0);
        this.avgPrice = withSales.reduce((s, f) => s + f.sales * f.price, 0) / q;
      }
      const chk = L.check(this.M0);
      if (!chk.ok && this.conserved) {
        this.conserved = false;
        this.log('ERROR', `‼ 账本不守恒！total=${chk.total} 应为 ${chk.expected}`);
      }
      // 企业现金从账本同步（账本是唯一真相）
      for (const f of this.firms) f.cash = L.balance('firm:' + f.id);

      this._snap = {
        day: this.day, seed: this.seed,
        firms: this.firms.map(f => {
          const o = f.toJSON();
          o.loan = Math.round((this.bank.loans['firm:' + f.id] || 0) * 100) / 100;
          return o;
        }),
        market: {
          avgPrice: Math.round(this.avgPrice * 100) / 100,
          // 物价指数（指令2：影响力加权）—— 各企业按其「系统影响力」influence 加权报价。
          // 小玩家涨价被稀释得几乎看不见；巨头(influence→1)涨价则直接拉动物价。
          // avgPrice 仍保留为「销量加权真实成交均价」供需求/进出口/GDP 使用，避免扰动教学平衡。
          priceIndex: Math.round(this._weightedPriceIndex() / Market.REF_PRICE * 1000) / 10,
          demand: this.lastDemand, sold: this.lastSold,
          wheatPrice: this.wheatPrice,  // 指令4：最上游小麦价
          flourPrice: this.flourPrice,
        },
        // 指令4：产业链快照（供「产业链」面板；玩家自产面粉成本随设施不同而变化）
        chain: {
          wheatPrice: this.wheatPrice,
          flourMarket: this.flourPrice,                                  // 外购面粉市场价
          flourSelf: this.player.facilities.mill
            ? Math.round(((this.player.facilities.farm ? Firm.CONST.FARM_VAR : this.wheatPrice) + Firm.CONST.MILL_VAR) * 100) / 100
            : null,                                                      // 自磨面粉成本（建磨坊后才有）
        },
        trade: {
          fx: this.fx,
          fxRegime: this.fxRegime,
          fxPeg: this.fxPeg,
          regime: this.tradeRegime,
          tariff: this.tariff,
          importPrice: Math.round(this.foreignPrice * this.fx * (1 + (this.policy.agreement === 'fta' ? Math.min(this.tariff, 0.05) : this.tariff)) * 100) / 100,
          exportQ: this.lastExport,
          importQ: this.lastImport,
          exportDemand: this.lastExportDemand,
          netExport: this.lastNetExport,
          foreignNet: Math.round(L.balance('foreign') * 100) / 100, // 外国净头寸（负=我国贸易顺差）
        },
        // 指令6：多国贸易世界（国家概览 / 在途六环 / BOP 三账户）
        world: {
          freightIndex: Math.round(this.world.freightIndex * 100) / 100,
          fx: this.fx, // 本国对各国统一汇率（玩家政策旋钮）
          countries: this.world.countries.map((c) => ({
            id: c.id, name: c.name, flag: c.flag, type: c.type,
            typeLabel: root.GP.WORLD_TYPE_LABEL[c.type],
            fx: this.fx, freightIndex: Math.round(this.world.freightIndex * 100) / 100,
            transit: c.transit,
            costs: this.world.costs()[c.id],
            advantage: this.world.advantageOf(c.id),         // 该国最具比较优势的商品
            hasFactory: !!this.world.foreignFactories[c.id],
          })),
          share: this.world.marketShare(),   // 各国市场势力份额（我/敌/本，随出口累计变化）
          shipments: this.world.shipments
            .filter((s) => !s.done || (this.day - s.arriveDay) < 2)
            .map((s) => ({
              id: s.id, side: s.side, good: s.good, country: s.country,
              qty: s.qty, departDay: s.departDay, arriveDay: s.arriveDay,
              daysLeft: Math.max(0, s.arriveDay - this.day),
              fob: s.fob, cif: s.cif,
              ring: s.done ? 6 : 3, // 六环进度：3=运输在途，6=到港结算+BOP记账完成
              done: s.done,
            })),
          bop: this.world.bopSnapshot(),
          factories: Object.keys(this.world.foreignFactories),
        },
        accounts: {
          household: L.balance('household'),
          flourMill: L.balance('flourMill'),
          gov: L.balance('gov'),
          firmCash: Object.fromEntries(this.firms.map(f => [f.id, L.balance('firm:' + f.id)])),
        },
        bank: {
          totalLoans: Math.round(this.bank.totalLoans() * 100) / 100,
          npl: Math.round(this.bank.npl * 100) / 100,
          mood: this.bank.mood,
          capital: Math.round(this.bank.capital * 100) / 100,
        },
        macro: {
          M: chk.total, M0: this.M0, conserved: chk.ok,
          gdp: Math.round(this.lastSold * this.avgPrice * 100) / 100, // 日度名义产出
          phase: this.macro.phase,
          phaseLabel: this.macro.toJSON().phaseLabel,
          inflation: this.macro.toJSON().inflation,
          unemployment: this.macro.toJSON().unemployment,
          creditGrowth: this.macro.toJSON().creditGrowth,
          interestRate: this.macro.interestRate,
          demandMultiplier: this.macro.demandMultiplier,
          costMultiplier: this.macro.costMultiplier,
          creditAvailability: this.macro.creditAvailability,
          wageLevel: this.macro.wageLevel,
          gini: this.gini(),   // 指令8：财富基尼系数（账户余额分布）
        },
        events: this.events.slice(-40),
        // 指令7：政策实验台旋钮（贸易工具箱 + 政府/央行视角）
        policy: this.policy.snapshot(),
        // 指令8：金融市场 + 系统性危机
        finance: this.finance.snapshot(),
        crisis: this.crisis.snapshot(),
        // 【挂钩点·决策复盘】待弹理论（UI 轮询消费；防刷屏由 hitTheories 保证）
        pendingTheories: (this.pendingTheories || []).slice(),
        // 【挂钩点·知识成就】已解锁成就集（成就判定结果缓存）+ 当前时代
        achievements: this.achievements ? this.achievements.unlocked() : [],
        era: this.eraId,
        // 【挂钩点·实验模式】外生货币净注入（对照实验变量识别；总 M 变化含内生部分）
        openMarketNet: this.openMarketNet || 0,
      };
      // 历史曲线数据（仅推进天数时记录，指令不产生新数据点）
      if (pushHistory !== false) {
        this.history.push({
          day: this.day,
          priceIndex: this._snap.market.priceIndex,
          playerCash: Math.round(this.player.cash * 100) / 100,
          M: this._snap.macro.M,
          sold: this.lastSold,
          netExport: this.lastNetExport,
          fx: this.fx,
          gini: this._snap.macro.gini,
          // 指令 1：宏观周期曲线（仪表盘四曲线用）
          unemployment: this.macro.unemployment,
          interestRate: this.macro.interestRate,
          employed: this.firms.filter(f => f.alive).reduce((s, f) => s + f.workers, 0),
        });
      }
      return this._snap;
    }

    /** 指令8：财富基尼系数（基于各账户余额分布；household+各企业+面粉厂+小麦部门+政府） */
    gini() {
      const L = this.ledger;
      const vals = [L.balance('household'), L.balance('flourMill'), L.balance('wheatSector'), L.balance('gov')];
      for (const f of this.firms) vals.push(L.balance('firm:' + f.id));
      const sorted = vals.slice().sort((a, b) => a - b);
      const n = sorted.length;
      if (n === 0) return 0;
      const sum = sorted.reduce((a, b) => a + b, 0);
      if (sum <= 0) return 0;
      // 离散基尼系数（升序排列，1-indexed 秩）：G = 2·Σ(i·y_i)/(n·Σy) − (n+1)/n
      let cumW = 0;
      for (let i = 0; i < n; i++) cumW += (i + 1) * sorted[i];
      const g = (2 * cumW) / (n * sum) - (n + 1) / n;
      return Math.round(Math.max(0, Math.min(1, g)) * 1000) / 1000;
    }

    /** 指令8：逐日快照导出 CSV（货币 / CPI / 汇率 / 失业率 / 基尼 / 净出口 + 企业资产负债表 + 贸易流量矩阵）。
     *  返回字符串；浏览器端由 UI 触发 Blob 下载，无头端由测试直接解析。 */
    exportCSV() {
      const lines = [];
      const esc = (v) => (v === undefined || v === null ? '' : String(v));
      // ── 第一部分：逐日宏观序列 ──
      lines.push(['day', 'M', 'CPI', 'fx', 'unemployment', 'gini', 'netExport'].join(','));
      for (const h of this.history) {
        lines.push([h.day, h.M, h.priceIndex, h.fx, h.unemployment, h.gini, h.netExport].map(esc).join(','));
      }
      // ── 第二部分：企业资产负债表 ──
      lines.push('');
      lines.push('FIRMS');
      lines.push(['id', 'name', 'alive', 'cash', 'loan', 'bondDebt', 'workers', 'bread', 'stores', 'marketShare', 'markup', 'listed'].join(','));
      for (const f of this.firms) {
        const fin = this.finance.snapshot()[f.id] || {};
        const loan = Math.round((this.bank.loans['firm:' + f.id] || 0) * 100) / 100;
        lines.push([
          f.id, f.name, f.alive ? 1 : 0,
          Math.round(this.ledger.balance('firm:' + f.id) * 100) / 100,
          loan, fin.bondDebt || 0, f.workers, f.bread, f.stores,
          Math.round((f.influence || 0) * 1000) / 1000, Math.round((f.markup || 0) * 1000) / 1000,
          fin.listed ? 1 : 0,
        ].map(esc).join(','));
      }
      // ── 第三部分：贸易流量矩阵（对各国 进口/出口 累计，来自在途+已结算 shipment）──
      lines.push('');
      lines.push('TRADE_MATRIX');
      lines.push(['country', 'importValue', 'exportValue'].join(','));
      const tm = this.world.tradeMatrix();
      for (const c of this.world.countries) {
        const row = tm[c.id] || { import: 0, export: 0 };
        lines.push([c.id, Math.round(row.import * 100) / 100, Math.round(row.export * 100) / 100].map(esc).join(','));
      }
      return lines.join('\n');
    }

    /** 每日快照（UI 的唯一数据来源） */
    snapshot() { return this._snap; }
  }

  root.GP = root.GP || {};
  root.GP.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
