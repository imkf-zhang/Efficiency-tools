const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');

// ============================================================
// 生成多轮次示例测试数据
// ============================================================
// 模拟一个 Excel 文件包含多轮系统测试数据：
// - Sheet "系统测试B1"：第一轮，失败率较高
// - Sheet "系统测试B2"：第二轮，部分问题修复
// - Sheet "系统测试B3"：第三轮，基本收敛
// - Sheet "回归测试"：回归验证

const headers = ['用例名称', '模块', '状态', '失败原因', '优先级', '测试人员', '测试日期', '版本号'];

const modules = ['用户管理', '订单系统', '支付模块', '消息通知', '数据统计'];
const testers = ['张三', '李四', '王五', '赵六'];
const failReasons = [
  '接口超时',
  '数据断言失败',
  '页面元素未找到',
  '数据库连接异常',
  '权限验证失败',
  '缓存未刷新',
  '第三方服务异常'
];
const priorities = ['P0', 'P1', 'P2', 'P3'];

function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/**
 * generateRoundData — 生成某一轮次的测试数据
 * @param {string} roundName — 轮次名称
 * @param {number} count — 用例数量
 * @param {number} passRate — 目标通过率 (0~1)
 * @param {string} version — 版本号
 * @param {string} datePrefix — 日期前缀 (YYYY-MM)
 */
function generateRoundData(roundName, count, passRate, version, datePrefix) {
  const rows = [];

  for (let i = 0; i < count; i++) {
    const mod = modules[i % modules.length];
    const priority = randomItem(priorities);

    // 根据目标通过率生成状态
    // 加上一些随机性，使数据更真实
    const rand = Math.random();
    let status;
    if (rand < passRate) {
      status = '通过';
    } else if (rand < passRate + 0.05) {
      status = '跳过';
    } else if (rand < passRate + 0.08) {
      status = '阻塞';
    } else {
      status = '失败';
    }

    const day = String(Math.floor(Math.random() * 28) + 1).padStart(2, '0');
    const hour = String(Math.floor(Math.random() * 8) + 9).padStart(2, '0');

    rows.push([
      `${roundName}-TC-${String(i + 1).padStart(3, '0')} ${mod}功能测试`,
      mod,
      status,
      status === '失败' ? randomItem(failReasons) : '',
      priority,
      testers[i % testers.length],
      `${datePrefix}-${day} ${hour}:30`,
      version
    ]);
  }

  return rows;
}

// 各轮次配置：名称、用例数、目标通过率、版本号、日期
const rounds = [
  { name: '系统测试B1', count: 100, passRate: 0.72, version: 'v2.1.0', date: '2025-01' },
  { name: '系统测试B2', count: 100, passRate: 0.82, version: 'v2.1.1', date: '2025-02' },
  { name: '系统测试B3', count: 100, passRate: 0.91, version: 'v2.1.2', date: '2025-03' },
  { name: '回归测试',   count: 100, passRate: 0.96, version: 'v2.1.3', date: '2025-04' }
];

const wb = XLSX.utils.book_new();

rounds.forEach(round => {
  const rows = generateRoundData(round.name, round.count, round.passRate, round.version, round.date);
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  XLSX.utils.book_append_sheet(wb, ws, round.name);
});

const outPath = path.join(__dirname, 'sample-test-results.xlsx');
XLSX.writeFile(wb, outPath);
console.log('示例文件已生成:', outPath);
console.log('包含 4 个轮次（Sheet）：', rounds.map(r => r.name).join(', '));
