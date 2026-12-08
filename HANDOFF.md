# 心笺 AI 情感陪伴项目交接文档

> 更新日期：2026-12-04
> 当前版本：`0.1.0`
> 当前提交：`18cda20 feat: enforce valid chapter progression`
> GitHub：<https://github.com/Jolinsk601/xinjian-ai-companion>（私有仓库）
> 本地目录：`/Users/xueer/Documents/ChatGPT/心笺`
> 目标阶段：10–20 名成年用户、7 天封闭内测 MVP

## 0. 给接手 AI 的最短说明

这是一个原生 HTML/CSS/JavaScript 前端配合 Node.js 单进程薄服务的 AI 角色剧情陪伴产品。不要重写 React/Next.js，不要建设正式账号或 PostgreSQL，也不要接入真钱。

当前已经完成：

- 产品原型主流程；
- Node 同源静态服务和 API；
- DeepSeek / OpenAI / SiliconFlow 内部供应商适配（服务端环境变量托管 Key 与模型，禁止客户端传入 Key）；
- 分层每日对话额度（普通用户默认 10 条/天、会员 80 条/天、全局总上限 2000 条/天），模型不可用时自动切换“演示回复”兜底；
- 45 秒有效阅读；
- 章节关键词目标和有效对话判定；
- 服务端章节完成判定与自定义章节目标（按 `clientId + chapterId` 隔离持久化）；
- 下一章前置守卫；
- 服务端 JSONL/JSON 原子持久化（`events.jsonl`、`usage.json`、`custom-chapters.json`）、`.bak` 损坏恢复与严格脱敏；
- 客户端全链路事件上报（`POST /api/events`）与独立管理员口令保护的 14 项全局漏斗看板（`GET /api/dashboard`）；
- 服务端记忆 CRUD、软删除、5 类分类、5/25 容量限制与 `/api/chat` 权威召回剔除；
- `TEST_ACCESS_CODE` 封闭内测邀请口令门禁（HMAC `HttpOnly` Cookie + 防爆破限流）、模型输出安全拦截与断网/超时/错 Key 归一化；
- SHA-256 校验一键备份/恢复脚本（`npm run backup` / `npm run restore`）、真实模型安全冒烟脚本（`npm run smoke:provider`）与内测部署手册 [`DEPLOY_BETA.md`](DEPLOY_BETA.md)；
- 移动端 `100dvh`、底部安全区与 `16px` 防自动缩放适配，以及 7 章沉浸剧情扩写与聊天体验打磨；
- 32 项自动化测试。

当前工程开发（阶段 0–4）已全部就绪，开测前仅需由项目负责人在本机使用自有真实 Key 跑一次 `npm run smoke:provider`（DeepSeek / OpenAI / SiliconFlow）并在物理手机上扫一眼最终内测链接即可启动首批 3 人种子测试。

## 1. 产品与冻结范围

“心笺”面向成年用户，组合连续剧情、AI 角色聊天、长期记忆、模拟章节解锁、会员和创作者应援。

本期只做封闭内测验证，不做：

- 正式账号和跨设备同步；
- PostgreSQL 或正式数据库；
- React/Next.js 重写；
- 真实支付、退款、提现和结算；
- 自创剧情分支和三方分账；
- 公开注册、公开发布；
- 原生 App、语音、Live2D 和多语言；
- 完整审核后台。

冻结参数位于 `server/config.json`：

| 参数 | 当前值 |
| --- | ---: |
| 默认监听地址 / 端口 | `127.0.0.1:4173`（支持 `HOST` / `PORT` 环境变量覆盖） |
| 每角色演示轮数 | 5 |
| 最低有效阅读时间 | 45 秒 |
| 最低有效聊天轮数 | 3 |
| 普通用户/会员/全局每日请求上限 | 10 / 80 / 2000 |
| 默认模型 | `deepseek-chat` |
| 最大输出 | 300 tokens |
| 注入历史 | 最近 8 轮（服务端配置；当前前端最多发送 16 条历史消息） |
| 单角色记忆容量（普通 / 模拟会员） | 5 条 / 25 条 |

