#!/usr/bin/env bash
# Runs every time the Codespace starts: API on :8000, console on :3000 (which proxies /api to the API).
# Logs: /tmp/orbit-api.log and /tmp/orbit-web.log
set -uo pipefail
cd "$(dirname "$0")/.."
(cd apps/api && nohup bash -c "uv run python -m orbit.cli ensure && uv run uvicorn orbit.main:app --host 0.0.0.0 --port 8000 --timeout-graceful-shutdown 5" > /tmp/orbit-api.log 2>&1 &)
(cd apps/web && nohup pnpm dev --hostname 0.0.0.0 > /tmp/orbit-web.log 2>&1 &)
echo "ORBIT is starting: open the forwarded port 3000 (Ports tab). Logs in /tmp/orbit-*.log"
