/* ============================================================
 * world-map.js — 「全球贸易」活地图（节点拓扑 + 实时数据 + 航线）
 *
 * 把「4 国卡片列表」升级为接引擎实时数据的节点拓扑地图：
 *   本国居中 + 4 国按亲密度着色 + 海运航线 + 在途货流动 +
 *   点击节点弹出国家概况（禀赋/市场势力/建厂状态），并同步下方操作区。
 *   地图是「选择器 + 状态显示器」，不新增经济逻辑。
 *   运费/关税/CIF 等成本查询由「运输」子页签（transport.js）独揽，本页不重复展示。
 *
 * 纪律：
 *   - 不引用 main.js / story-ui.js 的局部 engine；
 *   - 所有数字来自 GP.WORLD_COUNTRIES + DOM 反读活值（运价指数/汇率/关税/份额）；
 *   - 不写任何经济副作用、不触账本；
 *   - 不删/改现有 DOM 的 id / data-*（#worldCountries #worldShipments #worldBop #wCountry 等全部保留）。
 *   - 合规：节点拓扑示意图，不使用真实国界。
 *
 * opts 支持：
 *   { modeLock: 'sea' }  → 第 1 档 ch9 用：固定海运（地图默认即海运，无方式切换）
 *   { big: false }       → 第 3 档大字化预留
 * ============================================================ */