统一有效章节口径：

```text
有效阅读 ≥ 45 秒，并且（章节目标达成 或 有效对话 ≥ 3 轮）
```

## 2. 启动、测试与验证

要求 Node.js 20 或更高版本，无第三方 npm 依赖。

```bash
cd "/Users/xueer/Documents/ChatGPT/心笺"
npm start
```

打开：<http://127.0.0.1:4173>

接口：

- `GET /api/health`
- `GET /api/config`

测试：

```bash
npm test
npm run check
```

当前证据：

- 32 项 Node 自动化测试通过；
- 所有 JavaScript 文件通过 `node --check`；
- 浏览器已验证 45 秒阅读计时；
- 未达标时下一章被阻止；
- 夏棠第 1 章使用“好呀，我们一起去吃拉面吧”一轮达成关键词目标；
- 达标后第 2 章显示正常模拟解锁弹窗；
- 浏览器控制台无相关错误或警告。

注意：测试需要监听本机随机端口。在受限沙箱中运行 `npm test` 可能报 `listen EPERM`，需要允许本机端口监听；这不是代码失败。

## 3. 目录与职责

```text
心笺/
├── index.html                 # SPA 入口和脚本加载顺序
├── styles.css                # 全部样式
├── data.js                   # 角色、章节、目标、价格、危机词
├── config.js                 # 浏览器端安全默认配置和 /api/config 加载
├── valid.js                  # 有效对话和客户端目标即时判断
├── store.js                  # localStorage 状态、进度、钱包、记忆、事件
├── ai.js                     # sessionStorage Key、演示回复、同源 AI 请求
├── views.js                  # 全部视图 HTML
├── app.js                    # 路由、事件、计时、聊天和章节验证
├── server/
│   ├── server.js             # HTTP 服务和 API 路由
│   ├── config.json           # 冻结参数
│   ├── .env.example          # 环境变量模板（HOST、PORT、ADMIN_ACCESS_CODE、TEST_ACCESS_CODE、AI_PROVIDER、AI_MODEL、AI_API_KEY）
│   ├── data/                     # Git 忽略运行数据（events.jsonl / usage.json / custom-chapters.json）
│   ├── scripts/
│   │   ├── backup.js             # 带 SHA-256 清单校验的数据快照备份脚本
│   │   ├── restore.js            # 校验 SHA-256 并自动保留 pre-restore 快照的恢复脚本
│   │   └── smoke-provider.js     # 不落盘真实 Key 的三家模型连通与对话冒烟脚本
│   └── src/
│       ├── providers.js          # 供应商白名单、请求适配、断网/超时归一化与输出安全拦截
│       ├── chapter-validation.js # 服务端章节目标和有效解锁计算
│       ├── storage.js            # 单进程写队列、.tmp 原子替换、.bak 损坏恢复与容量裁剪
│       ├── events.js             # 双重脱敏事件记录、客户端事件白名单与原始事件零误差复算
│       ├── usage.js              # 每日用户/全局配额、章节达标与自定义章节目标持久化
│       ├── dashboard.js          # 管理员常量时间鉴权与 14 项核心指标/有效解锁分成聚合
│       ├── memory.js             # 按 clientId+charId 隔离的记忆 CRUD、软删除与召回过滤
│       └── access-gate.js        # 封闭内测邀请口令门禁、HMAC Cookie 与防爆破限流
├── DEPLOY_BETA.md                # 封闭内测部署、备份恢复与种子用户邀请手册
└── tests/
    ├── prototype-regressions.test.mjs
    ├── server-foundation.test.mjs
    ├── persistence-stage1.test.mjs
    ├── dashboard-stage2.test.mjs
    ├── memory-stage3.test.mjs
    └── beta-readiness-stage4.test.mjs
```

