/*
 * 界面端到端测试（jsdom）
 * 运行：node tests/ui.test.js
 * 依赖：jsdom（安装于系统临时目录，或通过 NODE_PATH 指定）
 */
'use strict';

const fs = require('fs');
const path = require('path');
let JSDOM, VirtualConsole;
try {
  ({ JSDOM, VirtualConsole } = require('jsdom'));
} catch (e1) {
  try {
    ({ JSDOM, VirtualConsole } = require(process.env.TEMP + '/tide-test/node_modules/jsdom'));
  } catch (e2) {
    console.log('未安装 jsdom，界面测试跳过。安装后重试：npm install jsdom');
    process.exit(0);
  }
}

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let passed = 0, failed = 0;
const failures = [];
function ok(cond, name, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
function group(t) { console.log('\n' + t); }
const wait = ms => new Promise(r => setTimeout(r, ms));

/* 画布与浏览器接口桩 */
function installStubs(window) {
  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(t, p) {
      if (p === 'measureText') return () => ({ width: 26 });
      if (p === 'createLinearGradient') return () => gradient;
      if (p in t) return t[p];
      return () => {};
    },
    set(t, p, v) { t[p] = v; return true; }
  });
  window.HTMLCanvasElement.prototype.getContext = function () { return ctx; };
  window.HTMLCanvasElement.prototype.getBoundingClientRect = function () {
    return { width: 900, height: 320, left: 0, top: 0, right: 900, bottom: 320 };
  };
  window.HTMLCanvasElement.prototype.toDataURL = function () { return 'data:image/png;base64,AAAA'; };
  window.requestAnimationFrame = cb => setTimeout(() => cb(Date.now()), 0);
  window.cancelAnimationFrame = id => clearTimeout(id);
  window.scrollTo = () => {};
  window.print = () => {};
  if (!window.URL.createObjectURL) window.URL.createObjectURL = () => 'blob:stub';
  if (!window.URL.revokeObjectURL) window.URL.revokeObjectURL = () => {};
}

