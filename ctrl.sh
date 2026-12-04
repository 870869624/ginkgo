#!/usr/bin/env bash
# Ginkgo 内容工作台 · 服务控制脚本（Node 直跑，无需容器）
# 用法：./ctrl.sh {start|stop|restart|status|logs|build}
set -euo pipefail

cd "$(dirname "$0")"

PID_FILE="logs/ginkgo.pid"
LOG_FILE="logs/ginkgo.log"
HEALTH_URL="http://127.0.0.1:3000/healthz"

mkdir -p logs

is_running() {
  [ -f "$PID_FILE" ] || return 1
  local pid
  pid="$(cat "$PID_FILE")"
  [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null
}

wait_healthy() {
  local i
  for i in $(seq 1 30); do
    if curl -fsS --max-time 1 "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi
    is_running || return 1
    sleep 0.5
  done
  return 1
}

start() {
  if is_running; then
    echo "[INFO] 服务已在运行（PID $(cat "$PID_FILE")）"
    return 0
  fi
  if [ ! -f .env ]; then
    echo "[ERROR] 缺少 .env，请先配置 DATABASE_URL / SESSION_SECRET"
    return 1
  fi
  if [ ! -f dist/index.js ]; then
    echo "[ERROR] 未找到 dist/index.js，请先执行：corepack pnpm build"
    return 1
  fi
  echo "[1/2] 启动服务..."
  NODE_ENV=production nohup node dist/index.js >> "$LOG_FILE" 2>&1 < /dev/null &
  echo $! > "$PID_FILE"
  echo "[2/2] 等待健康检查..."
  if wait_healthy; then
    echo "[OK] 服务已启动，PID $(cat "$PID_FILE")，日志：$LOG_FILE"
  else
    echo "[ERROR] 启动失败或健康检查未通过，最近日志："
    tail -n 20 "$LOG_FILE" 2>/dev/null || true
    return 1
  fi
}

stop() {
  if ! is_running; then
    echo "[INFO] 服务未运行"
    rm -f "$PID_FILE"
    return 0
  fi
  local pid
  pid="$(cat "$PID_FILE")"
  echo "停止服务（PID $pid）..."
  kill "$pid" 2>/dev/null || true
  for i in $(seq 1 20); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.2
  done
  if kill -0 "$pid" 2>/dev/null; then
    echo "[WARN] 进程未响应 SIGTERM，发送 SIGKILL"
    kill -9 "$pid" 2>/dev/null || true
  fi
  rm -f "$PID_FILE"
  echo "[OK] 已停止"
}

status() {
  if is_running; then
    echo "运行中（PID $(cat "$PID_FILE")）"
    if curl -fsS --max-time 2 "$HEALTH_URL" >/dev/null 2>&1; then
      echo "健康检查：OK"
    else
      echo "健康检查：失败"
    fi
  else
    echo "未运行"
  fi
}

logs() {
  tail -f "$LOG_FILE"
}

build() {
  corepack pnpm build
}

case "${1:-}" in
  start)   start ;;
  stop)    stop ;;
  restart) stop; start ;;
  status)  status ;;
  logs)    logs ;;
  build)   build ;;
  *)
    echo "用法：$0 {start|stop|restart|status|logs|build}"
    exit 1
    ;;
esac
