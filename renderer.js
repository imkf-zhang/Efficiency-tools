/**
 * ============================================================
 *  Electron 渲染进程脚本 (renderer.js) — v2.0 重构版
 * ============================================================
 *
 *  v2.0 重大变更：
 *  1. 统计分析从主进程迁移到前端，实现配置调整实时生效
 *  2. 新增列映射配置面板，支持 11 种列类型的手动映射
 *  3. 新增多维度分组统计（模块/优先级/人员/日期/版本/环境）
 *  4. 新增计算规则配置（跳过/阻塞是否计入分母）
 *  5. 新增配置模板存取功能（localStorage）
 *  6. 新增扩展图表：优先级分布、人员工作量、日期趋势
 *
 *  职责：
 *  1. DOM 操作与事件绑定
 *  2. 列配置面板交互
 *  3. 前端统计分析引擎（analyzeData）
 *  4. 多维度数据可视化（Chart.js）
 *  5. 配置模板管理（save/load）
 * ============================================================
 */

// ============================================================
// 常量定义
// ============================================================

/**
 * COLUMN_TYPES — 支持的列类型定义
 * 每个类型包含：
 *  - label: 中文显示名称
 *  - required: 是否为必须映射的列（目前仅 status 为必须）
 *  - icons: 用于自动识别的关键词列表
 */
const COLUMN_TYPES = {
  status:      { label: '测试结果',  required: true,  icons: ['结果','状态','status','result','测试状态','执行结果','outcome'] },
  module:      { label: '功能模块',  required: false, icons: ['模块','功能模块','module','组件','module name','功能点','feature'] },
  caseName:    { label: '用例名称',  required: false, icons: ['用例名称','测试用例','case name','用例','test case','名称','标题','title','case'] },
  failReason:  { label: '失败原因',  required: false, icons: ['失败原因','原因','failure reason','error','错误信息','缺陷描述','错误详情'] },
  devComment:  { label: '研发解决意见', required: false, icons: ['研发','解决','意见','dev','comment','解决意见','研发意见','缺陷分类','问题类型'] },
  priority:    { label: '优先级',    required: false, icons: ['优先级','priority','等级','重要程度','严重级别'] },
  tester:      { label: '测试人员',  required: false, icons: ['测试人员','执行人','tester','负责人','执行者','owner','测试者','测试员'] },
  duration:    { label: '执行时间',  required: false, icons: ['执行时间','耗时','duration','time','执行时长','用时','elapsed'] },
  date:        { label: '测试日期',  required: false, icons: ['日期','date','时间','执行日期','测试日期','day','测试时间'] },
  bugId:       { label: 'Bug编号',   required: false, icons: ['bug','缺陷','bug id','issue','缺陷编号','故障单'] },
  version:     { label: '版本号',    required: false, icons: ['版本','version','release','迭代','版本号','ver','build'] },
  environment: { label: '测试环境',  required: false, icons: ['环境','environment','env','测试环境','运行环境','platform'] }
};

/**
 * GROUP_BY_OPTIONS — 分组维度选项
 */
const GROUP_BY_OPTIONS = {
  module:      { label: '功能模块', field: 'module' },
  priority:    { label: '优先级',   field: 'priority' },
  tester:      { label: '测试人员', field: 'tester' },
  date:        { label: '测试日期', field: 'date' },
  version:     { label: '版本号',   field: 'version' },
  environment: { label: '测试环境', field: 'environment' }
};

// ============================================================
// 全局状态变量
// ============================================================

let currentData = null;           // 当前原始数据（主进程返回的完整数据结构）
let currentMapping = {};          // 当前列映射配置 { status: 2, module: 1, ... }
let groupByField = 'module';      // 当前分组维度
let calcConfig = {                // 通过率计算配置
  includeSkipped: false,
  includeBlocked: false
};

// Chart.js 实例引用（销毁旧图表用）
let pieChart = null;
let barChart = null;
let priorityChart = null;
let testerChart = null;
let trendChart = null;

// 当前可用的表头列表（用于配置面板的下拉选项）
let currentHeaders = [];

// 轮次配置
let roundConfig = {
  detectMode: 'sheet',   // 'sheet' | 'column'
  roundColumn: -1        // 当 detectMode 为 'column' 时，轮次列的索引
};

// ============================================================
// DOM 元素引用缓存
// ============================================================

// 上传相关
const uploadBox       = document.getElementById('uploadBox');
const fileInput       = document.getElementById('fileInput');
const selectBtn       = document.getElementById('selectBtn');
const fileInfo        = document.getElementById('fileInfo');
const fileNameEl      = document.getElementById('fileName');
const changeFileBtn   = document.getElementById('changeFileBtn');

// 结果区域
const results         = document.getElementById('results');
const loading         = document.getElementById('loading');
const errorToast      = document.getElementById('errorToast');
const errorMessage    = document.getElementById('errorMessage');

// 工具栏
const toolbar         = document.getElementById('toolbar');
const groupBySelect   = document.getElementById('groupBySelect');
const includeSkipped  = document.getElementById('includeSkipped');
const includeBlocked  = document.getElementById('includeBlocked');
const openConfigBtn   = document.getElementById('openConfigBtn');
const saveTemplateBtn = document.getElementById('saveTemplateBtn');
const loadTemplateBtn = document.getElementById('loadTemplateBtn');
const templateDropdown = document.getElementById('templateDropdown');

// 列配置面板
const configPanelOverlay = document.getElementById('configPanelOverlay');
const configPanelBody    = document.getElementById('configPanelBody');
const closeConfigBtn     = document.getElementById('closeConfigBtn');
const autoDetectBtn      = document.getElementById('autoDetectBtn');
const cancelConfigBtn    = document.getElementById('cancelConfigBtn');
const applyConfigBtn     = document.getElementById('applyConfigBtn');

// 保存模板对话框
const saveTemplateOverlay   = document.getElementById('saveTemplateOverlay');
const closeSaveTemplateBtn  = document.getElementById('closeSaveTemplateBtn');
const cancelSaveTemplateBtn = document.getElementById('cancelSaveTemplateBtn');
const confirmSaveTemplateBtn = document.getElementById('confirmSaveTemplateBtn');
const templateNameInput     = document.getElementById('templateNameInput');

