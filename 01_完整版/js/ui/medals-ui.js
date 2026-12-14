/* ============================================================
 * medals-ui.js — 阶段勋章 UI（荣誉墙 + 解锁播报 + Tab 点亮联动）
 *
 * 与 achievements-ui.js 的分工：
 *   achievements-ui.js = 12 枚知识成就（教学画廊，未解锁也可见，不做门禁）
 *   medals-ui.js       = 6 枚阶段勋章（荣誉墙进度 + 解锁播报 + 点亮底部 Tab）
 *
 * 依赖：页面需预留 <div class="card" id="medalWall"></div>（荣誉墙容器）
 *      · 可选 <div id="medalPopup"></div>（无则自动创建）
 * ============================================================ */
(function (root) {
  'use strict';
  const GP = root.GP || (root.GP = {});

  const CSS = `
/* ===== 荣誉墙 ===== */
#medalWall .mw-head { font-size: 12px; color: var(--muted,#8b93a7); margin-bottom: 10px; line-height: 1.7; }
.mw-row { display: flex; gap: 10px; align-items: flex-start; padding: 9px 0;
  border-bottom: 1px solid rgba(255,255,255,.06); }
.mw-row:last-child { border-bottom: none; }
.mw-ico { flex: 0 0 34px; height: 34px; border-radius: 50%; display: flex; align-items: center;
  justify-content: center; font-size: 17px; background: rgba(255,255,255,.05);
  border: 1px solid rgba(255,255,255,.1); filter: grayscale(1); opacity: .5; transition: all .25s; }
.mw-row.on .mw-ico { filter: none; opacity: 1; background: rgba(212,175,55,.16);
  border-color: var(--brand,#d4af37); box-shadow: 0 0 12px rgba(212,175,55,.35); }
.mw-body { flex: 1; min-width: 0; }
.mw-name { font-size: 13px; font-weight: 600; color: var(--text,#e6e9ef); }
.mw-row:not(.on) .mw-name { color: var(--muted,#8b93a7); }
.mw-target { font-size: 11.5px; color: var(--muted,#8b93a7); margin-top: 2px; line-height: 1.6; }
.mw-row.on .mw-target { color: var(--green-l,#6ee7b7); }
.mw-pg { height: 3px; background: rgba(255,255,255,.1); border-radius: 2px; margin-top: 6px; overflow: hidden; }
.mw-pg i { display: block; height: 100%; background: linear-gradient(90deg, var(--brand,#d4af37), var(--gold,#f5e6b8)); }
.mw-stage { flex: 0 0 auto; font-size: 10.5px; color: var(--muted,#8b93a7); padding-top: 3px; }
.mw-next { margin-top: 12px; padding: 9px 11px; border-radius: 8px; font-size: 12px; line-height: 1.8;
  background: rgba(212,175,55,.08); border: 1px solid rgba(212,175,55,.28); }

/* ===== 解锁播报 ===== */
#medalPopup { position: fixed; inset: 0; z-index: 300; display: none; align-items: center;
  justify-content: center; background: rgba(0,0,0,.55); backdrop-filter: blur(3px); }
#medalPopup.show { display: flex; animation: mwIn .32s ease-out; }
@keyframes mwIn { from { opacity: 0; } to { opacity: 1; } }
#medalPopup .mp-box { width: min(360px, 88vw); padding: 26px 22px 20px; border-radius: 16px; text-align: center;
  background: linear-gradient(160deg, #161a24, #0c0f16); border: 1px solid var(--brand,#d4af37);
  box-shadow: 0 18px 50px rgba(0,0,0,.6), 0 0 40px rgba(212,175,55,.22); animation: mpPop .42s cubic-bezier(.2,1.3,.4,1); }
@keyframes mpPop { from { transform: scale(.8); opacity: 0; } to { transform: scale(1); opacity: 1; } }
#medalPopup .mp-tag { font-size: 11px; letter-spacing: .18em; color: var(--gold,#d4af37); }
#medalPopup .mp-ico { font-size: 52px; margin: 10px 0 6px; animation: mpSpin 1.1s ease-out; }
@keyframes mpSpin { from { transform: rotate(-25deg) scale(.6); } to { transform: rotate(0) scale(1); } }
#medalPopup .mp-name { font-size: 18px; font-weight: 700; color: var(--gold-l,#f5e6b8); }
#medalPopup .mp-desc { font-size: 12.5px; color: var(--muted,#8b93a7); line-height: 1.8; margin: 10px 0 14px; }
#medalPopup .mp-open { font-size: 12px; color: var(--green-l,#6ee7b7); margin-bottom: 14px; }
#medalPopup button { padding: 8px 22px; border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 600;
  background: var(--brand,#d4af37); border: 1px solid var(--brand,#d4af37); color: #1a1405; }
`;

  function injectCSS() {
    if (document.getElementById('medalUICSS')) return;
    const s = document.createElement('style'); s.id = 'medalUICSS'; s.textContent = CSS;
    document.head.appendChild(s);
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  }
  function getEngine() {
    try { return (root.__gp && root.__gp.getEngine) ? root.__gp.getEngine() : null; } catch (e) { return null; }
  }

  const UI = {
    start() {
      injectCSS();
      this._ensurePopup();
      this.renderWall();
      setInterval(() => { this.renderWall(); this._drain(); }, 1200);
    },

    _ensurePopup() {
      if (document.getElementById('medalPopup')) return;
      const d = document.createElement('div');
      d.id = 'medalPopup';
      d.innerHTML = '<div class="mp-box">'
        + '<div class="mp-tag">MILESTONE UNLOCKED</div>'
        + '<div class="mp-ico" id="mpIco">🏅</div>'
        + '<div class="mp-name" id="mpName"></div>'
        + '<div class="mp-desc" id="mpDesc"></div>'
        + '<div class="mp-open" id="mpOpen"></div>'
        + '<button id="mpOk">收下勋章</button></div>';
      document.body.appendChild(d);
      d.addEventListener('click', (ev) => { if (ev.target.id === 'mpOk' || ev.target === d) d.classList.remove('show'); });
    },

    /* ---------- 荣誉墙 ---------- */
    renderWall() {
      const box = document.getElementById('medalWall');
      if (!box) return;
      const e = getEngine();
      const m = e && e.medals;
      if (!m) { box.innerHTML = '<h2>🏅 荣誉墙</h2><div class="mw-head">引擎加载中…</div>'; return; }
      const list = m.list();
      const got = list.filter(x => x.unlocked).length;
      const next = list.find(x => !x.unlocked);
      const tabName = (id) => {
        const cfg = root.GP_TREE_NAV;
        const t = cfg && cfg.tabs ? cfg.tabs.find(x => x.id === id) : null;
        return t ? t.label : id;
      };
      let html = '<h2>🏅 荣誉墙 <span class="tag">' + got + ' / ' + list.length + '</span></h2>'
        + '<div class="mw-head">阶段勋章是板块的<b>唯一钥匙</b>：每解锁一枚，自动点亮对应的底部 Tab 与整套高阶玩法。'
        + (m.exempt ? '<br><span style="color:#6ee7b7">当前为演示 / 测评模式，全部板块已解锁。</span>' : '') + '</div>';
      list.forEach(x => {
        const pct = Math.round((x.unlocked ? 1 : x.progress) * 100);
        html += '<div class="mw-row' + (x.unlocked ? ' on' : '') + '">'
          + '<div class="mw-ico">' + x.icon + '</div>'
          + '<div class="mw-body">'
          + '<div class="mw-name">' + esc(x.name) + '　<span class="mw-stage">阶段 ' + x.stage + ' · ' + esc(tabName(x.tab)) + '</span></div>'
          + '<div class="mw-target">' + (x.unlocked ? '✅ 已解锁' : esc(x.target)) + '</div>'
          + (x.unlocked ? '' : '<div class="mw-pg"><i style="width:' + pct + '%"></i></div>')
          + '</div></div>';
      });
      if (next) {
        html += '<div class="mw-next">🎯 <b>下一枚：' + esc(next.name) + '</b><br>' + esc(next.target)
          + '<br>解锁后开放「' + esc(tabName(next.tab)) + '」板块。</div>';
      } else {
        html += '<div class="mw-next">🎉 全部阶段勋章已集齐，所有板块与政策实验权限均已开放。</div>';
      }
      box.innerHTML = html;
    },

    /* ---------- 解锁播报 ---------- */
    _drain() {
      const e = getEngine();
      const m = e && e.medals;
      if (!m) return;
      const pend = m.drainPending();
      if (!pend.length) return;
      pend.forEach(x => this._popup(x));
      if (root.GP.TreeNav && root.GP.TreeNav.refreshLocks) {
        try { root.GP.TreeNav.refreshLocks(); } catch (err) { /* 静默 */ }
      }
      this.renderWall();
    },

    _popup(med) {
      const d = document.getElementById('medalPopup');
      if (!d) return;
      const tabName = (id) => {
        const cfg = root.GP_TREE_NAV;
        const t = cfg && cfg.tabs ? cfg.tabs.find(x => x.id === id) : null;
        return t ? t.label : id;
      };
      document.getElementById('mpIco').textContent = med.icon || '🏅';
      document.getElementById('mpName').textContent = med.name || '';
      document.getElementById('mpDesc').textContent = med.desc || '';
      document.getElementById('mpOpen').textContent = med.sub
        ? '🔓 已开放「' + tabName(med.tab) + ' → ' + (med.sub === 'policy' ? '政策实验' : med.sub) + '」'
        : '🔓 已点亮「' + tabName(med.tab) + '」板块';
      d.classList.add('show');
      if (root.GP.TreeNav && root.GP.TreeNav.flash) root.GP.TreeNav.flash(med.tab);
    },
  };

  GP.MedalUI = UI;
  document.addEventListener('DOMContentLoaded', () => UI.start());
  if (document.readyState !== 'loading') { try { UI.start(); } catch (err) { /* 静默 */ } }
})(typeof window !== 'undefined' ? window : globalThis);
