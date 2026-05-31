/**
 * ============================================================
 *  Electron 主进程入口文件 (main.js)
 * ============================================================
 *
 *  主进程职责（v2.0 重构后）：
 *  1. 创建并管理 BrowserWindow（应用窗口）
 *  2. 注册 IPC（进程间通信）处理器，响应渲染进程请求
 *  3. 读取并解析 Excel 文件（使用 xlsx 库）
 *  4. 对表头进行启发式分析，生成列映射建议
 *
 *  注意：v2.0 起，所有统计分析逻辑已迁移到前端 renderer.js。
 *  主进程只负责 "Excel 解析" 和 "列建议"，不再做测试结果统计。
 *  这样设计的好处：
 *    - 用户调整列配置后可实时看到结果，无需再次 IPC 通信
 *    - 前端拥有完整的原始数据，可以按任意维度灵活分组统计
 *    - 主进程职责更单一，代码更易维护
 *
 *  安全设计：
 *  - contextIsolation: true  开启上下文隔离，防止页面脚本直接访问 Node API
 *  - nodeIntegration: false   关闭 Node 集成，渲染进程无法直接 require
 *  - preload.js 作为桥梁，仅暴露白名单 API 给前端
 * ============================================================
 */

// ============================================================
// 引入核心模块
// ============================================================
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const XLSX = require('xlsx');

// Kimi API 配置（Anthropic 兼容接口）
const KIMI_BASE_URL = 'https://api.kimi.com/coding';
const KIMI_MODEL = 'kimi-for-coding';

// 读取本地 API Key（优先使用 config.local.js，不存在则留空由用户自行配置）
let DEFAULT_KIMI_API_KEY = '';
try {
  const localConfig = require('./config.local.js');
  DEFAULT_KIMI_API_KEY = localConfig.KIMI_API_KEY || '';
} catch {
  // config.local.js 不存在，使用空字符串
}

// 全局变量，保存主窗口实例，防止被垃圾回收
let mainWindow;

// ============================================================
// 创建应用主窗口
// ============================================================
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    title: '系统测试结果分析工具'
  });

  mainWindow.loadFile('index.html');
  // mainWindow.webContents.openDevTools();
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// ============================================================
// IPC 处理器
// ============================================================

/**
 * IPC: select-file
 * 用途：弹出系统文件选择对话框，让用户选择 Excel 文件
 * 返回：用户选择的文件完整路径，或 null（用户取消）
 */
ipcMain.handle('select-file', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [
      { name: 'Excel Files', extensions: ['xlsx', 'xls', 'csv'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });
  return result.filePaths[0] || null;
});

/**
 * IPC: analyze-excel (v2.0 重构版)
 * 用途：读取 Excel 文件，返回原始数据 + 列映射建议
 * 参数：filePath — 文件的绝对路径
 * 返回：{ success: true, data: { fileName, sheets, suggestedMapping } }
 *
 * 返回数据结构：
 *  - fileName: 文件名
 *  - sheets: 工作表数组，每个元素包含：
 *      - name: Sheet 名称
 *      - headers: 表头数组（第一行）
 *      - rawData: 完整数据行二维数组（供前端分析使用）
 *      - preview: 前 10 行预览数据
 *      - rowCount: 有效数据行数
 *      - columnAnalysis: 每列的数据特征分析
 *  - suggestedMapping: 启发式建议的列映射对象，如 { status: 2, module: 1, ... }
 *    其中 key 是列类型标识符，value 是对应的列索引（-1 表示未识别到）
 */
