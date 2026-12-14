/* ============================================================
 * tree-nav.js — 树状层级导航（一级底部Tab → 二级子页 → 三级细分页）
 *
 * 设计取舍：
 *   页面卡片 DOM 不动、id 不改、已绑的事件不丢 —— 本模块只做「重新归位」：
 *   按配置把已有卡片搬进新建的一级 pane，并生成二级/三级页签条。
 *   这样避免手改上千行 HTML，也不会打断 main.js 里按 id 绑定的逻辑。
 *
 * 门禁：一级 Tab 由阶段勋章解锁（Medals）；未解锁置灰 + 点击提示达成条件。
 * 豁免：URL 带 ?demo=1 / ?survey=1 → 全部解锁（答辩演示 / 调研版不能被挡住）。
 *
 * 用法（页面内联配置，放在本脚本之前）：
 *   window.GP_TREE_NAV = { container:'main.center', tabs:[ ... ] };
 *   GP.TreeNav.init(window.GP_TREE_NAV);
 * ============================================================ */
(function (root) {
  'use strict';

  const CSS = `
/* ===== tree-nav：恢复树状层级（覆盖旧「单页决策台·减法 v2」的摊平规则） ===== */
.bottomtab { display: flex !important; }
.subtab { display: flex !important; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
.stab { display: inline-block !important; }
.pane { display: none; }
.pane.active { display: block; }
.card.sub-hide { display: none !important; }
/* 二级页容器：只有当前页显示（否则一个 Tab 里会同时铺开 4 个子页） */
.lv2.sub-hide { display: none !important; }
/* 放进页签的卡片「去抽屉化」：原本 .card--drawer/.card--detail 只有 .open 才显示，
   进页签后必须变回普通内联卡片，否则整个页面空白。 */
.pane .card--drawer, .pane .card--detail {
  display: block !important; position: static !important;
  width: auto !important; min-width: 0 !important; max-width: none !important;
  padding: 11px 13px !important; margin: 0 0 10px !important; border-radius: 8px !important;
  border-left: 1px solid var(--border, #222) !important; box-shadow: none !important;
  animation: none !important; overflow: visible !important;
}
.lv3 { display: none; }
.lv3.active { display: block; }
.lv3bar { display: flex !important; flex-wrap: wrap; gap: 6px; margin: 0 0 10px; }
.lv3bar .stab { font-size: 11.5px; padding: 4px 9px; }

/* ===== 底部一级 Tab：四态 ===== */
.bottomtab { position: sticky; bottom: 0; z-index: 60; gap: 4px; padding: 6px 8px;
  background: rgba(8,11,18,.96); border-top: 1px solid var(--border, #222); backdrop-filter: blur(8px); }
.bottomtab .tab { flex: 1; min-width: 0; position: relative; display: flex !important;
  flex-direction: column; align-items: center; gap: 2px; padding: 6px 2px 5px;
  font-size: 11px; border-radius: 8px; cursor: pointer;
  background: transparent; border: 1px solid transparent; color: var(--muted, #8b93a7); transition: all .18s; }
.bottomtab .tab .ti { font-size: 16px; line-height: 1.1; }
.bottomtab .tab .tl { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.bottomtab .tab:hover:not(.locked) { color: var(--text, #e6e9ef); background: rgba(255,255,255,.05); }
.bottomtab .tab.active { color: var(--gold-l, #f5e6b8); background: rgba(212,175,55,.14);
  border-color: var(--brand, #d4af37); font-weight: 600; }

/* 未解锁：置灰 + 锁标 */
.bottomtab .tab.locked { opacity: .42; filter: grayscale(1); cursor: not-allowed; }
.bottomtab .tab.locked .ti::after { content: ' 🔒'; font-size: 10px; }
/* 二级/三级页签的锁态 */
.stab.locked { opacity: .45; filter: grayscale(1); cursor: not-allowed; }
.stab.locked::after { content: ' 🔒'; font-size: 10px; }
/* 即将解锁（进度过半）：微光 + 进度条 */
.bottomtab .tab.near { opacity: .8; filter: none; animation: tabGlow 2.2s ease-in-out infinite; }
@keyframes tabGlow { 0%,100% { box-shadow: 0 0 0 rgba(212,175,55,0); } 50% { box-shadow: 0 0 10px rgba(212,175,55,.45); } }
.bottomtab .tbar { position: absolute; left: 8px; right: 8px; bottom: 2px; height: 2px;
  background: rgba(255,255,255,.12); border-radius: 2px; overflow: hidden; }
.bottomtab .tbar i { display: block; height: 100%; background: var(--gold, #d4af37); }
/* 刚解锁：闪光动画 */
.bottomtab .tab.just { animation: tabPop .9s ease-out 3; }
@keyframes tabPop { 0% { transform: scale(1); box-shadow: 0 0 0 rgba(212,175,55,0); }
  40% { transform: scale(1.12); box-shadow: 0 0 18px rgba(212,175,55,.85); }
  100% { transform: scale(1); box-shadow: 0 0 0 rgba(212,175,55,0); } }

/* 锁态占位提示卡 */
.lock-note { padding: 22px 18px; text-align: center; color: var(--muted, #8b93a7); font-size: 13px; line-height: 1.8; }
.lock-note b { color: var(--gold-l, #f5e6b8); display: block; margin-bottom: 6px; font-size: 14px; }
.lock-note .tgt { display: inline-block; margin-top: 8px; padding: 5px 10px; border-radius: 6px;
  background: rgba(212,175,55,.1); border: 1px solid rgba(212,175,55,.3); font-size: 12px; }

/* 豁免模式角标 */
.demo-badge { position: fixed; left: 10px; bottom: 62px; z-index: 61; font-size: 11px;
  padding: 4px 9px; border-radius: 999px; background: rgba(16,185,129,.16);
  border: 1px solid rgba(16,185,129,.45); color: #6ee7b7; }
`;

  function injectCSS() {
    if (document.getElementById('treeNavCSS')) return;
    const s = document.createElement('style');
    s.id = 'treeNavCSS'; s.textContent = CSS;
    document.head.appendChild(s);   /* 追加到最后 → 覆盖页面里的摊平规则 */
  }

  const Nav = {
    cfg: null, tabs: [], activeTab: null, medals: null, built: false,

    init(cfg) {
      if (!cfg || !cfg.tabs || !cfg.tabs.length) return;
      injectCSS();
      this.cfg = cfg;
      this.container = document.querySelector(cfg.container || 'main.center');
      if (!this.container) { console.warn('[tree-nav] 找不到容器：', cfg.container); return; }
      this._build();
      this.refreshLocks();
      this.built = true;
      // 引擎就绪后再刷一次锁态（勋章实例挂在引擎上）
      setTimeout(() => this.refreshLocks(), 400);
      setInterval(() => this.refreshLocks(), 3000);
    },

    _medals() {
      if (this.medals) return this.medals;
      try {
        const e = (root.__gp && root.__gp.getEngine) ? root.__gp.getEngine() : null;
        this.medals = e && e.medals ? e.medals : null;
      } catch (err) { this.medals = null; }
      return this.medals;
    },

    /* ---------- 构建：新建 pane + 搬卡片 + 生成页签条 ---------- */
    _build() {
      const cont = this.container;
      const oldNav = document.getElementById('bottomTab');
      if (oldNav) oldNav.remove();

      // 1) 新的一级 pane（先建好，再搬卡片）
      const panes = {};
      this.cfg.tabs.forEach(t => {
        const sec = document.createElement('section');
        sec.className = 'pane';
        sec.id = 'pane-' + t.id;
        sec.dataset.treenav = '1';
        cont.appendChild(sec);
        panes[t.id] = sec;
      });

      // 2) 逐个 Tab 填内容
      this.cfg.tabs.forEach(t => {
        const sec = panes[t.id];
        // 二级页签条
        const subs = (t.subs || []).filter(s => s);
        if (subs.length > 1) {
          const bar = document.createElement('div');
          bar.className = 'subtab';
          subs.forEach((s, i) => {
            const b = document.createElement('button');
            b.className = 'stab' + (i === 0 ? ' active' : '');
            b.dataset.sub = 'pane-' + t.id;
            b.dataset.view = s.id;
            if (s.medal) b.dataset.medal = s.medal;
            b.textContent = (s.icon ? s.icon + ' ' : '') + s.label;
            bar.appendChild(b);
          });
          sec.appendChild(bar);
        }
        // 二级内容
        subs.forEach((s, i) => {
          const wrap = document.createElement('div');
          wrap.className = 'lv2' + (i === 0 ? ' active' : '');
          wrap.dataset.subpane = s.id;
          if (i > 0) wrap.classList.add('sub-hide');
          // 三级细分
          if (s.level3 && s.level3.length) {
            const b3 = document.createElement('div');
            b3.className = 'lv3bar';
            s.level3.forEach((l, k) => {
              const b = document.createElement('button');
              b.className = 'stab' + (k === 0 ? ' active' : '');
              b.dataset.lv3 = s.id; b.dataset.view3 = l.id;
              b.textContent = (l.icon ? l.icon + ' ' : '') + l.label;
              b3.appendChild(b);
            });
            wrap.appendChild(b3);
            s.level3.forEach((l, k) => {
              const w3 = document.createElement('div');
              w3.className = 'lv3' + (k === 0 ? ' active' : '');
              w3.dataset.lv3pane = l.id;
              this._moveCards(w3, l.cards);
              wrap.appendChild(w3);
            });
          }
          this._moveCards(wrap, s.cards);
          sec.appendChild(wrap);
        });
        if (!subs.length) {
          const empty = document.createElement('div');
          empty.className = 'lock-note';
          empty.innerHTML = '<b>该板块暂未配置内容</b>';
          sec.appendChild(empty);
        }
      });

      // 3) 底部一级 Tab
      const nav = document.createElement('nav');
      nav.className = 'bottomtab';
      nav.id = 'bottomTab';
      this.cfg.tabs.forEach((t, i) => {
        const b = document.createElement('button');
        b.className = 'tab' + (i === 0 ? ' active' : '');
        b.dataset.pane = 'pane-' + t.id;
        b.dataset.tabId = t.id;
        b.innerHTML = '<span class="ti">' + (t.icon || '') + '</span><span class="tl">' + t.label + '</span>'
          + '<span class="tbar" hidden><i style="width:0"></i></span>';
        nav.appendChild(b);
      });
      document.body.appendChild(nav);
      this.tabs = Array.from(nav.querySelectorAll('.tab'));

      // 4) 事件
      this._bind();

      // 5) 卡片已全部搬走 → 清掉旧的一级 pane（pane-op / pane-trade / pane-policy / pane-fin）。
      //    不清会残留旧 subtab 条，和新页签条重复出现。
      Array.from(cont.querySelectorAll('section.pane')).forEach(p => {
        if (!p.dataset.treenav && !this.cfg.tabs.some(t => 'pane-' + t.id === p.id)) p.remove();
      });

      const first = this.cfg.tabs[0].id;
      this.activate(first, true);
    },

    _moveCards(wrap, ids) {
      // keepHidden：新手村这类剧本页靠 hidden 属性做章节门禁，
      // 搬卡片时绝不能摘掉 hidden，否则会一次性暴露全部章节内容。
      const keep = !!(this.cfg && this.cfg.keepHidden);
      (ids || []).forEach(id => {
        const el = document.getElementById(id);
        if (!el) { console.warn('[tree-nav] 缺少卡片：', id); return; }
        // 去抽屉化：卡片进入页签后不再是浮层，改由 .pane 内的 CSS 兜底成普通内联卡片
        el.classList.remove('card--drawer', 'card--detail');
        if (!keep) { el.classList.remove('sub-hide'); el.removeAttribute('hidden'); }
        wrap.appendChild(el);
      });
    },

    _bind() {
      const self = this;
      // 一级
      this.tabs.forEach(t => t.addEventListener('click', () => self.activate(t.dataset.tabId)));
      // 二级
      document.addEventListener('click', (ev) => {
        const s = ev.target.closest ? ev.target.closest('.bottomtab ~ * .stab, .pane .stab') : null;
        if (!s) return;
        if (s.dataset.lv3) {           // 三级
          if (s.dataset.medal && !self._subAllowed(s.dataset.medal)) { self._denyMedal(s.dataset.medal); return; }
          const bar = s.parentElement;
          Array.from(bar.querySelectorAll('.stab')).forEach(x => x.classList.toggle('active', x === s));
          const l2 = bar.parentElement;
          Array.from(l2.querySelectorAll('.lv3')).forEach(w =>
            w.classList.toggle('active', w.dataset.lv3pane === s.dataset.view3));
          self._after(s.dataset.view3);
          return;
        }
        if (s.dataset.sub && s.dataset.view) {   // 二级
          if (s.dataset.medal && !self._subAllowed(s.dataset.medal)) { self._denyMedal(s.dataset.medal); return; }
          const sec = document.getElementById(s.dataset.sub);
          if (!sec) return;
          Array.from(sec.querySelectorAll(':scope > .subtab .stab')).forEach(x =>
            x.classList.toggle('active', x === s));
          Array.from(sec.querySelectorAll(':scope > .lv2')).forEach(w =>
            w.classList.toggle('sub-hide', w.dataset.subpane !== s.dataset.view));
          self._after(s.dataset.view);
        }
      });
      // 快捷键 1-5
      document.addEventListener('keydown', (e) => {
        if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
        const m = e.key.match(/^[1-5]$/);
        if (!m) return;
        e.preventDefault();
        const t = self.cfg.tabs[+m[0] - 1];
        if (t) self.activate(t.id);
      });
    },

    /* 切到某视图后的重绘钩子（图表类卡片靠它刷新） */
    _after(view) {
      const f = root.__gp && root.__gp.afterViewShow;
      try { if (f) f(view); } catch (err) { /* 静默 */ }
      const map = {
        transport: '__renderTransport', world: '__renderWorldMap',
        welfare: '__renderWelfare', mc: '__renderMC', experiment: '__renderExperiment',
      };
      const fn = map[view];
      if (fn && typeof root[fn] === 'function') { try { root[fn](); } catch (err) { /* 静默 */ } }
      if (root.GP && root.GP.MedalUI && root.GP.MedalUI.renderWall) {
        try { root.GP.MedalUI.renderWall(); } catch (err) { /* 静默 */ }
      }
    },

    /* ---------- 切换一级 Tab ---------- */
    activate(tabId, silent) {
      const t = this.cfg && this.cfg.tabs.find(x => x.id === tabId);
      if (!t) return;
      const locked = !this._tabAllowed(tabId);
      if (locked) { this._deny(tabId); return; }
      this.activeTab = tabId;
      this.tabs.forEach(b => b.classList.toggle('active', b.dataset.tabId === tabId));
      Array.from(this.container.querySelectorAll('section.pane')).forEach(p =>
        p.classList.toggle('active', p.id === 'pane-' + tabId));
      if (!silent) {
        const first = (t.subs || [])[0];
        if (first) this._after(first.id);
      }
    },

    /* ---------- 二级/三级页签的勋章门禁 ---------- */
    _subAllowed(medalId) {
      const m = this._medals();
      if (!m) return true;
      return m.has(medalId);
    },
    _denyMedal(medalId) {
      const m = this._medals();
      const med = (m && root.GP.MEDALS) ? root.GP.MEDALS.find(x => x.id === medalId) : null;
      const msg = med
        ? '🔒 完成「' + med.name + '」后开放此功能\n' + med.target
        : '🔒 该功能尚未解锁';
      const toast = document.getElementById('toast');
      if (toast) {
        toast.textContent = msg; toast.style.whiteSpace = 'pre-line';
        toast.classList.add('show');
        setTimeout(() => toast.classList.remove('show'), 2600);
      } else { alert(msg); }
    },

    /** 一级 Tab 是否可进入：勋章解锁 OR 页面自带的额外解锁条件（如新手村章节） */
    _tabAllowed(tabId) {
      const m = this._medals();
      if (!m) return true;                       // 引擎未就绪时不锁，避免整页不可用
      if (m.tabUnlocked(tabId)) return true;
      if (this.cfg && typeof this.cfg.alsoUnlocked === 'function') {
        try { if (this.cfg.alsoUnlocked(tabId)) return true; } catch (err) { /* 静默 */ }
      }
      return false;
    },

    _deny(tabId) {
      const m = this._medals();
      const med = m ? m.medalOfTab(tabId) : null;
      const tab = (this.cfg.tabs || []).find(x => x.id === tabId);
      const msg = med
        ? '🔒 完成「' + med.name + '」解锁「' + (tab ? tab.label : tabId) + '」\n' + med.target
        : '🔒 该板块尚未解锁';
      const toast = document.getElementById('toast');
      if (toast) {
        toast.textContent = msg; toast.style.whiteSpace = 'pre-line';
        toast.classList.add('show');
        setTimeout(() => toast.classList.remove('show'), 2600);
      } else { alert(msg); }
    },

    /* ---------- 锁态刷新（每 3s + 勋章变化） ---------- */
    refreshLocks() {
      if (!this.built) return;
      const m = this._medals();
      const exempt = m ? m.exempt : false;
      if (exempt && !document.getElementById('demoBadge')) {
        const b = document.createElement('div');
        b.id = 'demoBadge'; b.className = 'demo-badge';
        b.textContent = '演示 / 测评模式 · 全部板块已解锁';
        document.body.appendChild(b);
      }
      this.tabs.forEach(b => {
        const tabId = b.dataset.tabId;
        const med = m ? m.medalOfTab(tabId) : null;
        const unlocked = this._tabAllowed(tabId);
        // 二级/三级页签的锁态
        Array.from(document.querySelectorAll('.stab[data-medal]')).forEach(st => {
          st.classList.toggle('locked', m ? !m.has(st.dataset.medal) : false);
        });
        const prog = m && med ? m.progress(med.id) : 1;
        b.classList.toggle('locked', !unlocked);
        b.classList.toggle('near', !unlocked && prog >= 0.5);
        const bar = b.querySelector('.tbar');
        if (bar) {
          const show = !unlocked && prog > 0;
          bar.hidden = !show;
          if (show) bar.querySelector('i').style.width = Math.round(prog * 100) + '%';
        }
        // 未解锁的 pane 内加一张说明卡
        const sec = document.getElementById('pane-' + tabId);
        if (sec && !unlocked && !sec.querySelector('.lock-note')) {
          const n = document.createElement('div');
          n.className = 'lock-note';
          n.innerHTML = '<b>🔒 ' + (med ? med.name : '未完成前置阶段') + ' 未达成</b>'
            + '解锁后开放「' + ((this.cfg.tabs.find(x => x.id === tabId) || {}).label || tabId) + '」全部玩法'
            + (med ? '<div class="tgt">目标：' + med.target + '</div>' : '');
          sec.insertBefore(n, sec.firstChild);
        }
        if (sec && unlocked) {
          const n = sec.querySelector('.lock-note');
          if (n) n.remove();
        }
      });
    },

    /** 某勋章刚解锁时调用：闪光 + 自动点亮 */
    flash(tabId) {
      const b = this.tabs.find(x => x.dataset.tabId === tabId);
      if (!b) return;
      b.classList.remove('locked', 'near');
      b.classList.add('just');
      setTimeout(() => b.classList.remove('just'), 3000);
    },
  };

  root.GP = root.GP || {};
  root.GP.TreeNav = Nav;
})(typeof window !== 'undefined' ? window : globalThis);