// AI 分析面板
const aiPanelOverlay    = document.getElementById('aiPanelOverlay');
const aiPanelBody       = document.getElementById('aiPanelBody');
const aiConfigSection   = document.getElementById('aiConfigSection');
const aiReportSection   = document.getElementById('aiReportSection');
const aiLoading         = document.getElementById('aiLoading');
const aiApiKeyInput     = document.getElementById('aiApiKeyInput');
const saveAiKeyBtn      = document.getElementById('saveAiKeyBtn');
const aiKeyStatus       = document.getElementById('aiKeyStatus');
const aiAnalyzeBtn      = document.getElementById('aiAnalyzeBtn');
const closeAiPanelBtn   = document.getElementById('closeAiPanelBtn');
const cancelAiBtn       = document.getElementById('cancelAiBtn');
const startAiBtn        = document.getElementById('startAiBtn');
const regenerateAiBtn   = document.getElementById('regenerateAiBtn');
const aiReportContent   = document.getElementById('aiReportContent');

// 轮次配置相关
const roundDetectMode    = document.getElementById('roundDetectMode');
const roundColumnRow     = document.getElementById('roundColumnRow');
const roundColumnSelect  = document.getElementById('roundColumnSelect');

// ============================================================
// 事件监听器绑定
// ============================================================

// 文件选择
selectBtn.addEventListener('click', () => fileInput.click());
uploadBox.addEventListener('click', (e) => {
  if (e.target !== selectBtn) fileInput.click();
});

fileInput.addEventListener('change', (e) => {
  if (e.target.files.length > 0) {
    handleFile(e.target.files[0].path);
  }
});

changeFileBtn.addEventListener('click', () => fileInput.click());

// 拖拽上传
uploadBox.addEventListener('dragover', (e) => {
  e.preventDefault();
  uploadBox.classList.add('dragover');
});

uploadBox.addEventListener('dragleave', () => {
  uploadBox.classList.remove('dragover');
});

uploadBox.addEventListener('drop', (e) => {
  e.preventDefault();
  uploadBox.classList.remove('dragover');
  const files = e.dataTransfer.files;
  if (files.length > 0) {
    const path = files[0].path || files[0].name;
    handleFile(path);
  }
});

// 工具栏事件
groupBySelect.addEventListener('change', (e) => {
  groupByField = e.target.value;
  if (currentData && Object.keys(currentMapping).length > 0) {
    reanalyzeAndRender();
  }
});

includeSkipped.addEventListener('change', (e) => {
  calcConfig.includeSkipped = e.target.checked;
  if (currentData) reanalyzeAndRender();
});

includeBlocked.addEventListener('change', (e) => {
  calcConfig.includeBlocked = e.target.checked;
  if (currentData) reanalyzeAndRender();
});

// 列配置面板事件
openConfigBtn.addEventListener('click', () => {
  if (currentHeaders.length === 0) {
    showError('请先上传 Excel 文件');
    return;
  }
  showColumnConfigPanel();
});

closeConfigBtn.addEventListener('click', hideColumnConfigPanel);
cancelConfigBtn.addEventListener('click', hideColumnConfigPanel);
autoDetectBtn.addEventListener('click', () => {
  if (currentHeaders.length === 0) return;
  const detected = autoDetectMapping(currentHeaders);
  populateConfigPanel(detected);
});
applyConfigBtn.addEventListener('click', () => {
  const newMapping = readConfigFromPanel();
  if (newMapping.status === -1) {
    showError('测试结果列（状态）必须映射');
    return;
  }
  currentMapping = newMapping;

  // 读取轮次配置
  roundConfig.detectMode = roundDetectMode.value;
  roundConfig.roundColumn = parseInt(roundColumnSelect.value, 10);

  hideColumnConfigPanel();
  reanalyzeAndRender();
});

// 轮次识别方式切换
roundDetectMode.addEventListener('change', (e) => {
  roundColumnRow.style.display = e.target.value === 'column' ? 'flex' : 'none';
});

// 模板事件
saveTemplateBtn.addEventListener('click', () => {
  if (Object.keys(currentMapping).length === 0) {
    showError('请先配置列映射');
    return;
  }
  saveTemplateOverlay.style.display = 'flex';
  templateNameInput.value = '';
  templateNameInput.focus();
});

closeSaveTemplateBtn.addEventListener('click', () => saveTemplateOverlay.style.display = 'none');
cancelSaveTemplateBtn.addEventListener('click', () => saveTemplateOverlay.style.display = 'none');
confirmSaveTemplateBtn.addEventListener('click', () => {
  const name = templateNameInput.value.trim();
  if (!name) {
    showError('请输入模板名称');
    return;
  }
  saveTemplateToStorage(name, currentMapping);
  saveTemplateOverlay.style.display = 'none';
  showError(`模板 "${name}" 已保存`); // 复用 error toast 作为成功提示
});

loadTemplateBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  renderTemplateDropdown();
  templateDropdown.style.display = templateDropdown.style.display === 'none' ? 'block' : 'none';
});

document.addEventListener('click', (e) => {
  if (!loadTemplateBtn.contains(e.target) && !templateDropdown.contains(e.target)) {
    templateDropdown.style.display = 'none';
  }
});

// ============================================================
// AI 分析事件
// ============================================================

aiAnalyzeBtn.addEventListener('click', () => {
  if (!currentData) {
    showError('请先上传 Excel 文件');
    return;
  }
  showAiPanel();
});

closeAiPanelBtn.addEventListener('click', hideAiPanel);
cancelAiBtn.addEventListener('click', hideAiPanel);

saveAiKeyBtn.addEventListener('click', () => {
  const key = aiApiKeyInput.value.trim();
  // 允许清空 Key（使用内置默认 Key）
  if (!key) {
    localStorage.removeItem('testResultAnalyzer_apiKey');
    aiKeyStatus.textContent = '✓ 已清除自定义 Key，将使用内置默认 Key';
    aiKeyStatus.style.color = '#67c23a';
    setTimeout(() => { aiKeyStatus.textContent = ''; }, 3000);
    return;
  }
  localStorage.setItem('testResultAnalyzer_apiKey', key);
  aiKeyStatus.textContent = '✓ API Key 已保存';
  aiKeyStatus.style.color = '#67c23a';
  setTimeout(() => { aiKeyStatus.textContent = ''; }, 3000);
});

startAiBtn.addEventListener('click', () => {
  // 优先使用用户保存的 Key，无则传空字符串（主进程会使用内置默认 Key）
  const apiKey = localStorage.getItem('testResultAnalyzer_apiKey') || '';
  performAiAnalysis(apiKey);
});

regenerateAiBtn.addEventListener('click', () => {
  const apiKey = localStorage.getItem('testResultAnalyzer_apiKey') || '';
  performAiAnalysis(apiKey);
});

// ============================================================
// 文件处理
// ============================================================

