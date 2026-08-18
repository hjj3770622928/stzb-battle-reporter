/**
 * 数据存储层（内存缓存 + 服务端 SQLite 同步）
 * 数据模型与原 localStorage 版保持一致：
 *  - alliances: [{ id, name }]
 *  - members:   [{ id, name, allianceId, note }]
 *  - teams:     [{ id, ownerId, side: 'mine'|'enemy', name, generals:[...], teamType, date, source, note }]
 *
 * 说明：为保证 app.js 大量同步调用无需改动，本层提供「同步读内存 + 写后异步同步后端」的接口。
 * 启动时调用 await Store.init() 从后端加载一次全量数据。
 */
const Store = {
  _cache: { alliances: [], members: [], teams: [], teamTypeCounters: null },
  _loaded: false,
  _syncSeq: 0,          // 写操作序号，保证后写覆盖先写

  // ===== 初始化 / 同步 =====
  async init() {
    try {
      const d = await fetch('/api/data/all').then(r => r.json());
      this._cache.alliances = Array.isArray(d.alliances) ? d.alliances : [];
      this._cache.members = Array.isArray(d.members) ? d.members : [];
      this._cache.teams = Array.isArray(d.teams) ? d.teams : [];
      this._cache.teamTypeCounters = Array.isArray(d.teamTypeCounters) ? d.teamTypeCounters : null;
    } catch (e) {
      console.warn('[Store] 加载后端数据失败，使用空数据', e);
    }
    this._loaded = true;
    // 若后端无克制数据，初始化默认值
    if (!this._cache.teamTypeCounters) this.saveTeamTypeCounters(DEFAULT_TEAMTYPE_COUNTERS);
    setTeamTypeCounters(this.getTeamTypeCounters());
  },

  _sync() {
    const payload = JSON.stringify(this._cache);
    fetch('/api/data/all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload
    }).catch(e => console.warn('[Store] 同步后端失败', e));
  },
  _mark() { this._syncSeq++; this._sync(); },

  // ===== 盟 =====
  getAlliances() { return this._cache.alliances; },
  saveAlliances(list) { this._cache.alliances = list; this._mark(); },
  addAlliance(name) {
    const list = this._cache.alliances;
    name = String(name || '').trim();
    if (!name) return null;
    let found = list.find(a => a.name === name);
    if (!found) {
      found = { id: 'a_' + Date.now() + '_' + Math.floor(Math.random() * 1000), name };
      list.push(found);
      this._mark();
    }
    return found;
  },

  // ===== 成员 =====
  getMembers() { return this._cache.members; },
  saveMembers(list) { this._cache.members = list; this._mark(); },
  addMember(data) {
    const list = this._cache.members;
    const m = {
      id: 'm_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      name: String(data.name || '').trim(),
      allianceId: data.allianceId || '',
      note: data.note || ''
    };
    if (!m.name) return null;
    list.push(m);
    this._mark();
    return m;
  },
  updateMember(id, patch) {
    const list = this._cache.members;
    const idx = list.findIndex(m => m.id === id);
    if (idx < 0) return null;
    list[idx] = { ...list[idx], ...patch };
    this._mark();
    return list[idx];
  },
  removeMember(id) {
    this._cache.members = this._cache.members.filter(m => m.id !== id);
    this._mark();
  },
  getMemberById(id) {
    return this._cache.members.find(m => m.id === id) || null;
  },

  // ===== 队伍 =====
  getTeams() { return this._cache.teams; },
  saveTeams(list) { this._cache.teams = list; this._mark(); },
  addTeam(data) {
    const list = this._cache.teams;
    const t = {
      id: 't_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      ownerId: data.ownerId || '',
      side: data.side === 'enemy' ? 'enemy' : 'mine',
      name: String(data.name || '').trim(),
      generals: Array.isArray(data.generals) ? data.generals : [],
      teamType: data.teamType || '',
      date: data.date || '',
      source: data.source || 'manual',
      note: data.note || ''
    };
    list.push(t);
    this._mark();
    return t;
  },
  updateTeam(id, patch) {
    const list = this._cache.teams;
    const idx = list.findIndex(t => t.id === id);
    if (idx < 0) return null;
    list[idx] = { ...list[idx], ...patch };
    this._mark();
    return list[idx];
  },
  removeTeam(id) {
    this._cache.teams = this._cache.teams.filter(t => t.id !== id);
    this._mark();
  },
  clearTeams() {
    this._cache.teams = [];
    this._mark();
  },
  getTeamsByOwner(ownerId) {
    return this._cache.teams.filter(t => t.ownerId === ownerId);
  },

  // ===== 克制数据（可用户编辑） =====
  getTeamTypeCounters() {
    if (!this._cache.teamTypeCounters) this._cache.teamTypeCounters = DEFAULT_TEAMTYPE_COUNTERS;
    return this._cache.teamTypeCounters;
  },
  saveTeamTypeCounters(list) {
    this._cache.teamTypeCounters = Array.isArray(list) ? list : DEFAULT_TEAMTYPE_COUNTERS;
    setTeamTypeCounters(this._cache.teamTypeCounters);
    this._mark();
  },
  resetTeamTypeCounters() {
    this.saveTeamTypeCounters(DEFAULT_TEAMTYPE_COUNTERS);
  },

  // ===== 导出/导入 =====
  exportAll() {
    return JSON.stringify({
      version: 1,
      alliances: this._cache.alliances,
      members: this._cache.members,
      teams: this._cache.teams,
      teamTypeCounters: this.getTeamTypeCounters(),
      exportedAt: new Date().toISOString()
    });
  },
  importAll(jsonStr) {
    try {
      const d = JSON.parse(jsonStr);
      if (!d) return false;
      if (Array.isArray(d.alliances)) this._cache.alliances = d.alliances;
      if (Array.isArray(d.members)) this._cache.members = d.members;
      if (Array.isArray(d.teams)) this._cache.teams = d.teams;
      if (Array.isArray(d.teamTypeCounters)) this._cache.teamTypeCounters = d.teamTypeCounters;
      this._mark();
      return true;
    } catch (e) {
      return false;
    }
  }
};
