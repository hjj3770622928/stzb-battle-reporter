/**
 * 识别后台实时服务（SSE 会话管理 + 历史记录）
 * 职责：
 *  1. 维护当前识别会话（id / 图片名 / 启动时间 / 日志列表）
 *  2. SSE 客户端广播（session / log / history 事件）
 *  3. 历史记录持久化到 data/ocr-history.json
 */
'use strict';
const fs = require('fs');
const path = require('path');

const config = require('../config');

/** 当前活跃会话 */
let activeSession = { id: null, imageName: '', startedAt: 0, logs: [] };
/** SSE 连接客户端列表 */
const sseClients = [];

function loadHistory() {
  try {
    if (fs.existsSync(config.historyFile)) {
      const arr = JSON.parse(fs.readFileSync(config.historyFile, 'utf8'));
      return Array.isArray(arr) ? arr : [];
    }
  } catch (e) { console.warn('[ocr-history] 读取失败:', e.message); }
  return [];
}

function saveHistory(list) {
  try {
    fs.mkdirSync(path.dirname(config.historyFile), { recursive: true });
    fs.writeFileSync(config.historyFile, JSON.stringify(list, null, 2));
  } catch (e) { console.warn('[ocr-history] 写入失败:', e.message); }
}

/** 向所有 SSE 客户端广播事件 */
function broadcast(type, payload) {
  const data = JSON.stringify(Object.assign({ type }, payload));
  for (const client of sseClients) {
    try { client.write(`data: ${data}\n\n`); } catch (e) { /* 忽略断开连接 */ }
  }
}

/** 开始新会话 */
function startSession(id, imageName) {
  activeSession = { id, imageName: imageName || '', startedAt: Date.now(), logs: [] };
  broadcast('session', activeSession);
  return activeSession;
}

/** 追加日志（仅当前会话） */
function addLog({ session, level, stage, message, dur }) {
  if (!session || session !== activeSession.id) return null;
  const log = { ts: Date.now(), level: level || 'info', stage: stage || '', message: message || '', dur: dur || 0 };
  activeSession.logs.push(log);
  broadcast('log', log);
  return log;
}

/** 注册 SSE 连接，返回 { push(res), onClose(cb) } 所需 res */
function subscribe(res) {
  sseClients.push(res);
  return () => {
    const i = sseClients.indexOf(res);
    if (i > -1) sseClients.splice(i, 1);
  };
}

function getSession() {
  return activeSession;
}

/** 追加历史记录（同时广播） */
function addHistory(recordBody) {
  const list = loadHistory();
  const record = {
    id: recordBody.session || ('ocr_' + Date.now()),
    ts: Date.now(),
    imageName: recordBody.imageName || '',
    engine: recordBody.engine || '',
    success: !!recordBody.success,
    durationMs: recordBody.durationMs || 0,
    error: recordBody.error || '',
    engines: recordBody.engines || [],
    mine: recordBody.mine || [],
    enemy: recordBody.enemy || []
  };
  list.unshift(record);
  if (list.length > config.realtime.maxHistory) list.length = config.realtime.maxHistory;
  saveHistory(list);
  broadcast('history', { record });
  return record;
}

function getHistory() {
  return loadHistory();
}

module.exports = {
  startSession, addLog, subscribe, getSession, addHistory, getHistory
};
