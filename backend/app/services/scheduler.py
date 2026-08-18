"""
RetailGuard AI
Scheduled Ingestion (Phase 6 — the use case's actual headline problem)

"A retail analytics company receives a new sales data file every day
from multiple store branches... doing this manually every day is slow
and error-prone." Everything before this phase still required a human
to open a browser and click Upload. This is what removes that.

How it works
------------
Each branch gets a drop folder: incoming/{branch_id}/*.csv
A background job polls every branch's folder on an interval and, for
every CSV file found, runs the exact same upload -> analyze -> clean
pipeline the UI already triggers — over HTTP, against this same
running server, exactly as an external system would call it. That is
a deliberate choice: it reuses the real, already-tested endpoints
rather than duplicating their logic, so there is no way for the
automated path and the manual path to silently drift apart. Detection
and cleaning are separate steps now (an admin can configure the
latter from the Preprocessing screen); the scheduler runs both back
to back with no request body, since there's nobody here to ask — see
PreprocessingOptions.default() in app/services/auto_cleaner.py for
exactly what that means.

Every run is recorded as an IngestionJob row (Phase 1's database).
Processed files move to incoming/{branch_id}/processed/; a file that
fails moves to incoming/{branch_id}/failed/ instead of being retried
forever on every subsequent scan.

INGESTION_INTERVAL_SECONDS below is intentionally short for local
development, so the feature is actually observable without waiting a
day. A production deployment would swap the IntervalTrigger for
something like CronTrigger(hour=6, minute=0) — see start_scheduler().
"""

import os
import secrets
import shutil
from pathlib import Path

import httpx
from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger

from app.db import SessionLocal
from app.models import Branch, IngestionJob, User
from app.services.security import create_access_token, hash_password


# =========================================================
# DIRECTORIES
# =========================================================

BASE_DIR = Path(__file__).resolve().parents[2]

INCOMING_DIR = BASE_DIR / "incoming"

INCOMING_DIR.mkdir(parents=True, exist_ok=True)


# =========================================================
# CONFIG
# =========================================================

API_BASE_URL = os.environ.get(
    "RETAILGUARD_INTERNAL_API_URL",
    "http://127.0.0.1:8000",
)

# Local-dev default: scan every 2 minutes so the feature is watchable
# without waiting. Override with an env var; a real deployment should
# use a CronTrigger (see start_scheduler()) for an actual once-a-day
# run instead of a short interval.
INGESTION_INTERVAL_SECONDS = int(
    os.environ.get("RETAILGUARD_INGESTION_INTERVAL_SECONDS", "120")
)

# Phase 8 — /upload and /analysis/{id} now require a logged-in
# reviewer/admin. The scheduler calls those same endpoints over real
# HTTP (see the module docstring above), so it needs to authenticate
# as *someone*. Rather than hardcoding a real
# person's credentials, it authenticates as a hidden system account
# with a random, never-revealed password — nobody can log in as it
# through the UI, but it mints its own token in-process, with no
# HTTP round trip needed.
SYSTEM_USER_EMAIL = "system@retailguard.internal"


def _get_or_create_system_user(db) -> User:

    user = (
        db.query(User)
        .filter(User.email == SYSTEM_USER_EMAIL)
        .first()
    )

    if user is not None:
        return user

    user = User(
        email=SYSTEM_USER_EMAIL,
        hashed_password=hash_password(secrets.token_urlsafe(32)),
        role="admin",
    )

    db.add(user)
    db.commit()
    db.refresh(user)

    return user


# =========================================================
# ONE FILE
# =========================================================

