/* =====================================================================
   Econverse · 3D 粒子星球开场 —— 场景装配模块
   ---------------------------------------------------------------------
   职责：
     1) 渲染器 / 相机 / 深空舞台
     2) 粒子地球 + 金色航班航线（大圆弧 + 流动光点）
     3) 环绕粒子环 + 环上 3D 文字
     4) 自转 / 环旋转 / 呼吸时间轴的统一推进
     5) 屏幕坐标 ↔ 3D「UI 平面」换算（底部 Tab 落位要用）

   层级：
     earthTilt(倾角) → earthSpin(自转) → [地球粒子, 航线, 流动光点]
     ringTilt(倾角)  → ringSpin(环转)  → [环粒子, 环绕文字]
   ===================================================================== */
(function (global) {
  'use strict';

  var CFG = global.INTRO_CFG;
  var P = global.INTRO_Particles;

  var S = {
    container: null, renderer: null, scene: null, camera: null,
    earthTilt: null, earthSpin: null,
    ringTilt: null, ringSpin: null,
    earth: null, routes: null, flow: null,
    routeCurves: []          // 每条航线的采样点（地球局部坐标）
  };

  /* ───────────── 经纬度 → 球面坐标 ───────────── */
  function latLonToVec3(lat, lon, r) {
    var phi = (90 - lat) * Math.PI / 180;
    var theta = (lon + 180) * Math.PI / 180;
    return new THREE.Vector3(
      -r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(theta)
    );
  }

  /* ───────────── 两点间的大圆弧（略微抬离球面） ───────────── */
  function greatCircle(a, b, c, radius) {
    var segments = c.segments, arcHeight = c.arcHeight, baseLift = c.baseLift || 0;
    var pts = [];
    var omega = Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1));
    var so = Math.sin(omega);
    for (var i = 0; i <= segments; i++) {
      var t = i / segments;
      var p;
      if (so < 1e-6) {
        p = a.clone().lerp(b, t);
      } else {
        p = new THREE.Vector3()
          .addScaledVector(a, Math.sin((1 - t) * omega) / so)
          .addScaledVector(b, Math.sin(t * omega) / so);
      }
      // 中点抬得最高，两端贴回球面 → 自然的航线弧度
      // baseLift：整条弧线相对球面的基础抬升，避开实体星球粒子的深度遮挡
      p.normalize().multiplyScalar(radius * (1 + c.baseLift + c.arcHeight * Math.sin(Math.PI * t)));
      pts.push(p);
    }
    return pts;
  }

  /* ───────────── 航班航线网络（金色发光弧线） ───────────── */
  function buildRoutes() {
    var c = CFG.routes;
    var cityMap = {};
    c.cities.forEach(function (x) { cityMap[x.name] = x; });

    var radius = CFG.earth.radius;
    var positions = [];
    S.routeCurves = [];

    c.links.forEach(function (link) {
      var A = cityMap[link[0]], B = cityMap[link[1]];
      if (!A || !B) return;
      var va = latLonToVec3(A.lat, A.lon, 1).normalize();
      var vb = latLonToVec3(B.lat, B.lon, 1).normalize();
      var curve = greatCircle(va, vb, c, radius);
      S.routeCurves.push(curve);
      for (var i = 0; i < curve.length - 1; i++) {
        positions.push(curve[i].x, curve[i].y, curve[i].z);
        positions.push(curve[i + 1].x, curve[i + 1].y, curve[i + 1].z);
      }
    });

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    var mat = new THREE.LineBasicMaterial({
      color: new THREE.Color(c.color),
      transparent: true,
      opacity: c.brightness,          // ★ 航线亮度
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    var lines = new THREE.LineSegments(geo, mat);
    lines.frustumCulled = false;
    // 星球是实体颗粒（renderOrder 1）且会写深度，航线必须排在它后面才不会被整段盖掉
    lines.renderOrder = 5;
    return lines;
  }

  /* ───────────── 沿航线流动的光点 ───────────── */
  function buildFlowDots() {
    var c = CFG.routes.flowDot;
    var n = S.routeCurves.length;
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    P.attachAttributes(geo, n, 0);
    var mat = P.createBreathMaterial({
      color: c.color, size: c.size, opacity: c.opacity,
      breath: { amp: 0.12, speed: 2.0 },
      solid: false, softEdge: 0.5, minSize: 2.0   // 流光是「光」，加色发光
    });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    return pts;
  }

  function updateFlow(t) {
    var c = CFG.routes.flowDot;
    if (!c.enabled || !S.flow || !S.routeCurves.length) return;
    var arr = S.flow.geometry.attributes.position.array;
    for (var i = 0; i < S.routeCurves.length; i++) {
      var curve = S.routeCurves[i];
      // 每条航线错开出发时间，避免整整齐齐一起跑
      var u = (t * c.speed + i * 0.37) % 1;
      var f = u * (curve.length - 1);
      var i0 = Math.floor(f);
      var i1 = Math.min(curve.length - 1, i0 + 1);
      var fr = f - i0;
      var p0 = curve[i0], p1 = curve[i1];
      arr[i * 3]     = p0.x + (p1.x - p0.x) * fr;
      arr[i * 3 + 1] = p0.y + (p1.y - p0.y) * fr;
      arr[i * 3 + 2] = p0.z + (p1.z - p0.z) * fr;
    }
    S.flow.geometry.attributes.position.needsUpdate = true;
  }

  /* ═══════════════ 屏幕坐标 ↔ UI 平面（底部 Tab 落位） ═══════════════ */

  /** 相机前方 UI 平面的可视尺寸 */
  function uiPlaneSize() {
    var d = CFG.camera.uiPlaneDist;
    var vFov = S.camera.fov * Math.PI / 180;
    var H = 2 * d * Math.tan(vFov / 2);
    return { W: H * S.camera.aspect, H: H, d: d };
  }

  /**
   * 屏幕归一化坐标 → 世界坐标（UI 平面固定在相机前方，相机不动所以它也不动）
   * @param sx 0~1，左 → 右
   * @param sy 0~1，上 → 下
   */
  function screenToWorld(sx, sy) {
    var m = uiPlaneSize();
    var x = (sx - 0.5) * m.W;
    var y = -(sy - 0.5) * m.H;
    var dir = new THREE.Vector3(0, 0, -1).applyQuaternion(S.camera.quaternion);
    var right = new THREE.Vector3(1, 0, 0).applyQuaternion(S.camera.quaternion);
    var up = new THREE.Vector3(0, 1, 0).applyQuaternion(S.camera.quaternion);
    return S.camera.position.clone()
      .addScaledVector(dir, m.d)
      .addScaledVector(right, x)
      .addScaledVector(up, y);
  }

  /* ═══════════════════ 初始化 ═══════════════════ */
  function init(container) {
    S.container = container;
    var r = CFG.renderer;

    S.renderer = new THREE.WebGLRenderer({ antialias: r.antialias });
    S.renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, r.pixelRatioMax));
    S.renderer.setClearColor(new THREE.Color(r.clearColor), 1);
    S.renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(S.renderer.domElement);

    S.scene = new THREE.Scene();
    S.camera = new THREE.PerspectiveCamera(
      CFG.camera.fov,
      container.clientWidth / container.clientHeight,
      0.1, 200
    );
    S.camera.position.fromArray(CFG.camera.position);
    S.camera.lookAt(new THREE.Vector3().fromArray(CFG.camera.lookAt));

    /* 背景星点（不随地球自转） */
    S.scene.add(P.buildStars());

    /* 地球：倾角 → 自转 → [粒子 + 航线 + 流动光点] */
    S.earthTilt = new THREE.Group();
    S.earthTilt.rotation.z = CFG.earth.tiltDeg * Math.PI / 180;
    S.earthSpin = new THREE.Group();
    S.earthTilt.add(S.earthSpin);

    S.earth = P.buildEarth();
    S.earthSpin.add(S.earth);

    S.halo = P.buildHalo();
    S.earthSpin.add(S.halo);

    S.routes = buildRoutes();
    S.earthSpin.add(S.routes);

    S.flow = buildFlowDots();
    S.earthSpin.add(S.flow);

    S.scene.add(S.earthTilt);

    /* 环绕环：倾角 → 旋转 → [环粒子 + 环绕文字] */
    S.ringTilt = new THREE.Group();
    S.ringTilt.rotation.z = CFG.ring.tiltDeg * Math.PI / 180;
    S.ringSpin = new THREE.Group();
    S.ringTilt.add(S.ringSpin);
    S.ringSpin.add(P.buildRing());
    S.ringSpin.add(P.buildRingText());
    S.scene.add(S.ringTilt);

    return S;
  }

  /* ═══════════════════ 每帧推进 ═══════════════════ */
  function update(dt, t) {
    S.earthSpin.rotation.y += CFG.earth.rotationSpeed * dt;
    S.ringSpin.rotation.y += CFG.ring.rotationSpeed * dt;
    updateFlow(t);
    P.updateTime(t);
    S.renderer.render(S.scene, S.camera);
  }

  function resize() {
    if (!S.container || !S.renderer) return;
    var w = S.container.clientWidth, h = S.container.clientHeight;
    if (!w || !h) return;
    S.camera.aspect = w / h;
    S.camera.updateProjectionMatrix();
    S.renderer.setSize(w, h);
  }

  /* ───────────────────────── 导出 ───────────────────────── */
  global.INTRO_Scene = {
    state: S,
    init: init,
    update: update,
    resize: resize,
    screenToWorld: screenToWorld,
    uiPlaneSize: uiPlaneSize,
    setRouteBrightness: function (v) {
      if (S.routes) S.routes.material.opacity = v;
    },
    /** 地球局部坐标 → 世界坐标（自转中，取流动起点要用） */
    earthLocalToWorld: function (v) {
      return v.clone().applyMatrix4(S.earthSpin.matrixWorld);
    }
  };
})(window);
