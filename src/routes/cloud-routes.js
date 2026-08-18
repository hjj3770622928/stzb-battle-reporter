/**
 * 云端大模型路由（通义千问 VL / DeepSeek）
 * /api/ocr/cloud（通义千问识别）、/api/ocr/deepseek-parse（DeepSeek 整理）
 */
'use strict';
const express = require('express');
const cloudService = require('../services/cloud-service');

const router = express.Router();

/** 通义千问 VL 识别截图 */
router.post('/cloud', async (req, res, next) => {
  const { imageBase64, apiKey, provider = 'qwen', model } = req.body || {};
  if (!imageBase64) return res.status(400).json({ error: '缺少图片数据 imageBase64' });
  if (!apiKey) return res.status(400).json({ error: '缺少 API Key' });
  if (provider !== 'qwen') return res.status(400).json({ error: '不支持的云端服务商: ' + provider });

  try {
    const result = await cloudService.recognizeImage({ imageBase64, apiKey, model });
    res.json({ ok: true, raw: result.raw, data: result.data });
  } catch (e) {
    if (e.provider === 'qwen') {
      const msg = e.timeout ? '通义千问 接口超时（120秒）' : `调用 通义千问 失败: ${e.message}`;
      return res.status(e.timeout ? 504 : 502).json({ error: msg });
    }
    next(e);
  }
});

/** DeepSeek 整理本地 OCR 文本 */
router.post('/deepseek-parse', async (req, res, next) => {
  const { apiKey, model = 'deepseek-chat', lines } = req.body || {};
  if (!apiKey) return res.status(400).json({ error: '缺少 API Key' });
  if (!Array.isArray(lines) || !lines.length) return res.status(400).json({ error: '缺少识别文字 lines' });

  try {
    const result = await cloudService.parseWithDeepSeek({ apiKey, model, lines });
    res.json({ ok: true, raw: result.raw, data: result.data });
  } catch (e) {
    if (e.provider === 'deepseek') {
      const msg = e.timeout ? 'DeepSeek 接口超时（60秒）' : `调用 DeepSeek 失败: ${e.message}`;
      return res.status(e.timeout ? 504 : 502).json({ error: msg });
    }
    next(e);
  }
});

module.exports = router;
