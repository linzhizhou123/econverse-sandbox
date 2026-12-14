/* ============================================================
 * achievements-ui.js — 成就系统 UI（解锁弹卡 + 画廊，零经济副作用）
 *
 * - 消费引擎 pendingAchievements（挂钩点 B 入队）：500ms 轮询
 * - 首次解锁：localStorage['gp_achievements'] 记录 → 弹金色成就卡
 * - 已解锁：不再弹（画廊显示解锁日期）—— 跨局累计，解锁即永久点亮
 * - 与理论弹窗共用队列：理论弹窗可见时成就卡排队等待（成就优先金色主题）
 * - 画廊 #achPanel：12 格，未解锁也显示经济学解释（解释即教学内容）
 * 纪律：localStorage 只在本层使用；引擎判定（checkAll）无头可测。
 * ============================================================ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const GP = window.GP;
  const KEY_ACH = 'gp_achievements';
  const FMT_DAY = ['日', '一', '二', '三', '四', '五', '六'];

  function getEngine() {
    try { return window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null; }
    catch (e) { return null; }
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function loadUnlocked() {
    try { return JSON.parse(localStorage.getItem(KEY_ACH) || '{}'); } catch (e) { return {}; }
  }
  function saveUnlocked(map) {
    try { localStorage.setItem(KEY_ACH, JSON.stringify(map)); } catch (e) { /* 忽略 */ }
  }
  function fmtDate(ts) {
    if (!ts) return '';
    const d = new Date(ts), p = n => n < 10 ? '0' + n : '' + n;
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  /* 与理论弹窗共用队列：理论弹窗开着时，成就卡下轮再弹 */
  function theoryVisible() {
    const p = $('theoryPopup');
    return !!(p && p.style.display === 'flex');
  }

  /* ---------- 解锁弹卡（金色主题） ---------- */
  function showAchievement(a) {
    const pop = $('achPopup');
    if (!pop) return;
    $('achEmoji').textContent = a.icon || '🏆';
    $('achName').textContent = a.name || '';
    $('achDesc').textContent = a.desc || '';
    $('achBook').textContent = '📚 ' + (a.book || '');
    pop.classList.add('show');
  }
  function bindPopup() {
    const ok = $('achOk');
    if (ok) ok.onclick = () => { const p = $('achPopup'); if (p) p.classList.remove('show'); };
  }

  /* ---------- 画廊 ---------- */
  function renderGallery() {
    const grid = $('achGrid');
    if (!grid) return;
    const unlocked = loadUnlocked();
    const rules = GP.ACHIEVEMENTS || [];
    const condText = {
      stagflation: '同时通胀 ≥8% 且进入衰退/萧条',
      money_magician: '一局内 M 增长 ≥50%',
      comparative_apprentice: '从 ≥3 个不同国家完成进口',
      export_champion: '单日出口货值 ≥10000',
      tariff_czar: '关税 ≥30% 且出现无谓损失',
      leverage_knight: '累计借款 ≥50000',
      market_giant: '系统影响力 ≥40%',
      antitrust_target: '被反垄断罚款',
      crisis_survivor: '运价 >2 或银行恐慌时存活',
      cycle_watcher: '经历 ≥3 次阶段切换',
      globalization_engineer: '建成 ≥2 个海外工厂',
      steady_hand: '连续 30 天盈利',
    };
    grid.innerHTML = rules.map(r => {
      const u = unlocked[r.id];
      const open = u ? ' open' : '';
      const date = u ? '<div class="a-date">✅ 解锁于 ' + fmtDate(u.unlockedAt) + '</div>' : '';
      return `<div class="ach-cell ${u ? '' : 'locked'}${open}" data-ach="${r.id}">
        <div class="a-ic">${r.icon}</div>
        <div class="a-nm">${esc(r.name)}</div>
        ${date || '<div class="a-cond">🎯 达成条件：' + esc(condText[r.id] || '（达成条件未知）') + '</div>'}
        <div class="a-desc">${esc(r.desc)}</div>
        <div class="a-book">📚 ${esc(r.book)}</div>
      </div>`;
    }).join('');
    grid.querySelectorAll('.ach-cell').forEach(cell => {
      cell.onclick = () => {
        const was = cell.classList.contains('open');
        grid.querySelectorAll('.ach-cell').forEach(x => x.classList.remove('open'));
        if (!was) cell.classList.add('open');
      };
    });
  }
  function openGallery() {
    renderGallery();
    const p = $('achPanel'); if (p) p.classList.add('open');
  }
  function bindGallery() {
    const close = $('achClose');
    if (close) close.onclick = () => { const p = $('achPanel'); if (p) p.classList.remove('open'); };
    // 顶部「🏆 成就」按钮注入（与复盘报告按钮同位置）
    const host = document.querySelector('.topbar .controls') || document.querySelector('header .controls');
    if (host && !$('btnAch')) {
      const b = document.createElement('button');
      b.id = 'btnAch';
      b.textContent = '🏆 成就';
      b.onclick = openGallery;
      host.appendChild(b);
    }
  }

  /* ---------- 轮询：消费 pendingAchievements ---------- */
  function poll() {
    try {
      const e = getEngine();
      if (!e || !e.pendingAchievements || !e.pendingAchievements.length) return;
      if (theoryVisible()) return;                       // 理论弹窗优先，成就排队
      const a = e.pendingAchievements.shift();
      if (!a || !a.id) return;
      const unlocked = loadUnlocked();
      if (unlocked[a.id]) return;                        // 已解锁：只进画廊，不再弹
      unlocked[a.id] = { unlockedAt: Date.now() };
      saveUnlocked(unlocked);
      showAchievement(a);
    } catch (err) { /* 静默 */ }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { bindPopup(); bindGallery(); });
  } else { bindPopup(); bindGallery(); }
  setInterval(poll, 500);
})();
