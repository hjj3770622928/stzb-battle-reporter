/**
 * OCR 识别模块（三层引擎）
 *
 * 引擎优先级（由设置中的识别模式决定）：
 *  1. 通义千问 VL 大模型（云端，识别率最高，能理解战报排版语义）
 *  2. PaddleOCR.js 本地深度学习（离线，识别率远高于 Tesseract）
 *  3. Tesseract.js 本地传统 OCR（离线兜底）
 *
 * 识别模式：
 *  - cloud       云端优先（默认）：qwen → paddle → tesseract
 *  - local-first 本地优先：paddle → qwen → tesseract
 *  - cloud-only  仅云端：qwen
 *  - local-only  仅本地：paddle → tesseract
 *
 * 返回统一结构：{ mine: [{name,unit,level},x3], enemy: [...x3], engine: 'qwen'|'paddle'|'tesseract' }
 * 顺序固定：mine/enemy 内部均为 [前锋, 中军, 大营]（与前端录入行一致）
 */
const Ocr = {
  _worker: null,
  _initPromise: null,
  _paddlePromise: null,
  _sessionId: null,      // 当前识别会话 id
  _imageName: '',        // 当前识别图片名
  _engineReport: [],     // 各引擎尝试报告
  _logQueue: Promise.resolve(), // 串行上报队列（保证日志顺序）

  // ==================== 后台日志上报 ====================

  /**
   * POST 上报（串行排队，不阻塞识别流程）
   */
  _post(url, body) {
    this._logQueue = this._logQueue.then(() =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).catch(() => { /* 后台不可用时静默 */ })
    );
    return this._logQueue;
  },

  /**
   * 上报一条阶段日志
   * @param {'info'|'stage'|'success'|'warn'|'error'} level
   * @param {string} stage 引擎/阶段名
   * @param {string} message 描述
   */
  _log(level, stage, message, dur) {
    if (!this._sessionId) return;
    this._post('/api/ocr/log', { session: this._sessionId, level, stage, message, dur: dur || 0 });
  },

  _beginSession(imageName) {
    this._sessionId = 'ocr_' + Date.now() + '_' + Math.floor(Math.random() * 1e5);
    this._imageName = imageName || '';
    this._engineReport = [];
    this._post('/api/ocr/session/start', { session: this._sessionId, imageName: this._imageName });
  },

  _finishSession({ success, engine, durationMs, error, mine, enemy }) {
    if (!this._sessionId) return;
    this._post('/api/ocr/history', {
      session: this._sessionId,
      imageName: this._imageName,
      engine: engine || '',
      success: !!success,
      durationMs: durationMs || 0,
      error: error || '',
      engines: this._engineReport,
      mine: mine || [],
      enemy: enemy || []
    });
  },

  // ==================== 设置存取 ====================
  _settingsKey: 'stzb_ocr_settings',
  defaultSettings: { apiKey: '', mode: 'cloud', provider: 'qwen', model: 'qwen-vl-plus' },

  /**
   * 云端服务商配置
   */
  PROVIDER_CONFIG: {
    qwen: {
      label: '通义千问',
      models: [
        { value: 'qwen-vl-plus', label: 'qwen-vl-plus（低价，推荐）' },
        { value: 'qwen-vl-max', label: 'qwen-vl-max（更强，略贵）' }
      ],
      keyHint: 'sk-...（阿里云百炼平台获取）'
    },
    deepseek: {
      label: 'DeepSeek（文字解析）',
      models: [
        { value: 'deepseek-chat', label: 'deepseek-chat（推荐）' },
        { value: 'deepseek-reasoner', label: 'deepseek-reasoner（推理版）' }
      ],
      keyHint: 'sk-...（DeepSeek 开放平台获取）'
    }
  },

  getSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(this._settingsKey) || '{}');
      return Object.assign({}, this.defaultSettings, s);
    } catch (e) {
      return Object.assign({}, this.defaultSettings);
    }
  },

  saveSettings(partial) {
    const next = Object.assign(this.getSettings(), partial);
    localStorage.setItem(this._settingsKey, JSON.stringify(next));
    return next;
  },

  // ==================== Tesseract 引擎 ====================
  async init() {
    if (this._worker) return this._worker;
    if (this._initPromise) return this._initPromise;
    this._initPromise = (async () => {
      if (typeof Tesseract === 'undefined') {
        throw new Error('Tesseract.js 未加载，请刷新页面重试');
      }
      const worker = await Tesseract.createWorker('chi_sim', 1, {
        workerPath: '/tesseract/worker.min.js',
        corePath: '/tesseract-core',
        langPath: '/lang'
      });
      // PSM 6 = 假设单一统一文本块；游戏截图小区域用此模式更稳
      await worker.setParameters({
        tessedit_pageseg_mode: '6',
        preserve_interword_spaces: '1'
      });
      this._worker = worker;
      return worker;
    })();
    return this._initPromise;
  },

  async terminate() {
    if (this._worker) {
      try { await this._worker.terminate(); } catch (e) {}
      this._worker = null;
      this._initPromise = null;
    }
  },

  /**
   * 图片预处理：放大 + 灰度 + 自适应阈值二值化（黑字白底）
   */
  preprocess(img) {
    const canvas = document.createElement('canvas');
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    const maxDim = 2400;
    const scale = Math.min(3, maxDim / Math.max(w, h));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);

    const imageData = ctx.getImageData(0, 0, w, h);
    const d = imageData.data;
    const gray = new Float32Array(w * h);

    // 1) 灰度化
    for (let i = 0; i < w * h; i++) {
      gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    }

    // 2) 计算局部均值（积分图加速）
    const block = Math.max(15, Math.round(Math.min(w, h) / 20));
    const sum = new Float32Array((w + 1) * (h + 1));
    for (let y = 1; y <= h; y++) {
      let rowSum = 0;
      for (let x = 1; x <= w; x++) {
        rowSum += gray[(y - 1) * w + (x - 1)];
        sum[y * (w + 1) + x] = sum[(y - 1) * (w + 1) + x] + rowSum;
      }
    }

    // 3) 自适应阈值二值化（Sauvola 变体）
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - block), y1 = Math.max(0, y - block);
        const x2 = Math.min(w - 1, x + block), y2 = Math.min(h - 1, y + block);
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);
        const s1 = sum[y1 * (w + 1) + x1];
        const s2 = sum[y1 * (w + 1) + x2 + 1];
        const s3 = sum[(y2 + 1) * (w + 1) + x1];
        const s4 = sum[(y2 + 1) * (w + 1) + x2 + 1];
        const mean = (s4 - s2 - s3 + s1) / count;

        const idx = y * w + x;
        const val = gray[idx];
        // 深色背景上浅色字 => 反转为黑字白底
        const out = val > mean * 0.92 ? 0 : 255;
        d[idx * 4] = d[idx * 4 + 1] = d[idx * 4 + 2] = out;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  },

  /**
   * 识别单张图片（小区域），返回带坐标文本行
   * @param {*} image 图像源（Canvas/Image）
   * @param {object} [opts] { psm: 3 } 临时切换到指定 PSM（识别后恢复默认 6）
   *   - PSM 3（全图/多区域排版）：战法统计等横屏多区域截图分块更准
   *   - PSM 6（单一文本块）：切好的单卡片小区域识别更稳（默认）
   */
  async recognizeLines(image, opts = {}) {
    const worker = await this.init();
    if (opts.psm) {
      await worker.setParameters({ tessedit_pageseg_mode: String(opts.psm) });
    }
    const { data } = await worker.recognize(image, {}, { blocks: true });
    if (opts.psm) {
      await worker.setParameters({ tessedit_pageseg_mode: '6' });
    }
    const lines = [];

    const collect = (blocks) => {
      for (const b of blocks || []) {
        if (b.paragraphs) collect(b.paragraphs);
        if (b.lines) {
          for (const ln of b.lines) {
            const text = (ln.text || '').trim();
            if (!text) continue;
            const bb = ln.bbox || {};
            lines.push({
              text,
              x: bb.x0 || 0, y: bb.y0 || 0,
              x1: bb.x1 || 0, y1: bb.y1 || 0,
              cx: ((bb.x0 || 0) + (bb.x1 || 0)) / 2,
              cy: ((bb.y0 || 0) + (bb.y1 || 0)) / 2,
              conf: (ln.confidence || 0)
            });
          }
        }
      }
    };
    collect(data.blocks);
    return lines;
  },

  /**
   * 按战报布局将图片切成 6 个武将卡片区域分别识别
   */
  async recognizeRegions(img) {
    const W = img.naturalWidth || img.width;
    const H = img.naturalHeight || img.height;

    // 战报武将横向排列：
    //   左方（我方）：x 小→大 = 大营→中军→前锋
    //   右方（敌方）：x 小→大 = 前锋→中军→大营
    const regions = [
      // 我方（左侧）
      { side: 'mine', pos: '大营', x: 0.03, y: 0.18, w: 0.14, h: 0.55 },
      { side: 'mine', pos: '中军', x: 0.18, y: 0.18, w: 0.14, h: 0.55 },
      { side: 'mine', pos: '前锋', x: 0.33, y: 0.18, w: 0.14, h: 0.55 },
      // 敌方（右侧）
      { side: 'enemy', pos: '前锋', x: 0.53, y: 0.18, w: 0.14, h: 0.55 },
      { side: 'enemy', pos: '中军', x: 0.68, y: 0.18, w: 0.14, h: 0.55 },
      { side: 'enemy', pos: '大营', x: 0.83, y: 0.18, w: 0.14, h: 0.55 }
    ];

    const results = { mine: [], enemy: [] };

    for (const reg of regions) {
      const x = Math.round(reg.x * W);
      const y = Math.round(reg.y * H);
      const w = Math.round(reg.w * W);
      const h = Math.round(reg.h * H);

      const subRaw = document.createElement('canvas');
      subRaw.width = w;
      subRaw.height = h;
      subRaw.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
      const sub = this.preprocessRegion(subRaw, 3.5);
      const lines = await this.recognizeLines(sub);
      const parsed = this.parseGeneral(lines);
      parsed._pos = reg.pos;
      parsed._side = reg.side;
      results[reg.side].push(parsed);
    }

    // 按 大营/中军/前锋 排序后统一 reverse，得到前端顺序 [前锋, 中军, 大营]
    const order = { '大营': 0, '中军': 1, '前锋': 2 };
    results.mine.sort((a, b) => order[a._pos] - order[b._pos]);
    results.enemy.sort((a, b) => order[a._pos] - order[b._pos]);
    results.mine.reverse();
    results.enemy.reverse();

    return results;
  },

  /**
   * 区域单独预处理：放大 + 灰度 + 自适应二值化（可指定更大放大倍率）
   */
  preprocessRegion(img, scale = 3) {
    const canvas = document.createElement('canvas');
    let w = img.width;
    let h = img.height;
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);

    const imageData = ctx.getImageData(0, 0, w, h);
    const d = imageData.data;
    const gray = new Float32Array(w * h);

    for (let i = 0; i < w * h; i++) {
      gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    }

    // 积分图求局部均值
    const block = Math.max(11, Math.round(Math.min(w, h) / 16));
    const sum = new Float32Array((w + 1) * (h + 1));
    for (let y = 1; y <= h; y++) {
      let rowSum = 0;
      for (let x = 1; x <= w; x++) {
        rowSum += gray[(y - 1) * w + (x - 1)];
        sum[y * (w + 1) + x] = sum[(y - 1) * (w + 1) + x] + rowSum;
      }
    }

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const x1 = Math.max(0, x - block), y1 = Math.max(0, y - block);
        const x2 = Math.min(w - 1, x + block), y2 = Math.min(h - 1, y + block);
        const count = (x2 - x1 + 1) * (y2 - y1 + 1);
        const s1 = sum[y1 * (w + 1) + x1];
        const s2 = sum[y1 * (w + 1) + x2 + 1];
        const s3 = sum[(y2 + 1) * (w + 1) + x1];
        const s4 = sum[(y2 + 1) * (w + 1) + x2 + 1];
        const mean = (s4 - s2 - s3 + s1) / count;

        const idx = y * w + x;
        const val = gray[idx];
        // 游戏截图常见白字/金字在深色背景 => 反转为黑字白底
        const out = val > mean * 0.90 ? 0 : 255;
        d[idx * 4] = d[idx * 4 + 1] = d[idx * 4 + 2] = out;
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas;
  },

  /**
   * 解析一组文本行为一个武将的信息
   */
  parseGeneral(lines) {
    let name = '';
    let unit = '';
    let level = '';
    let rawTexts = [];

    for (const ln of lines) {
      const t = ln.text;
      rawTexts.push(t);

      // 兵种（优先级高，一行一行匹配）
      if (!unit) {
        const u = normalizeUnit(t);
        if (u) unit = u;
      }

      // 等级：Lv.数字 / LV数字 / 数字级
      if (!level) {
        const lvMatch = t.match(/[L|I][V|v]?\.?\s*(\d{1,2})/i)
          || t.match(/(\d{1,2})\s*级/)
          || t.match(/等级[:：]?\s*(\d{1,2})/);
        if (lvMatch) level = lvMatch[1];
      }
    }

    // 武将名：在所有原始文本中找最佳匹配
    // 1) 先尝试整行匹配
    for (const t of rawTexts) {
      const cand = matchGeneralName(t);
      if (cand) { name = cand; break; }
    }
    // 2) 再尝试从中文字符串里提取 2-4 字做模糊匹配
    if (!name) {
      for (const t of rawTexts) {
        const segs = t.match(/[\u4e00-\u9fa5]{2,4}/g) || [];
        for (const seg of segs) {
          const cand = matchGeneralName(seg);
          if (cand) { name = cand; break; }
        }
        if (name) break;
      }
    }
    // 3) 编辑距离兜底（OCR 常少/多笔画）
    if (!name) {
      for (const t of rawTexts) {
        const cand = fuzzyMatchGeneral(t, 0.5);
        if (cand) { name = cand; break; }
      }
    }
    // 4) 并列歧义时取第一个候选（如 "夏侯怀" → "夏侯惇"），避免武将名空白
    if (!name) {
      for (const t of rawTexts) {
        const cand = fuzzyMatchGeneral(t, 0.5, true);
        if (cand) { name = cand; break; }
      }
    }

    return { name, unit, level };
  },

  // ==================== 布局类型检测 & 战法统计解析 ====================

  /**
   * 检测截图布局类型：'battle'（战报对战，左右横排 6 将） 或 'tactics'（战法统计，上下竖排 6 将）
   * 战法统计界面特征：左侧导航含"战法统计"、大量"X次"（战法释放次数）、
   * 多处"杀伤"、位置标签（大营/中军/前锋）、几乎没有兵种词汇。
   * 注意：电脑横屏截图时位置标签常为竖排文字，Tesseract 识别不出，
   * 因此放宽为「次数+杀伤足够多，且无兵种词」即判为 tactics（横屏或普攻行多时更确信）。
   * @param {Array} lines OCR 文本行
   * @param {number} W 画布宽度
   * @param {number} H 画布高度
   */
  detectLayoutType(lines, W, H) {
    const allText = lines.map(l => l.text).join(' ');
    // 强特征：战法统计导航标签
    if (allText.includes('战法统计')) return 'tactics';
    // 次强特征：战法统计界面典型元素组合
    const ciCount = (allText.match(/\d+\s*次/g) || []).length;
    const shaCount = (allText.match(/杀伤/g) || []).length;
    const posCount = (allText.match(/大营|中军|前锋/g) || []).length;
    const puCount = (allText.match(/普通攻击/g) || []).length;
    const hasUnitWord = ['步兵', '弓兵', '骑兵', '枪兵', '弩兵', '重骑兵'].some(u => allText.includes(u));
    const isWide = W > H * 1.2;
    if (ciCount >= 4 && shaCount >= 2 && !hasUnitWord) {
      if (posCount >= 4 || puCount >= 4 || isWide) return 'tactics';
    }
    return 'battle';
  },

  /**
   * 解析战法统计界面（竖向布局）
   * 上半部分我方 3 将（大营→中军→前锋），下半部分敌方 3 将（前锋→中军→大营）。
   * @param {Array} lines 全图 OCR 文本行（含坐标 cx/cy）
   * @param {number} W 预处理后画布宽度
   * @param {number} H 预处理后画布高度
   * @returns {{mine:[], enemy:[]}} 每侧元素顺序统一为 [前锋, 中军, 大营]
   */
  parseTacticsReport(lines, W, H) {
    const POS_RE = /(大营|中军|前锋)/;
    const POS_ORDER = { '前锋': 0, '中军': 1, '大营': 2 };
    const EXCLUDE_SKILLS = ['普通攻击', '普攻', '武将统计', '战法统计', '分享', '杀伤', '伤害', '级别', '等级', '进入战斗', '战斗结果'];
    if (H < W) this._log('warn', 'tactics', '截图疑似横屏，战法统计竖向布局解析可能不准（建议使用竖屏截图）');

    // 1. 收集卡片锚点：优先"战法行"（含释放次数"X次"/"杀伤"或品质符号 S/A/B/5 开头）
    //    每张武将卡片至少有一行战法（PSM 3 下 1 行 = 1 个战法；PSM 6 下 1 行含多个战法）。
    //    位置标签（大营/中军/前锋）常为竖排文字识别不出，不作为必要锚点，仅辅助记录。
    const anchors = [];
    for (const ln of lines) {
      const t = (ln.text || '').trim();
      if (!t) continue;
      const hasCi = /\d+\s*次/.test(t);
      const hasSha = /杀伤/.test(t);
      const hasQual = /^(?:[SAB5]\s*)[\u4e00-\u9fa5]{2,6}/.test(t);
      if (!hasCi && !hasSha && !hasQual) continue;
      const posM = t.match(POS_RE);
      anchors.push({ pos: posM ? posM[1] : '', cy: ln.cy, text: t });
    }
    anchors.sort((a, b) => a.cy - b.cy);

    // 2. 分组：按"相邻战法行间距"聚类成卡片。
    //    卡内行距（同卡 2~4 个战法行）约 20~40，卡间距约 60~280，
    //    用行距中位数×2.2 作阈值（兼顾 PSM3 紧凑卡距与 PSM6 宽松卡距）
    const gaps = [];
    for (let i = 1; i < anchors.length; i++) gaps.push(anchors[i].cy - anchors[i - 1].cy);
    let gapT = H * 0.02;
    if (gaps.length) {
      const sortedGaps = gaps.slice().sort((a, b) => a - b);
      gapT = Math.max(sortedGaps[Math.floor(sortedGaps.length / 2)] * 2.2, H * 0.02);
    }
    const cards = [];
    for (const a of anchors) {
      const last = cards[cards.length - 1];
      if (last && a.cy - last.maxCy < gapT) {
        last.lines.push(a);
        last.maxCy = a.cy;
        last.cyAvg = (last.cyAvg * (last.lines.length - 1) + a.cy) / last.lines.length;
        if (a.pos) last.pos = last.pos || a.pos;
      } else {
        cards.push({ lines: [a], minCy: a.cy, maxCy: a.cy, cyAvg: a.cy, pos: a.pos || '' });
      }
    }

    // 卡片不足 4 张时无法可靠解析
    if (cards.length < 4) {
      this._log('warn', 'tactics', '战法行锚点过少（' + cards.length + '），无法解析战法统计');
      return { mine: [], enemy: [] };
    }

    // 3. 卡片头部范围：本卡最上方战法行（minCy）之上 headH 高度内为头部（位置标签/名字/等级）
    const headH = Math.max(50, Math.min(90, H * 0.05));

    // 4. 解析每张卡片：位置标签 + 等级 + 战法 + 武将名
    const parseZone = (zone) => {
      // 头部行：位于本卡第一行战法（minCy）上方 headH 范围内
      const headLines = lines.filter(ln => ln.cy >= zone.minCy - headH && ln.cy < zone.minCy);
      // 战法行：本卡锚点行
      const skillLines = zone.lines;
      const rawTexts = headLines.map(l => l.text);
      let name = '';
      let level = '';

      // 位置标签（头部行；锚点行已带则直接采用）
      let pos = zone.pos;
      if (!pos) {
        for (const t of rawTexts) {
          const pm = t.match(POS_RE);
          if (pm) { pos = pm[1]; break; }
        }
      }

      // 等级：Lv.数字 / 等级:数字 / 数字级
      for (const t of rawTexts) {
        if (level) break;
        const lvMatch = t.match(/[Ll][Vv][.．]?\s*(\d{1,2})/i)
          || t.match(/等级[:：]?\s*(\d{1,2})/i)
          || t.match(/^(\d{1,2})\s*级/);
        if (lvMatch) level = lvMatch[1];
      }

      // 战法（从战法行提取，最多 3 个，排除普攻/导航等噪音）
      const skills = [];
      const pushSkill = (sname) => {
        const s = (sname || '').replace(/[\s·]+/g, '').trim();
        if (!s || s.length < 2) return false;
        if (EXCLUDE_SKILLS.some(x => s.includes(x))) return false;
        if (skills.includes(s)) return false;
        if (name && s === name) return false;
        skills.push(s);
        return true;
      };
      for (const ln of skillLines) {
        if (skills.length >= 3) break;
        const t = ln.text;
        // 优先品质模式：[S/A/B/5] 战法名 X次
        let sm = t.match(/[SAB5]\s*([\u4e00-\u9fa5]{2,6})\s+\d+\s*次/);
        if (sm && pushSkill(sm[1])) continue;
        // 宽松模式：中文2-4字 + 数字次
        sm = t.match(/([\u4e00-\u9fa5]{2,4})\s+(\d+)\s*次/);
        if (sm && !/普通|杀伤|伤害|统计|分享|战法/.test(sm[1])) {
          pushSkill(sm[1]);
        }
      }

      // 武将名：三层匹配（整行 → 中文串 → 编辑距离）
      for (const t of rawTexts) {
        const cand = matchGeneralName(t);
        if (cand) { name = cand; break; }
      }
      if (!name) {
        for (const t of rawTexts) {
          const segs = t.match(/[\u4e00-\u9fa5]{2,4}/g) || [];
          for (const seg of segs) {
            const cand = matchGeneralName(seg);
            if (cand) { name = cand; break; }
          }
          if (name) break;
        }
      }
      if (!name) {
        for (const t of rawTexts) {
          const cand = fuzzyMatchGeneral(t, 0.5);
          if (cand) { name = cand; break; }
        }
      }
      // 并列歧义时取第一个候选，避免武将名空白
      if (!name) {
        for (const t of rawTexts) {
          const cand = fuzzyMatchGeneral(t, 0.5, true);
          if (cand) { name = cand; break; }
        }
      }

      return { name, level, skills: skills.slice(0, 3), _pos: pos, _cyAvg: zone.cyAvg };
    };

    const allParsed = cards.map(parseZone);

    // 5. 按卡片中心 Y 区分我方（上半）/ 敌方（下半），并按 [前锋, 中军, 大营] 排序
    //    位置标签缺失的卡片（如 OCR 漏检），按阵营内从上到下顺序推断补位：
    //    我方 y 小→大 = 大营→中军→前锋；敌方 y 小→大 = 前锋→中军→大营
    const toSide = (parsedList, isEnemy) => {
      const list = parsedList.slice().sort((a, b) => a._cyAvg - b._cyAvg);
      const used = new Set(list.filter(g => g._pos).map(g => g._pos));
      // 阵营内 y 从上到下对应的位置顺序（我方 大营→中军→前锋，敌方 前锋→中军→大营）
      const posSeq = isEnemy ? ['前锋', '中军', '大营'] : ['大营', '中军', '前锋'];
      let ai = 0;
      for (const g of list) {
        if (!g._pos) {
          while (ai < posSeq.length && used.has(posSeq[ai])) ai++;
          if (ai < posSeq.length) g._pos = posSeq[ai++];
        }
      }
      return list
        .filter(g => g.name || g.skills.length)
        .sort((a, b) => POS_ORDER[a._pos] - POS_ORDER[b._pos])
        .map(({ name, level, skills, _pos }) => ({ name, level, skills, pos: _pos }));
    };

    const mine = toSide(allParsed.filter((_, i) => cards[i].cyAvg < H / 2), false);
    const enemy = toSide(allParsed.filter((_, i) => cards[i].cyAvg >= H / 2), true);

    return { mine, enemy };
  },

  // ==================== 引擎 1：通义千问 VL（云端） ====================

  /**
   * 图片压缩为 base64 dataURL（控制请求体积与费用）
   */
  toCompressedDataURL(img, maxDim = 1280, quality = 0.85) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const cw = Math.round(w * scale);
    const ch = Math.round(h * scale);
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    c.getContext('2d').drawImage(img, 0, 0, cw, ch);
    return c.toDataURL('image/jpeg', quality);
  },

  /**
   * 校正大模型返回的武将名/兵种
   */
  _correctGeneral(g) {
    const rawName = g && g.name;
    let name = '';
    if (rawName && rawName !== '未知' && String(rawName).trim()) {
      name = matchGeneralName(String(rawName).trim()) || fuzzyMatchGeneral(String(rawName).trim(), 0.5) || String(rawName).trim();
    }
    const unit = normalizeUnit((g && g.unit) || '') || '';
    const lv = g && g.level != null ? String(g.level).replace(/[^\d]/g, '') : '';
    const skills = (g && Array.isArray(g.skills))
      ? g.skills.map(s => String(s || '').trim()).filter(Boolean).slice(0, 3)
      : [];
    return { name, unit, level: lv, skills };
  },

  /**
   * 归一化大模型返回的一侧 3 将（模型按 大营→中军→前锋 顺序返回）
   */
  _normalizeCloudSide(list) {
    // 转为前端顺序 [前锋, 中军, 大营]
    const arr = (Array.isArray(list) ? list.slice() : []).reverse();
    while (arr.length < 3) arr.push({});
    return arr.map(g => this._correctGeneral(g));
  },

  async recognizeWithCloud(img) {
    const s = this.getSettings();
    if (!s.apiKey) {
      const providerLabel = (this.PROVIDER_CONFIG[s.provider] || this.PROVIDER_CONFIG.qwen).label;
      throw new Error('未配置 ' + providerLabel + ' API Key（请在设置页填写）');
    }
    // DeepSeek 官方 API 是纯文本模型，不支持图片 → 走「本地 OCR 提取文字 + DeepSeek 文本解析」混合流程
    if (s.provider === 'deepseek') {
      return this.recognizeWithDeepSeek(img);
    }
    const dataUrl = this.toCompressedDataURL(img);
    const providerLabel = (this.PROVIDER_CONFIG[s.provider] || this.PROVIDER_CONFIG.qwen).label;
    this._log('info', 'cloud', '图片压缩完成，准备上传云端...');
    this._log('info', 'cloud', '已上传云端（' + providerLabel + '），等待大模型响应（最多约 120 秒）...');

    const res = await fetch('/api/ocr/cloud', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: dataUrl,
        apiKey: s.apiKey,
        provider: s.provider || 'qwen',
        model: s.model || undefined
      })
    });

    this._log('info', 'cloud', '收到大模型响应，解析结果...');
    const json = await res.json().catch(() => ({ error: '服务器返回异常' }));
    if (!json.ok) throw new Error(json.error || '云端识别失败');
    const data = json.data;
    if (!data || (!data.mine && !data.enemy)) {
      throw new Error('云端返回格式异常：' + (json.raw || '').slice(0, 200));
    }
    return {
      mine: this._normalizeCloudSide(data.mine),
      enemy: this._normalizeCloudSide(data.enemy),
      engine: s.provider || 'qwen'
    };
  },

  /**
   * DeepSeek 混合识别：本地 PaddleOCR 提取带位置文字 → DeepSeek 文本模型整理 JSON
   * （复刻 DeepSeek 网页版"图片转文字再理解"的做法）
   */
  async recognizeWithDeepSeek(img) {
    const s = this.getSettings();
    if (!s.apiKey) throw new Error('未配置 DeepSeek API Key（请在设置页填写）');

    this._log('info', 'deepseek', 'DeepSeek 不支持直接读图，先用本地 PaddleOCR 提取文字（复刻网页版做法）...');
    let items;
    try {
      items = await this.paddleRecognize(img);
    } catch (e) {
      throw new Error('本地 OCR 提取失败，无法交给 DeepSeek 解析：' + e.message);
    }
    if (!items.length) throw new Error('本地 OCR 未识别出任何文字，DeepSeek 无法解析');

    const W = img.naturalWidth || img.width;
    const H = img.naturalHeight || img.height;
    // 每行标注左右/上下位置，帮助 DeepSeek 理解排版
    const lines = [];
    for (const it of items) {
      const side = it.cx < W / 2 ? '左(我方)' : '右(敌方)';
      const pos = it.cy < H * 0.33 ? '上' : (it.cy < H * 0.66 ? '中' : '下');
      lines.push('[' + side + '-' + pos + '] ' + it.text);
    }
    this._log('info', 'deepseek', '已提取 ' + lines.length + ' 个文本块（含位置），发送给 DeepSeek 整理...');

    const res = await fetch('/api/ocr/deepseek-parse', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey: s.apiKey,
        model: s.model || 'deepseek-chat',
        lines
      })
    });

    this._log('info', 'deepseek', '收到 DeepSeek 响应，解析结果...');
    const json = await res.json().catch(() => ({ error: '服务器返回异常' }));
    if (!json.ok) throw new Error(json.error || 'DeepSeek 解析失败');
    const data = json.data;
    if (!data || (!data.mine && !data.enemy)) {
      throw new Error('DeepSeek 返回格式异常：' + (json.raw || '').slice(0, 200));
    }
    return {
      mine: this._normalizeCloudSide(data.mine),
      enemy: this._normalizeCloudSide(data.enemy),
      engine: 'deepseek'
    };
  },

  // 兼容旧名（内部调用统一走 recognizeWithCloud）
  async recognizeWithQwen(img) {
    return this.recognizeWithCloud(img);
  },

  // ==================== 引擎 2：本地 PP-OCRv4（服务端 onnxruntime） ====================

  initPaddle() {
    // 新方案：本地 OCR 由服务端 onnxruntime-node + PP-OCRv4 提供，浏览器无需加载模型
    if (this._paddlePromise) return this._paddlePromise;
    this._paddlePromise = (async () => {
      this._log('info', 'paddle', '预热本地 PP-OCRv4 引擎（服务端 onnxruntime）...');
      try {
        const r = await fetch('/api/ocr/local/warmup', { method: 'POST' }).then(res => res.json());
        if (!r.ok) throw new Error(r.error || '预热失败');
        this._log('success', 'paddle', '本地 PP-OCRv4 引擎就绪');
      } catch (e) {
        this._paddlePromise = null;
        throw new Error('本地 OCR 引擎不可用：' + e.message);
      }
      return true;
    })();
    return this._paddlePromise;
  },

  /**
   * 本地 OCR（服务端 PP-OCRv4）：返回带坐标的文本行 + 缩放后实际尺寸
   */
  async paddleRecognize(img) {
    const W = img.naturalWidth || img.width;
    const H = img.naturalHeight || img.height;
    const maxDim = 2400;
    const scale = Math.min(1, maxDim / Math.max(W, H));
    const sw = Math.max(1, Math.round(W * scale)); // 缩放后宽度（服务端坐标系）
    const sh = Math.max(1, Math.round(H * scale));

    const dataUrl = this.toCompressedDataURL(img, maxDim, 0.92);
    this._log('info', 'paddle', '上传图片到本地 OCR 服务（onnxruntime + PP-OCRv4）...');
    const res = await fetch('/api/ocr/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ imageBase64: dataUrl })
    });
    const json = await res.json();
    if (!json.ok) throw new Error(json.error || '本地 OCR 失败');
    const items = (json.items || []).map(it => ({
      text: it.text || '',
      x0: it.x || 0, y0: it.y || 0,
      x1: (it.x || 0) + (it.width || 0), y1: (it.y || 0) + (it.height || 0),
      cx: it.cx || 0, cy: it.cy || 0,
      conf: it.conf || 0
    })).filter(it => it.text.trim());
    return { items, width: sw, height: sh };
  },

  /**
   * 将 PP-OCRv4 文本行按 左/右、大营/中军/前锋 分组解析
   * 战报为横向排列：
   *   左方（我方）：x 小→大 = 大营→中军→前锋
   *   右方（敌方）：x 小→大 = 前锋→中军→大营
   * 分卡策略：先找"武将名锚点"（文本能匹配武将库的），用最大间隙法聚成 3 簇，
   * 以相邻锚点中点做卡片分界 —— 比固定三等分更贴合实际布局，避免等级等文本分错卡。
   */
  parsePaddleLayout(items, W) {
    const mineItems = items.filter(it => it.cx < W / 2);
    const enemyItems = items.filter(it => it.cx >= W / 2);

    // 判断文本是否可能是武将名锚点（排除数字、位置标签、UI 文本）
    const isAnchorText = (t) => {
      if (!t || t.length < 2 || t.length > 4) return false;
      if (/\d/.test(t)) return false;
      if (/兵力|等级|Lv|LV|获得|分享|收藏|战况|回合|士气|准备|攻战|统计|地点|详情|战斗|大营|中军|前锋/.test(t)) return false;
      return !!matchGeneralName(t) || !!fuzzyMatchGeneral(t, 0.5, true);
    };

    const extractThree = (arr, x0, x1) => {
      const anchors = arr.filter(it => isAnchorText(it.text)).sort((a, b) => a.cx - b.cx);
      if (anchors.length >= 3) {
        // 最大间隙法：找相邻锚点间最大的 2 个空隙作分界，聚成 3 簇
        const gaps = [];
        for (let i = 1; i < anchors.length; i++) {
          gaps.push({ idx: i - 1, gap: anchors[i].cx - anchors[i - 1].cx });
        }
        gaps.sort((a, b) => b.gap - a.gap);
        const cutIdx = [gaps[0].idx, gaps[1].idx].sort((a, b) => a - b);
        const b1 = (anchors[cutIdx[0]].cx + anchors[cutIdx[0] + 1].cx) / 2;
        const b2 = (anchors[cutIdx[1]].cx + anchors[cutIdx[1] + 1].cx) / 2;
        return [
          this.parseGeneral(arr.filter(it => it.cx >= x0 && it.cx < b1)),
          this.parseGeneral(arr.filter(it => it.cx >= b1 && it.cx < b2)),
          this.parseGeneral(arr.filter(it => it.cx >= b2 && it.cx < x1))
        ];
      }
      // 锚点不足时退回三等分
      const seg = (x1 - x0) / 3;
      const res = [];
      for (let i = 0; i < 3; i++) {
        const lo = x0 + i * seg;
        const hi = x0 + (i + 1) * seg + 0.001;
        const chunk = arr.filter(it => it.cx >= lo && it.cx < hi);
        res.push(this.parseGeneral(chunk));
      }
      return res;
    };

    // 左方：x 小→大 = [大营, 中军, 前锋] → reverse 为前端顺序 [前锋, 中军, 大营]
    const mine = extractThree(mineItems, 0, W / 2).reverse();
    // 右方：x 小→大 = [前锋, 中军, 大营] → 已是前端顺序，无需 reverse
    const enemy = extractThree(enemyItems, W / 2, W);

    return { mine, enemy, engine: 'paddle' };
  },

  async recognizeWithPaddle(img) {
    this._log('info', 'paddle', '开始本地 PP-OCRv4 识别...');
    const { items, width } = await this.paddleRecognize(img);
    this._log('info', 'paddle', '本地识别完成，共 ' + items.length + ' 个文本块，正在归类左右双方...');
    return this.parsePaddleLayout(items, width);
  },

  // ==================== 引擎 3：Tesseract（本地兜底） ====================

  async _recognizeWithTesseract(img) {
    this._log('info', 'tesseract', '开始 Tesseract 兜底识别（加载中文语言包，首次约 10~20 秒）...');
    const regResult = await this.recognizeRegions(img);
    this._log('info', 'tesseract', 'Tesseract 识别完成，正在解析武将信息...');
    const nameCount = regResult.mine.filter(g => g.name).length
                    + regResult.enemy.filter(g => g.name).length;
    if (nameCount >= 3) {
      const clean = (arr) => arr.map(({ name, unit, level }) => ({ name, unit, level }));
      return { mine: clean(regResult.mine), enemy: clean(regResult.enemy), engine: 'tesseract' };
    }
    const full = await this._recognizeBattleFull(img);
    return { mine: full.mine, enemy: full.enemy, engine: 'tesseract' };
  },

  /**
   * 全图识别 fallback（旧逻辑保留）
   */
  async _recognizeBattleFull(img) {
    const canvas = this.preprocess(img);
    const lines = await this.recognizeLines(canvas, { psm: 3 });
    const W = canvas.width;
    const midX = W / 2;

    const usable = lines.filter(ln =>
      !(ln.text.includes('率土之滨') && ln.x < midX * 0.5 && ln.x1 > midX * 1.5)
    );

    // 左右分，按 x 排序
    const leftLines = usable.filter(ln => ln.cx < midX).sort((a, b) => a.cx - b.cx);
    const rightLines = usable.filter(ln => ln.cx >= midX).sort((a, b) => a.cx - b.cx);

    // 按 x 三等分提取武将
    const splitThree = (arr, x0, x1) => {
      const res = [];
      const seg = (x1 - x0) / 3;
      for (let i = 0; i < 3; i++) {
        const lo = x0 + i * seg;
        const hi = x0 + (i + 1) * seg + 0.001;
        const chunk = arr.filter(ln => ln.cx >= lo && ln.cx < hi);
        res.push(this.parseGeneral(chunk));
      }
      return res;
    };

    // 左方 x 小→大 = 大营→中军→前锋 → reverse 为 [前锋, 中军, 大营]
    const mine = splitThree(leftLines, 0, midX).reverse();
    // 右方 x 小→大 = 前锋→中军→大营 → 已是前端顺序
    const enemy = splitThree(rightLines, midX, W);

    return { mine, enemy };
  },

  clusterByY(lines) {
    if (lines.length === 0) return [];
    const sorted = [...lines].sort((a, b) => a.cy - b.cy);
    const groups = [];
    for (const ln of sorted) {
      let placed = false;
      for (const g of groups) {
        if (Math.abs(ln.cy - g.med) < 40) {
          g.items.push(ln);
          g.med = g.items.reduce((s, it) => s + it.cy, 0) / g.items.length;
          placed = true;
          break;
        }
      }
      if (!placed) groups.push({ med: ln.cy, items: [ln] });
    }
    return groups;
  },

  // ==================== 主识别入口（按模式调度） ====================

  /**
   * 尝试执行某个引擎，失败或结果为空则返回 null（不抛错），并记录日志与报告
   */
  async _tryEngine(name, label, fn) {
    const t0 = Date.now();
    this._log('stage', name, '开始' + label + '...');
    try {
      const r = await fn();
      if (r && (r.mine || r.enemy)) {
        const mine = Array.isArray(r.mine) ? r.mine : [];
        const enemy = Array.isArray(r.enemy) ? r.enemy : [];
        if (mine.some(g => g && g.name) || enemy.some(g => g && g.name)) {
          const dur = Date.now() - t0;
          this._log('success', name, label + '成功，耗时 ' + dur + 'ms');
          this._engineReport.push({ name, ok: true, durationMs: dur });
          return r;
        }
      }
      const dur = Date.now() - t0;
      this._log('warn', name, label + '未识别出有效内容（' + dur + 'ms），尝试下一个引擎');
      this._engineReport.push({ name, ok: false, durationMs: dur, error: '未识别出有效内容' });
      return null;
    } catch (e) {
      const dur = Date.now() - t0;
      this._log('error', name, label + '失败：' + e.message);
      this._engineReport.push({ name, ok: false, durationMs: dur, error: e.message });
      return null;
    }
  },

  /**
   * 识别战报主入口
   * @param {HTMLImageElement} img
   * @param {string} [imageName] 图片文件名（用于后台页展示）
   * @returns {Promise<{mine:[], enemy:[], engine:string}>}
   */
  async recognizeBattle(img, imageName) {
    const s = this.getSettings();
    const mode = s.mode || 'cloud';
    const provider = s.provider || 'qwen';
    const t0 = Date.now();
    this._beginSession(imageName);
    const modeName = { cloud: '云端优先', 'local-first': '本地优先', 'cloud-only': '仅云端', 'local-only': '仅本地' }[mode] || mode;
    this._log('info', 'start', '开始识别战报（模式：' + modeName + '，图片 ' + (img.naturalWidth || 0) + 'x' + (img.naturalHeight || 0) + '）');
    const providerLabel = provider === 'deepseek'
      ? 'DeepSeek文字解析'
      : (this.PROVIDER_CONFIG[provider] || this.PROVIDER_CONFIG.qwen).label;
    const ENGINE_LABEL = { qwen: providerLabel + '大模型', deepseek: providerLabel, paddle: '本地PP-OCRv4', tesseract: 'Tesseract' };

    // ===== 布局检测：先用本地 OCR（服务端 PP-OCRv4）全图识别，判断"战报对战"还是"战法统计" =====
    let layoutType = 'battle';
    let fullItems = null;
    let IW = img.naturalWidth || img.width;
    let IH = img.naturalHeight || img.height;
    try {
      const localOcr = await this.paddleRecognize(img);
      fullItems = localOcr.items;
      IW = localOcr.width;
      IH = localOcr.height;
      layoutType = this.detectLayoutType(fullItems, IW, IH);
      this._log('info', 'layout', '布局检测：' + (layoutType === 'tactics' ? '战法统计界面' : '战报对战界面'));
    } catch (e) {
      this._log('warn', 'layout', '布局检测跳过（本地 OCR 不可用）：' + e.message);
    }

    if (layoutType === 'tactics' && fullItems) {
      const parsed = this.parseTacticsReport(fullItems, IW, IH);
      const parsedAll = [...(parsed.mine || []), ...(parsed.enemy || [])];
      const parsedNameCount = parsedAll.filter(g => g && g.name).length;

      // 本地已能识别出大部分武将名 → 直接返回本地结果（快）
      if (parsedNameCount >= 3) {
        const dur = Date.now() - t0;
        this._log('success', 'finish', '战法统计识别完成（PP-OCRv4），耗时 ' + dur + 'ms');
        this._finishSession({ success: true, engine: 'paddle', durationMs: dur, mine: parsed.mine, enemy: parsed.enemy, type: 'tactics' });
        return { mine: parsed.mine, enemy: parsed.enemy, engine: 'paddle', type: 'tactics' };
      }

      // 武将名识别不足 → 若配置了 API Key 且模式允许云端，交给大模型补全
      const hasCloud = (mode === 'cloud' || mode === 'cloud-only' || mode === 'local-first') && !!(this.getSettings().apiKey);
      if (hasCloud && (parsed.mine.length || parsed.enemy.length)) {
        const cloudResult = await this._tryEngine(
          provider,
          provider === 'deepseek' ? 'DeepSeek文字解析' : providerLabel + '大模型',
          () => this.recognizeWithCloud(img)
        );
        if (cloudResult) {
          const dur = Date.now() - t0;
          this._log('success', 'finish', '战法统计识别完成（云端补全武将名），耗时 ' + dur + 'ms');
          this._finishSession({ success: true, engine: cloudResult.engine, durationMs: dur, mine: cloudResult.mine, enemy: cloudResult.enemy, type: 'tactics' });
          return { ...cloudResult, type: 'tactics' };
        }
        this._log('warn', 'tactics', '云端补全武将名失败，使用本地识别结果（战法已识别，武将名请手动补充）');
      }

      // 云端不可用/失败 → 返回本地结果（战法+位置推断，武将名待用户补充）
      if (parsed.mine.length || parsed.enemy.length) {
        const dur = Date.now() - t0;
        this._log('success', 'finish', '战法统计识别完成（PP-OCRv4，部分武将名未识别），耗时 ' + dur + 'ms');
        this._finishSession({ success: true, engine: 'paddle', durationMs: dur, mine: parsed.mine, enemy: parsed.enemy, type: 'tactics' });
        return { mine: parsed.mine, enemy: parsed.enemy, engine: 'paddle', type: 'tactics' };
      }
      this._log('warn', 'tactics', '战法统计解析结果为空，回退到常规识别流程');
    }

    let result = null;
    if (mode === 'cloud' || mode === 'cloud-only') {
      result = await this._tryEngine(provider, provider === 'deepseek' ? 'DeepSeek文字解析' : providerLabel + '大模型', () => this.recognizeWithCloud(img));
      if (mode === 'cloud-only') {
        if (!result) {
          this._log('error', 'finish', '云端识别失败：请检查 API Key 与网络连接');
          this._finishSession({ success: false, engine: provider, durationMs: Date.now() - t0, error: '云端识别失败：请检查 API Key 与网络连接' });
          throw new Error('云端识别失败：请检查 API Key 与网络连接');
        }
        this._finishSession({ success: true, engine: provider, durationMs: Date.now() - t0, mine: result.mine, enemy: result.enemy });
        return result;
      }
      if (!result) result = await this._tryEngine('paddle', '本地PP-OCRv4', () => this.recognizeWithPaddle(img));
      if (!result) result = await this._tryEngine('tesseract', 'Tesseract兜底', () => this._recognizeWithTesseract(img));

    } else if (mode === 'local-first') {
      result = await this._tryEngine('paddle', '本地PP-OCRv4', () => this.recognizeWithPaddle(img));
      if (!result) result = await this._tryEngine(provider, provider === 'deepseek' ? 'DeepSeek文字解析' : providerLabel + '大模型', () => this.recognizeWithCloud(img));
      if (!result) result = await this._tryEngine('tesseract', 'Tesseract兜底', () => this._recognizeWithTesseract(img));

    } else if (mode === 'local-only') {
      result = await this._tryEngine('paddle', '本地PP-OCRv4', () => this.recognizeWithPaddle(img));
      if (!result) result = await this._tryEngine('tesseract', 'Tesseract兜底', () => this._recognizeWithTesseract(img));
    }

    if (!result) {
      this._log('error', 'finish', '所有识别引擎均失败，请检查网络/设置后重试');
      this._finishSession({ success: false, engine: '', durationMs: Date.now() - t0, error: '所有识别引擎均失败' });
      throw new Error('所有识别引擎均失败，请检查网络/设置后重试');
    }
    const dur = Date.now() - t0;
    this._log('success', 'finish', '识别完成（' + (ENGINE_LABEL[result.engine] || result.engine) + '），总耗时 ' + dur + 'ms');
    this._finishSession({ success: true, engine: result.engine, durationMs: dur, mine: result.mine, enemy: result.enemy });
    return result;
  }
};

