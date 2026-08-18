/**
 * 识别后台实时路由（SSE + 历史记录）
 * /api/ocr/session/start、/api/ocr/log、/api/ocr/stream（SSE）
 * /api/ocr/session、/api/ocr/history（GET/POST）
 */
'use strict';
const express = require('express');
const realtime = require('../services/realtime-service');

const router = express.Router();

/** 开始一次识别会话 */
router.post('/session/start', (req, res) => {
  const { session, imageName } = req.body || {};
  if (!session) return res.status(400).json({ error: '缺少 session' });
  realtime.startSession(session, imageName);
  res.json({ ok: true });
});

/** 上报会话日志 */
router.post('/log', (req, res) => {
  const { session, level, stage, message, dur } = req.body || {};
  if (!session || session !== realtime.getSession().id) return res.json({ ok: true, ignored: true });
  realtime.addLog({ session, level, stage, message, dur });
  res.json({ ok: true });
});

/** SSE 实时流 */
router.get('/stream', (req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.write('retry: 1500\n\n');
  res.write(`data: ${JSON.stringify({ type: 'session', ...realtime.getSession() })}\n\n`);
  const unsubscribe = realtime.subscribe(res);
  req.on('close', unsubscribe);
});

/** 当前会话快照 */
router.get('/session', (req, res) => res.json(realtime.getSession()));

/** 追加一条历史记录 */
router.post('/history', (req, res) => {
  realtime.addHistory(req.body || {});
  res.json({ ok: true });
});

/** 获取历史记录列表 */
router.get('/history', (req, res) => res.json({ list: realtime.getHistory() }));

module.exports = router;