/**
 * handleFile — 处理用户选择的文件
 * 流程：
 *  1. 显示加载动画
 *  2. IPC 调用主进程解析 Excel
 *  3. 接收原始数据 + 建议映射
 *  4. 自动应用建议映射并分析渲染
 */
async function handleFile(filePath) {
  showLoading();
  try {
    const result = await window.electronAPI.analyzeExcel(filePath);
    if (result.success) {
      currentData = result.data;
      currentHeaders = result.data.sheets[0]?.headers || [];

      // 自动应用建议映射
      currentMapping = { ...result.data.suggestedMapping };

      showFileInfo(result.data.fileName);

      // 如果有建议映射且包含 status，直接分析渲染
      if (currentMapping.status !== -1) {
        reanalyzeAndRender();
      } else {
        // 没有识别到状态列，强制打开配置面板
        showColumnConfigPanel();
      }
    } else {
      showError(result.error || '分析失败');
    }
  } catch (err) {
    showError(err.message || '未知错误');
  } finally {
    hideLoading();
  }
}

function showFileInfo(name) {
  document.getElementById('uploadSection').style.display = 'none';
  fileInfo.style.display = 'block';
  fileNameEl.textContent = name;
}

// ============================================================
// 列配置面板
// ============================================================

/**
 * showColumnConfigPanel — 展示列映射配置面板
 * 根据 currentHeaders 和 currentMapping 生成下拉选择表单
 */
function showColumnConfigPanel() {
  configPanelOverlay.style.display = 'flex';
  populateConfigPanel(currentMapping);
}

function hideColumnConfigPanel() {
  configPanelOverlay.style.display = 'none';
}

/**
 * populateConfigPanel — 用给定映射填充配置面板表单
 * @param {Object} mapping — 列映射对象
 */
function populateConfigPanel(mapping) {
  configPanelBody.innerHTML = '';

  // 构建下拉选项 HTML
  const headerOptions = currentHeaders.map((h, i) =>
    `<option value="${i}">${escapeHtml(h)}</option>`
  ).join('');

  for (const [key, config] of Object.entries(COLUMN_TYPES)) {
    const selectedIndex = mapping[key] !== undefined ? mapping[key] : -1;
    const requiredMark = config.required ? ' <span style="color:#f56c6c;">*</span>' : '';

    const row = document.createElement('div');
    row.className = 'config-row';
    row.innerHTML = `
      <label class="config-label">${config.label}${requiredMark}</label>
      <select class="config-select" data-col-type="${key}">
        <option value="-1" ${selectedIndex === -1 ? 'selected' : ''}>-- 不映射 --</option>
        ${headerOptions}
      </select>
    `;

    // 设置选中值
    const select = row.querySelector('select');
    if (selectedIndex !== -1) {
      select.value = String(selectedIndex);
    }

    configPanelBody.appendChild(row);
  }

  // 填充轮次列下拉选项
  roundColumnSelect.innerHTML = `<option value="-1">-- 请选择 --</option>${headerOptions}`;
  if (roundConfig.roundColumn !== -1) {
    roundColumnSelect.value = String(roundConfig.roundColumn);
  }
  roundDetectMode.value = roundConfig.detectMode;
  roundColumnRow.style.display = roundConfig.detectMode === 'column' ? 'flex' : 'none';
}

/**
 * readConfigFromPanel — 从配置面板读取当前映射
 * @returns {Object} — 列映射对象
 */
function readConfigFromPanel() {
  const mapping = {};
  const selects = configPanelBody.querySelectorAll('.config-select');
  selects.forEach(sel => {
    const colType = sel.dataset.colType;
    mapping[colType] = parseInt(sel.value, 10);
  });
  return mapping;
}

/**
 * autoDetectMapping — 启发式自动识别列映射
 * @param {Array} headers — 表头数组
 * @returns {Object} — 建议的列映射
 */
function autoDetectMapping(headers) {
  const mapping = {};
  for (const [key, config] of Object.entries(COLUMN_TYPES)) {
    const idx = findColumnIndex(headers, config.icons);
    mapping[key] = idx;
  }
  return mapping;
}

/**
 * findColumnIndex — 在表头中查找匹配列的索引
 */
function findColumnIndex(headers, possibleNames) {
  for (const name of possibleNames) {
    const nameLower = name.toLowerCase().trim();
    const exactIdx = headers.findIndex(h =>
      String(h).toLowerCase().trim() === nameLower
    );
    if (exactIdx !== -1) return exactIdx;
    const containsIdx = headers.findIndex(h => {
      const headerLower = String(h).toLowerCase().trim();
      return headerLower.includes(nameLower) || nameLower.includes(headerLower);
    });
    if (containsIdx !== -1) return containsIdx;
  }
  return -1;
}

// ============================================================
// 模板管理
// ============================================================

const TEMPLATE_STORAGE_KEY = 'testResultAnalyzer_templates';

