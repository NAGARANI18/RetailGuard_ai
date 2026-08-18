"""
RetailGuard AI
Branches API (Phase 3 — branch / store model)

The use case is explicitly "multiple store branches" — this is what
gives the app a real concept of one. Every dataset, quarantine record,
and (once Phase 6 lands) ingestion job carries a branch_id from here
on, instead of every upload being an anonymous, unscoped file.
"""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Branch, Dataset, User, UserBranchAssignment
from app.services.security import (
    get_assigned_branch_ids,
    get_current_user,
    require_roles,
    user_can_access_branch,
)


router = APIRouter(prefix="/branches", tags=["Branches"])


def _branch_dict(
    branch: Branch, assigned_users: Optional[List[str]] = None
) -> Dict[str, Any]:
    return {
        "id": branch.id,
        "name": branch.name,
        "region": branch.region,
        "created_at": branch.created_at.isoformat()
        if branch.created_at
        else None,
        # Which branch account(s) this branch belongs to — an admin
        # uploading on a branch's behalf needs to see this to pick
        # the right one, not just a bare branch name.
        "assigned_users": assigned_users or [],
    }


def _assigned_users_by_branch(
    db: Session, branch_ids: List[int]
) -> Dict[int, List[str]]:
    """
    One query for every branch's assigned user email(s) at once,
    instead of one query per branch.
    """

    if not branch_ids:
        return {}

    rows = (
        db.query(UserBranchAssignment.branch_id, User.email)
        .join(User, User.id == UserBranchAssignment.user_id)
        .filter(UserBranchAssignment.branch_id.in_(branch_ids))
        .all()
    )

    result: Dict[int, List[str]] = {}

    for branch_id, email in rows:
        result.setdefault(branch_id, []).append(email)

    return result


# =========================================================
# LIST BRANCHES
# =========================================================

@router.get("")
def list_branches(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:

    query = db.query(Branch)

    allowed_branch_ids = get_assigned_branch_ids(db, current_user)

    if allowed_branch_ids is not None:
        query = query.filter(Branch.id.in_(allowed_branch_ids))

    branches = query.order_by(Branch.name).all()

    assigned = _assigned_users_by_branch(db, [b.id for b in branches])

    return {
        "success": True,
        "count": len(branches),
        "branches": [
            _branch_dict(b, assigned.get(b.id)) for b in branches
        ],
    }


# =========================================================
# CREATE BRANCH
# =========================================================

@router.post("")
def create_branch(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    # Phase 8b — branches are set up by admins and assigned to branch
    # accounts (User Management); a branch account works within a
    # branch it's already been given, it doesn't create new ones.
    _: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:

    name = str(body.get("name") or "").strip()

    if not name:
        raise HTTPException(
            status_code=422,
            detail="A branch name is required.",
        )

    existing = (
        db.query(Branch)
        .filter(Branch.name == name)
        .first()
    )

    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"A branch named '{name}' already exists.",
        )

    branch = Branch(
        name=name,
        region=(body.get("region") or None),
    )

    db.add(branch)
    db.commit()
    db.refresh(branch)

    return {
        "success": True,
        "branch": _branch_dict(branch),
    }


# =========================================================
# ONE BRANCH, WITH ITS DATASETS
# =========================================================

@router.get("/{branch_id}")
def get_branch_detail(
    branch_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:

    branch = (
        db.query(Branch)
        .filter(Branch.id == branch_id)
        .first()
    )

    if branch is None:
        raise HTTPException(
            status_code=404,
            detail=f"Branch {branch_id} was not found.",
        )

    if not user_can_access_branch(db, current_user, branch_id):
        raise HTTPException(
            status_code=403,
            detail="This branch is not one of your assigned branches.",
        )

    datasets: List[Dataset] = (
        db.query(Dataset)
        .filter(Dataset.branch_id == branch_id)
        .order_by(Dataset.uploaded_at.desc())
        .all()
    )

    assigned = _assigned_users_by_branch(db, [branch_id])

    return {
        "success": True,
        "branch": _branch_dict(branch, assigned.get(branch_id)),
        "dataset_count": len(datasets),
        "datasets": [d.as_dict() for d in datasets],
    }
