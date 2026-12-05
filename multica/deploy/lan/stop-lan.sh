#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_DIR="$SCRIPT_DIR/.lan-run"
RENDERED_NGINX="$RUN_DIR/nginx.conf"

if [[ -f "$RUN_DIR/nginx.pid" ]] && command -v nginx >/dev/null 2>&1 && [[ -f "$RENDERED_NGINX" ]]; then
  nginx -s quit -c "$RENDERED_NGINX" -p "$RUN_DIR" 2>/dev/null || kill "$(cat "$RUN_DIR/nginx.pid")" 2>/dev/null || true
  rm -f "$RUN_DIR/nginx.pid"
fi

for name in web server; do
  pid_file="$RUN_DIR/${name}.pid"
  if [[ -f "$pid_file" ]]; then
    pid="$(cat "$pid_file" || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      kill "$pid" 2>/dev/null || true
    fi
    rm -f "$pid_file"
  fi
done

echo "✅ 已停止内网试用服务。"
