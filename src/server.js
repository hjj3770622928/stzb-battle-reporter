/**
 * 服务入口：启动 HTTP 服务
 * 启动方式: npm start 或 node src/server.js
 */
'use strict';

const config = require('./config');
const app = require('./app');

app.listen(config.port, () => {
  console.log('========================================');
  console.log('  率土之滨战报小工具 已启动');
  console.log(`  请打开浏览器访问: http://localhost:${config.port}`);
  console.log('  本地 OCR: onnxruntime-node + PP-OCRv4');
  console.log('  数据存储: SQLite (data/stzb.db)');
  console.log('========================================');
});
