/**
 * 克制关系数据与计算逻辑
 */

// ========== 兵种克制（石头剪刀布） ==========
// 注意：率土之滨基础兵种克制为 骑→步→弓→骑（骑兵克步兵，步兵克弓兵，弓兵克骑兵）
const UNIT_COUNTER = {
  // 我方兵种 -> { 被克制(敌方) : 我方对其造成的克制关系 }
  // beat: 我方克敌方(我方伤害加成), lose: 我方被敌方克制
  "骑兵": { beat: "步兵", lose: "弓兵" },
  "步兵": { beat: "弓兵", lose: "骑兵" },
  "弓兵": { beat: "骑兵", lose: "步兵" },
  // 高级兵种（弩兵放大弓兵克制，重骑兵强化对步兵压制）
  "弩兵": { beat: "骑兵", lose: "步兵" },
  "重骑兵": { beat: "步兵", lose: "弓兵" },
  "枪兵": { beat: "骑兵", lose: "弓兵" },
  "其他": { beat: null, lose: null }
};

// ========== 默认队伍类型克制关系（可按个人理解调整） ==========
// 每条: { teamType: 队伍类型名, beats: [被克制的队伍类型], lostBy: [克制本类型的队伍类型] }
const DEFAULT_TEAMTYPE_COUNTERS = [
  {
    teamType: "蜀步",
    beats: ["法刀", "大都督", "菜刀", "五虎"],
    lostBy: ["蜀骑", "魏智", "禁疗队", "控制队"]
  },
  {
    teamType: "法刀",
    beats: ["菜刀", "五虎", "蜀骑"],
    lostBy: ["蜀步", "肉步", "反计队", "垒实队"]
  },
  {
    teamType: "菜刀",
    beats: ["法刀", "大都督", "弓兵队", "脆皮队"],
    lostBy: ["肉步", "垒实队", "禁疗队", "蜀步"]
  },
  {
    teamType: "肉步",
    beats: ["菜刀", "蜀骑", "物理队"],
    lostBy: ["禁疗队", "法刀", "魏智"]
  },
  {
    teamType: "大都督",
    beats: ["菜刀", "蜀骑", "物理队"],
    lostBy: ["蜀步", "肉步", "高谋略队"]
  },
  {
    teamType: "蜀骑",
    beats: ["蜀步", "弓兵队", "魏智"],
    lostBy: ["菜刀", "大都督", "垒实队", "控制队"]
  },
  {
    teamType: "魏智",
    beats: ["蜀步", "肉步", "回复队"],
    lostBy: ["蜀骑", "菜刀", "爆发队"]
  },
  {
    teamType: "五虎",
    beats: ["魏智", "弓兵队"],
    lostBy: ["法刀", "菜刀", "大都督", "垒实队"]
  },
  {
    teamType: "垒实队",
    beats: ["菜刀", "蜀骑", "五虎"],
    lostBy: ["法刀", "魏智", "禁疗队"]
  },
  {
    teamType: "禁疗队",
    beats: ["肉步", "回复队", "蜀步"],
    lostBy: ["菜刀", "爆发队"]
  },
  {
    teamType: "控制队",
    beats: ["法刀", "大都督", "蜀步"],
    lostBy: ["爆发队", "菜刀"]
  },
  {
    teamType: "弓兵队",
    beats: ["骑兵队", "蜀骑"],
    lostBy: ["蜀步", "步兵队"]
  },
  {
    teamType: "骑兵队",
    beats: ["步兵队", "蜀步"],
    lostBy: ["弓兵队", "枪兵队"]
  },
  {
    teamType: "步兵队",
    beats: ["弓兵队", "法刀"],
    lostBy: ["骑兵队", "重骑兵"]
  }
];

// ========== 兵种对位评分 ==========
/**
 * 计算单个兵种对位评分（我方武将 vs 敌方武将）
 * +1 我方克敌方, -1 我方被克, 0 平
 */
function unitMatchScore(myUnit, enemyUnit) {
  if (!myUnit || !enemyUnit || myUnit === "其他" || enemyUnit === "其他") return 0;
  if (myUnit === enemyUnit) return 0;
  const rule = UNIT_COUNTER[myUnit];
  if (!rule) return 0;
  if (rule.beat === enemyUnit) return 1;
  if (rule.lose === enemyUnit) return -1;
  // 平级（如 骑兵 vs 枪兵 高级兵种等）
  return 0;
}

// ========== 队伍类型识别 ==========
/**
 * 根据武将兵种组合推断队伍类型标签
 */
