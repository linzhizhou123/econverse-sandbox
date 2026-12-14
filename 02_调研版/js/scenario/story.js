/* ============================================================
 * story.js — 体验版七章剧本（章节管理器 + 剧本注入器 + 剧本保护）
 *
 * 设计依据《Econverse全球经济模拟沙盘-体验版设计.md》：
 *  - 每章固定结构：你做一件小事 → 系统发生一件事 → 看见曲线变化 →「你发现了」卡片
 *  - 渐进披露：每章只亮 2-3 个新控件（ui 数组 = 解锁的界面块 id）
 *  - 剧本保护：现金见底政府纾困，不会真死
 *  - 本文件纯逻辑无 DOM：浏览器与 Node 无头测试共用（架构纪律同 engine）
 *
 * 章节剧本通过引擎的注入点起作用（不绕过账本）：
 *  demandShock / flourShock / tradeEnabled / creditBoom / aiLoanCap / aiPriceHack
 * ============================================================ */
(function (root) {
  'use strict';

  /* ---------- 工具 ---------- */
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const fmt = (n) => Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
  /* 已尝试值列表（按尝试先后，最多显示最近 6 个）——让玩家看见系统"记下了" */
  const fmtTried = (set) => {
    const arr = [...set];
    if (!arr.length) return '—';
    return (arr.length > 6 ? '…' : '') + arr.slice(-6).join('、');
  };

  /* ---------- 七章 + 尾声定义 ---------- */
  const CHAPTERS = [

    /* ── 第 1 章 ─────────────────────────────────────── */
    {
      id: 1, key: 'ch1', title: '第 1 章 · 开一家面包店', time: '约 10 分钟',
      intro: {
        title: '欢迎来到面包街',
        html: `🎬 你盘下一家面包店，账上 5000 块。<br>
               这条街上，<b>有人卖 8 块排队、有人卖 13 块没人理</b>——为什么？<br><br>
               ❓ 这一章只搞明白一件事：<b>「为什么卖便宜反而可能亏？」</b><br>
               🎯 顺手拿下第一个挑战：<b>6 天赚到 250 块利润</b>。<br><br>
               每天就两个动作：买面粉、定价格。第 3 天会出个意外——到时候你自己会撞上答案。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statBread', 'opPrice', 'opFlour'],
      setup(st) {
        const e = st.e;
        e.tradeEnabled = false;      // 前几章还没有"外国"这个概念
        e.demandShock = 0.12;        // 你的小街区，客人不多
        e.flourShock = 1;
        e.creditBoom = false;
        for (const id of ['a1', 'a2', 'a3']) e.firmById(id).alive = false; // 街上暂时只有你一家
      },
      script(st) {
        const e = st.e;
        // 第 3 天粮商涨价：面粉价约翻倍，成本从 ~8 涨到 ~11，
        // 逼玩家跟着调价——本章"成本涨了不涨价就亏"必须亲身经历，否则一键通关
        if (st.chDay === 3) {
          e.flourShock = 2.0;
          st.pushCard({
            kind: 'event',
            title: '面粉涨价了',
            html: `粮商突然宣布：面粉价从约 3 块涨到约 6 块。<br>
                   你的每个面包成本 = 面粉价 + 5（工资摊到每个面包）。<br>
                   明天起成本会涨到 <b>约 11 块，超过你 10 块的定价</b>——<br>
                   不跟着涨价，每卖一个就亏一个。<br><br>
                   <b>去把定价调高，至少盖过成本。</b>`,
          });
        }
        // 第 3 天面粉涨价时，07 吐槽式反应（与原有 event 卡并存，不替换）
        if (st.chDay === 3 && !st._m07c1) {
          st._m07c1 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：成本咬你了',
            html: `🤖 07：看，粮商一抬价，你每个面包成本从 ~8 跳到 ~11。定价还停在 10？那每卖一个就亏一块——<b>这就是现实里小店最怕的「上游卡脖子」</b>。快把价拉到 11 以上，盖过去。`,
          });
        }
      },
      goal: {
        text: '经营满 6 天，累计利润达到 250',
        status(st) {
          return [
            ['累计利润', fmt(st.profitSum) + ' / 250', st.profitSum >= 250],
            ['经营天数', st.chDay + ' / 6', st.chDay >= 6],
          ];
        },
        check(st) { return st.chDay >= 6 && st.profitSum >= 250; },
      },
      tip: '定价高于成本才赚，面粉见底要补货。', tipDeep: '算一笔账：3 个工人每天烤 36 个面包。每个面包的成本 = 面粉价 + 60÷12（工资摊到每个面包）。定价高于成本才有得赚。面粉价每天在变，成本涨了不涨价就开始亏。⚠ 面粉是消耗品，库存用光了必须点「买面粉」补货——否则烤不出面包，一天只有工资支出（利润变负）。',
      discovery: {
        title: '你发现了 · 利润从哪来',
        html: `<b>卖价高于成本才赚钱；成本涨了不涨价就亏。</b><br>
               每个面包的成本 = 面粉价 + 5（工资摊到每个面包）。<br>
               你刚才经历了面粉涨价：成本一涨，不跟着调价，利润立刻变负。<br>
               这就是做生意最底下的那条线：<b>收入 − 成本 = 利润</b>。<br><br>
               <span style="opacity:.6">预告：为什么价定太高客人会跑？下一章见。</span>`,
        deep: `延伸：现实里面包店最大的成本往往不是面粉，而是房租和人工这类"固定成本"——
              它不随你卖多少变化。所以哪怕客流量不够、亏本甩卖，也比关门歇业划算，
              这叫"止损经营"。疫情期餐厅改卖外卖就是这个逻辑。`,
      },
    },

    /* ── 第 2 章 ─────────────────────────────────────── */
    {
      id: 2, key: 'ch2', title: '第 2 章 · 定价的学问', time: '约 8 分钟',
      intro: {
        title: '价格是一门学问',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：老王和你卖一样的面包。他定 8 块，队伍排到街角；你定 13 块，半天没开张。可奇怪的是——<b>老王偶尔也敢卖 15 块，而且那几天他赚得比你多</b>。定价到底是门什么学问？<br><br>
               ❓ 第二幕 · 疑问<br>
               这一章去试出来：<b>「价格是不是越高越好？」</b>。线索：左侧新解锁的<b>「价格 vs 销量」点状图</b>会每天多一个点。进度：试过 ≥4 个价格 / 累计利润 500 / 经营 8 天。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               大胆试价：往高试（12、14、16…）直到销量明显塌方，再往回收。每换一次价，看绿点怎么挪。<br><br>
               💡 第四幕 · 顿悟预告<br>
               那串绿点连起来，就是经济学家说的「需求曲线」——客人用脚投票的样子。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statBread', 'opPrice', 'opFlour', 'panelDemand'],
      setup(st) { st.e.flourShock = 1; /* 面粉恢复正常（第 1 章的涨价潮结束） */ },
      script(st) {
        // 试过 4 个不同价格时，07 鼓掌
        if (st.pricesTried.size >= 4 && !st._m07c2) {
          st._m07c2 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：漂亮，你把曲线画出来了',
            html: `🤖 07：4 个价格、4 个点——那条向下斜的绿线就是你亲手画的「需求曲线」。<b>现实里苹果定 5999 还是 7999，也是在找这条线最赚的那个点。</b>继续把利润凑到 500。`,
          });
        }
      },
      goal: {
        text: '试过至少 4 个不同价格，经营满 8 天，累计利润 500',
        status(st) {
          return [
            ['试过的价格', fmtTried(st.pricesTried) + ' · ' + st.pricesTried.size + '/4', st.pricesTried.size >= 4],
            ['累计利润', fmt(st.profitSum) + ' / 500', st.profitSum >= 500],
            ['经营天数', st.chDay + ' / 8', st.chDay >= 8],
          ];
        },
        check(st) { return st.pricesTried.size >= 4 && st.profitSum >= 500 && st.chDay >= 8; },
      },
      tip: '往高了试价，看销量什么时候崩。', tipDeep: '大胆试价：往高试（12、14、16…）直到销量明显下滑，再往回收。图上那条绿色需求曲线，就是街坊们"用脚投票"的样子。',
      discovery: {
        title: '你发现了 · 价格不是越高越好',
        html: `<b>价格不是越高越好——客人会用脚投票。</b><br>
               每个价格对应一个卖出量，中间存在一个"最赚的点"。<br>
               你刚才画出来的那串点，经济学家叫它<b>需求曲线</b>。`,
        deep: `延伸：为什么降价能多卖？因为每个人的"觉得值"不一样：
              有人觉得这面包值 15 块，有人只肯出 8 块。价格定高，只留住前面那种人；
              定低，两种人都留下但每人赚得少。总利润在两者之间取最大——
              这就是定价的本质：在"割得深"和"割得广"之间找平衡。`,
      },
    },

    /* ── 第 3 章 ─────────────────────────────────────── */
    {
      id: 3, key: 'ch3', title: '第 3 章 · 招人干活', time: '约 8 分钟',
      intro: {
        title: '人手不够了',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：生意稳了，但 3 个工人每天只烤 36 个，客人常空手走。你心想：多雇人不就完了？——<b>可现实里老板最怕的，恰恰是「人招多了卖不掉，工资照发」</b>。这一章让你亲手踩这个坑。<br><br>
               ❓ 第二幕 · 疑问<br>
               搞明白：<b>「为什么第 6 个工人可能一个面包都多卖不了？」</b>。还有，房东开始收租了（每天固定 100，跟雇几个人无关）。进度：试 ≥3 种用工规模 / 累计利润 350 / 经营 10 天。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               左侧解锁<b>「用工」</b>。注意：招聘隔天到岗、裁员要遣散费。先把价定在能卖完的水平（~11），再逐个加人，盯「今日销量」和「面包库存」——库存开始堆，就说明人加过头了。<br><br>
               💡 第四幕 · 顿悟预告<br>
               你会撞上「边际报酬递减」：追加的每一份投入，增量越来越小，直到再投就亏。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'panelDemand'],
      setup(st) {
        st.e.demandShock = 0.14; /* 需求≈50，让 4→5 个工人这段就出现"加人卖不掉"的递减 */
        st.e.fixedCostEnabled = true; /* 引入房租：每天固定开销 100，与人数无关 */
        st.log('房东开始收租了：每天固定开销 100（房租+水电），和雇多少人无关。');
      },
      script(st) {
        // 检测到面包库存堆积（卖不掉），07 提示递减
        if (st.chDay >= 4 && !st._m07c3) {
          const s = st.e.snapshot();
          if (s.firms[0].bread >= 20) {
            st._m07c3 = true;
            st.pushCard({
              kind: 'event',
              title: '🤖 07：面包堆货架上了',
              html: `🤖 07：看见没？烤出来卖不掉，工人工资一分不少。<b>这跟现实里公司盲目扩招一个样——人多了开不了源，纯纯的成本。</b>试试裁掉一两个，利润反而好看。`,
            });
          }
        }
      },
      goal: {
        text: '试过至少 3 种用工规模，经营满 10 天，累计利润 350',
        status(st) {
          return [
            ['试过的规模', fmtTried(st.workersTried) + ' · ' + st.workersTried.size + '/3', st.workersTried.size >= 3],
            ['累计利润', fmt(st.profitSum) + ' / 350', st.profitSum >= 350],
            ['经营天数', st.chDay + ' / 10', st.chDay >= 10],
          ];
        },
        check(st) { return st.workersTried.size >= 3 && st.profitSum >= 350 && st.chDay >= 10; },
      },
      tip: '一个个加人，看面包什么时候积压。', tipDeep: '先别把价格定太高（建议 11 左右，能把货卖完的水平），再逐个加人。盯着「今日销量」和「面包库存」：第 4 个工人多卖几个？第 5 个呢？等面包库存开始堆积（烤出来卖不掉），就说明人加过头了——多雇的人在白拿工资。',
      discovery: {
        title: '你发现了 · 多不一定好',
        html: `<b>东西不是越多越好：追加的投入，效果会递减。</b><br>
               第 4 个工人可能每天多卖十几个面包，第 6 个却一个都多卖不了
               ——因为客人已经买够了，多烤的只能堆在货架上，工资却一分不少。<br>
               任何生意都有一个"刚刚好"的规模。`,
        deep: `延伸：经济学家叫它"边际报酬递减"。它几乎是普适的：
              农田施肥、工厂加机器、公司加人，追加的每一份投入带来的增量都会越来越小，
              直到"再投就亏"。反过来，技术进步能把整条曲线抬高——
              同样的人手，用好设备能多烤一倍面包。`,
      },
    },

    /* ── 第 4 章 ─────────────────────────────────────── */
    {
      id: 4, key: 'ch4', title: '第 4 章 · 对手来了', time: '约 10 分钟',
      intro: {
        title: '街对面开了家新店',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：街对面开了家「对面烘焙坊」，定价比你低，客人开始跑。但有个乐子：<b>那老板爱犯困，隔几天偷懒涨价一两天</b>——那就是你抢客人的窗口。竞争，从来不是纯坏事。<br><br>
               ❓ 第二幕 · 疑问<br>
               体会一下：<b>「为什么街上不止一家店时，谁都不敢乱涨价？」</b>。进度：10 天里 ≥4 天份额压过对手 / 累计利润 600。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               盯左侧<b>「对手情报」</b>卡：它比你低就降到它下面一点点；它犯困涨价那天，你不动就是最便宜的。降价的底线是别让利润转负。<br><br>
               💡 第四幕 · 顿悟预告<br>
               你和对手互相压价，最后便宜的是顾客——这解释了为什么「垄断」才危险。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'panelDemand', 'panelRival', 'panelChain'],
      setup(st) {
        const e = st.e;
        e.demandShock = 0.35; // 街区热闹起来了，客人变多
        // 房租是第 3 章的固定成本教学点；后续章节（竞争/杠杆/危机）按"无房租"的基线平衡
        // （早期可通关版本即无房租，持久房租会让薄利的面包店在 ch4+ 必亏、卡死教学）。
        e.fixedCostEnabled = false;
        const a1 = e.firmById('a1');
        a1.alive = true; a1.workers = 3; a1.resetFlour(60); a1.price = 9;
        a1.unpaidDays = 0; a1.salesHist = []; a1.bread = 0;
        st.log(`街对面开张了：「对面烘焙坊」，定价比你低！`);
      },
      script(st) {
        // 对手犯困：每 6 天里第 4 天偷懒涨价（下一日生效），第 5 天恢复由 AI 决策自然回落
        const e = st.e;
        if (st.chDay % 6 === 4) {
          const a1 = e.firmById('a1');
          if (a1.alive) {
            e.aiPriceHack.a1 = Math.round(a1.price * 1.18 * 10) / 10;
            st.log('对面老板今天犯了困，涨价偷懒中——趁机抢客人！');
          }
        }
        // 通关后弹「预测题」引导玩家思考策略（kind:'guide'，kicker 显示「卡关提示」，可接受）
        if (st.goalDone && !st._m07c4choice) {
          st._m07c4choice = true;
          st.pushCard({
            kind: 'guide',
            title: '🤖 07：你用的是哪套打法？',
            html: `🤖 07：回顾一下——你是靠<b>「长期薄利耗死对手」</b>，还是<b>「盯它犯困窗口偷袭」</b>？现实中可口可乐和百事就是这么互啄了 100 年。<br>下一章你要面对真正的「扩张诱惑」，记住这一章学到的：竞争是顾客的朋友。`,
          });
        }
      },
      goal: {
        text: '经营满 10 天，至少 4 天份额压过对手，累计利润 600',
        status(st) {
          return [
            ['压过对手天数', st.shareDays + ' / 4', st.shareDays >= 4],
            ['累计利润', fmt(st.profitSum) + ' / 600', st.profitSum >= 600],
            ['经营天数', st.chDay + ' / 10', st.chDay >= 10],
          ];
        },
        check(st) { return st.chDay >= 10 && st.shareDays >= 4 && st.profitSum >= 600; },
      },
      tip: '对手降价你就压它一点点。', tipDeep: '盯着对手卡上的价格：它比你低就降到它下面一点点；它犯困涨价那天，你不用动就是最便宜的。降价抢份额时留意利润别转负。',
      discovery: {
        title: '你发现了 · 竞争的礼物',
        html: `<b>竞争让价格越来越接近成本，最后便宜的是顾客。</b><br>
               你和对手互相压价，谁也不敢定高价——高价等于把客人拱手让人。<br>
               只要街上不止一家店，"黑心高价"就长不了。`,
        deep: `延伸：这解释了为什么垄断危险：当街上只剩一家店，它定价就不再看对手脸色，
              只看客人最多肯掏多少。反垄断法、市场准入开放，本质都是在保证"街上永远不止一家店"。`,
      },
    },

    /* ── 第 5 章 ─────────────────────────────────────── */
    {
      id: 5, key: 'ch5', title: '第 5 章 · 借钱开分店', time: '约 10 分钟',
      intro: {
        title: '机会来了，也带着风险',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：街区突然火了，客人排到街尾，对面几家抢先开了分店。你也想扩，但开一家要 8000，兜里不够。<b>银行这时候出现了——点一下钱就到账，但每天利息照付，不管你赚不赚。</b>这是诱惑，也是陷阱。<br><br>
               ❓ 第二幕 · 疑问<br>
               这一章由<b>你决定开不开分店</b>。去亲身感受：<b>「借来的钱，为什么好日子是摇钱树、坏日子是吞金兽？」</b>。进度：活过 10 天 / 累计利润 1200。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               左侧解锁<b>「银行」</b>。前 3 天是好日子（客人多），大胆开分店+多雇人+备足面粉抢；第 5 天起会有一波「坏日子」（客人跌到一成、面粉还涨价）——靠账上现金硬扛，扛过后面还有好日子回血。<br><br>
               💡 第四幕 · 顿悟预告<br>
               杠杆放大赚也放大亏。2020 年多少酒店和航司，就栽在「把好日子当永远」。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'panelBranch', 'panelDemand', 'panelRival', 'panelLoan'],
      setup(st) {
        const e = st.e;
        e.demandShock = 0.7; // 市场需求大涨：扩张的黄金窗口
        // 对手抢先开分店（背景设定：竞争白热化）
        for (const id of ['a1', 'a2', 'a3']) {
          const f = e.firmById(id);
          if (f.alive) { f.stores = 2; f.storesBuilding = 0; }
        }
        st.log('银行开业：借贷通道开放。街对面几家店都开分店了，需求大涨。');
      },
      script(st) {
        const e = st.e;
        if (st.chDay === 4) {
          st.log('街上的客人好像变少了，有种不祥的预感……');
        }
        if (st.chDay === 5) {
          e.demandShock = 0.1;  // 坏日子：街上冷清（需求跌到一成）
          e.flourShock = 1.3;   // 成本上升：面粉涨价 30%
          st.pushCard({
            kind: 'event',
            title: '坏日子来了',
            html: `连续 2 天，街上冷冷清清，销量跌到一成，面粉还跟着涨价。<br>
                   但注意：<b>房租照收、工资照付、利息一分不少</b>。<br>
                   如果你开了分店，分店的营业额也几乎归零，但房租一分不少——<b>好日子它是摇钱树，坏日子它变成吞金兽。</b><br>
                   这就是杠杆的性格：放大赚，也放大亏。`,
          });
        }
        if (st.chDay === 7) {
          e.demandShock = 0.7; // 恢复
          e.flourShock = 1;
          st.log('街上人气恢复了。');
        }
        if (st.chDay === 5 && !st._m07c5) {
          st._m07c5 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：别慌，这正是杠杆课',
            html: `🤖 07：收入腰斩，但分店房租、利息、工资一分不少——<b>亏得比不开分店还狠，对吧？这不等于你做错了</b>。现实里加杠杆的企业，坏日子就是这样被拖垮的。扛过去，你想看它怎么崩都行。`,
          });
        }
      },
      goal: {
        text: '活过 10 天，累计利润达到 1200',
        status(st) {
          const me = st.e.firms[0];
          return [
            ['累计利润', fmt(st.profitSum) + ' / 1200', st.profitSum >= 1200],
            ['经营天数', st.chDay + ' / 10', st.chDay >= 10],
            ['状态', me.alive ? '经营中 ✓' : '已倒闭 ✗', me.alive],
          ];
        },
        check(st) { return st.profitSum >= 1200 && st.chDay >= 10 && st.e.firms[0].alive; },
      },
      tip: '借钱开分店，扛过 3 天坏日子。', tipDeep: '开分店要 8000，兜里不够就找银行借。分店营业后每天带来额外客流（好日子多、坏日子少），但房租 120 照付。算好账：先开分店+多雇人+备足面粉抢前 3 天好日子，坏日子靠账上现金硬扛，扛过 3 天坏日子后面还有 5 天好日子回血。',
      discovery: {
        title: '你发现了 · 杠杆的双刃',
        html: `<b>借来的钱是放大器：放大赚，也放大亏。</b><br>
               开分店让你好日子比昨天赚得多；可坏日子一来，收入腰斩，<b>分店房租和利息却一分不少</b>。<br>
               借款本身没有对错，错的是"把好日子当成永远"。`,
        deep: `延伸：企业借钱扩张叫"加杠杆"。杠杆率 = 借来的钱 ÷ 自己的钱。
              酒店行业杠杆率常到 70%——疫情一来收入归零、贷款照还，这就是为什么
              那么多酒店和航司在 2020 年撑不过半年。`,
      },
    },

    /* ── 第 6 章 ★ 全体验版最重要的一章 ─────────────── */
    {
      id: 6, key: 'ch6', title: '第 6 章 · 好生意与涨价潮', time: '约 12 分钟',
      intro: {
        title: '整个街区都在发烧',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：整个街区发烧了——客人排队、新店复业、人人贷款扩产。你什么「错事」都不用做，正常经营就好。<b>但有个东西会悄悄爬上去，所有人都在假装没看见。</b><br><br>
               ❓ 第二幕 · 疑问<br>
               盯中间的<b>「物价水平」</b>曲线，去搞懂：<b>「没人突然变黑心，为啥全街物价一起涨？」</b>。进度：撑 12 天保持盈利 + 物价比开局涨 18% 以上。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               面粉在偷偷涨，你的成本也在涨——记得跟着调价，别让成本吃掉利润。左边「负债」「货币 M」也在变，都是同一件事的侧面。<br><br>
               💡 第四幕 · 顿悟预告<br>
               第 6 天我会跳出来问你「注意到了吗」；章末给你完整答案：这不是黑心，是所有人一起借钱花钱，把价格「买」上去。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'panelDemand', 'panelRival',
           'panelLoan', 'panelPriceIndex'],
      setup(st) {
        const e = st.e;
        e.demandShock = 0.9;
        e.creditBoom = true;         // 信贷繁荣：所有店都在借钱
        e.aiLoanCap = 15000;
        for (const id of ['a2', 'a3']) {
          const f = e.firmById(id);
          f.alive = true; f.workers = 3; f.resetFlour(60); f.price = 10;
          f.unpaidDays = 0; f.salesHist = []; f.bread = 0;
        }
        st.log('街区繁荣：新开了两家店，人人都在贷款扩产。');
      },
      script(st) {
        const e = st.e;
        // 繁荣渐强 + 面粉悄悄涨价（成本推着物价走）
        e.demandShock = Math.min(1.6, 0.9 + st.chDay * 0.08);
        e.flourShock = 1 + Math.min(0.8, st.chDay * 0.07);
        if (st.chDay === 6) {
          st.pushCard({
            kind: 'event',
            title: '🤖 07：你注意到了吗',
            html: `面粉悄悄涨了、面包也卖得更贵了——<b>所有店都在涨价</b>。<br>
                   没有哪个老板突然变黑心，但物价就是涨了。<br>
                   为什么？记住这个疑问，本章结束时会给你完整答案。`,
          });
        }
      },
      goal: {
        text: '经营满 12 天，物价水平涨 18% 以上，且保持累计盈利',
        status(st) {
          const rise = st.chPI0 > 0 ? (st.e.snapshot().market.priceIndex / st.chPI0 - 1) * 100 : 0;
          return [
            ['物价涨幅', '+' + rise.toFixed(1) + '% / 18%', rise >= 18],
            ['累计利润', fmt(st.profitSum), st.profitSum > 0],
            ['经营天数', st.chDay + ' / 12', st.chDay >= 12],
          ];
        },
        check(st) {
          const s = st.e.snapshot();
          return st.chPI0 > 0 && s.market.priceIndex >= st.chPI0 * 1.18 &&
                 st.chDay >= 12 && st.profitSum > 0;
        },
      },
      tip: '成本涨了就跟着涨价，别让利润被吃掉。', tipDeep: '面粉在涨价，你的成本也在涨——记得跟着调价（盯住自己的利润别被成本吃掉）。左边「负债」和「货币 M」也在悄悄变化，都是同一件事的不同侧面。',
      discovery: {
        title: '你发现了 · 涨价潮的真相',
        html: `<b>物价上涨不是哪个老板黑心，是所有人一起借钱花钱，把价格"买"上去的。</b><br>
               事情是这样滚起来的：<br>
               大家贷款 → 街上钱变多 → 抢着雇工人、抢着买面粉 →
               工资面粉涨价 → 面包成本涨 → 谁都不想亏本 → 一起涨价。<br>
               每一步都合理，合起来就是<b>通货膨胀</b>。`,
        deep: `延伸：钱本身没有价值，它是"买东西的资格"。当街上的钱变多而东西没变多，
              每块钱能换到的东西就变少——物价上涨其实是"钱在变毛"。
              历史上最极端的例子：1923 年德国通胀，钞票按斤称着卖，
              有人直接拿钞票烧炉子——因为烧钞票比买柴火便宜。<br><br>🤖 07：1923 年德国人烧钞票取暖，因为烧它比买柴火便宜——钱变毛了，就是这么直白。`,
        replay: true, // 附加"刚才发生了什么"时间线
      },
    },

    /* ── 第 7 章 ─────────────────────────────────────── */
    {
      id: 7, key: 'ch7', title: '第 7 章 · 泡沫破裂', time: '约 12 分钟',
      intro: {
        title: '冬天来了',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：一夜转冷，街上没人了。但贷款、工资、利息——一分不少。传言：有店还不上钱，银行慌了，开始抽贷催收。<b>你会被推到悬崖边：甩卖求现，还是卖资产还债？</b><br><br>
               ❓ 第二幕 · 疑问<br>
               活下来，并看明白：<b>「为什么上一章的繁荣，必然引出这一章的萧条？」</b>（新手村保护仍生效，最坏也会被拉起来）。进度：活过 15 天。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               降价甩卖换现金、裁多余工人、有余钱就还贷减负。看「货币 M」曲线：贷款被还/坏账核销时，钱在凭空消失——这是上一章的镜像。<br><br>
               💡 第四幕 · 顿悟预告<br>
               繁荣与萧条是同一台机器的两面。2008 年金融危机，就是这套剧本的现实版。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'panelDemand', 'panelRival',
           'panelLoan', 'panelPriceIndex', 'panelM', 'panelMacro'],
      setup(st) {
        const e = st.e;
        e.demandShock = 0.4;    // 需求塌方
        e.flourShock = 1.2;     // 成本还降不下来
        e.creditBoom = false;
        st.log('冬天来了：街上没人，但贷款和工资一分不少。');
      },
      script(st) {
        const e = st.e;
        if (st.chDay === 2) {
          // 银行恐慌性抽贷：对面店被要求立即还清贷款 → 现金流断裂（真实机制，走账本）
          const a1 = e.firmById('a1');
          const loan = e.bank.loans['firm:a1'] || 0;
          if (a1.alive && loan > 0) {
            let done = 0;
            // 账本拒绝透支：分批小额抽，直到还清或账上见底
            while ((e.bank.loans['firm:a1'] || 0) > 0 && e.ledger.balance('firm:a1') > 200) {
              const r = e.bank.repay(e.ledger, 'firm:a1', Math.min(e.bank.loans['firm:a1'], 2000));
              if (r <= 0) break;
              done += r;
            }
            st.pushCard({
              kind: 'event',
              title: '银行抽贷了',
              html: `银行突然恐慌，要求<b>对面烘焙坊立即还清全部贷款 ${fmt(loan)}</b>。<br>
                     它账上的钱被抽走 ${fmt(done)}，几乎见了底。<br>
                     接下来几天，它会发不出工资……<br>
                     <b>债务不会因为冬天而打折。</b>`,
            });
            st.log(`银行抽贷：对面店被迫还款 ${fmt(done)}。`);
          } else {
            st.log('银行收紧放贷。');
          }
          // 全面收紧放贷（危机信号）：稳健检测，直接以"放贷上限下调"为准，
          // 不依赖 bank.mood（经济更健康时银行情绪未必翻脸，但抽贷动作本身已发生）。
          e.aiLoanCap = 5000;
          st.sawBankTighten = true;
        }
        // 记录危机解剖素材
        if (e.bank.mood !== 'normal' && !st.sawBankTighten) {
          st.sawBankTighten = true;
          st.log(`银行情绪转为「${{ cautious: '谨慎', panic: '恐慌' }[e.bank.mood] || e.bank.mood}」，开始催收所有人。`);
        }
        for (const ev of e.events) {
          if (ev.day === e.day && ev.msg && ev.msg.includes('破产') && !st.sawBankruptcy) {
            st.sawBankruptcy = true;
            st.log('街上有店倒闭了——危机进入互相传染阶段。');
          }
        }
        if (st.chDay === 2 && !st._m07c7) {
          st._m07c7 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：债务不会因为冬天打折',
            html: `🤖 07：银行抽贷，对面店账上被抽走一大笔。记住这句话：<b>「债务不会因为冬天而打折。」</b>现实里雷曼兄弟就是这么倒的——不是生意没了，是债主先跑了。`,
          });
        }
      },
      goal: {
        text: '在寒冬里活过 15 天',
        status(st) {
          return [
            ['存活天数', st.chDay + ' / 15', st.chDay >= 15],
            ['状态', st.e.firms[0].alive ? '经营中 ✓' : '已倒闭 ✗', st.e.firms[0].alive],
          ];
        },
        check(st) { return st.chDay >= 15 && st.e.firms[0].alive; },
      },
      tip: '甩卖、裁员、还贷 —— 先活下来。', tipDeep: '降价甩卖换现金、裁掉多余的工人、账上有余钱就还贷减负。看「货币总量 M」曲线：贷款被还掉/坏账核销时，钱在凭空消失——这就是上一章的镜像。',
      discovery: {
        title: '你发现了 · 繁荣与萧条是同一件事',
        html: `<b>上一章的繁荣和这一章的萧条，是同一件事的两面。</b><br>
               繁荣期大家一起借钱 → 物价涨、产能过剩；<br>
               转冷后收入不够还债 → 甩卖、倒闭、银行抽贷 → 更冷。<br>
               借得越多，摔得越狠——这叫<b>信贷周期</b>。<br>
               危机不是突然来的，是一步步自己滚出来的。`,
        deep: `延伸：2008 年全球金融危机就是这套剧本的现实版：
              低利率 → 人人借钱买房 → 房价上涨 → 更多人借钱……
              房价一跌，链条反着转一遍。经济学家明斯基说：
              "稳定本身制造不稳定"——好日子越长，大家胆子越大，
              离悬崖就越近。`,
        replay: true, // 危机解剖时间线
      },
    },

    /* ── 第 8 章 · 打通上游（产业链） ─────────────────────── */
    {
      id: 8, key: 'ch8', title: '第 8 章 · 打通上游', time: '约 5 分钟',
      intro: {
        title: '面粉又贵了',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：粮商又抬价，面粉一路走高，你的成本被拽着跑。<b>你有两个选择：继续看粮商脸色，或者——把磨坊建起来，自己磨。</b>苹果自研芯片、星巴克自建咖啡豆供应链，都是同一个念头。<br><br>
               ❓ 第二幕 · 疑问<br>
               亲手验证：<b>「把供应链关键环节握在手里，成本是不是就自己说了算？」</b>。进度：建磨坊 + 自磨累计 ≥100 + 自产成本连续 3 天低于外购。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               第 3 天粮商会再抬价 60% 逼你建磨坊。去<b>「产业链」</b>面板点「建磨坊 ¥3000」，再用「自磨面粉 +20」替代外购。对照面板上「面粉·外购 vs 面粉·自产」两个数字。<br><br>
               💡 第四幕 · 顿悟预告<br>
               这叫「纵向一体化」——上游在手里，定价权就抢回来了。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'panelDemand', 'panelRival',
           'panelLoan', 'panelChain'],   // 注意：比 ch7 多 panelChain
      setup(st) {
        const e = st.e;
        e.tradeEnabled = false;        // 还没出海
        e.demandShock = 0.5;           // 平稳生意
        e.flourShock = 1.0;
      },
      script(st) {
        const e = st.e;
        if (st.chDay === 3) {
          e.flourShock = 1.6;          // 第 3 天粮商抬价 60%，逼玩家建磨坊
          st.pushCard({
            kind: 'event', title: '粮商又抬价了',
            html: `面粉价一下涨了 60%。<br>
                   你抬头看了看旁边空着的铺子——<b>与其被粮商牵着走，不如自己磨</b>。<br>
                   去「产业链」面板点「建磨坊 ¥3000」。建好后回来点「自磨面粉 +20」试试。`,
          });
        }
        // 追踪自产成本 < 外购成本 的连续天数（快照 chain 段：flourSelf 自产 / flourMarket 外购）
        const s = e.snapshot();
        const selfCost = (s.chain && s.chain.flourSelf != null) ? s.chain.flourSelf : Infinity;
        const extCost = (s.chain && s.chain.flourMarket != null) ? s.chain.flourMarket : s.market.flourPrice;
        if (e.firmById('p').facilities && e.firmById('p').facilities.mill && selfCost < extCost * 0.98) {
          st.cheaperDays++;
        } else if (st.chDay > 0) {
          st.cheaperDays = 0;
        }
        if (st.millBuilt && !st._m07c8) {
          st._m07c8 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：成本的主导权，回来了',
            html: `🤖 07：磨坊一转，自产成本比外购低，还不再随市价抖。<b>现实中这一步叫「后向一体化」——你刚做了一次 Mini 版苹果。</b>继续把自磨量堆到 100。`,
          });
        }
      },
      goal: {
        text: '建起磨坊，自磨面粉累计 ≥ 100，且自产成本低于外购连续 3 天',
        status(st) {
          const s = st.e.snapshot();
          const selfCost = (s.chain && s.chain.flourSelf != null) ? s.chain.flourSelf : s.chain.flourMarket;
          return [
            ['磨坊', st.millBuilt ? '已建 ✓' : '未建', st.millBuilt],
            ['自磨累计', st.selfFlourTotal + ' / 100', st.selfFlourTotal >= 100],
            ['自产<外购天数', st.cheaperDays + ' / 3', st.cheaperDays >= 3],
            ['自产/外购成本', (selfCost / (s.chain.flourMarket || 1)).toFixed(2), selfCost < s.chain.flourMarket],
          ];
        },
        check(st) { return st.millBuilt && st.selfFlourTotal >= 100 && st.cheaperDays >= 3; },
      },
      tip: '建磨坊，用自磨面粉替代外购。', tipDeep: '先建磨坊（¥3000），再用「自磨面粉 +20」替代外购。建麦田后还能种小麦再自磨，成本更低。对照「产业链」面板上的两个数字：面粉·外购 vs 面粉·自产。',
      discovery: {
        title: '你发现了 · 上游在手里，成本自己说了算',
        html: `<b>自建上游 = 把成本的定价权抢回来。</b><br>
               外购面粉，粮商涨价你只能跟着涨；自建磨坊后，
               <b>自产成本比外购低，且不再随市价波动</b>。<br>
               这就是"纵向一体化"：把供应链的关键环节握在自己手里。<br><br>
               <span class="rt">▶ 在自由沙盘里：底部「③ 产业」tab 就是你的工厂面板——磨坊/麦田/糕点线，随时可建。</span>`,
        deep: `延伸：现实中这叫"后向一体化"（买上游）与"前向一体化"（买下游）。
               苹果自研芯片、星巴克自建咖啡豆供应链都是同一逻辑。好处是控成本、稳供应；
               代价是一次性投入大、固定成本高。`,
      },
    },

    /* ── 第 9 章 · 第一次出海（国际贸易） ───────────────── */
    {
      id: 9, key: 'ch9', title: '第 9 章 · 第一次出海', time: '约 6 分钟',
      intro: {
        title: '街那头的世界',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：街那头是世界。4 个伙伴国：🌾利穗国(小麦便宜) 👷丰工国(面包便宜) 🏭锐造国(设备好) 💡智造国(糕点厉害)。<b>但货不会瞬移——它要走完一整条链才到你手上。</b><br><br>
               ❓ 第二幕 · 疑问<br>
               搞懂：<b>「一笔进口，到底经过哪几道才变成你手里的便宜原料？」</b>。进度：完成 ≥1 笔进口到港结算 / 经营 6 天。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               第 2 天会弹出「一笔便宜的报价」。去<b>「国贸 → 全球贸易」</b>：国家选利穗国、商品小麦、数量 100，点「进口（下单在途）」，然后点「▶ 下一天」等它到港。盯「在途货」卡还剩几天。<br><br>
               💡 第四幕 · 顿悟预告<br>
               六环链（报价→汇率关税→在途→到港→结算→记账）走完，你会看见「全世界都在跟你做生意」——以及比较优势为什么让所有人都变富。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'panelDemand', 'panelRival',
           'panelLoan', 'panelChain', 'panelTrade', 'panelWorld', 'transportCard'],   // 新增两个
      setup(st) {
        const e = st.e;
        e.tradeEnabled = true;         // 开放贸易
        e.demandShock = 0.6;
        e.flourShock = 1.0;
      },
      script(st) {
        const e = st.e;
        if (st.chDay === 2) {
          st.pushCard({
            kind: 'event', title: '一笔便宜的报价',
            html: `利穗国的小麦报价比你本地的便宜不少。<br>
                   去「国贸 → 全球贸易」面板：国家选 <b>利穗国</b>、商品选 <b>小麦</b>、数量 <b>100</b>，点「进口（下单在途）」<br>
                   然后点「▶ 下一天」等它到港。盯住「在途货」卡片看它还剩几天。`,
          });
        }
        // 检测到港：世界 shipments 里出现 done 的进口单（实际字段为 side，非 kind）
        for (const s of e.world.shipments) {
          if (!st.importDone && s.side === 'import' && s.done) { st.importDone = true; st.tradeArrivalDay = e.day; }
        }
        if (st.importDone && st.tradeArrivalDay === e.day) {
          st.pushCard({
            kind: 'event', title: '货到港了',
            html: `你的船/车到港了！看看「国贸 → 全球贸易」下方的<b>国际收支表（BOP）</b>——
                   这笔进口记在经常账户借方。再对照「运输发货」页的到岸价 CIF，就是你的真实落地成本。`,
          });
        }
        if (st.importDone && st.tradeArrivalDay === e.day && !st._m07c9) {
          st._m07c9 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：全世界刚跟你做了笔生意',
            html: `🤖 07：看见那笔到港的小麦了吗？它跨过国界、走过整条六环链，才躺在你仓库里。<b>你用面包换它的小麦，两边都没吃亏——这就是贸易让所有人变富的秘密。</b>下一章你还能当回「政府」，看看关税怎么撬动这盘棋。`,
          });
        }
      },
      goal: {
        text: '完成至少 1 笔进口并到港结算，经营满 6 天',
        status(st) {
          return [
            ['进口到港', st.importDone ? '✓ 已到港' : '等待到港…', st.importDone],
            ['经营天数', st.chDay + ' / 6', st.chDay >= 6],
          ];
        },
        check(st) { return st.importDone && st.chDay >= 6; },
      },
      tip: '小麦最便宜的是利穗国，先下一单。', tipDeep: '利穗国小麦最便宜，但要看汇率和关税：到岸成本 = FOB + 运费保险 + 关税。到港需要 3–6 天在途——先下单选好量，等货期间继续正常经营即可。',
      discovery: {
        title: '你发现了 · 全世界都在跟你做生意',
        html: `<b>跨境贸易不是"点一下就到了"——它有完整六环：报价→汇率关税→在途→到港→结算→记账。</b><br>
               每一环都真实影响你的到手成本：<br>
               汇率贬（数字变大）→ 进口更贵、出口更赚；关税↑ → 进口成本加一道税；<br>
               运费按运价指数浮动，危机时会飙升。<br><br>
               <span class="rt">▶ 在自由沙盘里：「国贸」tab 有 全球贸易（世界贸易：进出口 / 海外建厂 · 汇率与贸易制度；运输发货：各国运费到岸价）+ 贸易福利分析（哈伯格三角）两块。</span>`,
        deep: `延伸：比较优势——让成本最低的国家生产，然后用贸易交换，所有人都变富。
               利穗国小麦便宜是因为它资源丰富，你买它的小麦、卖你的面包，
               就是"用你的优势换它的优势"。<br><br>🤖 07：这就是课本上的「比较优势」——你专注烤面包、利穗国专注种麦子，换一换，两家的餐桌都更丰盛。国与国之间，道理和街坊开店一模一样。`,
      },
    },

    /* ── 第 10 章 · 当一次政府与央行（政策与福利） ──────── */
    {
      id: 10, key: 'ch10', title: '第 10 章 · 当一次政府与央行', time: '约 5 分钟',
      intro: {
        title: '你被选上了',
        html: `🎬 情境<br>
               🤖 07：换届了，<b>这条街你说了算</b>——关税、利率、财政支出，随你调。<br>
               但记住一句：<b>没有免费午餐，保护一个群体，就一定伤害另一个。</b><br><br>
               ❓ 疑问<br>
               <b>关税保护了国内生产者，到底谁在买单？</b><br><br>
               🧪 你要做的实验<br>
               打开<b>「国贸 → 贸易福利分析」</b>，把<b>关税从 0% 拉到 20% 以上</b>——盯住中间那块红。<br><br>
               💡 顿悟预告<br>
               那块红，是<b>所有人都没拿到、凭空蒸发的福利</b>：哈伯格三角。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'panelDemand', 'panelRival',
           'panelLoan', 'panelChain', 'panelTrade', 'panelWorld', 'panelPolicy',
           'transportCard', 'card-policy-welfare'],   // 新增（贸易福利分析＝关税滑块所在卡）
      setup(st) {
        const e = st.e;
        e.tradeEnabled = true;
        e.demandShock = 0.6;
        e.flourShock = 1.0;
      },
      script(st) {
        const e = st.e;
        // 关税：policy.tariffPct（政策实验台从价税）；福利：policy.welfare() 的 dwl（哈伯格三角）
        const pol = e.policy || {};
        const tariff = pol.tariffPct != null ? pol.tariffPct : 0;
        if (tariff >= 0.2) st.tariffRaised = true;
        try {
          const ft = e.world.freeTradeUnitPrice('bread');
          const wf = e.policy.welfare(ft.price, 'bread');
          if (wf && wf.dwl > 0.01) st.sawDeadweight = true;
        } catch (_) { /* 福利计算不可用则忽略 */ }
        if (st.tariffRaised && st.sawDeadweight && !st._m07c10) {
          st._m07c10 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：那块红，谁都没拿到',
            html: `🤖 07：关税一拉，政府收了税、国内厂子松了口气——可中间那块红色「无谓损失」，<b>是全社会凭空蒸发、没人认领的福利</b>。哈伯格三角，课本里最扎心的一笔账。`,
          });
        }
      },
      goal: {
        text: '把关税税率拉到 20% 以上，且福利图上出现无谓损失，经营满 5 天',
        status(st) {
          const pol = st.e.policy || {};
          const tariff = pol.tariffPct != null ? pol.tariffPct : 0;
          return [
            ['关税税率', ((tariff || 0) * 100).toFixed(0) + '% / 20%', st.tariffRaised],
            ['无谓损失', st.sawDeadweight ? '已出现 ✓' : '未出现', st.sawDeadweight],
            ['经营天数', st.chDay + ' / 5', st.chDay >= 5],
          ];
        },
        check(st) { return st.tariffRaised && st.sawDeadweight && st.chDay >= 5; },
      },
      tip: '国贸 → 贸易福利分析：把关税从 0% 拉到 20%。', tipDeep: '打开「国贸 → 贸易福利分析」：把「关税税率」滑块从 0% 拉到 20% 以上，看四色区域怎么变（政府收入↑、消费者剩余↓、中间出现红色无谓损失）。想看得更细，松手后点底部弹出来的「分步教学」，它会逐条线讲一遍哈伯格三角怎么长出来。',
      discovery: {
        title: '你发现了 · 没有免费午餐',
        html: `<b>关税保护了国内生产者，代价是消费者和整个社会的"效率损失"。</b><br>
               拉高关税 → 进口变少 → 政府收入增加（黄色），<br>
               但消费者要为更贵的东西买单（绿色消费者剩余变小），<br>
               中间那块红色 <b>无谓损失</b>——是所有人都没拿到、凭空蒸发的福利。<br><br>
               <span class="rt">▶ 在自由沙盘里：「国贸」tab 的 贸易福利分析 与这一页逐项相同（关税滑块 → 哈伯格三角 → 六项读数 → 一键复位 → 分步教学）；国内宏观政策（利率 / 准备金 / 财政支出 / 产业补贴 / 泰勒规则）在「资本市场 → 宏观调控」。</span>`,
        deep: `延伸：这就是"哈伯格三角"。现实中反倾销税、进口配额、甚至限价令，
               都会在账面上帮助一部分人，却让整个社会出现一块无人认领的损失。
               政策没有完美答案，只有"更便宜的选择"。<br><br>🤖 07：反倾销税、进口配额、甚至限价令，账面上都帮了一部分人，却让社会出现一块无人认领的损失——这就是哈伯格三角的现实投影。`,
      },
    },

    /* ── 第 11 章 · 把公司做大（资本市场） ──────────────── */
    {
      id: 11, key: 'ch11', title: '第 11 章 · 把公司做大', time: '约 5 分钟',
      intro: {
        title: '巨头之路',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：你的店已是这条街最大之一。再往上三条路：<b>上市募股</b>（居民掏钱换你股份）、<b>发债</b>（借固定期限的钱付息）、<b>并购对手</b>（直接买下同行）。但市占率太高——<b>反垄断盯着你呢</b>。<br><br>
               ❓ 第二幕 · 疑问<br>
               体会：<b>「大，是一种力量，也是一种风险？」</b>。进度：完成一次上市或并购 + 市占率 ≥40% / 经营 6 天。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               去<b>「资本市场」</b>：① 上市募资（如 100 股 × ¥10）现金暴涨；或 ③ 并购对手（选一个 AI 店，溢价 1000）直接吞份额。市占率过 40% 后，试试把「反垄断」打开。<br><br>
               💡 第四幕 · 顿悟预告<br>
               市场势力 = 定价权，但「一家独大」最终伤顾客（还记得第 4 章吗？）。这就是反垄断存在的理由。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'panelDemand', 'panelRival',
           'panelLoan', 'panelChain', 'panelTrade', 'panelWorld', 'panelPolicy', 'panelFinance'],   // 新增
      setup(st) {
        const e = st.e;
        e.tradeEnabled = true;
        e.demandShock = 0.7;           // 扩张窗口
        e.flourShock = 1.0;
      },
      script(st) {
        const e = st.e;
        const s = e.snapshot();
        const fin = s.finance && s.finance['p'];
        if (fin && (fin.listed || (fin.bondDebt || 0) > 0)) st.ipoDone = true;
        if (s.firms.some(f => !f.isPlayer && s.finance && s.finance[f.id] && s.finance[f.id].acquired)) st.mnaDone = true;
        const me = s.firms[0];
        if (me && me.influence >= 0.4) st.shareDone = true;
        if (st.goalDone && !st._m07c11choice) {
          st._m07c11choice = true;
          st.pushCard({
            kind: 'guide',
            title: '🤖 07：你选了哪条巨头路？',
            html: `🤖 07：上市、发债、还是并购？现实中马斯克用「发债+增发」扛特斯拉扩张，互联网巨头靠并购消灭对手。<b>但记住：借来的钱、股东的分红，都是长期成本，不是白拿。</b>下一章，我们把整台机器拆开看。`,
          });
        }
      },
      goal: {
        text: '完成一次上市或并购，且市占率达到 40%，经营满 6 天',
        status(st) {
          const s = st.e.snapshot();
          const share = s.firms[0] ? (s.firms[0].influence || 0) : 0;
          return [
            ['融资/并购', st.ipoDone ? '已上市/发债' : (st.mnaDone ? '已并购' : '未做'), st.ipoDone || st.mnaDone],
            ['市占率', (share * 100).toFixed(0) + '% / 40%', st.shareDone],
            ['经营天数', st.chDay + ' / 6', st.chDay >= 6],
          ];
        },
        check(st) { return (st.ipoDone || st.mnaDone) && st.shareDone && st.chDay >= 6; },
      },
      tip: '资本市场：上市募资，或并购对手。', tipDeep: '去「资本市场」面板：① 上市募资（如 100 股 × ¥10）→ 现金暴涨；或 ③ 并购对手（目标选一个 AI 店，溢价 1000）→ 直接吞掉它的份额。市占率超过 40% 后，试试把「反垄断」打开，看会发生什么。',
      discovery: {
        title: '你发现了 · 大，是一种力量，也是一种风险',
        html: `<b>市场势力 = 定价权：店越大，越敢定高价，利润越厚。</b><br>
               但政府有反垄断：市占率越过阈值，反垄断会介入、罚没超额利润——<br>
               因为"一家独大"最终会伤害顾客（还记得第 4 章吗？竞争是顾客的朋友）。<br>
               上市/发债借来的钱，利息与股东分红都是<b>长期成本</b>，不是白拿。<br><br>
               <span class="rt">▶ 在自由沙盘里：「⑥ 金融」tab 有 资本市场（上市/发债/并购/反垄断/导出数据）+ 系统性危机（跨国传染）+ 蒙特卡洛（批量实验）三个子页签。</span>`,
        deep: `延伸：现实中，反垄断法（如美国的《谢尔曼法》、中国的《反垄断法》）管的就是这件事：
               并购超过规模阈值要申报，滥用市场支配地位会被处罚。
               "大到不能倒"和"垄断"是监管者永远在平衡的两件事。<br><br>🤖 07：现实里这出戏天天上演——微软、谷歌、Meta 都被反垄断盯过。不是「大」就有罪，是「用大来碾压对手、抬价伤顾客」才有罪。监管者一辈子在平衡「大」与「公平」。`,
      },
    },

    /* ── 第 12 章 · 看懂这台机器（系统观） ──────────────── */
    {
      id: 12, key: 'ch12', title: '第 12 章 · 看懂这台机器', time: '约 6 分钟',
      intro: {
        title: '把零件拼成机器',
        html: `🎬 第一幕 · 情境<br>
               🤖 07：你摸过这台机器的每个零件了。现在拼起来看它<b>怎么整体运转</b>：你借的钱从哪来？你涨价为啥全街跟着涨？街上的钱为啥总能对上账？<br><br>
               ❓ 第二幕 · 疑问<br>
               做完一个实验就懂：<b>「你的一个小操作，怎么改变了整条街，又被整条街反噬回来？」</b>。进度：向银行借 ≥2000 + 看过经济因果链 / 经营 5 天。<br><br>
               🧪 第三幕 · 你要做的实验<br>
               第 2 天弹「做一次实验」：点「银行·借 2000」，连点 3 天下一天，盯 ①「货币总量 M」曲线（钱凭空多 2000）② 左侧「经济因果链」③ 左上「我的系统影响力」。<br><br>
               💡 第四幕 · 顿悟预告<br>
               你会第一次从整条街的视角看自己：这台机器是活的，钱永远对得上账（守恒徽章 ✓），经济有春夏秋冬。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'opBranch', 'panelDemand', 'panelRival',
           'panelLoan', 'panelPriceIndex', 'panelM', 'panelTrade', 'panelMacro',
           'panelChain', 'panelBranch', 'panelWorld', 'panelPolicy', 'panelFinance', 'panelCrisis',
           'panelCausal'],   // 新增：经济因果链 + 宏观仪表盘
      setup(st) {
        const e = st.e;
        e.tradeEnabled = true;
        e.demandShock = 0.6;          // 平稳，让玩家专注观察传导
        e.flourShock = 1.0;
        e.creditBoom = false;
      },
      script(st) {
        const e = st.e;
        if (st.chDay === 2) {
          st.pushCard({
            kind: 'event', title: '做一次实验',
            html: `点左边「银行」的<b>借 2000</b>，然后连点「▶ 下一天」3 次，盯着：<br>
                   ① <b>「货币总量 M」</b>曲线——贷款到账的那一刻，街上凭空多出 2000 块；<br>
                   ② 左侧<b>「经济因果链」</b>——你的借款变成了什么连锁反应；<br>
                   ③ 左上角<b>「我的系统影响力」</b>——你在这条街占多大分量。`,
          });
        }
        if (st.chDay === 4) {
          st.pushCard({
            kind: 'event', title: '再想想第 6 章',
            html: `还记得第 6 章的涨价潮吗？如果整条街每家店都像你一样借 2000 扩产，
                   那条 M 曲线会怎样？物价呢？<b>——这就是"微观操作加总成宏观"。</b>`,
          });
        }
        if (st.chDay === 4 && !st._m07c12) {
          st._m07c12 = true;
          st.pushCard({
            kind: 'event',
            title: '🤖 07：你看，机器是活的',
            html: `🤖 07：你借那 2000，街上立刻多 2000 块；如果整条街都这么借，物价就起来——第 6 章的涨价潮，本质就是这招放大版。<b>微观操作加总成宏观，你现在是真的「看懂这台机器」了。</b>`,
          });
        }
      },
      goal: {
        text: '借一笔 ≥2000 的款，经营满 5 天，看过经济因果链',
        status(st) {
          return [
            ['借款（制造货币）', fmt(st.loanTaken) + ' / 2000', st.loanTaken >= 2000],
            ['看过经济因果链', st.causalSeen ? '✓' : '看左侧面板', st.causalSeen],
            ['经营天数', st.chDay + ' / 5', st.chDay >= 5],
          ];
        },
        check(st) { return st.loanTaken >= 2000 && st.chDay >= 5 && st.causalSeen; },
      },
      tip: '借 2000，连点 3 天，看 M 曲线往上爬。', tipDeep: '借 2000 → 连点 3 天下一天 → 看 M 曲线往上爬、因果链出现"你的借款 → 全街钱变多"的记录、影响力条显示你占多少份额。借的钱不是白拿：每天利息照付（看看「负债」卡）。',
      discovery: {
        title: '你发现了 · 这台机器是活的',
        html: `<b>① 你的操作会改变整条街，整条街再回来影响你。</b><br>
               你借款 → 货币 M 增加 → 需求/物价变化 → 你的成本与销量跟着变。<br>
               你越大（影响力条越满），你一个人就能带动全街价格。<br><br>
               <b>② 钱从哪来、到哪去，永远对得上账（货币守恒）。</b><br>
               银行放贷 = 创造货币；还贷/坏账 = 消灭货币。<br>
               沙盘右下角的<b>守恒徽章 ✓</b>就是这个系统"没作弊"的证明。<br><br>
               <b>③ 经济有四季：复苏 → 繁荣 → 过热 → 衰退 → 萧条。</b><br>
               第 6 章你经历的是繁荣→过热，第 7 章是衰退→萧条——同一台机器。<br><br>
               <span class="rt">▶ 在自由沙盘里：左面板是 宏观乘数 + 系统影响力 + 账目流水；账本总览（守恒徽章）收在「主页 → 面包店」的 📒 小按钮里；银行在「资本市场 → 货币与银行」，经济因果链在「主页 → 经济因果链」。</span>`,
        deep: `延伸：现实中的央行整天盯的就是这两样：货币总量（M2）和信贷周期。
               "经济指标"不是玄学，是这台机器的仪表盘——你现在会读仪表盘了。<br><br>🤖 07：央行整天盯的就是这两样——货币总量(M2)和信贷周期。你刚亲手制造过一次 M 的跳动，下次看新闻里的「M2 增速」「信贷脉冲」，你懂那是啥了。`,
      },
    },

    /* ── 毕业 · 这个世界是你的了（替代原尾声） ──────────── */
    {
      id: 13, key: 'graduation', title: '毕业 · 这个世界是你的了', time: '开放',
      intro: {
        title: '新手村毕业！',
        html: `🤖 07：12 条规律，你全亲手验证过了。下面这份清单是你的「毕业证」——能答上来，说明你真懂了，不只是玩过了。<br><br>
               你亲手验证了 <b>12 条</b>经济学规律：<br><br>
               <b>经营</b>：① 卖价高于成本才赚钱　② 价格不是越高越好　③ 投入效果会递减<br>
               <b>竞争</b>：④ 竞争让价格贴近成本　⑤ 借钱是放大器<br>
               <b>宏观</b>：⑥ 一起借钱花钱→通胀　⑦ 繁荣与萧条是同一件事<br>
               <b>进阶</b>：⑧ 自建上游=抢回定价权　⑨ 贸易六环链与比较优势　⑩ 政策没有免费午餐　⑪ 巨头有定价权也有反垄断<br>
               <b>系统</b>：⑫ 这台机器是活的（双向传导 + 货币守恒 + 周期五阶段）<br><br>
               <details><summary>📋 毕业自测（能答上来 = 你真懂了，点开对答案）</summary>
               <p style="font-size:12.5px;line-height:1.9">
               ① 面粉涨价，你该做什么？ → 调高定价盖过成本（第 1 章）<br>
               ② 价格再高就卖不动，为什么？ → 需求曲线：客人用脚投票（第 2 章）<br>
               ③ 第 5 个工人比第 4 个多卖得少？ → 边际报酬递减（第 3 章）<br>
               ④ 对面店为什么不敢一直高价？ → 竞争让价格贴近成本（第 4 章）<br>
               ⑤ 坏日子来了，分店为什么拖累你？ → 杠杆放大亏（第 5 章）<br>
               ⑥ 全街都在借钱，东西为什么变贵？ → 货币变多，通胀（第 6 章）<br>
               ⑦ 繁荣之后为什么必然转冷？ → 信贷周期（第 7 章）<br>
               ⑧ 为什么要建磨坊？ → 自建上游，控成本（第 8 章）<br>
               ⑨ 进口的到岸成本由哪几部分组成？ → FOB + 运费保险 + 关税（第 9 章）<br>
               ⑩ 拉关税保护生产商，谁受损？ → 消费者 + 无谓损失（第 10 章）<br>
               ⑪ 市占率太高会怎样？ → 反垄断介入（第 11 章）<br>
               ⑫ 你借的钱从哪来？街上钱为什么对得上账？ → 贷款创造货币 + 货币守恒（第 12 章）
               </p></details><br>
               <b>自由沙盘的 6 大板块已随你的通关全部点亮。</b><br>
               现在，这个世界是你的了——去做实验吧。`,
      },
      ui: ['statCash', 'statPrice', 'statFlour', 'statProfit', 'statWorkers', 'statBread',
           'opPrice', 'opFlour', 'opWorkers', 'opBank', 'opBranch', 'panelDemand', 'panelRival',
           'panelLoan', 'panelPriceIndex', 'panelM', 'panelTrade', 'panelMacro',
           'panelChain', 'panelBranch', 'panelWorld', 'panelPolicy', 'panelFinance', 'panelCrisis',
           'panelCausal'],
      setup(st) {
        const e = st.e;
        // 恢复完整世界：贸易开放、需求正常、三家 AI 全员
        e.tradeEnabled = true;
        e.demandShock = 1;
        e.flourShock = 1;
        e.creditBoom = false;
        e.aiLoanCap = 15000;
        for (const id of ['a1', 'a2', 'a3']) {
          const f = e.firmById(id);
          if (!f.alive) {
            f.alive = true; f.workers = 3; f.resetFlour(60); f.price = 10;
            f.unpaidDays = 0; f.salesHist = []; f.bread = 0;
          }
        }
        st.log('新手村毕业：全部面板解锁，国际贸易开放，沙盘 6 板块点亮。');
      },
      goal: null, // 无目标，自由玩
      discovery: null,
    },
  ];

  /* ---------- 剧本管理器 ---------- */
  class Story {
    constructor(engine) {
      this.e = engine;
      this.idx = 0;
      this.queue = [];          // 待展示卡片 {kind, title, html}
      this.awaitingAdvance = false; // 目标完成后等待玩家点"进入下一章"
      this.enterChapter(0);
    }

    get chapter() { return CHAPTERS[this.idx]; }
    get finished() { return this.idx >= CHAPTERS.length; }

    /** 进入第 i 章：重置追踪、执行剧本 setup、推入开场卡 */
    enterChapter(i) {
      this.idx = i;
      this.chDay = 0;
      this.profitSum = 0;
      this.pricesTried = new Set();
      this.workersTried = new Set();
      this.shareDays = 0;
      this.loanTaken = 0;
      this.goalDone = false;
      this.awaitingAdvance = false;
      this.sawBankruptcy = false;
      this.sawBankTighten = false;
      this.reliefs = 0;
      // 第 8–12 章进阶教学追踪（每章重置）
      this.millBuilt = false;          // ch8：是否建过磨坊
      this.selfFlourTotal = 0;         // ch8：累计自磨量（story-ui 在 sendCmd 回调累加）
      this.cheaperDays = 0;            // ch8：自产<外购 连续天数
      this.importDone = false;         // ch9：是否有一笔进口完成到港结算
      this.tradeArrivalDay = null;     // ch9：进口到港当天
      this.tariffRaised = false;       // ch10：从价关税 ≥20%
      this.sawDeadweight = false;      // ch10：福利图出现无谓损失
      this.ipoDone = false;            // ch11：上市或发债
      this.mnaDone = false;            // ch11：并购
      this.shareDone = false;          // ch11：市占率 ≥40%
      this.causalSeen = false;         // ch12：看过经济因果链（story-ui 渲染 causal 卡时置 true）
      this.timeline = [];       // 本章逐日宏观数据（"刚才发生了什么"的原料）
      this.chEvents = [];       // 本章剧情事件
      this.chStartDay = this.e.day;
      this.chPI0 = this.e.snapshot().market.priceIndex || 100;
      const ch = this.chapter;
      if (ch.setup) ch.setup(this);
      this.queue.push({ kind: 'intro', title: ch.intro.title, html: ch.intro.html });
    }

    /** 章节推进（玩家点"进入下一章"后调用） */
    next() {
      this.queue = [];
      if (this.idx < CHAPTERS.length - 1) this.enterChapter(this.idx + 1);
      else this.idx = CHAPTERS.length; // finished
    }

    log(msg) { this.chEvents.push({ day: this.e.day, msg }); }
    pushCard(card) { this.queue.push(card); }

    /** UI 在玩家指令成功后调用：即时登记「试过的定价/用工规模」。
     *  修复：原先只在过夜结算（_track）记录当天最终价——
     *  玩家改了价目标卡毫无反馈，同一天试多个价也只记最后一个。 */
    noteApplied(cmd) {
      if (this.finished || !cmd) return;
      const me = this.e.snapshot().firms[0];
      if (cmd.type === 'setPrice') this.pricesTried.add(me.price);
      if (cmd.type === 'hire' || cmd.type === 'fire') this.workersTried.add(me.workers);
    }

    /** 每天推进后调用（UI 在 engine.step() 之后调；无头测试同） */
    onStep() {
      if (this.finished || this.idx === CHAPTERS.length - 1) {
        // 尾声：只记录，无目标
        if (!this.finished) this._track();
        return;
      }
      this.chDay++;
      this._track();
      this._protect();

      const ch = this.chapter;
      if (ch.script) ch.script(this);

      if (!this.goalDone && ch.goal && ch.goal.check(this)) {
        this.goalDone = true;
        this.awaitingAdvance = true;
        // 记录本章达成时刻的宏观快照（无头测试与 UI 统计用）
        const gs = this.e.snapshot();
        this.goalStats = this.goalStats || {};
        this.goalStats[ch.key] = {
          day: this.e.day,
          piRise: this.chPI0 > 0 ? (gs.market.priceIndex / this.chPI0 - 1) * 100 : 0,
          M: gs.macro.M,
          loans: gs.bank.totalLoans,
        };
        this.queue.push({
          kind: 'discovery',
          title: ch.discovery.title,
          html: ch.discovery.html,
          deep: ch.discovery.deep || null,
          replay: ch.discovery.replay ? this._buildReplay() : null,
          chapterKey: ch.key,
        });
      }
    }

    /** 逐日追踪（快照聚合，不算经济数字——纪律同 UI） */
    _track() {
      const s = this.e.snapshot();
      const me = s.firms[0];
      this.profitSum += me.profit;
      this.pricesTried.add(me.price);
      this.workersTried.add(me.workers);
      this.loanTaken = Math.max(this.loanTaken, me.loan);
      const a1 = s.firms.find(f => f.id === 'a1');
      if (a1 && a1.alive && me.alive && me.sales > 0 && me.sales > a1.sales) this.shareDays++;
      this.timeline.push({
        day: s.day,
        flour: s.market.flourPrice,
        avg: s.market.avgPrice,
        pi: s.market.priceIndex,
        M: s.macro.M,
        loans: s.bank.totalLoans,
      });
    }

    /** 剧本保护：现金见底政府「纾困贷款」——新手村不真死，但也不白送：贷款要还+付息 */
    _protect() {
      const e = this.e;
      const me = e.firms[0];
      if (!me.alive) {
        // 兜底复活（正常情况下不会走到这里）
        me.alive = true; me.unpaidDays = 0;
        e.ledger.createMoney('firm:p', 3000, '政府接管重组贷款');
        e.bank.loans['firm:p'] = Math.round(((e.bank.loans['firm:p'] || 0) + 3000) * 100) / 100;
        e._takeSnapshot(false);
        this.log('政府接管重组了你的店，注入 3000 纾困贷款（记入负债，要还+付息）。');
        this.reliefs++;
        return;
      }
      if (me.unpaidDays >= 2) {
        const need = Math.max(1500, me.workers * 60 * 2);
        e.ledger.createMoney('firm:p', need, '政府纾困贷款');
        e.bank.loans['firm:p'] = Math.round(((e.bank.loans['firm:p'] || 0) + need) * 100) / 100;
        e._takeSnapshot(false);
        this.log(`发不出工资了——政府发放纾困贷款 ${fmt(need)}（记入负债，要还+付息，不再是白送）。`);
        this.reliefs++;
      }
    }

    /** "刚才发生了什么"时间线（第 6/7 章用）：从逐日数据里抽里程碑 */
    _buildReplay() {
      const tl = this.timeline;
      if (!tl.length) return null;
      const rows = [];
      const step = Math.max(1, Math.floor(tl.length / 6));
      for (let i = 0; i < tl.length; i += step) rows.push(tl[i]);
      if (rows[rows.length - 1] !== tl[tl.length - 1]) rows.push(tl[tl.length - 1]);
      return rows.map(r =>
        `第 ${r.day} 天 · 面粉价 ${r.flour.toFixed(1)} · 市场均价 ${r.avg.toFixed(1)} · 全街贷款 ${fmt(r.loans)} · 货币 M ${fmt(r.M)}`
      );
    }
  }

  root.GP = root.GP || {};
  root.GP.Story = Story;
  root.GP.CHAPTERS = CHAPTERS;
})(typeof window !== 'undefined' ? window : globalThis);
