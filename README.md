# Ginkgo 内容工作台（国内独立部署版）

上传视频与封面 → 按 IP 生成文案 → 预览/编辑/复制 → 手动下载原片。不自动发布。

- 部署与验收说明：[国内版部署说明.md](./国内版部署说明.md)
- 数据迁移：[docs/数据迁移方案.md](./docs/数据迁移方案.md)
- Nginx 示例：[deploy/nginx.conf.example](./deploy/nginx.conf.example)

## 快速开始

```bash
# 首次：把 .env.example 复制为 .env，至少填 DATABASE_URL、SESSION_SECRET
pnpm install --frozen-lockfile
pnpm auth:init-admin --email admin@company.com   # 仅首次
pnpm dev
```

`pnpm dev` 会自动执行未应用的数据库迁移，然后启动开发服务器：`http://localhost:3000`。

Windows 可以直接双击项目根目录的 `start-local.cmd`，或在终端执行 `pnpm dev`。项目 `.npmrc` 已启用 pnpm 的 shell-emulator，不需要 Git Bash，也不需要手动设置 `NODE_ENV`。本机直连时把 `.env` 的 `TRUST_PROXY` 改为 `loopback`（不要写 `false`）。

本地联调默认 `AI_PROVIDER=mock`、`ASR_PROVIDER=off`：不调用任何付费接口，也不编造视频内容，生成的是可编辑的基础文案；正式环境需配置真实模型。

## 测试与构建

```bash
pnpm check   # 类型检查
pnpm test    # 单元/集成测试
pnpm build   # 前端 + 服务端
pnpm start   # 生产模式启动（需要先 build）
```

## 目录

```
server/auth/            密码、会话、邀请令牌、登录节流
server/adapters/llm/    国内模型（OpenAI 兼容 / mock）
server/adapters/asr/    语音识别（Whisper 兼容 / 百炼 / off）
server/storage/         本地磁盘 / S3 兼容存储、私有读链接、Range
server/media.ts         预览、下载、完整性、配音提取
server/uploadTransport.ts  8MB 分片上传与流式合并
client/src/pages/Login.tsx 本站登录页
scripts/                初始化管理员、改密、完整性重建、清单导出
drizzle/                表结构与迁移（0002 为国内版增量）
```

## 安全边界

- 素材桶保持私有；预览/下载都要求登录 + 成员权限。
- 登录 Cookie 为 HttpOnly + SameSite=Lax，HTTPS 下自动 Secure。
- 非 GET/HEAD 请求校验 Origin，阻断跨站提交。
- 生产环境缺少必要配置会直接拒绝启动。
