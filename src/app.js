/**
 * Express 应用装配
 * 只负责：中间件、静态资源、路由挂载、错误处理
 * 启动监听由 src/server.js 完成（职责分离）
 */
'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');

const config = require('./config');
const routes = require('./routes');
const errorHandler = require('./middleware/error-handler');

const app = express();

// 允许接收 base64 图片（最大 30MB）
app.use(express.json({ limit: config.jsonLimit }));

// ===== 业务路由（统一在 routes/index.js 注册）=====
app.use(routes);

// ===== 状态检查 =====
app.get('/api/status', (req, res) => {
  res.json({
    ok: true,
    version: 2,
    qwen: true,
    paddle: fs.existsSync(path.join(config.modelsDir, 'ch_PP-OCRv4_det_infer.onnx')),
    tesseract: fs.existsSync(path.join(config.root, 'node_modules', 'tesseract.js', 'dist', 'tesseract.min.js'))
  });
});

// ===== 静态资源 =====
app.use(express.static(config.publicDir));

// tesseract.js 的 worker / core 文件（兼容旧前端，新方案不再依赖）
app.use('/tesseract', express.static(path.join(config.root, 'node_modules', 'tesseract.js', 'dist')));
app.use('/tesseract-core', express.static(path.join(config.root, 'node_modules', 'tesseract.js-core')));
app.use('/lang', express.static(path.join(config.root, 'node_modules', '@tesseract.js-data', 'chi_sim', '4.0.0_best_int')));

// 首页
app.get('/', (req, res) => res.sendFile(path.join(config.publicDir, 'index.html')));

// ===== 统一错误处理 =====
app.use(errorHandler);

module.exports = app;
