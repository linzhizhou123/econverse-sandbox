/* =====================================================================
   Econverse · 3D 粒子星球开场 —— 入口编排
   ---------------------------------------------------------------------
   把四个模块串起来：装配场景 → 绑事件 → 跑主循环。
   另外负责降级：没有 THREE / WebGL 初始化失败时，自动切回原来的按钮入口，
   保证任何机器上都进得去沙盘，不会白屏。
   ===================================================================== */
(function (global) {
  'use strict';

  var CFG = global.INTRO_CFG;
  var last = 0;

  /* ═══════════════════ 启动 ═══════════════════ */
  function boot() {
    var container = document.getElementById('planet-stage');
    var Scene = global.INTRO_Scene;
    var Morph = global.INTRO_Morph;

    if (!container) return;

    // 环境自检：three.js / 模块 / WebGL 任一缺失 → 降级成按钮入口
    if (!global.THREE || !Scene || !Morph || !global.INTRO_3D_MODE) {
      degrade('three.js 或 WebGL 不可用');
      return;
    }

    try {
      Scene.init(container);
    } catch (e) {
      console.warn('[INTRO] 3D 初始化失败，已降级：', e);
      degrade('WebGL 初始化失败');
      return;
    }

    Morph.init();
    bindEvents(container);
    revealHint();

    requestAnimationFrame(loop);
  }

  /* ═══════════════════ 主循环 ═══════════════════ */
  function loop(now) {
    var Scene = global.INTRO_Scene;
    var Morph = global.INTRO_Morph;

    if (!last) last = now;
    var dtMs = Math.min(now - last, 50);   // 限幅：切后台再回来不会瞬移
    last = now;

    Morph.update(dtMs);                    // 先更新粒子位置
    Scene.update(dtMs / 1000, now / 1000); // 再推进自转/呼吸并渲染

    requestAnimationFrame(loop);
  }

  /* ═══════════════════ 事件绑定 ═══════════════════ */
  function bindEvents(container) {
    var canvas = global.INTRO_Scene.state.renderer.domElement;
    var Morph = global.INTRO_Morph;
    var touchStart = null;

    function toNdc(clientX, clientY) {
      var r = canvas.getBoundingClientRect();
      return [
        ((clientX - r.left) / r.width) * 2 - 1,
        -((clientY - r.top) / r.height) * 2 + 1
      ];
    }

    canvas.addEventListener('mousemove', function (ev) {
      if (Morph.isStarted()) { canvas.style.cursor = 'default'; return; }
      var n = toNdc(ev.clientX, ev.clientY);
      canvas.style.cursor = Morph.hitTest(n[0], n[1]) ? 'pointer' : 'default';
    });

    canvas.addEventListener('click', function (ev) {
      if (Morph.isStarted()) return;
      var n = toNdc(ev.clientX, ev.clientY);
      if (Morph.hitTest(n[0], n[1])) activate();
    });

    // 触屏：按下记位置、抬起再判定，避免滑动误触
    canvas.addEventListener('touchstart', function (ev) {
      if (Morph.isStarted() || !ev.touches.length) return;
      touchStart = { x: ev.touches[0].clientX, y: ev.touches[0].clientY };
    }, { passive: true });

    canvas.addEventListener('touchend', function (ev) {
      if (Morph.isStarted() || !touchStart) return;
      var t0 = touchStart; touchStart = null;
      var tp = ev.changedTouches && ev.changedTouches[0];
      if (!tp) return;
      if (Math.abs(tp.clientX - t0.x) > 12 || Math.abs(tp.clientY - t0.y) > 12) return;
      var n = toNdc(tp.clientX, tp.clientY);
      if (Morph.hitTest(n[0], n[1])) activate();
    }, { passive: true });

    global.addEventListener('resize', function () {
      global.INTRO_Scene.resize();
    });
  }

  /* ═══════════════════ 点击星球 ═══════════════════ */
  function activate() {
    var Morph = global.INTRO_Morph;
    if (Morph.isStarted()) return;

    Morph.state.onDone = function () {
      var hint = document.getElementById('planet-hint');
      if (hint) hint.classList.add('gone');
      document.body.classList.add('tabs-ready');
      var st = document.getElementById('status-text');
      if (st) st.textContent = 'SELECT MODE';
    };

    Morph.start();
    document.body.classList.add('planet-activated');

    var hint = document.getElementById('planet-hint');
    if (hint) hint.classList.add('dim');
  }

  /* ═══════════════════ 引导文案 ═══════════════════ */
  function revealHint() {
    var hint = document.getElementById('planet-hint');
    if (!hint) return;
    hint.textContent = CFG.morph.clickHint;
    setTimeout(function () { hint.classList.add('show'); }, 1100);
  }

  /* ═══════════════════ 降级 ═══════════════════ */
  function degrade(reason) {
    document.body.classList.remove('planet-mode');
    document.body.classList.add('no-webgl');
    console.warn('[INTRO] 已降级为按钮入口，原因：' + reason);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
