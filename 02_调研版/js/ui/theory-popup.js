/* ============================================================
 * theory-popup.js — 理论解释弹窗（部件③，UI 层，零经济副作用）
 *
 * 消费引擎 pendingTheories（挂钩点 C 暴露）：每 500ms 轮询，有则弹第一条。
 * 防刷屏：一条一局一次（引擎 hitTheories）+ 可"不再提示此类"（localStorage muted）。
 * 总开关：gp_theory_enabled='0' 时只记入报告不弹窗。
 * 因果链卡"为什么？→ 看理论"按钮由各页 causal 渲染处新增（见 main.js/story-ui.js）。
 * ============================================================ */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY_MUTED = 'gp_theory_muted';
  const KEY_ENABLED = 'gp_theory_enabled';

  function getEngine() {
    try {
      const g = window.__gp && window.__gp.getEngine ? window.__gp.getEngine() : null;
      return g;
    } catch (e) { return null; }
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }

  function toast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._h);
    t._h = setTimeout(() => t.classList.remove('show'), 2200);
  }

  /* 渲染并弹出理论卡 */
  function showTheory(t) {
    const pop = $('theoryPopup');
    if (!pop) return;
    $('tpBook').textContent = t.book || '';
    $('tpTitle').textContent = t.title || '';
    $('tpExplain').textContent = t.explain || '';
    const deep = $('tpDeep');
    if (deep) {
      deep.style.display = (t.deep || '').trim() ? 'block' : 'none';
      const dt = $('tpDeepText');
      if (dt) dt.textContent = t.deep || '';
    }
    pop.dataset.id = t.id || '';
    pop.style.display = 'flex';
  }

  /* 因果链"为什么？"按钮：按关键词在知识库里找最近理论 */
  function openByKeyword(kw) {
    const rules = (window.GP && window.GP.THEORY_RULES) || [];
    const key = String(kw || '');
    const r = rules.find(x =>
      (x.on || []).some(o => key.includes(o)) ||
      (x.kw || []).some(k => key.includes(k)) ||
      (key.length >= 2 && x.title.includes(key.slice(0, 4)))
    );
    if (r) {
      showTheory({ id: r.id, title: r.title, explain: r.explain, deep: r.deep || '', book: r.book });
    } else {
      toast('暂未收录该现象的理论，去复盘报告看看吧');
    }
  }

  /* 全局委托：.theory-why 按钮 */
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('.theory-why');
    if (!btn) return;
    openByKeyword(btn.dataset.theory || '');
  });

  /* 弹窗按钮 */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindPopup);
  } else bindPopup();
  function bindPopup() {
    const ok = $('tpOk');
    if (ok) ok.onclick = () => { const p = $('theoryPopup'); if (p) p.style.display = 'none'; };
    const mute = $('tpMute');
    if (mute) mute.onclick = () => {
      const p = $('theoryPopup');
      if (!p) return;
      const id = p.dataset.id;
      if (id) {
        try {
          const arr = JSON.parse(localStorage.getItem(KEY_MUTED) || '[]');
          if (!arr.includes(id)) arr.push(id);
          localStorage.setItem(KEY_MUTED, JSON.stringify(arr));
        } catch (e) { /* 忽略 */ }
      }
      p.style.display = 'none';
    };
  }

  /* 轮询：消费 pendingTheories（经引擎，不依赖具体控制器） */
  setInterval(() => {
    try {
      const e = getEngine();
      if (!e || !e.pendingTheories || !e.pendingTheories.length) return;
      if (localStorage.getItem(KEY_ENABLED) === '0') { e.pendingTheories.length = 0; return; } // 总开关关闭：只记录不弹
      const t = e.pendingTheories.shift();
      const muted = JSON.parse(localStorage.getItem(KEY_MUTED) || '[]');
      if (muted.includes(t.id)) return;
      showTheory(t);
    } catch (err) { /* 静默 */ }
  }, 500);
})();
