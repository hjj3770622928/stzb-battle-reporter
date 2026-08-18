// 验证：前端 ocr.js 解析逻辑 + 服务端 PP-OCRv4 items 的兼容性
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const base = process.cwd();
const generalsSrc = fs.readFileSync(path.join(base, 'public', 'js', 'generals.js'), 'utf8');
const ocrSrc = fs.readFileSync(path.join(base, 'public', 'js', 'ocr.js'), 'utf8');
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
vm.runInContext(combined, sandbox, { filename: 'ocr-parse-verify.js' });
const Ocr = sandbox.__Ocr;
Ocr._log = () => {};

(async () => {
  // 1. 调服务端本地 OCR
  const img = fs.readFileSync(path.join(base, 'public', 'test-battle.jpg'));
  const b64 = img.toString('base64');
  const r = await fetch('http://localhost:3535/api/ocr/local', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ imageBase64: b64 })
  }).then(x => x.json());

  const items = (r.items || []).map(it => ({
    text: it.text, cx: it.cx, cy: it.cy,
    x0: it.x, y0: it.y, x1: it.x + it.width, y1: it.y + it.height
  }));
  console.log('服务端 items:', items.length, '个');

  const W = 2608, H = 1200; // test-battle.jpg 真实尺寸，服务端坐标按此返回
  const layoutType = Ocr.detectLayoutType(items, W, H);
  console.log('布局检测:', layoutType);

  if (layoutType === 'tactics') {
    const parsed = Ocr.parseTacticsReport(items, W, H);
    console.log('我方:', JSON.stringify(parsed.mine.map(g => ({ name: g.name, skills: g.skills }))));
    console.log('敌方:', JSON.stringify(parsed.enemy.map(g => ({ name: g.name, skills: g.skills }))));
  } else {
    const parsed = Ocr.parsePaddleLayout(items, W);
    console.log('我方:', JSON.stringify(parsed.mine));
    console.log('敌方:', JSON.stringify(parsed.enemy));
  }
})();
