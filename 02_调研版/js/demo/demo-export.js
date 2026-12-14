/* ============================================================
 * demo-export.js — 第 3 档（教师演示层）讲义导出
 *
 * 一键导出课堂材料包（逐个下载，无 zip 依赖）：
 *   1. 数据 CSV   —— 引擎 exportCSV()（宏观/企业/贸易矩阵）+ history 汇总
 *   2. 画面 PNG   —— 4 张大曲线 canvas 各一张
 *   3. 讲义 md    —— 剧本标题 + 讲解要点 + 书签时间线 + 关键数据表 + 结论留白
 * ============================================================ */
(function (root) {
  'use strict';

  function download(filename, content, mime) {
    const blob = new Blob(['\ufeff' + content], { type: (mime || 'text/plain') + ';charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function downloadPNG(canvas, filename) {
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* 导出全套：CSV + 4 PNG + md */
  function exportHandout(ctrl) {
    const e = ctrl.engine;
    const script = ctrl.currentScript();
    const hist = ctrl.history;
    const first = hist[0] || { M: 0, cpi: 0, unemp: 0, gini: 0 };
    const last = hist[hist.length - 1] || first;
    const tag = 'gp-demo-seed' + ctrl.seed + '-' + (script ? script.id : 'free');

    // 1) 数据 CSV（引擎全量 + 演示帧汇总）
    let csv = '';
    try { csv = e.exportCSV(); } catch (err) { csv = '// exportCSV 失败: ' + err.message; }
    download(tag + '.csv', csv, 'text/csv');

    // 2) 4 张曲线 PNG
    [['chartPI', 'cpi'], ['chartM', 'M'], ['chartUnemp', 'unemp'], ['chartCash', 'cash']].forEach(([id]) => {
      downloadPNG(document.getElementById(id), tag + '-' + id + '.png');
    });

    // 3) 讲义 md：讲稿时间线（含现象/机制/提问，可直接当教案用）
    const sp = (script && script.sp) || [];
    const lectureLines = sp.length
      ? sp.map(p => '- **D' + p.atDay + ' · ' + p.title + '**\n  - 现象：' + p.phenomenon + '\n  - 机制：' + p.mechanism + '\n  - 提问：' + p.question).join('\n')
      : (ctrl.bookmarks.map(b => '- D' + b.day + '：' + (b.note || '')).join('\n') || '- 无');

    // 关键转折点：从讲稿点对应天数取样（首帧 + 每个讲稿点所在帧 + 末帧，去重去重）
    const sampleDays = [0];
    for (const p of sp) if (p.atDay > 0) sampleDays.push(p.atDay);
    const lastDay = last.day;
    if (sampleDays[sampleDays.length - 1] !== lastDay) sampleDays.push(lastDay);
    // 去重 + 升序
    const uniqDays = Array.from(new Set(sampleDays)).sort((a, b) => a - b);
    const pivotRows = uniqDays
      .map(d => {
        const f = hist[d] || hist[hist.length - 1];
        return '| D' + d + ' | ' + fmt0(f.M) + ' | ' + f.cpi + ' | ' + f.unemp + '% | ' + f.gini + ' |';
      })
      .join('\n');

    // 课堂结论：基于引擎实际状态自动生成草稿，教师可在此基础上补充
    const concl = buildConclusionDraft(ctrl);

    const md = [
      '# ' + (script ? script.title : '自由演示') + ' · 课堂讲义',
      '',
      '> 种子 ' + ctrl.seed + ' · 运行至第 ' + last.day + ' 天 · 生成 ' + new Date().toLocaleString('zh-CN'),
      '',
      '## 一、演示内容',
      script ? script.desc : '',
      '',
      '## 二、讲解要点',
      (script && script.note) || '',
      '',
      '## 三、讲稿时间线（逐日讲稿）',
      lectureLines,
      '',
      '## 四、关键数据（关键转折点）',
      '',
      '| 天数 | 货币 M | 物价 CPI | 失业率 | 基尼系数 |',
      '|---|---|---|---|---|',
      pivotRows,
      '',
      '## 五、课堂结论（自动草稿，可修改）',
      '',
      '- 现象：' + concl.phenomenon,
      '- 机制：' + concl.mechanism,
      '- 与学生讨论：' + concl.discussion,
      '',
    ].join('\n');
    download(tag + '.md', md, 'text/markdown');
  }

  function fmt0(n) { return Math.round(Number(n) || 0).toLocaleString('zh-CN'); }

  /* 基于引擎实际状态自动生成课堂结论草稿（现象/机制/讨论三段） */
  function buildConclusionDraft(ctrl) {
    const script = ctrl.currentScript();
    const hist = ctrl.history;
    const first = hist[0] || { M: 0, cpi: 0, unemp: 0, gini: 0 };
    const last = hist[hist.length - 1] || first;
    const dM = last.M - first.M;
    const dCpi = last.cpi - first.cpi;
    const dUnemp = (last.unemp || 0) - (first.unemp || 0);

    const phenomenon = '本局从第 ' + first.day + ' 天运行到第 ' + last.day + ' 天：'
      + '货币 M ' + (dM >= 0 ? '增加' : '减少') + ' ' + fmt0(Math.abs(dM))
      + '（' + fmt0(first.M) + ' → ' + fmt0(last.M) + '），'
      + '物价 CPI ' + (dCpi >= 0 ? '上升' : '下降') + ' ' + Math.abs(dCpi).toFixed(1)
      + '（' + first.cpi + ' → ' + last.cpi + '），'
      + '失业率 ' + (dUnemp >= 0 ? '上升' : '下降') + ' ' + Math.abs(dUnemp).toFixed(1) + ' 个百分点'
      + '（' + first.unemp + '% → ' + last.unemp + '%）。';

    const mechanism = (script && script.note)
      ? script.note
      : '观察各项指标之间的传导关系：货币、物价、就业并非同步变化，中间隔着产出、需求与竞争的层层传导。';

    const discussion = (script && script.sp && script.sp.length)
      ? '结合讲稿时间线，重点与学生讨论：' + script.sp.map(p => p.question).filter(Boolean).slice(0, 3).join('；') + '。'
      : '请学生结合关键数据表，讨论指标变化背后的传导机制与因果关系。';

    return {
      phenomenon,
      mechanism,
      discussion,
    };
  }

  root.GP = root.GP || {};
  root.GP.demoExportHandout = exportHandout;
})(typeof window !== 'undefined' ? window : globalThis);
