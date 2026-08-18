"""
RetailGuard AI
Ingestion Status API (Phase 6 — scheduled automated ingestion)
"""

from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Branch, IngestionJob, User
from app.services.scheduler import (
    INCOMING_DIR,
    INGESTION_INTERVAL_SECONDS,
    run_ingestion_scan,
)
from app.services.security import get_current_user, require_roles


router = APIRouter(prefix="/ingestion", tags=["Ingestion"])


# =========================================================
# RECENT JOBS
# =========================================================

@router.get("/jobs")
def list_jobs(
    branch_id: Optional[int] = None,
    limit: int = 50,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> Dict[str, Any]:

    query = db.query(IngestionJob)

    if branch_id is not None:
        query = query.filter(
            IngestionJob.branch_id == branch_id
        )

    jobs: List[IngestionJob] = (
        query
        .order_by(IngestionJob.started_at.desc())
        .limit(limit)
        .all()
    )

    return {
        "success": True,
        "count": len(jobs),
        "jobs": [job.as_dict() for job in jobs],
    }


# =========================================================
# STATUS SUMMARY
# =========================================================

@router.get("/status")
def ingestion_status(
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> Dict[str, Any]:

    branches: List[Branch] = db.query(Branch).all()

    pending_by_branch = {}

    for branch in branches:

        branch_dir = INCOMING_DIR / str(branch.id)

        pending_by_branch[branch.name] = (
            len(list(branch_dir.glob("*.csv")))
            if branch_dir.exists()
            else 0
        )

    recent_jobs = (
        db.query(IngestionJob)
        .order_by(IngestionJob.started_at.desc())
        .limit(10)
        .all()
    )

    return {
        "success": True,
        "scan_interval_seconds": INGESTION_INTERVAL_SECONDS,
        "incoming_directory": str(INCOMING_DIR),
        "pending_files_by_branch": pending_by_branch,
        "recent_jobs": [job.as_dict() for job in recent_jobs],
    }


# =========================================================
# RUN NOW (manual trigger — demo / testing, without waiting
# for the scheduled interval)
# =========================================================

@router.post("/run-now")
def run_now(
    _: User = Depends(require_roles("admin", "reviewer")),
) -> Dict[str, Any]:

    summary = run_ingestion_scan()

    return {
        "success": True,
        **summary,
    }
