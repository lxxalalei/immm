#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MULTICA_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
RUN_DIR="$SCRIPT_DIR/.lan-run"
mkdir -p "$RUN_DIR"

SKIP_BUILD=false
for arg in "$@"; do
  case "$arg" in
    --skip-build) SKIP_BUILD=true ;;
    -h|--help)
      echo "用法: $0 [--skip-build]"
      echo "  --skip-build  跳过 Go / Web / HXIM 编译，直接按当前构建产物重启内网服务"
      exit 0
      ;;
  esac
done

# 1. 加载环境变量
if [[ -f "$MULTICA_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$MULTICA_DIR/.env"
  set +a
else
  echo "❌ 未找到 $MULTICA_DIR/.env，请先参考 .env.example 配置数据库与密钥。"
  exit 1
fi

if [[ -f "$SCRIPT_DIR/lan.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$SCRIPT_DIR/lan.env"
  set +a
fi

LAN_PORT="${LAN_PORT:-8088}"
API_PORT="${API_PORT:-8080}"
WEB_PORT="${WEB_PORT:-3100}"
WORKSPACE_SLUG="${WORKSPACE_SLUG:-hxim-lab}"
HXIM_DIR="${HXIM_DIR:-$(cd "$MULTICA_DIR/.." && pwd)/HXIM}"

if [[ ! -d "$HXIM_DIR" ]]; then
  echo "❌ 未找到 HXIM 目录: $HXIM_DIR（请在 deploy/lan/lan.env 中设置 HXIM_DIR）"
  exit 1
fi

if ! command -v nginx >/dev/null 2>&1; then
  echo "❌ 未检测到 nginx。"
  echo "   macOS 请先执行: brew install nginx"
  echo "   Ubuntu/Debian 请先执行: sudo apt-get update && sudo apt-get install -y nginx"
  exit 1
fi

# 2. 自动探测局域网 IP
if [[ -z "${LAN_HOST:-}" ]]; then
  if command -v ipconfig >/dev/null 2>&1; then
    LAN_HOST="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
  fi
  if [[ -z "${LAN_HOST:-}" ]] && command -v hostname >/dev/null 2>&1; then
    LAN_HOST="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  LAN_HOST="${LAN_HOST:-127.0.0.1}"
fi

LAN_ORIGIN="${LAN_ORIGIN:-http://${LAN_HOST}:${LAN_PORT}}"
LAN_ORIGIN="${LAN_ORIGIN%/}"

# 构造统一同域运行所需环境变量（Web 后台与 HXIM 通过同一网关访问）
export PORT="$API_PORT"
export FRONTEND_ORIGIN="$LAN_ORIGIN"
export MULTICA_APP_URL="$LAN_ORIGIN"
export LOCAL_UPLOAD_BASE_URL="$LAN_ORIGIN"
export REMOTE_API_URL="http://127.0.0.1:${API_PORT}"
export NEXT_PUBLIC_API_URL=""
export CORS_ALLOWED_ORIGINS="${LAN_ORIGIN},http://localhost:${LAN_PORT},http://127.0.0.1:${LAN_PORT},http://localhost:5173"

# 3. 执行迁移与构建（除非传了 --skip-build）
if [[ "$SKIP_BUILD" != "true" ]]; then
  echo "▶ [1/4] 校验数据库迁移..."
  (cd "$MULTICA_DIR/server" && go run ./cmd/migrate up)

  echo "▶ [2/4] 编译 Go 后端服务 (server/bin/server)..."
  (cd "$MULTICA_DIR/server" && go build -o bin/server ./cmd/server)

  echo "▶ [3/4] 构建 Multica Web 后台 (同域相对路径模式)..."
  rm -f "$MULTICA_DIR/apps/web/.next/lock"
  (cd "$MULTICA_DIR" && pnpm --filter @multica/web build)

  echo "▶ [4/4] 构建 HXIM 静态客户端 (dist/)..."
  (cd "$HXIM_DIR" && VITE_API_BASE_URL="$LAN_ORIGIN" VITE_WORKBENCH_URL="${LAN_ORIGIN}/${WORKSPACE_SLUG}" npm run build)
fi

if [[ ! -f "$HXIM_DIR/dist/index.html" ]]; then
  echo "❌ 未找到 $HXIM_DIR/dist/index.html，请去掉 --skip-build 重新构建。"
  exit 1
fi
if [[ ! -x "$MULTICA_DIR/server/bin/server" ]]; then
  echo "❌ 未找到 $MULTICA_DIR/server/bin/server，请去掉 --skip-build 重新构建。"
  exit 1
fi

# 4. 生成并校对 Nginx 配置
RENDERED_NGINX="$RUN_DIR/nginx.conf"
python3 - <<PY
from pathlib import Path
tpl = Path("$SCRIPT_DIR/nginx.conf.template").read_text(encoding="utf-8")
out = (tpl
  .replace("__RUN_DIR__", "$RUN_DIR")
  .replace("__LAN_PORT__", "$LAN_PORT")
  .replace("__HXIM_DIST_DIR__", "$HXIM_DIR/dist")
  .replace("__API_UPSTREAM__", "127.0.0.1:$API_PORT")
  .replace("__API_PORT__", "$API_PORT")
  .replace("__WEB_PORT__", "$WEB_PORT")
)
Path("$RENDERED_NGINX").write_text(out, encoding="utf-8")
PY

nginx -t -c "$RENDERED_NGINX" -p "$RUN_DIR"

# 5. 停止旧实例并启动三件套
"$SCRIPT_DIR/stop-lan.sh" >/dev/null 2>&1 || true

echo "▶ 启动 Go 后端 (:${API_PORT})..."
(
  cd "$MULTICA_DIR"
  nohup ./server/bin/server >"$RUN_DIR/server.log" 2>&1 &
  echo $! >"$RUN_DIR/server.pid"
)

echo "▶ 启动 Multica Web (:${WEB_PORT})..."
(
  cd "$MULTICA_DIR"
  nohup pnpm --filter @multica/web exec next start --hostname 127.0.0.1 --port "$WEB_PORT" >"$RUN_DIR/web.log" 2>&1 &
  echo $! >"$RUN_DIR/web.pid"
)

echo "▶ 启动 Nginx 统一入口 (:${LAN_PORT})..."
nginx -c "$RENDERED_NGINX" -p "$RUN_DIR"

# 6. 健康检查
echo "▶ 等待服务就绪..."
for _ in $(seq 1 30); do
  if curl -s -o /dev/null "http://127.0.0.1:${LAN_PORT}/im/" && curl -s -o /dev/null "http://127.0.0.1:${API_PORT}/health"; then
    break
  fi
  sleep 1
done

echo ""
echo "✅ 内网试用一体服务已启动！"
echo "------------------------------------------------------------"
echo "  同事访问 HXIM 群聊端 : ${LAN_ORIGIN}/im/"
echo "  管理与智能体后台     : ${LAN_ORIGIN}/${WORKSPACE_SLUG}/settings?tab=hxim-connectors"
echo "  外部推送 Webhook 基址: ${LAN_ORIGIN}/api/webhooks/services/..."
echo "  日志目录             : $RUN_DIR"
echo "  停止服务             : $SCRIPT_DIR/stop-lan.sh"
echo "------------------------------------------------------------"
