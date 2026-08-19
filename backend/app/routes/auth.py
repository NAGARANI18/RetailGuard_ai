"""
RetailGuard AI
Auth API (Phase 8 — authentication & roles; Phase 9 — root admin)

There is no self-service signup anywhere in this app, for branch or
admin accounts — every account is created by an existing admin, via
POST /auth/users (role chosen at creation time) or promoted/demoted
via PATCH /auth/users/{id}/role.

That leaves one real question: how does the very first admin get in,
and what happens if every admin account is ever lost or locked out?
Earlier this relied on "the first account ever registered becomes
admin" plus a break-glass recovery endpoint — both self-service paths
that turned out to be exactly as fragile as the database they
depended on: a redeploy or an idle restart on a host with no durable
storage wiped the admin account, and there was no way back in except
through those same endpoints, against the same wiped database.

The fix: one admin identity — RETAILGUARD_ADMIN_EMAIL /
RETAILGUARD_ADMIN_PASSWORD, set once in the environment, never in the
database — is checked first on every login attempt, before the
database is even queried. A match logs in immediately and
upserts a matching "admin", "is_active" row so every other feature
that expects a real User row (uploaded_by, requested_by, User
Management's list) still works — but the row is a *cache* of that
identity, not its source of truth. Lose the database entirely and
this admin can still log in, and logging in repairs the row right
then. No recovery endpoint, no bootstrap race, no "who's the first
user" bookkeeping — just one identity that isn't stored anywhere that
can be wiped out from under it.

Only two roles exist: "admin" and "reviewer" — see VALID_ROLES in
app.services.security.
"""

import os
import secrets
from typing import Any, Dict, List

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Branch, User, UserBranchAssignment
from app.services.scheduler import SYSTEM_USER_EMAIL
from app.services.security import (
    VALID_ROLES,
    create_access_token,
    get_current_user,
    hash_password,
    require_roles,
    verify_password,
)


router = APIRouter(prefix="/auth", tags=["Auth"])


def _user_dict(user: User) -> Dict[str, Any]:
    return user.as_dict()


def _validate_email(email: str) -> str:
    email = str(email or "").strip().lower()

    if not email or "@" not in email or " " in email:
        raise HTTPException(
            status_code=422,
            detail="A valid email address is required.",
        )

    return email


def _validate_password(password: str) -> str:
    password = str(password or "")

    if len(password) < 8:
        raise HTTPException(
            status_code=422,
            detail="Password must be at least 8 characters.",
        )

    return password


# =========================================================
# ROOT ADMIN (env-anchored — see module docstring)
# =========================================================

def _check_root_admin(db: Session, email: str, password: str):
    """
    Returns the (created-or-repaired) User row if email/password match
    RETAILGUARD_ADMIN_EMAIL / RETAILGUARD_ADMIN_PASSWORD, else None.
    Both env vars must actually be set — an empty/unset root password
    never matches an empty submitted password.
    """

    root_email = os.environ.get(
        "RETAILGUARD_ADMIN_EMAIL", ""
    ).strip().lower()
    root_password = os.environ.get("RETAILGUARD_ADMIN_PASSWORD", "")

    if not root_email or not root_password:
        return None

    if email != root_email:
        return None

    if not secrets.compare_digest(password, root_password):
        return None

    user = db.query(User).filter(User.email == email).first()

    if user is None:
        user = User(email=email, hashed_password=hash_password(password))
        db.add(user)

    # Repaired on every successful login, not just created once — a
    # database that was wiped and rebuilt (no row at all), or a row
    # someone else demoted/deactivated by mistake, both self-heal back
    # to "admin, active, this password" the next time the real owner
    # logs in with it. This account cannot be locked out by anything
    # short of losing the environment variables themselves.
    user.hashed_password = hash_password(password)
    user.role = "admin"
    user.is_active = True

    db.commit()
    db.refresh(user)

    return user


# =========================================================
# LOGIN
# =========================================================

