/* ============================================================
 * deeplink.js — 亮点手册深链：解析 location.hash，激活对应面板/子页签
 *
 * 纯 DOM 操作，复用各页已有的 .tab / .stab 点击逻辑，
 * 不改动 js/engine/*、main.js、story-ui.js 任何逻辑。
 *
 * 哈希格式（在 自由沙盘.html / 新手村.html 中生效）：
 *   #trade            → 激活「④ 贸易」主标签
 *   #trade:world      → 激活「④ 贸易」+ 子页签「全球贸易」
 *   #policy:welfare   → 激活「⑤ 政策」+ 子页签「福利图」
 *   #fin:crisis       → 激活「⑥ 金融」+ 子页签「系统性危机」
 *   #op:causal        → 激活「① 经营」+ 子页签「经济因果链」
 *   #ch=6             →（若页面已暴露 window.__story）跳到第 6 章
 * ============================================================ */
(function () {
  'use strict';

  var PANE = {
    op: 'pane-op', store: 'pane-store', ind: 'pane-ind',
    trade: 'pane-trade', policy: 'pane-policy', fin: 'pane-fin'
  };

  function go() {
    var h = (location.hash || '').replace(/^#/, '');
    if (!h) return;

    // 章节深链（仅 新手村.html，需页面暴露 window.__gp.getStory）
    if (h.indexOf('ch=') === 0) {
      var n = parseInt(h.slice(3), 10);
      var maxCh = (window.GP && window.GP.CHAPTERS) ? window.GP.CHAPTERS.length : 13;
      function fireChapter() {
        var gs = window.__gp && window.__gp.getStory;
        if (typeof gs === 'function') {
          var st = gs();
          if (st && typeof st.enterChapter === 'function' && n >= 1 && n <= maxCh) {
            st.enterChapter(n - 1);
            return true;
          }
        }
        return false;
      }
      // 覆盖式：从指定章重新开始该章（重置本章追踪 + 推入 intro 卡）
      if (!fireChapter()) {
        var tries = 0;
        var iv = setInterval(function () {
          if (fireChapter() || (++tries > 20)) clearInterval(iv);
        }, 60);
      }
      return;
    }

    var parts = h.split(':');
    var paneId = PANE[parts[0]];
    if (!paneId) return;

    var tab = document.querySelector('.tab[data-pane="' + paneId + '"]');

    /* 国贸重组后，自由沙盘改由树状导航接管：旧的 pane-policy / data-view=tools|welfare
       已不存在。这里补一条新路由，亮点手册里的 #policy:welfare 老链接照常可用。 */
    if (!tab && (paneId === 'pane-policy' || paneId === 'pane-trade') && window.GP && window.GP.TreeNav) {
      var gt = document.querySelector('#bottomTab .tab[data-tab-id="global"]');
      if (gt) gt.click();
      var wst = document.querySelector('.pane .subtab .stab[data-view="welfare"]');
      if (wst) setTimeout(function () { wst.click(); }, 120);
      return;
    }
    if (tab) tab.click();

    if (parts[1]) {
      var sub = document.querySelector('.stab[data-sub="' + paneId + '"][data-view="' + parts[1] + '"]');
      if (sub) setTimeout(function () { sub.click(); }, 90);
    }
  }

  if (document.readyState === 'complete') go();
  else window.addEventListener('load', go);
})();