ipcMain.handle('analyze-excel', async (event, filePath) => {
  try {
    const buffer = fs.readFileSync(filePath);
    const workbook = XLSX.read(buffer, { type: 'buffer' });

    const result = {
      fileName: path.basename(filePath),
      sheets: [],
      // 全局列映射建议（取第一个有数据的 Sheet 的表头进行识别）
      suggestedMapping: {}
    };

    // 遍历所有工作表
    workbook.SheetNames.forEach(sheetName => {
      const worksheet = workbook.Sheets[sheetName];
      const jsonData = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

      if (jsonData.length === 0) return;

      const headers = jsonData[0];
      const rows = jsonData.slice(1).filter(row =>
        row.some(cell => cell !== undefined && cell !== '')
      );

      // 列特征分析（用于前端了解每列的数据类型和分布）
      const columnAnalysis = analyzeColumns(headers, rows);

      result.sheets.push({
        name: sheetName,
        headers,
        rawData: rows,           // 完整原始数据，前端用来自行分析
        preview: rows.slice(0, 10), // 前 10 行预览
        rowCount: rows.length,
        columnAnalysis
      });
    });

    // 用第一个有数据的 Sheet 的表头生成列映射建议
    if (result.sheets.length > 0) {
      const firstSheetHeaders = result.sheets[0].headers;
      result.suggestedMapping = suggestColumnMapping(firstSheetHeaders);
    }

    return { success: true, data: result };
  } catch (error) {
    return { success: false, error: error.message };
  }
});

/**
 * IPC: analyze-with-ai
 * 用途：调用 Kimi API 对测试数据进行智能分析
 * 参数：
 *   - apiKey: string — 用户自定义的 Kimi API Key（可选，为空时使用内置默认 Key）
 *   - analysisData: Object — 前端分析后的完整数据
 * 返回：{ success: true, report: string } 或 { success: false, error: string }
 */
