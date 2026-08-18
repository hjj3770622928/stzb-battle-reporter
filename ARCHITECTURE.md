# 率土之滨战报记录小工具 —— 架构文档

> 版本：v3.0（2026-08-18 分层重构版）
> 文档更新：2026-08-18

---

## 1. 项目定位

本地单机网页小工具：通过**战报截图 OCR 自动识别**左右双方队伍，录入后支持**队伍库管理**、**盟/成员管理**、**兵种与队伍类型克制分析**，帮助玩家判断"上哪队 / 不上哪队"。

核心特性：

- **完全离线可用**：PP-OCRv4 深度学习模型跑在本地（ONNX Runtime），无网络也能识别
- **三层 OCR 引擎链**：通义千问 VL（云端，可选）→ PP-OCRv4（本地深度）→ Tesseract.js（本地兜底）
- **克制推荐引擎**：兵种对位（±12/点）+ 队伍类型克制（±25/层），综合评分 -100 ~ +100
- **数据持久化**：服务端 SQLite（替代早期 localStorage），前端内存缓存 + 写后异步同步
- **识别后台**：SSE 实时日志页 `console.html`，可回看每次识别全过程
- **开源友好**：`.gitignore`/`LICENSE`/`.editorconfig`/`test/` 齐备，可直接上传 GitHub

---

## 2. 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 运行环境 | Node.js **≥22.5**（系统 PATH v24.19.0） | 需 ≥22.5 以支持内置 `node:sqlite` |
| Web 框架 | Express | 端口 **3535** |
| 数据库 | `node:sqlite`（DatabaseSync，同步 API） | 库文件 `data/stzb.db`，WAL 模式 |
| 本地 OCR | `onnxruntime-node` + `ppu-paddle-ocr` v6.4.0 | PP-OCRv4 ONNX 模型，模型在 `models/` |
| 云端 OCR | 通义千问 VL / DeepSeek（HTTP 代理） | 可选，需 API Key |
| 兜底 OCR | Tesseract.js v5.1.1 + 本地 chi_sim 包 | 前端运行 |
| 前端 | 原生 HTML/CSS/JS（无框架） | 单页应用 |

---

## 3. 目录结构（v3.0 分层）

