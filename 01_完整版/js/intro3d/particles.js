/* =====================================================================
   Econverse · 3D 粒子星球开场 —— 粒子系统模块
   ---------------------------------------------------------------------
   职责：
     1) 通用「呼吸闪烁」粒子材质（GPU 里算，CPU 不参与，几万粒子也不卡）
     2) 几何生成器：球面点阵 / 星点 / 粒子环 / 文字采样
     3) 组装出：粒子地球、背景星点、环绕粒子环、环绕 3D 文字

   依赖：three.min.js（全局 THREE）、config.js（全局 INTRO_CFG）
   ===================================================================== */
(function (global) {
  'use strict';

  var CFG = global.INTRO_CFG;

  /* 所有呼吸材质都登记在这里，主循环统一推进 uTime */
  var breathMaterials = [];

  /* ───────────────────────── 缓动函数 ───────────────────────── */
  var EASE = {
    linear: function (t) { return t; },
    easeInOutCubic: function (t) {
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    },
    easeOutCubic: function (t) { return 1 - Math.pow(1 - t, 3); },
    easeInOutQuint: function (t) {
      return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
    }
  };

  /* ═══════════════════ 1. 呼吸闪烁粒子材质 ═══════════════════ */

  var VERT = [
    'attribute float aPhase;',   // 每个粒子的随机相位（让闪烁错开，不同步）
    'attribute float aScale;',   // 每个粒子的尺寸扰动
    'attribute float aTone;',    // 土星条纹：1=亮带，暗带<1（仅地球有效）
    'attribute float aMorph;',   // 流动进度 0~1：被抽去组成 Tab 的粒子随之淡出
    'uniform float uTime;',
    'uniform float uSize;',
    'uniform float uMinSize;',
    'uniform float uBreathAmp;',
    'uniform float uBreathSpeed;',
    'uniform float uBreathBright;',  // 呼吸对「亮度」的影响（1=全效）
    'uniform float uBreathSize;',    // 呼吸对「尺寸」的影响（调 0 = 只闪亮度，最清晰）
    'uniform float uPixelRatio;',
    'uniform float uRefDist;',
    'uniform float uRimEnabled;',
    'uniform vec3  uLightDir;',
    'uniform float uRimMin;',
    'uniform float uRimMax;',
    'varying float vBreath;',
    'varying float vLight;',
    'varying float vHide;',
    'varying float vTone;',
    'void main() {',
    '  vTone = aTone;',
    '  vHide = 1.0 - clamp(aMorph, 0.0, 1.0);',   // 被抽去组 Tab 的粒子逐渐让位
    '  float breath = 1.0 + uBreathAmp * sin(uTime * uBreathSpeed + aPhase);',
    '  vBreath = mix(1.0, breath, uBreathBright);',
    '  float sizeBreath = mix(1.0, breath, uBreathSize);',
    // 轮廓光：把局部法线转到世界空间再与光照方向点乘
    // （这样光固定在世界坐标系里，地球自转时明暗才会正确扫过球面）
    '  vec3 wNormal = normalize(mat3(modelMatrix) * normalize(position));',
    '  float lambert = max(0.0, dot(wNormal, normalize(uLightDir)));',
    '  float rim = mix(uRimMin, uRimMax, pow(lambert, 0.85));',
    '  vLight = mix(1.0, rim, uRimEnabled);',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    // uRefDist：pointSize 的基准距离。离得越近粒子越大（正常透视），不会糊成一团。
    // uMinSize：低于这个像素数的粒子会被抹成半透明糊点，所以强制托底 —— 这是清晰度关键之一。
    '  float px = uSize * aScale * sizeBreath * vHide * uPixelRatio * (uRefDist / max(0.001, -mv.z));',
    '  gl_PointSize = max(uMinSize * uPixelRatio, px);',
    '  gl_Position = projectionMatrix * mv;',
    '}'
  ].join('\n');

  var FRAG = [
    'uniform vec3  uColor;',
    'uniform vec3  uBandDark;',
    'uniform float uOpacity;',
    'uniform float uSoftEdge;',   // 粒子边缘羽化宽度（0=硬边最锐利，1=很柔很糊）
    'uniform float uAlphaCut;',   // 低于此透明度直接丢弃（实体混合时必须丢，否则软边会写深度留下脏边）
    'varying float vBreath;',
    'varying float vLight;',
    'varying float vHide;',
    'varying float vTone;',
    // three 的 ColorManagement 把 #hex 转成了线性值，ShaderMaterial 不会自动转回来，
    // 不还原的话整个画面会发灰发暗 —— 这也是「糊」的一大来源。
    'vec3 toSRGB(vec3 c){',
    '  c = max(c, vec3(0.0));',
    '  return mix(pow(c, vec3(1.0/2.4)) * 1.055 - 0.055, c * 12.92, step(c, vec3(0.0031308)));',
    '}',
    'void main() {',
    '  vec2 c = gl_PointCoord - vec2(0.5);',
    '  float d = dot(c, c);',
    '  if (d > 0.25) discard;',                        // 裁成圆形粒子
    // 羽化只发生在最外圈：inner 越接近 0.25 越硬（实心圆点），越接近 0 越糊（雾团）
    '  float inner = mix(0.245, 0.02, uSoftEdge);',
    '  float soft = 1.0 - smoothstep(inner, 0.25, d);',
    // 丢弃只按「形状覆盖度」判断，不能掺进亮度/条纹 —— 否则背光面的粒子会被整颗丢光
    '  if (soft < uAlphaCut) discard;',
    '  float a = soft * uOpacity * vLight * clamp(vBreath, 0.0, 2.0) * vHide;',
    '  if (a <= 0.0) discard;',
    '  vec3 base = uColor * mix(uBandDark, vec3(1.0), vTone);',
    '  gl_FragColor = vec4(toSRGB(base), a);',
    '}'
  ].join('\n');

  /**
   * 创建一个带呼吸闪烁的粒子材质
   * @param {object} o { color, size, opacity, breath:{amp,speed}, rim:{...},
   *                     solid, softEdge, alphaCut, minSize, renderOrder, blending, depthWrite }
   *
   * solid=true  → 实体颗粒（★清晰）：普通混合 + 写深度，前后粒子互相遮挡，
   *               球才有体积感，颗粒之间才有黑色缝隙，点阵质感才出得来。
   * solid=false → 加色发光（柔和但糊）：适合星点、光晕、流光这类「光」本身。
   */
  function createBreathMaterial(o) {
    o = o || {};
    var breath = o.breath || { amp: 0.3, speed: 1.2 };
    var rim = o.rim || {};
    var Q = CFG.crisp || {};

    var softEdge = o.softEdge != null ? o.softEdge : (Q.edgeSoftness != null ? Q.edgeSoftness : 0.3);
    var alphaCut = o.alphaCut != null ? o.alphaCut : (Q.alphaCut != null ? Q.alphaCut : 0.35);
    var minSize  = o.minSize  != null ? o.minSize  : (Q.minPixelSize != null ? Q.minPixelSize : 1.35);
    // 没显式指定的，跟随全局 crisp.solid（星点/光晕/流光会显式传 false）
    var solid = o.solid != null ? o.solid : (Q.solid !== false);

    var mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime:        { value: 0 },
        uSize:        { value: o.size || 2.0 },
        uMinSize:     { value: minSize },
        uColor:       { value: new THREE.Color(o.color || '#ffffff') },
        uBandDark:    { value: new THREE.Color(o.bandDark || '#ffffff') },
        uOpacity:     { value: o.opacity == null ? 0.9 : o.opacity },
        uSoftEdge:    { value: softEdge },
        uAlphaCut:    { value: alphaCut },
        uBreathAmp:   { value: breath.amp == null ? 0.3 : breath.amp },
        uBreathSpeed: { value: breath.speed == null ? 1.2 : breath.speed },
        uBreathBright:{ value: Q.breathBrightness != null ? Q.breathBrightness : 1.0 },
        uBreathSize:  { value: Q.breathSize != null ? Q.breathSize : 0.22 },
        uPixelRatio:  { value: Math.min(global.devicePixelRatio || 1, (CFG.renderer && CFG.renderer.pixelRatioMax) || 2) },
        uRefDist:     { value: (CFG.renderer && CFG.renderer.refDist) || 12.3 },
        uRimEnabled:  { value: rim.enabled ? 1 : 0 },
        uLightDir:    { value: new THREE.Vector3().fromArray(rim.lightDir || [0, 0, 1]) },
        uRimMin:      { value: rim.min == null ? 0.3 : rim.min },
        uRimMax:      { value: rim.max == null ? 1.0 : rim.max }
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      // 实体颗粒必须写深度，否则背面粒子会透过正面粒子叠加 → 整颗星球糊成一团光雾
      depthWrite: solid ? true : false,
      depthTest: o.depthTest !== undefined ? o.depthTest : true,
      blending: o.blending || (solid ? THREE.NormalBlending : THREE.AdditiveBlending)
    });

    breathMaterials.push(mat);
    return mat;
  }

  /** 主循环调用：推进所有呼吸材质的 uTime */
  function updateTime(t) {
    for (var i = 0; i < breathMaterials.length; i++) {
      breathMaterials[i].uniforms.uTime.value = t;
    }
  }

  /* ═══════════════════ 2. 几何生成工具 ═══════════════════ */

  /**
   * Fibonacci 球面分布 —— 让粒子在球面上均匀铺开，不会在两极堆积
   * @returns {Float32Array} 长度 count*3 的坐标数组
   */
  function fibonacciSphere(count, radius, jitter) {
    var arr = new Float32Array(count * 3);
    var golden = Math.PI * (3 - Math.sqrt(5));
    jitter = jitter == null ? 0.012 : jitter;   // 轻微抖动 → 颗粒质感，不是完美球面
    for (var i = 0; i < count; i++) {
      var y = 1 - (i / (count - 1)) * 2;
      var r = Math.sqrt(Math.max(0, 1 - y * y));
      var theta = golden * i;
      var rr = radius * (1 + (Math.random() - 0.5) * 2 * jitter);
      arr[i * 3]     = Math.cos(theta) * r * rr;
      arr[i * 3 + 1] = y * rr;
      arr[i * 3 + 2] = Math.sin(theta) * r * rr;
    }
    return arr;
  }

  /** 给一组坐标附加 aPhase / aScale / aTone / aMorph 属性 */
  function attachAttributes(geo, count, scaleVar) {
    var phase = new Float32Array(count);
    var scale = new Float32Array(count);
    var tone  = new Float32Array(count);      // 默认 1 = 不启用条纹
    var morph = new Float32Array(count);      // 默认 0 = 不参与流动
    scaleVar = scaleVar == null ? 0.45 : scaleVar;
    for (var i = 0; i < count; i++) {
      phase[i] = Math.random() * Math.PI * 2;
      scale[i] = 1 - scaleVar * 0.5 + Math.random() * scaleVar;
      tone[i]  = 1.0;
    }
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    geo.setAttribute('aScale', new THREE.BufferAttribute(scale, 1));
    geo.setAttribute('aTone',  new THREE.BufferAttribute(tone,  1));
    geo.setAttribute('aMorph', new THREE.BufferAttribute(morph, 1));
  }

  /**
   * 把一段文字栅格化成粒子坐标（核心工具：环绕文字、Tab 文字都靠它）
   * 返回归一化点集：x,y ∈ [-0.5, 0.5]，原点在文字中心，y 轴向上为正
   */
  function sampleText(o) {
    var text = o.text || '';
    var W = o.width || 1024;
    var H = o.height || 128;
    var step = o.step || 2;
    var font = o.font || '700 92px sans-serif';
    var gap = o.tailGapPx || 0;

    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d', { willReadFrequently: true });

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 字号自适应：文字宽度超过（画布宽 - 首尾留白）就等比缩，保证绕一圈首尾不糊在一起
    ctx.font = font;
    var baseSize = parseInt((font.match(/(\d+)px/) || [0, 92])[1], 10);
    var maxW = Math.max(80, W - gap);
    var tw = ctx.measureText(text).width;
    if (tw > maxW && tw > 0) {
      var newSize = Math.max(8, Math.floor(baseSize * maxW / tw));
      ctx.font = font.replace(/\d+px/, newSize + 'px');
    }
    ctx.fillText(text, W / 2, H / 2);

    var data = ctx.getImageData(0, 0, W, H).data;
    var pts = [];
    for (var y = 0; y < H; y += step) {
      for (var x = 0; x < W; x += step) {
        var a = data[(y * W + x) * 4 + 3];
        if (a > 110) {
          pts.push({
            x: x / W - 0.5,
            y: -(y / H - 0.5)     // canvas 的 y 向下，翻过来让 3D 的 y 向上
          });
        }
      }
    }
    return pts;
  }

  /* ═══════════════════ 3. 各部件组装 ═══════════════════ */

  /** 背景静态星点（微弱，不抢主体） */
  function buildStars() {
    var c = CFG.stars;
    var n = c.count;
    var pos = new Float32Array(n * 3);
    for (var i = 0; i < n; i++) {
      // 在球壳里随机撒点（方向均匀 + 半径随机）
      var u = Math.random() * 2 - 1;
      var theta = Math.random() * Math.PI * 2;
      var r = c.radiusMin + Math.random() * (c.radiusMax - c.radiusMin);
      var s = Math.sqrt(Math.max(0, 1 - u * u));
      pos[i * 3]     = Math.cos(theta) * s * r;
      pos[i * 3 + 1] = u * r;
      pos[i * 3 + 2] = Math.sin(theta) * s * r;
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    attachAttributes(geo, n, 0.6);

    // 星点是「光」本身，用加色发光；不写深度，被星球自然遮挡
    var mat = createBreathMaterial({
      color: c.color, size: c.size, opacity: c.opacity,
      breath: { amp: c.breathAmp, speed: c.breathSpeed },
      solid: false, softEdge: 0.55, minSize: 1.0
    });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 0;   // 最先画：星球（实体）会盖住它
    return pts;
  }

  /** 粒子地球（主体）：带土星式明暗条纹 */
  function buildEarth() {
    var c = CFG.earth;
    var n = c.particleCount;
    var pos = fibonacciSphere(n, c.radius, 0.014);

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    attachAttributes(geo, n, 0.5);

    // 按纬度生成明暗条纹
    var bands = c.bands || { count: 5, contrast: 0.55, noise: 0.1 };
    var toneArr = geo.attributes.aTone.array;
    var invR = 1 / c.radius;
    for (var i = 0; i < n; i++) {
      var y = pos[i * 3 + 1] * invR;                 // 纬度 [-1,1]
      var stripe = Math.sin(y * bands.count * Math.PI);
      var t = (stripe + 1) * 0.5;                     // [0,1]
      var nse = (Math.random() - 0.5) * bands.noise;
      toneArr[i] = Math.max(0.15, Math.min(1.0,
        bands.contrast + (1 - bands.contrast) * t + nse));
    }
    geo.attributes.aTone.needsUpdate = true;

    var rim = c.rim || {};
    var mat = createBreathMaterial({
      color: c.color, size: c.pointSize, opacity: c.opacity,
      breath: c.breath,
      bandDark: bands.dark || '#5c4d32',
      solid: true,          // ★ 实体颗粒：清晰、有前后遮挡、有体积感
      rim: {
        enabled: rim.enabled,
        lightDir: rim.lightDir,
        min: rim.min,
        max: rim.max
      }
    });

    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 1;    // 先于光晕/航线/星环，让它们能叠在星球表面
    return pts;
  }

  /** 星球外层光晕：均匀的薄球壳粒子，营造边缘辉光 */
  function buildHalo() {
    var c = CFG.earth.halo;
    var r = CFG.earth.radius * c.radius;
    var n = c.count;
    var pos = fibonacciSphere(n, r, 0.08);

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    attachAttributes(geo, n, 0.6);

    // 光晕是「辉光」，必须加色柔化；且在星球之后画，否则会被实体星球整片盖掉
    var mat = createBreathMaterial({
      color: c.color, size: c.size, opacity: c.opacity,
      breath: { amp: 0.2, speed: 0.9 },
      solid: false, softEdge: 1.0, minSize: 2.0
    });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 6;
    return pts;
  }

  /** 环绕粒子环（替代土星环，和地球粒子同风格） */
  function buildRing() {
    var c = CFG.ring;
    var total = c.tubeCount * c.particlesPerTube;
    var pos = new Float32Array(total * 3);
    var k = 0;
    for (var t = 0; t < c.tubeCount; t++) {
      var r = c.radius + (t - (c.tubeCount - 1) / 2) * c.tubeSpread;
      for (var i = 0; i < c.particlesPerTube; i++) {
        var a = (i / c.particlesPerTube) * Math.PI * 2 + Math.random() * 0.01;
        var rr = r + (Math.random() - 0.5) * c.tubeSpread * 0.8;
        pos[k * 3]     = Math.cos(a) * rr;
        pos[k * 3 + 1] = (Math.random() - 0.5) * c.tubeSpread * 0.9;   // 环的纵向厚度
        pos[k * 3 + 2] = Math.sin(a) * rr;
        k++;
      }
    }
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    attachAttributes(geo, total, 0.5);

    var mat = createBreathMaterial({
      color: c.color, size: c.pointSize, opacity: c.opacity, breath: c.breath,
      solid: true           // 环也是实体颗粒：前段自然遮住星球，后段被星球遮住
    });
    var pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 3;
    return pts;
  }

  /**
   * 环绕 3D 文字：把文字栅格化后「卷」到圆环上
   * 文字横向 → 环的角度；文字纵向 → 环上的立体高度
   */
  function buildRingText() {
    var c = CFG.ringText;
    var pts = sampleText({
      text: c.content, font: c.font,
      width: c.canvasWidth, height: c.canvasHeight,
      step: c.sampleStep, tailGapPx: c.tailGapPx
    });

    var n = pts.length;
    var pos = new Float32Array(n * 3);
    var r = CFG.ring.radius + c.radiusOffset;
    for (var i = 0; i < n; i++) {
      // 取负号很关键：否则文字转到靠近相机那一段会变成「从右往左」的反字。
      // 环上 θ=90° 处最靠近相机，该处切向朝 -x，所以文字要逆着 θ 排才正读。
      var theta = -pts[i].x * Math.PI * 2;   // 文字左右 → 绕环一圈
      var h = pts[i].y * c.height3D;         // 文字上下 → 环上的高度
      pos[i * 3]     = Math.cos(theta) * r;
      pos[i * 3 + 1] = h;
      pos[i * 3 + 2] = Math.sin(theta) * r;
    }

    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    attachAttributes(geo, n, 0.35);

    var mat = createBreathMaterial({
      color: c.color, size: c.pointSize, opacity: c.opacity, breath: c.breath,
      solid: true           // 文字要能读得清，必须实体硬边
    });
    var obj = new THREE.Points(geo, mat);
    obj.frustumCulled = false;
    obj.renderOrder = 4;
    return obj;
  }

  /* ───────────────────────── 导出 ───────────────────────── */
  global.INTRO_Particles = {
    EASE: EASE,
    materials: breathMaterials,
    createBreathMaterial: createBreathMaterial,
    updateTime: updateTime,
    fibonacciSphere: fibonacciSphere,
    attachAttributes: attachAttributes,
    sampleText: sampleText,
    buildStars: buildStars,
    buildEarth: buildEarth,
    buildHalo: buildHalo,
    buildRing: buildRing,
    buildRingText: buildRingText
  };
})(window);
