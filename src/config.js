/**
 * 全局配置中心
 * 集中管理端口、路径、SSE 参数、云端模型端点与超时。
 * 所有模块应从这里读取配置，避免硬编码散落各处。
 */
'use strict';
const path = require('path');

const ROOT = path.join(__dirname, '..');

module.exports = {
  /** HTTP 服务端口 */
  port: process.env.PORT || 3535,

  /** 目录路径 */
  root: ROOT,
  publicDir: path.join(ROOT, 'public'),
  modelsDir: path.join(ROOT, 'models'),
  dataDir: path.join(ROOT, 'data'),
  dbPath: path.join(ROOT, 'data', 'stzb.db'),
  historyFile: path.join(ROOT, 'data', 'ocr-history.json'),

  /** 识别后台（SSE） */
  realtime: {
    maxHistory: 200, // 历史记录最大条数
  },

  /** 云端大模型端点 */
  cloud: {
    endpoints: {
      qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
      deepseek: 'https://api.deepseek.com/v1/chat/completions',
    },
    // 图片识别超时（毫秒）
    imageTimeoutMs: 120000,
    // 文本整理超时（毫秒）
    parseTimeoutMs: 60000,
  },

  /** 本地 OCR 识别参数（PP-OCRv4） */
  ocr: {
    maxSideLength: 2400,
    minimumAreaThreshold: 10,
    minimumConfidence: 0.3,
    rotateVerticalCrops: true,
    maxCropSourceSideLength: 3000,
  },

  /** JSON 请求体大小上限（base64 图片） */
  jsonLimit: '30mb',
};