ipcMain.handle('analyze-with-ai', async (event, apiKey, analysisData) => {
  try {
    // 优先使用用户传入的 Key，否则使用内置默认 Key
    const key = (apiKey && apiKey.trim()) ? apiKey.trim() : DEFAULT_KIMI_API_KEY;

    const prompt = buildAIPrompt(analysisData);

    const response = await fetch(`${KIMI_BASE_URL}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: KIMI_MODEL,
        max_tokens: 4000,
        temperature: 0.3,
        messages: [{ role: 'user', content: prompt }]
      })
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      const errMsg = errorData.error?.message || `HTTP ${response.status}`;
      if (errMsg.includes('api_key') || errMsg.includes('Authentication') || errMsg.includes('auth') || response.status === 401) {
        return { success: false, error: 'API Key 无效，请检查配置' };
      } else if (errMsg.includes('rate_limit') || response.status === 429) {
        return { success: false, error: '请求过于频繁，请稍后重试' };
      }
      return { success: false, error: `API 请求失败: ${errMsg}` };
    }

    const data = await response.json();
    const report = data.content?.[0]?.type === 'text' ? data.content[0].text : '';
    return { success: true, report };
  } catch (error) {
    let errMsg = error.message || 'AI 分析失败';
    if (errMsg.includes('fetch') || errMsg.includes('network') || errMsg.includes('ECONNREFUSED')) {
      errMsg = '网络连接失败，请检查网络';
    }
    return { success: false, error: errMsg };
  }
});

/**
 * buildAIPrompt — 构造 AI 分析的 Prompt
 * @param {Object} data — 前端分析数据
 * @returns {string} — 完整的 prompt 文本
 */
function buildAIPrompt(data) {
  const { summary, groups, failures, rounds, devCommentStats, roundGroupMatrix } = data;

  let prompt = `你是一位资深的软件测试与质量保障专家。请根据以下测试数据，进行深度分析并给出专业的测试报告和下轮测试建议。

## 测试概览
- 总用例数：${summary.total}
- 通过：${summary.passed} | 失败：${summary.failed} | 跳过：${summary.skipped} | 阻塞：${summary.blocked}
- 通过率：${summary.passRate}%
`;

  // 轮次信息
  if (rounds && rounds.length > 1) {
    prompt += '\n## 各轮次对比\n';
    rounds.forEach(r => {
      prompt += `- ${r.key}: 用例${r.total}, 通过${r.passed}, 失败${r.failed}, 通过率${r.passRate}%\n`;
    });
  }

  // 分组统计（Top 10）
  if (groups && groups.length > 0) {
    prompt += '\n## 按维度统计（Top 10）\n';
    groups.slice(0, 10).forEach(g => {
      prompt += `- ${g.key}: 用例${g.total}, 通过${g.passed}, 失败${g.failed}, 通过率${g.passRate}%\n`;
    });
  }

  // 失败用例明细
  if (failures && failures.length > 0) {
    prompt += `\n## 失败用例明细（前 ${Math.min(failures.length, 20)} 条）\n`;
    failures.slice(0, 20).forEach((f, i) => {
      prompt += `${i + 1}. [${f.module}] ${f.caseName}\n`;
      if (f.reason) prompt += `   原因：${f.reason}\n`;
      if (f.priority && f.priority !== '-') prompt += `   优先级：${f.priority}\n`;
      if (f.round && f.round !== '-') prompt += `   所属轮次：${f.round}\n`;
    });
  }

  // 研发解决意见分类统计（核心分析点）
  if (devCommentStats && Object.keys(devCommentStats).length > 0) {
    prompt += '\n## 研发解决意见分类统计\n';
    Object.entries(devCommentStats)
      .sort((a, b) => b[1].total - a[1].total)
      .forEach(([category, stat]) => {
        prompt += `- ${category}: ${stat.total} 个`;
        if (stat.failed > 0) prompt += `（失败 ${stat.failed} 个）`;
        prompt += '\n';
      });
  }

  prompt += `
请输出一份结构化的测试分析报告，包含以下内容：

### 一、本轮测试质量评估
- 总体质量评价（优秀/良好/一般/差）
- 与上轮对比（如有轮次数据）的改进/退步情况

### 二、缺陷根因分析
- 基于"研发解决意见"分类，分析各类缺陷占比和趋势
- 识别高频缺陷类型和重点模块
- 分析缺陷的系统性原因（如需求不明确、代码规范、环境问题等）

### 三、下轮测试建议
1. **测试重点**：哪些模块/功能需要重点回归
2. **测试策略**：建议增加/调整的测试类型（如增加边界测试、兼容性测试等）
3. **优先级建议**：P0/P1/P2 各类用例的测试顺序建议
4. **资源分配**：测试人员和时间的建议分配
5. **风险预警**：当前存在的质量风险和应对措施

### 四、具体行动计划
列出 3-5 条可执行的具体行动项，每条包含：行动内容、负责人建议、完成标准

请用中文回答，语言专业、简洁、 actionable。`;

  return prompt;
}

// ============================================================
// 辅助函数
// ============================================================

/**
 * analyzeColumns — 分析每一列的数据特征
 * @param {Array} headers — 表头数组
 * @param {Array} rows    — 数据行二维数组
 * @returns {Array}       — 每列的分析描述对象
 *
 * 返回对象字段：
 *  - header: 列名
 *  - type: 'number' | 'string' | 'date'（数据类型推断）
 *  - sample: 前 5 个非空样本值
 *  - uniqueCount: 唯一值个数
 *  - emptyCount: 空值数量
 */
function analyzeColumns(headers, rows) {
  return headers.map((header, index) => {
    const values = rows.map(row => row[index]).filter(v => v !== undefined);
    const uniqueValues = [...new Set(values.map(v => String(v).trim()))];

    // 类型推断：是否为纯数字列
    const numericValues = values.filter(v => typeof v === 'number' || !isNaN(parseFloat(v)));
    const isNumeric = values.length > 0 && numericValues.length / values.length > 0.8;

    // 类型推断：是否为日期列（包含日期格式的字符串）
    const datePattern = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}/;
    const dateValues = values.filter(v => datePattern.test(String(v)));
    const isDate = values.length > 0 && dateValues.length / values.length > 0.5;

    return {
      header,
      type: isDate ? 'date' : (isNumeric ? 'number' : 'string'),
      sample: values.slice(0, 5).map(v => String(v).substring(0, 30)),
      uniqueCount: uniqueValues.length,
      emptyCount: rows.length - values.length
    };
  });
}

/**
 * suggestColumnMapping — 启发式生成列映射建议
 * @param {Array} headers — 表头数组
 * @returns {Object}      — 列映射建议 { 列类型: 列索引, ... }
 *
 * 支持的列类型及识别关键词：
 *  - status:     结果、状态、status、result、测试状态、执行结果
 *  - module:     模块、功能模块、module、组件、module name、功能点
 *  - caseName:   用例名称、测试用例、case name、用例、test case、名称、标题、title
 *  - failReason: 失败原因、原因、failure reason、error、错误信息、缺陷描述
 *  - priority:   优先级、priority、等级、重要程度、严重级别
 *  - tester:     测试人员、执行人、tester、负责人、执行者、owner
 *  - duration:   执行时间、耗时、duration、time、执行时长、用时
 *  - date:       日期、date、时间、执行日期、测试日期、day
 *  - bugId:      bug、缺陷、bug id、issue、缺陷编号、故障单
 *  - version:    版本、version、release、迭代、版本号
 *  - environment:环境、environment、env、测试环境、运行环境
 */
function suggestColumnMapping(headers) {
  const mapping = {};

  // 列类型 → 候选关键词列表 的映射表
  const COLUMN_KEYWORDS = {
    status:      ['结果', '状态', 'status', 'result', '测试状态', '执行结果', ' outcome'],
    module:      ['模块', '功能模块', 'module', '组件', 'module name', '功能点', 'feature'],
    caseName:    ['用例名称', '测试用例', 'case name', '用例', 'test case', '名称', '标题', 'title', 'case'],
    failReason:  ['失败原因', '原因', 'failure reason', 'error', '错误信息', '缺陷描述', '错误详情'],
    priority:    ['优先级', 'priority', '等级', '重要程度', '严重级别', 'priority level'],
    tester:      ['测试人员', '执行人', 'tester', '负责人', '执行者', 'owner', '测试者', '测试员'],
    duration:    ['执行时间', '耗时', 'duration', 'time', '执行时长', '用时', 'elapsed'],
    date:        ['日期', 'date', '时间', '执行日期', '测试日期', 'day', '测试时间', 'timestamp'],
    bugId:       ['bug', '缺陷', 'bug id', 'issue', '缺陷编号', '故障单', 'bug编号'],
    version:     ['版本', 'version', 'release', '迭代', '版本号', 'ver', 'build'],
    environment: ['环境', 'environment', 'env', '测试环境', '运行环境', 'platform']
  };

  // 逐个列类型尝试匹配
  for (const [colType, keywords] of Object.entries(COLUMN_KEYWORDS)) {
    const matchedIndex = findColumnIndex(headers, keywords);
    mapping[colType] = matchedIndex; // -1 表示未匹配到
  }

  return mapping;
}

/**
 * findColumnIndex — 在表头中查找匹配列的索引
 * @param {Array} headers       — 表头数组
 * @param {Array} possibleNames — 可能的列名列表（中英文）
 * @returns {number}            — 匹配到的列索引，未找到返回 -1
 *
 * 匹配规则：忽略大小写、去除首尾空格、支持子串匹配
 */
function findColumnIndex(headers, possibleNames) {
  for (const name of possibleNames) {
    const nameLower = name.toLowerCase().trim();

    // 先尝试精确匹配
    const exactIdx = headers.findIndex(h =>
      String(h).toLowerCase().trim() === nameLower
    );
    if (exactIdx !== -1) return exactIdx;

    // 再尝试包含匹配（如 "用例名称" 包含 "用例"）
    const containsIdx = headers.findIndex(h => {
      const headerLower = String(h).toLowerCase().trim();
      return headerLower.includes(nameLower) || nameLower.includes(headerLower);
    });
    if (containsIdx !== -1) return containsIdx;
  }
  return -1;
}
