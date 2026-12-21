/*
 * 潮汐调和分析核心算法
 * 依据 GB 12327—2022《海道测量规范》9.4.3、附录 I（最小二乘潮汐调和分析法）、
 * 附录 J（深度基准面确定方法）实现。
 * 同时可在浏览器（window.TidalCore）与 Node.js（require）中使用。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TidalCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.0.0';
  var D2R = Math.PI / 180;
  var R2D = 180 / Math.PI;
  var YEAR_H = 365 * 24;

  // 基本天文变量角速率（°/h），表 I.1
  var RATE = {
    tau: 14.4920521,
    s: 0.5490165,
    h: 0.0410686,
    p: 0.0046418,
    N: -0.0022064, // N = -N'
    p1: 0.0000020
  };

  // 13 个主要分潮，Doodson 数顺序 [τ, s, h, p, N', p1]
  // v0：Schureman 辐角常数项。全日分潮由引潮势 sin2δ 项导出，平衡潮辐角相对
  // 基本式存在 90° 相位常数，K1 与 O1/P1/Q1 取值相反，缺失会使迟角整体错 90°。
  var DEFS = [
    { name: 'Sa', mu: [0, 0, 1, 0, 0, 0], type: '长周期', nodal: 'none', v0: 0 },
    { name: 'SSa', mu: [0, 0, 2, 0, 0, 0], type: '长周期', nodal: 'none', v0: 0 },
    { name: 'Q1', mu: [1, -2, 0, 1, 0, 0], type: '全日', nodal: 'O1', v0: -90 },
    { name: 'O1', mu: [1, -1, 0, 0, 0, 0], type: '全日', nodal: 'O1', v0: -90 },
    { name: 'P1', mu: [1, 1, -2, 0, 0, 0], type: '全日', nodal: 'none', v0: -90 },
    { name: 'K1', mu: [1, 1, 0, 0, 0, 0], type: '全日', nodal: 'K1', v0: 90 },
    { name: 'N2', mu: [2, -1, 0, 1, 0, 0], type: '半日', nodal: 'M2' },
    { name: 'M2', mu: [2, 0, 0, 0, 0, 0], type: '半日', nodal: 'M2' },
    { name: 'S2', mu: [2, 2, -2, 0, 0, 0], type: '半日', nodal: 'none' },
    { name: 'K2', mu: [2, 2, 0, 0, 0, 0], type: '半日', nodal: 'K2' },
    { name: 'M4', mu: [4, 0, 0, 0, 0, 0], type: '浅水', nodal: 'M4' },
    { name: 'MS4', mu: [4, 2, -2, 0, 0, 0], type: '浅水', nodal: 'MS4' },
    { name: 'M6', mu: [6, 0, 0, 0, 0, 0], type: '浅水', nodal: 'M6' }
  ];

  var BY_NAME = {};
  DEFS.forEach(function (d) {
    d.speed = d.mu[0] * RATE.tau + d.mu[1] * RATE.s + d.mu[2] * RATE.h +
      d.mu[3] * RATE.p + d.mu[4] * RATE.N + d.mu[5] * RATE.p1;
    BY_NAME[d.name] = d;
  });

  // 表 J.1 交点因子选用数值
  var F_TABLE = {
    semidiurnal: { Q1: 0.807, O1: 0.806, P1: 1.000, K1: 0.882, N2: 1.038, M2: 1.038, S2: 1.000, K2: 0.748, M4: 1.077, MS4: 1.038, M6: 1.118 },
    diurnal: { Q1: 1.183, O1: 1.183, P1: 1.000, K1: 1.113, N2: 0.963, M2: 0.963, S2: 1.000, K2: 1.317, M4: 0.928, MS4: 0.963, M6: 0.894 }
  };

  // 默认差比关系（附录 I.5）。工程应用应优先采用邻近长期验潮站的分析结果。
  var DEFAULT_TIES = {
    P1: { to: 'K1', kappa: 0.33093, phi: 0 },
    K2: { to: 'S2', kappa: 0.27215, phi: 0 },
    N2: { to: 'M2', kappa: 0.19000, phi: 0 },
    Q1: { to: 'O1', kappa: 0.19000, phi: 0 }
  };

  /* ------------------------------------------------------------------ */
  /* 基础工具                                                           */
  /* ------------------------------------------------------------------ */

  function norm360(x) {
    x = x % 360;
    return x < 0 ? x + 360 : x;
  }
  function sind(x) { return Math.sin(x * D2R); }
  function cosd(x) { return Math.cos(x * D2R); }
  function atan2d(y, x) { return norm360(Math.atan2(y, x) * R2D); }
  function hypot2(a, b) { return Math.sqrt(a * a + b * b); }
  function pad(n, w) { n = String(Math.floor(Math.abs(n))); while (n.length < (w || 2)) n = '0' + n; return n; }

  function jdFromMs(ms) { return ms / 86400000 + 2440587.5; }

  // 基本天文变量；tzOffset 为迟角所采用的地方时与 UT 的时差（北京时 = 8）
  // 初值与角速率须同为 1900-01-00.5 UT 起算的 Schureman 线性式，不可混用 J2000 初值
  function astroArgs(jd, tzOffset) {
    var d = jd - 2415020.0;
    var s = norm360(270.434164 + 13.1763965268 * d);
    var h = norm360(279.696678 + 0.9856473354 * d);
    var p = norm360(334.329556 + 0.1114040803 * d);
    var N = norm360(259.183275 - 0.0529539222 * d);
    var p1 = norm360(281.220844 + 0.0000017199 * d);
    var frac = jd + 0.5 - Math.floor(jd + 0.5);
    var hoursUT = frac * 24;
    var tau = norm360(15 * hoursUT + h - s + 15 * (tzOffset == null ? 8 : tzOffset));
    return { s: s, h: h, p: p, N: N, p1: p1, tau: tau };
  }

  function equilibriumAngle(def, a) {
    var m = def.mu;
    return norm360(m[0] * a.tau + m[1] * a.s + m[2] * a.h +
      m[3] * a.p + m[4] * a.N + m[5] * a.p1 + (def.v0 || 0));
  }

  // 交点因子与交点订正角（Schureman 展开，对应表 I.3）
  function nodal(name, Ndeg) {
    var N = Ndeg * D2R;
    var cN = Math.cos(N), sN = Math.sin(N);
    var c2 = Math.cos(2 * N), s2 = Math.sin(2 * N);
    var c3 = Math.cos(3 * N), s3 = Math.sin(3 * N);
    var kind = BY_NAME[name] ? BY_NAME[name].nodal : 'none';
    var f = 1, u = 0;
    switch (kind) {
      case 'M2':
        f = 1.0004 - 0.0373 * cN + 0.0002 * c2;
        u = -2.14 * sN;
        break;
      case 'K1':
        f = 1.0060 + 0.1150 * cN - 0.0088 * c2 + 0.0006 * c3;
        u = -8.86 * sN + 0.68 * s2 - 0.07 * s3;
        break;
      case 'O1':
        f = 1.0089 + 0.1871 * cN - 0.0147 * c2 + 0.0014 * c3;
        u = 10.80 * sN - 1.34 * s2 + 0.19 * s3;
        break;
      case 'K2':
        f = 1.0241 + 0.2863 * cN + 0.0083 * c2 - 0.0015 * c3;
        u = -17.74 * sN + 0.68 * s2 - 0.04 * s3;
        break;
      case 'M4': {
        var m = nodal('M2', Ndeg);
        f = m.f * m.f; u = 2 * m.u; break;
      }
      case 'MS4': {
        var m2 = nodal('M2', Ndeg);
        f = m2.f; u = m2.u; break;
      }
      case 'M6': {
        var m3 = nodal('M2', Ndeg);
        f = m3.f * m3.f * m3.f; u = 3 * m3.u; break;
      }
      default:
        f = 1; u = 0;
    }
    return { f: f, u: u };
  }

  /* ------------------------------------------------------------------ */
  /* 时间格式                                                           */
  /* ------------------------------------------------------------------ */

  function formatDateTime(ms, tzOffset) {
    var tz = tzOffset == null ? 8 : tzOffset;
    var d = new Date(ms + tz * 3600000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) +
      ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  }
  function formatDateTimeSec(ms, tzOffset) {
    var tz = tzOffset == null ? 8 : tzOffset;
    var d = new Date(ms + tz * 3600000);
    return formatDateTime(ms, tz) + ':' + pad(d.getUTCSeconds());
  }

  function parseDateTime(str, tzOffset) {
    str = String(str).trim().replace(/：/g, ':').replace(/[年月]/g, '-').replace(/日/g, '').replace(/\//g, '-');
    if (!str) return null;
    // 带时区标记的时间串（T 或空格分隔，Z / ±hh:mm / ±hhmm）按绝对时刻解析
    if (/[zZ]$|[+\-]\d{2}:?\d{2}$/.test(str) && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(str)) {
      var iso = str.replace(/^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/, '$1T$2')
        .replace(/([+\-]\d{2})(\d{2})$/, '$1:$2');
      var msIso = Date.parse(iso);
      return isNaN(msIso) ? null : msIso;
    }
    var m = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):?(\d{2})(?::?(\d{2}))?)?/);
    if (!m) {
      m = str.match(/^(\d{4})(\d{2})(\d{2})[ T]?(\d{2})(\d{2})(\d{2})?$/);
    }
    if (!m) return null;
    var y = +m[1], mo = +m[2], da = +m[3];
    var hh = m[4] != null ? +m[4] : 0;
    var mi = m[5] != null ? +m[5] : 0;
    var ss = m[6] != null ? +m[6] : 0;
    if (mo < 1 || mo > 12 || da < 1 || da > 31 || hh > 23 || mi > 59 || ss > 59) return null;
    var tz = tzOffset == null ? 8 : tzOffset;
    return Date.UTC(y, mo - 1, da, hh - tz, mi, ss);
  }

  /* ------------------------------------------------------------------ */
  /* 数据解析与质量控制                                                  */
  /* ------------------------------------------------------------------ */

  var NODATA = [-999, -9999, -99999, 9999, 99999, 999999, -999999];

  function isNoData(v) {
    for (var i = 0; i < NODATA.length; i++) if (v === NODATA[i]) return true;
    return false;
  }

  // 从文件内容识别时间基准：逐行偏移标记优先，其次表头文字说明
  function detectTimeBase(text) {
    var lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
    var z = 0, p8 = 0, p0 = 0, header = '', headerLine = '';
    for (var i = 0; i < lines.length && i < 6000; i++) {
      var line = lines[i];
      if (!line) continue;
      if (/\d{1,2}:\d{2}(?::\d{2})?\s*[zZ](?=[,;\s]|$)/.test(line)) z++;
      else if (/[+\-]08:?00(?=[,;\s]|$)/.test(line)) p8++;
      else if (/[+\-]00:?00(?=[,;\s]|$)/.test(line)) p0++;
      if (!header) {
        if (/(?:^|[^A-Za-z])(?:UTC|GMT)(?:[^A-Za-z]|$)/i.test(line) || /世界时/.test(line)) { header = 'UTC'; headerLine = line; }
        else if (/北京时|北京时间|东八区|\bCST\b/.test(line)) { header = 'CST'; headerLine = line; }
        else if (/地方时|当地时|站时/.test(line)) { header = 'LOCAL'; headerLine = line; }
      }
    }
    var kind = null, explicit = false, evidence = '';
    if ((z + p0) > 0 && p8 > 0) {
      kind = 'MIXED'; explicit = true;
      evidence = '同时存在 UTC 与 +08:00 两种时间戳';
    } else if ((z + p0) > 0) {
      kind = 'UTC'; explicit = true;
      evidence = '检测到 ' + (z + p0) + ' 行带 Z/UTC 偏移的时间戳';
    } else if (p8 > 0) {
      kind = 'CST'; explicit = true;
      evidence = '检测到 ' + p8 + ' 行带 +08:00 偏移的时间戳';
    } else if (header) {
      kind = header;
      evidence = '文件标注“' + headerLine.trim().slice(0, 36) + '”';
    }
    return { kind: kind, explicit: explicit, evidence: evidence, counts: { z: z, plus8: p8, plus0: p0 } };
  }

  function parseTideText(text, opt) {
    opt = opt || {};
    var tz = opt.tzOffset == null ? 8 : opt.tzOffset;
    var timeBase = detectTimeBase(text);
    var lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
    var map = new Map();
    var skipped = 0, dup = 0, total = 0, bad = [];
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li].trim();
      if (!line || line.charAt(0) === '#' || line.indexOf('//') === 0) continue;
      // 纯文字表头/说明行不计入无效数据
      if (!/\d/.test(line) && /[^\x00-\x7F]/.test(line)) continue;
      line = line.replace(/，/g, ',').replace(/；/g, ';').replace(/：/g, ':');
      var parts = line.split(/[,;\t]+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length; });
      if (parts.length === 1) parts = line.split(/\s+/);
      if (parts.length < 2) { skipped++; continue; }
      var dtStr, valStr;
      if (parts.length >= 3 && /^\d{1,2}:?\d{2}$/.test(parts[1])) {
        dtStr = parts[0] + ' ' + parts[1];
        valStr = parts[2];
      } else {
        dtStr = parts[0];
        valStr = parts[1];
      }
      var t = parseDateTime(dtStr, tz);
      var v = parseFloat(String(valStr).replace(/[^\d.+\-eE]/g, ''));
      if (t == null || !isFinite(v) || isNoData(v)) {
        skipped++;
        if (bad.length < 5) bad.push(line);
        continue;
      }
      total++;
      if (map.has(t)) {
        var prev = map.get(t);
        prev.z = (prev.z * prev.n + v) / (prev.n + 1);
        prev.n += 1;
        dup++;
      } else {
        map.set(t, { t: t, z: v, n: 1 });
      }
    }
    var records = Array.from(map.values()).sort(function (a, b) { return a.t - b.t; });
    records.forEach(function (r) { delete r.n; });
    return { records: records, skipped: skipped, duplicates: dup, badLines: bad, rawCount: total, timeBase: timeBase };
  }

  function qc(records, opt) {
    opt = opt || {};
    var n = records.length;
    var out = {
      n: n, start: null, end: null, durationDays: 0, durationHours: 0,
      medianIntervalMin: null, intervalP10: null, intervalP90: null,
      pct10min: null, gaps: [], missingRatio: null,
      min: null, max: null, mean: null, issues: []
    };
    if (!n) { out.issues.push('无有效数据'); return out; }
    var sum = 0, mn = Infinity, mx = -Infinity;
    for (var i = 0; i < n; i++) { sum += records[i].z; if (records[i].z < mn) mn = records[i].z; if (records[i].z > mx) mx = records[i].z; }
    out.start = records[0].t; out.end = records[n - 1].t;
    out.durationHours = (out.end - out.start) / 3600000;
    out.durationDays = out.durationHours / 24;
    out.min = mn; out.max = mx; out.mean = sum / n;

    if (n > 1) {
      var diffs = [];
      for (var k = 1; k < n; k++) {
        var dm = (records[k].t - records[k - 1].t) / 60000;
        if (dm > 0) diffs.push(dm);
      }
      diffs.sort(function (a, b) { return a - b; });
      var med = diffs.length ? diffs[Math.floor(diffs.length / 2)] : null;
      out.medianIntervalMin = med;
      out.intervalP10 = diffs.length ? diffs[Math.floor(diffs.length * 0.1)] : null;
      out.intervalP90 = diffs.length ? diffs[Math.floor(diffs.length * 0.9)] : null;
      if (med) {
        var c10 = 0;
        for (var j = 0; j < diffs.length; j++) if (diffs[j] <= 10.5) c10++;
        out.pct10min = c10 / diffs.length;
        for (var q = 1; q < n; q++) {
          var gapMin = (records[q].t - records[q - 1].t) / 60000;
          if (gapMin > Math.max(med * 2.5, 30)) {
            out.gaps.push({ from: records[q - 1].t, to: records[q].t, minutes: gapMin });
          }
        }
        var expected = out.durationHours * 60 / med + 1;
        out.missingRatio = Math.max(0, 1 - n / expected);
      }
    }
    if (out.durationHours < 72) out.issues.push('记录时长不足 3 d，不满足临时验潮站同步观测要求（GB 12327—2022 9.1.2）');
    else if (out.durationHours < 15 * 24) out.issues.push('记录时长不足 15 d，低于恢复短期验潮站同步观测要求');
    else if (out.durationHours < 30 * 24) out.issues.push('记录时长不足 30 d，低于短期验潮站同步观测要求（9.1.2），成果精度受限');
    if (out.medianIntervalMin && out.medianIntervalMin > 10.5) out.issues.push('数据输出间隔大于 10 min，不满足自记水位计成果输出要求（9.3.4 a）');
    if (out.missingRatio != null && out.missingRatio > 0.05) out.issues.push('缺测率超过 5%，建议检查数据完整性');
    if (out.gaps.length > 0) out.issues.push('存在 ' + out.gaps.length + ' 处明显数据间断');
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* 线性代数                                                           */
  /* ------------------------------------------------------------------ */

  function solveLinear(A, b) {
    var n = b.length;
    var M = new Array(n);
    for (var i = 0; i < n; i++) {
      M[i] = new Float64Array(n + 1);
      for (var j = 0; j < n; j++) M[i][j] = A[i][j];
      M[i][n] = b[i];
    }
    for (var col = 0; col < n; col++) {
      var piv = col, best = Math.abs(M[col][col]);
      for (var r = col + 1; r < n; r++) {
        var v = Math.abs(M[r][col]);
        if (v > best) { best = v; piv = r; }
      }
      if (best < 1e-14) return null;
      if (piv !== col) { var tmp = M[piv]; M[piv] = M[col]; M[col] = tmp; }
      var pv = M[col][col];
      for (var r2 = col + 1; r2 < n; r2++) {
        var factor = M[r2][col] / pv;
        if (factor === 0) continue;
        for (var c2 = col; c2 <= n; c2++) M[r2][c2] -= factor * M[col][c2];
      }
    }
    var x = new Float64Array(n);
    for (var i2 = n - 1; i2 >= 0; i2--) {
      var s = M[i2][n];
      for (var j2 = i2 + 1; j2 < n; j2++) s -= M[i2][j2] * x[j2];
      x[i2] = s / M[i2][i2];
    }
    return x;
  }

  function invertSym(A) {
    var n = A.length;
    var M = new Array(n);
    for (var i = 0; i < n; i++) {
      M[i] = new Float64Array(2 * n);
      for (var j = 0; j < n; j++) M[i][j] = A[i][j];
      M[i][n + i] = 1;
    }
    for (var col = 0; col < n; col++) {
      var piv = col, best = Math.abs(M[col][col]);
      for (var r = col + 1; r < n; r++) {
        var v = Math.abs(M[r][col]);
        if (v > best) { best = v; piv = r; }
      }
      if (best < 1e-14) return null;
      if (piv !== col) { var tmp = M[piv]; M[piv] = M[col]; M[col] = tmp; }
      var pv = M[col][col];
      for (var c = 0; c < 2 * n; c++) M[col][c] /= pv;
      for (var r2 = 0; r2 < n; r2++) {
        if (r2 === col) continue;
        var f = M[r2][col];
        if (f === 0) continue;
        for (var c2 = 0; c2 < 2 * n; c2++) M[r2][c2] -= f * M[col][c2];
      }
    }
    var inv = new Array(n);
    for (var i2 = 0; i2 < n; i2++) {
      inv[i2] = new Float64Array(n);
      for (var j2 = 0; j2 < n; j2++) inv[i2][j2] = M[i2][n + j2];
    }
    return inv;
  }

  /* ------------------------------------------------------------------ */
  /* 调和分析                                                           */
  /* ------------------------------------------------------------------ */

  function analyse(recordsIn, options) {
    var opt = Object.assign({
      tzOffset: 8,
      mode: 'auto',
      rayleighFactor: 1,
      rejectOutliers: true,
      maxReject: 2,
      ridge: 1e-10,
      nodal: true,
      constituents: null,
      tieParams: null,
      longPeriod: null
    }, options || {});

    var data = recordsIn.filter(function (r) { return isFinite(r.t) && isFinite(r.z); })
      .sort(function (a, b) { return a.t - b.t; });
    if (data.length < 24) throw new Error('有效样本不足 24 个，无法进行调和分析');
    var durationHours = (data[data.length - 1].t - data[0].t) / 3600000;
    if (durationHours <= 0) throw new Error('观测时间跨度为零，无法分析');
    var zMin = Infinity, zMax = -Infinity;
    for (var zi = 0; zi < data.length; zi++) {
      if (data[zi].z < zMin) zMin = data[zi].z;
      if (data[zi].z > zMax) zMax = data[zi].z;
    }
    if (zMax - zMin < 1e-6) throw new Error('水位序列无变化，无法进行调和分析');

    var mode = opt.mode;
    if (!mode || mode === 'auto') {
      mode = durationHours >= 18.6 * YEAR_H ? 'verylong' : (durationHours >= YEAR_H ? 'long' : 'short');
    }
    var warnings = [];
    if (durationHours < 72) warnings.push('观测时长不足 3 d，分析结果仅供内部参考');
    else if (durationHours < 15 * 24) warnings.push('观测时长不足 15 d，差比关系主导，分潮精度有限');
    else if (durationHours < 30 * 24) warnings.push('观测时长不足 30 d，低于短期验潮站要求（9.1.2）');
    if (durationHours < 360 / Math.abs(BY_NAME.S2.speed - BY_NAME.M2.speed)) {
      warnings.push('记录短于 14.8 d，M2 与 S2 不满足 Rayleigh 分辨条件，主要半日分潮成果应谨慎使用');
    }

    var selected = (opt.constituents && opt.constituents.length ? opt.constituents : DEFS.map(function (d) { return d.name; }))
      .filter(function (n) { return !!BY_NAME[n]; });

    var selectedSet = new Set(selected);
    var skipped = [];
    var longPeriod = Object.assign({ Sa: { H: 0, g: 0 }, SSa: { H: 0, g: 0 } }, opt.longPeriod || {});

    // 长周期分潮：记录不足时不予估计，借用邻近长期站成果
    ['Sa', 'SSa'].forEach(function (n) {
      if (!selectedSet.has(n)) return;
      // 首末采样间隔比整年逐时资料少 1 h，留 1 d 容差，避免整年/整两年资料被误判
      var need = n === 'Sa' ? YEAR_H : 2 * YEAR_H;
      if (durationHours < need - 24) { skipped.push(n); selectedSet.delete(n); }
    });

    // 差比关系判定（Rayleigh 准则）
    var ties = {};
    var tieInfo = [];
    Object.keys(DEFAULT_TIES).forEach(function (q) {
      if (!selectedSet.has(q)) return;
      var d = DEFAULT_TIES[q];
      if (!selectedSet.has(d.to)) return;
      var needH = 360 / Math.abs(BY_NAME[q].speed - BY_NAME[d.to].speed);
      var applied = false;
      var tp = opt.tieParams && Object.prototype.hasOwnProperty.call(opt.tieParams, q) ? opt.tieParams[q] : null;
      if (opt.tieParams && Object.prototype.hasOwnProperty.call(opt.tieParams, q)) {
        if (tp) {
          ties[q] = { to: tp.to || d.to, kappa: tp.kappa != null ? tp.kappa : d.kappa, phi: tp.phi != null ? tp.phi : d.phi };
          applied = true;
        }
      } else if (mode === 'short' && durationHours < needH * opt.rayleighFactor) {
        ties[q] = { to: d.to, kappa: d.kappa, phi: d.phi };
        applied = true;
      }
      tieInfo.push({ name: q, to: ties[q] ? ties[q].to : d.to, requiredHours: needH, tied: applied });
    });

    var freeList = selected.filter(function (n) { return selectedSet.has(n) && !ties[n]; });
    var tiedList = selected.filter(function (n) { return selectedSet.has(n) && !!ties[n]; });
    var activeList = freeList.concat(tiedList);
    if (!freeList.length) throw new Error('没有可独立估计的分潮');

    var nodalOn = opt.nodal !== false && mode !== 'verylong';
    var pCount = 1 + 2 * freeList.length;
    if (data.length <= pCount) throw new Error('有效样本数不足以估计 ' + pCount + ' 个参数');

    var idx = new Map();
    freeList.forEach(function (n, i) { idx.set(n, i); });
    var tieByPrincipal = {};
    tiedList.forEach(function (q) {
      var to = ties[q].to;
      if (!tieByPrincipal[to]) tieByPrincipal[to] = [];
      tieByPrincipal[to].push(q);
    });

    var active = new Uint8Array(data.length);
    active.fill(1);
    var fit = null;
    var pass = 0;

    for (;;) {
      fit = buildFit(active);
      if (!opt.rejectOutliers || pass >= opt.maxReject) break;
      var flagged = detectOutliers(fit.residuals, active);
      if (!flagged.length) break;
      flagged.forEach(function (i) { active[i] = 0; });
      pass++;
    }

    function buildFit(mask) {
      var A = new Array(pCount);
      for (var i = 0; i < pCount; i++) A[i] = new Float64Array(pCount);
      var b = new Float64Array(pCount);
      var used = 0;
      for (var k = 0; k < data.length; k++) {
        if (!mask[k]) continue;
        used++;
        var rec = data[k];
        var a = astroArgs(jdFromMs(rec.t), opt.tzOffset);
        var vals = {};
        for (var s2 = 0; s2 < activeList.length; s2++) {
          var nm = activeList[s2];
          var def = BY_NAME[nm];
          var V = equilibriumAngle(def, a);
          var nd = nodalOn ? nodal(nm, a.N) : { f: 1, u: 0 };
          vals[nm] = { V: V, f: nd.f, u: nd.u };
        }
        var x = new Float64Array(pCount);
        x[0] = 1;
        for (var fi = 0; fi < freeList.length; fi++) {
          var nm2 = freeList[fi];
          var v = vals[nm2];
          var xc = v.f * cosd(v.V + v.u);
          var xs = v.f * sind(v.V + v.u);
          var subs = tieByPrincipal[nm2] || [];
          for (var si = 0; si < subs.length; si++) {
            var q = subs[si], t = ties[q], vq = vals[q];
            var w = t.kappa * vq.f;
            xc += w * cosd(vq.V + vq.u - t.phi);
            xs += w * sind(vq.V + vq.u - t.phi);
          }
          x[1 + 2 * fi] = xc;
          x[2 + 2 * fi] = xs;
        }
        for (var r = 0; r < pCount; r++) {
          if (x[r] === 0) continue;
          b[r] += x[r] * rec.z;
          for (var c = r; c < pCount; c++) A[r][c] += x[r] * x[c];
        }
      }
      for (var r2 = 0; r2 < pCount; r2++) for (var c2 = 0; c2 < r2; c2++) A[r2][c2] = A[c2][r2];
      var sol = solveLinear(A, b);
      if (!sol) {
        var tr = 0;
        for (var d = 0; d < pCount; d++) tr += A[d][d];
        var lam = Math.max(1e-12, opt.ridge * tr / pCount);
        for (var d2 = 0; d2 < pCount; d2++) A[d2][d2] += lam;
        sol = solveLinear(A, b);
        if (!sol) throw new Error('法方程奇异，无法求解（可能观测时段过短或分潮共线）');
      }
      var residuals = new Float64Array(data.length);
      var sse = 0, sy = 0, maxr = 0, nUsed = 0;
      var meanZ = 0;
      for (var k2 = 0; k2 < data.length; k2++) {
        if (!mask[k2]) { residuals[k2] = 0; continue; }
        var rec2 = data[k2];
        var zhat = evaluateAt(rec2.t, sol);
        var rr = rec2.z - zhat;
        residuals[k2] = rr;
        sse += rr * rr;
        meanZ += rec2.z;
        nUsed++;
        if (Math.abs(rr) > maxr) maxr = Math.abs(rr);
      }
      meanZ /= Math.max(1, nUsed);
      for (var k3 = 0; k3 < data.length; k3++) {
        if (!mask[k3]) continue;
        var d3 = data[k3].z - meanZ;
        sy += d3 * d3;
      }
      return {
        A: A, b: b, sol: sol, residuals: residuals, sse: sse, sst: sy,
        maxr: maxr, nUsed: nUsed, usedMask: mask.slice()
      };
    }

    function evaluateAt(t, sol) {
      var a = astroArgs(jdFromMs(t), opt.tzOffset);
      var z = sol[0];
      for (var fi = 0; fi < freeList.length; fi++) {
        var nm = freeList[fi];
        var v = basisFor(nm, a);
        z += v.xc * sol[1 + 2 * fi] + v.xs * sol[2 + 2 * fi];
      }
      return z;
    }

    function valsAt(nm, a) {
      var def = BY_NAME[nm];
      var nd = nodalOn ? nodal(nm, a.N) : { f: 1, u: 0 };
      return { V: equilibriumAngle(def, a), f: nd.f, u: nd.u };
    }

    function basisFor(nm, a) {
      var v = valsAt(nm, a);
      var xc = v.f * cosd(v.V + v.u);
      var xs = v.f * sind(v.V + v.u);
      var subs = tieByPrincipal[nm] || [];
      for (var si = 0; si < subs.length; si++) {
        var q = subs[si], t = ties[q], vq = valsAt(q, a);
        var w = t.kappa * vq.f;
        xc += w * cosd(vq.V + vq.u - t.phi);
        xs += w * sind(vq.V + vq.u - t.phi);
      }
      return { xc: xc, xs: xs };
    }

    function detectOutliers(residuals, mask) {
      var arr = [];
      for (var i = 0; i < residuals.length; i++) if (mask[i]) arr.push(Math.abs(residuals[i]));
      if (arr.length < 10) return [];
      arr.sort(function (a, b) { return a - b; });
      var med = arr[Math.floor(arr.length / 2)];
      var dev = arr.map(function (v) { return Math.abs(v - med); }).sort(function (a, b) { return a - b; });
      var mad = dev[Math.floor(dev.length / 2)];
      var sigma = 1.4826 * mad;
      if (!(sigma > 1e-4)) return [];
      var thr = 3.5 * sigma;
      var out = [];
      for (var j = 0; j < residuals.length; j++) {
        if (mask[j] && Math.abs(residuals[j]) > thr) out.push(j);
      }
      if (out.length > residuals.length * 0.1) return out.slice(0, Math.floor(residuals.length * 0.1));
      return out;
    }

    var sol = fit.sol;
    var nUsed = fit.nUsed;
    var dof = nUsed - pCount;
    var sigma0sq = dof > 0 ? fit.sse / dof : 0;
    var Ainv = invertSym(fit.A);
    if (!Ainv) {
      var tr2 = 0;
      for (var d4 = 0; d4 < pCount; d4++) tr2 += fit.A[d4][d4];
      var lam2 = Math.max(1e-12, 1e-8 * tr2 / pCount);
      for (var d5 = 0; d5 < pCount; d5++) fit.A[d5][d5] += lam2;
      Ainv = invertSym(fit.A);
    }

    var mean = sol[0];
    var results = [];
    var freeRes = {};
    for (var fi2 = 0; fi2 < freeList.length; fi2++) {
      var nm3 = freeList[fi2];
      var C = sol[1 + 2 * fi2], S = sol[2 + 2 * fi2];
      var H = hypot2(C, S);
      var g = atan2d(S, C);
      var varC = Ainv ? sigma0sq * Ainv[1 + 2 * fi2][1 + 2 * fi2] : NaN;
      var varS = Ainv ? sigma0sq * Ainv[2 + 2 * fi2][2 + 2 * fi2] : NaN;
      var covCS = Ainv ? sigma0sq * Ainv[1 + 2 * fi2][2 + 2 * fi2] : NaN;
      var sig = precision(C, S, H, varC, varS, covCS);
      freeRes[nm3] = { C: C, S: S, varC: varC, varS: varS, covCS: covCS };
      results.push({
        name: nm3, H: H, g: g, C: C, S: S,
        sigmaH: sig.sigmaH, sigmaG: sig.sigmaG,
        estimated: 'free', tiedTo: null, kappa: null, phi: null,
        speed: BY_NAME[nm3].speed, type: BY_NAME[nm3].type
      });
    }
    for (var ti = 0; ti < tiedList.length; ti++) {
      var q2 = tiedList[ti], t2 = ties[q2], pr = freeRes[t2.to];
      if (!pr) continue;
      var cp = Math.cos(t2.phi * D2R), sp = Math.sin(t2.phi * D2R);
      var Cq = t2.kappa * (pr.C * cp - pr.S * sp);
      var Sq = t2.kappa * (pr.S * cp + pr.C * sp);
      var Hq = hypot2(Cq, Sq);
      var gq = atan2d(Sq, Cq);
      // 协方差传播 J * Cov * J^T
      var a11 = t2.kappa * cp, a12 = -t2.kappa * sp;
      var a21 = t2.kappa * sp, a22 = t2.kappa * cp;
      var vCq = a11 * a11 * pr.varC + a12 * a12 * pr.varS + 2 * a11 * a12 * pr.covCS;
      var vSq = a21 * a21 * pr.varC + a22 * a22 * pr.varS + 2 * a21 * a22 * pr.covCS;
      var covq = a11 * a21 * pr.varC + a12 * a22 * pr.varS + (a11 * a22 + a12 * a21) * pr.covCS;
      var sigq = precision(Cq, Sq, Hq, vCq, vSq, covq);
      results.push({
        name: q2, H: Hq, g: gq, C: Cq, S: Sq,
        sigmaH: sigq.sigmaH, sigmaG: sigq.sigmaG,
        estimated: 'tied', tiedTo: t2.to, kappa: t2.kappa, phi: t2.phi,
        speed: BY_NAME[q2].speed, type: BY_NAME[q2].type
      });
    }
    skipped.forEach(function (nm4) {
      var lp = longPeriod[nm4] || { H: 0, g: 0 };
      results.push({
        name: nm4, H: lp.H, g: lp.g, C: null, S: null,
        sigmaH: NaN, sigmaG: NaN,
        estimated: 'borrowed', tiedTo: null, kappa: null, phi: null,
        speed: BY_NAME[nm4].speed, type: BY_NAME[nm4].type
      });
    });

    results.sort(function (a, b) { return DEFS.findIndex(function (d) { return d.name === a.name; }) - DEFS.findIndex(function (d) { return d.name === b.name; }); });

    var midT = (data[0].t + data[data.length - 1].t) / 2;
    var midA = astroArgs(jdFromMs(midT), opt.tzOffset);
    results.forEach(function (r) {
      if (r.estimated === 'borrowed') { r.fMid = 1; r.uMid = 0; return; }
      var nd2 = nodalOn ? nodal(r.name, midA.N) : { f: 1, u: 0 };
      r.fMid = nd2.f; r.uMid = nd2.u;
    });

    var rayleigh = activeList.map(function (nm5) {
      var minSep = Infinity, nearest = null;
      for (var oi = 0; oi < activeList.length; oi++) {
        var on = activeList[oi];
        if (on === nm5) continue;
        var sep = Math.abs(BY_NAME[nm5].speed - BY_NAME[on].speed);
        if (sep < minSep) { minSep = sep; nearest = on; }
      }
      var needH = minSep === Infinity ? 0 : 360 / minSep;
      var hasTiedSub = Object.keys(ties).some(function (q) { return ties[q].to === nm5; });
      return {
        name: nm5, nearest: nearest, sepSpeed: minSep,
        requiredHours: needH,
        ok: !!ties[nm5] || hasTiedSub || minSep === Infinity || durationHours >= needH * opt.rayleighFactor,
        tied: !!ties[nm5],
        constrained: hasTiedSub
      };
    });

    var rmse = Math.sqrt(fit.sse / Math.max(1, nUsed));
    var r2 = fit.sst > 0 ? 1 - fit.sse / fit.sst : 1;
    var outlierIdx = [];
    for (var oi2 = 0; oi2 < active.length; oi2++) if (!active[oi2]) outlierIdx.push(oi2);

    return {
      version: VERSION,
      mode: mode,
      durationHours: durationHours,
      n: data.length,
      nUsed: nUsed,
      nParams: pCount,
      dof: dof,
      tzOffset: opt.tzOffset,
      nodal: nodalOn,
      mean: mean,
      meanSE: Ainv && dof > 0 ? Math.sqrt(sigma0sq * Ainv[0][0]) : NaN,
      sigma0: Math.sqrt(Math.max(0, sigma0sq)),
      rmse: rmse,
      maxResidual: fit.maxr,
      r2: r2,
      constituents: results,
      freeList: freeList,
      tiedList: tiedList,
      ties: ties,
      tieInfo: tieInfo,
      skippedLongPeriod: skipped,
      longPeriod: longPeriod,
      rayleigh: rayleigh,
      outliers: { count: outlierIdx.length, indices: outlierIdx.slice(0, 50), total: outlierIdx.length },
      residualStats: residualStats(fit.residuals, active),
      warnings: warnings,
      start: data[0].t,
      end: data[data.length - 1].t,
      records: data,
      activeMask: active,
      residuals: fit.residuals
    };
  }

  function precision(C, S, H, varC, varS, covCS) {
    if (!isFinite(varC) || !isFinite(varS) || H < 1e-9) return { sigmaH: NaN, sigmaG: NaN };
    var varH = (C * C * varC + S * S * varS + 2 * C * S * covCS) / (H * H);
    var varg = (S * S * varC + C * C * varS - 2 * C * S * covCS) / (H * H * H * H);
    return {
      sigmaH: Math.sqrt(Math.max(0, varH)),
      sigmaG: Math.sqrt(Math.max(0, varg)) * R2D
    };
  }

  function residualStats(residuals, mask) {
    var arr = [];
    for (var i = 0; i < residuals.length; i++) if (!mask || mask[i]) arr.push(residuals[i]);
    if (!arr.length) return { n: 0, mean: 0, std: 0, p95: 0 };
    var s = 0;
    for (var j = 0; j < arr.length; j++) s += arr[j];
    var m = s / arr.length;
    var ss = 0;
    for (var k = 0; k < arr.length; k++) ss += (arr[k] - m) * (arr[k] - m);
    var sorted = arr.map(function (v) { return Math.abs(v); }).sort(function (a, b) { return a - b; });
    return {
      n: arr.length, mean: m, std: Math.sqrt(ss / arr.length),
      p95: sorted[Math.floor(sorted.length * 0.95)]
    };
  }

  /* ------------------------------------------------------------------ */
  /* 潮汐预报                                                           */
  /* ------------------------------------------------------------------ */

  function predict(model, times, opt) {
    opt = opt || {};
    var tz = opt.tzOffset == null ? (model.tzOffset == null ? 8 : model.tzOffset) : opt.tzOffset;
    var nodalOn = opt.nodal == null ? model.nodal !== false : !!opt.nodal;
    var out = new Array(times.length);
    var cs = model.constituents.filter(function (c) { return BY_NAME[c.name] && isFinite(c.H); });
    for (var i = 0; i < times.length; i++) {
      var t = times[i];
      var a = astroArgs(jdFromMs(t), tz);
      var z = model.mean || 0;
      for (var j = 0; j < cs.length; j++) {
        var c = cs[j];
        var def = BY_NAME[c.name];
        var V = equilibriumAngle(def, a);
        var f = 1, u = 0;
        if (nodalOn) { var nd = nodal(c.name, a.N); f = nd.f; u = nd.u; }
        z += c.H * f * cosd(V + u - c.g);
      }
      out[i] = z;
    }
    return out;
  }

  function predictRange(model, startMs, endMs, stepMinutes, opt) {
    var step = Math.max(1, stepMinutes) * 60000;
    var times = [];
    for (var t = startMs; t <= endMs + 1; t += step) times.push(t);
    return { times: times, values: predict(model, times, opt) };
  }

  function extremeValues(times, values) {
    var highs = [], lows = [];
    for (var i = 1; i < values.length - 1; i++) {
      if (values[i] >= values[i - 1] && values[i] > values[i + 1]) highs.push({ t: times[i], z: values[i] });
      if (values[i] <= values[i - 1] && values[i] < values[i + 1]) lows.push({ t: times[i], z: values[i] });
    }
    return { highs: highs, lows: lows };
  }

  /* ------------------------------------------------------------------ */
  /* 深度基准面（附录 J）                                                */
  /* ------------------------------------------------------------------ */

  function computeLAT(constMap, opt) {
    opt = opt || {};
    var H = {}, G = {};
    DEFS.forEach(function (d) {
      var c = constMap[d.name] || constMap[d.name.toUpperCase()];
      H[d.name] = c && isFinite(c.H) ? c.H : 0;
      G[d.name] = c && isFinite(c.g) ? c.g : 0;
    });
    var denom = H.M2 + H.S2;
    var F = denom > 1e-9 ? (H.K1 + H.O1) / denom : (H.K1 + H.O1 > 1e-9 ? 99 : 0);
    var type = F < 0.5 ? '半日潮' : (F > 2.0 ? '全日潮' : '混合潮');
    var sets = type === '半日潮' ? ['semidiurnal'] : (type === '全日潮' ? ['diurnal'] : ['semidiurnal', 'diurnal']);
    var results = {};
    sets.forEach(function (sn) {
      results[sn] = latForSet(H, G, F_TABLE[sn], sn);
    });
    var chosenKey = sets[0];
    if (sets.length === 2) chosenKey = results.semidiurnal.L >= results.diurnal.L ? 'semidiurnal' : 'diurnal';
    var chosen = results[chosenKey];
    return {
      F: F,
      type: type,
      fSet: chosenKey,
      fSetName: chosenKey === 'semidiurnal' ? '半日潮海区' : '日潮海区',
      L: chosen.L,
      phiMin: chosen.phiMin,
      minValue: chosen.minValue,
      curve: chosen.curve,
      components: chosen.components,
      both: results,
      H: H, G: G
    };
  }

  function latForSet(H, G, f, setName) {
    var fH = {
      K1: f.K1 * H.K1, K2: f.K2 * H.K2, M2: f.M2 * H.M2, O1: f.O1 * H.O1,
      S2: f.S2 * H.S2, P1: f.P1 * H.P1, N2: f.N2 * H.N2, Q1: f.Q1 * H.Q1,
      M4: f.M4 * H.M4, MS4: f.MS4 * H.MS4, M6: f.M6 * H.M6
    };
    var a1 = G.K1 + G.O1 - G.M2;
    var a2 = G.K1 + G.P1 - G.S2;
    var a3 = G.K1 + G.Q1 - G.N2;
    var a4 = 2 * G.K1 - 180 - G.K2;

    function bracket(phi) {
      var R1 = Math.sqrt(fH.M2 * fH.M2 + fH.O1 * fH.O1 + 2 * fH.M2 * fH.O1 * cosd(phi + a1));
      var R2 = Math.sqrt(fH.S2 * fH.S2 + fH.P1 * fH.P1 + 2 * fH.S2 * fH.P1 * cosd(phi + a2));
      var R3 = Math.sqrt(fH.N2 * fH.N2 + fH.Q1 * fH.Q1 + 2 * fH.N2 * fH.Q1 * cosd(phi + a3));
      var e1 = atan2d(fH.O1 * sind(phi + a1), fH.M2 + fH.O1 * cosd(phi + a1));
      var e2 = atan2d(fH.P1 * sind(phi + a2), fH.S2 + fH.P1 * cosd(phi + a2));
      var phiM4 = 2 * e1 + 2 * G.M2 - G.M4;
      var phiMS4 = e1 + e2 + G.M2 + G.S2 - G.MS4;
      var phiM6 = 3 * e1 + 180 + 3 * G.M2 - G.M6;
      var phiSa = phi - 0.5 * e2 + G.K1 - 0.5 * G.S2 - G.Sa - 180;
      var phiSSa = 2 * phi - e2 + 2 * G.K1 - G.S2 - G.SSa;
      return {
        value: fH.K1 * cosd(phi) + fH.K2 * cosd(2 * phi + a4) - R1 - R2 - R3 +
          fH.M4 * cosd(phiM4) + fH.MS4 * cosd(phiMS4) + fH.M6 * cosd(phiM6) -
          H.Sa * Math.abs(cosd(phiSa)) + H.SSa * cosd(phiSSa),
        R1: R1, R2: R2, R3: R3, e1: e1, e2: e2
      };
    }

    var best = Infinity, bestPhi = 0, bestDetail = null;
    var step = 0.05;
    for (var phi = 0; phi <= 360 + 1e-9; phi += step) {
      var r = bracket(phi);
      if (r.value < best) { best = r.value; bestPhi = phi; bestDetail = r; }
    }
    var curve = [];
    for (var p2 = 0; p2 <= 360; p2 += 1) curve.push({ phi: p2, value: bracket(p2).value });

    return {
      L: -best,
      phiMin: bestPhi,
      minValue: best,
      curve: curve,
      components: {
        K1: fH.K1 * cosd(bestPhi),
        K2: fH.K2 * cosd(2 * bestPhi + a4),
        R1: bestDetail.R1, R2: bestDetail.R2, R3: bestDetail.R3,
        M4: fH.M4 * cosd(2 * bestDetail.e1 + 2 * G.M2 - G.M4),
        MS4: fH.MS4 * cosd(bestDetail.e1 + bestDetail.e2 + G.M2 + G.S2 - G.MS4),
        M6: fH.M6 * cosd(3 * bestDetail.e1 + 180 + 3 * G.M2 - G.M6),
        Sa: -H.Sa * Math.abs(cosd(bestPhi - 0.5 * bestDetail.e2 + G.K1 - 0.5 * G.S2 - G.Sa - 180)),
        SSa: H.SSa * cosd(2 * bestPhi - bestDetail.e2 + 2 * G.K1 - G.S2 - G.SSa)
      }
    };
  }

  // 18.6 年逐时预报的最低潮位（用于校核 J.1 组合法结果）
  function numericalLAT(model, opt) {
    opt = opt || {};
    var start = opt.start != null ? opt.start : Date.UTC(2000, 0, 1) - 8 * 3600000;
    var years = opt.years || 18.6;
    var stepH = opt.stepHours || 3;
    var end = start + years * YEAR_H * 3600000;
    var step = stepH * 3600000;
    var min = Infinity, minT = start;
    var cs = model.constituents.filter(function (c) { return BY_NAME[c.name] && isFinite(c.H); });
    for (var t = start; t <= end; t += step) {
      var a = astroArgs(jdFromMs(t), opt.tzOffset == null ? 8 : opt.tzOffset);
      var z = model.mean || 0;
      for (var j = 0; j < cs.length; j++) {
        var c = cs[j], def = BY_NAME[c.name];
        var nd = nodal(c.name, a.N);
        z += c.H * nd.f * cosd(equilibriumAngle(def, a) + nd.u - c.g);
      }
      if (z < min) { min = z; minT = t; }
    }
    return { min: min, time: minT, L: (model.mean || 0) - min, years: years, stepHours: stepH };
  }

  /* ------------------------------------------------------------------ */
  /* 深度基准面传递（附录 J.3）                                          */
  /* ------------------------------------------------------------------ */

  function commonSeries(seriesP, seriesA, stepMin) {
    var p = seriesP.slice().sort(function (a, b) { return a.t - b.t; });
    var a = seriesA.slice().sort(function (x, y) { return x.t - y.t; });
    var start = Math.max(p[0].t, a[0].t);
    var end = Math.min(p[p.length - 1].t, a[a.length - 1].t);
    if (!(end > start)) return { times: [], p: [], a: [] };
    var step = (stepMin || 10) * 60000;
    var times = [], pv = [], av = [];
    var ip = 0, ia = 0;
    for (var t = start; t <= end; t += step) {
      while (ip < p.length - 1 && p[ip + 1].t < t) ip++;
      while (ia < a.length - 1 && a[ia + 1].t < t) ia++;
      var pz = interp(p, ip, t), az = interp(a, ia, t);
      if (pz != null && az != null) { times.push(t); pv.push(pz); av.push(az); }
    }
    return { times: times, p: pv, a: av };
  }

  function interp(arr, i, t) {
    if (i >= arr.length - 1) return arr[arr.length - 1].t === t ? arr[arr.length - 1].z : null;
    var t0 = arr[i].t, t1 = arr[i + 1].t;
    if (t < t0 || t > t1) return null;
    if (t1 === t0) return arr[i].z;
    var w = (t - t0) / (t1 - t0);
    return arr[i].z * (1 - w) + arr[i + 1].z * w;
  }

  // J.3.1 最大潮差比传递法（式 J.3、J.4、J.5）
  function transferRangeRatio(seriesP, seriesA, opt) {
    opt = opt || {};
    var common = commonSeries(seriesP, seriesA, opt.stepMinutes || 10);
    if (common.times.length < 24) throw new Error('两站同步数据不足');
    var n = common.times.length;
    var mp = 0, ma = 0;
    for (var i = 0; i < n; i++) { mp += common.p[i]; ma += common.a[i]; }
    mp /= n; ma /= n;
    var best = null;
    var maxLag = opt.maxLagHours != null ? opt.maxLagHours : 3;
    var lagStep = opt.lagStepMinutes != null ? opt.lagStepMinutes : 5;
    for (var lag = -maxLag * 60; lag <= maxLag * 60; lag += lagStep) {
      var sx = 0, sy = 0, sxx = 0, sxy = 0, cnt = 0;
      for (var k = 0; k < n; k++) {
        var t2 = common.times[k] + lag * 60000;
        var az = interpIndex(common.times, common.a, t2);
        if (az == null) continue;
        var x = az - ma, y = common.p[k] - mp;
        sx += x; sy += y; sxx += x * x; sxy += x * y; cnt++;
      }
      if (cnt < 24 || sxx < 1e-9) continue;
      var gamma = sxy / sxx;
      var sse = 0;
      for (var k2 = 0; k2 < n; k2++) {
        var t3 = common.times[k2] + lag * 60000;
        var az2 = interpIndex(common.times, common.a, t3);
        if (az2 == null) continue;
        var res = (common.p[k2] - mp) - gamma * (az2 - ma);
        sse += res * res;
      }
      var rms = Math.sqrt(sse / cnt);
      if (!best || rms < best.rms) best = { gamma: gamma, lagMinutes: lag, rms: rms, n: cnt };
    }
    if (!best) throw new Error('无法建立潮差比关系');
    var rp = Math.max.apply(null, common.p) - Math.min.apply(null, common.p);
    var ra = Math.max.apply(null, common.a) - Math.min.apply(null, common.a);
    return {
      gamma: best.gamma,
      lagMinutes: best.lagMinutes,
      rms: best.rms,
      n: best.n,
      rangeP: rp,
      rangeA: ra,
      gammaRange: ra > 1e-9 ? rp / ra : null,
      meanP: mp, meanA: ma
    };
  }

  function interpIndex(times, values, t) {
    var n = times.length;
    if (t < times[0] || t > times[n - 1]) return null;
    var lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (times[mid] <= t) lo = mid; else hi = mid;
    }
    if (times[hi] === times[lo]) return values[lo];
    var w = (t - times[lo]) / (times[hi] - times[lo]);
    return values[lo] * (1 - w) + values[hi] * w;
  }

  // J.3.2 主要分潮振幅和比值传递法（式 J.6）
  function transferAmplitudeRatio(constP, constA, LA) {
    function sum4(cm) {
      return (cm.M2 ? cm.M2.H : 0) + (cm.S2 ? cm.S2.H : 0) + (cm.K1 ? cm.K1.H : 0) + (cm.O1 ? cm.O1.H : 0);
    }
    var sp = sum4(constP), sa = sum4(constA);
    if (sa < 1e-9) throw new Error('长期站主要分潮振幅和为零');
    return { ratio: sp / sa, sumP: sp, sumA: sa, L: sp / sa * LA };
  }

  // J.3.4 空间插值法（式 J.7）
  function transferSpatial(list) {
    var num = 0, den = 0;
    list.forEach(function (s) {
      if (s.d > 0) { num += s.L / s.d; den += 1 / s.d; }
    });
    if (den === 0) throw new Error('缺少有效距离');
    return { L: num / den, n: list.length };
  }

  /* ------------------------------------------------------------------ */
  /* 演示数据                                                           */
  /* ------------------------------------------------------------------ */

  function generateDemo(opt) {
    opt = opt || {};
    var startMs = opt.startMs != null ? opt.startMs : Date.UTC(2024, 2, 1, 0, 0) - 8 * 3600000;
    var days = opt.days || 30;
    var stepMin = opt.stepMinutes || 10;
    var noise = opt.noise != null ? opt.noise : 0.015;
    var seed = opt.seed || 20240301;
    var model = {
      mean: opt.mean != null ? opt.mean : 2.15,
      nodal: true,
      tzOffset: 8,
      constituents: opt.constituents || [
        { name: 'Q1', H: 0.055, g: 48 }, { name: 'O1', H: 0.29, g: 62 },
        { name: 'P1', H: 0.126, g: 88 }, { name: 'K1', H: 0.38, g: 92 },
        { name: 'N2', H: 0.26, g: 128 }, { name: 'M2', H: 1.35, g: 145 },
        { name: 'S2', H: 0.42, g: 178 }, { name: 'K2', H: 0.115, g: 176 },
        { name: 'M4', H: 0.06, g: 212 }, { name: 'MS4', H: 0.035, g: 238 },
        { name: 'M6', H: 0.012, g: 282 }
      ]
    };
    var rnd = mulberry32(seed);
    var times = [];
    for (var t = startMs; t <= startMs + days * 86400000; t += stepMin * 60000) times.push(t);
    var clean = predict(model, times);
    var records = times.map(function (t, i) {
      var z = clean[i] + (rnd() - 0.5) * noise * 3.464; // 均匀分布近似同标准差
      return { t: t, z: z };
    });
    return { records: records, model: model, clean: clean };
  }

  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  function toCSV(records, tzOffset, header) {
    var tz = tzOffset == null ? 8 : tzOffset;
    var lines = [header || '时间,水位(m)'];
    records.forEach(function (r) {
      lines.push(formatDateTime(r.t, tz) + ',' + r.z.toFixed(3));
    });
    return lines.join('\r\n');
  }

  return {
    VERSION: VERSION,
    CONSTITUENTS: DEFS,
    F_TABLE: F_TABLE,
    DEFAULT_TIES: DEFAULT_TIES,
    speedOf: function (n) { return BY_NAME[n] ? BY_NAME[n].speed : null; },
    astroArgs: astroArgs,
    equilibriumAngle: equilibriumAngle,
    nodal: nodal,
    jdFromMs: jdFromMs,
    norm360: norm360,
    parseTideText: parseTideText,
    detectTimeBase: detectTimeBase,
    qc: qc,
    analyse: analyse,
    predict: predict,
    predictRange: predictRange,
    extremeValues: extremeValues,
    computeLAT: computeLAT,
    numericalLAT: numericalLAT,
    transferRangeRatio: transferRangeRatio,
    transferAmplitudeRatio: transferAmplitudeRatio,
    transferSpatial: transferSpatial,
    commonSeries: commonSeries,
    generateDemo: generateDemo,
    toCSV: toCSV,
    formatDateTime: formatDateTime,
    formatDateTimeSec: formatDateTimeSec,
    parseDateTime: parseDateTime
  };
});
