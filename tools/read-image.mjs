#!/usr/bin/env node
/**
 * read-image.mjs —— 给"只能读文字"的 AI 装的一只"眼睛"。
 *
 * 当前模型（deepseek-v4-pro）不接受图片输入（read_image 会报
 * "does not declare image input"）。这个脚本用项目自带的本地 PP-OCR 引擎
 * 把图片里的文字抠出来、按阅读顺序排好，AI 就能据此"看懂"截图内容。
 *
 * 用法：
 *   node tools/read-image.mjs <图片路径...> [选项]
 *   npm run see -- <图片路径...>
 *
 * 选项：
 *   -v, --verbose   额外打印每个文本框的置信度与坐标
 *       --json      输出结构化 JSON（含全部文本框，便于程序化处理）
 *   -h, --help      帮助
 *
 * 示例：
 *   node tools/read-image.mjs public/test-battle.jpg
 *   node tools/read-image.mjs a.png b.jpg --verbose
 *   node tools/read-image.mjs a.png --json
 */
import { PaddleOcrService } from 'ppu-paddle-ocr';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODEL_DIR = path.join(ROOT, 'models');

// 与 src/services/ocr-service.js 保持一致的 PP-OCRv4 配置（本项目验证过的引擎）
const MODEL = {
  detection: path.join(MODEL_DIR, 'ch_PP-OCRv4_det_infer.onnx'),
  recognition: path.join(MODEL_DIR, 'ch_PP-OCRv4_rec_infer.onnx'),
  charactersDictionary: path.join(MODEL_DIR, 'ppocr_keys_v1_fixed.txt'),
};

// ── 命令行解析 ────────────────────────────────────────────────────────────

function printHelp() {
  console.log([
    '用法: node tools/read-image.mjs <图片路径...> [选项]',
    '',
    '选项:',
    '  -v, --verbose   打印每个文本框的置信度与坐标',
    '      --json      输出结构化 JSON',
    '  -h, --help      帮助',
    '',
    '示例:',
    '  node tools/read-image.mjs public/test-battle.jpg',
    '  node tools/read-image.mjs a.png b.jpg --verbose',
  ].join('\n'));
}

function parseArgs(argv) {
  const files = [];
  const opts = { verbose: false, json: false };
  for (const a of argv) {
    if (a === '--verbose' || a === '-v') opts.verbose = true;
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') { printHelp(); process.exit(0); }
    else files.push(a);
  }
  return { files, opts };
}

// ── 图片尺寸探测（PNG/JPEG/GIF/BMP/WebP）────────────────────────────────

