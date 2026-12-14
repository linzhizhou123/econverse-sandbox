/* ============================================================
 * tariff-teach.js — 关税·哈伯格三角 分步教学引擎（纯计算 + 纯 SVG）
 *
 * 定位：只算几何、只产 SVG 字符串、只存讲解文案；不碰 DOM 事件、不碰账本。
 * 公式来源：100% 复用 js/engine/policy.js 的 PolicyBench.welfare()，
 *           主项目与独立答辩页共用同一套数字，不存在两套算法。
 *
 * 图形与 policy.js 的 welfareDiagram() 同源，但做了两处教学强化：
 *   1. 无谓损失按真实经济学画成【两个三角】——消费扭曲 + 生产扭曲，
 *      二者面积之和 恰好等于引擎 dwl = 0.5×wedge×(mFree−mT)（可验算）。
 *   2. 支持 stage 分级渲染（0~7），供分步绘制动画逐层叠加。
 *
 * stage 约定：
 *   0 坐标轴 / 1 需求曲线D / 2 本土供给曲线S / 3 自由贸易价Pw+均衡
 *   4 关税后价格线Pt / 5 贸易变动差额区域 / 6 哈伯格三角填充
 *   7 完整图（补回消费者剩余·生产者剩余·政府收入 + 极简数据标注）
 * ============================================================ */
