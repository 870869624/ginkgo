#!/usr/bin/env bash
# 服务器直跑部署：安装依赖 + 构建 + 准备数据目录（Node 进程，无需容器）
# 用法：在项目根目录执行  bash deploy/deploy-direct.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] 未找到 Node.js，请先安装 Node.js 20+（建议 22）"
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "[ERROR] Node.js 版本过低（当前 $NODE_MAJOR），需要 20+"
  exit 1
fi
if [ ! -f .env ]; then
  echo "[ERROR] 缺少 .env。请先 cp .env.example .env 并填写 DATABASE_URL / SESSION_SECRET"
  exit 1
fi

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "[WARN] 未检测到 ffmpeg。视频配音识别需要它，请执行：apt update && apt install -y ffmpeg"
fi

echo "[1/3] 安装依赖..."
corepack enable
corepack pnpm install --frozen-lockfile

echo "[2/3] 构建..."
corepack pnpm build

echo "[3/3] 准备数据目录..."
mkdir -p data/storage
if id ginkgo >/dev/null 2>&1; then
  chown -R ginkgo:ginkgo data
fi

echo
echo "[OK] 构建完成。接下来："
echo "  1) 把 deploy/ginkgo.service.example 复制为 /etc/systemd/system/ginkgo.service"
echo "     按服务器实际路径修改 WorkingDirectory / EnvironmentFile / ExecStart"
echo "  2) systemctl daemon-reload && systemctl enable --now ginkgo"
echo "  3) curl http://127.0.0.1:3000/healthz   应返回 200"
echo "  4) 配好 Nginx + HTTPS，把域名指到本机 3000 端口"
