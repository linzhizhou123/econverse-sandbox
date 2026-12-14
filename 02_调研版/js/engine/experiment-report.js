/* ============================================================
 * experiment-report.js — 课堂实验报告（纯函数，零副作用，可无头测）
 *
 * buildExperimentReport(baseline, end, log) → 报告对象
 *   baseline/end：实验快照（UI 层 snapshotExperimentState 生成）
 *     { day, era, fx, tariff, demandShock, M, priceIndex, phase,
 *       exportTotal, importTotal, netExport, gdp, unemployment, govRevenue }
 *   log：{ events:[事件流], theories:[理论命中列表 {title,book}], decisionCount }
 * 产出：对比表 + 自动现象描述 + 7 节 md 模板 + CSV
 * 纪律：不读引擎实例、不改任何状态，输入输出皆纯数据。
 * ============================================================ */
(function (root) {
  'use strict';

  const PHASE_LABEL = (root.GP.PHASE_LABEL) || {
    recovery: '复苏', boom: '繁荣', overheat: '过热', recession: '衰退', depression: '萧条',
  };

  const NAMES = {
    tariff: '关税', demandShock: '消费倾向', M: '货币供给',
  };

  /* 识别"本次实验改的变量"（对照组纪律：一次只改一个）
   * 注意：总 M 含银行内生创造（AI 借贷等），识别货币供给变量必须用外生净注入 openMarketNet */
  function changedVariable(base, end) {
    const diff = [];
    if (Math.abs((end.tariff || 0) - (base.tariff || 0)) > 1e-9) diff.push('tariff');
    if (Math.abs((end.demandShock || 0) - (base.demandShock || 0)) > 1e-9) diff.push('demandShock');
    if (Math.abs((end.openMarketNet || 0) - (base.openMarketNet || 0)) > 1e-9) diff.push('M');
    if (diff.length === 1) return diff[0];
    return diff.length > 1 ? 'multiple' : 'none';
  }

  /* 变化值（数值 Δ 或 百分比 Δ） */
  function deltaText(a, b) {
    const d = b - a;
    if (Math.abs(a) < 1e-9) return d.toFixed(1);
    const pct = d / Math.abs(a) * 100;
    return d.toFixed(1) + ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(0) + '%)';
  }
  function fmt(n, digits) {
    return Math.round(Number(n) * 100) / 100 == Number(n)
      ? String(Math.round(Number(n)))
      : (Number(n) || 0).toFixed(digits == null ? 1 : digits);
  }
  function cls(d) { return d > 1e-9 ? 'up' : d < -1e-9 ? 'down' : ''; }  // 涨红跌绿

  /* 对比表行（markdown 版） */
  function tableRows(base, end) {
    const rows = [
      ['出口量', base.exportTotal, end.exportTotal],
      ['进口量', base.importTotal, end.importTotal],
      ['净出口', base.netExport, end.netExport],
      ['物价 CPI', base.priceIndex, end.priceIndex],
      ['宏观阶段', base.phase, end.phase],
      ['GDP（日名义）', base.gdp, end.gdp],
      ['失业率 %', base.unemployment, end.unemployment],
      ['政府收入（关税）', base.govRevenue, end.govRevenue],
    ];
    return rows.map(([k, a, b]) => ({
      k, a, b,
      d: (typeof a === 'number' && typeof b === 'number') ? b - a : null,
      delta: (typeof a === 'number' && typeof b === 'number') ? deltaText(a, b) : (a !== b ? '改变' : '—'),
    }));
  }

  /* 自动现象描述（1-2 句） */
  function autoPhenomenon(variable, rows) {
    const pick = (k) => rows.find(r => r.k === k);
    const pct = (a, b) => Math.abs(a) > 1e-9 ? ((b - a) / Math.abs(a) * 100) : 0;
    if (variable === 'tariff') {
      const imp = pick('进口量'), exp = pick('出口量'), cpi = pick('物价 CPI'), gov = pick('政府收入（关税）');
      const parts = [];
      if (imp && imp.d != null) parts.push(`进口${imp.d < 0 ? '减少' : '增加'} ${Math.abs(pct(imp.a, imp.b)).toFixed(0)}%`);
      if (cpi && cpi.d != null) parts.push(`物价 CPI ${cpi.d > 0 ? '上行' : '下行'} ${Math.abs(pct(cpi.a, cpi.b)).toFixed(0)}%`);
      if (gov && gov.d != null) parts.push(`政府关税收入${gov.d > 0 ? '上升' : '下降'} ${Math.abs(pct(gov.a, gov.b)).toFixed(0)}%`);
      if (parts.length) return `关税上升后，${parts.join('、')}——保护国内生产者的代价是消费者支付更高价格（无谓损失）。`;
      return '关税调整后各指标变化不显著，请检查实验期是否足够长。';
    }
    if (variable === 'demandShock') {
      const gdp = pick('GDP（日名义）'), cpi = pick('物价 CPI');
      const parts = [];
      if (gdp && gdp.d != null) parts.push(`总需求与销量${gdp.d > 0 ? '上升' : '下降'}（GDP ${gdp.d > 0 ? '+' : ''}${Math.abs(pct(gdp.a, gdp.b)).toFixed(0)}%）`);
      if (cpi && cpi.d != null) parts.push(`物价 ${cpi.d > 0 ? '随需求走高' : '随需求回落'}（CPI ${cpi.d > 0 ? '+' : ''}${Math.abs(pct(cpi.a, cpi.b)).toFixed(0)}%）`);
      if (parts.length) return `提高消费倾向后，${parts.join('、')}——需求乘数放大了总需求，是"拉动内需"的直观演示。`;
      return '消费倾向调整后需求变化不明显，请检查实验期是否足够长。';
    }
    if (variable === 'M') {
      const cpi = pick('物价 CPI'), gdp = pick('GDP（日名义）');
      const parts = [];
      if (cpi && cpi.d != null) parts.push(`物价 ${cpi.d > 0 ? '上行' : '下行'}（CPI ${cpi.d > 0 ? '+' : ''}${Math.abs(pct(cpi.a, cpi.b)).toFixed(0)}%）`);
      if (gdp && gdp.d != null) parts.push(`名义 GDP ${gdp.d > 0 ? '扩张' : '收缩'}（${gdp.d > 0 ? '+' : ''}${Math.abs(pct(gdp.a, gdp.b)).toFixed(0)}%）`);
      if (parts.length) return `公开市场操作${end.M >= base.M ? '注入货币' : '回笼货币'}后，${parts.join('、')}——货币量变化通过支出渠道传导到物价与产出，是"货币数量论"的经验演示。`;
      return '货币供给调整后指标变化不显著，请检查实验期是否足够长。';
    }
    return '本次实验改变了多个变量，或实验期内环境波动较大——请严格对照纪律，一次只改一个变量后再对比。';
  }

  /* 构建完整报告对象 */
  function buildExperimentReport(baseline, end, log) {
    const base = baseline || {};
    const fin = end || {};
    const lg = log || {};
    const variable = changedVariable(base, fin);
    const rows = tableRows(base, fin);

    // 变量区展示（改动值高亮）
    const varRows = [
      { k: '关税 %', a: base.tariff, b: fin.tariff, d: (fin.tariff || 0) - (base.tariff || 0) },
      { k: '消费倾向 ×', a: base.demandShock, b: fin.demandShock, d: (fin.demandShock || 0) - (base.demandShock || 0) },
      { k: '货币供给 M', a: base.M, b: fin.M, d: (fin.M || 0) - (base.M || 0) },
    ];

    const phenomenon = autoPhenomenon(variable, rows);
    const theories = (lg.theories || []).slice(0, 5);
    const phaseA = PHASE_LABEL[base.phase] || base.phase || '—';
    const phaseB = PHASE_LABEL[fin.phase] || fin.phase || '—';

    return {
      meta: {
        date: lg.date || new Date().toISOString().slice(0, 10),
        student: '',                                  // 留白
        purpose: '',                                  // 留白
        variable,
        variableLabel: NAMES[variable] || '多变量/未识别',
        variableDesc: variable === 'tariff'
          ? `关税（${(base.tariff * 100).toFixed(0)}% → ${(fin.tariff * 100).toFixed(0)}%）`
          : variable === 'demandShock'
            ? `消费倾向（×${base.demandShock} → ×${fin.demandShock}）`
            : variable === 'M'
              ? `货币供给（${fmt(base.M)} → ${fmt(fin.M)}）`
              : '（未识别单一变量）',
        era: fin.era || base.era || 'modern',
        days: `${base.day || 0} → ${fin.day || 0}`,
        runDays: (fin.day || 0) - (base.day || 0),
      },
      baseline: Object.assign({}, base),
      end: Object.assign({}, fin),
      varRows,
      rows,
      phaseA, phaseB,
      phenomenon,
      theories,
      events: (lg.events || []).slice(-40),
      decisionCount: lg.decisionCount || 0,
    };
  }

  /* Markdown 报告（7 节模板，目的/结论留白给学生） */
  function buildExperimentMarkdown(report) {
    const m = report.meta;
    const L = [];
    L.push('# 经济学课堂实验报告');
    L.push('');
    L.push('实验日期：' + m.date + '　实验者：____________（留白填写）');
    L.push('');
    L.push('## 1. 实验目的');
    L.push('（留白，学生填写：想验证什么经济学结论？）');
    L.push('');
    L.push('## 2. 实验变量');
    L.push('本次只改变量 = **' + m.variableLabel + '**：' + m.variableDesc + '，其余条件固定。');
    L.push('> 对照组纪律：先记基准 → 只改一个变量 → 跑实验期 → 对比。');
    L.push('');
    L.push('## 3. 数据对比（基准 vs 实验期）');
    L.push('');
    L.push('| 指标 | 基准（D' + report.baseline.day + '） | 实验期（D' + report.end.day + '） | 变化 |');
    L.push('|---|---|---|---|');
    for (const r of report.varRows) {
      const a = typeof r.a === 'number' ? fmt(r.a) : r.a;
      const b = typeof r.b === 'number' ? fmt(r.b) : r.b;
      L.push('| ' + r.k + ' | ' + a + ' | ' + b + ' | ' + (r.d != null && Math.abs(r.d) > 1e-9 ? deltaText(r.a, r.b) : '—') + ' |');
    }
    for (const r of report.rows) {
      L.push('| ' + r.k + ' | ' + fmt(r.a) + ' | ' + fmt(r.b) + ' | ' + r.delta + ' |');
    }
    L.push('');
    L.push('## 4. 现象观察');
    L.push(report.phenomenon);
    L.push('');
    L.push('## 5. 对应理论');
    if (report.theories.length) {
      for (const t of report.theories) L.push('- **' + t.title + '**' + (t.book ? '（' + t.book + '）' : '') + (t.explain ? '：' + t.explain : ''));
    } else {
      L.push('（本局尚未命中课本理论；可结合本报告现象在课本中查找对应章节，或尝试更大幅度的参数变化）');
    }
    L.push('');
    L.push('## 6. 你的结论');
    L.push('（留白，学生填写：实验结果验证/否定了什么？为什么？）');
    L.push('');
    L.push('## 7. 附录：实验期事件流');
    L.push('');
    if (report.events.length) {
      for (const ev of report.events) {
        const txt = ev.type === 'causal' ? (ev.trigger || '') : (ev.msg || '');
        L.push('- D' + (ev.day != null ? ev.day : '?') + '：' + txt);
      }
    } else {
      L.push('（实验期内无显著事件）');
    }
    L.push('');
    L.push('---');
    L.push('*由Econverse全球经济模拟沙盘 对照实验面板自动生成 · 时代：' + m.era + ' · 实验期 ' + m.runDays + ' 天*');
    return L.join('\n');
  }

  /* 对比表 CSV（喂第 3 档讲义） */
  function buildExperimentCSV(report) {
    const m = report.meta;
    const head = ['指标', '基准', '实验期', '变化', '时代', '实验期天数'];
    const rows = [];
    for (const r of report.varRows) {
      rows.push([r.k, fmt(r.a), fmt(r.b), (r.d != null && Math.abs(r.d) > 1e-9 ? deltaText(r.a, r.b) : '—'), m.era, m.runDays]);
    }
    for (const r of report.rows) {
      rows.push([r.k, fmt(r.a), fmt(r.b), r.delta, m.era, m.runDays]);
    }
    return head.join(',') + '\n' + rows.map(r => r.join(',')).join('\n');
  }

  root.GP = root.GP || {};
  root.GP.buildExperimentReport = buildExperimentReport;
  root.GP.buildExperimentMarkdown = buildExperimentMarkdown;
  root.GP.buildExperimentCSV = buildExperimentCSV;
})(typeof window !== 'undefined' ? window : globalThis);