脚本加载顺序不可随意调整：

```text
data.js → config.js → valid.js → store.js → ai.js → views.js → app.js
```

## 4. 当前已实现功能

### 4.1 原型主流程

- 18+ 年龄确认和 AI 非真人说明；
- 3 个预置角色、3 个创作者、7 个章节；
- 角色广场、筛选、角色主页和章节阅读；
- 聊天、记忆、钱包、会员、应援；
- 创作者新建角色和章节；
- 本机数据面板、聊天导出和数据重置；
- 120 分钟连续使用提醒；
- 危机关键词短路和求助信息。

### 4.2 BYOK 与演示模式

- 未配置 Key 时，每个角色提供 5 轮本地预设回复；
- 首次进入聊天显示演示模式弹窗；
- 第 5 轮后禁用输入并引导添加 Key；
- DeepSeek、OpenAI（官方兼容接口）和 SiliconFlow（硅基流动）预设白名单供应商，前端启动时从 `/api/providers` 同步；
- 支持推荐模型和自定义模型名；
- Key 只存 `sessionStorage`；
- 浏览器不再直连模型供应商；
- 服务端不记录 Key；
- 真实模型失败时明确失败，不静默伪装成演示回复；
- 每个 `clientId` 每个上海自然日最多 40 次真实请求（已落盘持久化于 `server/data/usage.json`，重启后自动恢复）。

### 4.3 有效章节闭环

- 阅读页面仅在标签页可见时累计阅读秒数；
- 未达到 45 秒时章末按钮禁用；
- 每章有明确互动目标；
- 短文本、纯符号和重复文本不计有效轮次；
- 服务端 `POST /api/chapter/complete` 重新计算目标和有效轮次；
- 达标后标记“本章已达标”；
- 未完成前一章时，下一章不会进入金币解锁；
- 达标后才展示正常模拟扣币弹窗；
- 状态 schema 已升级到 v2，旧版本的“已读”状态会重置，避免绕过新规则。

## 5. API 契约

### `GET /api/health`

```json
{"ok":true,"service":"xinjian-intake","version":"0.1.0"}
```

### `GET /api/config`

返回可公开内测参数，不返回 Key、访问口令或供应商地址。

返回供应商 ID、名称和推荐模型，不返回服务端 endpoint。

```json
{
  "provider": "deepseek",
  "model": "deepseek-chat",
  "apiKey": "用户会话级 Key"
}
```

成功后返回归一化供应商、模型、文本和 usage。Key 不出现在响应。

### `POST /api/chat`

请求头：

```text
X-Client-Id: client_xxx
Content-Type: application/json
```

请求体：

```json
{
  "provider": "deepseek",
  "model": "deepseek-chat",
  "apiKey": "用户会话级 Key",
  "messages": [{"role":"system","content":"..."}]
}
```

服务端负责供应商白名单、模型名校验、输入长度、30 秒超时、危机短路和每日请求限制。

### `POST /api/chapter/complete`

```json
{
  "chapterId": "xia-1",
  "readSeconds": 45,
  "userTurns": ["好呀，我们一起去吃拉面吧"]
}
```

返回：

```json
{
  "eligible": true,
  "readMet": true,
  "goalMet": true,
  "validTurns": 1,
  "readSeconds": 45
}
```

### `GET /api/chapter/completions`

需要请求头 `X-Client-Id`，返回当前客户端已达标的章节状态映射。

### `GET /api/custom-chapters` 与 `POST /api/custom-chapters`

需要请求头 `X-Client-Id`，按 `clientId + chapterId` 隔离持久化创作者自定义章节的互动目标提示与关键词（禁止覆盖 7 个预置章节）。

### `POST /api/events`

需要请求头 `X-Client-Id`，仅接受客户端白名单行为事件（单条或最多 20 条批量），自动剥离任何敏感字段并拒绝客户端伪造服务端权威事件（如 `chapter_complete`、`chat_request`）。

