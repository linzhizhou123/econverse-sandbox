/* ============================================================
 * demo-controller.js — 第 3 档（教师演示层）课堂控制台
 *
 * 职责：唯一世界实例管理（种子/步长/推进/暂停/回放/书签/剧本加载）
 * 纪律：只读引擎接口（e.step / e.snapshot / e.command / e.ledger.check），
 *       不修改任何引擎代码；守恒异常只红灯提示、不中断演示。
 * ============================================================ */
(function (root) {
  'use strict';

  function DemoController(opts) {
    this.opts = opts || {};
    this.engine = null;
    this.seed = 42;
    this.stepSize = 1;
    this.history = [];        // [{day, M, cpi, unemp, gini, phase, phaseLabel, playerCash, events:[..], causal:{..}}]
    this.bookmarks = [];      // [{day, note}]
    this.scriptId = null;
    this.playing = false;
    this.timer = null;
    this._consViolated = false;
    this._lecturePreview = null;   // 讲稿面板预览态：点击列表项临时查看某个讲稿点，推进后复位
    this.reset(this.seed);
  }

  /* 重置世界（可带种子；保留书签/剧本选择由调用方决定） */
  DemoController.prototype.reset = function (seed) {
    if (seed != null) this.seed = seed;
    this.stop();
    this.engine = new root.GP.Engine({ seed: this.seed });
    this.history = [];
    this._consViolated = false;
    this._lecturePreview = null;
    this._pushSnapshot();
    return this.engine;
  };

  /* 推入一帧快照（供回放与投影渲染） */
  DemoController.prototype._pushSnapshot = function () {
    const e = this.engine;
    const s = e.snapshot();
    const phase = s.macro.phase || '';
    this.history.push({
      day: s.day,
      M: s.macro.M,
      cpi: s.market.priceIndex,
      unemp: s.macro.unemployment != null ? s.macro.unemployment : 0,
      gini: s.macro.gini != null ? s.macro.gini : 0,
      phase,
      phaseLabel: s.macro.phaseLabel || phase,
      playerCash: s.firms[0] ? s.firms[0].cash : 0,
      events: (s.events || []).slice(-8),
      causal: (s.events || []).filter(ev => ev.type === 'causal').slice(-1)[0] || null,
      influx: s.macro.demandMultiplier != null ? s.macro.demandMultiplier : 1,
    });
    // 守恒校验：异常红灯提示（不中断）
    if (!e.ledger.check(e.M0).ok) this._consViolated = true;
  };

  /* 推进 n 天（按步长），触发剧本注入 */
  DemoController.prototype.advance = function (n) {
    const e = this.engine;
    const script = this.currentScript();
    this._lecturePreview = null;   // 推进后讲稿回到"当前天"模式
    for (let i = 0; i < n; i++) {
      e.step();
      if (script) root.GP.demoRunScriptSteps(script, e, e.day);
      this._pushSnapshot();
    }
    return this.history.length;
  };

  /* 播放 / 暂停（按步长连续推进） */
  DemoController.prototype.play = function () {
    const self = this;
    if (this.playing) return;
    this.playing = true;
    this.timer = setInterval(() => {
      if (!self.playing) { clearInterval(self.timer); return; }
      self.advance(self.stepSize);
      self.render();
    }, 700);
  };
  DemoController.prototype.stop = function () {
    this.playing = false;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
  };
  DemoController.prototype.togglePlay = function () {
    if (this.playing) { this.stop(); this.render(); } else { this.play(); }
    return this.playing;
  };

  /* 回退一帧（不重跑引擎，直接用 history 渲染） */
  DemoController.prototype.back = function () {
    this.stop();
    this._lecturePreview = null;
    if (this.history.length > 1) this.history.pop();
    this.render();
  };

  /* 快进 30 天 */
  DemoController.prototype.fast = function () {
    this.advance(30);
    this.render();
  };

  /* 回放到指定帧索引（时间轴拖拽） */
  DemoController.prototype.seekToFrame = function (idx) {
    this.stop();
    this._lecturePreview = null;
    idx = Math.max(0, Math.min(this.history.length - 1, idx));
    this.renderAt(idx);
  };

  /* 打书签（当前帧） */
  DemoController.prototype.addBookmark = function (note) {
    const frame = this.history[this.history.length - 1];
    const b = { day: frame ? frame.day : 0, note: note || '' };
    this.bookmarks.push(b);
    return b;
  };

  /* 加载剧本：重置到剧本种子 + 设置剧本 + 推进到剧本开头 */
  DemoController.prototype.loadScript = function (id) {
    const list = root.GP.DEMO_SCRIPTS || [];
    const sc = list.find(x => x.id === id);
    if (!sc) return null;
    this.scriptId = id;
    this.reset(sc.seed);
    // 第 0 天注入（atDay:0）：引擎 day 从 0 起步，advance 先 step 后判 atDay，
    // 故 atDay:0 的注入必须在重置后、首次推进前手动触发一次，否则永远不执行。
    if (sc.steps) root.GP.demoRunScriptSteps(sc, this.engine, 0);
    // 书签由讲稿点（sp）派生：时间轴金点 + 导出讲义共用；无 sp 时回退原 bookmarks
    this.bookmarks = sc.sp
      ? sc.sp.map(p => ({ day: p.atDay, note: p.title }))
      : (sc.bookmarks || []).map(b => ({ day: b.day, note: b.note }));
    this.render();
    return sc;
  };
  DemoController.prototype.currentScript = function () {
    if (!this.scriptId) return null;
    return (root.GP.DEMO_SCRIPTS || []).find(x => x.id === this.scriptId) || null;
  };

  /* 序列化（自动存档用）：seed + 帧数 + 书签 + 剧本 */
  DemoController.prototype.serialize = function () {
    return {
      seed: this.seed,
      frames: this.history.slice(0, this.history.length), // 回放帧已含全部指标
      bookmarks: this.bookmarks.slice(),
      scriptId: this.scriptId,
      day: this.history.length ? this.history[this.history.length - 1].day : 0,
    };
  };

  /* 渲染钩子（由 教师演示层.html 注入 projector 渲染函数） */
  DemoController.prototype.render = function () {
    if (typeof this.opts.onRender === 'function') this.opts.onRender(this);
  };
  DemoController.prototype.renderAt = function (idx) {
    if (typeof this.opts.onRenderFrame === 'function') this.opts.onRenderFrame(this, idx);
  };

  root.GP = root.GP || {};
  root.GP.DemoController = DemoController;
})(typeof window !== 'undefined' ? window : globalThis);
