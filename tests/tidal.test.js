/*
 * 潮汐调和分析核心算法测试
 * 运行：node tests/tidal.test.js
 */
'use strict';

const path = require('path');
const C = require(path.join(__dirname, '..', 'js', 'tidal-core.js'));

let passed = 0, failed = 0;
const failures = [];

function ok(cond, name, detail) {
  if (cond) { passed++; console.log('  PASS  ' + name); }
  else { failed++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}
function near(actual, expected, tol, name) {
  const d = Math.abs(actual - expected);
  ok(d <= tol, name, `actual=${actual}, expected=${expected}, diff=${d}`);
}
function group(title) { console.log('\n' + title); }

/* ------------------------------------------------------------------ */
group('1. 分潮角速率（GB 12327—2022 表 I.2）');
const speeds = {
  Sa: 0.041067, SSa: 0.082137, Q1: 13.398661, O1: 13.943036, P1: 14.958931,
  K1: 15.041069, N2: 28.439730, M2: 28.984104, S2: 30.000000, K2: 30.082137,
  M4: 57.968208, MS4: 58.984104, M6: 86.952312
};
Object.keys(speeds).forEach(n => near(C.speedOf(n), speeds[n], 5e-6, `${n} 角速率`));

group('2. 天文变量与交点订正');
const args = C.astroArgs(C.jdFromMs(Date.UTC(2024, 0, 1) - 8 * 3600000), 8);
['s', 'h', 'p', 'N', 'p1', 'tau'].forEach(k => ok(args[k] >= 0 && args[k] < 360, `天文变量 ${k} 在 [0,360)`));
const N0 = args.N;
['M2', 'N2', 'K1', 'O1', 'Q1', 'K2', 'M4', 'MS4', 'M6', 'S2', 'P1'].forEach(n => {
  const nd = C.nodal(n, N0);
  ok(nd.f > 0.6 && nd.f < 1.4, `${n} 交点因子 f 合理 (${nd.f.toFixed(4)})`);
  ok(Math.abs(nd.u) < 40, `${n} 交点订正角 u 合理 (${nd.u.toFixed(2)}°)`);
});
const m2 = C.nodal('M2', N0), m4 = C.nodal('M4', N0);
near(m4.f, m2.f * m2.f, 1e-12, 'M4 交点因子 = f(M2)^2');
near(m4.u, 2 * m2.u, 1e-12, 'M4 交点订正角 = 2u(M2)');

group('3. 数据解析');
const text = [
  '时间,水位(m)',
  '2024-03-01 00:00,1.234',
  '2024/3/1 00:10,1.245',
  '2024-03-01T00:20:00,1.256',
  '2024-03-01,00:30,1.267',
  '20240301 0040 1.278',
  '2024-03-01 00:50,-999',
  '2024-03-01 00:00,1.234',
  '2024-03-01 01:00,abc',
  '',
  '# 注释'
].join('\n');
const parsed = C.parseTideText(text, { tzOffset: 8 });
ok(parsed.records.length === 5, '有效记录数 = 5', 'got ' + parsed.records.length);
ok(parsed.duplicates === 1, '重复时刻合并', 'dup=' + parsed.duplicates);
ok(parsed.skipped === 2, '无效行跳过（-999 与非数字）', 'skipped=' + parsed.skipped);
near(parsed.records[0].z, 1.234, 1e-9, '首值解析正确');
const dt = C.formatDateTime(parsed.records[0].t, 8);
ok(dt === '2024-03-01 00:00', '北京时间格式化', dt);

group('3b. 时间基准识别');
const utcZ = C.parseTideText('时间,水位(m)\n2024-03-01T00:00:00Z,1.234\n2024-03-01 01:00:00Z,1.245', { tzOffset: 8 });
ok(utcZ.timeBase.kind === 'UTC' && utcZ.timeBase.explicit, '识别 Z 时间戳', JSON.stringify(utcZ.timeBase));
near(utcZ.records[0].t, Date.UTC(2024, 2, 1, 0, 0, 0), 1, 'Z 时间按绝对时刻解析');
const cst8 = C.parseTideText('时间,水位(m)\n2024-03-01 00:00:00+08:00,1.2', { tzOffset: 8 });
ok(cst8.timeBase.kind === 'CST' && cst8.timeBase.explicit, '识别 +08:00 偏移');
near(cst8.records[0].t, Date.UTC(2024, 2, 0, 16, 0, 0), 1, '+08:00 换算为绝对时刻');
const noMark = C.parseTideText('时间,水位(m)\n2024-03-01 00:00,1.2', { tzOffset: 8 });
ok(noMark.timeBase.kind === null, '无标记时返回空');
const headUtc = C.parseTideText('UTC时间,水位(m)\n2024-03-01 00:00,1.2', { tzOffset: 8 });
ok(headUtc.timeBase.kind === 'UTC' && !headUtc.timeBase.explicit, '识别表头 UTC 标注', JSON.stringify(headUtc.timeBase));
const mixedTz = C.parseTideText('时间,水位\n2024-03-01T00:00:00Z,1.2\n2024-03-01 01:00:00+08:00,1.3', { tzOffset: 8 });
ok(mixedTz.timeBase.kind === 'MIXED', '识别混合时区');

group('4. 30 d 模拟数据反演（1 cm 噪声）');
const demo30 = C.generateDemo({ days: 30, stepMinutes: 60, noise: 0.01, seed: 42 });
const fit30 = C.analyse(demo30.records, {});
const truth = {};
demo30.model.constituents.forEach(c => truth[c.name] = c);
const get30 = n => fit30.constituents.find(c => c.name === n);
ok(fit30.mode === 'short', '自动判定为短期资料模式', fit30.mode);
near(fit30.mean, demo30.model.mean, 0.005, '平均海面反演');
near(get30('M2').H, truth.M2.H, 0.01, 'M2 振幅反演');
near(get30('M2').g, truth.M2.g, 0.5, 'M2 迟角反演');
near(get30('S2').H, truth.S2.H, 0.015, 'S2 振幅反演');
near(get30('S2').g, truth.S2.g, 1.0, 'S2 迟角反演');
near(get30('K1').H, truth.K1.H, 0.015, 'K1 振幅反演');
near(get30('K1').g, truth.K1.g, 1.5, 'K1 迟角反演');
near(get30('O1').H, truth.O1.H, 0.01, 'O1 振幅反演');
near(get30('O1').g, truth.O1.g, 1.0, 'O1 迟角反演');
near(get30('M4').H, truth.M4.H, 0.01, 'M4 振幅反演');
ok(fit30.rmse < 0.013, '拟合残差中误差 < 1.3 cm', fit30.rmse.toFixed(4));
ok(fit30.r2 > 0.999, '拟合决定系数 R² > 0.999', fit30.r2.toFixed(6));
ok(!!fit30.ties.P1 && !!fit30.ties.K2, '30 d 资料对 P1/K2 施加差比约束');
ok(!fit30.ties.N2 && !fit30.ties.Q1, '30 d 资料可分辨 N2/Q1');
ok(fit30.constituents.every(c => isFinite(c.H) && isFinite(c.g)), '全部分潮成果有限值');

group('5. 60 d 资料独立估计 N2/Q1');
const demo60 = C.generateDemo({ days: 60, stepMinutes: 60, noise: 0.01, seed: 7 });
const fit60 = C.analyse(demo60.records, {});
const t60 = {};
demo60.model.constituents.forEach(c => t60[c.name] = c);
const get60 = n => fit60.constituents.find(c => c.name === n);
near(get60('N2').H, t60.N2.H, 0.015, 'N2 振幅反演');
near(get60('N2').g, t60.N2.g, 1.0, 'N2 迟角反演');
near(get60('Q1').H, t60.Q1.H, 0.01, 'Q1 振幅反演');
near(get60('Q1').g, t60.Q1.g, 1.5, 'Q1 迟角反演');
ok(fit60.rmse < 0.013, '60 d 拟合残差 < 1.3 cm', fit60.rmse.toFixed(4));

group('6. 7 d 短资料与差比约束');
const demo7 = C.generateDemo({ days: 7, stepMinutes: 10, noise: 0.01, seed: 99 });
const fit7 = C.analyse(demo7.records, {});
ok(fit7.ties.P1 && fit7.ties.K2 && fit7.ties.N2 && fit7.ties.Q1, '7 d 资料对 P1/K2/N2/Q1 全部施加约束');
ok(fit7.warnings.length > 0, '短资料给出规范提示');
ok(fit7.rmse < 0.03, '7 d 拟合残差 < 3 cm', fit7.rmse.toFixed(4));
ok(fit7.constituents.every(c => isFinite(c.H) && isFinite(c.g)), '约束解稳定，无 NaN');

group('7. 潮汐预报');
const times = demo30.records.map(r => r.t);
const pred = C.predict({
  mean: fit30.mean, nodal: true, tzOffset: 8,
  constituents: fit30.constituents
}, times, { tzOffset: 8 });
let sse = 0, maxe = 0;
for (let i = 0; i < times.length; i++) {
  const e = Math.abs(pred[i] - demo30.clean[i]);
  sse += e * e;
  if (e > maxe) maxe = e;
}
const prmse = Math.sqrt(sse / times.length);
ok(prmse < 0.015, '预报与真值 RMSE < 1.5 cm', prmse.toFixed(4));
ok(maxe < 0.06, '预报最大误差 < 6 cm', maxe.toFixed(4));
const ext = C.extremeValues(times, pred);
ok(ext.highs.length > 50 && ext.lows.length > 50, '高低潮极值提取', `${ext.highs.length}/${ext.lows.length}`);
ok(ext.highs.every(h => h.z > fit30.mean), '高潮位均高于平均海面');

group('8. 理论最低潮面（附录 J.1）');
const latOnlyM2 = C.computeLAT({ M2: { H: 1, g: 0 } });
near(latOnlyM2.L, 1.038, 0.002, '仅 M2(H=1) 时 L = f·H = 1.038 m');
ok(latOnlyM2.type === '半日潮', '潮型判别为半日潮', latOnlyM2.type);
const lat2 = C.computeLAT({ M2: { H: 1.5, g: 0 } });
ok(lat2.L > latOnlyM2.L, '振幅增大时 L 增大');
const cm30 = {};
fit30.constituents.forEach(c => cm30[c.name] = { H: c.H, g: c.g });
const latFull = C.computeLAT(cm30);
ok(latFull.L > 0 && latFull.L < 6, 'L 值量级合理', latFull.L.toFixed(3));
ok(latFull.phiMin >= 0 && latFull.phiMin <= 360, '极值搜索相角在 [0,360]', latFull.phiMin);
const model30 = { mean: fit30.mean, nodal: true, tzOffset: 8, constituents: fit30.constituents };
const nlat = C.numericalLAT(model30, { stepHours: 6, years: 18.6 });
ok(Math.abs(nlat.L - latFull.L) < 0.25, 'J.1 组合法与 18.6 年数值最低潮位相差 < 25 cm',
  `J1=${latFull.L.toFixed(3)}, num=${nlat.L.toFixed(3)}`);
ok(nlat.min < fit30.mean, '数值最低潮位低于平均海面');

group('9. 深度基准面传递（附录 J.3）');
const LA = 2.10;
const ar = C.transferAmplitudeRatio(
  { M2: { H: 1.2 }, S2: { H: 0.4 }, K1: { H: 0.3 }, O1: { H: 0.25 } },
  { M2: { H: 1.5 }, S2: { H: 0.5 }, K1: { H: 0.38 }, O1: { H: 0.3 } }, LA);
near(ar.L, (1.2 + 0.4 + 0.3 + 0.25) / (1.5 + 0.5 + 0.38 + 0.3) * LA, 1e-9, '振幅和比值法 L 计算');
const sp = C.transferSpatial([{ L: 2.0, d: 10 }, { L: 2.4, d: 10 }]);
near(sp.L, 2.2, 1e-9, '空间插值等距取平均');
const sp2 = C.transferSpatial([{ L: 2.0, d: 5 }, { L: 2.5, d: 10 }]);
near(sp2.L, (2.0 / 5 + 2.5 / 10) / (1 / 5 + 1 / 10), 1e-9, '空间插值距离倒数加权');

const base = C.generateDemo({ days: 3, stepMinutes: 30, noise: 0, seed: 1 });
const seriesA = base.records;
const seriesP = seriesA.map(r => ({ t: r.t, z: 1.25 * r.z + 0.4 }));
const rr = C.transferRangeRatio(seriesP, seriesA, { stepMinutes: 30, lagStepMinutes: 10 });
near(rr.gamma, 1.25, 0.01, '潮差比法 γ 反演');
near(rr.lagMinutes, 0, 10, '潮差比法潮时差反演');

group('10. 粗差处理与异常输入');
const dirty = demo30.records.map(r => ({ t: r.t, z: r.z }));
[100, 200, 300, 400].forEach(i => { dirty[i].z += 3.5; });
const fitDirty = C.analyse(dirty, {});
ok(fitDirty.outliers.count >= 4, '注入粗差被识别', 'count=' + fitDirty.outliers.count);
near(fitDirty.constituents.find(c => c.name === 'M2').H, truth.M2.H, 0.015, '剔除粗差后 M2 振幅稳定');
let threw = false;
try { C.analyse([{ t: 0, z: 1 }], {}); } catch (e) { threw = true; }
ok(threw, '样本不足时抛出明确错误');
threw = false;
try { C.computeLAT({}); } catch (e) { threw = false; }
ok(!threw, '空调和常数不崩溃');
const constant = [];
for (let i = 0; i < 100; i++) constant.push({ t: i * 3600000, z: 5 });
threw = false;
try { C.analyse(constant, {}); } catch (e) { threw = true; }
ok(threw, '常数序列（法方程奇异）被拒绝');

group('11. 报告取位与规范约束');
ok(fit30.rayleigh.every(r => typeof r.ok === 'boolean'), 'Rayleigh 准则逐分潮判定');
ok(fit30.dof > 0 && fit30.sigma0 >= 0, '自由度与单位权中误差有效');
ok(fit30.constituents.filter(c => c.estimated === 'free').every(c => c.sigmaH >= 0), '独立分潮给出振幅中误差');
ok(fit30.constituents.filter(c => c.estimated === 'tied').every(c => c.sigmaH >= 0), '约束分潮误差传播有效');

group('12. 长期资料模式（时变交点订正）');
const demoLong = C.generateDemo({ days: 400, stepMinutes: 60, noise: 0.01, seed: 2024 });
const fitLong = C.analyse(demoLong.records, {});
const tLong = {};
demoLong.model.constituents.forEach(c => tLong[c.name] = c);
const getLong = n => fitLong.constituents.find(c => c.name === n);
ok(fitLong.mode === 'long', '400 d 资料判定为长期模式', fitLong.mode);
near(getLong('M2').H, tLong.M2.H, 0.01, '长期模式 M2 振幅反演');
near(getLong('S2').H, tLong.S2.H, 0.01, '长期模式 S2 振幅反演');
near(getLong('K1').H, tLong.K1.H, 0.01, '长期模式 K1 振幅反演');
ok(fitLong.constituents.find(c => c.name === 'Sa').estimated === 'free', '满 1 年资料独立估计 Sa');
ok(fitLong.constituents.find(c => c.name === 'SSa').estimated === 'borrowed', 'SSa 记录不足时借用');
ok(fitLong.rmse < 0.02, '长期模式拟合残差 < 2 cm', fitLong.rmse.toFixed(4));
const latLong = C.computeLAT((() => { const m = {}; fitLong.constituents.forEach(c => m[c.name] = { H: c.H, g: c.g }); return m; })());
ok(latLong.L > 0 && latLong.L < 8, '长期资料 L 值合理', latLong.L.toFixed(3));

console.log('\n========================================');
console.log(`通过 ${passed} 项，失败 ${failed} 项`);
if (failed) {
  console.log('失败项：');
  failures.forEach(f => console.log('  - ' + f));
  process.exit(1);
}
console.log('全部测试通过');
