# 心笺交接包清单

生成日期：2026-12-04

本交接包用于交给新的 AI 或开发者继续完成封闭内测 MVP。

## 包含内容

- 可直接运行的前端与 Node.js 薄服务源码；
- 自动化测试；
- `README.md`：启动与基础功能说明；
- `HANDOFF.md`：完整项目状态、接口、风险和后续顺序；
- `server/.env.example`：环境变量示例，不含真实密钥；
- Git 仓库地址和当前提交信息。

## 有意排除

- `.git/` Git 本地历史与认证信息；
- `.env` 和任何真实 API Key；
- `server/data/` 运行数据；
- `node_modules/`、日志、系统文件和已有交付压缩包。

## 接手后的第一组命令

```bash
npm test
npm run check
npm start
```

随后打开 <http://127.0.0.1:4173>。详细开发顺序以 `HANDOFF.md` 为准。
