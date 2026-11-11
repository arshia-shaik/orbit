"""Append-only audit trail. Every state change in ORBIT records who/what did it."""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy.orm import Session

from orbit.models import AuditEvent

log = logging.getLogger("orbit.audit")

SYSTEM = "system:orchestrator"
DETECTOR = "system:detector"
INVESTIGATOR = "ai:investigator"
REMEDIATOR = "system:remediation-engine"
SIMULATOR = "system:chaos-lab"


def record(
    session: Session,
    *,
    actor: str,
    action: str,
    entity_type: str,
    entity_id: str,
    message: str = "",
    incident_id: str | None = None,
    simulation_id: str | None = None,
    payload: dict[str, Any] | None = None,
) -> AuditEvent:
    ev = AuditEvent(
        actor=actor,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        message=message,
        incident_id=incident_id,
        simulation_id=simulation_id,
        payload=payload or {},
    )
    session.add(ev)
    session.flush()
    log.info("audit %s %s %s/%s %s", actor, action, entity_type, entity_id, message)
    return ev