@router.post("/login")
def login(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:

    email = str(body.get("email") or "").strip().lower()
    password = str(body.get("password") or "")

    user = _check_root_admin(db, email, password)

    if user is None:
        user = db.query(User).filter(User.email == email).first()

        if user is None or not verify_password(
            password, user.hashed_password
        ):
            raise HTTPException(
                status_code=401,
                detail="Incorrect email or password.",
            )

        if not user.is_active:
            raise HTTPException(
                status_code=403,
                detail="This account has been deactivated.",
            )

    token = create_access_token(user)

    return {
        "success": True,
        "token": token,
        "user": _user_dict(user),
    }


# =========================================================
# CURRENT USER
# =========================================================

@router.get("/me")
def me(
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:

    return {
        "success": True,
        "user": _user_dict(current_user),
    }


# =========================================================
# LIST USERS (admin only)
# =========================================================

@router.get("/users")
def list_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:
    """
    The hidden scheduler account (SYSTEM_USER_EMAIL) is deliberately
    excluded — it's not a real person to manage, and an admin
    deactivating or demoting it by mistake would silently break every
    automated ingestion run.
    """

    users: List[User] = (
        db.query(User)
        .filter(User.email != SYSTEM_USER_EMAIL)
        .order_by(User.email)
        .all()
    )

    return {
        "success": True,
        "count": len(users),
        "users": [_user_dict(u) for u in users],
    }


# =========================================================
# CREATE USER (admin only)
# =========================================================

@router.post("/users")
def create_user(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:

    email = _validate_email(body.get("email"))
    password = _validate_password(body.get("password"))
    role = str(body.get("role") or "reviewer").strip().lower()

    if role not in VALID_ROLES:
        raise HTTPException(
            status_code=422,
            detail=f"role must be one of: {', '.join(VALID_ROLES)}.",
        )

    existing = db.query(User).filter(User.email == email).first()

    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"An account for '{email}' already exists.",
        )

    user = User(
        email=email,
        hashed_password=hash_password(password),
        role=role,
    )

    db.add(user)
    db.commit()
    db.refresh(user)

    return {
        "success": True,
        "user": _user_dict(user),
    }


# =========================================================
# UPDATE ROLE (admin only)
# =========================================================

@router.patch("/users/{user_id}/role")
def update_role(
    user_id: int,
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:

    role = str(body.get("role") or "").strip().lower()

    if role not in VALID_ROLES:
        raise HTTPException(
            status_code=422,
            detail=f"role must be one of: {', '.join(VALID_ROLES)}.",
        )

    user = db.query(User).filter(User.id == user_id).first()

    if user is None:
        raise HTTPException(
            status_code=404,
            detail=f"User {user_id} was not found.",
        )

    if user.email == SYSTEM_USER_EMAIL:
        raise HTTPException(
            status_code=400,
            detail="The automated ingestion account cannot be managed.",
        )

    if user.id == current_user.id and role != "admin":
        raise HTTPException(
            status_code=400,
            detail=(
                "You cannot remove your own admin access — ask "
                "another admin to change your role instead."
            ),
        )

    user.role = role
    db.commit()
    db.refresh(user)

    return {
        "success": True,
        "user": _user_dict(user),
    }


# =========================================================
# UPDATE ACTIVE STATE (admin only)
# =========================================================

@router.patch("/users/{user_id}/active")
def update_active(
    user_id: int,
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:

    is_active = body.get("is_active")

    if not isinstance(is_active, bool):
        raise HTTPException(
            status_code=422,
            detail="is_active must be a boolean.",
        )

    user = db.query(User).filter(User.id == user_id).first()

    if user is None:
        raise HTTPException(
            status_code=404,
            detail=f"User {user_id} was not found.",
        )

    if user.email == SYSTEM_USER_EMAIL:
        raise HTTPException(
            status_code=400,
            detail="The automated ingestion account cannot be managed.",
        )

    if user.id == current_user.id and not is_active:
        raise HTTPException(
            status_code=400,
            detail="You cannot deactivate your own account.",
        )

    user.is_active = is_active
    db.commit()
    db.refresh(user)

    return {
        "success": True,
        "user": _user_dict(user),
    }


# =========================================================
# UPDATE BRANCH ASSIGNMENTS (admin only)
# =========================================================

@router.patch("/users/{user_id}/branches")
def update_branch_assignments(
    user_id: int,
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:

    branch_ids = body.get("branch_ids")

    if not isinstance(branch_ids, list):
        raise HTTPException(
            status_code=422,
            detail="branch_ids must be a JSON array of branch ids.",
        )

    user = db.query(User).filter(User.id == user_id).first()

    if user is None:
        raise HTTPException(
            status_code=404,
            detail=f"User {user_id} was not found.",
        )

    try:
        requested_ids = {int(b) for b in branch_ids}
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=422,
            detail="branch_ids must be a JSON array of integers.",
        )

    # One branch per account, period — a branch account represents a
    # single store, so splitting its attention across more than one
    # branch isn't a real use case here.
    if len(requested_ids) > 1:
        raise HTTPException(
            status_code=422,
            detail="A branch account can only be assigned to one branch.",
        )

    valid_ids = {
        b.id
        for b in db.query(Branch)
        .filter(Branch.id.in_(requested_ids))
        .all()
    }

    unknown = requested_ids - valid_ids

    if unknown:
        raise HTTPException(
            status_code=422,
            detail=f"Unknown branch id(s): {sorted(unknown)}.",
        )

    # A branch already handed to one branch account can't also be
    # handed to another — each branch has exactly one owner at a
    # time. Reassign it away from the current owner first.
    conflicts = (
        db.query(Branch.name, User.email)
        .join(
            UserBranchAssignment,
            UserBranchAssignment.branch_id == Branch.id,
        )
        .join(User, User.id == UserBranchAssignment.user_id)
        .filter(
            UserBranchAssignment.branch_id.in_(requested_ids),
            UserBranchAssignment.user_id != user.id,
        )
        .all()
    )

    if conflicts:
        detail = ", ".join(
            f"{name} (already assigned to {email})"
            for name, email in conflicts
        )
        raise HTTPException(
            status_code=409,
            detail=f"Already assigned elsewhere: {detail}.",
        )

    db.query(UserBranchAssignment).filter(
        UserBranchAssignment.user_id == user.id
    ).delete()

    for branch_id in valid_ids:
        db.add(
            UserBranchAssignment(
                user_id=user.id, branch_id=branch_id
            )
        )

    db.commit()
    db.refresh(user)

    return {
        "success": True,
        "user": _user_dict(user),
    }
