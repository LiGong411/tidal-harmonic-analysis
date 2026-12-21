/*
 * 轻量 Canvas 绘图模块
 * 提供水位过程线、残差序列、深度基准面组合极值曲线三类图形，
 * 支持高分屏、自适应尺寸、悬停读数与导出 PNG。
 */
(function (root) {
  'use strict';

  var FONT = '11px "Segoe UI", "Microsoft YaHei", sans-serif';
  var FONT_SMALL = '10.5px "Segoe UI", "Microsoft YaHei", sans-serif';
  var AXIS = '#8b9aab';
  var GRID = '#e8eef5';
  var INK = '#1b2735';

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function fmtTime(ms, tz) {
    var d = new Date(ms + (tz == null ? 8 : tz) * 3600000);
    return pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' +
      pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  }

  function prepare(canvas) {
    var dpr = root.devicePixelRatio || 1;
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(300, Math.round(rect.width || canvas.clientWidth || 640));
    var h = Math.max(150, Math.round(rect.height || canvas.clientHeight || 260));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx: ctx, w: w, h: h };
  }

  function niceTicks(min, max, count) {
    if (!isFinite(min) || !isFinite(max)) return [];
    if (max - min < 1e-12) { max = min + 1; }
    var span = max - min;
    var raw = span / Math.max(1, count);
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var norm = raw / mag;
    var step;
    if (norm <= 1) step = 1;
    else if (norm <= 2) step = 2;
    else if (norm <= 2.5) step = 2.5;
    else if (norm <= 5) step = 5;
    else step = 10;
    step *= mag;
    var ticks = [];
    var start = Math.ceil(min / step - 1e-9) * step;
    for (var v = start; v <= max + step * 1e-9; v += step) {
      ticks.push(Math.round(v / step) * step);
    }
    return ticks;
  }

  function yRange(series, includeZero) {
    var mn = Infinity, mx = -Infinity;
    for (var s = 0; s < series.length; s++) {
      var vals = series[s].values || [];
      for (var i = 0; i < vals.length; i++) {
        var v = vals[i];
        if (v == null || !isFinite(v)) continue;
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
    }
    if (!isFinite(mn)) { mn = 0; mx = 1; }
    if (includeZero) { if (mn > 0) mn = 0; if (mx < 0) mx = 0; }
    if (mx - mn < 1e-9) { mx = mn + 1; }
    var p = (mx - mn) * 0.1;
    return { min: mn - p, max: mx + p };
  }

  /* ---------------- 折线图 ---------------- */

  function drawLine(canvas, cfg) {
    var c = prepare(canvas);
    var ctx = c.ctx, w = c.w, h = c.h;
    var tz = cfg.tzOffset == null ? 8 : cfg.tzOffset;
    var padL = 54, padR = 14, padT = 14, padB = 30;
    var pw = Math.max(10, w - padL - padR);
    var ph = Math.max(10, h - padT - padB);

    var series = (cfg.series || []).filter(function (s) { return s && s.values && s.values.length; });
    var n = cfg.times && cfg.times.length ? cfg.times.length : (series[0] ? series[0].values.length : 0);
    if (!n || !series.length) {
      ctx.fillStyle = '#9aa8b7';
      ctx.font = FONT;
      ctx.textAlign = 'center';
      ctx.fillText('暂无数据', w / 2, h / 2);
      return;
    }
    var yr = yRange(series, cfg.includeZero);
    var yTicks = niceTicks(yr.min, yr.max, 5);
    if (yTicks.length) {
      yr.min = Math.min(yr.min, yTicks[0]);
      yr.max = Math.max(yr.max, yTicks[yTicks.length - 1]);
    }

    function xOf(i) { return padL + (n === 1 ? pw / 2 : pw * i / (n - 1)); }
    function yOf(v) { return padT + ph * (1 - (v - yr.min) / (yr.max - yr.min)); }

    // 网格与 y 轴刻度
    ctx.font = FONT_SMALL;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var t = 0; t < yTicks.length; t++) {
      var yy = yOf(yTicks[t]);
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, yy + 0.5);
      ctx.lineTo(padL + pw, yy + 0.5);
      ctx.stroke();
      ctx.fillStyle = AXIS;
      ctx.fillText((cfg.yFmt ? cfg.yFmt(yTicks[t]) : yTicks[t].toFixed(2)), padL - 8, yy);
    }

    // 零线
    if (cfg.zeroLine && yr.min < 0 && yr.max > 0) {
      ctx.strokeStyle = '#c3cedb';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padL, yOf(0) + 0.5);
      ctx.lineTo(padL + pw, yOf(0) + 0.5);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // x 轴刻度
    var xTicks = [];
    if (cfg.xType === 'index') {
      var xt = niceTicks(0, n - 1, 6);
      xt.forEach(function (v) {
        if (v >= 0 && v <= n - 1) xTicks.push({ pos: v, label: String(Math.round(v)) });
      });
    } else {
      var count = Math.min(7, Math.max(3, Math.floor(pw / 110)));
      for (var k = 0; k <= count; k++) {
        var idx = Math.round((n - 1) * k / count);
        xTicks.push({ pos: idx, label: fmtTime(cfg.times[idx], tz) });
      }
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var xi = 0; xi < xTicks.length; xi++) {
      var xx = xOf(xTicks[xi].pos);
      ctx.fillStyle = AXIS;
      ctx.fillText(xTicks[xi].label, xx, padT + ph + 9);
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(xx + 0.5, padT);
      ctx.lineTo(xx + 0.5, padT + ph);
      ctx.stroke();
    }

    // 坐标轴
    ctx.strokeStyle = '#cfd9e5';
    ctx.beginPath();
    ctx.moveTo(padL + 0.5, padT);
    ctx.lineTo(padL + 0.5, padT + ph + 0.5);
    ctx.lineTo(padL + pw, padT + ph + 0.5);
    ctx.stroke();

    if (cfg.yLabel) {
      ctx.save();
      ctx.fillStyle = '#5b6b7d';
      ctx.font = FONT_SMALL;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(cfg.yLabel, padL + 4, 0);
      ctx.restore();
    }

    // 数据曲线（按像素列取极值抽稀）
    var maxPts = Math.max(2, Math.floor(pw * 2));
    for (var s = 0; s < series.length; s++) {
      var se = series[s];
      var vals = se.values;
      var color = se.color || '#0e7490';
      ctx.strokeStyle = color;
      ctx.lineWidth = se.width || 1.4;
      ctx.setLineDash(se.dash || []);
      ctx.beginPath();
      var started = false;
      var step = Math.max(1, Math.ceil(n / maxPts));
      if (step <= 1) {
        for (var i = 0; i < n; i++) {
          var v = vals[i];
          if (v == null || !isFinite(v)) { started = false; continue; }
          var px = xOf(i), py = yOf(v);
          if (!started) { ctx.moveTo(px, py); started = true; }
          else ctx.lineTo(px, py);
        }
      } else {
        for (var b = 0; b < n; b += step) {
          var e = Math.min(n - 1, b + step - 1);
          var lo = null, hi = null, loi = b, hii = b;
          for (var j = b; j <= e; j++) {
            var vv = vals[j];
            if (vv == null || !isFinite(vv)) continue;
            if (lo == null || vv < lo) { lo = vv; loi = j; }
            if (hi == null || vv > hi) { hi = vv; hii = j; }
          }
          if (lo == null) { started = false; continue; }
          var a1 = Math.min(loi, hii), a2 = Math.max(loi, hii);
          var p1 = xOf(a1), q1 = yOf(vals[a1]);
          var p2 = xOf(a2), q2 = yOf(vals[a2]);
          if (!started) { ctx.moveTo(p1, q1); started = true; }
          else ctx.lineTo(p1, q1);
          ctx.lineTo(p2, q2);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 悬停读数
    if (canvas.__hover != null && canvas.__hover >= 0 && canvas.__hover < n) {
      var hi2 = canvas.__hover;
      var hx = xOf(hi2);
      ctx.strokeStyle = '#7c8a9a';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(hx + 0.5, padT);
      ctx.lineTo(hx + 0.5, padT + ph);
      ctx.stroke();
      ctx.setLineDash([]);

      var lines = [];
      var title = cfg.xType === 'index' ? ('序号 ' + hi2) : fmtTime(cfg.times[hi2], tz);
      lines.push({ text: title, color: '#33445c', bold: true });
      for (var s2 = 0; s2 < series.length; s2++) {
        var v2 = series[s2].values[hi2];
        if (v2 == null || !isFinite(v2)) continue;
        lines.push({
          text: (series[s2].name ? series[s2].name + '  ' : '') +
            (cfg.yFmt ? cfg.yFmt(v2) : v2.toFixed(3)) + (cfg.unit || ''),
          color: series[s2].color || '#0e7490'
        });
      }
      ctx.font = FONT_SMALL;
      var bw = 0;
      for (var li = 0; li < lines.length; li++) bw = Math.max(bw, ctx.measureText(lines[li].text).width);
      bw += 18;
      var bh = 8 + lines.length * 15;
      var bx = hx + 10, by = padT + 8;
      if (bx + bw > w - 4) bx = hx - bw - 10;
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      ctx.strokeStyle = '#dbe3ec';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.rect(bx, by, bw, bh);
      ctx.fill();
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      for (var lj = 0; lj < lines.length; lj++) {
        ctx.fillStyle = lines[lj].color;
        ctx.font = lines[lj].bold ? '11px "Segoe UI", "Microsoft YaHei", sans-serif' : FONT_SMALL;
        ctx.fillText(lines[lj].text, bx + 9, by + 6 + lj * 15);
      }
      // 数据点
      for (var s3 = 0; s3 < series.length; s3++) {
        var v3 = series[s3].values[hi2];
        if (v3 == null || !isFinite(v3)) continue;
        ctx.fillStyle = series[s3].color || '#0e7490';
        ctx.beginPath();
        ctx.arc(hx, yOf(v3), 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  /* ---------------- 深度基准面组合曲线 ---------------- */

  function drawLat(canvas, cfg) {
    var c = prepare(canvas);
    var ctx = c.ctx, w = c.w, h = c.h;
    var padL = 54, padR = 16, padT = 14, padB = 30;
    var pw = Math.max(10, w - padL - padR);
    var ph = Math.max(10, h - padT - padB);
    var curve = cfg.curve || [];
    if (!curve.length) {
      ctx.fillStyle = '#9aa8b7';
      ctx.font = FONT;
      ctx.textAlign = 'center';
      ctx.fillText('暂无数据', w / 2, h / 2);
      return;
    }
    var mn = Infinity, mx = -Infinity;
    curve.forEach(function (p) { if (p.value < mn) mn = p.value; if (p.value > mx) mx = p.value; });
    var p = (mx - mn) * 0.12 || 0.1;
    var yMin = mn - p, yMax = mx + p;
    var yTicks = niceTicks(yMin, yMax, 5);

    function xOf(phi) { return padL + pw * phi / 360; }
    function yOf(v) { return padT + ph * (1 - (v - yMin) / (yMax - yMin)); }

    ctx.font = FONT_SMALL;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (var i = 0; i < yTicks.length; i++) {
      var yy = yOf(yTicks[i]);
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(padL, yy + 0.5);
      ctx.lineTo(padL + pw, yy + 0.5);
      ctx.stroke();
      ctx.fillStyle = AXIS;
      ctx.fillText(yTicks[i].toFixed(2), padL - 8, yy);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (var phi = 0; phi <= 360; phi += 60) {
      var xx = xOf(phi);
      ctx.fillStyle = AXIS;
      ctx.fillText(phi + '°', xx, padT + ph + 9);
      ctx.strokeStyle = GRID;
      ctx.beginPath();
      ctx.moveTo(xx + 0.5, padT);
      ctx.lineTo(xx + 0.5, padT + ph);
      ctx.stroke();
    }

    // 曲线与填充
    ctx.beginPath();
    curve.forEach(function (pt, idx) {
      var px = xOf(pt.phi), py = yOf(pt.value);
      if (idx === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = '#0e7490';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.lineTo(xOf(360), padT + ph);
    ctx.lineTo(xOf(0), padT + ph);
    ctx.closePath();
    var grad = ctx.createLinearGradient(0, padT, 0, padT + ph);
    grad.addColorStop(0, 'rgba(14,116,144,.16)');
    grad.addColorStop(1, 'rgba(14,116,144,.01)');
    ctx.fillStyle = grad;
    ctx.fill();

    // 极小值标注
    if (cfg.phiMin != null) {
      var mxp = xOf(cfg.phiMin), myp = yOf(cfg.minValue != null ? cfg.minValue : mn);
      ctx.strokeStyle = '#b45309';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(mxp, padT);
      ctx.lineTo(mxp, padT + ph);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#b45309';
      ctx.beginPath();
      ctx.arc(mxp, myp, 4, 0, Math.PI * 2);
      ctx.fill();
      var label = 'φ = ' + cfg.phiMin.toFixed(1) + '°,  L = ' + cfg.L.toFixed(3) + ' m';
      ctx.font = FONT_SMALL;
      var lw = ctx.measureText(label).width + 14;
      var lx = mxp + 10, ly = padT + 6;
      if (lx + lw > w - 4) lx = mxp - lw - 10;
      ctx.fillStyle = 'rgba(255,255,255,.95)';
      ctx.strokeStyle = '#f0d9ad';
      ctx.beginPath();
      ctx.rect(lx, ly, lw, 20);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#8a5a10';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 7, ly + 10);
    }

    ctx.fillStyle = '#5b6b7d';
    ctx.font = FONT_SMALL;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('组合水位 (m)', padL + 4, 0);
    ctx.textAlign = 'right';
    ctx.fillText('φK1', padL + pw, padT + ph + 9);
  }

  /* ---------------- 交互与导出 ---------------- */

  function bind(canvas) {
    if (canvas.__bound) return;
    canvas.__bound = true;
    canvas.addEventListener('mousemove', function (e) {
      var cfg = canvas.__cfg;
      if (!cfg || cfg.type !== 'line') return;
      var rect = canvas.getBoundingClientRect();
      var x = e.clientX - rect.left;
      var n = cfg.cfg.times ? cfg.cfg.times.length : (cfg.cfg.series[0] ? cfg.cfg.series[0].values.length : 0);
      if (!n) return;
      var padL = 54, padR = 14;
      var pw = Math.max(10, rect.width - padL - padR);
      var ratio = Math.min(1, Math.max(0, (x - padL) / pw));
      var idx = Math.round(ratio * (n - 1));
      if (canvas.__hover === idx) return;
      canvas.__hover = idx;
      if (canvas.__raf) cancelAnimationFrame(canvas.__raf);
      canvas.__raf = requestAnimationFrame(function () {
        canvas.__raf = 0;
        drawLine(canvas, cfg.cfg);
      });
    });
    canvas.addEventListener('mouseleave', function () {
      var cfg = canvas.__cfg;
      if (!cfg || canvas.__hover == null) return;
      canvas.__hover = null;
      if (canvas.__raf) cancelAnimationFrame(canvas.__raf);
      canvas.__raf = 0;
      drawLine(canvas, cfg.cfg);
    });
  }

  function line(canvas, cfg) {
    canvas.__cfg = { type: 'line', cfg: cfg };
    bind(canvas);
    drawLine(canvas, cfg);
  }

  function lat(canvas, cfg) {
    canvas.__cfg = { type: 'lat', cfg: cfg };
    drawLat(canvas, cfg);
  }

  function redraw(canvas) {
    if (!canvas || !canvas.__cfg) return;
    if (canvas.__cfg.type === 'line') drawLine(canvas, canvas.__cfg.cfg);
    else drawLat(canvas, canvas.__cfg.cfg);
  }

  function redrawAll(rootEl) {
    var list = (rootEl || document).querySelectorAll('canvas');
    for (var i = 0; i < list.length; i++) {
      if (list[i].offsetParent !== null) redraw(list[i]);
    }
  }

  function snapshot(canvas) {
    try { return canvas.toDataURL('image/png'); } catch (e) { return ''; }
  }

  if (root.ResizeObserver) {
    var ro = new ResizeObserver(function (entries) {
      entries.forEach(function (en) {
        var cv = en.target;
        if (!cv.__cfg) return;
        if (cv.__ro) cancelAnimationFrame(cv.__ro);
        cv.__ro = requestAnimationFrame(function () { cv.__ro = 0; redraw(cv); });
      });
    });
    document.addEventListener('DOMContentLoaded', function () {
      document.querySelectorAll('canvas').forEach(function (cv) { ro.observe(cv); });
    });
  }

  root.TidalCharts = { line: line, lat: lat, redraw: redraw, redrawAll: redrawAll, snapshot: snapshot };
})(window);
