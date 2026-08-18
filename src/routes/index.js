/**
 * 路由汇总
 * 统一在此注册所有业务路由（便于 app.js 保持简洁）。
 */
'use strict';
const express = require('express');
const dataRoutes = require('./data-routes');
const entityRoutes = require('./entity-routes');
const ocrRoutes = require('./ocr-routes');
const cloudRoutes = require('./cloud-routes');
const realtimeRoutes = require('./realtime-routes');

const router = express.Router();

router.use('/api/data', dataRoutes);
router.use('/api', entityRoutes);
router.use('/api/ocr', ocrRoutes);
router.use('/api/ocr', cloudRoutes);
router.use('/api/ocr', realtimeRoutes);

module.exports = router;