function getTemplates() {
  try {
    return JSON.parse(localStorage.getItem(TEMPLATE_STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

function saveTemplateToStorage(name, mapping) {
  const templates = getTemplates();
  templates[name] = {
    mapping: { ...mapping },
    createdAt: new Date().toISOString()
  };
  localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
}

function renderTemplateDropdown() {
  const templates = getTemplates();
  const names = Object.keys(templates);

  if (names.length === 0) {
    templateDropdown.innerHTML = '<div class="template-dropdown-empty">暂无保存的模板</div>';
    return;
  }

  templateDropdown.innerHTML = names.map(name => `
    <div class="template-dropdown-item" data-name="${escapeHtml(name)}">
      <span>${escapeHtml(name)}</span>
      <button class="template-delete-btn" data-name="${escapeHtml(name)}" title="删除">🗑️</button>
    </div>
  `).join('');

  // 加载模板点击事件
  templateDropdown.querySelectorAll('.template-dropdown-item').forEach(item => {
    item.addEventListener('click', (e) => {
      if (e.target.classList.contains('template-delete-btn')) return;
      const name = item.dataset.name;
      const templates = getTemplates();
      if (templates[name]) {
        currentMapping = { ...templates[name].mapping };
        templateDropdown.style.display = 'none';
        reanalyzeAndRender();
        showError(`已加载模板 "${name}"`);
      }
    });
  });

  // 删除模板事件
  templateDropdown.querySelectorAll('.template-delete-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const name = btn.dataset.name;
      const templates = getTemplates();
      delete templates[name];
      localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
      renderTemplateDropdown();
    });
  });
}

// ============================================================
// 前端统计分析引擎
// ============================================================

/**
 * reanalyzeAndRender — 使用当前配置重新分析并渲染
 * 入口函数：配置变更、分组切换、计算规则变更时调用
 */
function reanalyzeAndRender() {
  if (!currentData || !currentData.sheets) return;

  const analysis = analyzeData(currentData.sheets, currentMapping, groupByField, calcConfig);
  renderResults(analysis);
}

/**
 * analyzeData — 前端统计分析引擎（核心函数）
 * @param {Array} sheets     — 工作表数组（含 rawData）
 * @param {Object} mapping   — 列映射配置
 * @param {string} groupBy   — 分组字段名
 * @param {Object} calcCfg   — 计算配置
 * @returns {Object}         — 完整的分析结果
 */
function analyzeData(sheets, mapping, groupBy, calcCfg) {
  // 提取各列索引
  const statusIdx      = mapping.status;
  const moduleIdx      = mapping.module;
  const caseNameIdx    = mapping.caseName;
  const failReasonIdx  = mapping.failReason;
  const priorityIdx    = mapping.priority;
  const testerIdx      = mapping.tester;
  const durationIdx    = mapping.duration;
  const dateIdx        = mapping.date;
  const bugIdIdx       = mapping.bugId;
  const versionIdx     = mapping.version;
  const environmentIdx = mapping.environment;
  const devCommentIdx  = mapping.devComment;

  // 轮次列索引
  const roundColIdx = roundConfig.detectMode === 'column' ? roundConfig.roundColumn : -1;

  // 全局统计
  let total = 0, passed = 0, failed = 0, skipped = 0, blocked = 0, unknown = 0;

  // 分组统计映射
  const groups = {};

  // 失败用例列表
  const failures = [];

  // 扩展统计
  const priorityStats = {};
  const testerStats   = {};
  const dateStats     = {};
  const devCommentStats = {};

  // 轮次统计
  const rounds = {};              // { 轮次名: { total, passed, failed, ... } }
  const roundGroupMatrix = {};    // { 轮次名: { 分组值: { total, passed, ... } } }

  // 遍历所有 Sheet 的所有行
  sheets.forEach(sheet => {
    sheet.rawData.forEach((row, idx) => {
      // 提取字段值
      const statusVal   = statusIdx !== -1 ? String(row[statusIdx] || '').trim() : '';
      const moduleVal   = moduleIdx !== -1 ? String(row[moduleIdx] || '').trim() : '未分类';
      const caseNameVal = caseNameIdx !== -1 ? String(row[caseNameIdx] || '').trim() : `用例 ${idx + 1}`;
      const failReasonVal = failReasonIdx !== -1 ? String(row[failReasonIdx] || '').trim() : '';
      const priorityVal = priorityIdx !== -1 ? String(row[priorityIdx] || '').trim() : '';
      const testerVal   = testerIdx !== -1 ? String(row[testerIdx] || '').trim() : '';
      const dateVal     = dateIdx !== -1 ? String(row[dateIdx] || '').trim() : '';
      const bugIdVal    = bugIdIdx !== -1 ? String(row[bugIdIdx] || '').trim() : '';
      const versionVal  = versionIdx !== -1 ? String(row[versionIdx] || '').trim() : '';
      const envVal      = environmentIdx !== -1 ? String(row[environmentIdx] || '').trim() : '';
      const devCommentVal = devCommentIdx !== -1 ? String(row[devCommentIdx] || '').trim() : '';

      // 确定轮次名
      let roundName;
      if (roundConfig.detectMode === 'sheet') {
        roundName = sheet.name;
      } else if (roundConfig.detectMode === 'column' && roundColIdx !== -1) {
        roundName = String(row[roundColIdx] || '').trim() || '未命名轮次';
      } else {
        roundName = '全部';
      }

      // 状态归一化
      const normalizedStatus = normalizeStatus(statusVal);

      // 全局计数
      total++;
      switch (normalizedStatus) {
        case 'passed': passed++; break;
        case 'failed': failed++; break;
        case 'skipped': skipped++; break;
        case 'blocked': blocked++; break;
        default: unknown++; break;
      }

      // 分组键值
      let groupKey;
      switch (groupBy) {
        case 'module':       groupKey = moduleVal; break;
        case 'priority':     groupKey = normalizePriority(priorityVal) || '未设置'; break;
        case 'tester':       groupKey = testerVal || '未设置'; break;
        case 'date':         groupKey = normalizeDate(dateVal) || '未设置'; break;
        case 'version':      groupKey = versionVal || '未设置'; break;
        case 'environment':  groupKey = envVal || '未设置'; break;
        default:             groupKey = moduleVal;
      }

      // 分组统计
      if (!groups[groupKey]) {
        groups[groupKey] = { total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0 };
      }
      groups[groupKey].total++;
      groups[groupKey][normalizedStatus]++;

      // 轮次统计
      if (!rounds[roundName]) {
        rounds[roundName] = { total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0 };
      }
      rounds[roundName].total++;
      rounds[roundName][normalizedStatus]++;

      // 轮次 × 分组 交叉统计
      if (!roundGroupMatrix[roundName]) {
        roundGroupMatrix[roundName] = {};
      }
      if (!roundGroupMatrix[roundName][groupKey]) {
        roundGroupMatrix[roundName][groupKey] = { total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0 };
      }
      roundGroupMatrix[roundName][groupKey].total++;
      roundGroupMatrix[roundName][groupKey][normalizedStatus]++;

      // 收集失败用例
      if (normalizedStatus === 'failed') {
        failures.push({
          caseName: caseNameVal,
          module: moduleVal,
          reason: failReasonVal || '未提供失败原因',
          priority: normalizePriority(priorityVal) || '-',
          tester: testerVal || '-',
          bugId: bugIdVal || '-',
          round: roundName,
          row: idx + 2
        });
      }

      // 优先级统计
      if (priorityVal) {
        const np = normalizePriority(priorityVal);
        if (np) {
          if (!priorityStats[np]) priorityStats[np] = { total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0 };
          priorityStats[np].total++;
          priorityStats[np][normalizedStatus]++;
        }
      }

      // 人员统计
      if (testerVal) {
        if (!testerStats[testerVal]) testerStats[testerVal] = { total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0 };
        testerStats[testerVal].total++;
        testerStats[testerVal][normalizedStatus]++;
      }

      // 日期统计
      if (dateVal) {
        const nd = normalizeDate(dateVal);
        if (nd) {
          if (!dateStats[nd]) dateStats[nd] = { total: 0, passed: 0, failed: 0 };
          dateStats[nd].total++;
          if (normalizedStatus === 'passed') dateStats[nd].passed++;
          if (normalizedStatus === 'failed') dateStats[nd].failed++;
        }
      }

      // 研发解决意见统计（AI 分析用）
      if (devCommentVal) {
        if (!devCommentStats[devCommentVal]) {
          devCommentStats[devCommentVal] = { total: 0, passed: 0, failed: 0, skipped: 0, blocked: 0 };
        }
        devCommentStats[devCommentVal].total++;
        devCommentStats[devCommentVal][normalizedStatus]++;
      }
    });
  });

  // 计算全局通过率
  const denominator = total
    - (calcCfg.includeSkipped ? 0 : skipped)
    - (calcCfg.includeBlocked ? 0 : blocked);
  const passRate = denominator > 0 ? ((passed / denominator) * 100).toFixed(2) : 0;

  // 计算各分组通过率
  const groupList = Object.entries(groups).map(([key, stat]) => {
    const denom = stat.total
      - (calcCfg.includeSkipped ? 0 : stat.skipped)
      - (calcCfg.includeBlocked ? 0 : stat.blocked);
    const rate = denom > 0 ? ((stat.passed / denom) * 100).toFixed(2) : 0;
    return { key, ...stat, passRate: rate };
  });
  groupList.sort((a, b) => b.total - a.total);

  // 计算各轮次通过率
  const roundList = Object.entries(rounds).map(([key, stat]) => {
    const denom = stat.total
      - (calcCfg.includeSkipped ? 0 : stat.skipped)
      - (calcCfg.includeBlocked ? 0 : stat.blocked);
    const rate = denom > 0 ? ((stat.passed / denom) * 100).toFixed(2) : 0;
    return { key, ...stat, passRate: rate };
  });

  // 计算轮次 × 分组 交叉矩阵的通过率
  Object.keys(roundGroupMatrix).forEach(roundName => {
    Object.keys(roundGroupMatrix[roundName]).forEach(groupKey => {
      const stat = roundGroupMatrix[roundName][groupKey];
      const denom = stat.total
        - (calcCfg.includeSkipped ? 0 : stat.skipped)
        - (calcCfg.includeBlocked ? 0 : stat.blocked);
      stat.passRate = denom > 0 ? ((stat.passed / denom) * 100).toFixed(2) : 0;
    });
  });

  // 判断是否为多轮次（轮次数 > 1）
  const isMultiRound = Object.keys(rounds).length > 1;

  return {
    summary: { total, passed, failed, skipped, blocked, unknown, passRate },
    groups: groupList,
    failures: failures.slice(0, 50),
    priorityStats,
    testerStats,
    dateStats,
    rounds: roundList,
    roundGroupMatrix,
    isMultiRound,
    devCommentStats
  };
}

/**
 * normalizeStatus — 将原始状态字符串归一化为标准状态码
 */
function normalizeStatus(status) {
  const s = String(status).toLowerCase().trim();
  if (['pass','passed','成功','通过','ok','yes','true','1','√','✓'].includes(s)) return 'passed';
  if (['fail','failed','失败','不通过','error','no','false','0','×','✗'].includes(s)) return 'failed';
  if (['skip','skipped','跳过','忽略','pending','n/a'].includes(s)) return 'skipped';
  if (['block','blocked','阻塞','挂起','hold'].includes(s)) return 'blocked';
  return 'unknown';
}

/**
 * normalizePriority — 将原始优先级字符串归一化为 P0~P3
 */
function normalizePriority(priority) {
  const p = String(priority).toLowerCase().trim();
  if (['p0','高','高优先级','urgent','critical','最高','严重'].includes(p)) return 'P0';
  if (['p1','中','medium','中优先级','一般'].includes(p)) return 'P1';
  if (['p2','低','low','低优先级','轻微'].includes(p)) return 'P2';
  if (['p3','最低','minor','trivial'].includes(p)) return 'P3';
  // 尝试从字符串中提取 P数字 模式
  const match = p.match(/p(\d)/);
  if (match) return `P${match[1]}`;
  return priority ? String(priority).trim() : '';
}

/**
 * normalizeDate — 将各种日期格式归一化为 YYYY-MM-DD
 */
function normalizeDate(dateStr) {
  if (!dateStr) return '';
  const s = String(dateStr).trim();
  // 匹配 YYYY-MM-DD 或 YYYY/MM/DD
  const match = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})/);
  if (match) {
    return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  }
  // 尝试解析 Date 对象
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
  }
  return s;
}

