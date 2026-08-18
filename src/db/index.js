/**
 * SQLite 数据层（Node 内置 node:sqlite，零原生依赖）
 * 数据集中存储在 data/stzb.db
 *
 * 数据模型与前端 Store 保持一致：
 *  - alliances: [{ id, name }]
 *  - members:   [{ id, name, allianceId, note }]
 *  - teams:     [{ id, ownerId, side, name, generals:[...], teamType, date, source, note }]
 *  - teamTypeCounters: [{ teamType, beats:[], lostBy:[] }]
 *  - ocr_cache: [{ hash, result, created_at }]
 */
'use strict';
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const config = require('../config');

let db = null;

function getDb() {
  if (db) return db;
  fs.mkdirSync(config.dataDir, { recursive: true });
  db = new DatabaseSync(config.dbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS alliances (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      alliance_id TEXT DEFAULT '',
      note TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS teams (
      id TEXT PRIMARY KEY,
      owner_id TEXT DEFAULT '',
      side TEXT DEFAULT 'mine',
      name TEXT DEFAULT '',
      generals TEXT DEFAULT '[]',
      team_type TEXT DEFAULT '',
      date TEXT DEFAULT '',
      source TEXT DEFAULT 'manual',
      note TEXT DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS team_type_counters (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS ocr_cache (
      hash TEXT PRIMARY KEY,
      result TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
  // 确保 counters 有唯一一行
  const row = db.prepare('SELECT id FROM team_type_counters WHERE id = 1').get();
  if (!row) db.prepare('INSERT INTO team_type_counters (id, data) VALUES (1, ?)').run('[]');
  return db;
}

// ===== 盟 =====
function getAlliances() {
  return getDb().prepare('SELECT * FROM alliances ORDER BY name').all()
    .map(r => ({ id: r.id, name: r.name }));
}
function addAlliance(name) {
  name = String(name || '').trim();
  if (!name) return null;
  const d = getDb();
  let found = d.prepare('SELECT * FROM alliances WHERE name = ?').get(name);
  if (!found) {
    const id = 'a_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
    d.prepare('INSERT INTO alliances (id, name) VALUES (?, ?)').run(id, name);
    found = { id, name };
  }
  return found;
}

// ===== 成员 =====
function getMembers() {
  return getDb().prepare('SELECT * FROM members').all()
    .map(r => ({ id: r.id, name: r.name, allianceId: r.alliance_id, note: r.note }));
}
function addMember(data) {
  const name = String((data && data.name) || '').trim();
  if (!name) return null;
  const m = {
    id: 'm_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
    name,
    allianceId: (data && data.allianceId) || '',
    note: (data && data.note) || ''
  };
  getDb().prepare('INSERT INTO members (id, name, alliance_id, note) VALUES (?, ?, ?, ?)')
    .run(m.id, m.name, m.allianceId, m.note);
  return m;
}
function updateMember(id, patch) {
  const d = getDb();
  const cur = d.prepare('SELECT * FROM members WHERE id = ?').get(id);
  if (!cur) return null;
  const next = {
    name: patch.name !== undefined ? String(patch.name) : cur.name,
    alliance_id: patch.allianceId !== undefined ? patch.allianceId : cur.alliance_id,
    note: patch.note !== undefined ? patch.note : cur.note
  };
  d.prepare('UPDATE members SET name = ?, alliance_id = ?, note = ? WHERE id = ?')
    .run(next.name, next.alliance_id, next.note, id);
  return { id, name: next.name, allianceId: next.alliance_id, note: next.note };
}
function removeMember(id) {
  getDb().prepare('DELETE FROM members WHERE id = ?').run(id);
}

// ===== 队伍 =====
function getTeams() {
  return getDb().prepare('SELECT * FROM teams').all().map(rowToTeam);
}
function rowToTeam(r) {
  let generals = [];
  try { generals = JSON.parse(r.generals || '[]'); } catch (e) { generals = []; }
  return {
    id: r.id, ownerId: r.owner_id, side: r.side, name: r.name,
    generals, teamType: r.team_type, date: r.date, source: r.source, note: r.note
  };
}
function addTeam(data) {
  const d = getDb();
  const t = {
    id: 't_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
    ownerId: (data && data.ownerId) || '',
    side: (data && data.side) === 'enemy' ? 'enemy' : 'mine',
    name: String((data && data.name) || '').trim(),
    generals: Array.isArray(data && data.generals) ? data.generals : [],
    teamType: (data && data.teamType) || '',
    date: (data && data.date) || '',
    source: (data && data.source) || 'manual',
    note: (data && data.note) || ''
  };
  d.prepare('INSERT INTO teams (id, owner_id, side, name, generals, team_type, date, source, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(t.id, t.ownerId, t.side, t.name, JSON.stringify(t.generals), t.teamType, t.date, t.source, t.note);
  return t;
}
function updateTeam(id, patch) {
  const d = getDb();
  const cur = d.prepare('SELECT * FROM teams WHERE id = ?').get(id);
  if (!cur) return null;
  const merged = Object.assign(rowToTeam(cur), patch || {});
  d.prepare('UPDATE teams SET owner_id=?, side=?, name=?, generals=?, team_type=?, date=?, source=?, note=? WHERE id=?')
    .run(merged.ownerId, merged.side, merged.name, JSON.stringify(merged.generals || []),
      merged.teamType, merged.date, merged.source, merged.note, id);
  return merged;
}
function removeTeam(id) {
  getDb().prepare('DELETE FROM teams WHERE id = ?').run(id);
}
function clearTeams() {
  getDb().prepare('DELETE FROM teams').run();
}

// ===== 克制数据 =====
function getTeamTypeCounters() {
  const row = getDb().prepare('SELECT data FROM team_type_counters WHERE id = 1').get();
  try { return JSON.parse(row.data || '[]'); } catch (e) { return []; }
}
function saveTeamTypeCounters(list) {
  getDb().prepare('UPDATE team_type_counters SET data = ? WHERE id = 1').run(JSON.stringify(list || []));
}

// ===== 整体导入/导出 =====
function exportAll() {
  return {
    version: 1,
    alliances: getAlliances(),
    members: getMembers(),
    teams: getTeams(),
    teamTypeCounters: getTeamTypeCounters(),
    exportedAt: new Date().toISOString()
  };
}
function importAll(d) {
  if (!d) return false;
  try {
    const txn = getDb();
    txn.exec('BEGIN');
    if (Array.isArray(d.alliances)) {
      txn.prepare('DELETE FROM alliances').run();
      const ins = txn.prepare('INSERT INTO alliances (id, name) VALUES (?, ?)');
      d.alliances.forEach(a => ins.run(a.id, a.name));
    }
    if (Array.isArray(d.members)) {
      txn.prepare('DELETE FROM members').run();
      const ins = txn.prepare('INSERT INTO members (id, name, alliance_id, note) VALUES (?, ?, ?, ?)');
      d.members.forEach(m => ins.run(m.id, m.name, m.allianceId || '', m.note || ''));
    }
    if (Array.isArray(d.teams)) {
      txn.prepare('DELETE FROM teams').run();
      d.teams.forEach(t => addTeam(t));
    }
    if (Array.isArray(d.teamTypeCounters)) {
      saveTeamTypeCounters(d.teamTypeCounters);
    }
    txn.exec('COMMIT');
    return true;
  } catch (e) {
    try { getDb().exec('ROLLBACK'); } catch (_) {}
    return false;
  }
}

// ===== OCR 结果缓存 =====
function getOcrCache(hash) {
  const row = getDb().prepare('SELECT result FROM ocr_cache WHERE hash = ?').get(hash);
  if (!row) return null;
  try { return JSON.parse(row.result); } catch (e) { return null; }
}
function setOcrCache(hash, result) {
  const d = getDb();
  d.prepare('INSERT OR REPLACE INTO ocr_cache (hash, result, created_at) VALUES (?, ?, ?)')
    .run(hash, JSON.stringify(result), Date.now());
  // 限制缓存条数（最多 200 条）
  d.prepare('DELETE FROM ocr_cache WHERE hash NOT IN (SELECT hash FROM ocr_cache ORDER BY created_at DESC LIMIT 200)').run();
}

module.exports = {
  getAlliances, addAlliance,
  getMembers, addMember, updateMember, removeMember,
  getTeams, addTeam, updateTeam, removeTeam, clearTeams,
  getTeamTypeCounters, saveTeamTypeCounters,
  exportAll, importAll,
  getOcrCache, setOcrCache
};
