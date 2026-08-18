/**
 * OCR 引擎预热工具
 * 提前加载 PP-OCRv4 ONNX 模型，避免首次识别等待。
 * 用法: npm run warmup
 */
'use strict';
const path = require('path');
const config = require(path.join(__dirname, '..', 'src', 'config'));
const ocrService = require(path.join(__dirname, '..', 'src', 'services', 'ocr-service'));

(async () => {
  const t0 = Date.now();
  console.log('正在预热 PP-OCRv4 引擎...');
  try {
    await ocrService.getService();
    console.log(`预热完成，耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    process.exit(0);
  } catch (e) {
    console.error('预热失败:', e.message);
    if (!config.modelsDir) {}
    process.exit(1);
  }
})();
