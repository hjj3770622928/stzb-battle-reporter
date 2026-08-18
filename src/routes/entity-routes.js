/**
 * 业务实体路由：盟 / 成员 / 队伍 / 队伍类型克制表
 * 前缀由 app.js 统一挂载：
 *   /api/alliances、/api/members、/api/teams、/api/team-type-counters
 */
'use strict';
const express = require('express');
const db = require('../db');

const router = express.Router();

// ===== 盟 =====
router.get('/alliances', (req, res) => res.json({ list: db.getAlliances() }));
router.post('/alliances', (req, res) => res.json(db.addAlliance((req.body || {}).name)));

// ===== 成员 =====
router.get('/members', (req, res) => res.json({ list: db.getMembers() }));
router.post('/members', (req, res) => res.json(db.addMember(req.body || {})));
router.put('/members/:id', (req, res) => res.json(db.updateMember(req.params.id, req.body || {})));
router.delete('/members/:id', (req, res) => { db.removeMember(req.params.id); res.json({ ok: true }); });

// ===== 队伍 =====
router.get('/teams', (req, res) => res.json({ list: db.getTeams() }));
router.post('/teams', (req, res) => res.json(db.addTeam(req.body || {})));
router.put('/teams/:id', (req, res) => res.json(db.updateTeam(req.params.id, req.body || {})));
router.delete('/teams', (req, res) => { db.clearTeams(); res.json({ ok: true }); });
router.delete('/teams/:id', (req, res) => { db.removeTeam(req.params.id); res.json({ ok: true }); });

// ===== 队伍类型克制表 =====
router.get('/team-type-counters', (req, res) => res.json({ list: db.getTeamTypeCounters() }));
router.post('/team-type-counters', (req, res) => {
  db.saveTeamTypeCounters(req.body || []);
  res.json({ ok: true });
});

module.exports = router;
