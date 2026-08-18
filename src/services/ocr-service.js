/**
 * 本地 OCR 服务（onnxruntime-node + PP-OCRv4）
 * 封装 ppu-paddle-ocr，模型加载一次全局复用，结果按图片 hash 缓存。
 *
 * 输入：图片 Buffer（PNG/JPEG）
 * 输出：{ items: [{ text, x, y, width, height, cx, cy, conf }] }（带坐标的文本块）
 */
'use strict';
const path = require('path');
const crypto = require('crypto');

const config = require('../config');
const { getOcrCache, setOcrCache } = require('../db');

const MODEL = {
  detection: path.join(config.modelsDir, 'ch_PP-OCRv4_det_infer.onnx'),
  recognition: path.join(config.modelsDir, 'ch_PP-OCRv4_rec_infer.onnx'),
  // 修复字典：标准 PP-OCRv4 输出 6625 类 = blank + 6623 字符 + 空格
  charactersDictionary: path.join(config.modelsDir, 'ppocr_keys_v1_fixed.txt'),
};

let service = null;
let initPromise = null;
let initError = null;

async function getService() {
  if (service) return service;
  if (initError) throw initError;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const { PaddleOcrService } = await import('ppu-paddle-ocr');
    const svc = new PaddleOcrService({
      model: MODEL,
      detection: {
        maxSideLength: config.ocr.maxSideLength,       // 战报截图较长边，保证小字可识别
        minimumAreaThreshold: config.ocr.minimumAreaThreshold, // 允许较小的文本框（等级数字）
      },
      recognition: {
        minimumConfidence: config.ocr.minimumConfidence, // 降低门槛，避免漏掉金色小字
        rotateVerticalCrops: config.ocr.rotateVerticalCrops, // 竖排文字（大营/中军/前锋）自动旋转识别
        maxCropSourceSideLength: config.ocr.maxCropSourceSideLength, // rec 裁剪源图保持高分辨率，小字更清晰（默认 2000 会降采样）
      },
    });
    await svc.initialize();
    service = svc;
    return svc;
  })();

  try {
    return await initPromise;
  } catch (e) {
    initError = e;
    throw e;
  }
}

function hashBuffer(buf) {
  return crypto.createHash('md5').update(buf).digest('hex');
}

/**
 * 识别图片，返回带坐标文本块（自动缓存）
 * @param {Buffer} buffer 图片二进制
 * @param {boolean} [noCache]
 */
async function recognize(buffer, noCache) {
  const hash = hashBuffer(buffer);
  if (!noCache) {
    const cached = getOcrCache(hash);
    if (cached) return cached;
  }

  const svc = await getService();
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const result = await svc.recognize(arrayBuffer, { flatten: true });

  const items = (result.results || []).map(r => {
    const b = r.box || {};
    return {
      text: r.text || '',
      x: b.x || 0, y: b.y || 0,
      width: b.width || 0, height: b.height || 0,
      cx: (b.x || 0) + (b.width || 0) / 2,
      cy: (b.y || 0) + (b.height || 0) / 2,
      conf: r.confidence || 0,
    };
  }).filter(it => it.text.trim());

  const out = { items, engine: 'paddle' };
  if (!noCache) setOcrCache(hash, out);
  return out;
}

/** 引擎是否已就绪 */
function isReady() {
  return !!service;
}

module.exports = { recognize, isReady, getService };
