// 验证：用户图片 → PP-OCRv4 → 前端 parsePaddleLayout/parseGeneral 解析结果
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { PaddleOcrService } from 'ppu-paddle-ocr';

const ROOT = process.cwd();
const file = process.argv[2];
if (!file) { console.error('用法: node tools/verify-user-image.mjs <图片路径>'); process.exit(1); }

// 1. OCR 引擎（与 read-image 相同配置）
const svc = new PaddleOcrService({
  model: {
    detection: path.join(ROOT, 'models', 'ch_PP-OCRv4_det_infer.onnx'),
    recognition: path.join(ROOT, 'models', 'ch_PP-OCRv4_rec_infer.onnx'),
    charactersDictionary: path.join(ROOT, 'models', 'ppocr_keys_v1_fixed.txt'),
  },
  detection: { maxSideLength: 2400, minimumAreaThreshold: 10 },
  recognition: { minimumConfidence: 0.3, rotateVerticalCrops: true, maxCropSourceSideLength: 3000 },
});
await svc.initialize();

const buf = fs.readFileSync(file);
const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const result = await svc.recognize(arrayBuffer, { flatten: false });
const items = (result.lines || []).flat().map(n => ({
  text: String(n.text || '').trim(),
  cx: (n.box.x || 0) + (n.box.width || 0) / 2,
  cy: (n.box.y || 0) + (n.box.height || 0) / 2,
}));
console.log('OCR 文本块:', items.length, '个');

// 2. 前端解析逻辑
const generalsSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'generals.js'), 'utf8');
const ocrSrc = fs.readFileSync(path.join(ROOT, 'public', 'js', 'ocr.js'), 'utf8');
const combined = generalsSrc + '\n' + ocrSrc + '\n;globalThis.__Ocr = Ocr;\n';
const sandbox = {
  console, setTimeout, clearTimeout,
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  fetch: (...a) => globalThis.fetch(...a),
  document: { createElement: () => ({ getContext: () => null }) },
  Image: class { constructor() { this.width = 0; this.height = 0; } },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(combined, sandbox, { filename: 'verify-user-image.js' });
const Ocr = sandbox.__Ocr;
Ocr._log = () => {};

// 3. 布局检测 + 解析
const W = 2720, H = 1260; // 用户图片尺寸
const layoutType = Ocr.detectLayoutType(items, W, H);
console.log('布局:', layoutType);
const parsed = layoutType === 'tactics'
  ? Ocr.parseTacticsReport(items, W, H)
  : Ocr.parsePaddleLayout(items, W);
console.log('我方:', JSON.stringify(parsed.mine, null, 1));
console.log('敌方:', JSON.stringify(parsed.enemy, null, 1));