```
率土之滨记录战报小工具/
├── src/                         # 服务端源码（Node.js + Express）
│   ├── server.js                # 【入口】仅负责启动 HTTP 服务
│   ├── app.js                   # Express 应用装配（中间件、路由、静态资源、错误处理）
│   ├── config.js                # 配置中心（端口/路径/OCR 参数/云端端点/请求上限）
│   ├── routes/                  # 路由层（薄：只做参数解析与响应）
│   │   ├── index.js             # 路由汇总（统一注册所有业务路由）
│   │   ├── data-routes.js       # /api/data/all、/api/data/import（全量导入导出）
│   │   ├── entity-routes.js     # /api/alliances、/api/members、/api/teams、/api/team-type-counters
│   │   ├── ocr-routes.js        # /api/ocr/local、/api/ocr/local/warmup（本地 PP-OCRv4）
│   │   ├── cloud-routes.js      # /api/ocr/cloud、/api/ocr/deepseek-parse（云端大模型）
│   │   └── realtime-routes.js   # /api/ocr/session/*、/api/ocr/stream（SSE 识别后台）
│   ├── services/                # 服务层（业务逻辑）
│   │   ├── ocr-service.js       # 本地 OCR（ppu-paddle-ocr，含图片 hash 缓存）
│   │   ├── cloud-service.js     # 云端大模型代理（通义千问 VL / DeepSeek + prompts）
│   │   └── realtime-service.js  # SSE 会话管理 + 历史记录持久化
│   ├── db/
│   │   └── index.js             # SQLite 数据层（node:sqlite，表结构 + 全部 CRUD）
│   └── middleware/
│       └── error-handler.js     # 统一错误处理中间件
├── public/                      # 前端静态资源（原生 HTML/CSS/JS，无框架）
│   ├── index.html               # 主页面（单页 5 视图）
│   ├── console.html             # 识别后台页（SSE 实时日志 + 历史记录）
│   ├── css/style.css
│   └── js/
│       ├── app.js               # 前端主逻辑（视图切换 / 录入 / 渲染 / 事件绑定）
│       ├── ocr.js               # OCR 识别模块（三层引擎链 + 布局解析 + 日志上报）
│       ├── counter.js           # 克制计算引擎（兵种 + 队伍类型，纯逻辑可单测）
│       ├── store.js             # 数据层（内存缓存 + 服务端同步，兼容旧接口）
│       └── generals.js          # 武将库（全五星武将 {name, camp}）
├── models/                      # OCR 模型（ONNX 不入 git，用 download-models 下载）
│   ├── ch_PP-OCRv4_det_infer.onnx / ch_PP-OCRv4_rec_infer.onnx
│   └── ppocr_keys_v1_fixed.txt  # 识别字典（小文件，随仓库提交）
├── data/                        # 运行时数据（自动生成，不入 git）
│   ├── stzb.db                  # SQLite 主库（alliances/members/teams/team_type_counters/ocr_cache）
│   └── ocr-history.json         # 识别历史记录（SSE 后台回看）
├── tools/                       # 运维/工具脚本
│   ├── download-ocr-models.js   # 下载 PP-OCR 模型到 models/
│   ├── warmup-ocr.js            # OCR 引擎预热（npm run warmup）
│   ├── setup-shortcuts.js       # 生成桌面快捷方式
│   ├── test-ocr.mjs             # OCR 测试脚本
│   ├── verify-frontend-parse.mjs
│   ├── verify-user-image.mjs
│   └── read-image.mjs
├── test/                        # 单元测试（node --test）
│   └── counter.test.js          # 克制引擎测试（vm 加载浏览器脚本断言）
├── docs/                        # 文档（README / ARCHITECTURE 在根目录便于查看）
├── .gitignore                   # 排除 node_modules/data/models 大文件/本地环境
├── LICENSE                      # MIT
├── .editorconfig                # 统一编码/缩进
├── package.json                 # main=src/server.js，scripts 提供 start/warmup/download-models/test
├── 启动战报工具.bat              # 双击启动（node 探测 + 端口检测 + 自动开浏览器）
└── 关闭战报工具.bat              # 双击关闭（按端口 3535 杀进程）
```

---

## 4. 整体架构图（依赖方向单向：routes → services → db）