// ============================================================
// 结果渲染
// ============================================================

/**
 * renderResults — 根据分析结果渲染完整页面
 */
function renderResults(analysis) {
  results.style.display = 'block';
  toolbar.style.display = 'flex';

  const s = analysis.summary;

  // 1. 概览数字
  document.getElementById('totalCases').textContent   = s.total;
  document.getElementById('passedCases').textContent  = s.passed;
  document.getElementById('failedCases').textContent  = s.failed;
  document.getElementById('skippedCases').textContent = s.skipped;
  document.getElementById('blockedCases').textContent = s.blocked;
  document.getElementById('passRate').textContent     = s.passRate + '%';

  // 2. 图表
  renderPieChart(s);
  renderBarChart(analysis.groups);

  // 3. 扩展图表（如果有对应列映射）
  const hasPriority = currentMapping.priority !== -1;
  const hasTester   = currentMapping.tester !== -1;
  const hasDate     = currentMapping.date !== -1;

  const extraCharts = document.getElementById('extraCharts');
  if (hasPriority || hasTester || hasDate) {
    extraCharts.style.display = 'grid';
    if (hasPriority) renderPriorityChart(analysis.priorityStats);
    if (hasTester)   renderTesterChart(analysis.testerStats);
    if (hasDate)     renderTrendChart(analysis.dateStats);
  } else {
    extraCharts.style.display = 'none';
  }

  // 4. 分组表格
  renderGroupTable(analysis.groups);

  // 5. 失败用例
  renderFailureTable(analysis.failures);

  // 6. 详细数据表格
  renderDetailTable();

  // 7. 轮次对比（多轮次时显示）
  if (analysis.isMultiRound) {
    renderRoundComparison(analysis);
  } else {
    document.getElementById('roundComparisonSection').style.display = 'none';
  }

  // 8. 工作表预览
  renderSheetTabs(currentData.sheets);
}

// ---------- 饼图 ----------
function renderPieChart(summary) {
  const ctx = document.getElementById('resultPieChart').getContext('2d');
  if (pieChart) pieChart.destroy();

  pieChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['通过', '失败', '跳过', '阻塞', '未知'],
      datasets: [{
        data: [summary.passed, summary.failed, summary.skipped, summary.blocked, summary.unknown],
        backgroundColor: ['#67c23a', '#f56c6c', '#e6a23c', '#909399', '#c0c4cc'],
        borderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'bottom', labels: { padding: 16, font: { size: 12 } } }
      },
      cutout: '60%'
    }
  });
}

