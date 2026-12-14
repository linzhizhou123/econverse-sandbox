/* ============================================================
 * demo-badge.js — 工具页（课堂对战 / 现象实验室 / 教师演示层）统一角标
 *
 * 这三个页面是单用途工具，本来就没有底部 Tab，硬塞 5 个 Tab 会毁掉它们的布局。
 * 这里只做三件不破坏结构的事：
 *   1. URL 带 ?demo=1 → 绿色「演示模式」角标（与勋章豁免一致）
 *   2. 引擎可用时 → 显示阶段勋章进度 🏅 n/6
 *   3. 右上角常驻「← 返回主入口」，避免在工具页里迷路
 * ============================================================ */
(function (root) {
  'use strict';

  const CSS = `
.demo-badge { position: fixed; left: 10px; bottom: 12px; z-index: 61; font-size: 11px;
  padding: 4px 9px; border-radius: 999px; background: rgba(16,185,129,.16);
  border: 1px solid rgba(16,185,129,.45); color: #6ee7b7; }
.medal-badge { position: fixed; left: 10px; bottom: 40px; z-index: 61; font-size: 11px;
  padding: 4px 9px; border-radius: 999px; background: rgba(212,175,55,.14);
  border: 1px solid rgba(212,175,55,.4); color: var(--gold-l, #f5e6b8); cursor: default; }
.back-home { position: fixed; right: 12px; top: 12px; z-index: 61; font-size: 12px;
  padding: 5px 11px; border-radius: 8px; text-decoration: none;
  background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.16);
  color: var(--text, #e6e9ef); }
.back-home:hover { background: rgba(212,175,55,.16); border-color: var(--brand, #d4af37); }
`;

  function isExempt() {
    try { return /(\?|&)(demo)=/i.test((root.location && root.location.search) || ''); }
    catch (e) { return false; }
  }
  function getEngine() {
    try { return (root.__gp && root.__gp.getEngine) ? root.__gp.getEngine() : null; } catch (e) { return null; }
  }

  function boot() {
    const s = document.createElement('style');
    s.textContent = CSS; s.id = 'demoBadgeCSS';
    document.head.appendChild(s);

    if (isExempt()) {
      const b = document.createElement('div');
      b.className = 'demo-badge';
      b.textContent = '演示 / 测评模式 · 全部板块已解锁';
      document.body.appendChild(b);
    }

    const a = document.createElement('a');
    a.className = 'back-home';
    a.href = '开场（进入界面）.html';
    a.textContent = '← 返回主入口';
    document.body.appendChild(a);

    // 勋章进度角标（引擎可用才显示；工具页通常自己起引擎，取不到就静默）
    const tick = () => {
      const e = getEngine();
      const m = e && e.medals;
      if (!m) return;
      let el = document.getElementById('medalBadge');
      if (!el) {
        el = document.createElement('div');
        el.id = 'medalBadge'; el.className = 'medal-badge';
        document.body.appendChild(el);
      }
      const list = m.list();
      const got = list.filter(x => x.unlocked).length;
      el.textContent = '🏅 阶段勋章 ' + got + '/' + list.length;
      el.title = list.map(x => (x.unlocked ? '✅ ' : '🔒 ') + x.name + '：' + x.target).join('\n');
    };
    tick();
    setInterval(tick, 2000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
