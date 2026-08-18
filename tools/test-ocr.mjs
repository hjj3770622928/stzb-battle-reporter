// 临时验证脚本：ppu-paddle-ocr 加载 PP-OCRv4 模型识别战报截图
import { PaddleOcrService } from 'ppu-paddle-ocr';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = process.cwd();
const model = {
  detection: path.join(ROOT, 'models', 'ch_PP-OCRv4_det_infer.onnx'),
  recognition: path.join(ROOT, 'models', 'ch_PP-OCRv4_rec_infer.onnx'),
  charactersDictionary: path.join(ROOT, 'models', 'ppocr_keys_v1_fixed.txt'),
};

const service = new PaddleOcrService({
  model,
  debugging: { verbose: false },
  // 战报截图文字较小，降低最小置信度、提高检测边长上限
  detection: { maxSideLength: 2400, minimumAreaThreshold: 10 },
  recognition: { minimumConfidence: 0.3 },
});

console.log('初始化 OCR 引擎（首次加载模型约 3~10 秒）...');
const t0 = Date.now();
await service.initialize();
console.log('引擎就绪，耗时', Date.now() - t0, 'ms');

const img = path.join(ROOT, 'public', 'test-battle.jpg');
console.log('识别图片:', img);
const buf = fs.readFileSync(img);
const arrayBuffer = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
const t1 = Date.now();
const result = await service.recognize(arrayBuffer, { flatten: false });
console.log('识别完成，耗时', Date.now() - t1, 'ms');
console.log('=== 全文 ===');
console.log(result.text);
console.log('=== 行/框 ===');
const items = (result.lines || []).flat();
for (const it of items) {
  console.log(
    `[${it.confidence.toFixed(2)}] (${Math.round(it.box.x)},${Math.round(it.box.y)},${Math.round(it.box.width)}x${Math.round(it.box.height)}) ${it.text}`
  );
}