```
┌────────────────────────── 浏览器（localhost:3535） ──────────────────────────┐
│                                                                              │
│   index.html（主页面）                              console.html（识别后台）   │
│   ├─ js/app.js     视图/录入/渲染/事件                └─ EventSource 订阅       │
│   ├─ js/ocr.js     三层引擎链 + 布局解析                    /api/ocr/stream     │
│   ├─ js/counter.js 克制计算引擎                                              │
│   ├─ js/store.js   内存缓存数据层                                             │
│   └─ js/generals.js 武将库                                                    │
└───────────────┬──────────────────────────────────────────────────────────────┘
                │  fetch /api/*（JSON）         EventSource（SSE）
┌───────────────▼──────────────────────────────────────────────────────────────┐
│  Express 应用（src/app.js，端口 3535）                                        │
│  ├─ 中间件：express.json(30mb) → 业务路由 → 静态资源 → 统一错误处理           │
│  ├─ 路由汇总（src/routes/index.js）                                          │
│  │   ├─ data-routes       /api/data/all（SQLite 全量导入导出）                │
│  │   ├─ entity-routes     /api/alliances|members|teams|team-type-counters    │
│  │   ├─ ocr-routes        /api/ocr/local|warmup（本地 PP-OCRv4）              │
│  │   ├─ cloud-routes      /api/ocr/cloud|deepseek-parse（云端大模型）         │
│  │   └─ realtime-routes   /api/ocr/session/*|stream（SSE 识别后台）           │
│  ├─ 静态资源：public/ + /tesseract + /lang（chi_sim）                         │
│  └─ 入口：src/server.js 只做 app.listen(3535)                                 │
│                                                                              │
│  ┌─ services/ ─────────────────────────────────────────────────────────────┐ │
│  │  ocr-service（PP-OCRv4 + MD5 缓存）   cloud-service（通义/DeepSeek）      │ │
│  │  realtime-service（SSE 会话 + 历史）                                      │ │
│  └───────────────┬──────────────────────────────────────────────────────────┘ │
│                  ▼                                                             │
│  ┌─ db/index.js ── SQLite（data/stzb.db，node:sqlite）                       │ │
│  │  alliances / members / teams / team_type_counters / ocr_cache             │ │
│  └───────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## 5. 数据层设计

### 5.1 SQLite 表结构（src/db/index.js）

| 表 | 字段 | 说明 |
|---|---|---|
| `alliances` | id, name | 盟 |
| `members` | id, name, alliance_id, note | 成员，归属盟 |
| `teams` | id, owner_id, side('mine'/'enemy'), name, generals(JSON), team_type, date, source, note | 队伍，owner_id 指成员 |
| `team_type_counters` | id(=1), data(JSON) | 队伍类型克制表，可编辑 |
| `ocr_cache` | hash, result(JSON), created_at | 图片识别结果缓存（同图秒回，最多 200 条） |

### 5.2 前端数据层（store.js）

`Store` 对象采用「**内存缓存 + 写后异步同步**」模式：

- `Store.init()`：启动时从 `/api/data/all` 拉全量 → 填充 `_cache`
- 读操作全部走内存（同步返回），保证 `app.js` 大量同步调用无需改动
- 写操作（增删改）改内存后异步 `POST /api/data/all` 全量同步，带序号 `_syncSeq` 保证后写覆盖先写
- 接口签名与旧 localStorage 版完全兼容

---

## 6. 克制计算引擎（public/js/counter.js）

### 6.1 兵种克制（石头剪刀布）

```
骑兵 → 步兵 → 弓兵 → 骑兵
```

高级兵种：**弩兵**（克骑兵）、**重骑兵**（克步兵）、**枪兵**（克骑兵）。

### 6.2 队伍类型克制

内置 **14 种主流队伍**互克表（可在"克制数据"视图编辑）：蜀步、法刀、菜刀、肉步、大都督、蜀骑、魏智、五虎、垒实队、禁疗队、控制队、弓兵队、骑兵队、步兵队。

每条记录：`{ teamType, beats: [被克制类型], lostBy: [克制本类型] }`

### 6.3 综合评分

- **兵种对位**：前/中/后三路一一对应，我方克敌方 `+12` / 被克 `-12` / 平 `0`
- **类型克制**：每层克制 `±25`（双向对称校验 beats + lostBy）
- 综合分 `-100 ~ +100`：`≥20` 推荐上阵、`-10~20` 谨慎、`< -10` 不建议

### 6.4 队伍类型推断

`inferTeamType(generals)` 依据武将兵种组合自动推断（弩兵系→法刀、双步→蜀步、双骑→蜀骑等）。

---

## 7. OCR 识别链路（public/js/ocr.js + src/services/ocr-service.js）

### 7.1 识别流程

```
上传截图 → recognizeBattle()
  ├─ 调用服务端 PP-OCRv4（POST /api/ocr/local）做全图识别
  ├─ detectLayoutType() 判断截图类型：
  │     ├─ battle  → 战报对战（横向左3右3）→ parsePaddleLayout()
  │     │            左方 x 小→大 = 大营→中军→前锋
  │     │            右方 x 小→大 = 前锋→中军→大营
  │     └─ tactics → 战法统计（上下竖排6将）→ parseTacticsReport()
  │                  锚点=战法行（"X次"/"杀伤"/品质符号）
  │                  按相邻行距中位数×2.2 聚类分组
  │                  阵营内补位 + 按[前锋,中军,大营]排序
  └─ 输出统一结构：{ mine:[...x3], enemy:[...x3], engine:'qwen'|'paddle'|'tesseract' }
