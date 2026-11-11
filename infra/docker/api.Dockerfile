# ORBIT API — FastAPI + DuckDB data plane
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
COPY --from=ghcr.io/astral-sh/uv:0.5 /uv /usr/local/bin/uv
WORKDIR /app/apps/api

# dependencies first (layer cache)
COPY apps/api/pyproject.toml apps/api/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY apps/api/ ./
COPY pipelines/ /app/pipelines/
RUN uv sync --frozen --no-dev

ENV ORBIT_DATA_DIR=/data \
    ORBIT_PIPELINES_DIR=/app/pipelines \
    ORBIT_LOG_FORMAT=json \
    PATH="/app/apps/api/.venv/bin:$PATH"
VOLUME ["/data"]
EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://localhost:8000/api/health').status==200 else 1)"
# migrate + first-run bootstrap (idempotent), then serve
CMD ["sh", "-c", "python -m orbit.cli ensure && uvicorn orbit.main:app --host 0.0.0.0 --port 8000 --timeout-graceful-shutdown 5"]