// ---------- 柱状图（分组通过率） ----------
function renderBarChart(groups) {
  const ctx = document.getElementById('moduleBarChart').getContext('2d');
  if (barChart) barChart.destroy();

  const groupByLabel = GROUP_BY_OPTIONS[groupByField]?.label || '分组';
  document.getElementById('barChartTitle').textContent = `${groupByLabel}通过率`;

  const labels = groups.map(g => g.key);
  const rates = groups.map(g => parseFloat(g.passRate));
  const displayCount = Math.min(labels.length, 8);

  barChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels.slice(0, displayCount),
      datasets: [{
        label: '通过率 (%)',
        data: rates.slice(0, displayCount),
        backgroundColor: rates.slice(0, displayCount).map(r => r >= 90 ? '#67c23a' : r >= 70 ? '#e6a23c' : '#f56c6c'),
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { beginAtZero: true, max: 100, ticks: { callback: v => v + '%' } }
      },
      plugins: { legend: { display: false } }
    }
  });
}

// ---------- 优先级分布图 ----------
function renderPriorityChart(stats) {
  const ctx = document.getElementById('priorityChart').getContext('2d');
  if (priorityChart) priorityChart.destroy();

  const labels = Object.keys(stats).sort();
  const passed = labels.map(k => stats[k].passed);
  const failed = labels.map(k => stats[k].failed);

  priorityChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        { label: '通过', data: passed, backgroundColor: '#67c23a', borderRadius: 4 },
        { label: '失败', data: failed, backgroundColor: '#f56c6c', borderRadius: 4 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'bottom' } }
    }
  });
}

// ---------- 测试人员工作量图 ----------
function renderTesterChart(stats) {
  const ctx = document.getElementById('testerChart').getContext('2d');
  if (testerChart) testerChart.destroy();

  const sorted = Object.entries(stats).sort((a, b) => b[1].total - a[1].total).slice(0, 8);
  const labels = sorted.map(([k]) => k);
  const totals = sorted.map(([, v]) => v.total);

  testerChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: '用例数',
        data: totals,
        backgroundColor: '#409eff',
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } }
    }
  });
}

// ---------- 日期趋势图 ----------
function renderTrendChart(stats) {
  const ctx = document.getElementById('trendChart').getContext('2d');
  if (trendChart) trendChart.destroy();

  const sortedDates = Object.keys(stats).sort();
  const totals = sortedDates.map(d => stats[d].total);
  const passed = sortedDates.map(d => stats[d].passed);

  trendChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: sortedDates,
      datasets: [
        { label: '总用例', data: totals, borderColor: '#409eff', backgroundColor: 'rgba(64,158,255,0.1)', fill: true, tension: 0.3 },
        { label: '通过',   data: passed,  borderColor: '#67c23a', backgroundColor: 'rgba(103,194,58,0.1)',  fill: true, tension: 0.3 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'bottom' } },
      scales: { y: { beginAtZero: true } }
    }
  });
}

// ---------- 分组统计表格 ----------
function renderGroupTable(groups) {
  const groupByLabel = GROUP_BY_OPTIONS[groupByField]?.label || '分组';
  document.getElementById('groupTableTitle').textContent = `${groupByLabel}测试详情`;

  const tbody = document.getElementById('groupTableBody');
  tbody.innerHTML = '';

  groups.forEach(g => {
    const rateClass = parseFloat(g.passRate) >= 90 ? 'tag-passed' : parseFloat(g.passRate) >= 70 ? 'tag-skipped' : 'tag-failed';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>${escapeHtml(g.key)}</strong></td>
      <td>${g.total}</td>
      <td><span class="tag tag-passed">${g.passed}</span></td>
      <td><span class="tag tag-failed">${g.failed}</span></td>
      <td><span class="tag tag-skipped">${g.skipped}</span></td>
      <td><span class="tag tag-blocked">${g.blocked}</span></td>
      <td><span class="tag ${rateClass}">${g.passRate}%</span></td>
    `;
    tbody.appendChild(tr);
  });
}

// ---------- 失败用例表格 ----------
function renderFailureTable(failures) {
  const section = document.getElementById('failureSection');
  const tbody = document.getElementById('failureTableBody');
  const theadRow = document.getElementById('failureTableHeadRow');
  tbody.innerHTML = '';

  if (failures.length === 0) {
    section.style.display = 'none';
    return;
  }
  section.style.display = 'block';

  // 动态表头：根据是否有对应列映射显示/隐藏列
  const hasPriority = currentMapping.priority !== -1;
  const hasTester   = currentMapping.tester !== -1;
  const hasBugId    = currentMapping.bugId !== -1;

  theadRow.innerHTML = `
    <th>序号</th>
    <th>用例名称</th>
    ${hasPriority ? '<th>优先级</th>' : ''}
    <th>所属模块</th>
    ${hasTester ? '<th>测试人员</th>' : ''}
    ${hasBugId ? '<th>Bug编号</th>' : ''}
    <th>失败原因</th>
  `;

  failures.forEach((f, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${i + 1}</td>
      <td>${escapeHtml(f.caseName)}</td>
      ${hasPriority ? `<td>${escapeHtml(f.priority)}</td>` : ''}
      <td>${escapeHtml(f.module)}</td>
      ${hasTester ? `<td>${escapeHtml(f.tester)}</td>` : ''}
      ${hasBugId ? `<td>${escapeHtml(f.bugId)}</td>` : ''}
      <td>${escapeHtml(f.reason)}</td>
    `;
    tbody.appendChild(tr);
  });
}