def _process_one_file(
    client: httpx.Client,
    branch: Branch,
    file_path: Path,
) -> bool:
    """
    Returns True if the file made it through upload -> analyze ->
    clean successfully, False otherwise. Every failure is caught and
    recorded on the IngestionJob row rather than raised — a caller
    relying on this return value (not on catching an exception) is
    what keeps that job-row bookkeeping and the scan summary's
    processed/failed counts in agreement.
    """

    db = SessionLocal()

    job = IngestionJob(
        branch_id=branch.id,
        filename=file_path.name,
        status="running",
    )

    db.add(job)
    db.commit()
    db.refresh(job)

    processed_dir = file_path.parent / "processed"
    failed_dir = file_path.parent / "failed"

    processed_dir.mkdir(exist_ok=True)
    failed_dir.mkdir(exist_ok=True)

    try:

        # -----------------------------------------------
        # UPLOAD
        # -----------------------------------------------

        with open(file_path, "rb") as handle:

            upload_response = client.post(
                "/upload",
                files={
                    "file": (
                        file_path.name,
                        handle,
                        "text/csv",
                    )
                },
                data={"branch_id": branch.id},
            )

        upload_response.raise_for_status()

        dataset_id = upload_response.json()["dataset_id"]

        job.dataset_id = dataset_id

        # -----------------------------------------------
        # ANALYZE (detect) — then CLEAN, two separate steps now
        # that an admin can configure the second one from the
        # Preprocessing screen. Automated ingestion has nobody to
        # ask, so it runs both back to back with no request body —
        # the historical fill/dedup auto-clean defaults apply.
        # -----------------------------------------------

        analysis_response = client.post(
            f"/analysis/{dataset_id}"
        )

        analysis_response.raise_for_status()

        clean_response = client.post(
            f"/analysis/{dataset_id}/clean"
        )

        clean_response.raise_for_status()

        # -----------------------------------------------
        # SUCCESS — archive the source file
        # -----------------------------------------------

        job.status = "completed"

        shutil.move(
            str(file_path),
            str(processed_dir / file_path.name),
        )

    except Exception as exc:

        job.status = "failed"

        job.error = str(exc)

        try:

            shutil.move(
                str(file_path),
                str(failed_dir / file_path.name),
            )

        except Exception:
            # The file may have already moved, or the move itself
            # failed — either way, the job row already records the
            # real error above.
            pass

    finally:

        from datetime import datetime, timezone

        job.completed_at = datetime.now(timezone.utc)

        succeeded = job.status == "completed"

        db.commit()
        db.close()

    return succeeded


# =========================================================
# ONE FULL SCAN, ACROSS EVERY BRANCH
# =========================================================

def run_ingestion_scan() -> dict:
    """
    Looks at every branch's incoming/{branch_id}/ folder, processes
    every .csv file found there, and returns a small summary. Called
    on the schedule below, and also directly from
    POST /ingestion/run-now for on-demand / demo use.
    """

    db = SessionLocal()

    try:
        # Mint the system token BEFORE querying branches — creating
        # the system user commits, and a commit expires every ORM
        # object already loaded in this session (SQLAlchemy's
        # default), which would otherwise turn every `branch.id`
        # access below, after db.close(), into a DetachedInstanceError.
        system_user = _get_or_create_system_user(db)
        token = create_access_token(system_user)
        branches = db.query(Branch).all()
    finally:
        db.close()

    processed = 0
    failed = 0

    with httpx.Client(
        base_url=API_BASE_URL,
        timeout=120,
        headers={"Authorization": f"Bearer {token}"},
    ) as client:

        for branch in branches:

            branch_dir = INCOMING_DIR / str(branch.id)

            if not branch_dir.exists():
                continue

            csv_files = sorted(
                branch_dir.glob("*.csv")
            )

            for file_path in csv_files:

                # _process_one_file() catches its own failures and
                # records them on the job row — it does not raise —
                # so its return value, not exception handling, is
                # what these counts must be driven by.
                try:
                    succeeded = _process_one_file(
                        client, branch, file_path
                    )
                except Exception:
                    succeeded = False

                if succeeded:
                    processed += 1
                else:
                    failed += 1

    return {
        "branches_scanned": len(branches),
        "processed": processed,
        "failed": failed,
    }


# =========================================================
# SCHEDULER LIFECYCLE
# =========================================================

_scheduler: BackgroundScheduler | None = None


def start_scheduler() -> None:

    global _scheduler

    if _scheduler is not None:
        # Already running — uvicorn --reload can call startup more
        # than once per process; don't stack up duplicate jobs.
        return

    _scheduler = BackgroundScheduler()

    _scheduler.add_job(
        run_ingestion_scan,
        # Local-dev: poll every INGESTION_INTERVAL_SECONDS.
        # Production: replace with
        #   CronTrigger(hour=6, minute=0)
        # for one real run every morning.
        trigger=IntervalTrigger(
            seconds=INGESTION_INTERVAL_SECONDS
        ),
        id="ingestion_scan",
        replace_existing=True,
        max_instances=1,
    )

    _scheduler.start()


def stop_scheduler() -> None:

    global _scheduler

    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
