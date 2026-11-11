"""Shared API dependencies: actor attribution, read-only guard, pagination, errors."""

from __future__ import annotations

import re
from dataclasses import dataclass

from fastapi import Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from orbit.config import get_settings

_ACTOR = re.compile(r"^[a-z]+:[A-Za-z0-9._@-]{1,48}$")


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: dict | None = None):
        super().__init__(message)
        self.status, self.code, self.message, self.details = status, code, message, details


def not_found(kind: str, id_: str) -> ApiError:
    return ApiError(404, "not_found", f"{kind} '{id_}' not found")


def actor(x_orbit_actor: str | None = Header(default=None, description="Who performs the action, e.g. user:alex")) -> str:
    """Attribution for audit events. No auth in the local prototype — see docs/architecture.md."""
    if x_orbit_actor is None:
        return "user:demo"
    if not _ACTOR.match(x_orbit_actor):
        raise ApiError(422, "invalid_actor", "X-Orbit-Actor must look like 'user:name'")
    return x_orbit_actor


def require_writable() -> None:
    if get_settings().read_only:
        raise ApiError(403, "read_only", "This ORBIT deployment is a read-only showcase; mutations are disabled")


@dataclass
class Paging:
    page: int
    page_size: int

    @property
    def offset(self) -> int:
        return (self.page - 1) * self.page_size


def paging(page: int = Query(1, ge=1, le=10_000), page_size: int = Query(25, ge=1, le=200)) -> Paging:
    return Paging(page, page_size)


ID_PATTERN = r"^[A-Za-z0-9_\-:.]{1,96}$"


def error_response(status: int, code: str, message: str, details: dict | None = None) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message, "details": details}})


async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    return error_response(exc.status, exc.code, exc.message, exc.details)


async def http_error_handler(_: Request, exc: HTTPException) -> JSONResponse:
    return error_response(exc.status_code, "http_error", str(exc.detail))