// ---------- 详细数据表格 ----------
function renderDetailTable() {
  const thead = document.getElementById('detailTableHead');
  const tbody = document.getElementById('detailTableBody');
  thead.innerHTML = '';
  tbody.innerHTML = '';

  if (!currentData || !currentData.sheets.length) return;

  // 只展示第一个 Sheet 的数据（避免跨 Sheet 列名不一致的问题）
  const sheet = currentData.sheets[0];

  // 表头
  const trHead = document.createElement('tr');
  sheet.headers.forEach(h => {
    const th = document.createElement('th');
    th.textContent = h !== undefined ? h : '';
    trHead.appendChild(th);
  });
  thead.appendChild(trHead);

  // 数据（最多展示 50 行，避免页面卡死）
  const maxRows = Math.min(sheet.rawData.length, 50);
  for (let i = 0; i < maxRows; i++) {
    const row = sheet.rawData[i];
    const tr = document.createElement('tr');
    sheet.headers.forEach((_, colIdx) => {
      const td = document.createElement('td');
      const val = row[colIdx];
      td.textContent = val !== undefined ? val : '';
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  }

  // 如果有更多数据，显示提示
  if (sheet.rawData.length > maxRows) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = sheet.headers.length;
    td.textContent = `... 还有 ${sheet.rawData.length - maxRows} 行数据未显示 ...`;
    td.style.textAlign = 'center';
    td.style.color = '#909399';
    td.style.padding = '16px';
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
}

// ---------- 工作表 Tab 切换 ----------
function renderSheetTabs(sheets) {
  const tabsContainer = document.getElementById('sheetTabs');
  tabsContainer.innerHTML = '';

  sheets.forEach((sheet, index) => {
    const btn = document.createElement('button');
    btn.className = 'tab-btn' + (index === 0 ? ' active' : '');
    btn.textContent = `${sheet.name} (${sheet.rowCount}行)`;
    btn.addEventListener('click', () => {
      tabsContainer.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderSheetPreview(sheet);
    });
    tabsContainer.appendChild(btn);
  });

  if (sheets.length > 0) {
    renderSheetPreview(sheets[0]);
  }
}

function renderSheetPreview(sheet) {
  const thead = document.getElementById('previewHead');
  const tbody = document.getElementById('previewBody');
  thead.innerHTML = '';
  tbody.innerHTML = '';

  const trHead = document.createElement('tr');
  sheet.headers.forEach(h => {
    const th = document.createElement('th');
    th.textContent = h !== undefined ? h : '';
    trHead.appendChild(th);
  });
  thead.appendChild(trHead);

  sheet.preview.forEach(row => {
    const tr = document.createElement('tr');
    sheet.headers.forEach((_, i) => {
      const td = document.createElement('td');
      const val = row[i];
      td.textContent = val !== undefined ? val : '';
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

// ============================================================
// 轮次对比渲染
// ============================================================

let roundTrendChart = null;
let roundDefectChart = null;

/**
 * renderRoundComparison — 渲染轮次对比分析区域
 */
function renderRoundComparison(analysis) {
  const section = document.getElementById('roundComparisonSection');
  section.style.display = 'block';

  renderRoundOverview(analysis.rounds);
  renderRoundTrendChart(analysis.rounds);
  renderRoundDefectChart(analysis.rounds);
  renderRoundCompareTable(analysis.roundGroupMatrix, analysis.rounds);
}

/**
 * renderRoundOverview — 渲染各轮次概览卡片
 */
function renderRoundOverview(rounds) {
  const container = document.getElementById('roundOverviewGrid');
  container.innerHTML = '';

  rounds.forEach(r => {
    const rateClass = parseFloat(r.passRate) >= 90 ? 'tag-passed' : parseFloat(r.passRate) >= 70 ? 'tag-skipped' : 'tag-failed';
    const card = document.createElement('div');
    card.className = 'round-card';
    card.innerHTML = `
      <div class="round-card-title">${escapeHtml(r.key)}</div>
      <div class="round-card-stats">
        <div class="round-stat">
          <div class="round-stat-value">${r.total}</div>
          <div class="round-stat-label">用例数</div>
        </div>
        <div class="round-stat">
          <div class="round-stat-value" style="color:#67c23a;">${r.passed}</div>
          <div class="round-stat-label">通过</div>
        </div>
        <div class="round-stat">
          <div class="round-stat-value" style="color:#f56c6c;">${r.failed}</div>
          <div class="round-stat-label">失败</div>
        </div>
        <div class="round-stat">
          <div class="round-stat-value ${rateClass === 'tag-passed' ? 'text-green' : rateClass === 'tag-skipped' ? 'text-orange' : 'text-red'}">${r.passRate}%</div>
          <div class="round-stat-label">通过率</div>
        </div>
      </div>
    `;
    container.appendChild(card);
  });
}

/**
 * renderRoundTrendChart — 各轮次通过率趋势图
 */
function renderRoundTrendChart(rounds) {
  const ctx = document.getElementById('roundTrendChart').getContext('2d');
  if (roundTrendChart) roundTrendChart.destroy();

  const labels = rounds.map(r => r.key);
  const rates = rounds.map(r => parseFloat(r.passRate));

  roundTrendChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: '通过率 (%)',
        data: rates,
        borderColor: '#409eff',
        backgroundColor: 'rgba(64, 158, 255, 0.1)',
        fill: true,
        tension: 0.3,
        pointRadius: 5,
        pointBackgroundColor: rates.map(r => r >= 90 ? '#67c23a' : r >= 70 ? '#e6a23c' : '#f56c6c'),
        pointBorderColor: '#fff',
        pointBorderWidth: 2
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { beginAtZero: true, max: 100, ticks: { callback: v => v + '%' } }
      },
      plugins: {
        legend: { display: false }
      }
    }
  });
}

/**
 * renderRoundDefectChart — 缺陷收敛趋势图（各轮次失败数变化）
 */
function renderRoundDefectChart(rounds) {
  const ctx = document.getElementById('roundDefectChart').getContext('2d');
  if (roundDefectChart) roundDefectChart.destroy();

  const labels = rounds.map(r => r.key);
  const failedCounts = rounds.map(r => r.failed);

  roundDefectChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: '失败用例数',
        data: failedCounts,
        backgroundColor: failedCounts.map((_, i) => i === failedCounts.length - 1 ? '#f56c6c' : 'rgba(245, 108, 108, 0.6)'),
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false }
      },
      scales: {
        y: { beginAtZero: true }
      }
    }
  });
}

/**
 * renderRoundCompareTable — 轮次对比表格
 * 行 = 分组值，列 = 各轮次
 */