### `GET /api/dashboard`

需要请求头 `X-Admin-Code`（与服务端环境变量 `ADMIN_ACCESS_CODE` 进行常量时间摘要比对；未配置时返回 `503`）。实时从 `events.jsonl` 零误差复算 14 项核心漏斗指标、模型成功率/耗时/Token、记忆操作计数与**仅统计有效解锁**的创作者分成。

### `GET / POST / PATCH / DELETE /api/memory`

需要请求头 `X-Client-Id`，按 `clientId + charId` 隔离持久化长期记忆（`server/data/memories.json`，配 `.bak` 备份；普通 5 条 / 模拟会员 25 条），支持 5 类分类与软删除时间戳审计；`/api/chat` 转发前权威过滤已软删除条目。

### `GET /api/auth/status`、`POST /api/auth/verify`、`POST /api/auth/logout`

当配置了 `TEST_ACCESS_CODE` 时启用封闭内测门禁：未验证请求访问 `/` 返回内测口令页，访问静态数据文件与业务 API 一律返回 `401 access_code_required`；验证通过后签发 7 天有效期的 HMAC `HttpOnly; SameSite=Lax` Cookie（口令明文不入 Cookie、不入日志），并具备单 IP 每分钟防爆破限流。

## 6. 状态与隐私边界

### 浏览器持久状态

`localStorage` key：`xinjian_mvp_v1`

包含：

- 模拟金币、会员、章节解锁；
- 章节阅读和互动进度；
- 聊天和记忆；
- 本地事件；
- 匿名 `clientId`；
- 用户偏好。

### 浏览器会话状态

`sessionStorage` key：`xinjian_ai_connection_v1`

仅包含：

- provider；
- model；
- 用户 API Key。

关闭标签页后 Key 应清除。旧版 localStorage 中的 `apiKey`、`baseUrl` 和 `model` 会在加载时删除。

### 当前服务器状态

服务端持久状态位于 `server/data/`（Git 忽略，静态文件服务已显式拦截 `/server/` 与隐藏文件访问）：

- `events.jsonl`：单行 JSON 事件流（含请求耗时、Token、状态码、章节校验结果，严格剔除 API Key、聊天原文、危机原文、`userTurns` 和记忆正文；支持行数与体积自动裁剪）；
- `usage.json`：按上海自然日持久化的 平台 AI 请求计数与各 `clientId` 的章节完成快照（写前备份 `.bak`，损坏时自动隔离 `.corrupt.*` 并回退恢复）；
- `custom-chapters.json`：按 `clientId + chapterId` 绑定的创作者自定义章节目标关键词；
- `memories.json`：按 `clientId + charId` 隔离的用户长期记忆与软删除审计状态（正文不进 `events.jsonl`）。

## 7. 明确边界与开测前人工确认项

1. **服务端判定在薄服务架构下的边界**：服务端重新计算规则，但 `readSeconds` 和 `userTurns` 仍由客户端上报。封闭内测模拟资产验证可接受，不可直接作为正式真钱结算依据。
2. **真实供应商自有 Key 冒烟（待负责人在终端用自有 Key 执行 1 次）**：适配层及断网/超时/错 Key/不安全输出均已通过自动化测试；开测前请按 [`DEPLOY_BETA.md`](DEPLOY_BETA.md) 执行 `npm run smoke:provider` 验证 DeepSeek、OpenAI 与 SiliconFlow 真实连通。
3. **移动端物理真机抽检**：已在真实 Chromium 内核下完成 `375×667`（微信小屏视口）、`390×844`（iOS Safari 视口）与 `412×915`（Android Chrome 视口）布局、无横向溢出与 `16px` 输入防缩放验证；正式发给 10–20 人前建议用手机实机扫开内测链接确认一次。
4. **危机文案合规提示**：站内 `12356 / 120 / 110` 危机拦截属于安全兜底，不构成医疗或心理咨询服务。

