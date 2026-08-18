# 率土之滨 · 战报记录与分析工具

一个本地运行的《率土之滨》战报管理小工具：上传战报截图 → OCR 自动识别左右两侧队伍 → 保存到队伍库 → 根据兵种克制 + 队伍类型克制关系给出「上/不上」推荐。

## ✨ 功能

| 页面 | 功能 |
|------|------|
| 📷 战报录入 | 上传战报截图，OCR 自动识别我方/敌方武将、兵种、等级，可手动修正 |
| 🛡 队伍库 | 查看、搜索、删除已记录队伍 |
| 🎯 克制分析 | 选择我方+敌方队伍，综合兵种对位与队伍类型克制给出推荐 |
| 👥 盟与成员 | 维护盟和成员，人名模糊搜索，队伍归属成员 |
| ⚙ 克制数据 | 维护兵种克制与主流队伍类型克制关系（可增删改） |

## 🚀 快速开始

```bash
# 需要 Node.js v22.5+（内置 node:sqlite）
npm install            # 首次运行
npm run download-models  # 下载 OCR 模型（PP-OCRv4，约 15MB）
npm start              # 启动
```

启动后浏览器访问 **http://localhost:3535**

> 首次安装如遇 `spawn EPERM`，用 `npm install --ignore-scripts`（tesseract 的 postinstall 捐赠提示脚本在受限环境下会被拦截，不影响功能）。

## 🧠 OCR 识别引擎（三层）

| 优先级 | 引擎 | 说明 |
|--------|------|------|
| 1 | 通义千问 VL / DeepSeek 大模型 | 云端，识别率最高，需 API Key + 联网 |
| 2 | **本地 PP-OCRv4** | 服务端 `onnxruntime-node` 推理，离线高精度 |
| 3 | Tesseract.js | 浏览器端兜底（效果最弱） |

识别模式（⚙ 克制数据页可切换）：云端优先 / 本地优先 / 仅云端 / 仅本地。

**模型说明**：PP-OCRv4 模型（约 15MB）不在 git 仓库中，请用 `npm run download-models` 下载到 `models/` 目录（ONNX 模型 + 中文字典）。识别结果按图片 hash 缓存，同图秒回。

## 🗄 数据存储（SQLite）

所有数据保存在服务端 **`data/stzb.db`**（Node 内置 `node:sqlite`，运行时自动创建，不提交 git）：

- `alliances` / `members` / `teams` / `team_type_counters` / `ocr_cache` 表
- 前端内存缓存 + 后台自动同步，换浏览器/清缓存不再丢数据
- 识别后台历史记录存 `data/ocr-history.json`

## ⚔️ 克制规则说明

- **兵种克制**：骑 → 步 → 弓 → 骑（基础石头剪刀布），弩兵/重骑兵/枪兵为高级兵种
- **队伍类型克制**：内置蜀步、法刀、菜刀、肉步、大都督、蜀骑、魏智、五虎、垒实队、禁疗队、控制队等 14 种主流队伍的互相克制关系（默认数据，可在「⚙ 克制数据」页自行调整）
- **综合评分**：兵种对位（前锋对前锋、中军对中军、大营对大营，每点 ±12）+ 队伍类型克制（每层 ±25），范围 -100 ~ +100

## 🏗 架构总览

分层设计（参考 GitHub 开源最佳实践），依赖方向单向：`routes → services → db`

```
src/                        服务端源码（Node.js + Express）
├── server.js               入口：仅负责启动 HTTP 服务
├── app.js                  Express 应用装配（中间件、路由挂载、静态资源、错误处理）
├── config.js               配置中心（端口/路径/OCR 参数/云端端点）
├── routes/                 路由层（薄，只做参数解析与响应）
│   ├── data-routes.js      /api/data/*
│   ├── entity-routes.js    /api/alliances、/api/members、/api/teams、/api/team-type-counters
│   ├── ocr-routes.js       /api/ocr/local、/api/ocr/local/warmup
│   ├── cloud-routes.js     /api/ocr/cloud、/api/ocr/deepseek-parse
│   ├── realtime-routes.js  /api/ocr/session/*、/api/ocr/stream（SSE 识别后台）
│   └── index.js            路由汇总
├── services/               服务层（业务逻辑）
│   ├── ocr-service.js      本地 OCR（ppu-paddle-ocr + onnxruntime-node + PP-OCRv4，含缓存）
│   ├── cloud-service.js    云端大模型（通义千问 VL / DeepSeek）代理
│   └── realtime-service.js SSE 会话管理与历史记录
├── db/index.js             SQLite 数据层（node:sqlite）
└── middleware/             中间件（统一错误处理）
public/                     前端静态资源（原生 HTML/CSS/JS，无框架）
├── index.html              主页面（5 视图）
├── console.html            识别后台页（SSE 实时日志/历史）
└── js/                     app/ocr/counter/store/generals 模块
models/                     OCR 模型（不提交 git，download-models 下载）
data/                       运行时数据（不提交 git）
tools/                      运维脚本（下载模型/预热/建快捷方式）
test/                       测试
```

## 🧰 常用命令

| 命令 | 说明 |
|------|------|
| `npm start` | 启动服务器 |
| `npm run download-models` | 下载 PP-OCRv4 模型到 models/ |
| `npm run warmup` | 预热 OCR 引擎（提前加载模型） |
| `npm run setup-shortcuts` | 创建桌面快捷方式 |
| `npm test` | 运行测试 |

## 📝 说明

- 本工具数据完全本地，不上传任何个人信息
- 云端识别需自行配置 API Key（通义千问 / DeepSeek），仅用于截图识别，不存储原始图片
- 欢迎提 issue 与 PR