function renderRoundCompareTable(roundGroupMatrix, rounds) {
  const groupByLabel = GROUP_BY_OPTIONS[groupByField]?.label || '分组';
  document.getElementById('roundCompareTableTitle').textContent = `${groupByLabel} × 轮次 对比`;

  const thead = document.getElementById('roundCompareTableHead');
  const tbody = document.getElementById('roundCompareTableBody');
  thead.innerHTML = '';
  tbody.innerHTML = '';

  const roundNames = rounds.map(r => r.key);

  // 收集所有分组值（去重）
  const allGroups = new Set();
  roundNames.forEach(rn => {
    Object.keys(roundGroupMatrix[rn] || {}).forEach(gk => allGroups.add(gk));
  });
  const groupList = [...allGroups].sort();

  // 表头
  const trHead = document.createElement('tr');
  trHead.innerHTML = `
    <th>${groupByLabel}</th>
    ${roundNames.map(rn => `<th>${escapeHtml(rn)}</th>`).join('')}
  `;
  thead.appendChild(trHead);

  // 数据行
  groupList.forEach(groupKey => {
    const tr = document.createElement('tr');
    let cells = `<td><strong>${escapeHtml(groupKey)}</strong></td>`;

    roundNames.forEach(rn => {
      const stat = roundGroupMatrix[rn]?.[groupKey];
      if (stat) {
        const rateClass = parseFloat(stat.passRate) >= 90 ? 'tag-passed' : parseFloat(stat.passRate) >= 70 ? 'tag-skipped' : 'tag-failed';
        cells += `<td>
          <div>${stat.total} 用例</div>
          <div style="font-size:12px; color:#909399;">通过 ${stat.passed} / 失败 ${stat.failed}</div>
          <span class="tag ${rateClass}">${stat.passRate}%</span>
        </td>`;
      } else {
        cells += '<td><span style="color:#c0c4cc;">—</span></td>';
      }
    });

    tr.innerHTML = cells;
    tbody.appendChild(tr);
  });
}

// ============================================================
// 工具函数
// ============================================================

function showLoading() {
  loading.style.display = 'flex';
}

function hideLoading() {
  loading.style.display = 'none';
}

function showError(msg) {
  errorMessage.textContent = msg;
  errorToast.style.display = 'flex';
  setTimeout(hideError, 5000);
}

function hideError() {
  errorToast.style.display = 'none';
}

function escapeHtml(text) {
  if (typeof text !== 'string') return text;
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

// ============================================================
// AI 分析面板
// ============================================================

/**
 * showAiPanel — 展示 AI 分析面板
 * 自动检测本地是否已保存 API Key，决定显示配置区还是报告区
 */
function showAiPanel() {
  aiPanelOverlay.style.display = 'flex';

  const savedKey = localStorage.getItem('testResultAnalyzer_apiKey');
  aiApiKeyInput.value = savedKey || '';
  // 有内置默认 Key，配置区默认收起；用户可展开填入自己的 Key
  aiConfigSection.style.display = 'none';
  aiReportSection.style.display = 'none';
  aiLoading.style.display = 'none';
  aiKeyStatus.textContent = '';
}

/**
 * hideAiPanel — 隐藏 AI 分析面板
 */
function hideAiPanel() {
  aiPanelOverlay.style.display = 'none';
}

/**
 * performAiAnalysis — 执行 AI 智能分析
 * @param {string} apiKey — Claude API Key
 *
 * 流程：
 *  1. 收集当前分析结果数据
 *  2. 显示加载状态
 *  3. IPC 调用主进程请求 AI 分析
 *  4. 渲染 AI 报告（Markdown → HTML）
 */
async function performAiAnalysis(apiKey) {
  aiConfigSection.style.display = 'none';
  aiReportSection.style.display = 'none';
  aiLoading.style.display = 'flex';
  aiKeyStatus.textContent = '';

  try {
    const analysis = analyzeData(currentData.sheets, currentMapping, groupByField, calcConfig);

    const dataForAI = {
      summary: analysis.summary,
      groups: analysis.groups,
      failures: analysis.failures,
      rounds: analysis.rounds,
      devCommentStats: analysis.devCommentStats,
      roundGroupMatrix: analysis.roundGroupMatrix
    };

    const result = await window.electronAPI.analyzeWithAI(apiKey, dataForAI);

    aiLoading.style.display = 'none';

    if (result.success) {
      aiReportSection.style.display = 'block';
      aiReportContent.innerHTML = renderMarkdown(result.report);
    } else {
      aiConfigSection.style.display = 'block';
      aiKeyStatus.textContent = '⚠️ ' + (result.error || '分析失败');
      aiKeyStatus.style.color = '#f56c6c';
    }
  } catch (err) {
    aiLoading.style.display = 'none';
    aiConfigSection.style.display = 'block';
    aiKeyStatus.textContent = '⚠️ 网络错误：' + (err.message || '未知错误');
    aiKeyStatus.style.color = '#f56c6c';
  }
}

/**
 * renderMarkdown — 将简单 Markdown 文本渲染为 HTML
 * 支持：标题、加粗、斜体、列表、代码块、引用、分隔线
 * @param {string} text — Markdown 原文
 * @returns {string} — HTML 字符串
 */
function renderMarkdown(text) {
  if (!text) return '';

  let html = escapeHtml(text);

  // 代码块 ```...```
  html = html.replace(/```([\s\S]*?)```/g, '<pre><code>$1</code></pre>');

  // 行内代码 `...`
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');

  // 标题 ### ## #
  html = html.replace(/^#### (.*$)/gim, '<h4>$1</h4>');
  html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');
  html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
  html = html.replace(/^# (.*$)/gim, '<h1>$1</h1>');

  // 加粗 **text**
  html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');

  // 斜体 *text*
  html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');

  // 引用 > text
  html = html.replace(/^\> (.*$)/gim, '<blockquote>$1</blockquote>');

  // 无序列表 - text 或 * text
  html = html.replace(/^\- (.*$)/gim, '<ul><li>$1</li></ul>');

  // 有序列表 1. text
  html = html.replace(/^\d+\. (.*$)/gim, '<ol><li>$1</li></ol>');

  // 分隔线 --- 或 ***
  html = html.replace(/^(---|\*\*\*)$/gim, '<hr>');

  // 链接 [text](url)
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank">$1</a>');

  // 段落：将连续的空行分隔的文本包裹在 <p> 中
  const paragraphs = html.split(/\n\n+/);
  html = paragraphs.map(p => {
    const trimmed = p.trim();
    if (!trimmed) return '';
    // 如果已经是块级元素则不再包裹
    if (trimmed.startsWith('<h') || trimmed.startsWith('<ul') || trimmed.startsWith('<ol') ||
        trimmed.startsWith('<blockquote') || trimmed.startsWith('<pre') || trimmed.startsWith('<hr')) {
      return trimmed;
    }
    // 将换行转为 <br>
    return '<p>' + trimmed.replace(/\n/g, '<br>') + '</p>';
  }).join('\n');

  // 合并相邻的 <ul><li>...</li></ul> 为一个 <ul>
  html = html.replace(/<\/ul>\s*<ul>/g, '');
  html = html.replace(/<\/ol>\s*<ol>/g, '');

  return html;
}
