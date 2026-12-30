#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

PORT="${DSI_LINK_PORT:-5173}"
URL="http://127.0.0.1:${PORT}/"
LOG_FILE="${DSI_LINK_LOG_FILE:-/tmp/dsi-link-vite.log}"
PID_FILE="${DSI_LINK_PID_FILE:-/tmp/dsi-link-vite.pid}"

is_ready() {
  curl -fsS --max-time 2 "$URL" 2>/dev/null | grep -q 'DSi Link'
}

if is_ready; then
  echo "DSi Link is already running on port ${PORT}."
  exit 0
fi

pid=""
if [[ -f "$PID_FILE" ]]; then
  pid="$(cat "$PID_FILE")"
  if ! [[ "$pid" =~ ^[0-9]+$ ]] || ! kill -0 "$pid" 2>/dev/null; then
    pid=""
    rm -f "$PID_FILE"
  fi
fi

if [[ -z "$pid" ]]; then
  echo "Starting DSi Link on 0.0.0.0:${PORT}..."
  # Vite is long-running. Detach it so the lifecycle command can finish.
  nohup npm run dev -- --host 0.0.0.0 --port "$PORT" >"$LOG_FILE" 2>&1 < /dev/null &
  pid=$!
  echo "$pid" >"$PID_FILE"
else
  echo "Waiting for existing DSi Link process ${pid}..."
fi

for _ in {1..60}; do
  if is_ready; then
    echo "DSi Link is ready on port ${PORT}."
    exit 0
  fi
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "DSi Link exited before becoming ready. Log:" >&2
    tail -50 "$LOG_FILE" >&2 || true
    exit 1
  fi
  sleep 1
done

echo "DSi Link did not become ready within 60 seconds. Log:" >&2
tail -50 "$LOG_FILE" >&2 || true
exit 1
