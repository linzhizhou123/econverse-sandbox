/* ============================================================
 * tariff-teach-ui.js — 关税·哈伯格三角【双模式】交互控制器
 *
 * 模式A 实时实验模式：拖滑块 → 图表即时刷新（无动画）；松手 →
 *        底部轻量弹窗「已生成当前关税福利模型…」→ 可点进分步教学。
 * 模式B 情景化教学模式：锁定滑块 → 清空图表 → 从零逐线分步绘制，
 *        右侧讲解面板同步逐句讲解；结束自动解锁并回到模式A。
 *
 * 主沙盘与独立答辩页共用本模块（图表公式走 js/engine/tariff-teach.js）。
 * 传入 DOM 元素 + getModel()，不依赖任何页面私有变量。
 * ============================================================ */
(function (root) {
  'use strict';
  var GP = root.GP = root.GP || {};
  var T = GP.TariffTeach;

  var UI_CSS = [
    '.tt-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(238px,.92fr);gap:14px;align-items:start;}',
    '@media (max-width:860px){.tt-grid{grid-template-columns:1fr;}}',
    '.tt-left{min-width:0;}',
    '.tt-panel{border:1px solid var(--border,rgba(212,175,55,.14));border-radius:6px;background:var(--card,#10141f);padding:12px 14px;}',
    '.tt-head{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:11px;color:var(--muted,#9ca3af);letter-spacing:.04em;}',
    '.tt-badge{padding:2px 8px;border-radius:3px;border:1px solid var(--border-strong,rgba(212,175,55,.26));color:var(--brand,#d4af37);white-space:nowrap;}',
    '.tt-badge.teach{border-color:rgba(96,165,250,.45);color:#93c5fd;}',
    '.tt-title{margin:10px 0 6px;font-size:14.5px;font-weight:600;color:var(--text,#f5f6f8);}',
    '.tt-text{font-size:12.5px;line-height:1.95;color:#c7d0de;min-height:112px;transition:opacity .25s ease;}',
    '.tt-kw{color:#60a5fa;font-weight:600;}',
    /* 按当前真实数据追加的定制说明（定稿正文之外），与正文用虚线分隔 */
    '.tt-dyn{margin-top:9px;padding-top:9px;border-top:1px dashed rgba(148,163,184,.32);',
    '  font-size:12px;line-height:1.85;color:#fbbf24;}',
    '.tt-ctrl{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;}',
    '.tt-btn{padding:7px 14px;font-size:12px;border-radius:4px;cursor:pointer;font-family:inherit;',
    '  background:var(--card2,#1a1f2e);color:var(--text,#f5f6f8);border:1px solid var(--border-strong,rgba(212,175,55,.26));transition:filter .2s,border-color .2s;}',
    '.tt-btn:hover:not(:disabled){filter:brightness(1.25);border-color:var(--brand,#d4af37);}',
    '.tt-btn:disabled{opacity:.4;cursor:not-allowed;}',
    '.tt-btn.primary{background:linear-gradient(180deg,rgba(212,175,55,.22),rgba(212,175,55,.10));color:#f5e6b8;border-color:rgba(212,175,55,.55);}',
    '.tt-progress{height:3px;background:rgba(255,255,255,.09);border-radius:2px;margin-top:12px;overflow:hidden;}',
    '.tt-progress i{display:block;height:100%;width:0;background:var(--brand,#d4af37);transition:width .35s ease;}',
    '.tt-hint{margin-top:8px;font-size:11px;color:var(--muted,#9ca3af);line-height:1.7;}',
    /* 底部轻量教学弹窗 */
    '.tt-toast{position:fixed;left:50%;bottom:84px;z-index:1200;transform:translateX(-50%) translateY(14px);',
    '  display:flex;align-items:center;gap:10px;max-width:min(600px,92vw);padding:10px 12px 10px 16px;',
    '  background:rgba(14,18,28,.97);border:1px solid rgba(212,175,55,.34);border-radius:9px;',
    '  box-shadow:0 10px 34px rgba(0,0,0,.55);opacity:0;pointer-events:none;',
    '  transition:opacity .3s ease, transform .3s ease;}',
    '.tt-toast.show{opacity:1;transform:translateX(-50%) translateY(0);pointer-events:auto;}',
    '.tt-toast .tt-tt{font-size:12.5px;color:#e5e9f2;line-height:1.5;}',
    '.tt-toast .tt-go{white-space:nowrap;padding:7px 14px;font-size:12px;border-radius:4px;cursor:pointer;font-family:inherit;',
    '  background:linear-gradient(180deg,rgba(212,175,55,.26),rgba(212,175,55,.10));color:#f5e6b8;border:1px solid rgba(212,175,55,.5);}',
    '.tt-toast .tt-go:hover{filter:brightness(1.22);}',
    '.tt-toast .tt-x{flex:none;width:22px;height:22px;line-height:1;border-radius:3px;cursor:pointer;font-family:inherit;',
    '  background:transparent;border:1px solid transparent;color:var(--muted,#9ca3af);font-size:14px;}',
    '.tt-toast .tt-x:hover{color:#fff;border-color:var(--border-strong,rgba(212,175,55,.26));}',
    /* 教学模式期间：滑块锁定置灰 */
    'input[type=range].tt-locked{opacity:.42;filter:grayscale(1);cursor:not-allowed;}'
  ].join('\n');

  function inject() {
    if (document.getElementById('tt-teach-ui-css')) return;
    var st = document.createElement('style');
    st.id = 'tt-teach-ui-css';
    st.textContent = UI_CSS;
    document.head.appendChild(st);
  }

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }

  function init(cfg) {
    if (!T) { console.warn('[tariff-teach-ui] 缺少 js/engine/tariff-teach.js'); return null; }
    var dia = cfg.diagram, slider = cfg.slider;
    if (!dia || !slider) { console.warn('[tariff-teach-ui] 缺少图表容器或关税滑块'); return null; }
    inject();
    T.injectCSS();

    var steps = T.STEPS;
    var hold = cfg.stepHold || 1500;      // 每步绘制完成后的停留（ms），按字数再给阅读时间
    var toastMs = cfg.toastMs || 3000;

    /* ── 布局：图表 + 讲解面板 并排 ── */
    var grid = el('div', 'tt-grid');
    dia.parentNode.insertBefore(grid, dia);
    var left = el('div', 'tt-left');
    grid.appendChild(left);
    left.appendChild(dia);

    var panel = el('div', 'tt-panel');
    var head = el('div', 'tt-head');
    var badge = el('span', 'tt-badge', '实时实验模式');
    var stepTag = el('span', 'tt-step', '拖动滑块自由实验');
    head.appendChild(badge); head.appendChild(stepTag);
    var title = el('div', 'tt-title', '关税 · 福利模型');
    var text = el('div', 'tt-text', '拖动左侧关税滑块，供需曲线、价格线与<b class="tt-kw">无谓损失</b>会实时变化。松手后可进入<b class="tt-kw">哈伯格三角</b>分步教学。');
    var ctrl = el('div', 'tt-ctrl');
    var prog = el('div', 'tt-progress', '<i></i>');
    var hint = el('div', 'tt-hint', '');
    panel.appendChild(head); panel.appendChild(title);
    panel.appendChild(text); panel.appendChild(ctrl);
    panel.appendChild(prog); panel.appendChild(hint);
    grid.appendChild(panel);

    /* ── 底部弹窗 ── */
    var toast = el('div', 'tt-toast');
    toast.innerHTML =
      '<span class="tt-tt">已生成当前关税福利模型，点击查看【图形原理分步教学】</span>' +
      '<button class="tt-go" type="button">查看分步教学</button>' +
      '<button class="tt-x" type="button" aria-label="关闭">✕</button>';
    if (cfg.toastBottom) toast.style.bottom = cfg.toastBottom;
    (cfg.toastMount || document.body).appendChild(toast);
    var toastTimer = null;
    function showToast() {
      clearTimeout(toastTimer);
      toast.classList.add('show');
      toastTimer = setTimeout(hideToast, toastMs);
    }
    function hideToast() { clearTimeout(toastTimer); toast.classList.remove('show'); }
    toast.addEventListener('mouseenter', function () { clearTimeout(toastTimer); });
    toast.addEventListener('mouseleave', function () {
      if (toast.classList.contains('show')) toastTimer = setTimeout(hideToast, toastMs);
    });
    toast.querySelector('.tt-x').addEventListener('click', hideToast);
    toast.querySelector('.tt-go').addEventListener('click', function () { hideToast(); start(); });

    /* ── 控制按钮 ── */
    var btnStart = el('button', 'tt-btn primary', '查看分步教学');
    var btnNext = el('button', 'tt-btn', '下一步');
    var btnPause = el('button', 'tt-btn', '暂停');
    var btnReplay = el('button', 'tt-btn', '重播');
    var btnSkip = el('button', 'tt-btn', '跳过');
    [btnStart, btnNext, btnPause, btnReplay, btnSkip].forEach(function (b) {
      b.type = 'button'; ctrl.appendChild(b);
    });

    var st = {
      mode: 'A', i: -1, timer: null, paused: false, diaId: dia.id
    };

    function model() {
      try { return cfg.getModel(); } catch (e) { console.warn('[tariff-teach-ui] getModel 失败', e); return null; }
    }
    function draw(stage, animStage) {
      var wf = model();
      if (!wf) return;
      dia.innerHTML = T.svg(wf, { stage: stage, animStage: animStage });
    }
    function refresh() { draw(7, -1); }

    function setMode(m) {
      st.mode = m;
      var teach = (m === 'B');
      badge.className = 'tt-badge' + (teach ? ' teach' : '');
      badge.textContent = teach ? '情景化教学模式' : '实时实验模式';
      btnStart.style.display = teach ? 'none' : '';
      [btnNext, btnPause, btnReplay, btnSkip].forEach(function (b) {
        b.style.display = teach ? '' : 'none';
      });
      slider.disabled = teach;
      slider.classList.toggle('tt-locked', teach);
      /* 教学期间摘掉图表容器 id，避免主渲染循环覆盖分步图形 */
      if (teach) { if (dia.id) { st.diaId = dia.id; dia.id = ''; } }
      else if (!dia.id && st.diaId) { dia.id = st.diaId; }
      if (cfg.onLock) { try { cfg.onLock(teach); } catch (e) { } }
    }

    function progress(p) { prog.firstElementChild.style.width = Math.round(p * 100) + '%'; }

    function clearTimer() { clearTimeout(st.timer); st.timer = null; }

    /* 按当前真实图形追加的定制说明（定稿正文一字不改，只在其后补一句） */
    function dynHtml(s) {
      if (!s.dyn) return '';
      var extra = '';
      try { var w = model(); extra = w ? (s.dyn(w) || '') : ''; } catch (e) { extra = ''; }
      return extra ? '<div class="tt-dyn">' + T.highlight(extra) + '</div>' : '';
    }

    function showStep(i) {
      st.i = i;
      var s = steps[i];
      draw(s.stage, s.stage);          // 只让当前步的元素带绘制动画
      stepTag.textContent = '第 ' + s.n + ' / ' + steps.length + ' 步';
      title.textContent = '步骤' + s.n + '：' + s.title;
      text.style.opacity = '0';
      setTimeout(function () {
        text.innerHTML = T.highlight(s.text) + dynHtml(s);
        text.style.opacity = '1';
      }, 620);
      progress(i / steps.length);
      if (!st.paused) {
        clearTimer();
        var t = Math.max(hold, Math.min(7000, s.text.length * 90));
        st.timer = setTimeout(function () { next(); }, t);
      }
    }

    function next() {
      clearTimer();
      if (st.i + 1 < steps.length) showStep(st.i + 1);
      else finish();
    }

    function finish() {
      clearTimer();
      st.finishing = true;          // 收尾动画期间，禁止 input 触发的静态重绘把它冲掉
      draw(7, 7);
      stepTag.textContent = '教学完成';
      title.textContent = '教学总结';
      text.innerHTML = T.highlight(T.SUMMARY);
      progress(1);
      setMode('A');
      /* 交还给模式A：恢复引擎接管图表 */
      try { slider.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { refresh(); }
      setTimeout(function () { st.finishing = false; }, 60);
      if (cfg.onFinish) { try { cfg.onFinish(); } catch (e) { } }
    }

    function start() {
      if (st.mode === 'B') return;
      clearTimer();
      setMode('B');
      st.paused = false;
      btnPause.textContent = '暂停';
      dia.innerHTML = '';              // 原有成品图表清空
      draw(0, -1);                     // 只留坐标轴作基准
      hint.textContent = '教学进行中：关税滑块已锁定，图形按 需求曲线 → 供给曲线 → 自由贸易均衡 → 税后价格线 → 差额区域 → 哈伯格三角 逐步绘制。';
      setTimeout(function () { if (st.mode === 'B') showStep(0); }, 420);
    }

    function stopToA() {
      clearTimer();
      setMode('A');
      refresh();
      stepTag.textContent = '拖动滑块自由实验';
      title.textContent = '关税 · 福利模型';
      text.innerHTML = '拖动左侧关税滑块，供需曲线、价格线与<b class="tt-kw">无谓损失</b>会实时变化。松手后可进入<b class="tt-kw">哈伯格三角</b>分步教学。';
      progress(0);
      hint.textContent = '';
    }

    btnStart.addEventListener('click', start);
    btnNext.addEventListener('click', function () { if (st.mode === 'B') { clearTimer(); next(); } });
    btnPause.addEventListener('click', function () {
      if (st.mode !== 'B') return;
      st.paused = !st.paused;
      btnPause.textContent = st.paused ? '继续' : '暂停';
      if (st.paused) clearTimer();
      else { clearTimer(); st.timer = setTimeout(function () { next(); }, Math.max(hold, 1200)); }
    });
    btnReplay.addEventListener('click', function () {
      if (st.mode !== 'B') { start(); return; }
      clearTimer();
      dia.innerHTML = '';
      draw(0, -1);
      st.paused = false; btnPause.textContent = '暂停';
      setTimeout(function () { if (st.mode === 'B') showStep(0); }, 380);
    });
    btnSkip.addEventListener('click', function () { if (st.mode === 'B') finish(); });

    /* ── 模式A：拖动实时刷新；松手弹教学入口 ── */
    slider.addEventListener('input', function () {
      if (st.mode !== 'A') return;
      hideToast();
      if (!st.finishing && cfg.selfRender !== false) refresh();   // 模式A 实时刷新（无动画）
    });
    slider.addEventListener('change', function () {
      if (st.mode !== 'A') return;
      setTimeout(showToast, 350);
    });

    setMode('A');
    /* 可选：初始只画基础层（如答辩页要求「仅显示供需曲线 + 世界价格线」，
     * 不要 消费者剩余 / 政府收入 等填充，也不要有任何损失面积）。 */
    if (cfg.initialStage != null) draw(cfg.initialStage, -1);
    return {
      refresh: refresh, start: start, stop: stopToA, draw: draw,
      state: st, toast: { show: showToast, hide: hideToast }
    };
  }

  GP.TariffTeachUI = { init: init };
})(typeof window !== 'undefined' ? window : globalThis);