function inferTeamType(generals) {
  if (!generals || generals.length === 0) return null;
  const units = generals.map(g => g && g.unit).filter(Boolean);
  if (units.length === 0) return null;
  const has = u => units.includes(u);
  const count = type => units.filter(u => u === type).length;

  // 优先级1：弩兵系 → 法刀（灵帝/吕蒙等谋略爆发）
  if (count("弩兵") >= 2) return "法刀";
  if (has("弩兵") && has("弓兵")) return "法刀";
  if (has("弩兵") && has("骑兵")) return "法刀";

  // 优先级2：全部同一兵种 -> 对应基础类型
  if (units.every(u => u === "骑兵")) return "骑兵队";
  if (units.every(u => u === "弓兵")) return "弓兵队";
  if (units.every(u => u === "步兵")) return "步兵队";
  if (units.every(u => u === "枪兵")) return "步兵队";

  // 优先级3：双骑兵混编 -> 蜀骑/骑兵队
  if (count("骑兵") >= 2) {
    if (count("步兵") >= 1) return "蜀骑";
    return "骑兵队";
  }
  // 双步兵 -> 蜀步/肉步
  if (count("步兵") >= 2) {
    if (count("弓兵") >= 1) return "蜀步";
    return "步兵队";
  }
  // 弓+骑混编
  if (count("弓兵") >= 1 && count("骑兵") >= 1) return "弓兵队";

  return null;
}

// 运行时队伍类型克制列表（由 store 层维护，可被用户修改）
let TEAMTYPE_COUNTERS = DEFAULT_TEAMTYPE_COUNTERS;

function setTeamTypeCounters(list) {
  TEAMTYPE_COUNTERS = Array.isArray(list) ? list : DEFAULT_TEAMTYPE_COUNTERS;
}
function getTeamTypeCounters() {
  return TEAMTYPE_COUNTERS;
}

// ========== 综合克制分析 ==========
/**
 * 分析我方队伍 vs 敌方队伍
 * @param {Object} myTeam { generals: [{unit}] , teamType }
 * @param {Object} enemyTeam { generals: [{unit}], teamType }
 * @returns {Object} 分析结果
 */
function analyzeMatchup(myTeam, enemyTeam) {
  const myGenerals = myTeam.generals || [];
  const enemyGenerals = enemyTeam.generals || [];

  // 1. 兵种对位：前锋对前锋、中军对中军、大营对大营
  const unitScores = [];
  const n = Math.min(myGenerals.length, enemyGenerals.length);
  for (let i = 0; i < n; i++) {
    const s = unitMatchScore(myGenerals[i].unit, enemyGenerals[i].unit);
    unitScores.push(s);
  }
  const unitTotal = unitScores.reduce((a, b) => a + b, 0);

  // 2. 队伍类型克制
  const typeScores = [];
  const myType = myTeam.teamType || inferTeamType(myGenerals);
  const enemyType = enemyTeam.teamType || inferTeamType(enemyGenerals);
  if (myType && enemyType) {
    const rule = TEAMTYPE_COUNTERS.find(r => r.teamType === myType);
    if (rule) {
      if (rule.beats.includes(enemyType)) typeScores.push(1);
      if (rule.lostBy.includes(enemyType)) typeScores.push(-1);
    }
    // 对称检查
    const enemyRule = TEAMTYPE_COUNTERS.find(r => r.teamType === enemyType);
    if (enemyRule) {
      if (enemyRule.beats.includes(myType)) typeScores.push(-1);
      if (enemyRule.lostBy.includes(myType)) typeScores.push(1);
    }
  }
  const typeTotal = typeScores.reduce((a, b) => a + b, 0);

  // 3. 综合评分 (-100 ~ 100)
  const unitWeight = unitTotal * 12;
  const typeWeight = typeTotal * 25;
  const score = Math.max(-100, Math.min(100, unitWeight + typeWeight));

  // 4. 判定
  let verdict, verdictText, mark;
  if (score >= 20) { verdict = "recommend"; verdictText = "推荐上阵"; mark = "✅"; }
  else if (score >= -10) { verdict = "warn"; verdictText = "谨慎考虑"; mark = "⚠️"; }
  else { verdict = "forbid"; verdictText = "不建议上阵"; mark = "⛔"; }

  const reasons = [];
  if (unitTotal > 0) reasons.push(`兵种对位占优（我方 +${unitTotal}）`);
  else if (unitTotal < 0) reasons.push(`兵种对位吃亏（我方 ${unitTotal}）`);
  else reasons.push(`兵种对位五五开`);

  if (myType && enemyType) {
    if (typeTotal > 0) reasons.push(`队伍类型「${myType}」克制「${enemyType}」`);
    else if (typeTotal < 0) reasons.push(`队伍类型「${myType}」被「${enemyType}」克制`);
    else reasons.push(`队伍类型无明显克制`);
  } else {
    reasons.push(`暂无法识别队伍类型（可在队伍库中手动标注）`);
  }

  // 具体兵种对位明细
  const detailLines = [];
  const posNames = ["前锋", "中军", "大营"];
  for (let i = 0; i < n; i++) {
    const s = unitScores[i];
    const mu = myGenerals[i].unit || "?";
    const eu = enemyGenerals[i].unit || "?";
    const mark2 = s === 1 ? "克制✅" : s === -1 ? "被克❌" : "持平—";
    detailLines.push({ pos: posNames[i] || `位置${i+1}`, myUnit: mu, enemyUnit: eu, mark: mark2, s });
  }

  return { score, verdict, verdictText, mark, unitTotal, typeTotal, reasons, detailLines, myType, enemyType };
}

/** 获取当前队伍类型列表 */
function getTeamTypeList() {
  return TEAMTYPE_COUNTERS.map(r => r.teamType);
}
