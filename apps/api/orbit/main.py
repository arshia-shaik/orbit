"""FastAPI application factory. Run with ``uvicorn orbit.main:app``."""

from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware

from orbit import __version__
from orbit.api.deps import ApiError, api_error_handler, error_response, http_error_handler
from orbit.api.routes import ai, catalog, incidents, platform
from orbit.config import get_settings
from orbit.logging_setup import configure_logging

log = logging.getLogger("orbit.api")

DESCRIPTION = """
**ORBIT** detects data-quality failures in a sandboxed e-commerce data platform, traces their
downstream impact, investigates them with evidence-grounded AI (or deterministic rules when no
model is available), and drives *controlled*, human-approved remediation.

* All errors use the envelope `{"error": {"code", "message", "details"}}`.
* Mutating endpoints accept an optional `X-Orbit-Actor` header (e.g. `user:alex`) recorded in the audit log.
* Incident state transitions are validated server-side; illegal requests return **409**.
* When `ORBIT_READ_ONLY=true` every mutating endpoint returns **403**.
"""


@asynccontextmanager
async def lifespan(_: FastAPI):
    configure_logging()
    from orbit.cli import migrate
    from orbit.db import session_scope
    from orbit.services.catalog import seed_catalog

    migrate()
    with session_scope() as s:
        seed_catalog(s)
    log.info("ORBIT API %s ready (read_only=%s)", __version__, get_settings().read_only)
    yield


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title="ORBIT API", version=__version__, description=DESCRIPTION, lifespan=lifespan,
                  openapi_tags=[{"name": "platform"}, {"name": "catalog"}, {"name": "incidents"}, {"name": "chaos"}])
    app.add_middleware(CORSMiddleware, allow_origins=[o.strip() for o in s.cors_origins.split(",") if o.strip()],
                       allow_methods=["*"], allow_headers=["*"])
    app.add_exception_handler(ApiError, api_error_handler)
    app.add_exception_handler(HTTPException, http_error_handler)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        return error_response(422, "validation_error", "Request validation failed",
                              {"errors": [{"loc": list(e["loc"]), "msg": e["msg"]} for e in exc.errors()]})

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception):
        log.exception("unhandled error")
        return error_response(500, "internal_error", "Unexpected server error; see API logs")

    @app.middleware("http")
    async def _timing(request: Request, call_next):
        t0 = time.perf_counter()
        response = await call_next(request)
        response.headers["Server-Timing"] = f"app;dur={(time.perf_counter() - t0) * 1000:.1f}"
        return response

    for r in (platform.router, catalog.router, incidents.router, ai.router):
        app.include_router(r)
    return app


app = create_app()