(function (root) {
  'use strict';
  var GP = root.GP = root.GP || {};

  /* 分步讲解文案（需求方定稿，一字不改）。
   * dyn(wf)：可选。引擎标定下本国面包成本(8)高于世界价(6)，属「纯进口国」——
   *   关税足够高之前本土不进入生产，图上只会出现【消费扭曲】一个三角。
   *   为免「两个三角」的定稿文案与实际图形打架，这里按当前真实数据追加一句
   *   定制说明（定稿正文仍然一字未动）。这正是「基于用户实时数据做定制化教学」。 */
  var STEPS = [
    {
      n: 1, stage: 1, title: '市场需求曲线 D',
      text: '这是市场需求曲线。非常直观的市场规律：商品价格越贵，消费者购买意愿就越低；价格越亲民，市场整体需求量就越高，所以需求曲线始终呈现向下倾斜的形态。'
    },
    {
      n: 2, stage: 2, title: '本土供给曲线 S',
      text: '这是本土企业的供给曲线。对生产商来说，售价越高利润空间越大，企业就愿意扩大生产、增加供给；价格走低，厂商就会缩减产能，因此供给曲线是稳步向上倾斜的。',
      dyn: function (wf) {
        if (wf.qsFree > 0.5) return '';
        return '补充：本国面包的生产成本高于世界价，所以这条曲线起始于世界价上方——关税把国内价抬到本国成本线以上之前，本土供给一直为零。';
      }
    },
    {
      n: 3, stage: 3, title: '自由贸易均衡基准（无关税状态）',
      text: '这条水平线是全球统一的自由贸易价格。在零关税的自由市场环境下，没有任何贸易壁垒，国内价格和国际价格持平，此时市场供需最均衡，社会整体福利达到最大值，完全不存在经济损失。',
      dyn: function (wf) {
        if (wf.qsFree > 0.5) return '';
        return '补充：本次模型里本国成本高于世界价，零关税时本土供给为 ' + wf.qsFree +
          '，需求 ' + wf.qdFree + ' 全部依靠进口 ' + wf.mFree + ' 满足——这正是「零关税下本土产业被进口击垮」的现实写照。';
      }
    },
    {
      n: 4, stage: 4, title: '关税干预后市场价格 Pt',
      text: '当我们开始征收关税，进口商品成本直接上涨，国内市场价格会从国际价格向上抬升。涨价会带来双重影响：消费者减少购买、本土企业增产扩产，整个进口贸易规模会随之收缩。',
      dyn: function (wf) {
        if (wf.qsT > wf.qsFree + 0.5) {
          return '本次数据：国内价 ' + wf.Pw + ' → ' + wf.Pd + '，本土供给 ' + wf.qsFree +
            ' → ' + wf.qsT + '（增产），进口 ' + wf.mFree + ' → ' + wf.mT + '（收缩）。';
        }
        return '补充：当前税率下国内价 ' + wf.Pd + ' 仍低于本国成本线，本土企业尚未开始供给；' +
          '目前的变化全部落在消费端——需求从 ' + wf.qdFree + ' 降到 ' + wf.qdT + '，进口从 ' +
          wf.mFree + ' 收缩到 ' + wf.mT + '。把关税继续调高，本土才会进入生产。';
      }
    },
    {
      n: 5, stage: 5, title: '贸易变动差额区域',
      text: '关税的核心作用就是调整市场结构：它通过抬高物价，保护了本土产业、增加了政府税收，但同时也人为干预了自由贸易，打破了原本最优的市场均衡状态。',
      dyn: function (wf) {
        if (wf.qsT > wf.qsFree + 0.5) return '';
        return '补充：因为本土尚未进入生产，本次的差额区域只由「消费减少」一侧构成，暂未出现「本土增产」一侧。';
      }
    },
    {
      n: 6, stage: 6, title: '哈伯格三角（无谓损失）',
      text: '最后我们看到的这两个三角区域，就是哈伯格无谓损失。这是关税带来的纯经济损耗：这部分福利既没给到消费者，也没给到企业和政府，是彻底凭空消失的社会损失，关税税率越高，三角面积越大，经济效率损失就越严重。',
      dyn: function (wf) {
        if (wf.qsT > wf.qsFree + 0.5) {
          return '本次数据：消费扭曲 + 生产扭曲两个三角合起来，无谓损失共 ' + wf.dwl + '。';
        }
        return '补充：本次税率下本土还未进入生产，所以图上只出现了「消费扭曲」这一个三角（无谓损失 ' +
          wf.dwl + '）；把关税提到本国成本线以上，第二个「生产扭曲」三角才会生成，届时两个三角合起来才是完整的哈伯格损失。';
      }
    }
  ];

  var SUMMARY = '所以我们可以直观得出结论：贸易关税可以保护本土产业，但一定会造成市场扭曲和社会福利损失。大家可以继续拖动滑块，直观感受税率高低对国民经济的真实影响。';

  /* 关键词（讲解面板自动标蓝） */
  var KEYWORDS = ['哈伯格三角', '无谓损失', '需求曲线', '供给曲线'];

  var C = {
    axis: 'rgba(233,238,247,0.28)',
    grid: 'rgba(233,238,247,0.10)',
    label: '#9ca3af',
    faint: '#64748b',
    D: '#4ade80',        // 需求曲线
    S: '#60a5fa',        // 本土供给曲线
    Pw: '#94a3b8',       // 世界价格线
    Pt: '#fbbf24',       // 关税后价格线
    cs: '#4ade80',       // 消费者剩余
    ps: '#60a5fa',       // 生产者剩余
    gov: '#fbbf24',      // 政府收入
    dwl: '#f87171',      // 无谓损失
    mark: '#e2e8f0'
  };

  /* ── 世界价兜底：与主沙盘同源（World.freeTradeUnitPrice，fx 取引擎初始 7.0）── */
  function defaultPw(good) {
    try {
      if (GP.World) {
        var w = new GP.World({ fx: 7.0 });
        return w.freeTradeUnitPrice(good || 'bread').price;
      }
    } catch (e) { /* 落到底下的标定值 */ }
    return 6; // bread 在 fx=7 标定下的世界价（与沙盘首日一致）
  }

  /* ── 建模：复用 PolicyBench.welfare()，与主沙盘完全同一套公式 ── */
  function model(opt) {
    opt = opt || {};
    var good = opt.good || 'bread';
    var Pw = (typeof opt.Pw === 'number' && isFinite(opt.Pw)) ? opt.Pw : defaultPw(good);
    var pb = new GP.PolicyBench();
    pb.tariffPct = opt.tariffPct || 0;
    if (opt.specificTariff) pb.specificTariff = opt.specificTariff;
    if (opt.quota != null) pb.quota = opt.quota;
    if (opt.ntbCost) pb.ntbCost = opt.ntbCost;
    if (opt.agreement) pb.agreement = opt.agreement;
    var wf = pb.welfare(Pw, good);
    wf.tariffPct = pb.tariffPct;
    wf.Pw0 = Pw;
    return wf;
  }

  /* ── 关键词高亮 ── */
  function highlight(text) {
    var out = String(text == null ? '' : text);
    KEYWORDS.forEach(function (k) {
      out = out.split(k).join('<b class="tt-kw">' + k + '</b>');
    });
    return out;
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* ── 分步 SVG ──
   * opt: { stage, animStage, W, H, minimal }
   *   stage     渲染到第几步（0~7），缺失=7（完整图）
   *   animStage 哪一步的元素带绘制动画；-1/缺省=全部静态（模式A 用）
   */
  function svg(wf, opt) {
    opt = opt || {};
    var stage = (opt.stage == null ? 7 : opt.stage);
    var anim = (opt.animStage == null ? -1 : opt.animStage);
    var W = opt.W || 720, H = opt.H || 400;
    var padL = 62, padB = 48, padT = 46, padR = 44;
    var x0 = padL, y0 = H - padB;
    var Qref = wf.Qref || 300;
    var Qmax = Math.max(Qref, wf.qdFree || 0, wf.qdT || 0, 1);
    var Pmax = wf.Pmax || 1;
    var plotW = W - padL - padR, plotH = y0 - padT;

    function sx(q) { return x0 + (q / Qmax) * plotW; }
    /* 价格轴可视上界：Pmax 是「需求归零」的理论 choke 价（Pw×2.5），
     * 远高于实际价格区间，全部按它归一会让图形挤在下半部分。
     * 这里只收【显示】范围：取实际关键价（税后价 / 本国成本线 / 世界价）的 1.45 倍，
     * 需求曲线按同一条线做端点剪裁——斜率与所有数值完全不变，纯视觉压缩。 */
    var Ytop = Math.min(Pmax, Math.max(wf.Pd || 0, wf.Ps0 || 0, wf.Pw || 0) * 1.45) || Pmax;
    function QdAt(P) { return Qref * Math.max(0, Pmax - P) / Pmax; }
    function sy(p) { return y0 - (p / Ytop) * plotH; }
    function len(x1, y1, x2, y2) { return Math.hypot(sx(x2) - sx(x1), sy(y2) - sy(y1)); }

    var buf = [];
    /* 按 stage 收集：stage 大于目标的不渲染；等于 animStage 的带动画类 */
    function push(s, kind, build) {
      if (s > stage) return;
      var isAnim = (s === anim);
      buf.push(build(isAnim));
      return;
    }
    var line = function (s, x1, y1, x2, y2, color, w, dash, cls) {
      push(s, 'l', function (a) {
        var L = len(x1, y1, x2, y2).toFixed(1);
        return '<line class="' + (a ? 'tt-al' : 'tt-l') + (cls ? ' ' + cls : '') + '"' +
          (a ? ' style="--ttlen:' + L + '"' : '') +
          ' x1="' + sx(x1).toFixed(1) + '" y1="' + sy(y1).toFixed(1) +
          '" x2="' + sx(x2).toFixed(1) + '" y2="' + sy(y2).toFixed(1) +
          '" stroke="' + color + '" stroke-width="' + (w || 1.6) + '"' +
          (dash ? ' stroke-dasharray="' + dash + '"' : '') + ' stroke-linecap="round"/>';
      });
    };
    var poly = function (s, pts, fill, op, stroke, sw, dash) {
      push(s, 'f', function (a) {
        return '<polygon class="' + (a ? 'tt-af' : 'tt-f') + '" points="' +
          pts.map(function (p) { return sx(p[0]).toFixed(1) + ',' + sy(p[1]).toFixed(1); }).join(' ') +
          '" fill="' + fill + '" fill-opacity="' + op + '"' +
          (stroke ? ' stroke="' + stroke + '" stroke-width="' + (sw || 1) + '"' + (dash ? ' stroke-dasharray="' + dash + '"' : '') : ' stroke="none"') + '/>';
      });
    };
    var dot = function (s, q, p, color, r) {
      push(s, 'd', function (a) {
        return '<circle class="' + (a ? 'tt-ad' : 'tt-d') + '" cx="' + sx(q).toFixed(1) +
          '" cy="' + sy(p).toFixed(1) + '" r="' + (r || 3.4) + '" fill="' + color + '"/>';
      });
    };
    /* halo=true 时给文字加一圈深色描边：灰色小字压在黄/绿半透明色块上时，
       投影仪上会淡到看不清，描一圈底色即可保证任何底色下都读得出。 */
    var txt = function (s, q, p, str, color, size, anchor, dy, halo) {
      push(s, 't', function (a) {
        return '<text class="' + (a ? 'tt-at' : 'tt-t') + '" x="' + sx(q).toFixed(1) +
          '" y="' + (sy(p) + (dy || 0)).toFixed(1) + '" font-size="' + (size || 10) +
          '" fill="' + (color || C.label) + '" text-anchor="' + (anchor || 'start') + '"' +
          (halo ? ' style="paint-order:stroke;stroke:#05070d;stroke-width:2.4px;stroke-linejoin:round"' : '') +
          '>' + esc(str) + '</text>';
      });
    };
    /* 绝对像素坐标文字：轴名与角标用它，避开曲线与数据坐标的拥挤 */
    var txa = function (s, x, y, str, color, size, anchor) {
      push(s, 't', function (a) {
        return '<text class="' + (a ? 'tt-at' : 'tt-t') + '" x="' + x.toFixed(1) +
          '" y="' + y.toFixed(1) + '" font-size="' + (size || 10) +
          '" fill="' + (color || C.label) + '" text-anchor="' + (anchor || 'start') + '">' + esc(str) + '</text>';
      });
    };

    /* ── stage 0：坐标轴 + 轴名（绝对坐标，固定在绘图区外沿）── */
    line(0, 0, Ytop, 0, 0, C.axis, 1.2);
    line(0, 0, 0, Qmax, 0, C.axis, 1.2);
    txa(0, x0 - 8, padT - 14, '价格 P', C.label, 10.5, 'end');
    txa(0, W - padR, H - padB + 26, '数量 Q', C.label, 10.5, 'end');

    /* ── stage 1：需求曲线 D（左上 → 右下，两端按可视上界剪裁，斜率不变）── */
    line(1, QdAt(Ytop), Ytop, Qref, 0, C.D, 2.2);
    txt(1, Qref, 0, 'D', C.D, 13, 'end', -8);

    /* ── stage 2：本土供给曲线 S（左下 → 右上）── */
    var d = wf.d || 0;
    var qEnd = Qref, pEnd;
    if (d > 0) {
      pEnd = wf.Ps0 + qEnd / d;
      if (pEnd > Ytop) { qEnd = d * (Ytop - wf.Ps0); pEnd = Ytop; }
      if (qEnd < 1) { qEnd = Math.min(Qref, Qref * 0.55); pEnd = wf.Ps0 + qEnd / d; }
    } else {
      qEnd = Qref * 0.5; pEnd = wf.Ps0;
    }
    if (qEnd > Qmax) { qEnd = Qmax; pEnd = wf.Ps0 + qEnd / d; }
    line(2, 0, wf.Ps0, qEnd, pEnd, C.S, 2.2);
    txt(2, qEnd, pEnd, 'S', C.S, 13, 'start', -8);

    /* ── stage 3：自由贸易价格线 Pw + 均衡点 + 初始进口区间 ── */
    line(3, 0, wf.Pw, Qmax, wf.Pw, C.Pw, 2);
    txt(3, Qmax, wf.Pw, 'Pw 世界价', C.Pw, 10.5, 'end', -7);
    dot(3, wf.qdFree, wf.Pw, C.D, 3.6);
    if (wf.qsFree > 0.5) dot(3, wf.qsFree, wf.Pw, C.S, 3.6);
    /* 初始进口区间：qsFree → qdFree（画在 Pw 线上方，标出进口宽度）*/
    push(3, 'f', function (a) {
      var y = sy(wf.Pw), cls = a ? 'tt-al' : 'tt-l';
      var s = '<line class="' + cls + '" x1="' + sx(wf.qsFree).toFixed(1) +
        '" y1="' + (y - 11).toFixed(1) + '" x2="' + sx(wf.qdFree).toFixed(1) +
        '" y2="' + (y - 11).toFixed(1) + '" stroke="' + C.Pw + '" stroke-width="2.4" stroke-linecap="round"/>';
      /* 两端短引线：把这段区间明确锚到 Pw 上的两个交点，
         否则它浮在 Pw 正上方 11px，看起来就是「Pw 的重影」而不是一段区间。 */
      s += '<line class="' + cls + '" x1="' + sx(wf.qdFree).toFixed(1) + '" y1="' + (y - 11).toFixed(1) +
        '" x2="' + sx(wf.qdFree).toFixed(1) + '" y2="' + (y - 3.5).toFixed(1) +
        '" stroke="' + C.Pw + '" stroke-width="1.2" opacity=".8"/>';
      if (wf.qsFree > 0.5) {
        s += '<line class="' + cls + '" x1="' + sx(wf.qsFree).toFixed(1) + '" y1="' + (y - 11).toFixed(1) +
          '" x2="' + sx(wf.qsFree).toFixed(1) + '" y2="' + (y - 3.5).toFixed(1) +
          '" stroke="' + C.Pw + '" stroke-width="1.2" opacity=".8"/>';
      }
      return s;
    });
    /* 文字必须贴着这条粗线（与 stage 4 的「征税后进口」同在价格线上方）。
       原先误放在 Pw 下方 16px，被 Pw 线一隔，线和字完全对不上号。 */
    txt(3, (wf.qsFree + wf.qdFree) / 2, wf.Pw, '自由贸易进口 ' + wf.mFree, C.Pw, 10, 'middle', -18, true);

    /* ── stage 4：关税后价格线 Pt + 新消费点 / 本土生产点 ── */
    var hasT = wf.Pd > wf.Pw + 1e-6;
    if (hasT) {
      line(4, 0, wf.Pd, Qmax, wf.Pd, C.Pt, 2);
      txt(4, Qmax, wf.Pd, 'Pt 税后价', C.Pt, 10.5, 'end', -7);
      dot(4, wf.qdT, wf.Pd, C.Pt, 3.6);
      if (wf.qsT > 0.5) dot(4, wf.qsT, wf.Pd, C.S, 3.6);
      /* 征税后进口区间：画在 Pt 线上方，避免压住政府收入矩形 */
      push(4, 'f', function (a) {
        var y = sy(wf.Pd), cls = a ? 'tt-al' : 'tt-l';
        var s = '<line class="' + cls + '" x1="' + sx(wf.qsT).toFixed(1) +
          '" y1="' + (y - 11).toFixed(1) + '" x2="' + sx(wf.qdT).toFixed(1) +
          '" y2="' + (y - 11).toFixed(1) + '" stroke="' + C.Pt + '" stroke-width="2.4" stroke-linecap="round"/>';
        /* 与 stage 3 同款端点引线，两处画法保持一致 */
        s += '<line class="' + cls + '" x1="' + sx(wf.qdT).toFixed(1) + '" y1="' + (y - 11).toFixed(1) +
          '" x2="' + sx(wf.qdT).toFixed(1) + '" y2="' + (y - 3.5).toFixed(1) +
          '" stroke="' + C.Pt + '" stroke-width="1.2" opacity=".8"/>';
        if (wf.qsT > 0.5) {
          s += '<line class="' + cls + '" x1="' + sx(wf.qsT).toFixed(1) + '" y1="' + (y - 11).toFixed(1) +
            '" x2="' + sx(wf.qsT).toFixed(1) + '" y2="' + (y - 3.5).toFixed(1) +
            '" stroke="' + C.Pt + '" stroke-width="1.2" opacity=".8"/>';
        }
        return s;
      });
      txt(4, (wf.qsT + wf.qdT) / 2, wf.Pd, '征税后进口 ' + wf.mT, C.Pt, 10, 'middle', -17, true);
      /* 价格楔标注：竖虚线 + 文字放 Y 轴外侧，绝不压曲线 */
      push(4, 'f', function (a) {
        return '<line class="' + (a ? 'tt-al' : 'tt-l') + '" x1="' + (x0 - 16).toFixed(1) +
          '" y1="' + sy(wf.Pw).toFixed(1) + '" x2="' + (x0 - 16).toFixed(1) +
          '" y2="' + sy(wf.Pd).toFixed(1) + '" stroke="' + C.Pt + '" stroke-width="1.4" stroke-dasharray="3 3"/>';
      });
      /* 文字贴在楔形顶（Pt 线高度），避开竖虚线 */
      txa(4, x0 - 8, sy(wf.Pd) - 7,
        '关税 ' + Math.round((wf.tariffPct || 0) * 100) + '%', C.Pt, 10.5, 'end');
    }

    /* ── stage 5：贸易变动差额区域（消费缩减 / 本土增产）── */
    if (hasT) {
      /* 消费缩减带：qdT → qdFree（需求曲线下方，虚线框出）*/
      poly(5, [[wf.qdT, wf.Pd], [wf.qdFree, wf.Pw], [wf.qdT, wf.Pw]], C.mark, 0.07, C.dwl, 1.1, '4 3');
      if (wf.qsT > wf.qsFree + 0.5) {
        poly(5, [[wf.qsFree, wf.Pw], [wf.qsT, wf.Pd], [wf.qsFree, wf.Pd]], C.mark, 0.07, C.dwl, 1.1, '4 3');
      }
      /* 汇总放数量轴下方左端，与右下角的「数量 Q」各据一侧 */
      txa(5, x0, H - padB + 26,
        '进口 ' + wf.mFree + ' → ' + wf.mT + '（消费减少 + 本土增产）', C.label, 10, 'start');
    }

    /* ── stage 7：完整图（消费者剩余 / 生产者剩余 / 政府收入 + 右上角数据角标）
     *  注意：本块必须【排在 stage 6 之前】执行——stage 7 的绿/黄填充面积很大，
     *  若晚于红色三角绘制会把哈伯格三角盖住。绘制顺序 = 代码顺序 = 图层顺序。 */
    if (stage >= 7) {
      /* 消费者剩余：(0,Ytop)-(0,Pd)-(qdT,Pd) */
      poly(7, [[0, Ytop], [0, hasT ? wf.Pd : wf.Pw], [hasT ? wf.qdT : wf.qdFree, hasT ? wf.Pd : wf.Pw]], C.cs, 0.14);
      /* 生产者剩余：(0,Ps0)-(0,Pd)-(qsT,Pd) */
      var pp = hasT ? wf.Pd : wf.Pw, pq = hasT ? wf.qsT : wf.qsFree;
      if (wf.Ps0 < pp && pq > 0.5) poly(7, [[0, wf.Ps0], [0, pp], [pq, pp]], C.ps, 0.14);
      /* 政府收入：进口区间 qsT→qdT × 价格楔 */
      if (hasT) poly(7, [[wf.qsT, wf.Pw], [wf.qdT, wf.Pw], [wf.qdT, wf.Pd], [wf.qsT, wf.Pd]], C.gov, 0.26);
      if (hasT && (wf.qdT - wf.qsT) > 1) {
        txt(7, (wf.qsT + wf.qdT) / 2, (wf.Pw + wf.Pd) / 2, '政府收入', '#fcd34d', 9.5, 'middle', 3.5);
      }
      /* 右上角数据角标：零关税时明写「无无谓损失」，避免被误读为漏画 */
      txa(7, W - padR, padT - 14,
        hasT ? '无谓损失 ' + wf.dwl : '无谓损失 0（零关税）',
        hasT ? C.dwl : C.faint, 11.5, 'end');
    }

    /* ── stage 6：哈伯格三角（消费扭曲 + 生产扭曲，两个真三角）
     *  放在 stage 7 之后，保证红色损失区域永远盖在其它填充之上。 */
    if (hasT) {
      poly(6, [[wf.qdT, wf.Pd], [wf.qdFree, wf.Pw], [wf.qdT, wf.Pw]], C.dwl, 0.40, C.dwl, 1.4);
      if (wf.qsT > wf.qsFree + 0.5) {
        poly(6, [[wf.qsFree, wf.Pw], [wf.qsT, wf.Pd], [wf.qsFree, wf.Pd]], C.dwl, 0.40, C.dwl, 1.4);
      }
      /* 标注放在三角形心处；用浅色写，避免与红色填充同色而隐形 */
      txt(6, (wf.qdT + wf.qdFree) / 2, (wf.Pw + wf.Pd) / 2, '哈伯格三角', '#ffe4e6', 11, 'middle', 4);
    }

    return '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" preserveAspectRatio="xMidYMid meet" ' +
      'class="tt-svg" role="img" aria-label="关税福利图（哈伯格三角）">' + buf.join('') + '</svg>';
  }

  /* ── 动画样式（自动注入一次，主项目与答辩页共用）── */
  var CSS = [
    '.tt-svg{display:block;width:100%;height:auto;}',
    '.tt-svg .tt-al{stroke-dasharray:var(--ttlen);stroke-dashoffset:var(--ttlen);animation:ttDraw .62s cubic-bezier(.4,0,.2,1) forwards;}',
    '.tt-svg .tt-af{opacity:0;animation:ttFade .5s ease forwards;}',
    '.tt-svg .tt-ad{opacity:0;animation:ttFade .35s ease .3s forwards;}',
    '.tt-svg .tt-at{opacity:0;animation:ttFade .35s ease .34s forwards;}',
    '@keyframes ttDraw{to{stroke-dashoffset:0}}',
    '@keyframes ttFade{to{opacity:1}}',
    '@media (prefers-reduced-motion:reduce){.tt-svg .tt-al{animation-duration:.01s}.tt-svg .tt-af,.tt-svg .tt-ad,.tt-svg .tt-at{animation-duration:.01s}}'
  ].join('\n');

  function injectCSS() {
    if (typeof document === 'undefined' || document.getElementById('tt-teach-css')) return;
    var st = document.createElement('style');
    st.id = 'tt-teach-css';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  GP.TariffTeach = {
    STEPS: STEPS, SUMMARY: SUMMARY, KEYWORDS: KEYWORDS, COLORS: C,
    model: model, svg: svg, highlight: highlight,
    defaultPw: defaultPw, injectCSS: injectCSS
  };
})(typeof window !== 'undefined' ? window : globalThis);
