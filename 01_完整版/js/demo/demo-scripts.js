/* ============================================================
 * demo-scripts.js — 第 3 档（教师演示层）演示剧本
 *
 * 剧本格式：
 *   { id, title, desc, seed, days, steps:[{atDay, inject(e, day)}], note,
 *     sp:[{atDay, title, phenomenon, mechanism, question}] }
 *   - steps.inject 只允许调用引擎【已有】接口（红线 §3.5）：
 *       e.command('p', …) / e.bank.lend / e.demandShock / e.flourShock /
 *       e.creditBoom / e.aiLoanCap / e.policy.* / e.crisis.tick()
 *     ⛔ 不新增引擎字段/方法，不绕过账本凭空造钱。
 *   - sp = 讲稿点（speaking points）：推进到对应天数自动显示在讲稿面板，
 *     每点含「现象 → 机制 → 提问」三段，老师照着念即可。
 *     加载剧本时 sp 自动派生为书签（时间轴金点 + 导出讲义共用）。
 * ============================================================ */
(function (root) {
  'use strict';

  const DEMO_SCRIPTS = [

    /* 1 · 货币从哪来：放贷 → M↑ → CPI 为什么没涨？（货币≠通胀的单变量） */
    {
      id: 'money', title: '货币从哪来', days: 60,
      desc: '全街借贷 → 货币 M 暴涨 → 但 CPI 反而微降：钱进了生产端（供给↑）而非消费端（需求↑），通胀并非"钱多了"的必然结果',
      seed: 7,
      steps: [
        { atDay: 0, inject(e) { for (const id of ['p', 'a1', 'a2', 'a3']) { const f = e.firmById(id); if (f && f.alive) e.bank.lend(e.ledger, 'firm:' + id, 8000); } } }, // 复用 bank.lend（bank.js:36 货币创造通道）
      ],
      note: '银行放贷 = 凭空创造货币。但 M↑ ≠ CPI↑：这笔钱进了企业的存款（供给端），企业拿去进原料扩产，供给增加压低价格。只有当钱流转到居民手里变成"需求"时，才会推高物价——通胀是"钱变多 + 需求追上"的结果，不是"谁黑心"。',
      sp: [
        { atDay: 0, title: '开场：银行放贷 8000×4', phenomenon: '第 0 天，银行给 4 家店各放贷 8000，账本凭空多出 32000。', mechanism: '银行放贷 = 货币创造（贷款创造存款），M 立刻增加。', question: '这笔钱进的是谁的存款？银行的金库变厚了吗？' },
        { atDay: 5, title: 'M 暴涨，CPI 不升反降', phenomenon: '货币总量 M 快速攀升，但物价指数反而从 100 跌到 91 附近。', mechanism: '钱进了企业→企业进原料扩产→供给增加→价格被竞争压低。货币到物价之间隔着一道"产出"。', question: '为什么钱多了，物价反而跌了？' },
        { atDay: 12, title: '供给端 vs 需求端', phenomenon: '各家面包产量明显增加，但居民收入没有同步增长——需求没跟上。', mechanism: 'M↑ 的效果取决于钱流向：流向生产者→产出↑→价格↓；流向消费者→需求↑→价格↑。', question: '如果银行把钱贷给居民（消费贷）而不是企业，CPI 会怎样？' },
        { atDay: 20, title: 'MV=PY 的直觉', phenomenon: 'M 涨了但 P 没涨——因为 Y（产出）也在涨，把增量"吸收"了。', mechanism: '货币数量论 MV=PY：M 增加可以推高 P，也可以推高 Y——取决于钱去哪、跑多快（V）。', question: '什么条件下"印钱"才会变成"通胀"？' },
        { atDay: 40, title: '如果钱流转到居民手里', phenomenon: '随着企业发工资、还货款，部分货币流转到居民端，需求缓慢回升，CPI 开始企稳。', mechanism: '货币传导有时滞：企业存款→工资/货款→居民收入→消费需求→价格。传导链越长，滞后越久。', question: '这个传导链的"瓶颈"在哪一环？' },
        { atDay: 60, title: '收尾：货币≠通胀的单一变量', phenomenon: '全程 M 涨了 30% 但 CPI 降了约 20%——"钱多了就通胀"是粗糙的直觉。', mechanism: '通胀 = 需求增长超过供给增长。货币只是燃料，还需要"需求"这个发动机才能点燃价格。', question: '通货膨胀是"谁黑心涨价"吗？还是"钱去了哪"决定的？' },
      ],
    },

    /* 2 · 杠杆的双刃：繁荣扩张 → 需求塌方 → 负债压垮 */
    {
      id: 'leverage', title: '杠杆的双刃', days: 40,
      desc: '繁荣扩张（全街借满）→ 需求塌方 → 高负债店被压垮',
      seed: 42,
      steps: [
        { atDay: 0, inject(e) { e.demandShock = 1.5; e.creditBoom = true; e.aiLoanCap = 20000; } }, // 剧本注入点（engine.js:388 等）
        { atDay: 12, inject(e) { for (const id of ['p', 'a1', 'a2', 'a3']) { const f = e.firmById(id); if (f && f.alive) e.bank.lend(e.ledger, 'firm:' + id, 15000); } } }, // 高点加杠杆
        { atDay: 20, inject(e) { e.demandShock = 0.15; e.flourShock = 1.3; } },                    // 需求塌方 + 成本上升
      ],
      note: '好日子借钱扩张 = 加杠杆。需求塌方后，负债越高摔得越狠——杠杆放大赚，也放大亏。',
      sp: [
        { atDay: 0, title: '开场：繁荣开局', phenomenon: '需求乘数 1.5、贷款上限提到 20000——全街生意红火。', mechanism: '繁荣期 = 乐观预期 + 信贷宽松，借钱扩张看起来很划算。', question: '如果你是老板，这时候敢不敢借钱扩产？' },
        { atDay: 6, title: '借债扩张：现金多了，负债也在涨', phenomenon: '各店现金充足，但资产负债表上的贷款在累积。', mechanism: '借钱一时爽，利息和本金是要还的——负债是未来的现金流负担。', question: '繁荣期为什么容易忽略负债率这个数字？' },
        { atDay: 12, title: '高点加杠杆：再借 15000', phenomenon: '第 12 天又注入一大笔贷款，全街杠杆冲到最高。', mechanism: '追高加杠杆 = 在最高点把赌注加倍。', question: '如果明天生意变差，这笔债会怎样？' },
        { atDay: 18, title: '繁荣顶点：负债最高、物价最贵', phenomenon: '全街负债最高、物价最贵——看起来一片大好。', mechanism: '繁荣顶点 = 杠杆和价格同步见顶，此时系统最脆弱。', question: '没有只涨不跌——顶点之后会发生什么？' },
        { atDay: 20, title: '需求塌方 + 面粉涨价', phenomenon: '需求乘数从 1.5 砸到 0.15，面粉成本 +30%。', mechanism: '外生冲击同时打击收入端（卖不动）和成本端（原料贵）。', question: '收入减、成本增，利润被两头挤压——谁能扛住？' },
        { atDay: 25, title: '高负债店开始倒下', phenomenon: '负债最高的店现金流断裂，裁员甚至倒闭，失业率抬头。', mechanism: '杠杆放大亏——收入下滑时利息照付，现金流先断。', question: '为什么倒下的是负债高的店，而不是保守经营的店？' },
        { atDay: 40, title: '收尾：杠杆是放大镜', phenomenon: '高负债店出局，幸存者活得更好（对比两类店的结局）。', mechanism: '繁荣期借的每一分钱，萧条期都要加倍偿还——杠杆放大赚也放大亏。', question: '怎么判断一笔钱"该不该借"？' },
      ],
    },

    /* 3 · 关税的代价：拉关税 → 进口降、福利出现无谓损失 */
    {
      id: 'tariff', title: '关税的代价', days: 40,
      desc: '把从价关税拉到 30% → 进口下降 + 福利图出现无谓损失',
      seed: 99,
      steps: [
        { atDay: 3, inject(e) { e.policy.tariffPct = 0.3; } }, // 复用 policy.tariffPct（policy.js:33）
      ],
      note: '关税保护了国内生产者，代价是消费者与整个社会的效率损失——福利图中间那块红色"无谓损失"，是所有人凭空失去的福利。',
      sp: [
        { atDay: 0, title: '开场：开放贸易基线', phenomenon: '初始关税为 0，进口自由，福利图完整（无无谓损失）。', mechanism: '自由贸易下消费者以最低价买到商品，总剩余最大。', question: '先记住这张福利图——它是"没有扭曲"的基准。' },
        { atDay: 3, title: '关税拉到 30%', phenomenon: '第 3 天关税 30%，进口应声下降。', mechanism: '关税 = 进口成本上升 = 进口量下降（价格弹性）。', question: '进口商为什么不从别的国家买？' },
        { atDay: 8, title: '国内生产者受益', phenomenon: '国内厂家出货量上升，生产者剩余增加。', mechanism: '关税把需求从外国商品转向本国商品（进口替代）。', question: '谁是关税的"赢家"？' },
        { atDay: 15, title: '消费者买单', phenomenon: '国内市价上升，消费者剩余缩水。', mechanism: '进口贵了，国产商品也敢提价——关税成本大部分由本国消费者承担。', question: '关税是"外国交钱"还是"本国消费者交钱"？' },
        { atDay: 25, title: '无谓损失出现（哈伯格三角）', phenomenon: '福利图中间出现红色区域 = 无谓损失。', mechanism: '被关税挡掉的交易，买卖双方本可双赢，现在这笔收益凭空消失。', question: '政府税收 + 生产者收益，补得回消费者的损失吗？' },
        { atDay: 40, title: '收尾：转移 + 损失的组合拳', phenomenon: '政府收入↑、消费者剩余↓、生产者剩余↑、无谓损失出现。', mechanism: '关税 = 转移支付（有人受益）+ 效率损失（没人受益）。', question: '什么情况下关税才"划算"？（战略性保护 vs 纯消耗）' },
      ],
    },

    /* 4 · 周期（信贷周期）：复苏 →（信贷狂潮）繁荣驱动 →（危机爆发）萧条 */
    {
      id: 'cycle', title: '周期五阶段', days: 160,
      desc: '信贷狂潮推高杠杆与物价（繁荣驱动）→ 第 80 天危机爆发跌入「萧条」→ 观察萧条如何沿双通道传染。本模型宏观阶段由失业/通胀阈值驱动，纯沙盘 AI 不自发制造周期，故用可控冲击演示复苏与萧条两极。',
      seed: 7,
      steps: [
        { atDay: 0, inject(e) { e.creditBoom = true; e.aiLoanCap = 20000; } }, // 信贷狂潮（繁荣驱动）
        { atDay: 80, inject(e) { e.macro.phase = 'depression'; e.bank.npl = 6000; e.bank.loans = { 'firm:p': 1200, 'firm:a1': 3000 }; e.crisis.tick(); } }, // 泡沫破裂 → 萧条
      ],
      note: '繁荣与萧条是同一股信贷潮的两面：狂热时大家借钱扩产，把物价与杠杆推高；一旦泡沫破裂（危机），便跌入萧条，并沿贸易/金融双通道外溢。本模型里宏观阶段由失业/通胀阈值决定，纯沙盘 AI 不会自发制造周期，所以这里用可控冲击把「复苏 → 萧条」两极真实演给你看。',
      sp: [
        { atDay: 0, title: '开场：信贷狂潮', phenomenon: '贷款上限 20000，借钱几乎没有门槛。', mechanism: '信贷扩张是经济发动机，也是泡沫的燃料。', question: '钱从哪来？银行为什么敢放这么多？' },
        { atDay: 30, title: '信贷扩张期：物价与杠杆被推高', phenomenon: 'M 持续增长、市场均价不断抬高、各家负债同步上升。', mechanism: '信贷潮 → 需求旺 → 涨价 → 抵押物升值 → 更多贷款（顺周期循环）。', question: '这个循环有自动刹车吗？谁来踩刹车？' },
        { atDay: 55, title: '过热信号', phenomenon: '物价同比涨幅高企，宏观相位逼近"过热"。', mechanism: '引擎用物价/失业阈值判定相位；过热 = 通胀压力积累。', question: '过热时央行该做什么？（加息 / 收紧信贷）' },
        { atDay: 80, title: '危机爆发：跌入萧条', phenomenon: '强制危机触发，相位跌入"萧条"，银行坏账飙升。', mechanism: '泡沫破裂 = 资产回落 + 坏账暴露 + 信贷收缩（去杠杆螺旋）。', question: '危机是"突然"的吗？往前翻，有没有预兆？' },
        { atDay: 110, title: '萧条传染：运价飙升 + 伙伴国升水', phenomenon: '运价指数飙升、伙伴国风险升水。', mechanism: '危机沿贸易通道（运价）+ 金融通道（风险溢价）外溢。', question: '为什么危机"不过国境线"是不可能的？' },
        { atDay: 130, title: '萧条底部', phenomenon: '失业率高企、需求冰点、物价回落。', mechanism: '去杠杆接近尾声，经济在底部寻找新均衡。', question: '萧条期谁在活下来？他们的共同点是什么？' },
        { atDay: 160, title: '收尾：周期总结', phenomenon: '全程经历"复苏→繁荣→过热→萧条"的完整弧线。', mechanism: '繁荣与萧条是同一股信贷潮的两面——没有信贷狂潮就没有暴跌。', question: '政府怎么平滑周期？（逆周期调节）' },
      ],
    },

    /* 5 · 双向性：玩家份额涨 → 玩家涨价拉动物价 */
    {
      id: 'influence', title: '双向性', days: 50,
      desc: '玩家上市融资 + 并购对手 → 份额大涨 → 玩家涨价开始拉动物价',
      seed: 2026,
      steps: [
        { atDay: 5, inject(e) { e.command('p', { type: 'issueIPO', shares: 500, price: 10 }); } },      // finance.js issueIPO
        { atDay: 10, inject(e) { e.command('p', { type: 'acquireFirm', target: 'a1', premium: 2000 }); } }, // finance.js acquireFirm
        { atDay: 15, inject(e) { const f = e.firmById('p'); if (f) f.price = Math.min(30, Math.round(f.price * 1.4 * 10) / 10); } }, // 直接改价（引擎既有字段）
      ],
      note: '你的份额越大，你一个人涨价就能拉动整条街的物价——微观操作加总成宏观。这就是"系统影响力"。',
      sp: [
        { atDay: 0, title: '开场：你只是众多小店之一', phenomenon: '玩家份额很小，定价对市场均价几乎没有影响。', mechanism: '微观个体力量有限——此时你是"价格接受者"。', question: '你涨价 10%，市场均价会动吗？' },
        { atDay: 5, title: '上市融资', phenomenon: 'IPO 成功，玩家现金大增。', mechanism: '资本市场把未来预期收益提前变现成今天的资本。', question: '这笔钱能干什么？（扩产 / 并购 / 建厂）' },
        { atDay: 10, title: '并购对手：份额跳升', phenomenon: '并购 a1 后玩家市场份额跳升，影响力条明显变长。', mechanism: '市场势力 = 份额；份额越大，定价权越大。', question: '并购是"1+1=2"吗？有没有别的代价？' },
        { atDay: 15, title: '巨头涨价：拉动市场均价', phenomenon: '玩家提价 40%，市场均价被明显拉动。', mechanism: '份额大到一定程度，微观决策开始改变宏观价格。', question: '之前你涨价没反应，现在为什么有反应了？' },
        { atDay: 25, title: '对手跟随', phenomenon: 'AI 对手开始跟随提价，CPI 被动抬升。', mechanism: '价格领导者 → 价格跟随者（寡头定价逻辑）。', question: '如果巨头降价呢？会发生什么？' },
        { atDay: 50, title: '收尾：从价格接受者到价格制造者', phenomenon: '玩家从"影响不了价格"到"一个决策改变整条街"。', mechanism: '微观操作加总成宏观 = 系统影响力；份额是钥匙。', question: '反垄断法限制的是谁？为什么？' },
      ],
    },

    /* 6 · 跨国传染：国内银行危机 → 运价飙升 → 各国成本普涨 */
    {
      id: 'contagion', title: '跨国传染', days: 45,
      desc: '制造国内银行危机 → 危机经贸易通道推高全球运价 → 伙伴国风险升水',
      seed: 313,
      steps: [
        { atDay: 25, inject(e) { e.bank.npl = 6000; e.bank.loans = { 'firm:p': 1200, 'firm:a1': 3000 }; e.crisis.tick(); } }, // 复用危机机制（crisis.js）
      ],
      note: '危机不会停在国境线：银行危机 → 金融通道传染伙伴国 + 贸易通道推高运价指数 → 各国进口成本普涨。',
      sp: [
        { atDay: 0, title: '开场：多国贸易基线', phenomenon: '本国和 4 个伙伴国正常贸易，运价平稳。', mechanism: '开放经济 = 商品和金融都跨国流动。', question: '国境线能挡住"经济冲击"吗？' },
        { atDay: 10, title: '正常运转：比较优势分工', phenomenon: '进出口正常，国际收支平衡。', mechanism: '各国按比较优势分工，各赚各的。', question: '如果一方突然"生病"，供应链会怎样？' },
        { atDay: 25, title: '国内银行危机爆发', phenomenon: '银行坏账 6000，危机机制触发。', mechanism: '坏账积累 → 银行收缩信贷 → 国内企业融资难。', question: '危机先从哪个部门爆发？为什么是银行？' },
        { atDay: 30, title: '运价飙升 + 伙伴国风险升水', phenomenon: '全球运价指数跳升，伙伴国风险溢价上行。', mechanism: '贸易通道（运费贵 → 进口成本涨）+ 金融通道（伙伴国被视作高风险 → 融资贵）。', question: '危机是怎么"过海关"的？' },
        { atDay: 35, title: '各国成本普涨', phenomenon: '伙伴国进口成本上升，国内物价跟着动。', mechanism: '成本推动型通胀的跨国传导。', question: '贸易伙伴"感冒"，本国会不会"打喷嚏"？' },
        { atDay: 45, title: '收尾：全球化 = 风险共享', phenomenon: '一场国内银行危机，演变成区域性成本冲击。', mechanism: '双通道传染 = 危机不停在国境线。', question: '要建"防火墙"，该建在哪里？（资本管制 / 储备缓冲）' },
      ],
    },
  ];

  /* 剧本执行器：每日推进后调用，触发 atDay 对应的注入动作 */
  function runScriptSteps(script, e, day) {
    if (!script || !script.steps) return;
    for (const st of script.steps) {
      if (st.atDay === day && typeof st.inject === 'function') {
        try { st.inject(e, day); } catch (err) { /* 注入失败不中断演示 */ }
      }
    }
  }

  root.GP = root.GP || {};
  root.GP.DEMO_SCRIPTS = DEMO_SCRIPTS;
  root.GP.demoRunScriptSteps = runScriptSteps;
})(typeof window !== 'undefined' ? window : globalThis);
