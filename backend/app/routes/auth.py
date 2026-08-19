"""
RetailGuard AI
Auth API (Phase 8 — authentication & roles)

Bootstrapping: the very first account ever registered becomes admin
automatically — there is no other admin yet to grant that role, so
this is the one and only self-service path into the system.
POST /auth/register then closes for good — every account after that,
admin or branch, is created directly by an existing admin via
POST /auth/users (role chosen at creation time) or promoted/demoted
via PATCH /auth/users/{id}/role. There is no self-service signup for
branch accounts at all; GET /auth/setup-status lets the login screen
know whether that one-time bootstrap step is still available. Only
two roles exist: "admin" and "reviewer" — see VALID_ROLES in
app.services.security.
"""

import os
import secrets
from typing import Any, Dict, List

from fastapi import APIRouter, Body, Depends, Header, HTTPException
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
# SETUP STATUS (public — lets the login screen know whether the
# one-time bootstrap registration below is still available, without
# requiring a token to ask)
# =========================================================

def _no_real_users_yet(db: Session) -> bool:
    # The hidden scheduler account (SYSTEM_USER_EMAIL) exists from the
    # very first automated ingestion scan, often before any real
    # person has ever registered — it must not count as a real user,
    # or bootstrap registration would look permanently closed.
    return (
        db.query(User)
        .filter(User.email != SYSTEM_USER_EMAIL)
        .count()
        == 0
    )


@router.get("/setup-status")
def setup_status(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return {
        "success": True,
        "needs_setup": _no_real_users_yet(db),
    }


# =========================================================
# REGISTER (bootstrap only — creates the very first admin account.
# Once that account exists, self-service registration is closed for
# good; every account after it — branch or admin — is created by an
# existing admin from User Management, never self-registered. This
# is what actually enforces "no branch signup," not just hiding the
# option in the UI.)
# =========================================================

@router.post("/register")
def register(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:

    if not _no_real_users_yet(db):
        raise HTTPException(
            status_code=403,
            detail=(
                "Registration is closed — an admin account already "
                "exists. Ask an admin to create your account from "
                "User Management."
            ),
        )

    email = _validate_email(body.get("email"))
    password = _validate_password(body.get("password"))

    existing = db.query(User).filter(User.email == email).first()

    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"An account for '{email}' already exists.",
        )

    user = User(
        email=email,
        hashed_password=hash_password(password),
        role="admin",
    )

    db.add(user)
    db.commit()
    db.refresh(user)

    token = create_access_token(user)

    return {
        "success": True,
        "token": token,
        "user": _user_dict(user),
    }


# =========================================================
# ADMIN RECOVERY (break-glass — disabled unless explicitly turned on)
#
# Once bootstrap registration closes, there's deliberately no
# self-service way back in if every admin account gets locked out or
# its password lost — that's the whole point of closing it. This is
# the escape hatch: it only exists at all when
# RETAILGUARD_ADMIN_RECOVERY_KEY is set in the environment (unset by
# default in render.yaml — sync: false, never committed), and even
# then only works for whoever knows that secret. Turn it on in the
# Render dashboard only when actually locked out, use it once, then
# unset it again — leaving it on is leaving a spare key under the mat.
# =========================================================

@router.post("/admin-recovery")
def admin_recovery(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    x_recovery_key: str = Header(default=""),
) -> Dict[str, Any]:

    configured_key = os.environ.get(
        "RETAILGUARD_ADMIN_RECOVERY_KEY", ""
    )

    # No key configured means this endpoint doesn't exist, full stop
    # — same 404 either way, so an anonymous prober can't even tell
    # recovery mode is off versus just guarding a real secret.
    if not configured_key or not secrets.compare_digest(
        x_recovery_key or "", configured_key
    ):
        raise HTTPException(status_code=404, detail="Not found.")

    email = _validate_email(body.get("email"))
    password = _validate_password(body.get("password"))

    user = db.query(User).filter(User.email == email).first()

    if user is None:
        user = User(email=email, hashed_password=hash_password(password))
        db.add(user)

    user.hashed_password = hash_password(password)
    user.role = "admin"
    user.is_active = True

    db.commit()
    db.refresh(user)

    token = create_access_token(user)

    return {
        "success": True,
        "token": token,
        "user": _user_dict(user),
    }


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
