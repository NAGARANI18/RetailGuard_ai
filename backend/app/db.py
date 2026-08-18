"""
RetailGuard AI
Database Engine + Session

Phase 1 of the build plan: a persistent metadata layer that sits
alongside the existing CSV files, not instead of them. The CSVs under
uploads/ and repaired/ stay the source of truth for row-level data
(that does not change here); this database is what gives the app
memory across a restart — which datasets were analyzed, what issues
were found, what happened to each quarantined record, and (once later
phases build on this) which branch each of those belongs to and how
quality trends over time.

SQLite is a deliberate choice for now: zero infrastructure to run, a
single file, and a straightforward later swap to Postgres (change
DATABASE_URL, nothing else) once/if this needs to run somewhere with
concurrent multi-process access.
"""

from pathlib import Path

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker


# =========================================================
# DATABASE FILE
# =========================================================

BASE_DIR = Path(__file__).resolve().parents[1]

DATA_DIR = BASE_DIR / "data"

DATA_DIR.mkdir(parents=True, exist_ok=True)

DATABASE_PATH = DATA_DIR / "retailguard.db"

DATABASE_URL = f"sqlite:///{DATABASE_PATH}"


# =========================================================
# ENGINE + SESSION
# =========================================================

engine = create_engine(
    DATABASE_URL,
    # SQLite + a single-process dev server accessed from multiple
    # request threads needs this relaxed, same as any other FastAPI +
    # SQLite setup.
    connect_args={"check_same_thread": False},
)

SessionLocal = sessionmaker(
    autocommit=False,
    # IMPORTANT: autoflush=True (the default) matters here, not just
    # style. db_writer._refresh_dataset_status() queries
    # QuarantineRecord counts in the middle of the same transaction
    # that just changed a record's status — with autoflush off, that
    # query sees the pre-change count, and the dataset's status
    # silently goes stale one action behind reality.
    autoflush=True,
    bind=engine,
)

Base = declarative_base()


# =========================================================
# FASTAPI DEPENDENCY
# =========================================================

def get_db():
    """
    Yield a database session for the lifetime of one request,
    always closing it afterward — the standard FastAPI + SQLAlchemy
    dependency pattern.
    """

    db = SessionLocal()

    try:
        yield db

    finally:
        db.close()


# =========================================================
# INIT
# =========================================================

def init_db():
    """
    Create every table that doesn't already exist. Safe to call on
    every app startup — existing tables and their data are left alone.
    """

    # Import models here (not at module load time) so every model
    # class has registered itself on Base.metadata before create_all
    # runs, without creating an import cycle with db.py.
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=engine)

    _apply_lightweight_migrations()


# =========================================================
# LIGHTWEIGHT MIGRATIONS
#
# create_all() above only creates tables that don't exist yet — it
# never alters a table that already exists, so a column added to an
# existing model (like Dataset.uploaded_by in Phase 8) would silently
# be missing from any database file created before that change, and
# every query touching it would fail with "no such column". This
# project has no Alembic migration chain, so this is the deliberately
# minimal equivalent: on every startup, add any column that's in the
# model but not yet in the real table. Existing rows get NULL for the
# new column, which is exactly what "recorded before this feature
# existed" should mean.
# =========================================================

def _apply_lightweight_migrations():

    inspector = inspect(engine)

    if "datasets" not in inspector.get_table_names():
        # Fresh database — create_all() above just built this table
        # with every current column already in it.
        return

    existing_columns = {
        column["name"]
        for column in inspector.get_columns("datasets")
    }

    if "uploaded_by" not in existing_columns:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "ALTER TABLE datasets ADD COLUMN uploaded_by "
                    "VARCHAR"
                )
            )
