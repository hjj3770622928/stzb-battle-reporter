/**
 * 云端大模型服务（通义千问 VL / DeepSeek）
 * 职责：
 *  1. /api/ocr/cloud —— 通义千问 VL 多模态识别截图（输出结构化 JSON）
 *  2. /api/ocr/deepseek-parse —— DeepSeek 整理本地 OCR 文本块（输出结构化 JSON）
 */
'use strict';

const config = require('../config');

const CLOUD_SYSTEM_PROMPT = [
  '你是《率土之滨》游戏战斗截图识别专家。',
  '截图可能是两种类型之一，请先根据画面布局判断类型再识别：',
  '类型A（战报对战）：左侧 3 名我方武将、右侧 3 名敌方武将，左右各自从上到下依次为 大营、中军、前锋。每名武将卡片含：姓名、兵种（步兵/弓兵/骑兵/枪兵/弩兵/重骑兵）、等级（Lv.数字）。',
  '类型B（战法统计）：上方 3 名我方武将（从上到下 大营→中军→前锋）、下方 3 名敌方武将（从上到下 前锋→中军→大营）。每名武将含：姓名、等级（Lv.数字）、战法列表（每行形如 "S 战法名 X次 杀伤 XXXX"，含"普通攻击"）。',
  '只输出一个 JSON 对象，不要输出任何其他文字或 markdown 代码块，格式严格如下：',
  '{"mine":[{"name":"武将名","unit":"兵种","level":数字,"skills":["战法1","战法2","战法3"]},共3个],',
  '"enemy":[{"name":"武将名","unit":"兵种","level":数字,"skills":["战法1","战法2","战法3"]},共3个]}',
  'mine 和 enemy 都固定 3 个元素，顺序为大营、中军、前锋。',
  'name 字段用「阵营·武将名」格式（如 "晋·司马炎"、"群·吕布"、"吴·周泰"），以区分同名武将；若阵营无法判断则只写武将名。',
  '类型A（战报对战）的 skills 用空数组；类型B（战法统计）的 unit 用空字符串，skills 填该武将的主要战法名（排除"普通攻击"，最多 3 个）。',
  '若某项实在无法识别，name 用 "未知"，level 用 0，skills 用空数组。',
  '务必基于图片实际内容识别，不要臆造武将名或战法名。'
].join('\n');

const DEEPSEEK_PARSE_PROMPT = [
  '你是《率土之滨》战斗截图文字整理专家。',
  '以下是本地OCR从截图中提取的文本块，每行格式为 [位置] 文字内容，',
  '位置形如 左(我方)-上 / 左(我方)-中 / 左(我方)-下 / 右(敌方)-上 等（也可能直接是竖排六将：上 大营→中军→前锋 为我方，下 前锋→中军→大营 为敌方）。',
  '截图可能是两种类型之一：',
  '类型A（战报对战）：每名武将有姓名、兵种（步兵/弓兵/骑兵/枪兵/弩兵/重骑兵）、等级。',
  '类型B（战法统计）：每名武将有姓名、等级、战法列表（每行形如 "S 战法名 X次"，含"普通攻击"）。',
  '请依据文本块内容整理，只输出一个 JSON 对象，不要输出任何其他文字或 markdown 代码块，格式严格如下：',
  '{"mine":[{"name":"武将名","unit":"兵种","level":数字,"skills":["战法1","战法2","战法3"]},共3个],',
  '"enemy":[{"name":"武将名","unit":"兵种","level":数字,"skills":["战法1","战法2","战法3"]},共3个]}',
  'mine 和 enemy 都固定 3 个元素，顺序为大营、中军、前锋。',
  'name 字段用「阵营·武将名」格式（如 "晋·司马炎"、"群·吕布"），以区分同名武将；若阵营无法判断则只写武将名。',
  '类型A 的 skills 用空数组；类型B 的 unit 用空字符串，skills 填主要战法名（排除"普通攻击"，最多 3 个）。',
  '若某项实在无法确定，name 用 "未知"，level 用 0，skills 用空数组。',
  '务必基于给定的文本内容整理，不要臆造武将名或战法名。'
].join('\n');

/**
 * 通义千问 VL 多模态识别
 * @param {Object} params { imageBase64, apiKey, model }
 * @returns {Promise<{ raw: string, data: any }>}
 */
async function recognizeImage({ imageBase64, apiKey, model }) {
  const provider = 'qwen';
  const endpoint = config.cloud.endpoints[provider];
  const useModel = model || 'qwen-vl-plus';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.cloud.imageTimeoutMs);

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: useModel,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: CLOUD_SYSTEM_PROMPT },
          { role: 'user', content: [{ type: 'image_url', image_url: { url: imageBase64 } }] }
        ]
      }),
      signal: controller.signal
    });

    const data = await upstream.json();
    if (!upstream.ok) {
      const msg = data?.error?.message || data?.message || `通义千问 返回错误 ${upstream.status}`;
      const err = new Error(msg);
      err.status = upstream.status;
      err.provider = 'qwen';
      throw err;
    }

    const content = data.choices?.[0]?.message?.content || '';
    let parsed = content;
    try { parsed = JSON.parse(content); } catch (e) { /* 保留原文 */ }
    return { raw: content, data: parsed };
  } catch (e) {
    if (e.name === 'AbortError') {
      const err = new Error('通义千问 接口超时');
      err.provider = 'qwen';
      err.timeout = true;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * DeepSeek 文本整理
 * @param {Object} params { apiKey, model, lines }
 * @returns {Promise<{ raw: string, data: any }>}
 */
async function parseWithDeepSeek({ apiKey, model, lines }) {
  const endpoint = config.cloud.endpoints.deepseek;
  const useModel = model || 'deepseek-chat';
  const isReasoner = useModel === 'deepseek-reasoner';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.cloud.parseTimeoutMs);

  try {
    const payload = {
      model: useModel,
      temperature: 0.1,
      messages: [
        { role: 'system', content: DEEPSEEK_PARSE_PROMPT },
        { role: 'user', content: 'OCR 文本块如下：\n' + lines.join('\n') }
      ]
    };
    if (!isReasoner) payload.response_format = { type: 'json_object' };

    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    const data = await upstream.json();
    if (!upstream.ok) {
      const msg = data?.error?.message || data?.message || `DeepSeek 返回错误 ${upstream.status}`;
      const err = new Error(msg);
      err.status = upstream.status;
      err.provider = 'deepseek';
      throw err;
    }

    const content = data.choices?.[0]?.message?.content || '';
    let parsed = content;
    try { parsed = JSON.parse(content); } catch (e) { /* 保留原文 */ }
    return { raw: content, data: parsed };
  } catch (e) {
    if (e.name === 'AbortError') {
      const err = new Error('DeepSeek 接口超时');
      err.provider = 'deepseek';
      err.timeout = true;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { recognizeImage, parseWithDeepSeek };
