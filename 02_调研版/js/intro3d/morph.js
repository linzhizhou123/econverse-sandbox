/* =====================================================================
   Econverse · 3D 粒子星球开场 —— 点击交互 & 粒子重组 Tab 模块
   ---------------------------------------------------------------------
   流程：
     1) 射线命中判定：鼠标左键点到粒子地球主体才触发
     2) 从地球粒子里抽一部分作为「流动粒子」
     3) 每颗粒子走二次贝塞尔：球面起点 → 向外飘散的控制点 → 底部 Tab 目标点
        （起终点扰动为 0、中途最大，所以是「飘出去再聚拢」，不是直线平移）
     4) 粒子飞离的同时，地球上的原粒子用 aMorph 同步淡出，视觉无断裂
     5) 4 个 Tab 依次成型（stagger 错开），成型后铺透明 DOM 热区供点击跳转

   Tab 完全由粒子构成（边框 + 文字都栅格化成粒子），没有平面矢量贴图。
   ===================================================================== */
(function (global) {
  'use strict';

  var CFG = global.INTRO_CFG;
  var P = global.INTRO_Particles;

  var M = {
    points: null,          // 边框粒子层
    textPoints: null,      // 文字粒子层
    parts: [],             // 所有流动粒子
    earthGeo: null,
    rects: [],             // 4 个 Tab 的屏幕归一化矩形
    active: false,
    started: false,
    done: false,
    elapsed: 0,
    total: 0,
    onDone: null,
    raycaster: new THREE.Raycaster(),
    _v2: new THREE.Vector2()
  };

  /* ═══════════════ 初始化（scene.init 之后调用） ═══════════════ */
  function init() {
    var S = global.INTRO_Scene.state;
    M.earthGeo = S.earth.geometry;
    return M;
  }

  /* ═══════════════ 命中判定 ═══════════════ */
  /** ndc: THREE.Vector2(-1~1)；命中星球主体返回 true */
  function hitTest(ndcX, ndcY) {
    var S = global.INTRO_Scene.state;
    M._v2.set(ndcX, ndcY);
    M.raycaster.setFromCamera(M._v2, S.camera);
    // 地球球心恒在世界原点（tilt 只转不平移），用射线到球心距离判定，
    // 比 Points 的 raycast 稳得多（稀疏粒子点云不好命中）
    var d = M.raycaster.ray.distanceToPoint(new THREE.Vector3(0, 0, 0));
    return d < CFG.earth.radius * 1.25;
  }

  /* ═══════════════ Tab 目标点生成 ═══════════════ */

  /** 4 个 Tab 在屏幕上的归一化矩形 */
  function tabRects() {
    var L = CFG.tabs.layout;
    var n = CFG.tabs.items.length;
    var totalW = n * L.width + (n - 1) * L.gap;
    var startX = 0.5 - totalW / 2;
    var bottomSy = 1 - L.bottom;          // sy：0 顶 1 底
    var topSy = bottomSy - L.height;
    var rects = [];
    for (var i = 0; i < n; i++) {
      var x0 = startX + i * (L.width + L.gap);
      rects.push({ x0: x0, x1: x0 + L.width, y0: topSy, y1: bottomSy });
    }
    return rects;
  }

  /** 矩形边框上的均匀采样点（按物理周长分配四条边，避免横竖疏密不一） */
  function borderPoints(rect, count, aspect) {
    var w = (rect.x1 - rect.x0) * aspect;   // 归一化 x 换算成「归一化 y 单位」才等比
    var h = rect.y1 - rect.y0;
    var per = 2 * (w + h);
    if (per <= 0) return [];
    var nH = Math.max(2, Math.round(count * w / per));
    var nV = Math.max(2, Math.round(count * h / per));
    var pts = [], i, t;
    for (i = 0; i < nH; i++) { t = i / nH; pts.push({ sx: rect.x0 + t * (rect.x1 - rect.x0), sy: rect.y0, isText: false }); }
    for (i = 0; i < nV; i++) { t = i / nV; pts.push({ sx: rect.x1, sy: rect.y0 + t * (rect.y1 - rect.y0), isText: false }); }
    for (i = 0; i < nH; i++) { t = i / nH; pts.push({ sx: rect.x1 - t * (rect.x1 - rect.x0), sy: rect.y1, isText: false }); }
    for (i = 0; i < nV; i++) { t = i / nV; pts.push({ sx: rect.x0, sy: rect.y1 - t * (rect.y1 - rect.y0), isText: false }); }
    return pts;
  }

  /** Tab 文字栅格化成粒子坐标（复用粒子模块的采样工具） */
  function textPoints(rect, label, aspect) {
    var st = CFG.tabs.style;
    var sampled = P.sampleText({
      text: label,
      font: st.textFont,
      width: st.textCanvasW,
      height: st.textCanvasH,
      step: st.textSampleStep
    });
    var hy = st.textScale;
    var hx = st.textScale * (st.textCanvasW / st.textCanvasH) / aspect;
    var cx = (rect.x0 + rect.x1) / 2;
    var cy = (rect.y0 + rect.y1) / 2;
    var pts = new Array(sampled.length);
    for (var i = 0; i < sampled.length; i++) {
      pts[i] = {
        sx: cx + sampled[i].x * hx,
        sy: cy - sampled[i].y * hy,      // 采样 y 向上为正，屏幕 sy 向下为正
        isText: true
      };
    }
    return pts;
  }

  /** 汇总成每个 Tab 的目标点（世界坐标 Vector3） */
  function buildTabTargets() {
    var st = CFG.tabs.style;
    var items = CFG.tabs.items;
    var S = global.INTRO_Scene.state;
    var aspect = S.camera.aspect;

    M.rects = tabRects();
    var out = [];
    for (var i = 0; i < items.length; i++) {
      var pts = borderPoints(M.rects[i], st.borderParticles, aspect)
        .concat(textPoints(M.rects[i], items[i].label, aspect));
      var world = new Array(pts.length);
      for (var k = 0; k < pts.length; k++) {
        // 每颗落点加极小抖动 → 粒子线有厚度，是「粒子堆出来的边」而不是一条细线
        var jx = (Math.random() - 0.5) * 0.0024;
        var jy = (Math.random() - 0.5) * 0.0024;
        world[k] = {
          pos: global.INTRO_Scene.screenToWorld(pts[k].sx + jx, pts[k].sy + jy),
          isText: pts[k].isText
        };
      }
      out.push(world);
    }
    return out;
  }

  /* ═══════════════ 触发：点击星球 ═══════════════ */
  function start() {
    if (M.started) return false;
    M.started = true;

    var S = global.INTRO_Scene.state;
    var src = M.earthGeo.attributes.position.array;
    var totalCount = M.earthGeo.attributes.position.count;
    var want = Math.max(1, Math.floor(totalCount * CFG.morph.particleRatio));

    var tabTargets = buildTabTargets();
    var nTabs = tabTargets.length;

    // 等距抽样（Fibonacci 球是等面积分布，等距索引 ≈ 球面均匀抽点）
    var step = totalCount / want;
    var idxList = new Array(want);
    for (var q = 0; q < want; q++) {
      idxList[q] = Math.min(totalCount - 1, Math.floor(q * step + Math.random() * step));
    }

    S.earthSpin.updateWorldMatrix(true, false);
    var mw = S.earthSpin.matrixWorld;

    var perTab = Math.ceil(want / nTabs);
    var borderParts = [], textParts = [];
    var swirl = CFG.morph.swirl;

    for (var i = 0; i < want; i++) {
      var ti = i % nTabs;
      var arr = tabTargets[ti];
      var tgt = arr[Math.floor(i / nTabs) % arr.length];

      var si = idxList[i] * 3;
      var sx = src[si], sy = src[si + 1], sz = src[si + 2];
      // 起点：地球局部坐标 → 世界坐标（自转中的当前位置）
      var wsx = mw.elements[0] * sx + mw.elements[4] * sy + mw.elements[8] * sz + mw.elements[12];
      var wsy = mw.elements[1] * sx + mw.elements[5] * sy + mw.elements[9] * sz + mw.elements[13];
      var wsz = mw.elements[2] * sx + mw.elements[6] * sy + mw.elements[10] * sz + mw.elements[14];

      var dx = tgt.pos.x, dy = tgt.pos.y, dz = tgt.pos.z;

      // 控制点：起点与终点的中点 + 沿球面法线向外推 → 粒子先「脱离球面」再聚拢
      var len = Math.sqrt(wsx * wsx + wsy * wsy + wsz * wsz) || 1;
      var outK = swirl * 2.0;
      var cx = (wsx + dx) * 0.5 + (wsx / len) * outK + (Math.random() - 0.5) * 0.7;
      var cy = (wsy + dy) * 0.5 + (wsy / len) * outK + (Math.random() - 0.5) * 0.7;
      var cz = (wsz + dz) * 0.5 + (wsz / len) * outK + (Math.random() - 0.5) * 0.7;

      // 飘散扰动方向（单位向量 × 幅度），中途最大、首尾归零
      var rx = Math.random() * 2 - 1, ry = Math.random() * 2 - 1, rz = Math.random() * 2 - 1;
      var rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;

      var part = {
        sx: wsx, sy: wsy, sz: wsz,
        cx: cx, cy: cy, cz: cz,
        dx: dx, dy: dy, dz: dz,
        wx: rx / rl, wy: ry / rl, wz: rz / rl,
        wobAmp: 0.35 + Math.random() * 0.75,
        delay: ti * CFG.morph.stagger,
        duration: CFG.morph.duration,
        srcIdx: idxList[i]
      };
      M.parts.push(part);
      (tgt.isText ? textParts : borderParts).push(part);
    }

    // 两组粒子各建一个 Points（边框金色 / 文字浅金）
    M.borderParts = borderParts;
    M.textParts = textParts;
    M.points = buildLayer(borderParts, CFG.tabs.style.borderColor);
    M.textPoints = buildLayer(textParts, CFG.tabs.style.textColor);
    S.scene.add(M.points);
    S.scene.add(M.textPoints);

    M.total = CFG.morph.duration + (nTabs - 1) * CFG.morph.stagger;
    M.active = true;
    M.elapsed = 0;
    return true;
  }

  function buildLayer(parts, color) {
    var st = CFG.tabs.style;
    var n = parts.length;
    var geo = new THREE.BufferGeometry();
    var pos = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) {         // 初始就待在球面起点，避免第一帧闪现
      pos[i * 3] = parts[i].sx;
      pos[i * 3 + 1] = parts[i].sy;
      pos[i * 3 + 2] = parts[i].sz;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    P.attachAttributes(geo, n, 0.4);

    var mat = P.createBreathMaterial({
      color: color,
      size: st.pointSize,
      opacity: st.opacity,
      breath: st.breath,
      solid: true,               // Tab 粒子也要实体硬边，不然飘下来是一团糊光
      softEdge: 0.25
    });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 7;         // 最后画：Tab 在相机最前方，压住星球
    return pts;
  }

  /* ═══════════════ 每帧推进（dtMs 毫秒） ═══════════════ */
  /** 推进一层粒子（边框层 / 文字层各调一次） */
  function stepLayer(layer, parts, easeFn, swirl, morphArr) {
    if (!layer || !parts || !parts.length) return;
    var arr = layer.geometry.attributes.position.array;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var prog = (M.elapsed - p.delay) / p.duration;
      if (prog < 0) prog = 0; else if (prog > 1) prog = 1;
      var e = easeFn(prog);
      var mt = 1 - e;

      // 二次贝塞尔：球面起点 → 外飘控制点 → Tab 落点
      var x = mt * mt * p.sx + 2 * mt * e * p.cx + e * e * p.dx;
      var y = mt * mt * p.sy + 2 * mt * e * p.cy + e * e * p.dy;
      var z = mt * mt * p.sz + 2 * mt * e * p.cz + e * e * p.dz;

      // 飘散扰动：中途最大、首尾归零，所以起终点严丝合缝，中途散得开
      var wob = Math.sin(prog * Math.PI) * p.wobAmp * swirl;
      arr[i * 3]     = x + p.wx * wob;
      arr[i * 3 + 1] = y + p.wy * wob;
      arr[i * 3 + 2] = z + p.wz * wob;

      morphArr[p.srcIdx] = prog;   // 地球上原本那颗粒子同步让位淡出
    }
    layer.geometry.attributes.position.needsUpdate = true;
  }

  function update(dtMs) {
    if (M.active) {
      M.elapsed += dtMs;
      var easeFn = P.EASE[CFG.morph.ease] || P.EASE.easeInOutCubic;
      var swirl = CFG.morph.swirl;
      var morphArr = M.earthGeo.attributes.aMorph.array;

      stepLayer(M.points, M.borderParts, easeFn, swirl, morphArr);
      stepLayer(M.textPoints, M.textParts, easeFn, swirl, morphArr);

      M.earthGeo.attributes.aMorph.needsUpdate = true;

      if (M.elapsed >= M.total) {
        M.active = false;
        M.done = true;
        buildTabCards();
        if (M.onDone) M.onDone();
      }
    }

    // 成型后：粒子文字淡出，让位给清晰的 DOM 卡片文字
    if (M.done && M.textPoints && M.textPoints.material.uniforms.uOpacity.value > 0.02) {
      M.textPoints.material.uniforms.uOpacity.value *= 0.92;
    }
  }

  /* ═══════════════ 成型后：渲染清晰的 DOM Tab 卡片 ═══════════════ */
  function buildTabCards() {
    if (!CFG.tabs.style.hotZone) return;
    var layer = document.getElementById('tab-cards');
    if (!layer) return;
    var items = CFG.tabs.items;
    for (var i = 0; i < M.rects.length && i < items.length; i++) {
      var r = M.rects[i];
      var a = document.createElement('a');
      a.className = 'tab-card';
      a.href = items[i].href;
      a.setAttribute('aria-label', items[i].label + ' · ' + items[i].desc);
      a.style.left = (r.x0 * 100) + '%';
      a.style.top = (r.y0 * 100) + '%';
      a.style.width = ((r.x1 - r.x0) * 100) + '%';
      a.style.height = ((r.y1 - r.y0) * 100) + '%';
      a.innerHTML = '<div class="tc-name">' + items[i].label + '</div>' +
                    '<div class="tc-desc">' + items[i].desc + '</div>';
      // 沿用原有逻辑：进自由沙盘前打全功能解锁标记
      if (items[i].href.indexOf('自由沙盘') >= 0) {
        a.addEventListener('click', function () {
          try { localStorage.setItem('gp_sandbox_force_unlock', '1'); } catch (e) {}
        });
      }
      layer.appendChild(a);
    }
    // 下一帧再淡入，避免与粒子最后一帧冲突造成闪烁
    setTimeout(function () { layer.classList.add('show'); }, 30);
  }

  /* ───────────────────────── 导出 ───────────────────────── */
  global.INTRO_Morph = {
    state: M,
    init: init,
    hitTest: hitTest,
    start: start,
    update: update,
    isDone: function () { return M.done; },
    isStarted: function () { return M.started; }
  };
})(window);
