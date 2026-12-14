/* ============================================================
 * review.js — 复盘报告（部件④，纯函数，零副作用，可无头测）
 *
 * buildReview(engine) → { overview, theoriesHit, milestones, stats }
 * buildReviewCSV(review) → 决策×理论对照表逐行 CSV
 * 只读 engine.decisionLog / hitTheories / macro.history / snapshot，不改任何状态。
 * ============================================================ */
(function (root) {
  'use strict';

  const THEORY_BY_ID = {};
  (root.GP.THEORY_RULES || []).forEach(r => { THEORY_BY_ID[r.id] = r; });

  const MILE_TYPES = {
    borrow: '借贷', repay: '还贷', openStore: '开分店', openCentralKitchen: '中央厨房',
    buildFacility: '建设施', exportGoods: '出口', importGoods: '进口',
    buildForeignFactory: '海外建厂', setPolicy: '调政策', setFx: '调汇率',
    issueIPO: '上市', issueBond: '发债', acquireFirm: '并购', hire: '雇人', fire: '裁员',
  };

  /* 关键转折点：取大额/战略性决策 */
  function buildMilestones(log) {
    const out = [];
    for (const d of log) {
      let desc = MILE_TYPES[d.type] || d.type;
      const p = d.params || {};
      if (d.type === 'borrow' && (p.qty || 0) >= 5000) desc = '大额借贷 ¥' + p.qty;
      if (d.type === 'buildFacility') desc = '建成' + ({ mill: '磨坊', farm: '麦田', pastry: '糕点线' }[p.facility] || p.facility);
      if (d.type === 'exportGoods' || d.type === 'importGoods') desc += ' ' + (p.good || '') + '×' + (p.qty || 0);
      if (d.type === 'acquireFirm') desc = '并购 ' + (p.target || '');
      out.push({ day: d.day, type: d.type, desc });
      if (out.length >= 40) break;
    }
    return out;
  }

  function buildReview(engine) {
    const s = engine.snapshot();
    const me = s.firms[0] || {};
    const log = engine.decisionLog || [];
    const stats = { totalBorrow: 0, totalRepay: 0, totalExport: 0, totalImport: 0, storesBuilt: 0, facilities: 0, ipo: 0, mna: 0 };
    for (const d of log) {
      const q = Number((d.params || {}).qty) || 0;
      if (d.type === 'borrow') stats.totalBorrow += q;
      else if (d.type === 'repay') stats.totalRepay += q;
      else if (d.type === 'exportGoods') stats.totalExport += q;
      else if (d.type === 'importGoods') stats.totalImport += q;
      else if (d.type === 'openStore') stats.storesBuilt++;
      else if (d.type === 'buildFacility') stats.facilities++;
      else if (d.type === 'issueIPO') stats.ipo++;
      else if (d.type === 'acquireFirm') stats.mna++;
    }

    // 阶段轨迹（从 macro.history 采样，每 ~10 天一条）
    const phaseHistory = [];
    const hist = engine.macro.history || [];
    for (let i = 0; i < hist.length; i += Math.max(1, Math.floor(hist.length / 12))) {
      phaseHistory.push({ day: hist[i].day, phase: hist[i].phase || '' });
    }
    if (hist.length && (!phaseHistory.length || phaseHistory[phaseHistory.length - 1].day !== s.day)) {
      phaseHistory.push({ day: s.day, phase: s.macro.phase || '' });
    }

    // 决策 → 理论对照（每个命中理论找到最近触发它的决策）
    const theoriesHit = [];
    (engine.hitTheories || []).forEach(id => {
      const rule = THEORY_BY_ID[id];
      const dec = [...log].reverse().find(d => !rule || !rule.on.length || rule.on.includes(d.type));
      theoriesHit.push({
        id, title: rule ? rule.title : id, book: rule ? rule.book : '',
        evidence: rule ? rule.explain : '', day: dec ? dec.day : 0,
        decision: dec ? (MILE_TYPES[dec.type] || dec.type) + ' D' + dec.day : '',
      });
    });

    return {
      overview: {
        days: s.day,
        finalCash: me.cash || 0,
        finalShare: Math.round((me.influence || 0) * 100) + '%',
        phaseHistory,
      },
      theoriesHit,
      milestones: buildMilestones([...log].reverse()),
      stats,
    };
  }

  /* 决策×理论对照表 CSV */
  function buildReviewCSV(review) {
    const head = ['day', '理论', '课本出处', '对应决策', '证据'].join(',');
    const rows = review.theoriesHit.map(t =>
      [t.day, '"' + t.title + '"', '"' + t.book + '"', '"' + t.decision + '"', '"' + t.evidence + '"'].join(',')
    );
    return head + '\n' + (rows.join('\n') || '(无命中理论)');
  }

  root.GP = root.GP || {};
  root.GP.buildReview = buildReview;
  root.GP.buildReviewCSV = buildReviewCSV;
})(typeof window !== 'undefined' ? window : globalThis);
