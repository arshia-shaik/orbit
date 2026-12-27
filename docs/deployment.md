# Deployment

## Mode A: local full stack (implemented)

| Component | Local | Docker |
|---|---|---|
| Web console | `pnpm dev` (:3000) | `infra/docker/web.Dockerfile`, Next.js standalone |
| API + data plane | `uvicorn orbit.main:app` (:8000) | `infra/docker/api.Dockerfile`, entrypoint `orbit.cli ensure` then uvicorn |
| Operational DB | SQLite at `data/orbit.db` (WAL) | volume `orbit-data:/data` |
| Analytical engine | DuckDB in-process | same |
| Datasets | Parquet under `data/` | same volume |
| LLM | Ollama on the host (optional) | host via `host.docker.internal`, or `--profile llm` |

```bash
docker compose up --build                      # API waits for its healthcheck before the web starts
docker compose --profile llm up                # optional bundled Ollama
```

Verification status: the compose file validates (`docker compose config`), and the container
entrypoint and the Next.js standalone build were run locally. CI builds both images on every push
(`.github/workflows/ci.yml`).

## GitHub Codespaces (implemented)

`.devcontainer/` gives a one-click cloud environment: Python 3.12 and Node 22, `setup.sh` installs
dependencies and generates the baseline, `start.sh` starts the API on :8000 and the console on :3000.
Only port 3000 is forwarded: the console runs with `NEXT_PUBLIC_API_URL=""` and
`ORBIT_API_PROXY=http://localhost:8000`, so Next.js proxies `/api/*` (including the SSE stream) to the
API on the same origin. This mode was verified locally: all three browser E2E flows pass through the
proxy. The local LLM is disabled by default there (a 4-core Codespace is too slow for an 8B model).

## Mode B: public portfolio showcase (designed; read-only mode implemented)

Goal: let anyone click through ORBIT without exposing destructive endpoints, and without claiming
a static site runs live pipelines.

1. Locally, run a curated sequence (`make reset`, then a few Chaos Lab scenarios, resolving some) to produce a **recorded** `orbit.db` and sandbox.
2. Deploy the API image to a small container host (Fly.io, Render or Cloud Run) with the recorded `/data` volume and `ORBIT_READ_ONLY=true`. Every `POST` returns **403 `read_only`** (tested in `test_read_only_mode_blocks_mutations`).
3. Deploy the web image (or Vercel) with `NEXT_PUBLIC_API_URL` pointing at it. A persistent banner ("Read-only showcase, recorded data") appears on every page whenever the API reports `read_only`, so the UI never implies live ingestion.
4. Link the repository and the demo video from the landing card.

Remaining for Mode B: hiding mutating buttons when read-only (today they stay visible and fail
cleanly with a `read_only` toast), and the actual hosting step.

## Scaling path

| Concern | Prototype | Next step |
|---|---|---|
| Storage | local Parquet | S3/MinIO + the same DuckDB code (`httpfs`), or Iceberg tables |
| Metadata | SQLite | Postgres (already supported via `ORBIT_DATABASE_URL`) |
| Execution | in-process, single writer lock | queue (Redis/SQS) + stateless workers; a per-source lock instead of a global one |
| Orchestration | built-in daily cycle | adapter that observes Airflow/Dagster runs and OpenLineage events instead of running pipelines |
| Streaming |, | Kafka sources with micro-batch audit windows feeding the same contract checks |
| AuthN/Z | actor header | OIDC/SSO; approvals restricted to data-owner roles; signed audit log |
