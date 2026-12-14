/* ============================================================
 * review-ui.js — 复盘报告 UI（部件④ UI 层，零经济副作用）
 *
 * 顶部「📊 复盘报告」按钮 → 全屏抽屉：#reviewPanel
 *  概览 → 宏观阶段轨迹 → 决策×理论对照 → 关键转折点 → 导出 CSV / 关闭
 * 报告本体 buildReview 是纯函数（review.js），可无头测。
 * ============================================================ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function getEngine() {
    try {
      const g = window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null;
      return g;
    } catch (e) { return null; }
  }

  function fmt(n) { return Math.round(Number(n) || 0).toLocaleString('zh-CN'); }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function renderReview() {
    const e = getEngine();
    const panel = $('reviewPanel');
    if (!panel || !e) return;
    let review;
    try {
      review = (window.GP && window.GP.buildReview) ? window.GP.buildReview(e) : null;
    } catch (err) { review = null; }
    if (!review) {
      panel.innerHTML = '<div class="rv-empty" style="text-align:center;padding:48px 20px;line-height:1.8;">'
        + '📭 还没有对局数据'
        + '<span style="display:block;color:rgba(200,210,225,.6);font-size:13px;margin-top:10px;font-weight:300;">先去自由沙盘玩一局，再来查看你的复盘总结。</span>'
        + '<a href="自由沙盘.html" style="display:inline-block;margin-top:18px;padding:10px 24px;border:1px solid #d4af37;border-radius:6px;color:#f5e6b8;text-decoration:none;font-family:var(--serif,#f5e6b8);letter-spacing:.06em;">去自由沙盘玩一局 →</a>'
        + '</div>';
      return;
    }
    const ov = review.overview;
    const phaseTrack = ov.phaseHistory.map(p =>
      '<span class="rv-phase" data-ph="' + esc(p.phase) + '">' + esc(p.phase || '—') + '<i>D' + p.day + '</i></span>'
    ).join(' → ');
    const theoryRows = review.theoriesHit.length
      ? review.theoriesHit.map(t =>
          '<tr><td>D' + t.day + '</td><td><b>' + esc(t.title) + '</b><br><span class="rv-book">' + esc(t.book) + '</span></td>' +
          '<td>' + esc(t.decision) + '</td><td class="rv-ev">' + esc(t.evidence) + '</td></tr>'
        ).join('')
      : '<tr><td colspan="4" class="rv-empty">本局尚未触发任何理论（多做点"大事"：借贷、出口、调政策…）</td></tr>';
    const milestones = review.milestones.length
      ? review.milestones.map(m => '<span class="rv-milestone">D' + m.day + ' · ' + esc(m.desc) + '</span>').join('')
      : '<span class="rv-muted">暂无关键转折</span>';
    const st = review.stats;
    panel.innerHTML = `
      <div class="rv-head">
        <h2>📊 复盘报告 <span class="rv-tag">第 ${ov.days} 天 · 现金 ¥${fmt(ov.finalCash)} · 市占 ${ov.finalShare}</span></h2>
        <div class="rv-actions">
          <button id="rvExport">⬇ 导出 CSV</button>
          <button id="rvClose">✕ 关闭</button>
        </div>
      </div>
      <div class="rv-body">
        <section class="rv-sec"><h3>宏观阶段轨迹</h3><div class="rv-phases">${phaseTrack || '—'}</div></section>
        <section class="rv-sec">
          <h3>决策 × 理论对照（我的哪个操作对应课本哪条）</h3>
          <table class="rv-table">
            <thead><tr><th>天</th><th>理论（出处）</th><th>对应决策</th><th>现象解释</th></tr></thead>
            <tbody>${theoryRows}</tbody>
          </table>
        </section>
        <section class="rv-sec"><h3>关键转折点</h3><div class="rv-milestones">${milestones}</div></section>
        <section class="rv-sec rv-stats">
          <h3>经营统计</h3>
          <span>累计借贷 ¥${fmt(st.totalBorrow)}</span><span>累计还贷 ¥${fmt(st.totalRepay)}</span>
          <span>累计出口 ${fmt(st.totalExport)}</span><span>累计进口 ${fmt(st.totalImport)}</span>
          <span>开分店 ${st.storesBuilt}</span><span>建设施 ${st.facilities}</span>
          <span>上市 ${st.ipo}</span><span>并购 ${st.mna}</span>
        </section>
      </div>`;
    $('rvClose').onclick = () => { panel.classList.remove('open'); };
    $('rvExport').onclick = () => {
      try {
        const csv = (window.GP.buildReviewCSV) ? window.GP.buildReviewCSV(review) : '';
        const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'Econverse全球经济模拟沙盘-复盘报告-Day' + ov.days + '.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } catch (err) { /* 忽略 */ }
    };
  }

  function bindTopButton() {
    // 沙盘顶部栏加「📊 复盘报告」按钮（内嵌 .controls，避免遮挡）
    const host = document.querySelector('.topbar .controls') || document.querySelector('header .controls');
    if (!host || $('btnReview')) return;
    const b = document.createElement('button');
    b.id = 'btnReview';
    b.textContent = '📊 复盘报告';
    b.onclick = () => { renderReview(); const p = $('reviewPanel'); if (p) p.classList.add('open'); };
    host.appendChild(b);
  }

  // 破产 overlay「看复盘报告」按钮（自由沙盘.html overlay 内已有占位按钮，这里补绑定）
  function bindOverlayReview() {
    const b = $('btnReviewFromOverlay');
    if (!b) return;
    b.onclick = () => { renderReview(); const p = $('reviewPanel'); if (p) p.classList.add('open'); };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { bindTopButton(); bindOverlayReview(); });
  } else { bindTopButton(); bindOverlayReview(); }

  // 暴露给外部（story 侧可选调用）
  window.__openReview = function () { renderReview(); const p = $('reviewPanel'); if (p) p.classList.add('open'); };
})();
