/* ============================================================
 * experiment.js — 🧪 对照实验面板（UI 层，零经济副作用）
 *
 * 四步流程状态机：IDLE → BASELINE_SET → RUNNING → READY
 *   ① 记基准（保存引擎状态快照）→ ② 调参数（只改一个变量）
 *   ③ 跑实验期（N 天）→ ④ 出对比报告（基准 vs 实验期 + 结论留白）
 * 三个可调参数：
 *   - 关税：与政策台 #polTariff 同一参数（同步滑块，setPolicy）
 *   - 消费倾向：setDemandShock（需求乘子 0.3~2.0）
 *   - 货币供给：openMarket（央行公开市场操作，外生货币冲击）
 * 纪律：不碰引擎逻辑；报告由 experiment-report.js 纯函数生成。
 * ============================================================ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const GP = window.GP;

  const STATE_LABEL = {
    IDLE: '① 待记基准', BASELINE_SET: '② 基准已记（可调参）',
    RUNNING: '③ 实验进行中…', READY: '④ 实验结束（可出报告）',
  };

  let state = 'IDLE';
  let baseline = null;          // 基准快照
  let endSnap = null;           // 实验期结束快照
  let runDays = 20;             // 实验期天数（10/20/30）
  let runRemain = 0;            // 实验期剩余天数
  let runTimer = null;          // 实验期自动推进定时器
  let expEvents = [];           // 实验期事件流

  function getEngine() {
    try { return window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null; }
    catch (e) { return null; }
  }
  function reRender() { try { if (window.__gp && window.__gp.render) window.__gp.render(); } catch (e) {} }

  /* ---------- 基准/结束快照（全部来自引擎实时数据） ---------- */
  function snapshotExperimentState(e) {
    const s = e.snapshot();
    const tm = e.world.tradeMatrix();
    let exportTotal = 0, importTotal = 0;
    for (const cid in tm) { exportTotal += (tm[cid] && tm[cid].export) || 0; importTotal += (tm[cid] && tm[cid].import) || 0; }
    return {
      day: s.day, era: e.eraId || 'modern',
      fx: s.trade.fx, tariff: s.policy.tariffPct,
      demandShock: e.demandShock,
      M: s.macro.M,
      openMarketNet: e.openMarketNet || 0,
      priceIndex: s.market.priceIndex,
      phase: s.macro.phase,
      exportTotal: Math.round(exportTotal * 100) / 100,
      importTotal: Math.round(importTotal * 100) / 100,
      netExport: Math.round((exportTotal - importTotal) * 100) / 100,
      gdp: s.macro.gdp,
      unemployment: s.macro.unemployment,
      govRevenue: s.accounts.gov,
    };
  }

  /* ---------- 报告构建（纯函数）+ 渲染 ---------- */
  function buildReport() {
    const e = getEngine();
    if (!e || !baseline || !endSnap) return null;
    const rules = (GP.THEORY_RULES || []).filter(r => e.hitTheories.has(r.id));
    const theories = rules.map(r => ({ id: r.id, title: r.title, book: r.book, explain: r.explain }));
    return GP.buildExperimentReport(baseline, endSnap, {
      date: new Date().toISOString().slice(0, 10),
      events: expEvents,
      theories,
      decisionCount: (e.decisionLog || []).length,
    });
  }

  function showReport() {
    const r = buildReport();
    const panel = $('expReportPanel');
    if (!panel || !r) return;
    const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const m = r.meta;
    const rowHtml = (label, a, b, delta, num) => {
      const cls = num ? (delta > 1e-9 ? 'up' : delta < -1e-9 ? 'down' : '') : '';
      return `<tr><td>${label}</td><td>${a}</td><td>${b}</td><td class="${cls}">${delta}</td></tr>`;
    };
    const varRows = r.varRows.map(rr =>
      rowHtml(rr.k, fmt(rr.a), fmt(rr.b), (rr.d != null && Math.abs(rr.d) > 1e-9 ? deltaText(rr.a, rr.b) : '—'), true)
    ).join('');
    const dataRows = r.rows.map(rr => rowHtml(rr.k, fmt(rr.a), fmt(rr.b), rr.delta, typeof rr.a === 'number')).join('');
    const theoryHtml = r.theories.length
      ? r.theories.map(t => '<li><b>' + esc(t.title) + '</b><span class="rv-book">' + esc(t.book || '') + '</span></li>').join('')
      : '<li class="rv-muted">本局尚未命中理论（可尝试更大参数幅度）</li>';
    panel.innerHTML = `
      <div class="rv-head">
        <h2>🧪 对照实验报告 <span class="rv-tag">时代 ${esc(m.era)} · ${m.variableLabel}：${esc(m.variableDesc)} · 实验期 ${m.runDays} 天</span></h2>
        <div class="rv-actions">
          <button id="expExportMd">⬇ 导出 md</button>
          <button id="expExportCsv">⬇ 导出 CSV</button>
          <button id="expClose">✕ 关闭</button>
        </div>
      </div>
      <div class="rv-body">
        <section class="rv-sec">
          <h3>数据对比（基准 D${r.baseline.day} → 实验期 D${r.end.day}）</h3>
          <table class="rv-table">
            <thead><tr><th>指标</th><th>基准</th><th>实验期</th><th>变化</th></tr></thead>
            <tbody>${varRows}${dataRows}</tbody>
          </table>
          <div class="chart-title" style="margin-top:6px">变化列红=上升、绿=下降（中国习惯）。宏观阶段：${esc(r.phaseA)} → ${esc(r.phaseB)}。</div>
        </section>
        <section class="rv-sec"><h3>现象观察</h3><p style="margin:4px 0">${esc(r.phenomenon)}</p></section>
        <section class="rv-sec"><h3>对应理论</h3><ul style="margin:4px 0;padding-left:18px">${theoryHtml}</ul></section>
        <section class="rv-sec"><h3>你的结论</h3><textarea id="expConclusion" rows="3" style="width:100%;box-sizing:border-box;background:transparent;color:inherit;border:1px dashed var(--border);border-radius:6px;padding:6px" placeholder="（留白：写下你的经济学结论——实验结果验证或否定了什么？）"></textarea></section>
      </div>`;
    $('expClose').onclick = () => { panel.classList.remove('open'); };
    $('expExportMd').onclick = () => {
      const text = GP.buildExperimentMarkdown(r) + '\n\n## 6. 你的结论\n' + ($('expConclusion') ? $('expConclusion').value : '');
      downloadBlob('Econverse全球经济模拟沙盘-对照实验报告-' + m.era + '-' + m.variableLabel + '.md', 'text/markdown;charset=utf-8', text);
    };
    $('expExportCsv').onclick = () => {
      downloadBlob('Econverse全球经济模拟沙盘-对照实验数据-' + m.era + '-' + m.variableLabel + '.csv', 'text/csv;charset=utf-8', GP.buildExperimentCSV(r));
    };
    panel.classList.add('open');
  }
  function downloadBlob(name, type, text) {
    const blob = new Blob(['\ufeff' + text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  function fmt(n) {
    if (typeof n !== 'number' || !isFinite(n)) return n == null ? '—' : String(n);
    return Math.round(n * 100) / 100 === n ? String(Math.round(n)) : Number(n).toLocaleString('zh-CN', { maximumFractionDigits: 1 });
  }
  function deltaText(a, b) {
    const d = b - a;
    const pct = Math.abs(a) > 1e-9 ? (d / Math.abs(a) * 100) : 0;
    return d.toFixed(1) + ' (' + (pct >= 0 ? '+' : '') + pct.toFixed(0) + '%)';
  }

  /* ---------- 面板渲染（每次游戏 render 时同步控件） ---------- */
  function renderExperiment() {
    const e = getEngine();
    const card = $('experimentCard');
    if (!card || !e) return;
    const s = e.snapshot();
    const st = $('expState'); if (st) st.textContent = STATE_LABEL[state];
    const days = $('expRunRemain');
    if (days) days.textContent = state === 'RUNNING' ? ('剩余 ' + runRemain + ' 天') : (state === 'READY' ? '已完成' : '—');
    // 消费倾向滑块（引擎值 → 控件）
    const ds = $('expDemandShock');
    if (ds && document.activeElement !== ds) ds.value = e.demandShock;
    const dsV = $('expDemandShockV'); if (dsV) dsV.textContent = '×' + fmt(e.demandShock);
    // 货币供给显示
    const mv = $('expM'); if (mv) mv.textContent = fmt(s.macro.M);
    // 关税同步（与政策台同一参数）
    const t = $('expTariff');
    if (t && document.activeElement !== t) t.value = e.policy.tariffPct;
    const tv = $('expTariffV'); if (tv) tv.textContent = (e.policy.tariffPct * 100).toFixed(0) + '%';
    // 按钮可用性（对照组纪律：先基准后实验；出报告需 READY）
    const btnBase = $('expBtnBase'), btnReset = $('expBtnReset'), btnRun = $('expBtnRun'), btnReport = $('expBtnReport');
    if (btnBase) btnBase.disabled = state === 'RUNNING';
    if (btnReset) btnReset.disabled = state === 'IDLE' || state === 'RUNNING';
    if (btnRun) btnRun.disabled = state !== 'BASELINE_SET' || runTimer !== null;
    if (btnReport) btnReport.disabled = state !== 'READY';
  }

  /* ---------- 四步流程动作 ---------- */
  function recordBaseline() {
    const e = getEngine();
    if (!e) return;
    baseline = snapshotExperimentState(e);
    endSnap = null;
    state = 'BASELINE_SET';
    expEvents = [];
    toast('📌 基准已记录（D' + baseline.day + '）。现在只改一个参数，然后跑实验期。');
    reRender();
  }
  function resetBaseline() {
    baseline = null; endSnap = null; state = 'IDLE'; expEvents = [];
    toast('基准已重置：重新开始一次对照实验（先记基准）。');
    reRender();
  }
  function startRun() {
    const e = getEngine();
    if (!e || !baseline || state !== 'BASELINE_SET' || runTimer) return;
    endSnap = null;
    runRemain = runDays;
    state = 'RUNNING';
    const startDay = e.day;
    const dayBase = baseline.day;
    toast('🧪 实验期开始：' + runDays + ' 天（' + (startDay + 1) + ' → ' + (startDay + runDays) + '）');
    reRender();
    const speed = Math.max(40, Number(($('expSpeed') && $('expSpeed').value) || 120));
    runTimer = setInterval(() => {
      try {
        const eng = getEngine();
        if (!eng) { stopRun(); return; }
        eng.step();
        // 收集实验期事件（从快照 events 增量）
        const evs = eng.snapshot().events || [];
        for (let i = expEvents.length; i < evs.length; i++) expEvents.push(evs[i]);
        expEvents = expEvents.slice(-200);
        runRemain--;
        if (runRemain <= 0 || !eng.player.alive) {
          stopRun();
          endSnap = snapshotExperimentState(eng);
          state = 'READY';
          toast('✅ 实验期结束（D' + dayBase + ' → D' + eng.day + '）。自动弹出对比报告。');
          reRender();
          showReport();
          return;
        }
        reRender();
      } catch (err) { stopRun(); state = 'BASELINE_SET'; toast('实验期中断：' + err.message, false); reRender(); }
    }, speed);
  }
  function stopRun() {
    if (runTimer) { clearInterval(runTimer); runTimer = null; }
  }

  /* ---------- 参数控件（走 command 通道，可被决策日志记录） ---------- */
  function sendCmd(cmd) {
    const e = getEngine();
    if (!e) return;
    const r = e.command('p', cmd);
    toast(r.msg, r.ok);
    reRender();
    return r;
  }

  function bind() {
    const card = $('experimentCard');
    if (!card) return;
    // 实验期天数
    const daysSel = $('expDays');
    if (daysSel) daysSel.onchange = () => { runDays = Number(daysSel.value) || 20; };
    // 按钮
    if ($('expBtnBase')) $('expBtnBase').onclick = recordBaseline;
    if ($('expBtnReset')) $('expBtnReset').onclick = resetBaseline;
    if ($('expBtnRun')) $('expBtnRun').onclick = startRun;
    if ($('expBtnReport')) $('expBtnReport').onclick = showReport;
    // 关税滑块（与政策台 #polTariff 同一参数，双写保持同步）
    const t = $('expTariff');
    if (t) t.oninput = () => {
      const v = Number(t.value);
      const polT = $('polTariff');
      if (polT) polT.value = v;
      const polTV = $('polTariffV'); if (polTV) polTV.textContent = (v * 100).toFixed(0) + '%';
      sendCmd({ type: 'setPolicy', patch: { tariffPct: v } });
      const tv = $('expTariffV'); if (tv) tv.textContent = (v * 100).toFixed(0) + '%';
    };
    // 消费倾向滑块
    const ds = $('expDemandShock');
    if (ds) ds.oninput = () => {
      const v = Number(ds.value);
      const vv = $('expDemandShockV'); if (vv) vv.textContent = '×' + fmt(v);
      sendCmd({ type: 'setDemandShock', level: v });
    };
    // 货币供给：金额输入 + 注入/回笼
    if ($('expBtnInject')) $('expBtnInject').onclick = () => {
      const amt = Math.abs(Math.round(Number(($('expMoney') && $('expMoney').value) || 0)));
      if (!amt) { toast('请输入金额（1000~50000）', false); return; }
      sendCmd({ type: 'openMarket', amount: amt });
    };
    if ($('expBtnWithdraw')) $('expBtnWithdraw').onclick = () => {
      const amt = Math.abs(Math.round(Number(($('expMoney') && $('expMoney').value) || 0)));
      if (!amt) { toast('请输入金额（1000~50000）', false); return; }
      sendCmd({ type: 'openMarket', amount: -amt });
    };
    // 关闭面板按钮（报告抽屉）
    const close = $('expClose');
    if (close) close.onclick = () => { const p = $('expReportPanel'); if (p) p.classList.remove('open'); };
  }

  function toast(msg, ok) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), 2600);
  }

  /* ---------- 挂载：渲染钩子 + 事件绑定 ---------- */
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  // 每次游戏渲染后同步实验面板（主循环 render 由 main.js 调用；此处用轮询兜底+暴露刷新接口）
  window.__renderExperiment = renderExperiment;
  setInterval(() => {
    // 面板隐藏时不刷新；仅在实验相关状态变化时保持控件同步
    const card = $('experimentCard');
    if (card && !card.classList.contains('sub-hide')) renderExperiment();
  }, 800);
  // 主渲染管线刷新（main.js render 末尾调用，无则轮询兜底）
  window.__gp = window.__gp || {};
  const origRender = window.__gp.render;
  window.__gp.render = function () {
    if (origRender) origRender();
    try { renderExperiment(); } catch (e) { /* 静默 */ }
  };
})();
