"""
RetailGuard AI
Security (Phase 8 — authentication & roles)

Password hashing uses hashlib's pbkdf2_hmac directly — stdlib only,
no bcrypt/passlib binary dependency to fight with on Windows. Tokens
are signed JWTs (HS256, via PyJWT) carrying the user id, email, and
role, so every protected route can authorize without a database round
trip beyond loading the user row itself.

RETAILGUARD_SECRET_KEY should be set in any real deployment; the
fallback below is a local-dev convenience, not a production default.
"""

import hashlib
import hmac
import os
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User, UserBranchAssignment


SECRET_KEY = os.environ.get(
    "RETAILGUARD_SECRET_KEY",
    "dev-only-insecure-secret-change-me",
)

ALGORITHM = "HS256"

ACCESS_TOKEN_EXPIRE_MINUTES = int(
    os.environ.get("RETAILGUARD_TOKEN_MINUTES", "480")
)

PBKDF2_ITERATIONS = 260_000

VALID_ROLES = ("admin", "reviewer")

# auto_error=False so a missing token raises our own 401 (with a
# message consistent with every other auth failure here) instead of
# FastAPI's generic one.
oauth2_scheme = OAuth2PasswordBearer(
    tokenUrl="/auth/login", auto_error=False
)


# =========================================================
# PASSWORDS
# =========================================================

def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        bytes.fromhex(salt),
        PBKDF2_ITERATIONS,
    )
    return f"{salt}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        salt, digest_hex = stored.split("$", 1)
    except ValueError:
        return False

    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        bytes.fromhex(salt),
        PBKDF2_ITERATIONS,
    )

    # Constant-time compare — a timing side channel on password
    # verification is a real (if narrow) vulnerability.
    return hmac.compare_digest(digest.hex(), digest_hex)


# =========================================================
# TOKENS
# =========================================================

def create_access_token(user: User) -> str:
    expire = datetime.now(timezone.utc) + timedelta(
        minutes=ACCESS_TOKEN_EXPIRE_MINUTES
    )

    payload = {
        "sub": str(user.id),
        "email": user.email,
        "role": user.role,
        "exp": expire,
    }

    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def decode_access_token(token: str) -> Optional[dict]:
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None


# =========================================================
# ROUTE DEPENDENCIES
# =========================================================

def _unauthorized() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Not authenticated.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def get_current_user(
    token: Optional[str] = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:

    if not token:
        raise _unauthorized()

    payload = decode_access_token(token)

    if payload is None or payload.get("sub") is None:
        raise _unauthorized()

    try:
        user_id = int(payload["sub"])
    except (TypeError, ValueError):
        raise _unauthorized()

    user = db.query(User).filter(User.id == user_id).first()

    if user is None or not user.is_active:
        raise _unauthorized()

    return user


def require_roles(*roles: str):
    """
    Route dependency factory: require_roles("admin", "reviewer") lets
    an endpoint declare its own allowed roles inline, e.g.

        current_user: User = Depends(require_roles("admin"))
    """

    def _dependency(
        current_user: User = Depends(get_current_user),
    ) -> User:

        if current_user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "This action requires one of these roles: "
                    f"{', '.join(roles)}."
                ),
            )

        return current_user

    return _dependency


# =========================================================
# BRANCH SCOPING (Phase 8b — admin vs. branch separation)
# =========================================================
#
# Policy: "every branch" is an admin-only concept. A reviewer (branch
# account) sees exactly the branch it's been assigned — and nothing
# at all until an admin assigns one. There is no permissive fallback
# to "everything" for an unassigned reviewer anymore; that used to be
# the default for a small deployment nobody had scoped yet, but it
# also meant a brand-new, not-yet-configured branch account could see
# every other branch's data, which is exactly the access a branch
# account should never have.

def get_assigned_branch_ids(
    db: Session, user: User
) -> Optional[list]:
    """
    None means "no restriction — every branch," and is only ever
    returned for an admin. A reviewer always gets a real list — empty
    if nothing's been assigned yet, meaning "no access," not
    "everything."
    """

    if user.role == "admin":
        return None

    assignments = (
        db.query(UserBranchAssignment.branch_id)
        .filter(UserBranchAssignment.user_id == user.id)
        .all()
    )

    return [row[0] for row in assignments]


def user_can_access_branch(
    db: Session, user: User, branch_id: Optional[int]
) -> bool:
    """
    branch_id=None (an unassigned dataset/branch) is only ever
    accessible to an admin — a branch account, by definition, only
    ever sees data that actually belongs to its one assigned branch.
    """

    allowed = get_assigned_branch_ids(db, user)

    if allowed is None:
        return True  # admin — get_assigned_branch_ids only returns
        # None for that role.

    return branch_id in allowed