/* ==================== 后处理工具函数 ==================== */

/**
 * 编辑距离（Levenshtein）
 */
function levenshtein(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i - 1] === b[j - 1]
        ? dp[i - 1][j - 1]
        : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[m][n];
}

/**
 * 模糊匹配武将名（基于编辑距离，容忍 OCR 笔画错误），支持阵营前缀
 * 返回格式为阵营前缀："魏·司马懿"、"晋·司马炎"
 *
 * @param {string} text OCR 原始文本（可为纯名，或带前缀 "晋·司马炎"）
 * @param {number} minSim 最小相似度 0~1
 * @param {boolean} [preferFirst] 并列最佳时返回第一个候选（避免武将名空白），默认 false 返回 null
 * @returns {string|null} 返回带阵营前缀的武将名，如 "晋·司马炎"；无法唯一确定时返回 null
 */
function fuzzyMatchGeneral(text, minSim = 0.5, preferFirst = false) {
  if (!text) return null;
  let t = String(text).replace(/[\s:：◆◇✦\*]/g, '');
  if (t.length < 2) return null;

  // 解析阵营前缀（如 "晋·司马炎" → campHint="晋", t="司马炎"）
  let campHint = '';
  const dotParts = t.split('·');
  if (dotParts.length === 2 && /^[魏蜀吴群汉晋]$/.test(dotParts[0])) {
    campHint = dotParts[0];
    t = dotParts[1];
  }
  if (t.length < 2) return null;

  const candidates = campHint ? GENERAL_LIBRARY.filter(g => g.camp === campHint) : GENERAL_LIBRARY;

  let best = null, bestSim = -1, tieCount = 0;
  for (const g of candidates) {
    const gName = g.name;
    if (gName.length < 2) continue;
    const dist = levenshtein(t, gName);
    const maxLen = Math.max(t.length, gName.length);
    const sim = 1 - dist / maxLen;
    if (sim >= minSim && sim > bestSim) {
      bestSim = sim;
      best = g;
      tieCount = 1;
    } else if (sim >= minSim && sim === bestSim) {
      tieCount++;
    }
  }
  // 并列最佳（如输入 "司马" 时司马氏武将相似度全相同）无法唯一确定：
  //   preferFirst=true 时返回第一个候选（如 "夏侯怀" → "夏侯惇"），避免武将名空白；
  //   默认返回 null 让用户手填
  if (!best) return null;
  if (tieCount > 1 && !preferFirst) return null;
  return best.camp + '·' + best.name;
}