(async function main() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push('jsdomError: ' + e.message));
  vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));

  const dom = new JSDOM(html, {
    url: 'http://localhost/index.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: vc
  });
  const window = dom.window;
  const document = window.document;
  installStubs(window);

  ['js/tidal-core.js', 'js/charts.js', 'js/app.js'].forEach(f => {
    window.eval(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  });

  const $ = id => document.getElementById(id);
  const text = id => ($(id) ? $(id).textContent.trim() : '');

  group('1. 页面初始化');
  ok(!!window.TidalCore, '核心算法已加载');
  ok(!!window.TidalCharts, '图表模块已加载');
  ok(document.querySelectorAll('#constGrid input').length === 13, '13 个分潮复选框');
  ok($('btnAnalyse').disabled === true, '未载入数据时分析按钮禁用');
  ok(document.querySelectorAll('#tieTable tbody tr').length === 4, '4 组差比关系');

  group('2. 载入示例数据');
  $('btnDemo').click();
  await wait(50);
  ok(!$('btnAnalyse').disabled, '载入后分析按钮启用');
  ok($('qcStats').querySelectorAll('b')[0].textContent !== '—', '质量检查统计已填充');
  ok(/d$/.test($('qcStats').querySelectorAll('b')[1].textContent), '记录时长已显示');
  ok($('panel-settings').classList.contains('active'), '自动跳转分析设置');
  ok($('tieTable').querySelector('input[data-tie="P1"]').checked === true, '30 d 资料默认约束 P1');
  ok($('tieTable').querySelector('input[data-tie="K2"]').checked === true, '30 d 资料默认约束 K2');
  ok($('tieTable').querySelector('input[data-tie="N2"]').checked === false, '30 d 资料 N2 自由估计');
  ok($('tieTable').querySelector('input[data-tie="Q1"]').checked === false, '30 d 资料 Q1 自由估计');
  ok(document.querySelectorAll('#rayleighTable tbody tr').length === 11, 'Rayleigh 表 11 行');

  group('3. 调和分析');
  $('btnAnalyse').click();
  await wait(120);
  ok($('panel-results').classList.contains('active'), '分析后跳转成果面板');
  ok(/cm$/.test(text('statRmse')), '残差中误差显示', text('statRmse'));
  ok(parseFloat(text('statRmse')) < 3, '残差中误差 < 3 cm', text('statRmse'));
  ok(parseFloat(text('statR2')) > 0.99, 'R² > 0.99', text('statR2'));
  ok(document.querySelectorAll('#constTable tbody tr').length === 11, '调和常数表 11 行');
  ok(document.querySelectorAll('#constTable tbody tr.tied').length === 2, '两个分潮标记为差比约束');
  ok($('ampBars').querySelectorAll('.bar-row').length > 5, '振幅条已绘制');
  ok($('chartObs').__cfg && $('chartObs').__cfg.type === 'line', '实测曲线已绘制');
  ok($('chartRes').__cfg && $('chartRes').__cfg.type === 'line', '残差曲线已绘制');

  group('4. 深度基准面');
  ok(/m$/.test(text('datumL')), 'L 值已计算', text('datumL'));
  const L1 = parseFloat(text('datumL'));
  ok(L1 > 0.5 && L1 < 6, 'L 值量级合理', text('datumL'));
  ok(/半日潮|混合潮|全日潮/.test(text('datumType')), '潮型判别', text('datumType'));
  ok(document.querySelectorAll('#latTable tbody tr').length === 11, '组合项分解 10 项 + 合计');
  ok($('chartLat').__cfg && $('chartLat').__cfg.type === 'lat', '组合极值曲线已绘制');
  $('btnNumLat').click();
  await wait(1200);
  ok(text('datumCheck') !== '未校核' && /m$/.test(text('datumCheck')), '18.6 年数值校核完成', text('datumCheck'));

  group('5. 潮汐预报');
  ok(!!$('predStart').value && !!$('predEnd').value, '预报时段默认已填');
  $('btnPredict').click();
  await wait(80);
  ok(document.querySelectorAll('#extremeTable tbody tr').length > 3, '高低潮特征值已提取');
  ok($('predStats').querySelectorAll('b')[0].textContent !== '—', '预报统计已填充');
  ok($('chartPred').__cfg && $('chartPred').__cfg.type === 'line', '预报曲线已绘制');
  const predMax = parseFloat($('predStats').querySelectorAll('b')[0].textContent);
  ok(predMax > 2 && predMax < 6, '最高潮位量级合理', predMax);

  group('6. 基准传递');
  const C = window.TidalCore;
  const demo = C.generateDemo({ days: 3, stepMinutes: 30, noise: 0, seed: 3 });
  const aText = demo.records.map(r => C.formatDateTime(r.t, 8) + ',' + r.z.toFixed(3)).join('\n');
  const pText = demo.records.map(r => C.formatDateTime(r.t, 8) + ',' + (1.25 * r.z + 0.4).toFixed(3)).join('\n');
  $('rangeSeriesA').value = aText;
  $('rangeSeriesP').value = pText;
  $('btnRange').click();
  await wait(30);
  ok(/传递所得深度基准值/.test(text('rangeResult')), '潮差比法输出结果');
  const m = text('rangeResult').match(/([0-9]+\.[0-9]{3})/);
  ok(!!m && Math.abs(parseFloat(m[1]) - 1.25 * 2.10) < 0.15, '潮差比传递值接近 γ·L_A', m && m[1]);

  $('btnAmp').click();
  await wait(20);
  ok(/传递所得深度基准值/.test(text('ampResult')), '振幅和比值法输出结果');
  $('btnDirect').click();
  await wait(20);
  ok(/直接计算所得深度基准值/.test(text('directResult')), '直接计算法输出结果');

  const rows = document.querySelectorAll('#spatialTable tbody tr');
  rows[0].querySelector('.sp-l').value = '2.0';
  rows[0].querySelector('.sp-d').value = '5';
  rows[1].querySelector('.sp-l').value = '2.5';
  rows[1].querySelector('.sp-d').value = '10';
  $('btnSpatial').click();
  await wait(20);
  ok(/插值所得深度基准值/.test(text('spatialResult')), '空间插值输出结果');
  ok(/2\.167/.test(text('spatialResult')), '距离倒数加权结果正确', text('spatialResult'));

  group('7. 成果报告');
  $('btnBuildReport').click();
  await wait(30);
  const rep = $('reportPreview').innerHTML;
  ok(/潮汐调和分析成果报告/.test(rep), '报告标题');
  ok(/调和常数成果/.test(rep), '含调和常数章节');
  ok(/理论最低潮面/.test(rep), '含深度基准面章节');
  ok(/潮差比法/.test(rep), '含基准传递成果');
  ok(/data:image\/png/.test(rep), '报告内嵌图表');
  ok($('reportPreview').querySelectorAll('table').length >= 3, '报告表格完整');

  group('8. 控制台错误');
  ok(errors.length === 0, '运行期间无脚本错误', errors.slice(0, 3).join(' | '));

  console.log('\n========================================');
  console.log(`通过 ${passed} 项，失败 ${failed} 项`);
  if (failed) {
    console.log('失败项：');
    failures.forEach(f => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('界面端到端测试全部通过');
})().catch(e => {
  console.error('测试异常：', e);
  process.exit(1);
});