## 8. 推荐下一步执行顺序

### 阶段 A：JSONL 数据层（已完成）

建议新增：

```text
server/src/storage.js
server/src/events.js
server/src/usage.js
server/data/events.jsonl
server/data/usage.json
```

要求：

- `server/data/` 保持 Git 忽略；
- 单进程写入队列；
- 临时文件 + rename 原子更新快照；
- 事件不得包含 API Key、完整聊天正文或完整记忆；
- 请求额度和章节完成在重启后可恢复；
- 提供原始事件复算测试。

### 阶段 B：事件接口和看板（已完成）

新增：

- `POST /api/events`
- `GET /api/dashboard`

至少统计：

- 访问 → 角色 → 阅读 → 聊天 → 达标 → 解锁；
- 有效/无效章节完成；
- provider/model、耗时、Token、错误；
- 创作者收益只统计有效解锁；
- 危机事件只记类型，不记原文。

### 阶段 C：记忆服务化（已完成）

新增：

- `GET /api/memory?charId=`
- `POST /api/memory`
- `PATCH /api/memory/:id`
- `DELETE /api/memory/:id`

要求按 `clientId + charId` 隔离（普通 5 条 / 模拟会员 25 条），支持软删除、操作时间、5 类预设分类（`identity` / `preference` / `life` / `important_date` / `manual`）和连续 3 轮不再召回测试。

### 阶段 D：访问控制和内测准备（工程部分已完成）

- 测试口令；
- 邀请说明；
- 每日备份；
- 健康检查；
- 真机冒烟；
- 先邀请 3 名种子用户，再扩大到 10–20 人。

## 9. 下一阶段验收标准

- 服务重启后请求额度和事件不丢失；
- 原始事件可复算漏斗，误差为 0；
- Key、聊天正文和记忆不出现在日志或事件；
- 自定义章节可配置目标并完成；
- 记忆编辑、删除和召回通过；
- 测试口令阻止未授权访问；
- DeepSeek、OpenAI 和 SiliconFlow 各通过真实调用；
- iOS Safari、微信内浏览器、Android Chrome 各通过一次；
- 29 项现有测试持续通过，并补充访问口令与备份恢复测试。

## 10. Git 历史与恢复点

```text
18cda20 feat: enforce valid chapter progression
224285f feat: add secure BYOK and five-turn demos
afd9a82 feat: add thin service foundation
9d1f617 fix: preserve chapter greetings and member benefits
aaf1eea chore: import original prototype baseline
```

不要使用 `git reset --hard` 丢弃用户更改。需要回看原型时用提交历史或 `git show`。

## 11. 接手 AI 的操作约束

1. 先运行 `git status`、`npm test` 和 `npm run check`；
2. 不读取、打印、截图或提交真实 API Key；
3. 不把 BYOK Key 写入 localStorage、文件、日志或事件；
4. 不同时启动正式架构重写；
5. 不接入真钱、DNS、云购买或公开发布；
6. 危机处理不是医疗服务，正式文案需专业复核；
7. 每次改动同时更新测试、README/HANDOFF、已知风险；
8. 浏览器 UI 改动必须做实际页面回归，不能只跑语法检查；
9. 规划文档不是事实，始终以代码、测试和运行结果为准。

## 12. 当前结论

心笺已完成阶段 0–4 全部封闭内测工程建设（32 项自动化测试通过）：产品核心剧情与陪伴闭环、JSONL/JSON 原子持久化、跨用户 14 项漏斗看板、长期记忆软删除与召回过滤、以及封闭内测口令门禁和一键备份恢复均已就绪。完成自有真实 Key 的 `npm run smoke:provider` 冒烟后，即可按“先 3 名种子用户 → 再 10–20 人”启动 7 天封闭内测（注意：本版本仅限受邀封闭内测，不可用于真钱交易或公开发布）。
