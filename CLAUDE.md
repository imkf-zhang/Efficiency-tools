# 系统测试结果分析工具

## 项目概述

Electron 桌面应用，用于分析系统测试结果的 Excel 文件，支持自定义列映射、多维度统计、多轮次对比和 Kimi AI 智能分析。

## 技术栈

- **Electron** (v28) — 桌面应用框架
- **xlsx.js** — Excel 解析
- **Chart.js** (v4.4.1) — 数据可视化
- **Kimi AI** (Anthropic 兼容接口) — 智能分析

## 核心功能

### 1. Excel 解析与列映射
- 支持 `.xlsx` / `.xls` / `.csv` 格式
- 12 种列类型可自定义映射：测试结果、功能模块、用例名称、失败原因、研发解决意见、优先级、测试人员、执行时间、测试日期、Bug 编号、版本号、测试环境
- 启发式自动识别列映射
- 配置模板保存/加载（localStorage）

### 2. 多维度分组统计
- 分组维度：模块、优先级、测试人员、日期、版本、环境
- 通过率计算支持自定义规则（跳过/阻塞是否计入分母）
- 数据表格 + 图表（饼图、柱状图、折线图）

### 3. 多轮次对比
- 识别方式：按工作表（每个 Sheet = 一轮）或按列值
- 轮次概览卡片、通过率趋势图、缺陷收敛趋势图
- 模块 × 轮次交叉对比表格

### 4. Kimi AI 智能分析
- 基于测试数据自动生成结构化分析报告
- 分析内容：质量评估、缺陷根因、下轮测试建议、具体行动计划
- 支持"研发解决意见"分类统计作为核心分析输入

## AI 集成配置

```
Base URL: https://api.kimi.com/coding
接口格式: Anthropic Messages API
模型: kimi-for-coding
认证头: x-api-key
内置默认 Key: sk-kimi-EpxapcGCP1SazUed8MQwTrDfioisYIiz1jma3c2HWlMfibsPS8c6LruhJNuJ3YkU
```

用户可在 AI 面板填入自己的 Key 覆盖默认 Key，留空则使用内置 Key。

## 文件结构

| 文件 | 职责 |
|------|------|
| `main.js` | Electron 主进程：窗口管理、Excel 解析、AI API 调用 |
| `preload.js` | IPC 安全桥接 |
| `renderer.js` | 渲染进程：统计分析引擎、图表渲染、UI 交互 |
| `index.html` | 页面结构 |
| `styles.css` | 样式表 |
| `package.json` | 项目配置与依赖 |

## 启动与打包

```bash
npm start      # 开发模式启动
npm run build:win  # Windows 打包（zip）
```

## 已知限制

- AI 分析需要联网，无网络时体验待优化
- 大型 Excel 文件（>10000 行）前端分析可能卡顿
- 研发解决意见的 AI 分类精度依赖模型能力
