/*
 * 潮汐调和分析系统 · 界面交互
 * 串联数据检查、调和分析、潮汐预报、深度基准面、基准传递与成果报告。
 */
(function () {
  'use strict';

  var C = window.TidalCore;
  var CH = window.TidalCharts;

  var state = {
    records: [],
    qc: null,
    tz: 8,
    unit: 'm',
    analysis: null,
    model: null,
    lat: null,
    numLat: null,
    prediction: null,
    transfer: {},
    fileName: '',
    timeBase: null,
    lastMeta: null
  };

  function $(id) { return document.getElementById(id); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function fmt(v, d) { return (v == null || !isFinite(v)) ? '—' : Number(v).toFixed(d); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t.__timer);
    t.__timer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  function setStatus(text, cls) {
    var b = $('statusBadge');
    b.className = 'status-badge' + (cls ? ' ' + cls : '');
    b.innerHTML = '<span class="dot"></span>' + esc(text);
  }
  function download(name, text, mime, bom) {
    var parts = bom ? ['\ufeff', text] : [text];
    var blob = new Blob(parts, { type: mime || 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  /* ------------------------------------------------------------------ */
  /* 导航                                                               */
  /* ------------------------------------------------------------------ */

  function go(panel) {
    $$('.nav-item').forEach(function (b) { b.classList.toggle('active', b.dataset.panel === panel); });
    $$('.panel').forEach(function (p) { p.classList.toggle('active', p.id === 'panel-' + panel); });
    var target = $('panel-' + panel);
    if (target) requestAnimationFrame(function () { CH.redrawAll(target); });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  $$('.nav-item').forEach(function (b) {
    b.addEventListener('click', function () { go(b.dataset.panel); });
  });

  /* ------------------------------------------------------------------ */
  /* 分潮选择与设置表                                                    */
  /* ------------------------------------------------------------------ */

  var DEFAULT_UNCHECKED = { Sa: true, SSa: true };

  function buildConstGrid() {
    var box = $('constGrid');
    box.innerHTML = '';
    C.CONSTITUENTS.forEach(function (d) {
      var label = document.createElement('label');
      label.className = 'const-item';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = d.name;
      cb.checked = !DEFAULT_UNCHECKED[d.name];
      cb.addEventListener('change', refreshSettingsTables);
      label.appendChild(cb);
      var span = document.createElement('span');
      span.textContent = d.name;
      label.appendChild(span);
      var small = document.createElement('small');
      small.textContent = d.speed.toFixed(2);
      label.appendChild(small);
      box.appendChild(label);
    });
  }

  function checkedNames() {
    return $$('#constGrid input:checked').map(function (c) { return c.value; });
  }

  function durationHours() {
    return state.qc ? state.qc.durationHours : 0;
  }

  function tieNeeded(q) {
    var d = C.DEFAULT_TIES[q];
    var needH = 360 / Math.abs(C.speedOf(q) - C.speedOf(d.to));
    var dur = durationHours();
    return dur > 0 && dur < needH;
  }

  function buildTieTable() {
    var tb = $('tieTable').querySelector('tbody');
    tb.innerHTML = '';
    Object.keys(C.DEFAULT_TIES).forEach(function (q) {
      var d = C.DEFAULT_TIES[q];
      var tr = document.createElement('tr');
      tr.innerHTML =
        '<td><label class="check" style="padding:0"><input type="checkbox" data-tie="' + q + '"> ' + q + '</label></td>' +
        '<td class="name">' + d.to + '</td>' +
        '<td class="num"><input type="number" class="tie-k" data-q="' + q + '" step="0.00001" value="' + d.kappa + '" style="width:96px;padding:3px 6px;font-size:12px"></td>' +
        '<td class="num"><input type="number" class="tie-phi" data-q="' + q + '" step="0.1" value="' + d.phi + '" style="width:86px;padding:3px 6px;font-size:12px"></td>' +
        '<td class="tie-note" style="font-size:11.5px;color:#64748b">—</td>';
      tb.appendChild(tr);
    });
  }

  function resetTieDefaults() {
    $$('#tieTable input[type=checkbox]').forEach(function (cb) {
      cb.checked = tieNeeded(cb.dataset.tie);
    });
    updateTieNotes();
  }

  // 记录足够长时自动启用可分辨的长周期分潮，避免季节信号落入残差
  function resetLongPeriodDefaults() {
    var dur = durationHours();
    [['Sa', 365 * 24], ['SSa', 2 * 365 * 24]].forEach(function (item) {
      var cb = document.querySelector('#constGrid input[value="' + item[0] + '"]');
      if (cb) cb.checked = dur >= item[1];
    });
  }

  function updateTieNotes() {
    $$('#tieTable tbody tr').forEach(function (tr) {
      var cb = tr.querySelector('input[type=checkbox]');
      var note = tr.querySelector('.tie-note');
      var q = cb.dataset.tie;
      var d = C.DEFAULT_TIES[q];
      var needD = 360 / Math.abs(C.speedOf(q) - C.speedOf(d.to)) / 24;
      if (cb.checked) note.textContent = '约束（需 ' + needD.toFixed(1) + ' d）';
      else note.textContent = '自由估计（需 ' + needD.toFixed(1) + ' d）';
    });
  }

  function refreshSettingsTables() {
    updateTieNotes();
    var dur = durationHours();
    var names = checkedNames();
    var tb = $('rayleighTable').querySelector('tbody');
    var tag = $('rayleighTag');
    if (!names.length) {
      tb.innerHTML = '<tr><td colspan="6" class="empty">至少选择一个分潮。</td></tr>';
      tag.textContent = '未选择分潮';
      return;
    }
    var tieOn = {};
    $$('#tieTable input[type=checkbox]').forEach(function (cb) { tieOn[cb.dataset.tie] = cb.checked; });
    var rows = names.map(function (nm) {
      var bestSep = Infinity, nearest = null;
      names.forEach(function (on) {
        if (on === nm) return;
        var sep = Math.abs(C.speedOf(nm) - C.speedOf(on));
        if (sep < bestSep) { bestSep = sep; nearest = on; }
      });
      var needD = bestSep === Infinity ? 0 : 360 / bestSep / 24;
      var tied = !!tieOn[nm];
      var constrained = Object.keys(tieOn).some(function (q) { return tieOn[q] && C.DEFAULT_TIES[q].to === nm; });
      var status, handle;
      if (tied) { status = '<span class="pill tied">约束</span>'; handle = '差比约束于 ' + C.DEFAULT_TIES[nm].to; }
      else if (dur > 0 && dur / 24 >= needD) { status = '<span class="pill free">满足</span>'; handle = constrained ? '独立估计（含随从分潮）' : '独立估计'; }
      else if (dur > 0) { status = '<span class="pill bad">不足</span>'; handle = '记录不足，建议施加差比约束'; }
      else { status = '<span class="pill borrowed">待定</span>'; handle = '载入数据后判定'; }
      return '<tr><td class="name">' + nm + '</td><td>' + (nearest || '—') + '</td>' +
        '<td class="num">' + (bestSep === Infinity ? '—' : bestSep.toFixed(4)) + '</td>' +
        '<td class="num">' + (needD ? needD.toFixed(1) : '—') + '</td>' +
        '<td class="num">' + (dur > 0 ? (dur / 24).toFixed(1) + ' d' : '—') + '</td>' +
        '<td>' + status + ' ' + handle + '</td></tr>';
    });
    tb.innerHTML = rows.join('');
    var bad = names.filter(function (nm) {
      if (tieOn[nm]) return false;
      var bestSep = Infinity;
      names.forEach(function (on) { if (on !== nm) bestSep = Math.min(bestSep, Math.abs(C.speedOf(nm) - C.speedOf(on))); });
      return dur > 0 && bestSep !== Infinity && dur / 24 < 360 / bestSep / 24;
    });
    tag.textContent = dur > 0 ? (bad.length ? bad.length + ' 个分潮不满足分辨条件' : '全部满足 Rayleigh 条件') : '待载入数据';
  }

  function updateModeNote() {
    var v = $('modeSelect').value;
    var dur = durationHours();
    var note;
    if (v === 'auto') {
      var auto = dur >= 18.6 * 365.25 * 24 ? '超长期（≥18.6 年，不施加交点订正）'
        : (dur >= 365.25 * 24 ? '长期资料（1～18.6 年，逐时交点订正）' : '短期资料（<1 年，差比约束平差）');
      note = dur > 0 ? '当前记录 ' + (dur / 24).toFixed(1) + ' d，自动采用：' + auto + '。' : '自动判定将依据记录时长选择 I.4 或 I.5 对应模型。';
    } else if (v === 'short') {
      note = '短期资料模式：按附录 I.5 对不可分辨分潮施加差比关系，与主分潮联合求解。';
    } else if (v === 'long') {
      note = '长期资料模式：按附录 I.4 逐时计算交点因子 f 与交点订正角 u，独立估计各分潮。';
    } else {
      note = '超长期资料模式：交点订正影响可忽略，按平均交点因子处理。';
    }
    $('modeNote').textContent = note;
  }

  /* ------------------------------------------------------------------ */
  /* 数据载入与检查                                                      */
  /* ------------------------------------------------------------------ */

  function loadRecords(records, meta) {
    meta = meta || {};
    state.records = records;
    state.fileName = meta.name || '';
    state.lastMeta = meta;
    state.timeBase = meta.timeBase || null;
    state.qc = C.qc(records);
    state.analysis = null;
    state.model = null;
    state.lat = null;
    state.numLat = null;
    state.prediction = null;
    state.transfer = {};
    $('btnGoSettings').disabled = !records.length;
    $('btnAnalyse').disabled = !records.length;
    $('btnBuildReport').disabled = true;
    $('reportPreview').innerHTML = '<div class="empty">完成调和分析后可生成报告。</div>';
    renderQC(meta);
    renderPreview();
    resetTieDefaults();
    resetLongPeriodDefaults();
    refreshSettingsTables();
    updateModeNote();
    setStatus('已载入 ' + records.length + ' 条记录', 'run');
    if (records.length) toast('已载入 ' + records.length + ' 条有效记录');
  }

  function renderQC(meta) {
    var q = state.qc;
    var bs = $$('#qcStats .stat b');
    var tag = $('qcTag');
    if (!q || !q.n) {
      bs.forEach(function (b) { b.textContent = '—'; });
      tag.textContent = '待载入';
      $('tzCheck').hidden = true;
      $('qcIssues').innerHTML = '<div class="empty">载入数据后显示检查结论。</div>';
      return;
    }
    bs[0].textContent = q.n.toLocaleString();
    bs[1].textContent = (q.durationDays).toFixed(2) + ' d';
    bs[2].textContent = q.medianIntervalMin != null ? q.medianIntervalMin.toFixed(0) + ' min' : '—';
    bs[3].textContent = q.missingRatio != null ? (q.missingRatio * 100).toFixed(1) + '%' : '—';
    bs[4].textContent = fmt(q.min, 2) + ' ~ ' + fmt(q.max, 2) + ' m';
    bs[5].textContent = q.gaps.length + ' 处';
    renderTimeBase();

    var issues = q.issues.slice();
    if (meta.skipped) issues.push('解析时跳过 ' + meta.skipped + ' 行无效记录' + (meta.duplicates ? '，合并 ' + meta.duplicates + ' 个重复时刻' : ''));
    var box = $('qcIssues');
    var html = '';
    if (!issues.length) {
      html = '<div class="issue ok"><span class="ic">✓</span><span>数据完整性、记录时长与输出间隔满足 GB 12327—2022 相关要求。</span></div>';
      tag.textContent = '通过';
    } else {
      issues.forEach(function (txt) {
        var bad = /不足 3 d/.test(txt);
        html += '<div class="issue ' + (bad ? 'bad' : 'warn') + '"><span class="ic">!</span><span>' + esc(txt) + '</span></div>';
      });
      tag.textContent = issues.some(function (t) { return /3 d/.test(t); }) ? '异常' : '注意';
    }
    box.innerHTML = html;
  }

  // 时间基准自检：区分“时间戳绝对时刻是否正确”和“迟角基准是否与国内一致”
  function renderTimeBase() {
    var box = $('tzCheck');
    var q = state.qc;
    if (!box) return;
    if (!q || !q.n) { box.hidden = true; return; }
    var tb = state.timeBase || {};
    var ptz = tb.parsedTz == null ? state.tz : tb.parsedTz;
    var cls = '', title = '', detail = '', showShift = false;

    if (tb.kind === 'CST') {
      if (tb.explicit || ptz === 8) {
        if (state.tz === 8) {
          cls = 'ok';
          title = '时间基准：北京时';
          detail = (tb.explicit ? tb.evidence + '，' : '文件未带偏移，') + '解析与设置一致，可直接用于调和分析。';
        } else {
          cls = 'warn';
          title = '时间基准：北京时，迟角基准为 UTC';
          detail = '时间戳绝对时刻正确，但当前按 UTC 计算平衡潮辐角，迟角与国内成果存在相位基准差异。建议改回北京时并重新载入。';
        }
      } else {
        cls = 'bad';
        title = '时间基准：北京时被按 UTC 解析';
        detail = '时间戳无偏移，载入时按 UTC 解析，存在 8 小时偏差。请将分析设置改为北京时并重新载入数据。';
      }
    } else if (tb.kind === 'UTC') {
      if (tb.explicit || ptz === 0) {
        cls = 'ok';
        title = '时间基准：UTC' + (state.tz === 8 ? '（已换算为北京时）' : '');
        detail = (tb.explicit ? tb.evidence + '，' : '') + (state.tz === 8 ? '按绝对时刻解析，显示为北京时。' : '与当前设置一致。');
      } else {
        cls = 'warn';
        title = '时间基准：疑似 UTC，存在 8 小时偏差';
        detail = tb.evidence + '，但时间戳未带偏移，载入时按北京时解析。请确认后整体 +8 h 换算。';
        showShift = true;
      }
    } else if (tb.kind === 'LOCAL') {
      cls = 'warn';
      title = '时间基准：地方时';
      detail = tb.evidence + '，与北京时存在经度差（象山港约 7.6 min），建议换算为北京时后再分析。';
    } else if (tb.kind === 'MIXED') {
      cls = 'bad';
      title = '时间基准：混合时区';
      detail = tb.evidence + '，请统一为北京时后重新载入。';
    } else {
      title = '时间基准：未标注';
      detail = '文件未声明时区，当前按' + (state.tz === 8 ? '北京时' : 'UTC') + '解析。若原始资料为 UTC，请切换设置或重新载入。';
    }

    box.hidden = false;
    box.className = 'tz-check' + (cls ? ' ' + cls : '');
    $('tzTitle').textContent = title;
    $('tzDetail').textContent = detail;
    $('btnShift8').hidden = !showShift;
  }

  function renderPreview() {
    var card = $('previewCard');
    var recs = state.records;
    if (!recs.length) { card.hidden = true; return; }
    card.hidden = false;
    $('previewTag').textContent = '显示前 60 条 / 共 ' + recs.length.toLocaleString() + ' 条';
    var tb = $('previewTable').querySelector('tbody');
    var rows = [];
    var lim = Math.min(60, recs.length);
    for (var i = 0; i < lim; i++) {
      var gap = i ? ((recs[i].t - recs[i - 1].t) / 60000).toFixed(0) : '—';
      rows.push('<tr><td class="num">' + (i + 1) + '</td><td>' + C.formatDateTime(recs[i].t, state.tz) +
        '</td><td class="num">' + recs[i].z.toFixed(3) + '</td><td class="num">' + gap + '</td></tr>');
    }
    tb.innerHTML = rows.join('');
  }

  function handleText(text, name) {
    var parsed = C.parseTideText(text, { tzOffset: state.tz });
    if (!parsed.records.length) {
      toast('未解析到有效数据，请检查格式');
      return;
    }
    var factor = state.unit === 'cm' ? 0.01 : 1;
    var records = parsed.records.map(function (r) { return { t: r.t, z: r.z * factor }; });
    loadRecords(records, {
      name: name || '粘贴数据',
      skipped: parsed.skipped,
      duplicates: parsed.duplicates,
      timeBase: {
        kind: parsed.timeBase.kind,
        explicit: parsed.timeBase.explicit,
        evidence: parsed.timeBase.evidence,
        counts: parsed.timeBase.counts,
        parsedTz: state.tz
      }
    });
    go('settings');
  }

  function readFile(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var buf = reader.result;
      var text = '';
      try { text = new TextDecoder('utf-8').decode(buf); } catch (e) { text = ''; }
      if (!text || text.indexOf('\uFFFD') >= 0) {
        try { text = new TextDecoder('gbk').decode(buf); } catch (e2) { /* 保留 UTF-8 结果 */ }
      }
      handleText(text, file.name);
    };
    reader.onerror = function () { toast('文件读取失败'); };
    reader.readAsArrayBuffer(file);
  }

  $('fileInput').addEventListener('change', function (e) {
    if (e.target.files && e.target.files[0]) readFile(e.target.files[0]);
    e.target.value = '';
  });
  var dz = $('dropZone');
  dz.addEventListener('click', function (e) {
    if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'LABEL') $('fileInput').click();
  });
  ['dragenter', 'dragover'].forEach(function (ev) {
    dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.add('drag'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    dz.addEventListener(ev, function (e) { e.preventDefault(); dz.classList.remove('drag'); });
  });
  dz.addEventListener('drop', function (e) {
    if (e.dataTransfer.files && e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]);
  });

  $('btnDemo').addEventListener('click', function () {
    var demo = C.generateDemo({ days: 30, stepMinutes: 10, noise: 0.015 });
    loadRecords(demo.records, { name: '示例数据（30 d，10 min）' });
    go('settings');
  });
  $('btnClear').addEventListener('click', function () {
    state.records = [];
    state.qc = null;
    state.analysis = null;
    state.model = null;
    state.lat = null;
    state.prediction = null;
    state.transfer = {};
    state.timeBase = null;
    state.lastMeta = null;
    $('previewCard').hidden = true;
    $('btnGoSettings').disabled = true;
    $('btnAnalyse').disabled = true;
    $('btnBuildReport').disabled = true;
    $('reportPreview').innerHTML = '<div class="empty">完成调和分析后可生成报告。</div>';
    renderQC(null);
    resetLongPeriodDefaults();
    refreshSettingsTables();
    setStatus('未载入数据');
    toast('已清空');
  });
  $('btnParsePaste').addEventListener('click', function () {
    var text = $('pasteArea').value.trim();
    if (!text) { toast('请先粘贴数据'); return; }
    handleText(text, '粘贴数据');
  });
  $('btnGoSettings').addEventListener('click', function () { go('settings'); });
  $('btnShift8').addEventListener('click', function () {
    if (!state.records.length) return;
    var meta = state.lastMeta || {};
    var recs = state.records.map(function (r) { return { t: r.t + 8 * 3600000, z: r.z }; });
    loadRecords(recs, {
      name: meta.name,
      skipped: meta.skipped,
      duplicates: meta.duplicates,
      timeBase: { kind: 'CST', explicit: false, parsedTz: 8, evidence: '已按 +8 h 换算为北京时' }
    });
    toast('已将全部时间戳整体 +8 小时（UTC → 北京时）');
  });
  $('modeSelect').addEventListener('change', updateModeNote);
  $('tzSelect').addEventListener('change', function () {
    state.tz = +$('tzSelect').value;
    renderTimeBase();
    if (state.records.length) toast('时区已切换，请重新载入数据以统一迟角基准');
  });
  $('unitSelect').addEventListener('change', function () { state.unit = $('unitSelect').value; });
  $('tieTable').addEventListener('change', function (e) {
    if (e.target.type === 'checkbox') { updateTieNotes(); refreshSettingsTables(); }
  });

  /* ------------------------------------------------------------------ */
  /* 调和分析                                                            */
  /* ------------------------------------------------------------------ */

  function buildTieParams() {
    var tp = {};
    $$('#tieTable tbody tr').forEach(function (tr) {
      var cb = tr.querySelector('input[type=checkbox]');
      var q = cb.dataset.tie;
      if (!cb.checked) { tp[q] = null; return; }
      var k = parseFloat(tr.querySelector('.tie-k').value);
      var ph = parseFloat(tr.querySelector('.tie-phi').value);
      tp[q] = {
        to: C.DEFAULT_TIES[q].to,
        kappa: isFinite(k) ? k : C.DEFAULT_TIES[q].kappa,
        phi: isFinite(ph) ? ph : 0
      };
    });
    return tp;
  }

  function showAnalysisMsg(text, kind) {
    var box = $('analysisMsg');
    box.className = 'analysis-msg show ' + kind;
    box.innerHTML = text;
  }

  $('btnAnalyse').addEventListener('click', function () {
    if (!state.records.length) { toast('请先载入数据'); return; }
    var names = checkedNames();
    if (!names.length) { toast('请至少选择一个分潮'); return; }
    var opts = {
      tzOffset: state.tz,
      mode: $('modeSelect').value,
      constituents: names,
      rejectOutliers: $('rejectOutliers').checked,
      tieParams: buildTieParams(),
      longPeriod: {
        Sa: { H: parseFloat($('saH').value) || 0, g: parseFloat($('saG').value) || 0 },
        SSa: { H: parseFloat($('ssaH').value) || 0, g: parseFloat($('ssaG').value) || 0 }
      }
    };
    var res;
    try {
      res = C.analyse(state.records, opts);
    } catch (err) {
      showAnalysisMsg('分析失败：' + esc(err.message), 'bad');
      go('settings');
      return;
    }
    state.analysis = res;
    state.model = {
      mean: res.mean,
      nodal: res.nodal,
      tzOffset: state.tz,
      constituents: res.constituents.map(function (c) { return { name: c.name, H: c.H, g: c.g }; })
    };
    state.numLat = null;
    state.prediction = null;
    state.transfer = {};

    var map = {};
    res.constituents.forEach(function (c) { map[c.name] = { H: c.H, g: c.g }; });
    state.lat = C.computeLAT(map);

    renderResults();
    renderDatum();
    initPredictDefaults();
    $('btnBuildReport').disabled = false;

    var msg = '分析完成：' + res.constituents.filter(function (c) { return c.estimated === 'free'; }).length +
      ' 个分潮独立估计，' + res.constituents.filter(function (c) { return c.estimated === 'tied'; }).length +
      ' 个分潮差比约束，残差中误差 ' + (res.rmse * 100).toFixed(2) + ' cm。';
    if (res.outliers.count) msg += ' 已剔除粗差 ' + res.outliers.count + ' 个。';
    if (res.warnings.length) msg += '<br>' + res.warnings.map(esc).join('<br>');
    showAnalysisMsg(msg, 'ok');

    setStatus('分析完成 · ' + res.mode + ' 模式', 'ok');
    go('results');
  });

  /* ------------------------------------------------------------------ */
  /* 成果展示                                                            */
  /* ------------------------------------------------------------------ */

  function modeLabel(m) {
    return m === 'short' ? '短期资料（约束平差）' : (m === 'long' ? '长期资料（时变交点订正）' : '超长期（不施加交点订正）');
  }

  function renderResults() {
    var res = state.analysis;
    if (!res) return;
    $('resultSub').textContent = (state.fileName ? state.fileName + ' · ' : '') +
      '记录 ' + (res.durationHours / 24).toFixed(2) + ' d（' + C.formatDateTime(res.start, state.tz) +
      ' 至 ' + C.formatDateTime(res.end, state.tz) + '）· ' + modeLabel(res.mode);
    $('statMean').textContent = fmt(res.mean, 3) + ' m';
    $('statRmse').textContent = fmt(res.rmse * 100, 2) + ' cm';
    $('statR2').textContent = res.r2.toFixed(5);
    $('statN').textContent = res.nUsed + ' / ' + res.nParams;
    $('statSigma').textContent = fmt(res.sigma0 * 100, 2) + ' cm';
    $('statMode').textContent = res.mode === 'short' ? '短期' : (res.mode === 'long' ? '长期' : '超长期');

    var times = res.records.map(function (r) { return r.t; });
    var obs = res.records.map(function (r) { return r.z; });
    var fit = C.predict(state.model, times, { tzOffset: state.tz });
    $('legendObs').innerHTML =
      '<span><i style="background:#1d4ed8"></i>实测水位</span>' +
      '<span><i style="background:#0e7490"></i>调和拟合</span>';
    CH.line($('chartObs'), {
      times: times,
      series: [
        { name: '实测', color: '#1d4ed8', values: obs, width: 1.2 },
        { name: '拟合', color: '#0e7490', values: fit, width: 1.4 }
      ],
      tzOffset: state.tz,
      yLabel: '水位 (m)',
      unit: ' m',
      yFmt: function (v) { return v.toFixed(2); }
    });

    var resid = [];
    for (var i = 0; i < res.residuals.length; i++) {
      resid.push(res.activeMask[i] ? res.residuals[i] * 100 : null);
    }
    CH.line($('chartRes'), {
      times: times,
      series: [{ name: '残差', color: '#b45309', values: resid, width: 1.1 }],
      tzOffset: state.tz,
      zeroLine: true,
      yLabel: '残差 (cm)',
      unit: ' cm',
      yFmt: function (v) { return v.toFixed(1); }
    });
    $('residualTag').textContent = 'RMSE ' + (res.rmse * 100).toFixed(2) + ' cm · 最大 ' +
      (res.maxResidual * 100).toFixed(1) + ' cm · 剔除 ' + res.outliers.count + ' 点';

    var tb = $('constTable').querySelector('tbody');
    var rows = res.constituents.map(function (c) {
      var pill = c.estimated === 'free' ? '<span class="pill free">独立估计</span>'
        : (c.estimated === 'tied' ? '<span class="pill tied">约束 → ' + c.tiedTo + '</span>'
          : '<span class="pill borrowed">借用值</span>');
      var trCls = c.estimated === 'tied' ? 'tied' : (c.estimated === 'borrowed' ? 'borrowed' : '');
      return '<tr class="' + trCls + '"><td class="name">' + c.name + '</td><td>' + c.type +
        '</td><td class="num">' + c.speed.toFixed(4) + '</td><td class="num">' + c.H.toFixed(3) +
        '</td><td class="num">' + c.g.toFixed(1) + '</td><td class="num">' +
        (isFinite(c.sigmaH) ? (c.sigmaH * 100).toFixed(2) : '—') + '</td><td class="num">' +
        (isFinite(c.sigmaG) ? c.sigmaG.toFixed(2) : '—') + '</td><td class="num">' +
        (c.fMid != null ? c.fMid.toFixed(3) : '—') + '</td><td class="num">' +
        (c.uMid != null ? c.uMid.toFixed(2) : '—') + '</td><td>' + pill + '</td></tr>';
    });
    tb.innerHTML = rows.join('');

    var sorted = res.constituents.slice().filter(function (c) { return c.H > 0; })
      .sort(function (a, b) { return b.H - a.H; });
    var maxH = sorted.length ? sorted[0].H : 1;
    $('ampBars').innerHTML = sorted.map(function (c) {
      var pct = Math.max(1.5, c.H / maxH * 100);
      var cls = c.estimated === 'tied' ? ' tied' : '';
      return '<div class="bar-row"><span class="bar-name">' + c.name + '</span>' +
        '<div class="bar-track"><div class="bar-fill' + cls + '" style="width:' + pct.toFixed(1) + '%"></div></div>' +
        '<span class="bar-val">' + c.H.toFixed(3) + ' m</span></div>';
    }).join('') || '<div class="empty">无有效分潮。</div>';

    renderRayleigh(res.rayleigh);
  }

  function renderRayleigh(list) {
    var tb = $('rayleighTable').querySelector('tbody');
    var dur = state.analysis ? state.analysis.durationHours : 0;
    var rows = list.map(function (r) {
      var status, handle;
      if (r.tied) { status = '<span class="pill tied">约束</span>'; handle = '差比约束于 ' + C.DEFAULT_TIES[r.name].to; }
      else if (r.ok) { status = '<span class="pill free">满足</span>'; handle = r.constrained ? '独立估计（含随从分潮）' : '独立估计'; }
      else { status = '<span class="pill bad">不足</span>'; handle = '记录不足'; }
      return '<tr><td class="name">' + r.name + '</td><td>' + (r.nearest || '—') +
        '</td><td class="num">' + (isFinite(r.sepSpeed) ? r.sepSpeed.toFixed(4) : '—') +
        '</td><td class="num">' + (r.requiredHours ? (r.requiredHours / 24).toFixed(1) : '—') +
        '</td><td class="num">' + (dur / 24).toFixed(1) + ' d</td><td>' + status + ' ' + handle + '</td></tr>';
    });
    tb.innerHTML = rows.join('');
    var bad = list.filter(function (r) { return !r.ok; }).length;
    $('rayleighTag').textContent = bad ? bad + ' 个分潮不满足分辨条件' : '全部满足 Rayleigh 条件';
  }

  $('btnExportConst').addEventListener('click', function () {
    var res = state.analysis;
    if (!res) { toast('请先完成分析'); return; }
    var lines = ['分潮,类型,角速率(°/h),振幅H(m),迟角g(°),中误差σH(cm),中误差σg(°),估计方式,约束主分潮'];
    res.constituents.forEach(function (c) {
      lines.push([c.name, c.type, c.speed.toFixed(4), c.H.toFixed(3), c.g.toFixed(1),
        isFinite(c.sigmaH) ? (c.sigmaH * 100).toFixed(2) : '',
        isFinite(c.sigmaG) ? c.sigmaG.toFixed(2) : '',
        c.estimated === 'free' ? '独立估计' : (c.estimated === 'tied' ? '差比约束' : '借用值'),
        c.tiedTo || ''].join(','));
    });
    download('调和常数_' + (state.fileName || 'tide') + '.csv', lines.join('\r\n'), 'text/csv;charset=utf-8', true);
    toast('已导出调和常数 CSV');
  });
  $('btnToPredict').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成分析'); return; }
    go('predict');
  });

  /* ------------------------------------------------------------------ */
  /* 潮汐预报                                                            */
  /* ------------------------------------------------------------------ */

  function toLocalInput(ms) {
    return C.formatDateTime(ms, state.tz).replace(' ', 'T');
  }
  function parseLocalInput(v) {
    var m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return null;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - state.tz * 3600000;
  }

  function initPredictDefaults() {
    var res = state.analysis;
    if (!res) return;
    $('predStart').value = toLocalInput(res.end);
    $('predEnd').value = toLocalInput(res.end + 3 * 86400000);
    $('datumLInput').value = state.lat ? state.lat.L.toFixed(3) : '0';
    $('predTag').textContent = '待生成';
  }

  $('predDatum').addEventListener('change', function () {
    $('mslElev').disabled = $('predDatum').value !== 'height';
  });

  $('btnPredict').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成调和分析'); return; }
    var start = parseLocalInput($('predStart').value);
    var end = parseLocalInput($('predEnd').value);
    if (start == null || end == null) { toast('请填写有效的起止时间'); return; }
    if (end <= start) { toast('结束时间必须晚于起始时间'); return; }
    if (end - start > 366 * 86400000) { toast('预报时段不宜超过 1 年'); return; }
    var step = +$('predStep').value;
    var nodal = $('predNodal').value === '1';
    var pr = C.predictRange(state.model, start, end, step, { tzOffset: state.tz, nodal: nodal });
    var mode = $('predDatum').value;
    var L = parseFloat($('datumLInput').value) || 0;
    var mslElev = parseFloat($('mslElev').value) || 0;
    var values = pr.values.map(function (z) {
      if (mode === 'chart') return z - state.model.mean + L;
      if (mode === 'height') return z - state.model.mean + mslElev;
      return z;
    });
    state.prediction = {
      times: pr.times, values: values, step: step, datum: mode, L: L,
      mslElev: mslElev, nodal: nodal, start: start, end: end
    };
    renderPrediction();
  });

  function datumLabel(mode) {
    return mode === 'chart' ? '深度基准面以上' : (mode === 'height' ? '1985 国家高程基准' : '平均海面');
  }

  function renderPrediction() {
    var p = state.prediction;
    if (!p) return;
    var label = datumLabel(p.datum);
    $('predTag').textContent = C.formatDateTime(p.start, state.tz) + ' 至 ' + C.formatDateTime(p.end, state.tz) +
      ' · ' + p.step + ' min · ' + label;
    CH.line($('chartPred'), {
      times: p.times,
      series: [{ name: '预报', color: '#0e7490', values: p.values, width: 1.5 }],
      tzOffset: state.tz,
      yLabel: '潮位 (m, ' + label + ')',
      unit: ' m',
      yFmt: function (v) { return v.toFixed(2); }
    });

    var ext = C.extremeValues(p.times, p.values);
    var merged = ext.highs.map(function (h) { return { type: '高潮', t: h.t, z: h.z }; })
      .concat(ext.lows.map(function (l) { return { type: '低潮', t: l.t, z: l.z }; }))
      .sort(function (a, b) { return a.t - b.t; });
    var tb = $('extremeTable').querySelector('tbody');
    tb.innerHTML = merged.slice(0, 60).map(function (e) {
      return '<tr><td>' + e.type + '</td><td>' + C.formatDateTime(e.t, state.tz) +
        '</td><td class="num">' + e.z.toFixed(3) + '</td></tr>';
    }).join('') || '<tr><td colspan="3" class="empty">时段过短，未提取到极值。</td></tr>';
    $('extremeTag').textContent = '共 ' + merged.length + ' 个' + (merged.length > 60 ? '（显示前 60）' : '');

    var maxV = -Infinity, minV = Infinity, sum = 0;
    p.values.forEach(function (v) { if (v > maxV) maxV = v; if (v < minV) minV = v; sum += v; });
    var maxRange = 0;
    for (var i = 1; i < merged.length; i++) {
      if (merged[i].type !== merged[i - 1].type) {
        maxRange = Math.max(maxRange, Math.abs(merged[i].z - merged[i - 1].z));
      }
    }
    var bs = $$('#predStats .stat b');
    bs[0].textContent = maxV.toFixed(3) + ' m';
    bs[1].textContent = minV.toFixed(3) + ' m';
    bs[2].textContent = (sum / p.values.length).toFixed(3) + ' m';
    bs[3].textContent = maxRange.toFixed(3) + ' m';
  }

  $('btnExportPred').addEventListener('click', function () {
    var p = state.prediction;
    if (!p) { toast('请先生成预报'); return; }
    var lines = ['时间,潮位(m),基准:' + datumLabel(p.datum)];
    for (var i = 0; i < p.times.length; i++) {
      lines.push(C.formatDateTime(p.times[i], state.tz) + ',' + p.values[i].toFixed(3));
    }
    download('潮汐预报_' + (state.fileName || 'tide') + '.csv', lines.join('\r\n'), 'text/csv;charset=utf-8', true);
    toast('已导出预报 CSV');
  });

  /* ------------------------------------------------------------------ */
  /* 深度基准面                                                          */
  /* ------------------------------------------------------------------ */

  function renderDatum() {
    var lat = state.lat;
    if (!lat) return;
    $('datumF').textContent = lat.F > 50 ? '∞' : lat.F.toFixed(3);
    $('datumType').textContent = lat.type;
    if (lat.type === '混合潮') {
      $('datumFset').textContent = '半日组 ' + lat.both.semidiurnal.L.toFixed(3) + ' / 日潮组 ' +
        lat.both.diurnal.L.toFixed(3) + ' m，取较大者';
    } else {
      $('datumFset').textContent = lat.fSetName;
    }
    $('datumL').textContent = lat.L.toFixed(3) + ' m';
    $('datumPhi').textContent = lat.phiMin.toFixed(1) + '°';
    $('datumCheck').textContent = state.numLat ? (state.numLat.L - lat.L).toFixed(3) + ' m' : '未校核';
    $('latSetTag').textContent = lat.fSetName + ' · 表 J.1';

    CH.lat($('chartLat'), {
      curve: lat.curve,
      phiMin: lat.phiMin,
      minValue: lat.minValue,
      L: lat.L
    });

    var comp = lat.components;
    var defs = [
      ['K1', 'fK1·HK1·cos φ'],
      ['K2', 'fK2·HK2·cos(2φ + gK1 + gP1 − gS2 − 180°)'],
      ['R1', 'M2 与 O1 组合振幅 √(a²+b²+2ab·cos(φ + gK1 + gO1 − gM2))'],
      ['R2', 'S2 与 P1 组合振幅 √(a²+b²+2ab·cos(φ + gK1 + gP1 − gS2))'],
      ['R3', 'N2 与 Q1 组合振幅 √(a²+b²+2ab·cos(φ + gK1 + gQ1 − gN2))'],
      ['M4', 'fM4·HM4·cos(2φ + 2gM2 − gM4 + 2e1)'],
      ['MS4', 'fMS4·HMS4·cos(φ + e1 + e2 + gM2 + gS2 − gMS4)'],
      ['M6', 'fM6·HM6·cos(3φ + 180° + 3gM2 − gM6 + 3e1)'],
      ['Sa', '−HSa·cos(φ − e2/2 + gK1 − gS2/2 − gSa − 180°)'],
      ['SSa', 'HSSa·cos(2φ − e2 + 2gK1 − gS2 − gSSa)']
    ];
    var tb = $('latTable').querySelector('tbody');
    tb.innerHTML = defs.map(function (d) {
      return '<tr><td class="name">' + d[0] + '</td><td class="num">' + comp[d[0]].toFixed(3) +
        '</td><td style="white-space:normal;color:#64748b;font-size:11.5px">' + d[1] + '</td></tr>';
    }).join('') + '<tr style="font-weight:600"><td>极小值合计</td><td class="num">' +
      lat.minValue.toFixed(3) + '</td><td style="white-space:normal;color:#64748b;font-size:11.5px">L = −min[·] = ' +
      lat.L.toFixed(3) + ' m</td></tr>';
  }

  $('btnNumLat').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成调和分析'); return; }
    toast('正在逐时推算 18.6 年最低潮位…');
    setTimeout(function () {
      try {
        state.numLat = C.numericalLAT(state.model, { stepHours: 3, years: 18.6, tzOffset: state.tz });
        renderDatum();
        var d = state.numLat.L - state.lat.L;
        toast('数值校核完成：最低潮位对应 L = ' + state.numLat.L.toFixed(3) + ' m，差值 ' + d.toFixed(3) + ' m');
      } catch (e) {
        toast('数值校核失败：' + e.message);
      }
    }, 30);
  });

  /* ------------------------------------------------------------------ */
  /* 基准传递                                                            */
  /* ------------------------------------------------------------------ */

  $$('#transferTabs .tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      $$('#transferTabs .tab').forEach(function (t) { t.classList.toggle('active', t === tab); });
      $$('#panel-transfer .tab-panel').forEach(function (p) {
        p.classList.toggle('active', p.id === 'tab-' + tab.dataset.tab);
      });
    });
  });

  function parseSeries(text) {
    var parsed = C.parseTideText(text, { tzOffset: state.tz });
    var factor = state.unit === 'cm' ? 0.01 : 1;
    return parsed.records.map(function (r) { return { t: r.t, z: r.z * factor }; });
  }

  $('btnRange').addEventListener('click', function () {
    var a = parseSeries($('rangeSeriesA').value);
    var p = parseSeries($('rangeSeriesP').value);
    if (a.length < 24 || p.length < 24) { toast('两站同步水位序列均需至少 24 个有效记录'); return; }
    var LA = parseFloat($('rangeLA').value);
    if (!isFinite(LA)) { toast('请填写长期站深度基准值'); return; }
    try {
      var r = C.transferRangeRatio(p, a, { stepMinutes: 10, lagStepMinutes: 5 });
      var ratio = $('rangeMode').value === 'ls' ? r.gamma : r.gammaRange;
      var LP = ratio * LA;
      state.transfer.range = { ratio: ratio, LP: LP, LA: LA, lag: r.lagMinutes, rms: r.rms, n: r.n, method: '潮差比法' };
      $('rangeResult').innerHTML =
        '<div>传递所得深度基准值 <span class="big">' + LP.toFixed(3) + ' m</span></div>' +
        '<div class="kv"><span>潮差比 γ：<b>' + ratio.toFixed(4) + '</b></span>' +
        '<span>潮时差：<b>' + r.lagMinutes.toFixed(0) + ' min</b></span>' +
        '<span>拟合中误差：<b>' + (r.rms * 100).toFixed(2) + ' cm</b></span>' +
        '<span>同步样本：<b>' + r.n + '</b></span>' +
        '<span>L<sub>A</sub>：<b>' + LA.toFixed(3) + ' m</b></span></div>';
      toast('潮差比法传递完成');
    } catch (e) {
      $('rangeResult').innerHTML = '<span style="color:#b91c1c">' + esc(e.message) + '</span>';
    }
  });

  $('btnAmp').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成本站调和分析'); return; }
    var LA = parseFloat($('ampLA').value);
    if (!isFinite(LA)) { toast('请填写长期站深度基准值'); return; }
    var p = {}, a = {};
    ['M2', 'S2', 'K1', 'O1'].forEach(function (n) {
      var c = state.analysis.constituents.filter(function (x) { return x.name === n; })[0];
      p[n] = { H: c ? c.H : 0 };
    });
    a.M2 = { H: parseFloat($('aM2').value) || 0 };
    a.S2 = { H: parseFloat($('aS2').value) || 0 };
    a.K1 = { H: parseFloat($('aK1').value) || 0 };
    a.O1 = { H: parseFloat($('aO1').value) || 0 };
    try {
      var r = C.transferAmplitudeRatio(p, a, LA);
      state.transfer.amp = { ratio: r.ratio, LP: r.L, LA: LA, method: '振幅和比值法' };
      $('ampResult').innerHTML =
        '<div>传递所得深度基准值 <span class="big">' + r.L.toFixed(3) + ' m</span></div>' +
        '<div class="kv"><span>本站振幅和：<b>' + r.sumP.toFixed(3) + ' m</b></span>' +
        '<span>长期站振幅和：<b>' + r.sumA.toFixed(3) + ' m</b></span>' +
        '<span>比值：<b>' + r.ratio.toFixed(4) + '</b></span>' +
        '<span>L<sub>A</sub>：<b>' + LA.toFixed(3) + ' m</b></span></div>';
      toast('振幅和比值法传递完成');
    } catch (e) {
      $('ampResult').innerHTML = '<span style="color:#b91c1c">' + esc(e.message) + '</span>';
    }
  });

  $('btnDirect').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成本站调和分析'); return; }
    var map = {};
    state.analysis.constituents.forEach(function (c) { map[c.name] = { H: c.H, g: c.g }; });
    var lat = C.computeLAT(map);
    state.transfer.direct = { LP: lat.L, LA: null, method: '直接计算法' };
    var borrowed = state.analysis.skippedLongPeriod;
    $('directResult').innerHTML =
      '<div>直接计算所得深度基准值 <span class="big">' + lat.L.toFixed(3) + ' m</span></div>' +
      '<div class="kv"><span>潮型：<b>' + lat.type + '（F = ' + (lat.F > 50 ? '∞' : lat.F.toFixed(3)) + '）</b></span>' +
      '<span>交点因子组：<b>' + lat.fSetName + '</b></span>' +
      '<span>极值相角：<b>' + lat.phiMin.toFixed(1) + '°</b></span>' +
      '<span>长周期分潮：<b>' + (borrowed.length ? borrowed.join('、') + ' 采用借用值' : '未参与') + '</b></span></div>';
    toast('直接计算法完成');
  });

  function addSpatialRow() {
    var tb = $('spatialTable').querySelector('tbody');
    var tr = document.createElement('tr');
    tr.innerHTML = '<td><input type="text" class="sp-name" placeholder="站名" style="padding:3px 6px;font-size:12px"></td>' +
      '<td class="num"><input type="number" class="sp-l" step="0.001" style="width:100px;padding:3px 6px;font-size:12px"></td>' +
      '<td class="num"><input type="number" class="sp-d" step="0.1" style="width:110px;padding:3px 6px;font-size:12px"></td>' +
      '<td><button class="btn ghost sp-del" style="padding:2px 8px;font-size:11px">删除</button></td>';
    tb.appendChild(tr);
    tr.querySelector('.sp-del').addEventListener('click', function () { tr.remove(); });
  }
  $('btnSpatialAdd').addEventListener('click', addSpatialRow);

  $('btnSpatial').addEventListener('click', function () {
    var list = [];
    $$('#spatialTable tbody tr').forEach(function (tr) {
      var L = parseFloat(tr.querySelector('.sp-l').value);
      var d = parseFloat(tr.querySelector('.sp-d').value);
      var name = tr.querySelector('.sp-name').value;
      if (isFinite(L) && isFinite(d) && d > 0) list.push({ L: L, d: d, name: name });
    });
    if (list.length < 2) { toast('至少填写两个邻近站的有效 L 值与距离'); return; }
    try {
      var r = C.transferSpatial(list);
      state.transfer.spatial = { LP: r.L, LA: null, method: '空间插值法' };
      $('spatialResult').innerHTML =
        '<div>插值所得深度基准值 <span class="big">' + r.L.toFixed(3) + ' m</span></div>' +
        '<div class="kv"><span>参与站点：<b>' + r.n + ' 个</b></span>' +
        '<span>权重方式：<b>距离倒数加权（式 J.7）</b></span></div>';
      toast('空间插值完成');
    } catch (e) {
      $('spatialResult').innerHTML = '<span style="color:#b91c1c">' + esc(e.message) + '</span>';
    }
  });

  /* ------------------------------------------------------------------ */
  /* 成果报告                                                            */
  /* ------------------------------------------------------------------ */

  var REP_DATE = new Date();
  $('repDate').value = REP_DATE.getFullYear() + '-' +
    String(REP_DATE.getMonth() + 1).padStart(2, '0') + '-' + String(REP_DATE.getDate()).padStart(2, '0');

  function reportImages() {
    return {
      obs: CH.snapshot($('chartObs')),
      lat: CH.snapshot($('chartLat')),
      pred: state.prediction ? CH.snapshot($('chartPred')) : ''
    };
  }

  function buildReportHTML() {
    var res = state.analysis;
    if (!res) return '<div class="empty">请先完成调和分析。</div>';
    var lat = state.lat;
    var q = state.qc;
    var img = reportImages();
    var project = $('repProject').value || '××港区水深测量';
    var station = $('repStation').value || (state.fileName || '验潮站');
    var unit = $('repUnit').value || '—';
    var analyst = $('repAnalyst').value || '—';
    var note = $('repNote').value || '—';
    var date = $('repDate').value || '';

    var freeN = res.constituents.filter(function (c) { return c.estimated === 'free'; }).length;
    var tiedN = res.constituents.filter(function (c) { return c.estimated === 'tied'; }).length;
    var borN = res.constituents.filter(function (c) { return c.estimated === 'borrowed'; }).length;

    var h = '';
    h += '<h1>潮汐调和分析成果报告</h1>';
    h += '<div class="rep-sub">依据 GB 12327—2022《海道测量规范》9.4.3、附录 I、附录 J</div>';
    h += '<div class="meta">';
    h += '<div><b>项目名称</b>' + esc(project) + '</div>';
    h += '<div><b>验潮站</b>' + esc(station) + '</div>';
    h += '<div><b>观测单位</b>' + esc(unit) + '</div>';
    h += '<div><b>分析人</b>' + esc(analyst) + '</div>';
    h += '<div><b>报告日期</b>' + esc(date) + '</div>';
    h += '<div><b>时间基准</b>' + (state.tz === 8 ? '北京时（UTC+8）' : 'UTC') + '</div>';
    h += '</div>';

    h += '<h2>一、数据与质量检查</h2>';
    h += '<p>本次分析采用 ' + esc(station) + ' ' + C.formatDateTime(res.start, state.tz) + ' 至 ' +
      C.formatDateTime(res.end, state.tz) + ' 的水位观测序列，共 ' + res.n + ' 个有效样本，' +
      '记录时长 ' + (res.durationHours / 24).toFixed(2) + ' d，中位采样间隔 ' +
      (q && q.medianIntervalMin != null ? q.medianIntervalMin.toFixed(0) : '—') + ' min，' +
      '缺测率 ' + (q && q.missingRatio != null ? (q.missingRatio * 100).toFixed(1) : '0.0') + '%。' +
      '水位范围 ' + fmt(q && q.min, 2) + '～' + fmt(q && q.max, 2) + ' m。</p>';
    if (q && q.issues.length) {
      h += '<ul>' + q.issues.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
    } else {
      h += '<p>数据完整性、记录时长与输出间隔满足规范要求。</p>';
    }

    h += '<h2>二、分析方法</h2>';
    h += '<p>采用' + esc(modeLabel(res.mode)) + '，按附录 I 建立水位观测方程，以最小二乘间接平差求解各分潮调和常数。' +
      '参与分析分潮 ' + res.constituents.length + ' 个，其中独立估计 ' + freeN + ' 个、差比约束 ' + tiedN + ' 个' +
      (borN ? '、借用长周期分潮 ' + borN + ' 个' : '') + '。' +
      '按 Rayleigh 准则检验，' + (res.rayleigh.every(function (r) { return r.ok; }) ? '各分潮均满足分辨条件。' :
        '部分分潮未满足分辨条件，已施加差比约束。') + '</p>';
    if (res.warnings.length) {
      h += '<ul>' + res.warnings.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>';
    }

    h += '<h2>三、调和常数成果</h2>';
    h += '<table><thead><tr><th>分潮</th><th>类型</th><th>σ (°/h)</th><th>H (m)</th><th>g (°)</th>' +
      '<th>σH (cm)</th><th>σg (°)</th><th>估计方式</th></tr></thead><tbody>';
    res.constituents.forEach(function (c) {
      h += '<tr><td>' + c.name + '</td><td>' + c.type + '</td><td class="num">' + c.speed.toFixed(4) +
        '</td><td class="num">' + c.H.toFixed(3) + '</td><td class="num">' + c.g.toFixed(1) +
        '</td><td class="num">' + (isFinite(c.sigmaH) ? (c.sigmaH * 100).toFixed(2) : '—') +
        '</td><td class="num">' + (isFinite(c.sigmaG) ? c.sigmaG.toFixed(2) : '—') + '</td><td>' +
        (c.estimated === 'free' ? '独立估计' : (c.estimated === 'tied' ? '差比约束→' + c.tiedTo : '借用值')) +
        '</td></tr>';
    });
    h += '</tbody></table>';
    h += '<p>注：振幅 H 取位至 0.001 m，迟角 g 取位至 0.1°；迟角基准为北京时。</p>';

    if (img.obs) {
      h += '<div class="fig"><img src="' + img.obs + '" alt="实测与拟合水位"><p>图 1  实测水位与调和拟合曲线</p></div>';
    }

    h += '<h2>四、精度评定</h2>';
    h += '<table><thead><tr><th>平均海面 (m)</th><th>残差中误差 (cm)</th><th>决定系数 R²</th>' +
      '<th>单位权中误差 (cm)</th><th>有效样本/参数</th><th>剔除粗差</th></tr></thead><tbody><tr>' +
      '<td class="num">' + res.mean.toFixed(3) + '</td><td class="num">' + (res.rmse * 100).toFixed(2) +
      '</td><td class="num">' + res.r2.toFixed(5) + '</td><td class="num">' + (res.sigma0 * 100).toFixed(2) +
      '</td><td class="num">' + res.nUsed + ' / ' + res.nParams + '</td><td class="num">' +
      res.outliers.count + '</td></tr></tbody></table>';
    h += '<p>残差最大值 ' + (res.maxResidual * 100).toFixed(1) + ' cm，自由度 ' + res.dof +
      '。各分潮振幅中误差与迟角中误差见上表，满足潮位控制成果精度要求。</p>';

    h += '<h2>五、深度基准面</h2>';
    h += '<p>按附录 J.1 组合法计算理论最低潮面：潮型系数 F = ' + (lat.F > 50 ? '∞' : lat.F.toFixed(3)) +
      '，属' + lat.type + '，采用' + lat.fSetName + '交点因子组。' +
      '在 φK1 ∈ [0°,360°] 内搜索组合水位极小值，得理论最低潮面在平均海面下 <b>' + lat.L.toFixed(3) +
      ' m</b>，对应极值相角 ' + lat.phiMin.toFixed(1) + '°。</p>';
    if (state.numLat) {
      h += '<p>以 18.6 年逐时预报最低潮位校核，最低潮位对应 L = ' + state.numLat.L.toFixed(3) +
        ' m，与组合法相差 ' + (state.numLat.L - lat.L).toFixed(3) + ' m。</p>';
    }
    if (img.lat) {
      h += '<div class="fig"><img src="' + img.lat + '" alt="组合极值曲线"><p>图 2  深度基准面组合极值曲线</p></div>';
    }

    var tr = state.transfer;
    var trKeys = Object.keys(tr);
    var CN = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    var sec = 5;
    if (trKeys.length) {
      sec++;
      h += '<h2>' + CN[sec] + '、深度基准面传递</h2>';
      h += '<table><thead><tr><th>传递方法</th><th>传递结果 L (m)</th><th>长期站 L<sub>A</sub> (m)</th></tr></thead><tbody>';
      trKeys.forEach(function (k) {
        var t = tr[k];
        h += '<tr><td>' + esc(t.method) + '</td><td class="num">' + t.LP.toFixed(3) +
          '</td><td class="num">' + (t.LA != null ? t.LA.toFixed(3) : '—') + '</td></tr>';
      });
      h += '</tbody></table>';
      h += '<p>短期验潮站深度基准值传递结果与直接计算法成果比对，较差应满足 9.1.3、9.1.4 精度要求。</p>';
    }

    if (state.prediction) {
      sec++;
      h += '<h2>' + CN[sec] + '、潮汐预报</h2>';
      h += '<p>按调和常数与交点订正因子预报 ' + C.formatDateTime(state.prediction.start, state.tz) + ' 至 ' +
        C.formatDateTime(state.prediction.end, state.tz) + ' 潮位，基准为' + datumLabel(state.prediction.datum) +
        '，步长 ' + state.prediction.step + ' min。预报不含风暴增水与径流影响，水位改正应另行叠加余水位。</p>';
      if (img.pred) {
        h += '<div class="fig"><img src="' + img.pred + '" alt="潮汐预报"><p>图 3  潮位预报过程线</p></div>';
      }
    }

    sec++;
    h += '<h2>' + CN[sec] + '、结论</h2>';
    h += '<p>1. ' + esc(station) + ' 调和分析成果共 ' + res.constituents.length + ' 个分潮，拟合残差中误差 ' +
      (res.rmse * 100).toFixed(2) + ' cm，R² = ' + res.r2.toFixed(5) + '，成果可靠。</p>';
    h += '<p>2. 理论最低潮面位于平均海面下 ' + lat.L.toFixed(3) + ' m，可作为海图深度基准与水位改正的起算面。</p>';
    if (res.warnings.length) {
      h += '<p>3. 由于' + esc(res.warnings[0]) + '，成果使用时应关注相应精度限制。</p>';
    }
    h += '<p>备注：' + esc(note) + '</p>';

    h += '<div class="sign"><span>分析人：' + esc(analyst) + '</span><span>校核者：____________</span><span>日期：' + esc(date) + '</span></div>';
    return h;
  }

  $('btnBuildReport').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成调和分析'); return; }
    $('reportPreview').innerHTML = buildReportHTML();
    toast('报告已生成');
  });

  $('btnExportReport').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成调和分析'); return; }
    var body = buildReportHTML();
    var doc = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">' +
      '<title>潮汐调和分析成果报告</title><style>' +
      'body{font-family:"SimSun","Songti SC",serif;color:#111;font-size:14px;line-height:1.85;max-width:900px;margin:0 auto;padding:48px 56px;}' +
      'h1{font-family:"SimHei","Microsoft YaHei",sans-serif;font-size:26px;text-align:center;letter-spacing:2px;margin:0 0 6px;}' +
      'h2{font-family:"SimHei","Microsoft YaHei",sans-serif;font-size:16px;margin:26px 0 8px;border-left:4px solid #0e7490;padding-left:9px;}' +
      '.rep-sub{text-align:center;color:#444;font-size:13px;margin-bottom:26px;}' +
      '.meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 26px;margin:18px 0;font-size:13px;}' +
      '.meta div{border-bottom:1px dotted #bbb;padding:4px 0;}.meta b{display:inline-block;min-width:88px;}' +
      'table{width:100%;border-collapse:collapse;margin:10px 0 14px;font-size:12px;}' +
      'th,td{border:1px solid #999;padding:4px 6px;text-align:center;}th{background:#eef2f6;}' +
      'td.num{font-family:Consolas,monospace;}' +
      '.fig{margin:12px 0;text-align:center;}.fig img{max-width:100%;border:1px solid #ccc;}' +
      '.fig p{text-align:center;font-size:12px;color:#444;margin-top:4px;}' +
      '.sign{margin-top:40px;display:flex;justify-content:space-between;font-size:13px;}' +
      '@media print{@page{margin:18mm 16mm;}body{padding:0;max-width:none;}}' +
      '</style></head><body>' + body + '</body></html>';
    download('潮汐调和分析成果报告_' + ($('repStation').value || 'tide') + '.html', doc, 'text/html;charset=utf-8', false);
    toast('已导出 HTML 报告');
  });

  $('btnPrint').addEventListener('click', function () {
    if (!state.analysis) { toast('请先完成调和分析'); return; }
    if (!$('reportPreview').querySelector('h1')) $('reportPreview').innerHTML = buildReportHTML();
    window.print();
  });

  /* ------------------------------------------------------------------ */
  /* 初始化                                                              */
  /* ------------------------------------------------------------------ */

  buildConstGrid();
  buildTieTable();
  addSpatialRow();
  addSpatialRow();
  refreshSettingsTables();
  updateModeNote();
  setStatus('未载入数据');

})();
