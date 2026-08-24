"""
RetailGuard AI
Seed a known admin account for local use.

There is no self-service signup anywhere in this app (see
app/routes/auth.py) — every account is created by an existing admin,
except one: RETAILGUARD_ADMIN_EMAIL / RETAILGUARD_ADMIN_PASSWORD, an
env-anchored admin identity that can always log in regardless of
what's in the database. Setting those two env vars is the real
equivalent of this script for local dev too, and is what production
actually relies on now.

This script is a second option for local use — a normal, database-
backed admin row (not the env-anchored one), useful when you want an
admin account without exporting env vars, or want to test behavior
that's specific to a regular admin row rather than the root identity.
Idempotent: run it again any time to reset the password back to the
default (e.g. if someone changes it and locks the rest of the team
out).

Usage:
    cd backend
    venv\\Scripts\\python.exe scripts\\seed_admin.py
    venv\\Scripts\\python.exe scripts\\seed_admin.py --email admin@retailguard.ai --password Admin1234
"""

import argparse
import sys
from pathlib import Path

# Allow running this script directly (python scripts/seed_admin.py)
# without needing the backend/ dir on PYTHONPATH already.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.db import SessionLocal, init_db
from app.models import User
from app.services.security import hash_password


DEFAULT_EMAIL = "admin@retailguard.ai"
DEFAULT_PASSWORD = "Admin1234"


def seed_admin(email: str, password: str) -> None:
    init_db()
    db = SessionLocal()

    try:
        user = db.query(User).filter(User.email == email).first()

        if user is None:
            user = User(
                email=email,
                hashed_password=hash_password(password),
                role="admin",
                is_active=True,
            )
            db.add(user)
            db.commit()
            print(f"Created admin account: {email}")
        else:
            user.hashed_password = hash_password(password)
            user.role = "admin"
            user.is_active = True
            db.commit()
            print(f"Reset existing account to admin: {email}")

        print(f"Email:    {email}")
        print(f"Password: {password}")

    finally:
        db.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--email", default=DEFAULT_EMAIL)
    parser.add_argument("--password", default=DEFAULT_PASSWORD)
    args = parser.parse_args()

    seed_admin(args.email, args.password)
