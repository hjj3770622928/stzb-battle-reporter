/**
 * 数据存储路由（SQLite）
 * /api/data/all（GET 全量导出 / POST 全量导入）
 */
'use strict';
const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/all', (req, res) => res.json(db.exportAll()));
router.post('/all', (req, res) => {
  const ok = db.importAll(req.body);
  res.json({ ok });
});
// 兼容旧名
router.post('/import', (req, res) => {
  const ok = db.importAll(req.body);
  res.json({ ok });
});

module.exports = router;
