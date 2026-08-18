/**
 * 前端主逻辑：视图切换、战报录入、队伍库、克制分析、盟与成员、克制数据
 */
(function () {
  'use strict';

  // ===== 工具函数 =====
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  const POSITIONS = ['前锋', '中军', '大营'];
  const UNITS = ['步兵', '弓兵', '骑兵', '枪兵', '弩兵', '重骑兵', '其他'];

  function el(tag, className, text) {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }

  function today() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function uid(prefix) {
    return prefix + '_' + Date.now() + '_' + Math.floor(Math.random() * 1e5);
  }

  function toast(msg, type) {
    const box = $('#toast-container');
    const t = el('div', 'toast ' + (type || ''), msg);
    box.appendChild(t);
    setTimeout(() => t.remove(), 3000);
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  // ===== 状态 =====
  const state = {
    currentView: 'capture',
    currentImage: null,        // File
    currentPreview: null,      // DataURL
    recognized: null,          // { mine: [], enemy: [] }
    editingTeamId: null        // 编辑中的队伍 id
  };

  // ===== 视图切换 =====
  function switchView(name) {
    state.currentView = name;
    $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === name));
    $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'teams') renderTeamList();
    if (name === 'analyze') renderAnalyzePickers();
    if (name === 'members') renderMemberList();
    if (name === 'settings') { renderCounterSettings(); renderOcrSettings(); }
  }

  // ===== 战报录入 =====
  function setupCapture() {
    const dropZone = $('#drop-zone');
    const fileInput = $('#file-input');

    dropZone.addEventListener('click', () => fileInput.click());
    dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('dragover'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
    dropZone.addEventListener('drop', e => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      const f = e.dataTransfer.files[0];
      if (f) handleImage(f);
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files[0]) handleImage(fileInput.files[0]);
    });
    $('#btn-remove-image').addEventListener('click', () => {
      state.currentImage = null;
      state.currentPreview = null;
      state.recognized = null;
      $('#image-preview').hidden = true;
      $('#drop-zone').style.display = '';
      $('#recognition-result').hidden = true;
      $('#ocr-status').hidden = true;
    });
    $('#btn-recognize').addEventListener('click', recognizeCurrent);
    $('#btn-save-battle').addEventListener('click', saveBattle);
    $('#btn-open-console').addEventListener('click', () => {
      window.open('/console.html', '_blank');
    });

    // 填充归属下拉
    populateOwnerSelects();
  }

  function handleImage(file) {
    if (!file || !file.type.startsWith('image/')) {
      toast('请选择图片文件', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      state.currentImage = file;
      state.currentPreview = reader.result;
      $('#drop-zone').style.display = 'none';
      $('#image-preview').hidden = false;
      $('#preview-img').src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  async function recognizeCurrent() {
    if (!state.currentImage) return;
    const status = $('#ocr-status');
    status.hidden = false;
    status.className = 'ocr-status';
    const mode = Ocr.getSettings().mode || 'cloud';
    status.textContent = mode === 'cloud' || mode === 'cloud-only'
      ? '正在调用通义千问大模型识别图片，请稍候...'
      : '正在用本地 OCR 识别图片，请稍候...';

    try {
      const img = new Image();
      img.src = state.currentPreview;
      await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('图片加载失败')); });

      const result = await Ocr.recognizeBattle(img, state.currentImage.name);
      state.recognized = { mine: result.mine, enemy: result.enemy, type: result.type || 'battle' };
      status.className = 'ocr-status success';
      const engineName = ({ qwen: '通义千问大模型', paddle: '本地深度学习OCR', tesseract: 'Tesseract' })[result.engine] || 'OCR';
      const typeHint = result.type === 'tactics' ? '（战法统计界面）' : '';
      const nameCount = [...(result.mine || []), ...(result.enemy || [])].filter(g => g && g.name).length;
      const keyHint = result.type === 'tactics' && nameCount < 6 && !Ocr.getSettings().apiKey
        ? '（配置 API Key 后重新识别可自动识别武将名）'
        : '';
      const missTip = result.type === 'tactics' && nameCount < 6
        ? '，有 ' + (6 - nameCount) + ' 名武将未识别，请在下方手动补充' + keyHint
        : '';
      status.textContent = '识别完成（' + engineName + typeHint + '）！请核对修正下方结果，战法已自动填入' + missTip + '。';
      renderRecognitionResult();
    } catch (e) {
      console.error(e);
      status.className = 'ocr-status error';
      status.textContent = '识别失败：' + e.message;
    }
  }

  function fillOwnerSelect(sel, selectedId) {
    const members = Store.getMembers();
    sel.innerHTML = '<option value="">— 选择成员 —</option>';
    members.forEach(m => {
      const opt = el('option', null, m.name);
      opt.value = m.id;
      sel.appendChild(opt);
    });
    if (selectedId) sel.value = selectedId;
  }

  function populateOwnerSelects() {
    fillOwnerSelect($('#my-owner-select'));
    fillOwnerSelect($('#enemy-owner-select'));
    $('#battle-date').value = today();
  }

  function renderGeneralRows(containerId, generals) {
    const container = $(containerId);
    container.innerHTML = '';
    generals.forEach((g, i) => {
      const row = buildGeneralRow(i, g);
      container.appendChild(row);
    });
    // 补充 datalist
    buildGeneralDatalist();
  }

  // 按 DOM 顺序刷新位置标签（前锋/中军/大营）
  function refreshPositionTags(container) {
    container.querySelectorAll('.general-row').forEach((row, i) => {
      row.classList.remove('pos-1', 'pos-2', 'pos-3', 'pos-4');
      row.classList.add('pos-' + (i + 1));
      row.querySelector('.pos-tag').textContent = POSITIONS[i] || '位置' + (i + 1);
    });
  }

  // 拖拽排序（从 ≡ 手柄开始拖，调整前锋/中军/大营顺序）
  function initDragSort(containerId) {
    const container = $(containerId);
    if (!container || container.dataset.dragReady) return;
    container.dataset.dragReady = '1';
    let dragRow = null;

    container.addEventListener('dragstart', e => {
      // 仅从拖拽手柄发起，避免与输入框文本选择冲突
      if (!e.target.closest('.drag-handle')) { e.preventDefault(); return; }
      dragRow = e.target.closest('.general-row');
      if (!dragRow) return;
      dragRow.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', '');
    });

    container.addEventListener('dragover', e => {
      e.preventDefault();
      if (!dragRow) return;
      e.dataTransfer.dropEffect = 'move';
      const target = e.target.closest('.general-row');
      if (!target || target === dragRow) return;
      const rect = target.getBoundingClientRect();
      const before = e.clientY < rect.top + rect.height / 2;
      container.insertBefore(dragRow, before ? target : target.nextSibling);
    });

    const finishDrag = () => {
      if (dragRow) {
        dragRow.classList.remove('dragging');
        refreshPositionTags(container);
      }
      dragRow = null;
    };
    container.addEventListener('drop', e => { e.preventDefault(); finishDrag(); });
    container.addEventListener('dragend', finishDrag);
  }

  function buildGeneralRow(index, data) {
    const tpl = $('#general-row-template');
    const node = tpl.content.cloneNode(true);
    const row = node.querySelector('.general-row');
    row.classList.add('pos-' + (index + 1));
    row.querySelector('.pos-tag').textContent = POSITIONS[index] || '位置' + (index + 1);

    const campSelect = row.querySelector('.general-camp');
    const nameInput = row.querySelector('.general-name');

    // 兼容 OCR 返回的带阵营前缀名字（如 "魏·司马懿"），拆分为 阵营 + 名
    let rawName = (data && data.name) || '';
    let camp = (data && data.camp) || '';
    if (rawName.includes('·') && !camp) {
      const parts = rawName.split('·');
      camp = parts[0];
      rawName = parts[1] || '';
    }
    campSelect.value = camp;
    nameInput.value = rawName;

    // 输入/选择武将名后自动匹配阵营（未手动选择时）
    nameInput.addEventListener('change', () => {
      if (campSelect.value) return;
      const raw = nameInput.value.trim();
      if (!raw) return;
      // datalist 选中的值可能带前缀，如 "魏·司马懿"
      if (raw.includes('·')) {
        const parts = raw.split('·');
        campSelect.value = parts[0];
        nameInput.value = parts[1] || '';
        return;
      }
      const g = findGeneral(raw);
      if (g) campSelect.value = g.camp;
    });

    const unitSelect = row.querySelector('.general-unit');
    if (data && data.unit) unitSelect.value = data.unit;
    else if (data) unitSelect.value = '';  // OCR 回填但无兵种信息（如战法统计）时清空选择

    const levelInput = row.querySelector('.general-level');
    levelInput.value = (data && data.level) || '';

    // 战法回填（3 个）
    const skillInputs = [
      row.querySelector('.general-skill-1'),
      row.querySelector('.general-skill-2'),
      row.querySelector('.general-skill-3')
    ];
    const skills = (data && Array.isArray(data.skills)) ? data.skills : [];
    skillInputs.forEach((inp, i) => { inp.value = skills[i] || ''; });

    row.querySelector('.btn-clear-row').addEventListener('click', () => {
      campSelect.selectedIndex = 0;
      nameInput.value = '';
      unitSelect.selectedIndex = 0;
      levelInput.value = '';
      skillInputs.forEach(inp => { inp.value = ''; });
    });
    return node;
  }

  function buildGeneralDatalist() {
    const dl = $('#general-list');
    dl.innerHTML = '';
    getGeneralNames().forEach(n => {
      const opt = el('option', null, n);
      opt.value = n;
      dl.appendChild(opt);
    });
  }

  function renderRecognitionResult() {
    if (!state.recognized) return;
    $('#recognition-result').hidden = false;
    renderGeneralRows('#my-generals', state.recognized.mine);
    renderGeneralRows('#enemy-generals', state.recognized.enemy);
    populateOwnerSelects();
  }

  function collectGenerals(containerId) {
    const rows = $$(containerId + ' .general-row');
    return rows.map(row => {
      // 用户可能直接从 datalist 选了 "魏·司马懿"，拆分为 阵营 + 名 存储
      let name = row.querySelector('.general-name').value.trim();
      let camp = row.querySelector('.general-camp').value;
      if (name.includes('·') && !camp) {
        const parts = name.split('·');
        camp = parts[0];
        name = parts[1] || '';
      }
      // 收集 3 个战法（去掉空值）
      const skills = ['.general-skill-1', '.general-skill-2', '.general-skill-3']
        .map(sel => row.querySelector(sel))
        .map(inp => inp.value.trim())
        .filter(Boolean);
      return {
        name,
        camp,
        unit: row.querySelector('.general-unit').value,
        level: row.querySelector('.general-level').value,
        skills
      };
    }).filter(g => g.name || g.unit || g.level || g.skills.length);
  }

  function saveBattle() {
    const myOwner = $('#my-owner-select').value;
    const enemyOwner = $('#enemy-owner-select').value;
    const date = $('#battle-date').value || today();

    const myGenerals = collectGenerals('#my-generals');
    const enemyGenerals = collectGenerals('#enemy-generals');

    if (myGenerals.length === 0 && enemyGenerals.length === 0) {
      toast('请至少填写一侧队伍', 'error');
      return;
    }

    // 队伍名：武将组合（带阵营前缀，区分同名武将，如 "魏·司马懿 · 晋·司马懿"）
    const teamName = (gens) => gens.map(g => (g.camp ? g.camp + '·' : '') + (g.name || '?')).join(' · ') || '未命名队伍';

    if (myGenerals.length > 0) {
      Store.addTeam({
        ownerId: myOwner,
        side: 'mine',
        name: teamName(myGenerals),
        generals: myGenerals,
        teamType: inferTeamType(myGenerals) || '',
        date, source: 'ocr'
      });
    }
    if (enemyGenerals.length > 0) {
      Store.addTeam({
        ownerId: enemyOwner,
        side: 'enemy',
        name: teamName(enemyGenerals),
        generals: enemyGenerals,
        teamType: inferTeamType(enemyGenerals) || '',
        date, source: 'ocr'
      });
    }
    toast('已保存 ' + (myGenerals.length > 0 ? 1 : 0) + (enemyGenerals.length > 0 ? '+1' : '') + ' 支队伍', 'success');
    // 重置
    $('#btn-remove-image').click();
  }

  // ===== 队伍库 =====
  function renderTeamList() {
    const search = ($('#team-search').value || '').trim();
    const sideFilter = $('#team-filter-side').value;
    let teams = Store.getTeams();
    const members = Store.getMembers();
    const memberName = id => {
      const m = members.find(x => x.id === id);
      return m ? m.name : '未关联';
    };
    if (sideFilter) teams = teams.filter(t => t.side === sideFilter);
    if (search) {
      teams = teams.filter(t => {
        if (t.name.includes(search)) return true;
        if (memberName(t.ownerId).includes(search)) return true;
        return (t.generals || []).some(g => (g.name || '').includes(search) || (g.camp || '').includes(search));
      });
    }
    $('#team-count').textContent = teams.length;
    const list = $('#team-list');
    list.innerHTML = '';
    if (teams.length === 0) {
      list.appendChild(el('div', 'empty-tip', '暂无队伍数据，先去「📷 战报录入」添加吧'));
      return;
    }
    teams.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
    teams.forEach(t => list.appendChild(buildTeamCard(t, memberName)));
  }

  function buildTeamCard(t, memberName) {
    const card = el('div', 'team-card');

    const head = el('div', 'team-card-head');
    const title = el('div', 'team-card-title');
    title.appendChild(el('span', 'tag-side tag-' + t.side, t.side === 'mine' ? '我方' : '敌方'));
    title.appendChild(el('span', null, t.name));
    head.appendChild(title);

    const meta = el('div', 'team-card-meta');
    meta.appendChild(el('span', null, '归属：' + memberName(t.ownerId)));
    if (t.teamType) meta.appendChild(el('span', null, '类型：' + t.teamType));
    if (t.date) meta.appendChild(el('span', null, '日期：' + t.date));
    head.appendChild(meta);

    const actions = el('div', 'team-card-actions');
    const btnAnalyze = el('button', 'btn btn-plain', '分析');
    btnAnalyze.addEventListener('click', () => {
      switchView('analyze');
      const sel = t.side === 'mine' ? $('#analyze-my-team') : $('#analyze-enemy-team');
      sel.value = t.id;
      updateTeamPreview(t.side === 'mine' ? 'my' : 'enemy');
    });
    const btnDel = el('button', 'btn btn-danger', '删除');
    btnDel.addEventListener('click', () => {
      if (confirm('确认删除该队伍？')) {
        Store.removeTeam(t.id);
        renderTeamList();
        toast('已删除', 'success');
      }
    });
    actions.appendChild(btnAnalyze);
    actions.appendChild(btnDel);
    head.appendChild(actions);
    card.appendChild(head);

    const gens = el('div', 'team-generals');
    (t.generals || []).forEach(g => {
      const chip = el('div', 'general-chip');
      // 同名武将区分阵营，如 "魏·司马懿" / "晋·司马懿"
      const nameLine = el('div', 'g-name', (g.camp ? g.camp + '·' : '') + (g.name || '?'));
      chip.appendChild(nameLine);
      const detail = el('div', 'g-detail');
      detail.textContent = g.level ? 'Lv.' + g.level : '';
      chip.appendChild(detail);
      if (g.skills && g.skills.length) {
        chip.appendChild(el('div', 'g-skills', '战法：' + g.skills.join(' / ')));
      }
      if (g.unit) chip.appendChild(el('span', 'g-unit-tag unit-' + g.unit, g.unit));
      gens.appendChild(chip);
    });
    card.appendChild(gens);
    return card;
  }

  // ===== 克制分析 =====
  function renderAnalyzePickers() {
    const teams = Store.getTeams();
    const mySel = $('#analyze-my-team');
    const enSel = $('#analyze-enemy-team');
    mySel.innerHTML = '<option value="">请选择我方队伍...</option>';
    enSel.innerHTML = '<option value="">请选择敌方队伍...</option>';
    const members = Store.getMembers();
    const memberName = id => {
      const m = members.find(x => x.id === id);
      return m ? m.name : '未关联';
    };
    teams.forEach(t => {
      const opt = el('option', null,
        (t.side === 'mine' ? '[我方] ' : '[敌方] ') + (t.name || '未命名') + (t.teamType ? ' (' + t.teamType + ')' : '') + ' - ' + memberName(t.ownerId));
      opt.value = t.id;
      if (t.side === 'mine') mySel.appendChild(opt);
      else enSel.appendChild(opt);
    });
  }

  function updateTeamPreview(side) {
    const sel = side === 'my' ? $('#analyze-my-team') : $('#analyze-enemy-team');
    const box = side === 'my' ? $('#analyze-my-team-preview') : $('#analyze-enemy-team-preview');
    box.innerHTML = '';
    const team = Store.getTeams().find(t => t.id === sel.value);
    if (!team) return;
    (team.generals || []).forEach(g => {
      const chip = el('span', 'general-chip');
      chip.style.display = 'inline-block';
      chip.style.marginRight = '6px';
      chip.style.marginBottom = '6px';
      chip.textContent = (g.camp ? g.camp + '·' : '') + (g.name || '?') + (g.unit ? '·' + g.unit : '');
      if (g.skills && g.skills.length) chip.title = '战法：' + g.skills.join(' / ');
      box.appendChild(chip);
    });
  }

  function runAnalyze() {
    const myId = $('#analyze-my-team').value;
    const enId = $('#analyze-enemy-team').value;
    if (!myId || !enId) { toast('请选择双方队伍', 'error'); return; }
    const teams = Store.getTeams();
    const myTeam = teams.find(t => t.id === myId);
    const enTeam = teams.find(t => t.id === enId);
    if (!myTeam || !enTeam) return;
    const result = analyzeMatchup(myTeam, enTeam);
    renderAnalyzeResult(result, myTeam, enTeam);
  }

  function renderAnalyzeResult(r, myTeam, enTeam) {
    const box = $('#analyze-result');
    box.hidden = false;
    box.innerHTML = '';
    box.className = 'analyze-result';

    const verdict = el('div', 'verdict ' + r.verdict);
    verdict.appendChild(el('span', 'verdict-mark', r.mark));
    const tw = el('div', null);
    tw.appendChild(el('div', 'verdict-title', r.verdictText + '  （综合得分 ' + r.score + '）'));
    tw.appendChild(el('div', 'hint', '我方「' + (r.myType || '未知') + '」 vs 敌方「' + (r.enemyType || '未知') + '」'));
    verdict.appendChild(tw);
    box.appendChild(verdict);

    // 得分条
    const bar = el('div', 'score-bar');
    const barLabel = el('div', 'score-bar-label');
    barLabel.appendChild(el('span', null, '克制度 ' + r.score));
    barLabel.appendChild(el('span', null, '-100 ↔ +100'));
    bar.appendChild(barLabel);
    const track = el('div', 'score-bar-track');
    const fill = el('div', 'score-bar-fill');
    fill.style.width = (Math.abs(r.score) / 100 * 100) + '%';
    fill.style.background = r.score >= 20 ? 'var(--green)' : r.score >= -10 ? 'var(--gold)' : 'var(--red)';
    track.appendChild(fill);
    bar.appendChild(track);
    box.appendChild(bar);

    // 兵种对位明细
    const posHead = el('div', 'sub-head', '兵种对位明细');
    box.appendChild(posHead);
    const ul = el('ul', 'reason-list');
    r.detailLines.forEach(d => {
      const li = el('li', null, '');
      li.appendChild(el('strong', null, d.pos + '：'));
      li.appendChild(document.createTextNode(' 我方 ' + d.myUnit + ' vs 敌方 ' + d.enemyUnit + '  →  '));
      li.appendChild(el('span', d.s === 1 ? 'good' : d.s === -1 ? 'bad' : '', d.mark));
      ul.appendChild(li);
    });
    box.appendChild(ul);

    // 综合结论
    const concHead = el('div', 'sub-head', '结论');
    box.appendChild(concHead);
    const ul2 = el('ul', 'reason-list');
    r.reasons.forEach(t => {
      const li = el('li', null, t);
      ul2.appendChild(li);
    });
    box.appendChild(ul2);
  }

  // ===== 盟与成员 =====
  function renderMemberList() {
    const search = ($('#member-search').value || '').trim();
    const members = Store.getMembers();
    const alliances = Store.getAlliances();
    const filtered = search
      ? members.filter(m => (m.name || '').includes(search) || (m.note || '').includes(search))
      : members;
    const allMap = new Map();
    filtered.forEach(m => {
      const key = m.allianceId || '';
      if (!allMap.has(key)) allMap.set(key, []);
      allMap.get(key).push(m);
    });

    const list = $('#member-list');
    list.innerHTML = '';
    if (filtered.length === 0) {
      list.appendChild(el('div', 'empty-tip', '暂无成员，点击右上角「添加成员」'));
      return;
    }

    // 按盟排序输出，无盟的放最后
    const sortedKeys = [...allMap.keys()].sort((a, b) => {
      if (a === '') return 1;
      if (b === '') return -1;
      return (alliances.find(x => x.id === a) || { name: '' }).name.localeCompare(
        (alliances.find(x => x.id === b) || { name: '' }).name, 'zh');
    });

    sortedKeys.forEach(key => {
      const grp = el('div', 'member-group');
      const alliance = alliances.find(x => x.id === key);
      const title = el('div', 'member-group-title');
      title.appendChild(el('span', !alliance ? 'no-alliance' : '', alliance ? '🏰 ' + alliance.name : '🚶 未入盟'));
      title.appendChild(el('span', 'count-badge', String(allMap.get(key).length)));
      grp.appendChild(title);
      const grid = el('div', 'member-grid');
      allMap.get(key).forEach(m => grid.appendChild(buildMemberItem(m, alliances)));
      grp.appendChild(grid);
      list.appendChild(grp);
    });
  }

  function buildMemberItem(m, alliances) {
    const item = el('div', 'member-item');
    const info = el('div', null);
    info.appendChild(el('div', 'm-name', m.name));
    if (m.note) info.appendChild(el('div', 'm-note', m.note));
    item.appendChild(info);
    const actions = el('div', 'm-actions');
    const btnEdit = el('button', 'btn btn-icon', '✎');
    btnEdit.title = '编辑';
    btnEdit.addEventListener('click', () => openMemberEditor(m));
    const btnDel = el('button', 'btn btn-icon', '🗑');
    btnDel.title = '删除';
    btnDel.addEventListener('click', () => {
      if (confirm('删除成员「' + m.name + '」？其关联队伍将变为未关联。')) {
        Store.removeMember(m.id);
        renderMemberList();
        toast('已删除', 'success');
      }
    });
    actions.appendChild(btnEdit);
    actions.appendChild(btnDel);
    item.appendChild(actions);
    return item;
  }

  function openMemberEditor(member) {
    const tpl = $('#member-editor-template');
    const node = tpl.content.cloneNode(true);
    document.body.appendChild(node);

    const alliances = Store.getAlliances();
    const sel = $('#member-alliance-input');
    sel.innerHTML = '<option value="">— 选择盟（可留空）—</option>';
    alliances.forEach(a => {
      const opt = el('option', null, a.name);
      opt.value = a.id;
      sel.appendChild(opt);
    });
    if (member) {
      $('#member-editor-title').textContent = '编辑成员';
      $('#member-name-input').value = member.name;
      if (member.allianceId) sel.value = member.allianceId;
      $('#member-note-input').value = member.note || '';
    }

    $('#member-save-btn').addEventListener('click', () => {
      const name = $('#member-name-input').value.trim();
      if (!name) { toast('请输入姓名', 'error'); return; }
      let allianceId = sel.value;
      const newAllianceName = $('#member-new-alliance').value.trim();
      if (newAllianceName) {
        const a = Store.addAlliance(newAllianceName);
        allianceId = a.id;
      }
      const data = { name, allianceId, note: $('#member-note-input').value.trim() };
      if (member) {
        Store.updateMember(member.id, data);
        toast('已更新', 'success');
      } else {
        Store.addMember(data);
        toast('已添加', 'success');
      }
      document.querySelector('.modal-mask').remove();
      renderMemberList();
      populateOwnerSelects();
    });
    node.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => document.querySelector('.modal-mask').remove()));
  }

  // ===== OCR 识别设置 =====
  function renderOcrSettings() {
    const s = Ocr.getSettings();
    $('#ocr-api-key').value = s.apiKey || '';
    $('#ocr-provider').value = s.provider || 'qwen';
    $('#ocr-mode').value = s.mode || 'cloud';
    updateProviderUI();
  }

  function updateProviderUI() {
    const provider = $('#ocr-provider').value || 'qwen';
    const cfg = Ocr.PROVIDER_CONFIG[provider] || Ocr.PROVIDER_CONFIG.qwen;
    // 更新 API Key 标签与占位符
    $('#ocr-api-key-label').textContent = cfg.label + ' API Key';
    $('#ocr-api-key').placeholder = cfg.keyHint;
    // 更新模型下拉框选项
    const modelSel = $('#ocr-model');
    const oldVal = modelSel.value;
    modelSel.innerHTML = '';
    cfg.models.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.value;
      opt.textContent = m.label;
      modelSel.appendChild(opt);
    });
    // 尽量保留旧值，否则默认第一个
    const hasOld = Array.from(modelSel.options).some(o => o.value === oldVal);
    modelSel.value = hasOld ? oldVal : cfg.models[0].value;
    updateOcrTip();
  }

  function updateOcrTip() {
    const s = Ocr.getSettings();
    const providerLabel = (Ocr.PROVIDER_CONFIG[s.provider] || Ocr.PROVIDER_CONFIG.qwen).label;
    const modeName = {
      cloud: '云端优先（' + providerLabel + ' → 本地深度学习 → Tesseract）',
      'local-first': '本地优先（本地深度学习 → ' + providerLabel + ' → Tesseract）',
      'cloud-only': '仅云端（失败即报错）',
      'local-only': '仅本地（深度学习 → Tesseract）'
    }[s.mode] || '';
    const keyState = s.apiKey ? '已配置' : '未配置（将自动降级本地识别）';
    $('#ocr-settings-tip').textContent = '当前模式：' + modeName + ' ｜ API Key：' + keyState;
  }

  function setupOcrSettings() {
    const btn = $('#btn-save-ocr-settings');
    if (!btn) return;
    btn.addEventListener('click', () => {
      Ocr.saveSettings({
        apiKey: $('#ocr-api-key').value.trim(),
        provider: $('#ocr-provider').value,
        mode: $('#ocr-mode').value,
        model: $('#ocr-model').value
      });
      updateOcrTip();
      toast('OCR 设置已保存', 'success');
    });
    $('#ocr-mode').addEventListener('change', updateOcrTip);
    $('#ocr-provider').addEventListener('change', updateProviderUI);
  }

  // ===== 克制数据设置 =====
  function renderCounterSettings() {
    // 兵种克制表
    const table = $('#unit-counter-table');
    table.innerHTML = '';
    const t = el('table', null);
    const thead = el('thead', null);
    const hr = el('tr', null);
    ['兵种', '克制', '被克制'].forEach(h => hr.appendChild(el('th', null, h)));
    thead.appendChild(hr);
    t.appendChild(thead);
    const tbody = el('tbody', null);
    Object.keys(UNIT_COUNTER).forEach(u => {
      if (u === '其他') return;
      const rule = UNIT_COUNTER[u];
      const tr = el('tr', null);
      tr.appendChild(el('td', null, u));
      tr.appendChild(el('td', 'strong', rule.beat || '—'));
      tr.appendChild(el('td', 'weak', rule.lose || '—'));
      tbody.appendChild(tr);
    });
    t.appendChild(tbody);
    table.appendChild(t);

    // 队伍类型克制列表
    const list = $('#teamtype-list');
    list.innerHTML = '';
    const counters = Store.getTeamTypeCounters();
    setTeamTypeCounters(counters);
    counters.forEach(c => list.appendChild(buildTeamTypeCard(c)));
  }

  function buildTeamTypeCard(counter) {
    const card = el('div', 'teamtype-card');
    const head = el('div', 'teamtype-card-head');
    head.appendChild(el('span', 'teamtype-name', counter.teamType));
    const actions = el('div', 'teamtype-card-actions', '');
    const btnDel = el('button', 'btn btn-danger', '删除');
    btnDel.addEventListener('click', () => {
      if (confirm('删除队伍类型「' + counter.teamType + '」？')) {
        const list = Store.getTeamTypeCounters().filter(x => x.teamType !== counter.teamType);
        Store.saveTeamTypeCounters(list);
        renderCounterSettings();
      }
    });
    actions.appendChild(btnDel);
    head.appendChild(actions);
    card.appendChild(head);

    const links = el('div', 'teamtype-links');
    const beatBlock = el('div', 'link-block');
    beatBlock.appendChild(el('span', 'lb-title', '克制：'));
    const beatTags = el('div', 'lb-tags');
    const allTypes = Store.getTeamTypeCounters().map(x => x.teamType);
    allTypes.forEach(tp => {
      if (tp === counter.teamType) return;
      const tag = el('span', 'link-tag beat' + (counter.beats.includes(tp) ? ' selected' : ''), tp);
      tag.addEventListener('click', () => toggleCounterRelation(counter.teamType, tp, 'beats'));
      beatTags.appendChild(tag);
    });
    beatBlock.appendChild(beatTags);
    links.appendChild(beatBlock);

    const lostBlock = el('div', 'link-block');
    lostBlock.appendChild(el('span', 'lb-title', '被克制：'));
    const lostTags = el('div', 'lb-tags');
    allTypes.forEach(tp => {
      if (tp === counter.teamType) return;
      const tag = el('span', 'link-tag lost' + (counter.lostBy.includes(tp) ? ' selected' : ''), tp);
      tag.addEventListener('click', () => toggleCounterRelation(counter.teamType, tp, 'lostBy'));
      lostTags.appendChild(tag);
    });
    lostBlock.appendChild(lostTags);
    links.appendChild(lostBlock);
    card.appendChild(links);
    return card;
  }

  function toggleCounterRelation(type, target, key) {
    const counters = Store.getTeamTypeCounters();
    const c = counters.find(x => x.teamType === type);
    if (!c) return;
    if (c[key].includes(target)) {
      c[key] = c[key].filter(x => x !== target);
    } else {
      c[key].push(target);
    }
    Store.saveTeamTypeCounters(counters);
    renderCounterSettings();
    toast('已更新克制关系', 'success');
  }

  // ===== 事件绑定 =====
  function bindEvents() {
    $$('.nav-btn').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));
    $('#team-search').addEventListener('input', renderTeamList);
    $('#team-filter-side').addEventListener('change', renderTeamList);
    $('#btn-clear-teams').addEventListener('click', () => {
      if (confirm('确认清空全部队伍数据？此操作不可恢复！')) {
        Store.clearTeams();
        renderTeamList();
        toast('已清空队伍库', 'success');
      }
    });
    $('#member-search').addEventListener('input', renderMemberList);
    $('#btn-add-member').addEventListener('click', () => openMemberEditor(null));
    $('#btn-add-teamtype').addEventListener('click', () => {
      const name = $('#teamtype-name').value.trim();
      if (!name) { toast('请输入类型名称', 'error'); return; }
      const counters = Store.getTeamTypeCounters();
      if (counters.some(c => c.teamType === name)) { toast('该类型已存在', 'error'); return; }
      counters.push({ teamType: name, beats: [], lostBy: [] });
      Store.saveTeamTypeCounters(counters);
      $('#teamtype-name').value = '';
      renderCounterSettings();
      toast('已添加类型', 'success');
    });
    $('#analyze-my-team').addEventListener('change', () => updateTeamPreview('my'));
    $('#analyze-enemy-team').addEventListener('change', () => updateTeamPreview('enemy'));
    $('#btn-analyze').addEventListener('click', runAnalyze);
  }

  // ===== 初始化 =====
  async function init() {
    await Store.init();
    setupCapture();
    bindEvents();
    setupOcrSettings();
    initDragSort('#my-generals');
    initDragSort('#enemy-generals');
    switchView('capture');
    buildGeneralDatalist();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
