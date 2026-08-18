/**
 * 下载 PP-OCRv4 本地 OCR 模型到 models/
 *
 * 模型来源：ppu-paddle-ocr 官方模型仓库（GitHub 镜像，与 npm 包配套）
 *   https://github.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models
 *
 * 下载内容（与 src/services/ocr-service.js 的 MODEL 配置一一对应）：
 *   - ch_PP-OCRv4_det_infer.onnx   （检测模型）
 *   - ch_PP-OCRv4_rec_infer.onnx   （识别模型）
 *   - ppocr_keys_v1_fixed.txt      （中文字典，标准 PP-OCRv4 输出 6625 类）
 *
 * 幂等：文件已存在时自动跳过，加 --force 强制覆盖。
 * 用法: node tools/download-ocr-models.js [--force]
 */
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main';
const DICT_BASE = 'https://raw.githubusercontent.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/main';

const FILES = [
  {
    name: 'ch_PP-OCRv4_det_infer.onnx',
    url: `${BASE}/detection/PP-OCRv4_mobile_det_infer.onnx`,
  },
  {
    name: 'ch_PP-OCRv4_rec_infer.onnx',
    url: `${BASE}/recognition/PP-OCRv4_mobile_rec_infer.onnx`,
  },
  {
    name: 'ppocr_keys_v1_fixed.txt',
    url: `${DICT_BASE}/recognition/ppocrv4_dict.txt`,
  },
];

const OUT_DIR = path.join(__dirname, '..', 'models');
const FORCE = process.argv.includes('--force');

async function fetchBuf(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  console.log(`  [OK] ${url} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
  return buf;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const file of FILES) {
    const dest = path.join(OUT_DIR, file.name);
    console.log(`\n== ${file.name} ==`);
    if (fs.existsSync(dest) && !FORCE) {
      console.log(`  已存在（${(fs.statSync(dest).size / 1024 / 1024).toFixed(2)} MB），跳过。加 --force 可强制覆盖。`);
      continue;
    }
    const buf = await fetchBuf(file.url);
    fs.writeFileSync(dest, buf);
    console.log(`  -> saved to ${dest}`);
  }
  console.log('\n全部完成！运行 `npm run warmup` 可验证模型可用。');
}

main().catch((e) => {
  console.error('下载失败:', e.message);
  process.exit(1);
});
