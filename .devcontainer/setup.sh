#!/usr/bin/env bash
# One-time setup when the Codespace is created: dependencies and the deterministic dataset.
set -euo pipefail
pip install --quiet uv
corepack enable
corepack prepare pnpm@10.33.2 --activate
(cd apps/api && uv sync && uv run python -m orbit.cli seed)
(cd apps/web && pnpm install --frozen-lockfile)
echo "ORBIT setup complete."
