/**
 * 本地 OCR 路由（onnxruntime-node + PP-OCRv4）
 * /api/ocr/local（识别）、/api/ocr/local/warmup（预热）
 */
'use strict';
const express = require('express');
const ocrService = require('../services/ocr-service');

const router = express.Router();

/**
 * 本地识别
 * body: { imageBase64: "data:image/...;base64,..." 或纯 base64, noCache?: boolean }
 */
router.post('/local', async (req, res, next) => {
  try {
    const { imageBase64, noCache } = req.body || {};
    if (!imageBase64) return res.status(400).json({ error: '缺少图片数据 imageBase64' });
    const b64 = String(imageBase64).replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(b64, 'base64');
    if (!buffer.length) return res.status(400).json({ error: '图片数据为空' });

    const t0 = Date.now();
    const result = await ocrService.recognize(buffer, !!noCache);
    res.json({ ok: true, engine: 'paddle', durationMs: Date.now() - t0, items: result.items });
  } catch (e) {
    next(e);
  }
});

/** 本地 OCR 引擎预热（可选，前端可主动调用） */
router.post('/local/warmup', async (req, res, next) => {
  try {
    await ocrService.getService();
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

module.exports = router;
