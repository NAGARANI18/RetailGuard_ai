"""
RetailGuard AI
Audit Log API (Phase 2 — wire up the audit trail)
"""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import AuditLogEntry, Dataset, User
from app.services.security import get_current_user


router = APIRouter(prefix="/audit-log", tags=["Audit Log"])


@router.get("")
def list_audit_log(
    dataset_id: Optional[str] = None,
    action: Optional[str] = None,
    limit: int = 100,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """
    Every review decision ever made, most recent first. Filter by
    ?dataset_id=<the upload UUID> and/or ?action=accepted|rejected|corrected.
    """

    query = db.query(AuditLogEntry)

    if dataset_id:

        dataset = (
            db.query(Dataset)
            .filter(Dataset.dataset_id == dataset_id)
            .first()
        )

        if dataset is None:
            return {
                "success": True,
                "count": 0,
                "entries": [],
            }

        query = query.filter(
            AuditLogEntry.dataset_id == dataset.id
        )

    if action:
        query = query.filter(
            AuditLogEntry.action == action
        )

    entries: List[AuditLogEntry] = (
        query
        .order_by(AuditLogEntry.created_at.desc())
        .limit(limit)
        .all()
    )

    return {
        "success": True,
        "count": len(entries),
        "entries": [entry.as_dict() for entry in entries],
    }
