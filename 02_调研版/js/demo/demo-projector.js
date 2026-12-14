/* ============================================================
 * demo-projector.js — 第 3 档（教师演示层）投影视图
 *
 * 学生侧全屏大字：核心指标一行 + 2×2 大曲线 + 大字事件流 + 大字因果链 + 书签备注金条。
 * 数据唯一来源：DemoController.history[]（回放帧）。
 * ============================================================ */
(function (root) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  /* 2×2 大曲线（深色画布 + 绿/金曲线，坐标标签 ≥14px、线宽 ≥2） */
  function drawChart(canvas, series, label, color) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width = canvas.clientWidth || 600;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    // 画布底
    ctx.fillStyle = 'rgba(10,14,24,.6)';
    ctx.fillRect(0, 0, W, H);
    if (!series || series.length < 2) {
      ctx.fillStyle = '#9ca3af'; ctx.font = '16px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('推进后出线', W / 2, H / 2);
      return;
    }
    let lo = Math.min(...series), hi = Math.max(...series);
    if (lo === hi) { lo -= 1; hi += 1; }
    const span = hi - lo; lo -= span * 0.08; hi += span * 0.08;
    const pad = { l: 10, r: 10, t: 10, b: 12 };
    const x = (i) => pad.l + (W - pad.l - pad.r) * i / (series.length - 1);
    const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / (hi - lo));
    // 网格（3 条横线 + 刻度）
    ctx.strokeStyle = 'rgba(122,172,220,.14)'; ctx.lineWidth = 1;
    ctx.font = '14px sans-serif'; ctx.fillStyle = '#9ca3af'; ctx.textAlign = 'left';
    for (let g = 0; g <= 3; g++) {
      const gy = pad.t + (H - pad.t - pad.b) * g / 3;
      ctx.beginPath(); ctx.moveTo(pad.l, gy); ctx.lineTo(W - pad.r, gy); ctx.stroke();
      const v = lo + (hi - lo) * (1 - g / 3);
      ctx.fillText(v >= 10000 ? (v / 10000).toFixed(1) + 'w' : v.toFixed(1), 2, gy + 4);
    }
    // 曲线（绿/金）
    ctx.beginPath();
    series.forEach((v, i) => i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(0), y(v)));
    ctx.strokeStyle = color || '#d4af37'; ctx.lineWidth = 2.5; ctx.stroke();
    // 面积
    ctx.lineTo(x(series.length - 1), H - pad.b); ctx.lineTo(x(0), H - pad.b); ctx.closePath();
    ctx.globalAlpha = 0.12; ctx.fillStyle = color || '#d4af37'; ctx.fill(); ctx.globalAlpha = 1;
    // 标签
    ctx.fillStyle = color || '#d4af37'; ctx.font = 'bold 14px sans-serif';
    ctx.fillText(label || '', pad.l + 4, pad.t + 16);
  }

  /* 讲稿面板：当前讲稿点（现象/机制/提问）+ 讲稿点列表（过去/当前/未来，点击可预览） */
  function renderLecture(ctrl, day) {
    const box = $('lectureCard');
    if (!box) return;
    const sc = ctrl.currentScript();
    const pts = (sc && sc.sp) || [];
    if (!pts.length) { box.style.display = 'none'; return; }
    box.style.display = '';
    // 当前讲稿点：预览态优先，否则取"已到达的最后一个讲稿点"
    const curIdx = ctrl._lecturePreview != null
      ? Math.max(0, Math.min(pts.length - 1, ctrl._lecturePreview))
      : (() => { let last = 0; for (let i = 0; i < pts.length; i++) if (pts[i].atDay <= day) last = i; return last; })();
    const p = pts[curIdx];
    const nowEl = $('lectureNow');
    if (nowEl) nowEl.innerHTML =
      '<div class="lt">D' + p.atDay + ' · ' + esc(p.title) + '</div>' +
      '<div class="lr"><span class="lk">现象</span>' + esc(p.phenomenon) + '</div>' +
      '<div class="lr"><span class="lk">机制</span>' + esc(p.mechanism) + '</div>' +
      '<div class="lr"><span class="lk">提问</span>' + esc(p.question) + '</div>';
    const listEl = $('lectureList');
    if (listEl) {
      listEl.innerHTML = pts.map((pt, i) => {
        const cls = i === curIdx ? 'cur' : (pt.atDay <= day ? 'past' : 'future');
        return '<button class="lp-chip ' + cls + '" data-i="' + i + '"><span class="ld">D' + pt.atDay + '</span>' + esc(pt.title) + '</button>';
      }).join('');
      listEl.querySelectorAll('.lp-chip').forEach(el => {
        el.addEventListener('click', () => {
          ctrl._lecturePreview = Number(el.dataset.i);
          renderLecture(ctrl, day);   // 仅刷新讲稿面板，不重绘图表
        });
      });
    }
  }

  /* 渲染到指定帧（默认最后一帧） */
  function renderFrame(ctrl, idx) {
    const hist = ctrl.history;
    if (!hist.length) return;
    const i = idx == null ? hist.length - 1 : Math.max(0, Math.min(hist.length - 1, idx));
    const f = hist[i];

    // 核心指标（大字）
    setText('bigDay', '第 ' + f.day + ' 天');
    setText('bigPhase', f.phaseLabel || f.phase);
    setText('bigM', 'M ' + fmt0(f.M));
    setText('bigCpi', 'CPI ' + f.cpi);
    setText('bigUnemp', '失业 ' + f.unemp + '%');
    setText('bigGini', '基尼 ' + f.gini);

    // 2×2 大曲线（取全部历史帧）
    drawChart($('chartPI'), hist.map(h => h.cpi), '物价指数 CPI', '#d4af37');
    drawChart($('chartM'), hist.map(h => h.M), '货币总量 M', '#e7c66b');
    drawChart($('chartUnemp'), hist.map(h => h.unemp), '失业率 %', '#dc2626');
    drawChart($('chartCash'), hist.map(h => h.playerCash), '玩家现金', '#5b8dc9');

    // 大字事件流（最近 6 条）
    const evBox = $('bigEvents');
    if (evBox) {
      const evs = (f.events || []).slice(-6).reverse();
      evBox.innerHTML = evs.length
        ? evs.map(ev => '<div class="ev-row"><span class="ev-day">D' + ev.day + '</span>' + esc(ev.msg || ev.trigger || '') + '</div>').join('')
        : '<div class="ev-row muted">无事件</div>';
    }
    // 大字因果链（最近 1 条三段式）
    const causalBox = $('bigCausal');
    if (causalBox) {
      const c = f.causal;
      causalBox.innerHTML = c
        ? '<div class="c-block"><span class="c-k">起因</span>' + esc(c.trigger || '') + '</div>' +
          '<div class="c-block"><span class="c-k">系统反应</span>' + esc(c.response || '') + '</div>' +
          '<div class="c-block"><span class="c-k">你的处境</span>' + esc(c.consequence || '') + '</div>'
        : '<div class="ev-row muted">尚无因果链（推进后出现）</div>';
    }
    // 书签备注：当前帧落在书签日 → 顶部金条
    const noteEl = $('bookmarkNote');
    if (noteEl) {
      const bm = ctrl.bookmarks.find(b => b.day === f.day);
      noteEl.textContent = bm ? '📌 ' + bm.note : '';
      noteEl.style.display = bm ? 'block' : 'none';
    }
    // 守恒红灯
    const cons = $('consBadge');
    if (cons) {
      cons.textContent = ctrl._consViolated ? '⚠ 守恒异常' : '守恒 ✓';
      cons.className = 'cons-badge ' + (ctrl._consViolated ? 'bad' : 'ok');
    }
    // 讲稿面板：当前讲稿点（现象/机制/提问）+ 讲稿点列表
    renderLecture(ctrl, f.day);
    // 时间轴
    renderTimeline(ctrl, i);
  }

  function renderTimeline(ctrl, curIdx) {
    const tl = $('timeline');
    if (!tl) return;
    const n = ctrl.history.length;
    let html = '';
    for (let i = 0; i < n; i++) {
      const bm = ctrl.bookmarks.some(b => b.day === ctrl.history[i].day);
      html += '<span class="tl-pos' + (i === curIdx ? ' cur' : '') + '" data-i="' + i + '"' +
        (bm ? ' style="color:#d4af37;font-weight:700"' : '') + '>' + (bm ? '●' : '·') + '</span>';
    }
    tl.innerHTML = html;
    tl.querySelectorAll('.tl-pos').forEach(el => {
      el.addEventListener('click', () => { if (ctrl.opts && ctrl.opts.onSeek) ctrl.opts.onSeek(Number(el.dataset.i)); });
    });
  }

  function setText(id, txt) { const el = $(id); if (el) el.textContent = txt; }
  function fmt0(n) { return Math.round(n).toLocaleString('zh-CN'); }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  root.GP = root.GP || {};
  root.GP.demoRenderFrame = renderFrame;
})(typeof window !== 'undefined' ? window : globalThis);
