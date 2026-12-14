/* ============================================================
 * mode-switch.js — 三档切换 + 自动存档（story / game / demo 共用）
 *
 * 约定（各档在引入本文件前定义）：
 *   window.__MODE_ID     = 'story' | 'game' | 'demo'  当前档位
 *   window.__autosave    = fn  切档前自动保存当前进度（可选）
 *   window.__restoreHint = fn  进入时检测自动存档并提示恢复（可选）
 *
 * 行为：把「⇄ 档位」按钮内嵌进各页顶部栏（.topbar .controls）最右侧——
 *       不再 fixed 悬浮，避免遮挡任何页面内容；点击弹层列出三档 →
 *       点击切走（先调 __autosave()，再跳转目标页面）。
 * 纯 DOM，不改引擎/控制器。
 * ============================================================ */
(function () {
  'use strict';

  const MODES = [
    { id: 'story', name: '新手村', file: '新手村.html', desc: '科普 · 12 章教学' },
    { id: 'game',  name: '自由沙盘', file: '自由沙盘.html', desc: '学生 · 实验台' },
    { id: 'demo',  name: '教师演示', file: '教师演示层.html', desc: '教师 · 投影控制台' },
  ];
  const CUR = window.__MODE_ID || 'game';

  function injectCSS() {
    const s = document.createElement('style');
    s.textContent = [
      '#modeSwitchWrap{position:relative;display:inline-flex;}',
      '#modeSwitchBtn{padding:6px 12px;font-size:12px;white-space:nowrap;',
      '  background:rgba(16,20,31,.92);border:1px solid rgba(212,175,55,.5);color:var(--gold,#d4af37);',
      '  border-radius:4px;cursor:pointer;letter-spacing:.06em;font-family:inherit;}',
      '#modeSwitchBtn:hover{filter:brightness(1.2);}',
      '#manualBtn{padding:6px 12px;font-size:12px;white-space:nowrap;margin-left:8px;',
      '  background:rgba(16,20,31,.92);border:1px solid rgba(109,140,255,.55);color:#9db4ff;',
      '  border-radius:4px;cursor:pointer;letter-spacing:.06em;font-family:inherit;}',
      '#manualBtn:hover{filter:brightness(1.2);}',
      '#modeSwitchPanel{position:absolute;top:calc(100% + 6px);right:0;z-index:300;width:200px;background:var(--panel,#0a0e18);',
      '  border:1px solid rgba(212,175,55,.24);border-radius:6px;padding:6px;box-shadow:0 8px 28px rgba(0,0,0,.5);display:none;}',
      '#modeSwitchPanel .ms-item{display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:4px;cursor:pointer;}',
      '#modeSwitchPanel .ms-item:hover{background:rgba(255,255,255,.06);}',
      '#modeSwitchPanel .ms-item.cur{background:rgba(212,175,55,.20);}',
      '#modeSwitchPanel .ms-item b{font-size:13px;color:var(--text,#f5f6f8);}',
      '#modeSwitchPanel .ms-item span{font-size:10.5px;color:#9ca3af;}',
      /* 恢复提示条：固定在页面底部居中（不遮挡顶部内容），圆角悬浮卡片 */
      '#autoRestoreBar{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);z-index:400;display:none;',
      '  max-width:92vw;background:rgba(16,20,31,.96);border:1px solid rgba(212,175,55,.55);border-radius:10px;',
      '  box-shadow:0 8px 30px rgba(0,0,0,.6);padding:10px 20px;font-size:13px;color:#f5e6b8;text-align:center;',
      '  animation:arBarIn .25s ease-out;}',
      '@keyframes arBarIn{from{opacity:0;transform:translate(-50%,8px)}to{opacity:1;transform:translate(-50%,0)}}',
      '#autoRestoreBar button{margin-left:10px;padding:4px 14px;border:1px solid rgba(212,175,55,.6);',
      '  background:rgba(212,175,55,.18);color:#f5e6b8;border-radius:5px;cursor:pointer;}',
      '#autoRestoreBar button:hover{background:rgba(212,175,55,.35);}',
    ].join('');
    document.head.appendChild(s);
  }

  function showRestoreBar(text, onOk) {
    const bar = document.createElement('div');
    bar.id = 'autoRestoreBar';
    bar.innerHTML = '<span>' + text + '</span><button data-act="ok">继续上次进度</button><button data-act="drop">重新开始</button>';
    document.body.appendChild(bar);
    bar.style.display = 'block';
    bar.addEventListener('click', (e) => {
      const act = e.target && e.target.dataset && e.target.dataset.act;
      if (!act) return;
      bar.remove();
      if (act === 'ok' && typeof onOk === 'function') { try { onOk(); } catch (err) {} }
    });
  }

  function buildUI() {
    injectCSS();
    // 内嵌到顶部栏控件区（不 fixed → 不遮挡任何内容）；找不到则放在 body 左上
    // 教师演示层.html（教师模式）顶部栏 class 为 .console，一并支持 → 档位按钮固定在右上角
    const host = document.querySelector('.topbar .controls') || document.querySelector('header .controls')
      || document.querySelector('.console') || document.querySelector('.topbar') || document.body;

    const wrap = document.createElement('span');
    wrap.id = 'modeSwitchWrap';
    // 教师演示层.html（教师模式）：控制台靠右端固定（右上角）
    if (host && host.classList && host.classList.contains('console')) wrap.style.marginLeft = 'auto';

    const btn = document.createElement('button');
    btn.id = 'modeSwitchBtn';
    btn.textContent = '⇄ 档位';
    btn.title = '切换三档：新手村 / 自由沙盘 / 教师演示（切档前自动保存进度）';
    wrap.appendChild(btn);

    const panel = document.createElement('div');
    panel.id = 'modeSwitchPanel';
    MODES.forEach(m => {
      const item = document.createElement('div');
      item.className = 'ms-item' + (m.id === CUR ? ' cur' : '');
      item.innerHTML = '<b>' + (m.id === CUR ? '● ' : '') + m.name + '</b><span>' + m.desc + '</span>';
      item.addEventListener('click', () => {
        panel.style.display = 'none';
        if (m.id === CUR) return;
        if (window.__autosave) { try { window.__autosave(); } catch (e) {} }
        /* 切入自由沙盘 = 全功能解锁（无视新手村教学进度，4 tab 全开） */
        if (m.id === 'game') { try { localStorage.setItem('gp_sandbox_force_unlock', '1'); } catch (e) {} }
        window.location.href = m.file;
      });
      panel.appendChild(item);
    });
    wrap.appendChild(panel);

    const manBtn = document.createElement('button');
    manBtn.id = 'manualBtn';
    manBtn.textContent = '亮点手册';
    manBtn.title = 'Econverse全球经济模拟沙盘亮点手册：点任意亮点直接跳转体验';
    manBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.location.href = '亮点手册.html';
    });
    wrap.appendChild(manBtn);

    host.appendChild(wrap);

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#modeSwitchWrap')) panel.style.display = 'none';
    });
  }

  // 进入本档时：检测自动存档并提示恢复
  if (window.__restoreHint) {
    try { window.__restoreHint(showRestoreBar); } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildUI);
  else buildUI();
})();
