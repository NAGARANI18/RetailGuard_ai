"""
RetailGuard AI
Datasets Read API (Phase 1 — persistence layer)

Minimal read surface over the new database tables, mainly to make the
persistence layer verifiable and immediately useful — not the full
history/trends UI (that's Phase 9). Every value here comes from SQL,
not from re-reading any CSV.
"""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Dataset, QualityIssue, QuarantineRecord, User
from app.services.security import (
    get_assigned_branch_ids,
    get_current_user,
    user_can_access_branch,
)


router = APIRouter(prefix="/datasets", tags=["Datasets"])


# =========================================================
# LIST DATASETS
# =========================================================

@router.get("")
def list_datasets(
    branch_id: Optional[int] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """
    Every screen that needs "just this branch's data" filters through
    here — pass ?branch_id=12 to scope the list, or omit it to see
    every branch this account is allowed to see (Phase 8b: an admin
    sees all of them; a branch account is narrowed to whatever it's
    been assigned, via app.services.security.get_assigned_branch_ids).

    ?status=uploaded is what the admin queue uses to find datasets
    nobody has analyzed yet.
    """

    query = db.query(Dataset)

    allowed_branch_ids = get_assigned_branch_ids(db, current_user)

    if allowed_branch_ids is not None:
        query = query.filter(
            Dataset.branch_id.in_(allowed_branch_ids)
        )

    if branch_id is not None:
        query = query.filter(Dataset.branch_id == branch_id)

    if status is not None:
        query = query.filter(Dataset.status == status)

    datasets = (
        query
        .order_by(Dataset.uploaded_at.desc())
        .all()
    )

    return {
        "success": True,
        "count": len(datasets),
        "branch_id": branch_id,
        "datasets": [dataset.as_dict() for dataset in datasets],
    }


# =========================================================
# ONE DATASET, WITH ISSUE + QUARANTINE BREAKDOWN
# =========================================================

@router.get("/{dataset_id}")
def get_dataset_detail(
    dataset_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:

    dataset = (
        db.query(Dataset)
        .filter(Dataset.dataset_id == dataset_id)
        .first()
    )

    if dataset is None:
        raise HTTPException(
            status_code=404,
            detail=f"No persisted record for dataset '{dataset_id}'. "
            "It may have been analyzed before the database layer existed.",
        )

    if not user_can_access_branch(db, current_user, dataset.branch_id):
        raise HTTPException(
            status_code=403,
            detail="This dataset does not belong to one of your "
            "assigned branches.",
        )

    issues: List[QualityIssue] = (
        db.query(QualityIssue)
        .filter(QualityIssue.dataset_id == dataset.id)
        .all()
    )

    quarantine_records: List[QuarantineRecord] = (
        db.query(QuarantineRecord)
        .filter(QuarantineRecord.dataset_id == dataset.id)
        .order_by(QuarantineRecord.row_index)
        .all()
    )

    issue_counts: Dict[str, int] = {}

    for issue in issues:
        issue_counts[issue.issue_type] = (
            issue_counts.get(issue.issue_type, 0) + 1
        )

    status_counts: Dict[str, int] = {}

    for record in quarantine_records:
        status_counts[record.status] = (
            status_counts.get(record.status, 0) + 1
        )

    return {
        "success": True,
        "dataset": dataset.as_dict(),
        "issue_counts": issue_counts,
        "quarantine_status_counts": status_counts,
        "issues": [issue.as_dict() for issue in issues],
        "quarantine_records": [
            record.as_dict() for record in quarantine_records
        ],
    }
