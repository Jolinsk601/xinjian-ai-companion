# 心笺 7 天封闭内测部署与种子用户手册

> 适用阶段：10–20 名成年受邀用户、7 天封闭内测 MVP（平台托管 AI + 分层额度 + 模拟资产）

## 1. 部署拓扑建议

由于当前数据持久化采用单进程串行写队列 + POSIX 原子替换（`server/data/*.json(l)`），请部署在**单台轻量云主机（挂载持久磁盘）+ HTTPS 反向代理（Caddy / Nginx）**上，不要部署在多实例无状态 Serverless 上。

### 1.1 环境变量配置

在启动环境（如 `systemd` 或进程管理器）中设置：

```bash
HOST=127.0.0.1                  # 若由本机 Caddy/Nginx 反代保持 127.0.0.1；容器内可设为 0.0.0.0
PORT=4173                       # 服务监听端口
TEST_ACCESS_CODE=请设置高强度内测口令   # 非回环 HOST 必填，否则服务拒绝启动
ADMIN_ACCESS_CODE=请设置独立管理员口令  # 保护 #/admin 与 GET /api/dashboard，勿与内测口令相同
SESSION_SECRET=请设置随机长字符串       # 可选；用于签名 clientId 会话 Cookie
MEMBER_CLIENT_IDS=                     # 可选：服务端会员 clientId 白名单，逗号分隔
MEMBER_REDEMPTION_CODES=               # 可选：一次性会员兑换码，逗号分隔
TRUST_PROXY=true                       # 仅部署在可信反向代理之后时开启，否则不采信 X-Forwarded-For
```

启动命令（要求 Node.js ≥ 20）：

```bash
npm run check
npm test
npm start
```

健康检查探针：

```bash
curl -fsS http://127.0.0.1:4173/api/health
```

### 1.2 Caddy 极简 HTTPS 反向代理示例

```caddyfile
beta.your-domain.example {
  reverse_proxy 127.0.0.1:4173
}
```

*(仅当 `TRUST_PROXY=true` 时，服务端才会采信反代传入的 `X-Forwarded-Proto` 与 `X-Forwarded-For`，并为内测门禁 / 会话 `HttpOnly` Cookie 附加 `Secure` 属性；直接对公网暴露时请保持 `TRUST_PROXY=false`。)*

---

## 2. 每日自动备份与紧急恢复

备份目录默认输出到 `backups/`（已在 `.gitignore` 与静态服务黑名单中隔离），每个备份包含 `manifest.json` 与 SHA-256 完整性校验值，默认保留最近 14 份快照。

### 手动或定时备份（建议每日凌晨 `crontab` 执行）

```bash
npm run backup
```

Cron 示例（每日 04:15 备份）：

```cron
15 4 * * * cd /opt/xinjian && /usr/bin/npm run backup >> /var/log/xinjian-backup.log 2>&1
```

### 校验并恢复指定快照

```bash
npm run restore -- backups/backup-20261205T000000Z-xxxx
```

*(恢复前会自动校验全部文件 SHA-256，并将当前非空数据先备份到 `backups/pre-restore-*`。)*

---

## 3. 开测前真实供应商冒烟（3 条命令）

为遵守“密钥不进源码、日志或前端”的安全规范，请在服务端环境变量中配置平台 Key，并先在本机终端跑一次真实连通冒烟：

```bash
# 1. DeepSeek
AI_PROVIDER=deepseek AI_MODEL=deepseek-chat AI_API_KEY=sk-xxx npm run smoke:provider

# 2. OpenAI 官方接口
AI_PROVIDER=openai AI_MODEL=gpt-4.1-mini AI_API_KEY=sk-xxx npm run smoke:provider

# 3. SiliconFlow（硅基流动）
AI_PROVIDER=siliconflow AI_MODEL=deepseek-ai/DeepSeek-V3 AI_API_KEY=sk-xxx npm run smoke:provider
```

---

## 4. 灰度节奏与种子用户邀请文案模板

建议先邀请 **3 名熟人种子用户**试跑 24 小时，在 `#/admin` 核对漏斗与错误率为 0 异常后，再发放给其余 **10–20 名目标测试用户**。

### 发给受邀测试用户的说明模板

> 欢迎参加「心笺 · AI 角色剧场」7 天封闭内测！
>
> - **体验地址**：`<你的内测链接>`
> - **内测口令**：`<TEST_ACCESS_CODE>`（请勿外传）
> - **怎么玩**：
>   1. 仅限 **18 岁以上**成年人参与；站内所有角色均由 AI 扮演，不是真人。
>   2. 无需自己配置 API Key，直接进入角色对话即可使用平台托管 AI（普通用户每日享免费体验额度；会员资格由内测方发放的兑换码或服务端白名单决定，兑换后每日额度提升至 80 条）；阅读满 5 秒并在对话中完成章节目标（或 3 轮有效互动）即可开放下一章。
>   4. 站内赠送金币、模拟充值、会员与应援**全部是内测模拟数值，不会产生任何真实扣款**，请放心点击体验！