function readImageSize(buf) {
  if (!buf || buf.length < 4) return null;
  // PNG: 89 50 4E 47 ... 宽高在偏移 16/20（大端 uint32）
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.length >= 24) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: FF D8，扫描 SOF 段取宽高
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      }
      if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS：后面没有 SOF 了
      const segLen = buf.readUInt16BE(i + 2);
      i += 2 + segLen;
    }
    return null;
  }
  // GIF: "GIF87a"/"GIF89a"，宽高在偏移 6/8（小端 uint16）
  if (buf.toString('latin1', 0, 6) === 'GIF87a' || buf.toString('latin1', 0, 6) === 'GIF89a') {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  // BMP: "BM"，宽高在偏移 18/22（小端 int32，取绝对值）
  if (buf[0] === 0x42 && buf[1] === 0x4d && buf.length >= 26) {
    return { width: Math.abs(buf.readInt32LE(18)), height: Math.abs(buf.readInt32LE(22)) };
  }
  // WebP: "RIFF....WEBP" + VP8 / VP8L / VP8X
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP' && buf.length >= 30) {
    const kind = buf.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

// ── OCR 引擎（懒加载 + 全局复用）─────────────────────────────────────────

let service = null;
let initError = null;

async function getService() {
  if (service) return service;
  if (initError) throw initError;
  const svc = new PaddleOcrService({
    model: MODEL,
    detection: {
      maxSideLength: 2720,        // 不缩放原图（2720 宽），保留右侧小字分辨率
      minimumAreaThreshold: 10,   // 允许较小的文本框（等级/兵力数字）
    },
    recognition: {
      minimumConfidence: 0.3,     // 降低门槛，避免漏掉金色小字
      rotateVerticalCrops: true,  // 竖排文字（大营/中军/前锋）自动旋转识别
      maxCropSourceSideLength: 3000, // rec 裁剪源图保持高分辨率，小字更清晰（默认 2000 会降采样）
    },
  });
  await svc.initialize();
  service = svc;
  return svc;
}

function normalize(item) {
  const b = item.box || {};
  const x = b.x || 0;
  const y = b.y || 0;
  const w = b.width || 0;
  const h = b.height || 0;
  return {
    text: String(item.text || '').trim(),
    x, y, width: w, height: h,
    cx: x + w / 2, cy: y + h / 2,
    conf: typeof item.confidence === 'number' ? item.confidence : 0,
  };
}

/** 把散乱的文本框按"行"聚类，行内从左到右排序，还原阅读顺序。 */
function groupIntoLines(items) {
  if (!items.length) return [];
  const sorted = [...items].sort((a, b) => a.cy - b.cy || a.x - b.x);
  const lines = [];
  let cur = [sorted[0]];
  let curCy = sorted[0].cy;
  for (let i = 1; i < sorted.length; i++) {
    const it = sorted[i];
    const avgH = (cur.reduce((s, l) => s + l.height, 0) / cur.length + it.height) / 2;
    const tol = Math.max(12, avgH * 0.6);
    if (Math.abs(it.cy - curCy) <= tol) {
      cur.push(it);
      curCy = cur.reduce((s, l) => s + l.cy, 0) / cur.length;
    } else {
      lines.push(cur);
      cur = [it];
      curCy = it.cy;
    }
  }
  lines.push(cur);
  return lines.map(l => l.sort((a, b) => a.x - b.x));
}

async function recognizeImage(svc, buffer) {
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  return svc.recognize(arrayBuffer, { flatten: false });
}

function extractItems(result) {
  if (Array.isArray(result?.lines)) {
    return result.lines.flat().map(normalize).filter(it => it.text);
  }
  if (Array.isArray(result?.results)) {
    return result.results.map(normalize).filter(it => it.text);
  }
  return [];
}

// ── 输出 ─────────────────────────────────────────────────────────────────

function fmtSize(buf) {
  const s = readImageSize(buf);
  return s ? `${s.width}×${s.height}` : '未知尺寸';
}

function renderText(result) {
  const items = extractItems(result);
  const lines = groupIntoLines(items);
  const text = lines.map(l => l.map(it => it.text).join(' ')).join('\n');
  return { items, lines, text };
}

function printHuman(file, buf, rendered, opts) {
  console.log('');
  console.log(`📷 ${file}  (${fmtSize(buf)})`);
  console.log('─'.repeat(72));
  if (!rendered.text) {
    console.log('（未识别到文字）');
    return;
  }
  console.log(rendered.text);
  if (opts.verbose) {
    console.log('');
    console.log('── 文本框明细（置信度 / 坐标 x,y,w,h）──');
    const flat = [...rendered.items].sort((a, b) => a.cy - b.cy || a.x - b.x);
    for (const it of flat) {
      console.log(
        `  [${it.conf.toFixed(2)}] (${Math.round(it.x)},${Math.round(it.y)},` +
        `${Math.round(it.width)}×${Math.round(it.height)})  ${it.text}`
      );
    }
  }
}

// ── 入口 ─────────────────────────────────────────────────────────────────

async function main() {
  const { files, opts } = parseArgs(process.argv.slice(2));
  if (!files.length) {
    console.error('错误: 请至少提供一个图片路径。');
    printHelp();
    process.exit(1);
  }

  const svc = await getService();

  const results = [];
  let failed = 0;
  for (const file of files) {
    try {
      const buf = fs.readFileSync(file);
      const result = await recognizeImage(svc, buf);
      const rendered = renderText(result);
      const size = readImageSize(buf);
      if (opts.json) {
        results.push({
          file,
          width: size?.width ?? null,
          height: size?.height ?? null,
          engine: 'paddle-ppocrv4',
          text: rendered.text,
          lines: rendered.lines.map(l => ({
            text: l.map(it => it.text).join(' '),
            items: l.map(it => ({
              text: it.text, conf: it.conf,
              x: it.x, y: it.y, width: it.width, height: it.height,
            })),
          })),
        });
      } else {
        printHuman(file, buf, rendered, opts);
      }
    } catch (e) {
      failed += 1;
      if (opts.json) {
        results.push({ file, error: e.message });
      } else {
        console.log('');
        console.log(`❌ ${file}`);
        console.log(`   错误: ${e.message}`);
      }
    }
  }

  if (opts.json) {
    console.log(JSON.stringify(results.length === 1 ? results[0] : results, null, 2));
  }
  if (failed) process.exitCode = 1;
}

main().catch((e) => {
  console.error('致命错误:', e.message);
  process.exit(1);
});