(function () {
  'use strict';
  const GP = window.GP;
  if (!GP) return;

  const $ = (id) => document.getElementById(id);

  /* ---------- 常量（海运为地图默认航线；系数与引擎 world.TRANSIT_MODE 一致） ---------- */
  const MODE_TABLE = {
    air:  { name: '空运', icon: '✈',  speedLabel: '1–2 天',  priceMult: 2.0, transitMult: 0.4, insuranceMult: 1.4, capTons: 100,   desc: '快·贵·限 100t' },
    sea:  { name: '海运', icon: '🚢', speedLabel: '5–15 天', priceMult: 1.0, transitMult: 1.0, insuranceMult: 1.0, capTons: 20000, desc: '慢·便宜·限 2万t' },
    land: { name: '陆运', icon: '🚂', speedLabel: '3–8 天',  priceMult: 0.9, transitMult: 0.7, insuranceMult: 1.0, capTons: 5000,  desc: '中·中·限 5000t' },
  };
  const STANCE_DEFAULT = { resource: 'friendly', labor: 'neutral', capital: 'rival', tech: 'hostile' };
  const STANCE_LABEL = { domestic: '国内', friendly: '友好', neutral: '中立', rival: '疏远', hostile: '紧张' };
  // 亲密度配色（深色风；底/边）
  const STANCE_COLOR = {
    friendly: { fill: '#27500A', stroke: '#C0DD97' },   // 友好 绿
    neutral:  { fill: '#633806', stroke: '#FAC775' },   // 中立 金
    rival:    { fill: '#712B13', stroke: '#F0997B' },   // 疏远 橙
    hostile:  { fill: '#791F1F', stroke: '#F09595' },   // 紧张 红
  };
  // 航线样式（方式 = 视觉语言）
  const MODE_LINE = {
    air:  { stroke: '#7fd17f', dash: '',            kind: 'curve', label: '1–2 天' },
    sea:  { stroke: '#5b8dc9', dash: '6 4',         kind: 'curve', label: '5–15 天' },
    land: { stroke: '#d4af37', dash: '',            kind: 'poly',  label: '3–8 天' },
  };
  // 节点坐标（风格化，非真实位置）
  const NODE_POS = { resource: [120, 90], labor: [520, 90], capital: [520, 290], tech: [120, 290] };
  const HOME_POS = [320, 190];
  const NODE_W = 140, NODE_H = 54;

  const COUNTRIES = GP.WORLD_COUNTRIES || [];
  const GOODS = ['wheat', 'flour', 'bread', 'pastry'];
  const GOOD_LABEL = GP.WORLD_GOOD_LABEL || { wheat: '小麦', flour: '面粉', bread: '面包', pastry: '糕点' };

  /* ---------- 内部状态 ---------- */
  let curMode = 'sea';
  let curCountry = null;
  let opts = {};
  let shipAnim = [];        // {countryId, progress, speed, done}

  /* ---------- 亲密度（4 国固定禀赋） ---------- */
  function stanceOf(countryId) {
    const c = COUNTRIES.find(x => x.id === countryId);
    return c ? (STANCE_DEFAULT[c.type] || 'neutral') : 'neutral';
  }

  /* 该国比较优势品（world.js 同逻辑：4 商品成本最低者） */
  function advantageOf(c) {
    let best = null, bv = Infinity;
    for (const g of GOODS) { const v = GP.domesticCost(c, g); if (v < bv) { bv = v; best = g; } }
    return best;
  }

  /* 份额（我/本——引擎 world.share 只含我方/本土）：
   * 优先读引擎快照 window.__gp；兜底从 #worldCountries 的 .wc-share data-my/data-home 反读。 */
  function liveShare(countryId) {
    try {
      const g = window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null;
      if (g && g.snapshot) {
        const w = g.snapshot().world;
        if (w && w.share && w.share[countryId]) {
          const s = w.share[countryId];
          return { my: s.my, home: s.home };
        }
      }
    } catch (_) { /* 快照不可用则走 DOM 兜底 */ }
    const cc = $('worldCountries');
    if (!cc) return null;
    const c = COUNTRIES.find(x => x.id === countryId);
    if (!c) return null;
    const card = Array.from(cc.querySelectorAll('.wc')).find(x => x.textContent.indexOf(c.name) !== -1);
    if (!card) return null;
    const shareEl = card.querySelector('.wc-share');
    if (!shareEl) return null;
    return { my: shareEl.dataset.my, home: shareEl.dataset.home };
  }

  /* 在途货（从 #worldShipments 的 .ws 反读） */
  function liveShipments() {
    const box = $('worldShipments');
    if (!box) return [];
    const out = [];
    box.querySelectorAll('.ws').forEach(el => {
      const h = el.querySelector('.ws-h');
      if (!h) return;
      const txt = h.textContent;
      const m = txt.match(/→\s*([^\s<]+)/);
      const daysEl = el.querySelector('.ws-days');
      const daysTxt = daysEl ? daysEl.textContent : '';
      const daysM = daysTxt.match(/还有\s*(\d+)\s*天/);
      if (!m) return;
      const c = COUNTRIES.find(x => x.name === m[1]);
      if (!c) return;
      out.push({
        countryId: c.id,
        side: /出口/.test(txt) ? 'export' : 'import',
        daysLeft: daysM ? Number(daysM[1]) : 0,
        done: /已送达/.test(daysTxt),
      });
    });
    return out;
  }

  /* ---------- SVG 路径工具 ---------- */
  function pathFor(countryId) {
    const p = NODE_POS[countryId] || NODE_POS.resource;
    const [hx, hy] = HOME_POS;
    const [tx, ty] = p;
    const dx = tx - hx, dy = ty - hy;
    const len = Math.sqrt(dx * dx + dy * dy);
    const bulge = Math.min(Math.abs(dx) * 0.22, 46) + 14;
    if (MODE_LINE[curMode].kind === 'poly') {
      // 陆运折线：两个拐点
      const mx = (hx + tx) / 2, my = (hy + ty) / 2 - bulge;
      const kx = mx + dy * 0.25, ky = my - dx * 0.25;
      return { d: `M ${hx} ${hy} L ${kx} ${ky} L ${tx} ${ty}`, len };
    }
    // 空/海运曲线
    const cx = (hx + tx) / 2, cy = (hy + ty) / 2 - bulge;
    return { d: `M ${hx} ${hy} Q ${cx} ${cy} ${tx} ${ty}`, len };
  }

  /* ---------- 渲染：地图 ---------- */
  function renderWorldMap(svg, o) {
    opts = o || opts;
    if (!svg) svg = $('worldMap');
    if (!svg) return;
    const NS = 'http://www.w3.org/2000/svg';
    const W = 640, H = 380;
    let html = '';

    // 背景网格（淡经纬）
    for (let x = 0; x <= W; x += 64) html += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="rgba(255,255,255,0.04)"/>`;
    for (let y = 0; y <= H; y += 64) html += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="rgba(255,255,255,0.04)"/>`;
    // 中央十字参考（淡）
    html += `<line x1="${W/2}" y1="0" x2="${W/2}" y2="${H}" stroke="rgba(255,255,255,0.05)"/><line x1="0" y1="${H/2}" x2="${W}" y2="${H/2}" stroke="rgba(255,255,255,0.05)"/>`;

    // 航线（本国 → 各国，按当前方式）
    const line = MODE_LINE[curMode];
    for (const c of COUNTRIES) {
      const p = pathFor(c.id);
      const dashAttr = line.dash ? ` stroke-dasharray="${line.dash}"` : '';
      html += `<path d="${p.d}" fill="none" stroke="${line.stroke}" stroke-width="1.5"${dashAttr} opacity="0.55"/>`;
      // 方式时间标签（本国侧）
      const lbl = textOnPath(c.id, 0.12, line.label);
      html += lbl;
    }

    // 本国节点（中心，蓝色系）
    html += nodeHTML('home', '🏠', '本国', '你的店', '#1e3a5f', '#6f9fd8', HOME_POS[0], HOME_POS[1], false);

    // 4 国节点
    for (const c of COUNTRIES) {
      const st = stanceOf(c.id);
      const col = STANCE_COLOR[st] || STANCE_COLOR.neutral;
      const adv = advantageOf(c);
      const advPrice = adv ? GP.domesticCost(c, adv) : 0;
      const sel = curCountry === c.id;
      html += nodeHTML(c.id, c.flag, c.name, STANCE_LABEL[st] + ' · ' + (GOOD_LABEL[adv] || adv) + ' ' + advPrice.toFixed(2),
        col.fill, col.stroke, NODE_POS[c.id][0], NODE_POS[c.id][1], sel);
    }

    // 在途点（航线上流动圆点 + 剩余天数）
    const ships = liveShipments();
    shipAnim = ships.map(s => {
      const c = COUNTRIES.find(x => x.id === s.countryId);
      const total = c ? Math.max(1, Math.round(c.transit * (MODE_TABLE[curMode].transitMult))) : 1;
      const prog = s.done ? 1 : Math.max(0, Math.min(0.94, 1 - s.daysLeft / total));
      return { countryId: s.countryId, side: s.side, daysLeft: s.daysLeft, done: s.done, progress: prog, speed: 0.0009 };
    });
    for (const s of shipAnim) {
      if (s.done) continue;
      const c = COUNTRIES.find(x => x.id === s.countryId);
      const p = pathFor(s.countryId);
      const pos = pointAt(p, s.progress);
      const col = s.side === 'export' ? '#7fd17f' : '#d4af37';
      html += `<circle cx="${pos.x}" cy="${pos.y}" r="5" fill="${col}" opacity="0.9"><title>${s.side === 'export' ? '出口' : '进口'}${GOOD_LABEL[s.countryId] || ''} · 剩余 ${s.daysLeft} 天</title></circle>`;
      const lp = pointAt(p, Math.min(1, s.progress + 0.05));
      html += `<text x="${lp.x}" y="${lp.y - 8}" font-size="11" fill="#9ca3af" text-anchor="middle">剩 ${s.daysLeft} 天</text>`;
    }

    svg.setAttribute('viewBox', '0 0 640 380');
    svg.innerHTML = html;
  }

  function nodeHTML(id, flag, name, sub, fill, stroke, x, y, sel) {
    const cls = 'map-node' + (sel ? ' sel' : '');
    return `
      <g class="${cls}" data-country="${id}" transform="translate(${x - NODE_W / 2}, ${y - NODE_H / 2})">
        <rect width="${NODE_W}" height="${NODE_H}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="${sel ? 1.5 : 1}" opacity="0.92"/>
        <text x="10" y="22" font-size="22">${flag}</text>
        <text x="44" y="22" font-size="14" fill="#f5f6f8" font-weight="700">${name}</text>
        <text x="10" y="42" font-size="11" fill="#c8d4e4">${sub}</text>
      </g>`;
  }

  function textOnPath(countryId, t, label) {
    const c = COUNTRIES.find(x => x.id === countryId);
    if (!c) return '';
    const p = pathFor(countryId);
    const pos = pointAt(p, t);
    return `<text x="${pos.x}" y="${pos.y - 6}" font-size="11" fill="#9ca3af" text-anchor="middle" opacity="0.75">${label}</text>`;
  }

  function pointAt(p, t) {
    const { x, y } = quadPoint(p, Math.max(0, Math.min(1, t)));
    return { x, y };
  }
  /* 从 path.d 反解端点（本国→目标两段控制点） */
  function quadPoint(p, t) {
    // 由 pathFor 的 d 解析：曲线 Q 或折线 L×2
    const nums = p.d.match(/-?\d+(\.\d+)?/g).map(Number);
    if (p.d.includes('Q')) {
      const [hx, hy, cx, cy, tx, ty] = nums;
      const u = 1 - t;
      return {
        x: u * u * hx + 2 * u * t * cx + t * t * tx,
        y: u * u * hy + 2 * u * t * cy + t * t * ty,
      };
    }
    // 折线：两段（t 按 0-0.5-1 分）
    const [hx, hy, kx, ky, tx, ty] = nums;
    if (t < 0.5) {
      const u = 1 - t * 2;
      return { x: hx + (kx - hx) * (1 - u), y: hy + (ky - hy) * (1 - u) };
    }
    const u2 = (t - 0.5) * 2;
    return { x: kx + (tx - kx) * u2, y: ky + (ty - ky) * u2 };
  }

  /* ---------- 国家概况面板（成本查询归「运输」子页签，本面板不含运费/关税表） ---------- */
  function renderMapPanel(id) {
    const panel = $('mapSidePanel');
    if (!panel) return;
    if (!id) { panel.innerHTML = '<div class="mp-empty">← 点击地图上的国家节点，查看该国概况；运费 / 关税 / 到岸价请到「运输」子页签查询</div>'; return; }
    const c = COUNTRIES.find(x => x.id === id);
    if (!c) return;
    const st = stanceOf(id);
    const adv = advantageOf(c);
    const share = liveShare(id);
    let hasFactory = false;
    const cc = $('worldCountries');
    if (cc) {
      const card = Array.from(cc.querySelectorAll('.wc')).find(x => x.textContent.indexOf(c.name) !== -1);
      hasFactory = !!(card && card.querySelector('.wc-fac'));
    }
    panel.innerHTML = `
      <div class="mp-head"><span class="mp-flag">${c.flag}</span><b>${c.name}</b>
        <span class="mp-stance st-${st}">${STANCE_LABEL[st]}</span></div>
      <div class="mp-meta">比较优势：${GOOD_LABEL[adv] || adv}（本国成本 ¥${GP.domesticCost(c, adv).toFixed(2)}）</div>
      <div class="mp-meta">${hasFactory ? '✓ 已建厂：享产地折扣，每日汇回利润' : '未建厂：可在该国投资建厂（享产地折扣）'}</div>
      <div class="mp-share">市场势力：${share ? `我 ${share.my}% 本 ${share.home}%` : '统计中…'}</div>
      <div class="mp-tip">运费 / 关税 / 到岸价 → 切到「运输」子页签查询；下方按钮可对该国 <b>出口 / 进口 / 建厂</b>。</div>`;
    // 同步原选择器（让下方按钮作用于该国家）
    const sel = $('wCountry');
    if (sel && sel.value !== id) sel.value = id;
  }

  /* ---------- 在途动画（克制：圆点缓动 + 天数文本） ---------- */
  let lastT = 0;
  function animateShips(now) {
    const dt = lastT ? Math.min(0.1, (now - lastT) / 1000) : 0;
    lastT = now;
    let changed = false;
    for (const s of shipAnim) {
      if (s.done) continue;
      s.progress += s.speed * dt * (MODE_TABLE[curMode].transitMult > 1 ? 0.6 : 2.2);
      if (s.progress >= 0.94) s.progress = 0.1;   // 循环流动（到港由 DOM 移除）
      changed = true;
    }
    if (changed) {
      const svg = $('worldMap');
      if (svg) renderWorldMap(svg);
    }
    requestAnimationFrame(animateShips);
  }

  /* ---------- 事件：节点点击 ---------- */
  function bindEvents() {
    const svg = $('worldMap');
    if (svg) svg.addEventListener('click', (e) => {
      const g = e.target.closest('.map-node[data-country]');
      if (!g) return;
      const id = g.dataset.country;
      curCountry = (id === 'home') ? null : id;
      renderWorldMap(svg);
      renderMapPanel(curCountry || '');
    });
  }

  /* ---------- 同步重渲染（MutationObserver） ---------- */
  let scheduled = false;
  function scheduleRender() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; renderAll(); });
  }
  function watch(id) {
    const el = $(id);
    if (!el) return;
    new MutationObserver(scheduleRender).observe(el, { childList: true, attributes: true, subtree: true, characterData: true });
  }

  function renderAll() {
    renderWorldMap($('worldMap'));
    renderMapPanel(curCountry || '');
  }

  function init(o) {
    opts = (typeof window !== 'undefined' && window.__WORLD_MAP_OPTS) || o || opts;
    if (opts.modeLock) curMode = opts.modeLock;
    bindEvents();
    renderAll();
    watch('worldCountries');
    watch('fxRange');
    watch('tariffRange');
    requestAnimationFrame(animateShips);
  }

  window.__renderWorldMap = () => { renderAll(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => init());
  else init();
})();
