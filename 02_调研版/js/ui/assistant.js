/* ============================================================
 * assistant.js — Econverse全球经济模拟沙盘 AI 助教（部件：智能问答 + 适时提醒）
 *
 * 三件事：
 *   ① 提问：读当前局面 → 调大模型（OpenAI 兼容 /chat/completions）→ 回答；
 *      没配 Key 或断网时，自动降级到本地知识库 + 局面诊断，保证课堂不冷场。
 *   ② 提醒：推进天数时按规则侦测异常（断粮 / 现金告急 / 积压 / 连亏 / 通胀 …），
 *      有 Key 就让模型结合局面润色成一句人话，没 Key 用内置文案。
 *   ③ 设置：厂商 / Key / 模型存 localStorage，前端直连，不经任何中间服务器。
 *
 * 纪律：只读引擎快照，不写引擎、不调账本、不改守恒；UI 自注入，不改宿主页面 DOM 结构。
 * ============================================================ */
(function (root) {
  'use strict';
  if (root.__GP_ASSISTANT__) return;          /* 防重复加载 */
  root.__GP_ASSISTANT__ = true;

  var CFG_KEY = 'gp_ai_cfg';

  /* ---------- 厂商预设（OpenAI 兼容格式；默认 DeepSeek，已实测支持浏览器直连 CORS） ---------- */
  var PROVIDERS = {
    deepseek: { name: 'DeepSeek', url: 'https://api.deepseek.com', models: ['deepseek-chat', 'deepseek-reasoner'] },
    moonshot: { name: 'Moonshot 月之暗面', url: 'https://api.moonshot.cn/v1', models: ['moonshot-v1-8k', 'moonshot-v1-32k'] },
    zhipu:    { name: '智谱 GLM', url: 'https://open.bigmodel.cn/api/paas/v4', models: ['glm-4-flash', 'glm-4'] },
    qwen:     { name: '通义千问', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', models: ['qwen-plus', 'qwen-turbo'] },
    openai:   { name: 'OpenAI', url: 'https://api.openai.com/v1', models: ['gpt-4o-mini', 'gpt-4o'] },
    custom:   { name: '自定义（OpenAI 兼容）', url: '', models: [] }
  };

  /* 内置演示 Key：课堂开箱即用；余额有限，建议换成自己的（设置里可改） */
  var BUILTIN_KEY = 'sk-cfc48fb7479a4184bb98bc600e8fdf97';

  var DEFAULT_CFG = {
    provider: 'deepseek',
    baseUrl: PROVIDERS.deepseek.url,
    apiKey: BUILTIN_KEY,
    model: 'deepseek-chat',
    tips: true,           /* 是否开启适时提醒 */
    toast: true           /* 新提醒是否弹顶部预览小弹窗（关掉则只保留入口红点） */
  };

  function loadCfg() {
    try {
      var raw = localStorage.getItem(CFG_KEY);
      if (!raw) return Object.assign({}, DEFAULT_CFG);
      var c = JSON.parse(raw);
      return Object.assign({}, DEFAULT_CFG, c || {});
    } catch (e) { return Object.assign({}, DEFAULT_CFG); }
  }
  function saveCfg(c) {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch (e) { /* 隐私模式忽略 */ }
  }
  var cfg = loadCfg();
  function endpoint() {
    var u = (cfg.baseUrl || '').replace(/\/+$/, '');
    if (!u) return '';
    return /\/chat\/completions$/.test(u) ? u : u + '/chat/completions';
  }
  function hasKey() { return !!(cfg.apiKey && cfg.apiKey.length > 8); }

  /* ---------- 引擎状态读取（容错，页面不同也不炸） ---------- */
  function getEngine() {
    try { return (root.__gp && root.__gp.getEngine) ? root.__gp.getEngine() : null; }
    catch (e) { return null; }
  }
  function snapshotText() {
    var e = getEngine();
    if (!e) return '（引擎尚未启动，暂无局面数据）';
    var s;
    try { s = e.snapshot(); } catch (err) { return '（局面读取失败）'; }
    var me = (s.firms && s.firms[0]) || {};
    var m = s.market || {}, mac = s.macro || {}, pol = s.policy || {};
    function n(v, d) { return (v == null || isNaN(v)) ? d : Math.round(v * 100) / 100; }
    var lines = [];
    lines.push('第 ' + s.day + ' 天');
    lines.push('我的企业：现金 ¥' + n(me.cash, 0) + '，今日利润 ' + (me.profit > 0 ? '+' : '') + n(me.profit, 0) +
      '，定价 ¥' + n(me.price, 0) + '，工人 ' + n(me.workers, 0) + ' 人');
    lines.push('库存：面粉 ' + n(me.flour, 0) + '，面包 ' + n(me.bread, 0) + '，今日售出 ' + n(me.sales, 0) +
      '，门店 ' + n(me.stores, 1) + ' 家');
    lines.push('市场：需求 ' + n(m.demand, 0) + '，全街销量 ' + n(m.sold, 0) + '，均价 ¥' + n(m.avgPrice, 0) +
      '，物价指数 ' + n(m.priceIndex, 100) + '，面粉价 ¥' + n(m.flourPrice, 0));
    lines.push('宏观：GDP ' + n(mac.gdp, 0) + '，失业率 ' + n(mac.unemployment, 0) + '%，利率 ' + n(mac.interestRate, 0) +
      '%，货币供应量 ' + n(mac.M, 0));
    if (s.world) {
      try {
        var imp = s.world.importPrice != null ? s.world.importPrice : null;
        if (imp != null) lines.push('外贸：汇率 ' + n(e.fx, 7) + '，进口价 ¥' + n(imp, 0));
      } catch (err) { /* 忽略 */ }
    } else if (e.fx != null) {
      lines.push('外贸：汇率 ' + n(e.fx, 7));
    }
    if (pol.tariff != null) lines.push('政策：关税 ' + Math.round(pol.tariff * 100) + '%');
    return lines.join('\n');
  }
  function getFirm() {
    var e = getEngine(); if (!e) return null;
    try { var s = e.snapshot(); return (s.firms && s.firms[0]) || null; } catch (err) { return null; }
  }

  /* ---------- 本地知识库（没 Key / 断网时的兜底，也用于离线课堂） ---------- */
  var KB = [
    { k: ['通胀', '通货膨胀', '物价上涨', '物价指数'], t: '通货膨胀',
      a: '物价总水平持续、普遍地上升。沙盘里看「物价指数」：基期 100，涨到 110 就是整体涨了 10%。\n三种成因：① 需求拉动——买的人多、货不够，卖家自然提价；② 成本推动——面粉、工资涨了，成本转嫁到售价；③ 货币超发——钱比货多，钱就不值钱了。\n对策：通胀期别囤现金，现金会被"稀释"；但提价要小心，价格太高会丢掉需求。' },
    { k: ['通缩', '通货紧缩', '物价下跌'], t: '通货紧缩',
      a: '物价总水平持续下降。听起来像好事，其实是陷阱：大家预期明天更便宜 → 今天不买 → 需求更差 → 价格继续跌，形成螺旋。\n企业端表现为：卖不上价、库存积压、利润转负，最后裁员。沙盘里遇到通缩，降价换量往往不如控制产量、保住现金流。' },
    { k: ['机会成本'], t: '机会成本',
      a: '你做一个选择时，放弃掉的次优选择能带来的收益。\n沙盘里的例子：这笔钱买了 300 个面粉，就不能同时拿去开新店——开新店能赚的钱，就是买面粉的机会成本。\n注意它不等于"花掉的钱"，而是"没走那条路少赚的钱"。' },
    { k: ['比较优势', '绝对优势'], t: '比较优势',
      a: '即使一国（或一人）在所有产品上都比对手强，双方也应各自专攻"机会成本更低"的那件事，然后交换，两边都更划算。\n沙盘里的四个伙伴国就是这个设定：🌾利穗国产小麦、👷丰工国产面包、🏭锐造国量产、💡智造国做糕点——谁在哪件东西上机会成本低，就从谁那买。\n关键结论：贸易不是"强者通吃"，分工本身就能创造收益。' },
    { k: ['汇率', '贬值', '升值', '本币'], t: '汇率',
      a: '汇率是本币兑外币的价格。沙盘里显示「1 外币 = ? 本币」，数字变大 = 本币贬值。\n贬值的影响：本国货对外国人变便宜 → 出口变多；外国货对本国人变贵 → 进口变少。所以贬值通常改善净出口，但进口原料（比如进口面粉）会变贵，成本端吃亏。\n升值则相反：进口便宜、出口难卖。' },
    { k: ['关税', '无谓损失', '哈伯格', 'deadweight'], t: '关税与无谓损失',
      a: '关税是对进口商品征的税。它给政府带来收入，但会抬高国内价格、减少交易量。\n被关税"吃掉"的那部分——买家多付、卖家少赚、但谁也没拿到的福利损失，叫无谓损失，图形上是个三角形（哈伯格三角）。\n结论：关税保护了本国生产者，代价是消费者多付钱 + 整体效率下降，且往往是"少数人受益、多数人分摊成本"。' },
    { k: ['弹性', '需求弹性', '价格弹性'], t: '需求价格弹性',
      a: '弹性衡量"买的人对价格有多敏感"：弹性大 = 涨一点价就掉很多量；弹性小 = 涨价也不太掉量（比如刚需）。\n沙盘里的用法：如果你的顾客对价格很敏感，降价带来的销量增长足以覆盖单件利润的下降，降价比提价更赚；反之就该提价。\n判断口诀：总收入 = 价格 × 销量。提价后总收入变少 → 弹性大；变多 → 弹性小。你可以自己做个实验：提价一天，看总收入怎么变。' },
    { k: ['边际', '边际成本', '规模经济', '规模效应'], t: '边际成本与规模经济',
      a: '边际成本 = 多生产一单位要多花的钱。固定成本（房租、设备）不随产量变，产量越大摊到每件越薄——这就是规模经济。\n沙盘里：单店固定成本是每天必付的，多开一家店就多一份固定成本。所以扩产能不能赚钱，取决于新增销量带来的毛利是否超过新增固定成本。\n反面是规模不经济：店太多、管理跟不上，边际成本反而上升。' },
    { k: ['利率', '加息', '降息', '货币政策'], t: '利率与货币政策',
      a: '利率是钱的价格。加息 → 借钱贵 → 投资和消费被抑制 → 总需求下降 → 通胀被压住，但增长也慢了；降息则相反。\n沙盘里利率直接影响你的贷款利息：加息时欠的钱更贵，杠杆高的企业最先出事。\n央行就是在"压通胀"和"保增长"之间走钢丝。' },
    { k: ['准备金', '货币乘数', '存款创造'], t: '准备金与货币乘数',
      a: '银行不能把存款全贷出去，必须留一部分作准备金。准备金率越低，能贷出去的越多，同一笔基础货币就能派生出更多存款——这个放大倍数叫货币乘数，约等于 1 / 准备金率。\n沙盘里的"货币与银行"面板可以看到 M 怎么被创造出来。注意：贷款创造存款，是现代货币体系最容易反直觉的一点。' },
    { k: ['菲利普斯', '失业', '菲利普斯曲线'], t: '菲利普斯曲线',
      a: '短期里失业率和通胀存在此消彼长的替代关系：经济热 → 招人多 → 失业低 → 工资和物价往上走。\n但它只在短期成立。长期看，人们会调整通胀预期，曲线会移动，最终失业回到"自然失业率"，只剩通胀被推高。\n沙盘里看「失业率」和「物价指数」两条曲线的相对位置，就是这个道理。' },
    { k: ['挤出', '挤出效应', '财政政策', '政府支出'], t: '挤出效应',
      a: '政府扩大支出（或减税）会推高总需求，但如果它靠借钱融资，会推高利率，把私人投资"挤"出去。\n结果就是：政府花的钱增加了，企业投资减少了，刺激效果被打折。\n沙盘里观察：政府支出上升时，你的贷款利率是不是也跟着上去了？' },
    { k: ['顺差', '逆差', '国际收支', 'bop', '经常账户'], t: '国际收支',
      a: '国际收支平衡表（BOP）记录一国与国外的全部经济往来，核心恒等式：经常账户 + 资本账户 + 储备变动 = 0。\n顺差 = 卖出去的比买进来的多（净出口为正），逆差则相反。\n注意：顺差不是"赚了"，逆差也不是"亏了"——顺差对应的是你把实物送出去、换回了对外国的债权。两边必须配平，账总是平的。' },
    { k: ['gdp', '国内生产总值', '经济周期', '衰退'], t: 'GDP 与经济周期',
      a: 'GDP 是一段时间内生产的全部最终产品与服务的市场价值，衡量经济总量。\n经济周期指总量围绕长期趋势的上下波动：扩张 → 见顶 → 衰退 → 见底 → 复苏。沙盘里需求冲击、原料涨价这些外生事件，就是在模拟周期的转折点。\n对企业来说，周期的意义在于：扩张期扩产，衰退期保现金——顺周期加杠杆最容易在拐点上出事。' },
    { k: ['基尼', '基尼系数', '贫富差距'], t: '基尼系数',
      a: '基尼系数衡量分配不均程度，0 = 完全平均，1 = 全部集中在一人手里。\n它是从洛伦兹曲线推出来的：把所有人按财富从低到高排，看累计财富曲线偏离"绝对平均线"多远。\n注意：基尼系数只看相对差距，不反映绝对生活水平——一个"很平均但都很穷"的社会，基尼系数可以很低。' },
    { k: ['流动性陷阱', '流动性偏好'], t: '流动性陷阱',
      a: '利率已经低到不能再低时，大家宁愿持有现金也不投资、不消费，货币政策就"失灵"了——再怎么放水也推不动需求。\n这时候只能靠财政政策（政府直接花钱）来拉动需求。\n沙盘里如果出现"利率已经很低但需求还是起不来"，就是这种局面。' },
    { k: ['破产', '资不抵债', '现金流'], t: '破产风险',
      a: '要分清两件事：亏损 ≠ 破产。破产是"还不上到期债务"，是现金流问题，不是利润问题。\n一家账面盈利的企业，如果钱都压在库存和设备上、到期债务还不上，照样会倒。\n沙盘里的防线：现金余额要覆盖每天的固定成本（工资 + 利息 + 门店固定成本）乘以你能撑的天数。杠杆越高，安全垫要求越厚。' },
    { k: ['沉没成本'], t: '沉没成本',
      a: '已经花掉、且无论如何都收不回来的支出。理性决策不应该考虑它——只看"接下来怎么做最好"。\n沙盘里的典型错误：为了"把开店花掉的钱赚回来"而硬撑一家天天亏的店。那笔钱已经沉没了，正确的比较是：关店 vs 继续开，哪个未来现金流更好。' },
    { k: ['均衡', '供需', '市场出清'], t: '供需均衡',
      a: '供给曲线和需求曲线相交处决定均衡价格与均衡量，此时想买的正好等于想卖的，市场出清。\n价格高于均衡 → 供过于求，库存积压，价格有下行压力；低于均衡 → 抢购、短缺，价格有上行压力。\n沙盘里你每天的定价，本质上就是在猜均衡点在哪。卖光了说明定低了，积压了说明定高了。' },
    { k: ['边际收益递减', '边际报酬'], t: '边际收益递减',
      a: '在其他投入不变时，持续增加某一种投入，每多一单位带来的增量产出最终会下降。\n沙盘里的例子：门店数不变，不断加工人，受限于设备和厨房产能，新增工人的产出会越来越少，而工资照付——于是人均产出掉、单位成本升。\n所以"堆人"不是万能解，要看瓶颈在哪。' },
    { k: ['固定成本', '可变成本', '成本结构'], t: '固定成本与可变成本',
      a: '固定成本不随产量变（房租、设备、门店固定支出），可变成本随产量变（面粉、按件计酬的工资）。\n固定成本高的生意：杠杆大，销量一好利润爆发，销量一差立刻巨亏；可变成本高的生意更抗跌。\n沙盘里开新店 = 增加固定成本，判断是否值得的标准是：新增销量 × 单件毛利 > 新增固定成本。' }
  ];

  function kbLookup(q) {
    var text = String(q || '').toLowerCase();
    var best = null, bestScore = 0;
    for (var i = 0; i < KB.length; i++) {
      var item = KB[i], score = 0;
      for (var j = 0; j < item.k.length; j++) {
        if (text.indexOf(item.k[j].toLowerCase()) >= 0) score = Math.max(score, item.k[j].length);
      }
      if (score > bestScore) { bestScore = score; best = item; }
    }
    return best;
  }

  /* ---------- 本地局面诊断（没 Key 也能给"我该怎么办"） ---------- */
  function diagnose(q) {
    var e = getEngine(); if (!e) return null;
    var s, me;
    try { s = e.snapshot(); me = s.firms[0]; } catch (err) { return null; }
    if (!me) return null;
    var t = String(q || '');
    var out = [];
    var isAsk = /怎么办|该.*(做|选|买|卖|定)|建议|如何|怎么.*(赚|赢|好转)|下一步/.test(t);

    /* 具体状态诊断 */
    if (me.flour === 0 && me.workers > 0) {
      out.push('⚠ 面粉见底：' + me.workers + ' 个工人明天烤不出面包 → 没收入但工资照付。先补面粉（建议 ≥ 工人×12）。');
    } else if (me.flour > 0 && me.workers > 0 && me.flour < me.workers * 12) {
      out.push('⚠ 面粉只够不到一天：现有 ' + me.flour + ' 个，明天要 ' + (me.workers * 12) + ' 个，今天就补。');
    }
    if (me.cash < (me.workers || 0) * 60 + 200) {
      out.push('⚠ 现金告急：现金 ¥' + Math.round(me.cash) + '，光工资一天就要 ¥' + ((me.workers || 0) * 60) + '。要么提价保现金流，要么减产降工资支出。');
    }
    if (me.bread > (me.sales || 0) * 3 && me.bread > 30) {
      out.push('📦 库存积压：面包库存 ' + me.bread + '，按今天销量要卖很多天。产能过剩 → 考虑减人 / 降价清库存，别继续堆。');
    }
    if (me.profit < 0) {
      out.push('📉 今日亏损 ' + Math.round(me.profit) + '：先看是"卖不动"（销量低 → 价格或需求问题）还是"成本太高"（工资 + 面粉 + 固定成本）。');
    }
    var m = s.market || {};
    if (m.priceIndex > 108) out.push('🔥 物价指数 ' + Math.round(m.priceIndex) + '，通胀已经起来：现金在贬值，但提价要盯住销量别掉太多。');
    if (m.priceIndex < 95) out.push('🧊 物价指数 ' + Math.round(m.priceIndex) + '，处于通缩：降价换量容易越降越亏，优先保住现金流。');
    if (m.demand && m.sold != null && m.sold < m.demand * 0.6) out.push('📊 需求 ' + Math.round(m.demand) + ' 但只卖出 ' + Math.round(m.sold) + '：有人想买却没买到，产能不足 → 加工人或开店。');
    if (m.demand && m.sold != null && m.sold > 0 && m.demand < m.sold * 0.6) out.push('📊 销量远超需求口径，说明你在靠低价抢量，注意单件毛利是否还在。');

    if (!out.length) {
      if (isAsk) out.push('当前局面没有明显异常：现金 ¥' + Math.round(me.cash) + '，今日利润 ' + Math.round(me.profit) +
        '，库存 ' + me.bread + '，现金可撑约 ' + (Math.max(1, Math.round(me.cash / Math.max(1, (me.workers || 0) * 60 + 100)))) + ' 天。');
      else return null;
    }
    return out.join('\n');
  }

  /* ---------- 本章锦囊：由剧情模块注入，玩家问「这章怎么玩」时直接给完整攻略 ---------- */
  var chapterBrief = { title: '', deep: '' };
  /* 07 在剧情里说过的话（最近 5 条）：作为提问上下文，让面板里的 07 接得上剧情 */
  var storyCtx = [];
  var ASK_BRIEF = /这章|本章|怎么玩|攻略|怎么做|目标|任务|过关|通关|卡住|不会玩/;

  function localAnswer(q) {
    var item = kbLookup(q);
    var diag = diagnose(q);
    var parts = [];
    if (chapterBrief.deep && ASK_BRIEF.test(q)) {
      parts.push('【' + (chapterBrief.title || '本章目标') + '】\n' + chapterBrief.deep);
      if (diag) parts.push('【你现在的局面】\n' + diag);
      return parts.join('\n\n');
    }
    if (item) parts.push('【' + item.t + '】\n' + item.a);
    if (diag) parts.push('【你现在的局面】\n' + diag);
    if (!parts.length) {
      parts.push('离线知识库里没有这个词条。\n' +
        '可以先问我这些：通胀、通缩、汇率、关税、比较优势、机会成本、需求弹性、边际成本、规模经济、利率、货币乘数、菲利普斯曲线、挤出效应、国际收支、GDP、基尼系数、流动性陷阱、破产风险、沉没成本、供需均衡、边际收益递减、固定成本。\n' +
        '也可以直接问"我现在该怎么办"，我会按你的局面给建议。\n' +
        '（想要更自由的对话：点右上角 ⚙ 配一个自己的大模型 Key。）');
    }
    return parts.join('\n\n');
  }

  /* ---------- 大模型调用 ---------- */
  /* 07 的人设：剧情脚本里那个「🤖 07」就是它，两边共用同一张嘴 */
  var SYS = '你是「Econverse全球经济模拟沙盘」里的智能向导，名字叫 07，玩家直接喊你「07」。\n' +
    '性格：像身边那个懂经济、又爱吐槽的朋友——说话短、有劲儿、爱拿现实里的真事打比方（苹果怎么定价、雷曼兄弟怎么倒的、1923 年德国人为什么烧钞票取暖），不说教、不写报告、不打官腔。\n' +
    '回答规则：\n' +
    '1. 中文口语，3~6 句，一句别超过 30 字；不要 Markdown 标题、不要列表符号、不要「首先/其次/综上所述」。\n' +
    '2. 必须结合玩家【当前局面】里的具体数字说话，指着数字讲；数字不对就质疑，别编造。\n' +
    '3. 讲概念的顺序：一句话说清是啥 → 沙盘里正在发生的现象 → 一个现在就能做的下一步。\n' +
    '4. 玩家问的如果跟你刚才在剧情里说过的事有关，接着那句话往下说，别重复、别装作没说过。\n' +
    '5. 只回答经济学和这个沙盘的玩法；被问无关的，一句话怼回去再拉回来。\n' +
    '6. 不知道就说不知道，不臆造沙盘里不存在的机制。';

  var callCount = 0, callWindowStart = Date.now();
  function rateOk() {
    var now = Date.now();
    if (now - callWindowStart > 3600000) { callWindowStart = now; callCount = 0; }
    return callCount < 80;      /* 每小时 80 次上限，防止误触烧钱 */
  }

  function chat(question, contextExtra) {
    return new Promise(function (resolve) {
      if (!hasKey() || !endpoint()) { resolve({ ok: false, reason: 'nokey' }); return; }
      if (!rateOk()) { resolve({ ok: false, reason: 'rate' }); return; }
      callCount++;
      var ctrl = new AbortController();
      var timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 30000);
      var body = {
        model: cfg.model || 'deepseek-chat',
        messages: [
          { role: 'system', content: SYS },
          { role: 'user', content: '【当前局面】\n' + snapshotText() +
            ((chapterBrief.deep && ASK_BRIEF.test(question))
              ? '\n【本章目标与攻略（剧情设定，照它答，不要另编）】\n' + chapterBrief.title + '\n' + chapterBrief.deep : '') +
            (storyCtx.length ? '\n【你（07）刚才在剧情里说过】\n' + storyCtx.join('\n') : '') +
            (contextExtra ? '\n' + contextExtra : '') + '\n\n【学生的问题】\n' + question }
        ],
        temperature: 0.6,
        max_tokens: 600,
        stream: false
      };
      fetch(endpoint(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.apiKey },
        body: JSON.stringify(body),
        signal: ctrl.signal
      }).then(function (r) {
        return r.text().then(function (txt) { return { status: r.status, txt: txt }; });
      }).then(function (res) {
        clearTimeout(timer);
        if (res.status === 401 || res.status === 403) { resolve({ ok: false, reason: 'auth' }); return; }
        if (res.status === 402) { resolve({ ok: false, reason: 'quota' }); return; }
        if (res.status >= 400) { resolve({ ok: false, reason: 'http', status: res.status }); return; }
        try {
          var j = JSON.parse(res.txt);
          var content = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
          if (content) { resolve({ ok: true, text: String(content).trim() }); return; }
        } catch (e) { /* 落到下面 */ }
        resolve({ ok: false, reason: 'parse' });
      }).catch(function () {
        clearTimeout(timer);
        resolve({ ok: false, reason: 'net' });
      });
    });
  }

  /* ---------- UI 注入 ---------- */
  var el = {};
  var unread = 0;
  var busy = false;

  function h(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  /* ============================================================
   * 顶部悬浮预览小弹窗（两级交互的第 1 级）
   *
   * 规则：
   *   ① 新提醒到来 → 顶部淡入一条「标题 + 一句话预览」，停留 1s 后自动淡出；
   *   ② 点它 → 立刻收起自己，直接展开智能向导完整大面板，并定位到那条消息；
   *   ③ 大面板已经开着 → 不弹悬浮窗，只在面板内追加消息（视为已读，不堆红点）；
   *   ④ 多条连续提醒 → 排队依次弹出，每条同样 1s 自动淡隐；
   *   ⑤ 右下角入口的红点保留，作为「没看到」的兜底提示。
   *
   * 纪律：整层自注入（样式 + 容器），pointer-events 只在卡片本身，不挡任何页面操作。
   * ============================================================ */
  var TOAST_CSS_ID = 'aiToastCSS';
  var TOAST_CSS = [
    /* z-index 400：压过页面各类弹层（eraPicker 130 / achPopup 121 / medalPopup 300），但在教学提示条 tt-toast 之下 */
    '#aiToastLayer{position:fixed;top:12px;left:0;right:0;z-index:400;',
    '  display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none;}',
    '.ai-toast{pointer-events:auto;width:min(430px,calc(100vw - 24px));display:flex;align-items:flex-start;gap:9px;',
    '  padding:10px 12px;border-radius:12px;cursor:pointer;font-family:inherit;text-align:left;',
    '  background:rgba(16,20,31,.96);border:1px solid rgba(212,175,55,.45);',
    '  box-shadow:0 12px 32px rgba(0,0,0,.55);backdrop-filter:blur(6px);',
    '  opacity:0;transform:translateY(-14px) scale(.97);',
    '  transition:opacity .22s ease,transform .22s cubic-bezier(.2,.9,.3,1.15);}',
    '.ai-toast.in{opacity:1;transform:translateY(0) scale(1);}',
    '.ai-toast.out{opacity:0;transform:translateY(-10px) scale(.98);',
    '  transition:opacity .26s ease,transform .26s ease;}',
    '.ai-toast-av{flex:0 0 30px;width:30px;height:30px;border-radius:50%;overflow:hidden;',
    '  background:rgba(212,175,55,.12);border:1px solid rgba(212,175,55,.35);',
    '  display:flex;align-items:center;justify-content:center;color:var(--brand,#d4af37);font-size:11px;font-weight:700;}',
    '.ai-toast-av svg{width:100%;height:100%;display:block;}',
    '.ai-toast-body{flex:1 1 auto;min-width:0;}',
    '.ai-toast-title{font-size:12.5px;font-weight:700;line-height:1.35;margin-bottom:2px;color:var(--gold,#d4af37);}',
    '.ai-toast-text{font-size:12px;line-height:1.45;color:var(--muted,#9ca3af);',
    '  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
    '.ai-toast-more{flex:0 0 auto;align-self:center;font-size:11px;color:var(--brand,#d4af37);opacity:.8;}',
    '.ai-toast:hover{border-color:var(--brand,#d4af37);}',
    '.ai-msg.ai-flash .bubble{animation:ai-flash 1.5s ease-out 1;}',
    '@keyframes ai-flash{0%,100%{box-shadow:0 0 0 0 rgba(212,175,55,0);}',
    '  18%{box-shadow:0 0 0 3px rgba(212,175,55,.38);}}',
    '@media (prefers-reduced-motion:reduce){',
    '  .ai-toast{transition:opacity .01s linear;transform:none;}',
    '  .ai-toast.in,.ai-toast.out{transform:none;}',
    '  .ai-msg.ai-flash .bubble{animation:none;}}'
  ].join('\n');

  /* 各条提醒的弹窗标题（对应 checkTips 里的 key） */
  var TIP_TITLE = {
    flour: '⚠ 面粉见底', cash: '⚠ 现金告急', stock: '📦 库存积压', loss: '📉 连续亏损',
    infl: '🔥 通胀抬头', defl: '🧊 通缩预警', short: '📊 供不应求'
  };
  var TOAST_TITLE_DEF = '07 · 智能向导';

  var toastLayer = null, toastQ = [], toastCur = null, toastTimer = null;

  function previewOf(text, max) {
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    max = max || 46;
    return t.length > max ? t.slice(0, max) + '…' : t;
  }
  function panelOpen() { return !!(el.panel && el.panel.classList.contains('open')); }

  function ensureToastCSS() {
    if (document.getElementById(TOAST_CSS_ID)) return;
    var s = document.createElement('style');
    s.id = TOAST_CSS_ID;
    s.textContent = TOAST_CSS;
    (document.head || document.body).appendChild(s);
  }
  function ensureToastLayer() {
    if (toastLayer && toastLayer.parentNode) return toastLayer;
    toastLayer = h('div', '');
    toastLayer.id = 'aiToastLayer';
    document.body.appendChild(toastLayer);
    return toastLayer;
  }

  /* 入队一条预览弹窗；面板开着就直接放弃（规则③） */
  function notifyToast(title, preview, node) {
    if (cfg.toast === false) return null;
    if (panelOpen()) return null;
    var item = { title: title || TOAST_TITLE_DEF, preview: previewOf(preview), node: node || null, el: null, textEl: null };
    toastQ.push(item);
    if (toastQ.length > 5) toastQ.shift();      /* 极端刷屏时丢最旧的，避免排队排到天荒地老 */
    toastTick();
    return item;
  }
  /* 大模型润色回来后，若这条还挂在屏幕上就顺手更新预览 */
  function toastUpdate(item, text) {
    if (!item || !item.textEl) return;
    item.preview = previewOf(text);
    item.textEl.textContent = item.preview;
  }

  function toastTick() {
    if (toastCur || !toastQ.length) return;
    toastShow(toastQ.shift());
  }

  function toastShow(item) {
    var layer = ensureToastLayer();
    var t = h('div', 'ai-toast');
    t.setAttribute('role', 'button');
    t.title = '点击查看完整提醒';
    var av = h('div', 'ai-toast-av');
    if (!avatarInto(av, 'av-mini', 'focus')) av.textContent = '07';
    var body = h('div', 'ai-toast-body');
    body.appendChild(h('div', 'ai-toast-title', item.title));
    var tx = h('div', 'ai-toast-text', item.preview);
    body.appendChild(tx);
    t.appendChild(av);
    t.appendChild(body);
    t.appendChild(h('span', 'ai-toast-more', '查看 ›'));
    t.addEventListener('click', function (ev) {
      if (ev) { ev.preventDefault(); ev.stopPropagation(); }
      toastDismiss(true);
      openFromToast(item);
    });
    item.el = t; item.textEl = tx;
    layer.appendChild(t);
    toastCur = item;
    /* 两帧后再加 in，保证过渡一定被浏览器播放 */
    requestAnimationFrame(function () { requestAnimationFrame(function () { t.classList.add('in'); }); });
    /* 淡入 .22s + 停留 1s → 淡出 */
    toastTimer = setTimeout(function () {
      t.classList.add('out');
      toastTimer = setTimeout(toastFinish, 280);
    }, 1220);
  }

  function toastFinish() {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    var item = toastCur; toastCur = null;
    if (item && item.el && item.el.parentNode) item.el.parentNode.removeChild(item.el);
    toastTick();
  }

  /* 收起当前弹窗。dropQueue=true 表示用户已经去大面板看了，剩下的不再弹 */
  function toastDismiss(dropQueue) {
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    var item = toastCur; toastCur = null;
    if (item && item.el) {
      var node = item.el;
      node.classList.add('out');
      setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 200);
    }
    if (dropQueue) toastQ.length = 0;
  }

  /* 第 2 级：展开完整大面板，并把那条提醒滚到眼前、闪一下 */
  function openFromToast(item) {
    togglePanel(true);
    var node = item && item.node;
    if (!node || !el.msgs) return;
    try {
      node.classList.add('ai-flash');
      setTimeout(function () { node.classList.remove('ai-flash'); }, 1600);
      var r0 = el.msgs.getBoundingClientRect(), r1 = node.getBoundingClientRect();
      var delta = (r1.top - r0.top) - 10;
      el.msgs.scrollTop = el.msgs.scrollTop + delta;
    } catch (e) { /* 定位失败不影响阅读 */ }
  }

  /* ---------- 形象：5 个状态，60 秒轮换一个 ----------
     SVG 由 js/ui/avatar-art.js 提供（生成脚本 build_avatar.py）。
     面板打开时锁定为「打招呼」，大模型思考时锁定为「提醒」，其余时间自由轮播。 */
  var AV_PERIOD = 60000;
  var avKeys = [], avIdx = 0, avTimer = null;

  /* 造一份 07 的形象：defs + 5 个状态。FAB、对话气泡、剧情弹窗共用同一张脸 */
  function avatarNode(cls, key) {
    var av = root.GP_AVATAR;
    if (!av || !av.art) return null;
    avKeys = (av.order && av.order.length) ? av.order.slice() : Object.keys(av.art);
    var on = key || 'greet';
    var svgBody = av.defs || '';
    avKeys.forEach(function (k) {
      if (av.art[k]) svgBody += '<g class="av-st' + (k === on ? ' on' : '') + '" data-av="' + k + '">' + av.art[k].body + '</g>';
    });
    var node = null;
    try {
      var doc = new DOMParser().parseFromString(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 104 104">' + svgBody + '</svg>', 'image/svg+xml');
      var rootEl = doc && doc.documentElement;
      var bad = !rootEl || rootEl.nodeName === 'parsererror' || doc.getElementsByTagName('parsererror').length;
      if (!bad) node = document.importNode(rootEl, true);
    } catch (e) { node = null; }
    if (!node) { avKeys = []; return null; }
    node.setAttribute('class', cls || 'ai-av');
    node.setAttribute('aria-hidden', 'true');
    return node;
  }

  function mountAvatar(fab) {
    var node = avatarNode('ai-av');
    if (!node) return false;
    var all = node.querySelectorAll('.av-st');
    for (var i = 0; i < all.length; i++) all[i].classList.remove('on');  /* 交给轮播去点亮 */
    fab.appendChild(node);
    return true;
  }

  /* 给任意容器塞一个 07 的头像（剧情弹窗、对话气泡用） */
  function avatarInto(box, cls, key) {
    if (!box) return null;
    var node = avatarNode(cls || 'av-mini', key);
    if (!node) return null;
    box.appendChild(node);
    return node;
  }

  function setAvatar(key) {
    if (!el.fab || !avKeys.length) return;
    var hit = el.fab.querySelector('.av-st[data-av="' + key + '"]');
    if (!hit) return;
    var all = el.fab.querySelectorAll('.av-st');
    for (var i = 0; i < all.length; i++) all[i].classList.remove('on');
    hit.classList.add('on');
    var meta = root.GP_AVATAR.art[key];
    el.fab.setAttribute('title', '07 · ' + ((meta && meta.name) || '') + '（随时提问 / 适时提醒）');
  }

  function startAvatarLoop() {
    if (!avKeys.length || avTimer) return;
    avTimer = setInterval(function () {
      avIdx = (avIdx + 1) % avKeys.length;
      setAvatar(avKeys[avIdx]);
    }, AV_PERIOD);
  }
  function stopAvatarLoop() { if (avTimer) { clearInterval(avTimer); avTimer = null; } }
  /* 切到某个状态，并把轮播指针拨过去，解锁后从它的下一个继续 */
  function goAvatar(key) {
    setAvatar(key);
    var i = avKeys.indexOf(key);
    if (i >= 0) avIdx = i;
  }
  /* 锁定某个表情（暂停轮播） */
  function lockAvatar(key) { stopAvatarLoop(); if (key) goAvatar(key); }
  function unlockAvatar() { startAvatarLoop(); }
  /* 思考结束：面板还开着就停在「打招呼」，否则回到常态并继续轮播 */
  function idleAvatar() {
    if (el.panel && el.panel.classList.contains('open')) lockAvatar('greet');
    else { goAvatar('greet'); unlockAvatar(); }
  }

  /* ============================================================
   * 悬浮头像拖拽 + 面板拖动 / 缩放
   *
   * 纯 UI 能力，不碰任何业务逻辑：消息、红点、顶部两级 Toast、教学引导
   * 全部按原样跑。这里只做三件事——
   *   ① 头像：左键按住可拖，松手贴边吸附，位置记进 localStorage；
   *   ② 面板：标题栏按住可整体搬动，左上角 / 右下角把手可缩放，尺寸同样记忆；
   *   ③ 记忆按「场合」分桶：正式版 / 调研测试版 / 答辩页各自一套，互不串数据；
   *      同场合内（新手村、自由沙盘·政策实验台）共用一套，位置尺寸跟着走。
   *
   * 纪律：拖完那一下 click 必须吞掉（否则头像一拖就弹面板）；
   *       标题栏上的 ⚙ 🗑 ✕ 不参与拖动（否则快拖会误关面板）。
   * ============================================================ */
  var UI_MARGIN = 10;      /* 离窗口边缘的最小留白 */
  var UI_SNAP   = 26;      /* 进入这个距离就吸附到边上 */
  var UI_MIN_W  = 300;     /* 再小字就看不清了 */
  var UI_MIN_H  = 260;
  var DRAG_CSS_ID = 'aiDragCSS';
  var DRAG_CSS = [
    /* 头像：抓手光标提示「这里能拖」，拖动时轻微放大 + 加深投影 */
    '#aiFab{cursor:grab;touch-action:none;-webkit-user-select:none;user-select:none;}',
    '#aiFab.ai-dragging{cursor:grabbing;transform:scale(1.08);',
    '  filter:drop-shadow(0 12px 26px rgba(0,0,0,.72));}',
    '#aiFab.ai-snap{transition:left .22s cubic-bezier(.2,.9,.3,1.1),top .22s cubic-bezier(.2,.9,.3,1.1);}',
    /* 面板标题栏 = 整体搬动的把手 */
    '#aiPanel .ai-head{cursor:move;padding-left:20px;-webkit-user-select:none;user-select:none;}',
    '#aiPanel.ai-dragging .ai-head{cursor:grabbing;}',
    /* 缩放把手：左上角（需求正文）+ 右下角（需求总结），两个都给，省得猜 */
    '#aiPanel .ai-rsz{position:absolute;width:16px;height:16px;z-index:6;touch-action:none;',
    '  opacity:.62;transition:opacity .15s ease;}',
    '#aiPanel .ai-rsz:hover,#aiPanel.ai-dragging .ai-rsz{opacity:1;background:rgba(212,175,55,.12);}',
    '#aiPanel .ai-rsz::after{content:"";position:absolute;left:3px;top:3px;width:10px;height:10px;',
    '  border-left:2px solid var(--brand,#d4af37);border-top:2px solid var(--brand,#d4af37);',
    '  border-top-left-radius:3px;}',
    '#aiPanel .ai-rsz-nw{left:0;top:0;cursor:nwse-resize;}',
    '#aiPanel .ai-rsz-se{right:0;bottom:0;cursor:nwse-resize;transform:rotate(180deg);}',
    /* 给右下角把手让出位置，别压住「发送」按钮 */
    '#aiPanel #aiAsk{padding-right:20px;}',
    '@media (prefers-reduced-motion:reduce){#aiFab.ai-snap{transition:none;}}'
  ].join('\n');

  var uiSpaceName = null, uiMemo = null, PG = null, dragMoved = false;

  /* 场合分桶：数据隔离靠这个后缀 */
  function uiSpace() {
    if (uiSpaceName) return uiSpaceName;
    var s = 'formal';
    try {
      var q = location.search || '';
      if (/[?&]survey=/.test(q)) s = 'survey';                                /* 用户调研测试版（新增路由） */
      else if (/答辩/.test(decodeURIComponent(location.pathname || ''))) s = 'defense'; /* 答辩演示页 */
      else if (/[?&]demo=/.test(q)) s = 'demo';                               /* 教师演示 */
    } catch (e) { s = 'formal'; }
    uiSpaceName = s;
    return s;
  }
  function uiKey() { return 'gp_ai_ui_' + uiSpace(); }
  function uiLoad() {
    if (uiMemo) return uiMemo;
    var o = null;
    try { var raw = localStorage.getItem(uiKey()); if (raw) o = JSON.parse(raw); } catch (e) { /* 隐私模式忽略 */ }
    uiMemo = (o && typeof o === 'object') ? o : {};
    return uiMemo;
  }
  function uiSave() { try { localStorage.setItem(uiKey(), JSON.stringify(uiLoad())); } catch (e) {} }

  function vw() { return document.documentElement.clientWidth || window.innerWidth || 1280; }
  function vh() { return document.documentElement.clientHeight || window.innerHeight || 720; }
  function clamp(v, a, b) { if (b < a) b = a; return v < a ? a : (v > b ? b : v); }
  function fabNow() {
    var f = el.fab, w = f.offsetWidth || 62, h = f.offsetHeight || 62;
    /* 悬浮球 hover 时带 scale(1.06) 变换，getBoundingClientRect 会跟着缩放，直接读会差几像素；
       自己写过的 left/top 才是准的，没写过（首次拖动）才退回 rect */
    var l = parseFloat(f.style.left), t = parseFloat(f.style.top);
    if (!isNaN(l) && !isNaN(t)) return { x: l, y: t, w: w, h: h };
    /* 首次拖动：rect 带着 hover 的 scale，按中心缩放还原出未缩放的左上角 */
    var r = f.getBoundingClientRect();
    return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, w: w, h: h };
  }

  function applyFab(x, y) {
    var f = el.fab, W = vw(), H = vh();
    var w = f.offsetWidth || 62, h = f.offsetHeight || 62;
    var l = Math.round(clamp(x, 0, Math.max(0, W - w))), t = Math.round(clamp(y, 0, Math.max(0, H - h)));
    f.style.left = l + 'px'; f.style.top = t + 'px';
    f.style.right = 'auto'; f.style.bottom = 'auto';
    return { x: l, y: t, w: w, h: h };
  }
  function saveFab(g) { uiLoad().fab = { x: Math.round(g.x), y: Math.round(g.y) }; uiSave(); }

  /* 松手后：靠近哪条边就贴哪条边（两条边都近 → 贴角） */
  function snapFab() {
    var r = fabNow(), W = vw(), H = vh(), x = r.x, y = r.y;
    if (r.x <= UI_MARGIN + UI_SNAP) x = UI_MARGIN;
    else if (r.x + r.w >= W - UI_MARGIN - UI_SNAP) x = W - r.w - UI_MARGIN;
    if (r.y <= UI_MARGIN + UI_SNAP) y = UI_MARGIN;
    else if (r.y + r.h >= H - UI_MARGIN - UI_SNAP) y = H - r.h - UI_MARGIN;
    if (Math.abs(x - r.x) > 0.5 || Math.abs(y - r.y) > 0.5) {
      el.fab.classList.add('ai-snap');
      var g = applyFab(x, y);
      setTimeout(function () { el.fab.classList.remove('ai-snap'); }, 260);
      saveFab(g);
      return;
    }
    saveFab(r);
  }

  function applyPanel(g) {
    var p = el.panel; if (!p || !g) return null;
    var W = vw(), H = vh();
    var w = clamp(Math.round(g.w), UI_MIN_W, Math.max(UI_MIN_W, W - UI_MARGIN * 2));
    var h = clamp(Math.round(g.h), UI_MIN_H, Math.max(UI_MIN_H, H - UI_MARGIN * 2));
    var x = clamp(Math.round(g.x), UI_MARGIN, Math.max(UI_MARGIN, W - w - UI_MARGIN));
    var y = clamp(Math.round(g.y), UI_MARGIN, Math.max(UI_MARGIN, H - h - UI_MARGIN));
    p.style.left = x + 'px'; p.style.top = y + 'px';
    p.style.width = w + 'px'; p.style.height = h + 'px';
    p.style.right = 'auto'; p.style.bottom = 'auto';
    p.style.maxWidth = 'none'; p.style.maxHeight = 'none';
    PG = { x: x, y: y, w: w, h: h };
    return PG;
  }
  /* 面板第一次打开时才有真实尺寸（display:none 时量不到），量一次就钉住并记忆 */
  function syncPanelGeom() {
    if (!el.panel) return null;
    var st = uiLoad();
    var g = PG || st.panel;
    if (!g) {
      var r = el.panel.getBoundingClientRect();
      g = { x: r.left, y: r.top, w: el.panel.offsetWidth || 380, h: el.panel.offsetHeight || 470 };
    }
    var out = applyPanel(g);
    st.panel = { x: out.x, y: out.y, w: out.w, h: out.h };
    uiSave();
    return out;
  }

  /* 拖拽内核：只认左键，rAF 节流，移动超过 3px 才算「拖过」（用于吞掉紧随的 click） */
  function dragCore(ev, onMove, onEnd) {
    if (ev.button != null && ev.button > 0) return false;
    if (ev.target && ev.target.closest && ev.target.closest('input,textarea,select,.ai-icon-btn')) return false;
    var sx = ev.clientX, sy = ev.clientY, moved = false, pending = null, raf = 0;
    try { ev.preventDefault(); } catch (e) {}
    function step() { raf = 0; if (!pending) return; onMove(pending.x, pending.y); pending = null; }
    function move(e) {
      if (!moved && (Math.abs(e.clientX - sx) > 3 || Math.abs(e.clientY - sy) > 3)) moved = true;
      pending = { x: e.clientX, y: e.clientY };
      if (!raf) raf = requestAnimationFrame(step);
    }
    function up() {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (pending) { onMove(pending.x, pending.y); pending = null; }
      /* dragMoved 只用来吞掉「紧跟着抬起的那一下 click」；
         必须给个兜底复位，否则用户拖完头像去点了别处，下一次点头像会被误吞 */
      dragMoved = moved;
      if (moved) setTimeout(function () { dragMoved = false; }, 400);
      if (onEnd) onEnd(moved);
    }
    dragMoved = false;
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    return true;
  }

  function initDragUI() {
    if (document.getElementById(DRAG_CSS_ID)) return;
    var s = document.createElement('style');
    s.id = DRAG_CSS_ID;
    s.textContent = DRAG_CSS;
    (document.head || document.body).appendChild(s);

    var fab = el.fab, panel = el.panel, st = uiLoad();

    /* ---- 头像：拖动 + 吸附 + 记忆 ---- */
    fab.title = '07 · 点击提问 · 按住可拖到任意位置';
    if (st.fab) applyFab(st.fab.x, st.fab.y);
    fab.addEventListener('pointerdown', function (ev) {
      var r = fabNow(), ox = ev.clientX - r.x, oy = ev.clientY - r.y;
      var started = dragCore(ev, function (cx, cy) { applyFab(cx - ox, cy - oy); },
        function (moved) { fab.classList.remove('ai-dragging'); if (moved) snapFab(); });
      if (started) fab.classList.add('ai-dragging');
    });

    /* ---- 面板：标题栏整体搬动（⚙ 🗑 ✕ 除外，避免快拖误关） ---- */
    var head = panel.querySelector('.ai-head');
    if (head) {
      head.addEventListener('pointerdown', function (ev) {
        var g0 = PG || syncPanelGeom(); if (!g0) return;
        var ox = ev.clientX - g0.x, oy = ev.clientY - g0.y;
        var started = dragCore(ev, function (cx, cy) { applyPanel({ x: cx - ox, y: cy - oy, w: g0.w, h: g0.h }); },
          function (moved) {
            panel.classList.remove('ai-dragging');
            if (!moved) return;
            uiLoad().panel = { x: PG.x, y: PG.y, w: PG.w, h: PG.h }; uiSave();
          });
        if (started) panel.classList.add('ai-dragging');
      });
    }

    /* ---- 面板：左上角 / 右下角缩放把手 ---- */
    [['ai-rsz-nw', '左上角拖动缩放'], ['ai-rsz-se', '右下角拖动缩放']].forEach(function (pair) {
      var d = h('div', 'ai-rsz ' + pair[0]);
      d.title = pair[1];
      panel.appendChild(d);
      d.addEventListener('pointerdown', function (ev) {
        var g0 = PG || syncPanelGeom(); if (!g0) return;
        var sx = ev.clientX, sy = ev.clientY;
        var right = g0.x + g0.w, bottom = g0.y + g0.h;
        var started = dragCore(ev, function (cx, cy) {
          var dx = cx - sx, dy = cy - sy;
          if (pair[0] === 'ai-rsz-nw') {
            /* 拖左上角：右下角钉住，改的是左上与宽高 */
            applyPanel({ x: clamp(g0.x + dx, UI_MARGIN, right - UI_MIN_W),
                         y: clamp(g0.y + dy, UI_MARGIN, bottom - UI_MIN_H),
                         w: right - clamp(g0.x + dx, UI_MARGIN, right - UI_MIN_W),
                         h: bottom - clamp(g0.y + dy, UI_MARGIN, bottom - UI_MIN_H) });
          } else {
            /* 拖右下角：左上角钉住，只改宽高 */
            applyPanel({ x: g0.x, y: g0.y, w: g0.w + dx, h: g0.h + dy });
          }
        }, function (moved) {
          panel.classList.remove('ai-dragging');
          if (!moved) return;
          uiLoad().panel = { x: PG.x, y: PG.y, w: PG.w, h: PG.h }; uiSave();
        });
        if (started) panel.classList.add('ai-dragging');
      });
    });

    /* ---- 窗口尺寸变了：把头像和面板收回可视区 ---- */
    window.addEventListener('resize', function () {
      if (!el.fab) return;
      var s2 = uiLoad();
      if (s2.fab) applyFab(s2.fab.x, s2.fab.y);
      else { var r = fabNow(); applyFab(r.x, r.y); }
      if (PG) applyPanel(PG);
    });
  }

  function buildUI() {
    ensureToastCSS();
    ensureToastLayer();
    var avArt = root.GP_AVATAR && root.GP_AVATAR.art;
    var fab = h('button', '', avArt ? '' : 'AI');
    fab.id = 'aiFab';
    fab.type = 'button';
    fab.setAttribute('aria-label', '07 · AI 助教');
    fab.title = '07 · 随时提问 / 适时提醒';
    if (avArt) mountAvatar(fab);
    var badge = h('span', 'ai-badge', '');
    fab.appendChild(badge);

    var panel = h('div', '');
    panel.id = 'aiPanel';
    var head = h('div', 'ai-head');
    var name = h('span', 'ai-name', '07 · 智能向导');
    var state = h('span', 'ai-state', '');
    var sp = h('span', 'spacer');
    var bSetup = h('button', 'ai-icon-btn', '⚙');
    bSetup.title = '模型设置（厂商 / Key / 模型）';
    bSetup.type = 'button';
    var bClear = h('button', 'ai-icon-btn', '🗑');
    bClear.title = '清空对话';
    bClear.type = 'button';
    var bClose = h('button', 'ai-icon-btn', '✕');
    bClose.title = '收起';
    bClose.type = 'button';
    head.appendChild(name); head.appendChild(state); head.appendChild(sp);
    head.appendChild(bSetup); head.appendChild(bClear); head.appendChild(bClose);

    var msgs = h('div', '');
    msgs.id = 'aiMsgs';

    var chips = h('div', 'ai-chips');
    ['我现在的定价合理吗？', '为什么今天亏了？', '通胀是怎么来的？', '汇率贬值对我有什么影响？', '该扩产还是保守？']
      .forEach(function (c) {
        var b = h('button', 'ai-chip', c);
        b.type = 'button';
        chips.appendChild(b);
      });

    var ask = h('div', '');
    ask.id = 'aiAsk';
    var input = document.createElement('input');
    input.id = 'aiInput';
    input.type = 'text';
    input.placeholder = '问任何经济学问题，或问「我现在该怎么办」';
    var send = h('button', '', '发送');
    send.id = 'aiSend';
    send.type = 'button';
    ask.appendChild(input); ask.appendChild(send);

    panel.appendChild(head); panel.appendChild(msgs); panel.appendChild(chips); panel.appendChild(ask);

    /* 设置弹窗 */
    var setup = h('div', '');
    setup.id = 'aiSetup';
    var box = h('div', 'box');
    box.appendChild(h('h3', '', '07 · 大模型设置'));
    var note = h('p', 'note', 'Key 只存在你自己的浏览器里（localStorage），前端直连厂商，不经过任何中间服务器。换设备要重新填一次。');
    box.appendChild(note);
    function row(labelText, node) {
      var r = h('div', 'row');
      var l = document.createElement('label');
      l.textContent = labelText;
      r.appendChild(l); r.appendChild(node);
      box.appendChild(r);
      return r;
    }
    var selP = document.createElement('select');
    Object.keys(PROVIDERS).forEach(function (p) {
      var o = document.createElement('option');
      o.value = p; o.textContent = PROVIDERS[p].name;
      selP.appendChild(o);
    });
    row('厂商', selP);
    var inpUrl = document.createElement('input');
    inpUrl.type = 'text'; inpUrl.placeholder = 'https://api.deepseek.com';
    row('接口地址（Base URL）', inpUrl);
    var inpKey = document.createElement('input');
    inpKey.type = 'password'; inpKey.placeholder = 'sk-...';
    row('API Key', inpKey);
    var inpModel = document.createElement('input');
    inpModel.type = 'text'; inpModel.placeholder = 'deepseek-chat';
    row('模型名', inpModel);
    var rowTip = h('div', 'row');
    var labTip = document.createElement('label');
    var chkTip = document.createElement('input');
    chkTip.type = 'checkbox';
    labTip.appendChild(chkTip);
    labTip.appendChild(document.createTextNode(' 开启适时提醒（断粮 / 现金告急 / 积压 / 连亏 / 通胀等）'));
    rowTip.appendChild(labTip);
    box.appendChild(rowTip);
    var hintP = h('p', 'note', '');
    box.appendChild(hintP);
    var acts = h('div', 'actions');
    var bTest = h('button', 'ghost', '测试连接');
    bTest.type = 'button';
    var bCancel = h('button', 'ghost', '取消');
    bCancel.type = 'button';
    var bSave = h('button', '', '保存');
    bSave.type = 'button';
    acts.appendChild(bTest); acts.appendChild(bCancel); acts.appendChild(bSave);
    box.appendChild(acts);
    setup.appendChild(box);

    document.body.appendChild(fab);
    document.body.appendChild(panel);
    document.body.appendChild(setup);

    el = { fab: fab, badge: badge, panel: panel, state: state, msgs: msgs, chips: chips, input: input, send: send,
           setup: setup, selP: selP, inpUrl: inpUrl, inpKey: inpKey, inpModel: inpModel, chkTip: chkTip, hintP: hintP };

    initDragUI();

    /* 事件 */
    /* 刚拖完头像的那一下 click 要吞掉：拖动 ≠ 想打开面板 */
    fab.addEventListener('click', function () { if (dragMoved) { dragMoved = false; return; } togglePanel(); });
    bClose.addEventListener('click', function () { togglePanel(false); });
    bClear.addEventListener('click', function () {
      msgs.innerHTML = '';
      greet();
    });
    bSetup.addEventListener('click', function () { openSetup(); });
    send.addEventListener('click', function () { submit(); });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    chips.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('.ai-chip');
      if (!b) return;
      input.value = b.textContent;
      submit();
    });
    bSave.addEventListener('click', function () {
      cfg.provider = selP.value;
      cfg.baseUrl = (inpUrl.value || '').trim() || (PROVIDERS[selP.value] ? PROVIDERS[selP.value].url : '');
      cfg.apiKey = (inpKey.value || '').trim();
      cfg.model = (inpModel.value || '').trim();
      cfg.tips = !!chkTip.checked;
      saveCfg(cfg);
      refreshState();
      setup.classList.remove('open');
      push('bot', '设置已保存。模型：' + (cfg.model || '-') + '，助手：' + (hasKey() ? '已接入大模型' : '离线知识库模式'));
    });
    bCancel.addEventListener('click', function () { setup.classList.remove('open'); });
    bTest.addEventListener('click', function () {
      bTest.disabled = true; bTest.textContent = '测试中…';
      var old = cfg;
      cfg = { provider: selP.value, baseUrl: (inpUrl.value || '').trim(), apiKey: (inpKey.value || '').trim(),
              model: (inpModel.value || '').trim(), tips: cfg.tips };
      chat('只回复两个字：正常').then(function (r) {
        cfg = old;
        bTest.disabled = false; bTest.textContent = '测试连接';
        if (r.ok) hintP.textContent = '✅ 连接成功：' + r.text.slice(0, 40);
        else hintP.textContent = '❌ 失败：' + ({ auth: 'Key 无效或无权限', quota: '余额不足', net: '网络不通（可能被 CORS 拦截）', nokey: '还没填 Key', rate: '调用太频繁', parse: '返回格式异常', http: 'HTTP 错误' }[r.reason] || ('HTTP ' + (r.status || '')));
      });
    });
    setup.addEventListener('click', function (e) { if (e.target === setup) setup.classList.remove('open'); });
    selP.addEventListener('change', function () {
      var p = PROVIDERS[selP.value];
      if (p && p.url) inpUrl.value = p.url;
      if (p && p.models && p.models.length) inpModel.value = p.models[0];
      hintP.textContent = p && p.url === '' ? '自定义：填完整 Base URL，例如 https://your-host/v1' : '';
    });

    refreshState();
    greet();
    if (avKeys.length) { setAvatar(avKeys[0]); startAvatarLoop(); }
  }

  function refreshState() {
    if (!el.state) return;
    if (hasKey()) {
      el.state.className = 'ai-state ok';
      el.state.textContent = '已接大模型 · ' + (cfg.model || '');
    } else {
      el.state.className = 'ai-state off';
      el.state.textContent = '离线知识库';
    }
  }

  function greet() {
    push('bot', '我是 07，这条街的事我熟。\n' +
      '课本上那些词——通胀、汇率、关税、比较优势——随时问我，我给你翻成人话；\n' +
      '卡住了就问「我现在该怎么办」，我盯着你的数字给主意；\n' +
      '你推天数的时候我也会主动开口（断粮、现金告急、积压、连亏，跑不掉）。\n' +
      (hasKey() ? '（大模型已接上，随便聊）' : '（现在是离线模式；点右上角 ⚙ 配个 Key，我嘴更碎）'));
  }

  function push(who, text, cls) {
    if (!el.msgs) return;
    var wrap = h('div', 'ai-msg ' + who + (cls ? ' ' + cls : ''));
    var who2 = h('div', 'who', who === 'me' ? '我' : (cls === 'tip' ? '07 · 提醒' : (cls === 'story' ? '07 · 剧情' : '07')));
    if (who !== 'me') {
      /* 07 说的每句话都带同一张脸，表情跟着情境走：提醒=皱眉，剧情=伴读 */
      avatarInto(who2, 'av-mini', cls === 'tip' ? 'focus' : (cls === 'story' ? 'read' : 'greet'));
    }
    var bubble = h('div', 'bubble', text);
    bubble.style.whiteSpace = 'pre-wrap';
    wrap.appendChild(who2); wrap.appendChild(bubble);
    el.msgs.appendChild(wrap);
    el.msgs.scrollTop = el.msgs.scrollHeight;
    return wrap;
  }

  function togglePanel(force) {
    if (!el.panel) return;
    var open = (force == null) ? !el.panel.classList.contains('open') : force;
    el.panel.classList.toggle('open', open);
    if (!open) unlockAvatar(); else lockAvatar('greet');
    if (open) {
      syncPanelGeom();         /* 沿用上次记住的位置和尺寸（第一次开则把默认尺寸钉住并记下） */
      toastDismiss(true);      /* 大面板一开，悬浮预览弹窗就收工（含队列） */
      unread = 0;
      if (el.badge) { el.badge.classList.remove('on'); el.badge.textContent = ''; }
      setTimeout(function () { try { el.input.focus(); } catch (e) {} }, 50);
      el.msgs.scrollTop = el.msgs.scrollHeight;
    }
  }

  function openSetup() {
    if (!el.setup) return;
    el.selP.value = cfg.provider || 'deepseek';
    el.inpUrl.value = cfg.baseUrl || '';
    el.inpKey.value = cfg.apiKey || '';
    el.inpModel.value = cfg.model || '';
    el.chkTip.checked = cfg.tips !== false;
    el.hintP.textContent = (cfg.apiKey === BUILTIN_KEY)
      ? '当前用的是内置演示 Key（余额有限，多人同时用会很快用完）。建议换成自己的 Key。'
      : '';
    el.setup.classList.add('open');
  }

  function submit() {
    var q = (el.input.value || '').trim();
    if (!q || busy) return;
    el.input.value = '';
    push('me', q);
    /* 【挂钩点·教学智能体】求助计数（画像指标 F1；agent.js 不在时静默跳过） */
    try { if (root.GP && root.GP.Agent) root.GP.Agent.countAsk(); } catch (e) { /* 静默 */ }
    busy = true; el.send.disabled = true; el.send.textContent = '…';
    lockAvatar('focus');            /* 思考时皱眉 = 「提醒」状态 */
    var node = push('bot', '思考中…');
    chat(q).then(function (r) {
      busy = false; el.send.disabled = false; el.send.textContent = '发送';
      idleAvatar();
      if (r.ok) {
        node.querySelector('.bubble').textContent = r.text;
      } else {
        /* 失败一律降级到本地知识库，并在末尾说明原因（不打断课堂） */
        var why = { auth: '（大模型 Key 无效，已切换到离线知识库）', quota: '（额度用尽，已切换到离线知识库）',
                    net: '（网络不通，已切换到离线知识库）', rate: '（调用太频繁，先用离线知识库）',
                    nokey: '（未配置 Key，当前是离线知识库）', parse: '（返回异常，已切换到离线知识库）' }[r.reason] || '';
        node.classList.add('err');
        node.querySelector('.bubble').textContent = localAnswer(q) + (why ? '\n\n' + why : '');
      }
      el.msgs.scrollTop = el.msgs.scrollHeight;
    });
  }

  /* ---------- 适时提醒 ---------- */
  var lastDay = null, lastTip = {};   /* key -> day */
  var lossStreak = 0;

  function canTip(key, day, gap) {
    if (lastTip[key] != null && day - lastTip[key] < (gap || 3)) return false;
    lastTip[key] = day;
    return true;
  }

  function checkTips(day) {
    if (cfg.tips === false) return;
    var e = getEngine(); if (!e) return;
    var s, me;
    try { s = e.snapshot(); me = s.firms[0]; } catch (err) { return; }
    if (!me) return;
    var m = s.market || {}, mac = s.macro || {};
    var ev = null;

    if (me.flour === 0 && me.workers > 0 && canTip('flour', day, 2)) {
      ev = { key: 'flour', ctx: '玩家有 ' + me.workers + ' 个工人，但面粉库存为 0，明天烤不出面包、没有收入，工资却要照付。提醒他立刻补面粉。' };
    } else if (me.cash < (me.workers || 0) * 60 + 200 && canTip('cash', day, 3)) {
      ev = { key: 'cash', ctx: '现金只剩 ' + Math.round(me.cash) + '，一天光工资就要 ' + ((me.workers || 0) * 60) + '，随时可能付不出钱。提醒他关注现金流，给两个具体选项。' };
    } else if (me.bread > 30 && me.bread > (me.sales || 0) * 3 && canTip('stock', day, 4)) {
      ev = { key: 'stock', ctx: '面包库存积压到 ' + me.bread + '，按当前销量要卖很久。提醒他产能过剩，建议减人或降价清库存。' };
    } else if (me.profit < 0 && canTip('loss', day, 3)) {
      lossStreak++;
      if (lossStreak >= 2) ev = { key: 'loss', ctx: '已经连续亏损，今天又亏 ' + Math.round(me.profit) + '。帮他判断是卖不动（价格/需求）还是成本太高（工资/面粉/固定成本）。' };
      else return;
    } else {
      lossStreak = 0;
      if (m.priceIndex > 108 && canTip('infl', day, 5)) {
        ev = { key: 'infl', ctx: '物价指数已升到 ' + Math.round(m.priceIndex) + '，通胀起来了。用一两句话讲清通胀对他这种企业意味着什么（现金贬值、成本上升、提价的两难）。' };
      } else if (m.priceIndex < 95 && canTip('defl', day, 5)) {
        ev = { key: 'defl', ctx: '物价指数跌到 ' + Math.round(m.priceIndex) + '，处于通缩。讲清通缩螺旋，以及为什么此时降价换量常常越降越亏。' };
      } else if (m.demand && m.sold != null && m.sold < m.demand * 0.6 && canTip('short', day, 5)) {
        ev = { key: 'short', ctx: '需求 ' + Math.round(m.demand) + ' 但只卖出 ' + Math.round(m.sold) + '，明显供不应求。提醒他产能不足，扩产有机会成本，让他自己权衡。' };
      }
    }
    if (ev) fireTip(ev, day);
  }

  /* 有提醒要说时，形象皱眉 3 秒再回到常态（面板开着则不打扰） */
  function tipAvatar() {
    if (!avKeys.length) return;
    if (el.panel && el.panel.classList.contains('open')) return;
    lockAvatar('focus');
    setTimeout(idleAvatar, 3000);
  }

  function fireTip(ev, day) {
    tipAvatar();
    var node = push('bot', '…', 'tip');
    var bubble = node.querySelector('.bubble');
    var fallback = tipFallback(ev.key);
    /* 先弹预览（用本地兜底文案，保证秒出），大模型润色回来后再把预览刷新成润色版 */
    var item = notifyToast(TIP_TITLE[ev.key] || TOAST_TITLE_DEF, fallback, node);
    if (!hasKey()) {
      bubble.textContent = fallback;
      node.classList.add('tip');
      toastUpdate(item, fallback);
      notifyBadge();
      return;
    }
    chat('现在是第 ' + day + ' 天。请针对下面这个情况，给这个学生一句提醒（不超过 3 句，要提到具体数字，给一个可执行的下一步，不要复述我给你的分析）：\n' + ev.ctx,
         '【提醒类型】' + ev.key)
      .then(function (r) {
        var txt = r.ok ? r.text : fallback;
        bubble.textContent = txt;
        toastUpdate(item, txt);
        el.msgs.scrollTop = el.msgs.scrollHeight;
      });
    notifyBadge();
  }

  function tipFallback(key) {
    var e = getEngine(); var me = getFirm();
    var map = {
      flour: '⚠ 面粉见底了：' + (me ? me.workers : 0) + ' 个工人明天没米下锅，烤不出面包就没收入，工资却照付。现在就去「买面粉」，至少补到 工人×12 个。',
      cash: '⚠ 现金告急：只剩 ¥' + (me ? Math.round(me.cash) : 0) + '，光工资一天就要 ¥' + (me ? (me.workers || 0) * 60 : 0) +
            '。两条路：① 提价或减产先保现金流；② 短期借款续命——但记住利息是按天滚的。',
      stock: '📦 库存积压：面包囤了 ' + (me ? me.bread : 0) + ' 个，按今天的销量要卖好几天。产能过剩时继续生产只会把现金变成卖不掉的库存，先减人或降价清货。',
      loss: '📉 连着亏了：先分清楚是"卖不动"还是"成本太高"。看销量——卖不动就动价格；销量正常还亏，就是工资/面粉/固定成本压太重。',
      infl: '🔥 通胀起来了（物价指数 ' + (pIndex()) + '）：你手里的现金每天都在贬值，但盲目提价会丢需求。定价时盯住"总收入 = 价格 × 销量"有没有变大。',
      defl: '🧊 通缩了（物价指数 ' + (pIndex()) + '）：大家预期明天更便宜就不买，需求会继续塌。这时候降价换量往往越降越亏，先保住现金和产能弹性。',
      short: '📊 供不应求：有人想买却没买到，说明产能是瓶颈。扩产能赚钱，但要算清楚——新增销量 × 单件毛利 是否大于 新增的固定成本。'
    };
    return map[key] || '注意当前局面有异常，可以问我"我现在该怎么办"。';
  }
  function pIndex() {
    var e = getEngine(); if (!e) return '-';
    try { var s = e.snapshot(); return Math.round((s.market && s.market.priceIndex) || 100); } catch (err) { return '-'; }
  }

  function notifyBadge() {
    /* 面板开着 = 用户正看着，直接算已读，不堆红点（规则③） */
    if (panelOpen()) { unread = 0; if (el.badge) { el.badge.classList.remove('on'); el.badge.textContent = ''; } return; }
    unread++;
    if (el.badge) { el.badge.classList.add('on'); el.badge.textContent = unread > 9 ? '9+' : String(unread); }
    if (el.fab && !el.panel.classList.contains('open')) {
      el.fab.classList.remove('pulse');
      /* 强制重排，保证连续提醒也能再次播放动画 */
      void el.fab.offsetWidth;
      el.fab.classList.add('pulse');
    }
  }

  /* ---------- 天数推进侦测（跨页面通用，不依赖具体按钮） ---------- */
  function watchDay() {
    setInterval(function () {
      var e = getEngine(); if (!e) return;
      var d = e.day;
      if (d == null) return;
      if (lastDay == null) { lastDay = d; return; }
      if (d !== lastDay) { lastDay = d; checkTips(d); }
    }, 900);
  }

  /* ---------- 对外 API ---------- */
  var API = {
    /* 主动推送一条提醒（四国决策、剧情事件等都可调用） */
    notify: function (text, opts) {
      var node = push('bot', text, (opts && opts.kind) || 'tip');
      var title = (opts && opts.title) || null;
      var preview = text;
      if (!title) {
        var lines = String(text == null ? '' : text).split('\n');
        var first = (lines[0] || '').trim();
        /* 多行且首行够短 → 首行当标题，其余当预览；单行就别拆了，标题用默认 */
        if (lines.length > 1 && first && first.length <= 26) { title = first; preview = lines.slice(1).join(' ').trim() || first; }
        else title = TOAST_TITLE_DEF;
      }
      notifyToast(title, preview, node);
      notifyBadge();
      tipAvatar();
      return node;
    },
    /* 顶部预览弹窗：外部模块复用同一套两级交互（面板开着会自动不弹） */
    toast: function (title, text, node) { return notifyToast(title, text, node); },
    isPanelOpen: panelOpen,
    /* 以当前局面问一句（供其他模块复用同一套降级逻辑） */
    ask: function (q) { return chat(q); },
    /* 07 在剧情里说话：记进同一条对话流（不弹角标、不打断），并作为后续提问的上下文 */
    say: function (text) {
      if (!text) return;
      storyCtx.push(String(text).slice(0, 300));
      if (storyCtx.length > 5) storyCtx.shift();
      push('bot', text, 'story');
    },
    /* 把 07 的脸放进任意容器（剧情弹窗用） */
    avatarInto: avatarInto,
    /* 剧情模块注入本章目标与完整攻略：问「这章怎么玩」时按它答（没 Key 也能给） */
    setChapterBrief: function (title, deep) {
      chapterBrief.title = title || '';
      chapterBrief.deep = deep || '';
    },
    /* 原始对话：其他模块（如四国决策）可自带 system/user，复用同一份配置与限流。
       返回 {ok:true,text} 或 {ok:false,reason} */
    raw: function (messages, opts) {
      return new Promise(function (resolve) {
        if (!hasKey() || !endpoint()) { resolve({ ok: false, reason: 'nokey' }); return; }
        if (!rateOk()) { resolve({ ok: false, reason: 'rate' }); return; }
        callCount++;
        var ctrl = new AbortController();
        var timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 45000);
        fetch(endpoint(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.apiKey },
          body: JSON.stringify({
            model: cfg.model || 'deepseek-chat',
            messages: messages,
            temperature: (opts && opts.temperature != null) ? opts.temperature : 0.7,
            max_tokens: (opts && opts.max_tokens) || 800,
            stream: false
          }),
          signal: ctrl.signal
        }).then(function (r) { return r.text().then(function (t) { return { status: r.status, txt: t }; }); })
          .then(function (res) {
            clearTimeout(timer);
            if (res.status === 401 || res.status === 403) { resolve({ ok: false, reason: 'auth' }); return; }
            if (res.status === 402) { resolve({ ok: false, reason: 'quota' }); return; }
            if (res.status >= 400) { resolve({ ok: false, reason: 'http', status: res.status }); return; }
            try {
              var j = JSON.parse(res.txt);
              var c = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
              if (c) { resolve({ ok: true, text: String(c).trim() }); return; }
            } catch (e) { /* 落到下面 */ }
            resolve({ ok: false, reason: 'parse' });
          }).catch(function () { clearTimeout(timer); resolve({ ok: false, reason: 'net' }); });
      });
    },
    /* 直接把某个问题塞进输入框并发送 */
    askUI: function (q) {
      togglePanel(true);
      if (el.input) { el.input.value = q; setTimeout(submit, 80); }
    },
    localAnswer: localAnswer,
    snapshotText: snapshotText,
    getCfg: function () { return Object.assign({}, cfg); },
    hasKey: hasKey,
    /* 窗口几何：按场合分桶记忆（正式 / 调研测试 / 答辩演示各自一套） */
    ui: function () {
      var s = uiLoad();
      return { space: uiSpace(), fab: s.fab || null, panel: s.panel || null };
    },
    /* 一键复位：清掉记忆，回到 CSS 默认（右下角 / 380×470） */
    resetUI: function () {
      try { localStorage.removeItem(uiKey()); } catch (e) {}
      uiMemo = {}; PG = null;
      ['left', 'top', 'right', 'bottom'].forEach(function (k) { if (el.fab) el.fab.style[k] = ''; });
      ['left', 'top', 'width', 'height', 'right', 'bottom', 'maxWidth', 'maxHeight'].forEach(function (k) {
        if (el.panel) el.panel.style[k] = '';
      });
      if (el.panel && el.panel.classList.contains('open')) syncPanelGeom();
    }
  };
  root.GPAssistant = API;
  root.GP_ASSISTANT = API;   /* 别名，兼容别的模块按这个名字取 */

  function boot() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
  }
  function start() {
    try { buildUI(); } catch (err) { /* UI 建不出来也不能影响主程序 */ }
    /* 剧情模块可能比本脚本先跑完：补领一次本章锦囊，保证「这章怎么玩」问得出攻略 */
    var pending = root.__GP_CHAPTER_BRIEF;
    if (pending && pending.deep) API.setChapterBrief(pending.title, pending.deep);
    watchDay();
  }
  boot();
})(typeof window !== 'undefined' ? window : globalThis);
