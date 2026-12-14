/* ============================================================
 * survey.js — 调研版·单页体验控制器
 *
 * 路径：survey.html（唯一入口）→ 拖滑块 → 分步教学 → 自由探索
 *       → 问卷页（扫码）→ 确定 → 完整版弹窗 → ../01_完整版/index.html
 *
 * 复用：js/engine/tariff-teach.js + js/ui/tariff-teach-ui.js（零改写），
 *       与新手村 / 自由沙盘 / 答辩页完全同一套关税福利模型与图形。
 *
 * 守卫：旧版 新手村.html / 自由沙盘.html 仍引用本文件；本页无 #svApp 时
 *       直接 return，成为空操作，不影响那两个页面的正常使用。
 * ============================================================ */
(function () {
  'use strict';

  if (!document.getElementById('svApp')) return;

  /* ---------------- 配置 ---------------- */
  var CFG = {
    surveyUrl: 'https://v.wjx.cn/vm/mPit5k6.aspx', // 与 问卷二维码.png 同源
    fullUrl: '../01_完整版/index.html',             // file:// 与本地 http 均成立
    good: 'bread',
    stepHold: 1500,
    track: true
  };

  var KEY_STATE = 'gp_survey_state';
  var KEY_LOG = 'gp_survey_log';
  var qs = new URLSearchParams(location.search);

  /* ---------------- 07 引导文案 ---------------- */
  var L = {
    drag: '欢迎来到 Econverse 调研体验版！我是智能助手 07。请拖动下面的关税滑块（0%~50% 任意），看看福利图会怎么变。',
    teach: '关税越高，红色哈伯格三角越大。点【查看分步教学】，6 步看懂它是怎么来的；也可以随时点右上角「完成体验」。',
    watching: '跟着图解看完这 6 步（可点「下一步」加快，或「跳过」）。',
    free: '现在可以自由拖动 0%~50% 任意税率，对比不同关税下的福利变化；准备好了就点「完成体验，填写问卷」。'
  };

  /* ---------------- 工具 ---------------- */
  function $(id) { return document.getElementById(id); }
  function rd(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function wr(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  function state() { return rd(KEY_STATE) || {}; }
  function patch(p) { var s = state(); for (var k in p) s[k] = p[k]; wr(KEY_STATE, s); return s; }
  function logArr() { var a = rd(KEY_LOG); return Array.isArray(a) ? a : []; }

  if (qs.get('reset') === '1') {
    try { localStorage.removeItem(KEY_STATE); localStorage.removeItem(KEY_LOG); } catch (e) { }
  }
  var st0 = state();
  if (!st0.sid) { st0.sid = 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
  if (!st0.start) st0.start = Date.now();
  wr(KEY_STATE, st0);
  var SID = st0.sid;

  function log(type, data) {
    if (!CFG.track) return;
    var e = { sid: SID, ts: Date.now(), iso: new Date().toISOString(), type: type };
    if (data) for (var k in data) e[k] = data[k];
    var a = logArr(); a.push(e);
    if (a.length > 4000) a = a.slice(-4000);
    wr(KEY_LOG, a);
  }

  /* ---------------- 元素 ---------------- */
  var lab = $('screenLab');
  var survey = $('screenSurvey');
  var guide = $('svGuide');
  var lineEl = $('svLine');
  var actEl = $('svAct');
  var topBtn = $('btnFinishTop');
  var modal = $('svFullModal');
  var thanks = $('svThanks');
  var card = $('card-policy-welfare');
  var slider = $('polTariff');
  var rateEl = $('polTariffV');
  var dia = $('wfDiagram');

  if (!slider || !dia || !window.GP || !window.GP.TariffTeach || !window.GP.TariffTeachUI) {
    if (dia) {
      dia.innerHTML = '<div style="padding:40px;text-align:center;color:#f87171">' +
        '教学模块未加载：请确认 js/engine/tariff-teach.js 与 js/ui/tariff-teach-ui.js 存在。</div>';
    }
    return;
  }

  /* ---------------- 福利模型接线（与新手村末尾脚本同源） ---------------- */
  var GOOD = CFG.good;
  var PW = window.GP.TariffTeach.defaultPw(GOOD);

  function buildModel() {
    return window.GP.TariffTeach.model({ Pw: PW, good: GOOD, tariffPct: Number(slider.value) || 0 });
  }
  function num(n, v) { if (!n) return; n.textContent = v; n.className = (v === 0 || v === '0') ? 'zero' : ''; }
  function paintData() {
    var wf = buildModel();
    var t = Number(slider.value) || 0;
    if (rateEl) rateEl.textContent = Math.round(t * 100) + '%';
    if ($('wfPw')) $('wfPw').textContent = wf.Pw;
    if ($('wfPd')) $('wfPd').textContent = wf.Pd;
    num($('wfM'), wf.mT);
    num($('wfGov'), wf.govRev);
    if ($('wfDwl')) {
      if (wf.dwl === 0) { $('wfDwl').textContent = '0'; $('wfDwl').className = 'zero'; }
      else { $('wfDwl').textContent = wf.dwl; $('wfDwl').className = 'hl'; }
    }
    num($('wfCs'), wf.CS);
  }
  window.__gpPaintWelfare = paintData;

  var api = window.GP.TariffTeachUI.init({
    diagram: dia, slider: slider, stepHold: CFG.stepHold,
    initialStage: 3, getModel: buildModel, onFinish: onTeachFinish
  });

  /* ---------------- 引导状态机：drag → teach → watching → free ---------------- */
  var phase = 'drag';
  var panelStart = card ? card.querySelector('.tt-ctrl .tt-btn.primary') : null;

  function renderGuide() {
    /* 还没拖过滑块时，面板上的「查看分步教学」先禁用 —— 0% 关税下没有哈伯格三角可讲 */
    if (panelStart) {
      panelStart.disabled = (phase === 'drag');
      if (phase === 'drag') panelStart.title = '请先拖动一次关税滑块';
      else panelStart.removeAttribute('title');
    }
    if (phase === 'drag') {
      lineEl.textContent = L.drag;
      actEl.hidden = true;
    } else if (phase === 'teach') {
      lineEl.textContent = L.teach;
      actEl.hidden = false;
      actEl.textContent = '查看分步教学';
      actEl.onclick = startTeach;
    } else if (phase === 'watching') {
      lineEl.textContent = L.watching;
      actEl.hidden = true;
    } else if (phase === 'free') {
      lineEl.textContent = L.free;
      actEl.hidden = false;
      actEl.textContent = '完成体验，填写问卷';
      actEl.onclick = showSurvey;
    }
  }
  function setPhase(p) {
    phase = p;
    renderGuide();
  }

  function startTeach() {
    if (phase !== 'teach') return;
    log('teach_start', { via: 'guide' });
    setPhase('watching');
    if (api && api.start) api.start();
  }

  /* 用户直接点面板里的「查看分步教学」也同步引导状态 */
  if (card) {
    card.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('.tt-btn,.tt-go') : null;
      if (!t || !/分步教学/.test(t.textContent || '')) return;
      if (phase === 'teach' || phase === 'free') {
        log('teach_start', { via: 'panel' });
        setPhase('watching');
      }
    });
  }

  function onTeachFinish() {
    log('teach_end', {});
    /* 教学结束/跳过后清掉「教学进行中」提示，避免和「教学总结」同时出现 */
    var hint = card ? card.querySelector('.tt-hint') : null;
    if (hint) hint.textContent = '';
    if (phase === 'watching') setPhase('free');
  }

  /* 首次拖动滑块 → 进入「可点分步教学」 */
  function tick() {
    paintData();
    if (phase === 'drag') {
      log('slider_drag', { to: Number(slider.value) });
      setPhase('teach');
    }
  }
  slider.addEventListener('input', tick);
  slider.addEventListener('change', tick);
  paintData();
  renderGuide();
  log('page_enter', {});

  /* ---------------- 问卷页 ---------------- */
  var surveyShown = false;
  function showSurvey() {
    if (surveyShown) return;
    surveyShown = true;
    log('survey_show', { from: phase });
    if (lab) lab.hidden = true;
    if (guide) guide.hidden = true;
    if (topBtn) topBtn.hidden = true;
    if (survey) survey.hidden = false;
    try { window.scrollTo(0, 0); } catch (e) { }
  }
  if (topBtn) topBtn.addEventListener('click', showSurvey);

  /* ---------------- 完整版弹窗 ---------------- */
  function openModal() {
    if (!modal) return;
    if (thanks) thanks.textContent = '';
    modal.classList.add('open');
    log('full_prompt', {});
    var yes = $('fullYes');
    if (yes) { try { yes.focus(); } catch (e) { } }
  }
  function closeModal() {
    if (!modal) return;
    modal.classList.remove('open');
  }

  if ($('btnSurveyDone')) $('btnSurveyDone').addEventListener('click', openModal);
  if ($('fullNo')) $('fullNo').addEventListener('click', function () {
    closeModal();
    log('full_no', {});
    if (thanks) thanks.textContent = '感谢参与，本页可以直接关闭了。';
  });
  if ($('fullYes')) $('fullYes').addEventListener('click', function () {
    log('full_yes', {});
    location.href = CFG.fullUrl;
  });
  if (modal) {
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal.classList.contains('open')) closeModal();
    });
  }

  /* ---------------- 调试出口 ---------------- */
  window.GPSurvey = {
    cfg: CFG, lines: L, log: logArr, state: state,
    phase: function () { return phase; },
    showSurvey: showSurvey, openModal: openModal
  };
})();
