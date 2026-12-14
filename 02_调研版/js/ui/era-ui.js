/* ============================================================
 * era-ui.js — 历史时代种子 UI（开局选择 + 局内徽章，零经济副作用）
 *
 * - #eraPicker 开局弹层：默认现代基线 + 3 时代卡（icon/名称/desc/提示）
 * - #eraBadge 顶部徽章：显示当前时代，点击看时代说明
 * - 时代选择写入 localStorage（gp_sandbox_era）：重置世界后自动恢复
 * - 读档恢复：引擎 deserialize 已带 eraId（存档优先），本层只负责 UI 同步
 * 纪律：不改 main.js / engine.js；通过 __gp.getEngine / __gp.render 交互。
 * ============================================================ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const GP = window.GP;
  const KEY = 'gp_sandbox_era';

  let selectedId = 'modern';

  function getEngine() {
    try { return window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null; }
    catch (e) { return null; }
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2400);
  }

  /* ---------- 时代选择弹层 ---------- */
  function buildPicker() {
    const grid = $('eraGrid');
    if (!grid) return;
    const cards = [GP.MODERN_SCENARIO].concat(GP.HISTORY_SCENARIOS || []);
    try { selectedId = localStorage.getItem(KEY) || 'modern'; } catch (e) { selectedId = 'modern'; }
    if (!cards.some(c => c.id === selectedId)) selectedId = 'modern';
    grid.innerHTML = cards.map(c => {
      const isModern = c.id === 'modern';
      const tips = c.tips && c.tips.length
        ? '<div class="tp">💡 ' + c.tips.map(esc).join('<br>') + '</div>' : '';
      return `<div class="era-card ${c.id === selectedId ? 'sel' : ''}" data-era="${c.id}">
        <div class="ic">${c.icon}</div>
        <div class="nm">${esc(c.name)}</div>
        <div class="er">${isModern ? '基线环境' : '历史复现 · ' + esc(c.era)}</div>
        <div class="ds">${esc(c.desc)}</div>
        ${tips}
      </div>`;
    }).join('');
    grid.querySelectorAll('.era-card').forEach(card => {
      card.onclick = () => {
        grid.querySelectorAll('.era-card').forEach(x => x.classList.remove('sel'));
        card.classList.add('sel');
        selectedId = card.dataset.era;
      };
    });
  }

  function applyToEngine(e, id) {
    if (!e || !GP.applyScenario) return { ok: false };
    const r = GP.applyScenario(e, id);
    try { localStorage.setItem(KEY, id); } catch (err) { /* 忽略 */ }
    return r;
  }

  function enterEra() {
    const e = getEngine();
    if (!e) return;
    const r = applyToEngine(e, selectedId);
    toast(r.ok ? '🕰 时代：' + r.msg : r.msg || '时代应用失败', r.ok);
    const picker = $('eraPicker'); if (picker) picker.classList.remove('show');
    if (window.__gp && window.__gp.render) window.__gp.render();
    refreshBadge();
  }

  /* ---------- 顶部徽章 ---------- */
  function eraInfo(id) {
    if (id === 'modern' || !id) return GP.MODERN_SCENARIO;
    return (GP.HISTORY_SCENARIOS || []).find(s => s.id === id) || GP.MODERN_SCENARIO;
  }
  function refreshBadge() {
    const b = $('eraBadge');
    if (!b) return;
    const e = getEngine();
    const id = (e && e.eraId) || 'modern';
    const info = eraInfo(id);
    b.textContent = info.icon + ' ' + info.name;
    b.title = info.desc;
  }
  function showEraInfo() {
    const e = getEngine();
    const id = (e && e.eraId) || 'modern';
    const info = eraInfo(id);
    const tips = info.tips && info.tips.length ? '\n\n💡 ' + info.tips.join('；') : '';
    toast(info.icon + ' ' + info.name + '：' + info.desc + tips);
  }

  /* ---------- 挂载 ---------- */
  function bind() {
    const picker = $('eraPicker');
    if (!picker) return;
    buildPicker();
    if ($('eraEnter')) $('eraEnter').onclick = enterEra;
    if ($('eraSkip')) $('eraSkip').onclick = () => {
      selectedId = 'modern';
      enterEra();
    };
    const badge = $('eraBadge');
    if (badge) badge.onclick = showEraInfo;

    // 包装「重置世界」：重置后重新应用已选时代（btnReset 为 DOM 属性，可安全包装）
    const btn = $('btnReset');
    if (btn && btn.onclick) {
      const orig = btn.onclick;
      btn.onclick = function () {
        orig();
        try {
          const e = getEngine();
          if (e) {
            applyToEngine(e, selectedId);
            refreshBadge();
            if (window.__gp && window.__gp.render) window.__gp.render();
          }
        } catch (err) { /* 忽略 */ }
      };
    }
    // 包装读档恢复：存档自带时代则同步 selectedId（存档优先）
    const gp = window.__gp || (window.__gp = {});
    const origRestore = gp.restoreSave;
    gp.restoreSave = function (data) {
      if (origRestore) origRestore(data);
      try {
        const e = getEngine();
        if (e && e.eraId) selectedId = e.eraId;
        refreshBadge();
      } catch (err) { /* 忽略 */ }
    };

    refreshBadge();

    // 亮点手册深链直达（亮点手册.html「去体验」跳转，或带 #面板/章节深链）：跳过时代选择，默认现代基线
    let fromManual = false;
    try { fromManual = /manual\.html/i.test(document.referrer || ''); } catch (e) { fromManual = false; }
    const deepLinked = !!(location.hash && location.hash.length > 1);
    if (fromManual || deepLinked) {
      selectedId = 'modern';
      const e = getEngine();
      if (e) { try { GP.applyScenario(e, 'modern'); } catch (err) { /* 忽略 */ } }
      refreshBadge();
    } else {
      picker.classList.add('show');   // 页面加载展示（可选换时代；直接开始=现代基线）
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();

  // 轮询同步徽章（引擎被 reset/restore 替换后及时刷新）
  setInterval(() => { try { refreshBadge(); } catch (e) { /* 静默 */ } }, 800);
})();
