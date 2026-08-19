"""
RetailGuard AI
Analytics API (Phase 9 — quality trends & history)

Every analysis is already durably recorded in the datasets table
(Phase 1), tagged with a branch (Phase 3). Before this phase, that
data had no consumer — each analysis was a one-off snapshot, gone the
moment a new file replaced it in the frontend's memory, and "is
branch 5's data quality getting worse?" was completely unanswerable
without manually opening old files. This is what makes it answerable.
"""

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Branch, Dataset, QualityIssue, User
from app.services.security import (
    get_assigned_branch_ids,
    get_current_user,
    require_roles,
    user_can_access_branch,
)


router = APIRouter(prefix="/analytics", tags=["Analytics"])


# =========================================================
# QUALITY TRENDS (one branch, over time)
# =========================================================

@router.get("/quality-trends")
def quality_trends(
    branch_id: Optional[int] = None,
    days: int = 30,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """
    A time-ordered series of {uploaded_at, quality_score, ...} for
    charting — scoped to one branch, or every branch the current
    account can see if branch_id is omitted (every branch for an
    admin or an unassigned branch account; only its own assigned
    branches otherwise).
    """

    cutoff = datetime.now(timezone.utc) - timedelta(days=days)

    query = db.query(Dataset).filter(
        Dataset.uploaded_at >= cutoff,
        Dataset.quality_score.isnot(None),
    )

    if branch_id is not None:

        if not user_can_access_branch(db, current_user, branch_id):
            raise HTTPException(
                status_code=403,
                detail="This branch does not belong to one of your "
                "assigned branches.",
            )

        query = query.filter(Dataset.branch_id == branch_id)

    else:
        allowed_branch_ids = get_assigned_branch_ids(db, current_user)

        if allowed_branch_ids is not None:
            query = query.filter(Dataset.branch_id.in_(allowed_branch_ids))

    datasets: List[Dataset] = (
        query.order_by(Dataset.uploaded_at.asc()).all()
    )

    return {
        "success": True,
        "branch_id": branch_id,
        "days": days,
        "points": [
            {
                "dataset_id": dataset.dataset_id,
                "filename": dataset.filename,
                "uploaded_at": dataset.uploaded_at.isoformat(),
                # Before cleaning (scored at detection time) and
                # after (scored again once/if this dataset was
                # actually cleaned — None until then, not 0, so a
                # chart can tell "not cleaned yet" apart from "scored
                # zero").
                "quality_score": dataset.quality_score,
                "cleaned_quality_score": dataset.cleaned_quality_score,
                "unresolved_row_count": dataset.unresolved_row_count,
                "source_row_count": dataset.source_row_count,
            }
            for dataset in datasets
        ],
    }


# =========================================================
# BRANCH SUMMARY ("branches to watch")
# =========================================================

@router.get("/branch-summary")
def branch_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """
    For every branch the current account can see (every branch for an
    admin or an unassigned branch account; only its own assigned
    branches otherwise): its latest quality score, the score from the
    upload before that, and the delta between them — sorted so the
    branch with the sharpest drop appears first. A branch with fewer
    than two analyzed uploads has no delta yet and sorts last, not
    first (a missing delta is not the same as a bad one).
    """

    branches_query = db.query(Branch)

    allowed_branch_ids = get_assigned_branch_ids(db, current_user)

    if allowed_branch_ids is not None:
        branches_query = branches_query.filter(
            Branch.id.in_(allowed_branch_ids)
        )

    branches: List[Branch] = branches_query.all()

    summaries = []

    for branch in branches:

        recent = (
            db.query(Dataset)
            .filter(
                Dataset.branch_id == branch.id,
                Dataset.quality_score.isnot(None),
            )
            .order_by(Dataset.uploaded_at.desc())
            .limit(2)
            .all()
        )

        latest = recent[0] if len(recent) > 0 else None
        previous = recent[1] if len(recent) > 1 else None

        latest_score = latest.quality_score if latest else None
        previous_score = previous.quality_score if previous else None

        delta = (
            round(latest_score - previous_score, 2)
            if latest_score is not None
            and previous_score is not None
            else None
        )

        dataset_count = (
            db.query(Dataset)
            .filter(Dataset.branch_id == branch.id)
            .count()
        )

        summaries.append(
            {
                "branch_id": branch.id,
                "branch_name": branch.name,
                "latest_quality_score": latest_score,
                "previous_quality_score": previous_score,
                "delta": delta,
                "latest_uploaded_at": latest.uploaded_at.isoformat()
                if latest
                else None,
                "dataset_count": dataset_count,
            }
        )

    # Sharpest drop first (most negative delta). Branches with no
    # delta yet (0 or 1 analyzed upload) sort to the end — nothing
    # to watch there yet, not "worse than everything else."
    summaries.sort(
        key=lambda summary: (
            summary["delta"] is None,
            summary["delta"] if summary["delta"] is not None else 0,
        )
    )

    return {
        "success": True,
        "branches": summaries,
    }


# =========================================================
# BRANCH COMPARISON (Phase 8b — admin's cross-branch view)
# =========================================================

@router.get("/branch-comparison")
def branch_comparison(
    db: Session = Depends(get_db),
    # Admin-only — this is exactly the "full data across every
    # branch, side by side" view a branch account must not get, since
    # it would defeat the point of scoping a branch account to its
    # own branch in the first place.
    _: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:
    """
    One row per branch with everything needed for a side-by-side
    comparison chart: how many datasets it's submitted, its average
    and latest quality score, and how its issues break down by type
    — so an admin can see not just *that* a branch is worse, but
    *why* (e.g. "mostly wrong data types" vs. "mostly duplicates").
    """

    branches: List[Branch] = db.query(Branch).order_by(Branch.name).all()

    comparison = []

    for branch in branches:

        datasets: List[Dataset] = (
            db.query(Dataset)
            .filter(Dataset.branch_id == branch.id)
            .order_by(Dataset.uploaded_at.desc())
            .all()
        )

        scored = [
            d.quality_score
            for d in datasets
            if d.quality_score is not None
        ]

        avg_score = (
            round(sum(scored) / len(scored), 2) if scored else None
        )

        latest_score = scored[0] if scored else None

        dataset_ids = [d.id for d in datasets]

        issue_totals: Dict[str, int] = {}

        if dataset_ids:

            issues: List[QualityIssue] = (
                db.query(QualityIssue)
                .filter(QualityIssue.dataset_id.in_(dataset_ids))
                .all()
            )

            for issue in issues:
                issue_totals[issue.issue_type] = (
                    issue_totals.get(issue.issue_type, 0) + 1
                )

        comparison.append(
            {
                "branch_id": branch.id,
                "branch_name": branch.name,
                "dataset_count": len(datasets),
                "analyzed_count": len(scored),
                "average_quality_score": avg_score,
                "latest_quality_score": latest_score,
                "issue_totals": issue_totals,
                "total_issues": sum(issue_totals.values()),
            }
        )

    # Worst average quality first — the branches most worth an
    # admin's attention lead the comparison, not trail it.
    comparison.sort(
        key=lambda row: (
            row["average_quality_score"] is None,
            row["average_quality_score"]
            if row["average_quality_score"] is not None
            else 0,
        )
    )

    return {
        "success": True,
        "branches": comparison,
    }
