/**
 * ============================================================
 *  Electron 预加载脚本 (preload.js)
 * ============================================================
 *
 *  作用：
 *  预加载脚本在渲染进程（前端页面）加载之前执行，运行在具有
 *  Node.js 和 Electron API 访问权限的上下文中。它通过
 *  contextBridge 模块，有选择地将主进程的能力安全地暴露给前端。
 *
 *  为什么需要 preload.js？
 *  1. 安全隔离：开启 contextIsolation 后，前端页面无法直接访问
 *     Node.js API（如 fs、path）或 Electron 内部模块。
 *  2. 权限最小化：只暴露前端真正需要的 API，而非全部 Node 能力。
 *  3. 类型安全：前端通过 window.electronAPI 调用，避免直接操作 IPC。
 *
 *  暴露的 API：
 *  - window.electronAPI.selectFile()    → 弹出文件选择对话框
 *  - window.electronAPI.analyzeExcel(path) → 读取并分析 Excel 文件
 * ============================================================
 */

// contextBridge：安全地在隔离上下文之间建立桥梁
// ipcRenderer：渲染进程用于向主进程发送/接收 IPC 消息的模块
const { contextBridge, ipcRenderer } = require('electron');

// ============================================================
// 通过 contextBridge 将白名单 API 暴露给前端全局对象 window
// ============================================================
contextBridge.exposeInMainWorld('electronAPI', {

  /**
   * selectFile — 触发系统文件选择对话框
   * @returns {Promise<string|null>} 用户选择的文件路径，取消时返回 null
   *
   * 调用链：
   *   前端调用 window.electronAPI.selectFile()
   *   → ipcRenderer.invoke('select-file')        // 发送 IPC 消息到主进程
   *   → ipcMain.handle('select-file', ...)       // 主进程处理，弹出 dialog
   *   → 返回文件路径
   */
  selectFile: () => ipcRenderer.invoke('select-file'),

  /**
   * analyzeExcel — 读取并分析指定路径的 Excel 文件
   * @param {string} filePath — 文件的绝对路径
   * @returns {Promise<Object>} 分析结果对象 { success, data } 或 { success, error }
   *
   * 调用链：
   *   前端调用 window.electronAPI.analyzeExcel(path)
   *   → ipcRenderer.invoke('analyze-excel', path)
   *   → ipcMain.handle('analyze-excel', ...)     // 主进程读取并解析 Excel
   *   → 返回统计结果
   */
  analyzeExcel: (filePath) => ipcRenderer.invoke('analyze-excel', filePath),

  /**
   * analyzeWithAI — 调用 Claude API 对测试数据进行智能分析
   * @param {string} apiKey — Claude API Key
   * @param {Object} analysisData — 前端分析后的完整数据
   * @returns {Promise<Object>} { success: true, report: string } 或 { success: false, error: string }
   *
   * 调用链：
   *   前端调用 window.electronAPI.analyzeWithAI(key, data)
   *   → ipcRenderer.invoke('analyze-with-ai', key, data)
   *   → ipcMain.handle('analyze-with-ai', ...)   // 主进程调用 Claude API
   *   → 返回 AI 分析报告
   */
  analyzeWithAI: (apiKey, analysisData) => ipcRenderer.invoke('analyze-with-ai', apiKey, analysisData)
});