```

### 7.2 三层引擎链（识别模式可选）

| 模式 | 顺序 |
|---|---|
| `cloud`（默认） | 通义千问 VL → PP-OCRv4 → Tesseract |
| `local-first` | PP-OCRv4 → 通义千问 VL → Tesseract |
| `cloud-only` | 仅通义千问 VL |
| `local-only` | PP-OCRv4 → Tesseract |

### 7.3 PP-OCRv4 关键参数（src/config.js → ocr-service.js）

| 参数 | 值 | 目的 |
|---|---|---|
| `maxSideLength` | 2400 | 保留小字 |
| `minimumConfidence` | 0.3 | 金色小字不丢 |
| `rotateVerticalCrops` | true | 竖排"大营/中军/前锋"自动旋转识别 |
| `minimumAreaThreshold` | 10 | 允许较小文本框（等级数字） |
| `maxCropSourceSideLength` | 3000 | rec 裁剪保持高分辨率，小字更清晰 |

### 7.4 识别后台（SSE）

前端识别过程分阶段上报（session/start、log、history），`console.html` 通过 `EventSource('/api/ocr/stream')` 实时显示，历史记录存 `data/ocr-history.json` 可回看。

### 7.5 云端能力（可选）

- **通义千问 VL**（`/api/ocr/cloud`）：对截图语义级理解，本地识别武将名不足 3 个时自动补全
- **DeepSeek**（`/api/ocr/deepseek-parse`）：本地 PP-OCRv4 提取文字 → DeepSeek 整理 JSON

---

## 8. 前端视图与交互（app.js）

| 视图 | 功能 |
|---|---|
| 战报录入 | 上传截图 → OCR 识别 → 左/右队伍表单（位置/武将/兵种/等级/兵力）→ 归属盟与成员 → 保存 |
| 队伍库 | 展示全部队伍卡片，支持按成员/兵种筛选、模糊搜索 |
| 克制分析 | 选我方队伍 + 敌方队伍 → 实时评分与克制明细 |
| 盟与成员 | 盟增删改、成员归属管理 |
| 克制数据 | 14 种队伍类型克制表可视化编辑（beats/lostBy 双向） |

---

## 9. 启动与关闭

```bat
双击「启动战报工具.bat」
  ├─ where node 探测（PATH 中 v24.19.0 可用）
  ├─ netstat 检测端口 3535 是否已监听（已运行则直接开浏览器）
  ├─ 后台启动 node src/server.js，日志写入 server.log
  └─ 自动打开 http://localhost:3535

双击「关闭战报工具.bat」→ 按端口 3535 结束进程
```

命令行启动：`npm start`（等价 `node src/server.js`）。

---

## 10. 依赖与模型

```json
dependencies: {
  "express", "ppu-paddle-ocr" (v6.4.0), "onnxruntime-node",
  "tesseract.js" (v5), "@tesseract.js-data/chi_sim"
}
```

- `npm run download-models`：从 ppu-paddle-ocr 官方模型镜像下载 PP-OCRv4 模型到 `models/`（ONNX 约 15MB，**不入 git**；字典 `ppocr_keys_v1_fixed.txt` 随仓库提交）
- 运行前需执行一次 `npm run download-models`（或 `npm run warmup` 预热）

---

## 11. 开发与测试

```bash
npm start              # 启动服务器
npm run warmup         # 预热 OCR 引擎（首次加载 ONNX 模型，需数十秒）
npm test               # 运行单元测试（node --test test/）
```

- 语法检查：`node --check src/server.js && node --check src/app.js && node --check src/db/index.js`
- 克制引擎测试：`node --test test/counter.test.js`（4 用例：兵种克制/类型推断/评分范围/克制表完整）
- 环境注意：本机无 Python；PowerShell 对中文路径乱码，命令用 `cmd /c` 包裹；长脚本写临时 .js 文件执行

---

## 12. 已知待办 / 风险

- **PP-OCRv4 对真实战报截图的识别效果尚未截图实测**（warmup 成功 ≠ 识别质量 OK），需用户上传截图验证，可能需微调 `ocr.js` 布局/解析规则或 `config.js` 识别参数
- 武将名金色小字识别率待实测；tactics 本地名字 <3 时需配置通义千问 API Key 才可自动补全
- `tools/` 下保留少量 `_verify_*.js` 开发临时脚本（已在 `.gitignore` 排除，不影响仓库整洁）
