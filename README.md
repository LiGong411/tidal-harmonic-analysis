# 潮汐调和分析与深度基准面计算软件

> 依据 GB 12327—2022《海道测量规范》附录 I 与附录 J.1 实现的潮汐调和分析与深度基准面计算工具。
> 纯前端单页应用，**免安装、离线运行、双击即用**，不依赖服务器、数据库或任何第三方库。

**在线试用**：<https://LiGong411.github.io/tidal-harmonic-analysis/>

---

## 为什么做这个

海道测量中的深度基准面（理论最低潮面）计算，规范给了公式，但实际作业里往往要靠商用软件或自编脚本：前者价格高、流程黑箱，后者容易在天文初值、交点订正、长周期分潮处理上出错，一个符号或 90° 常数项就能带来厘米级偏差。

本项目把附录 I 的 13 分潮最小二乘分析和附录 J.1 的组合极值计算完整实现为一个可离线运行的网页程序，全部算法开源可查，并用 NOAA 公开的长期验潮站资料做过逐站验证（见下文「验证」）。

## 功能

| 模块 | 说明 |
|---|---|
| 数据与检查 | 导入 CSV/文本潮位资料，自动识别时间与水位列、时区与单位，按 3.5σ 准则剔除粗差 |
| 分析设置 | 13 个分潮勾选、Rayleigh 分辨判定、差比关系约束、Sa/SSa 按资料长度自动启用、长周期分潮借用 |
| 调和分析 | 最小二乘求解调和常数，输出振幅、迟角、中误差与拟合优度 |
| 潮汐预报 | 任意时段逐时预报，给出残差统计与 RMSE |
| 深度基准面 | 附录 J.1 组合极值法，并以 18.6 a 逐时最低潮位作数值校核，双口径对照 |
| 基准传递 | 短期站与长期站同步资料传递，把水尺零点、平均海面与深度基准面串起来 |
| 成果报告 | 调和常数表、基准面结果、精度指标，可导出 |

## 快速开始

```bash
git clone https://github.com/LiGong411/tidal-harmonic-analysis.git
cd tidal-harmonic-analysis
```

- **方式一**：直接双击 `index.html`，浏览器打开即可用（推荐 Chrome / Edge / Firefox）。
- **方式二**：本地起一个静态服务（可选，便于测试文件读取）

  ```bash
  python -m http.server 8000
  # 浏览器访问 http://localhost:8000
  ```

打开后点「载入示例数据」就能跑通全流程，不需要准备数据。

### 数据格式

两列纯文本或 CSV，首行表头，时间支持 `YYYY-MM-DD HH:mm` 或 ISO 8601：

```csv
时间,水位(m)
2024-01-01 00:00,2.153
2024-01-01 01:00,2.401
```

- 时间基准默认按北京时（UTC+8）解析，带 `Z` 或 `±00:00` 的按绝对时刻处理并自动换算；
- 水位单位为米，缺测值可用 `-999`；
- 支持 7 天到多年的资料，采样间隔 10 min 或 60 min 均可。

`samples/` 目录下有 4 组示例数据（7 天 / 30 天 / 1 年 / 2 年），均为仿真数据，调和常数真值见 `samples/示例数据说明.txt`。

## 验证

用 NOAA CO-OPS 公开的 8 个长期验潮站（Boston、San Francisco、Cambridge、St. Petersburg、Port Isabel、Anchorage、Kings Point、Eagle Point）逐时水位，以及 5 个强潮河口与浅水内湾站做验证：

- 主要分潮（M2/S2/N2/K1/O1）振幅与 NOAA 官方调和常数平均偏差 **0.11–0.87 cm**，迟角偏差 **0.48°–2.43°**；
- 用 2022—2023 年资料拟合、完全不参与拟合的 2024 全年独立预报，RMSE 与 NOAA 官方常数逐站相差 **0.1–1.9 cm**；
- 附录 J.1 组合极值结果与 NOAA 官方 LAT 相差 **0.5–5.1 cm**，18.6 a 数值校核法相差 0.2–7.1 cm；
- 端到端（2 年实测 → 本程序 L）与官方 LAT 相差 −1.1 ~ −8.6 cm，差异主要来自 2 年资料对 Sa/SSa 季节分潮约束不足，以及历元不一致。

完整验证过程、逐站数据表与误差归因见 [`文档/`](文档/)：

- [公开实测数据验证报告](文档/公开实测数据验证报告.html)
- [河口内湾五站验证报告](文档/河口内湾五站验证报告.html)
- [分析设置使用说明](文档/分析设置使用说明.html)

## 目录结构

```
.
├── index.html              # 主界面（单页应用入口）
├── css/style.css           # 样式
├── js/
│   ├── tidal-core.js       # 核心算法：天文变量、交点订正、最小二乘、J.1 组合极值
│   ├── app.js              # 交互与流程控制
│   └── charts.js           # 图表绘制（原生 Canvas/SVG）
├── samples/                # 示例数据（仿真）
├── tests/                  # 自动化测试
├── 文档/                    # 使用说明与验证报告
└── README.md
```

## 测试

```bash
node tests/tidal.test.js
node tests/ui.test.js
```

覆盖分潮角速率、天文变量取值范围、交点因子与订正角合理性、最小二乘复原已知调和常数、J.1 组合极值等核心逻辑，共 113 项断言。

## 依据规范

- GB 12327—2022《海道测量规范》附录 I（潮汐调和分析）、附录 J.1（深度基准面计算）、J.3.3（长周期分潮借用）
- 交点因子与订正角采用规范表列公式逐时计算，非查表插值

## 常见问题

**需要联网吗？** 不需要。整个软件就是一个文件夹，拷贝到任何有浏览器的机器上都能跑。

**数据会上传吗？** 不会。所有计算在浏览器本地完成，资料不出本机。

**资料太短能算吗？** 7 天资料只能靠差比约束解算主要分潮，长周期分潮不可分离，程序会给出 Rayleigh 判定和处理方式，不会硬凑结果。

**算出来的 L 能直接用于工程吗？** 见下方免责声明。工程成果须由具备资质的单位按现行规范复核。

## 免责声明

本软件为开源研究与教学工具，计算结果仅供参考。用于海道测量成果、航道尺度确定、工程建设等正式用途时，须由具备相应资质的单位按现行规范复核，作者不对使用本软件产生的任何直接或间接后果承担责任。

## 许可证

[MIT](LICENSE)

---

## English

A dependency-free, offline single-page web app for tidal harmonic analysis and chart datum (lowest theoretical tide) computation, implemented per **GB 12327—2022** Appendix I and J.1. Open `index.html` in any modern browser — no server, no build step, no network. Validated against 8 NOAA long-term tide stations: major constituent amplitudes agree within 0.11–0.87 cm, phases within 0.48°–2.43°, and independent-year prediction RMSE within 0.1–1.9 cm of NOAA official constants. Licensed under MIT.
