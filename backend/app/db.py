"""
RetailGuard AI
Database Engine + Session

Phase 1 of the build plan: a persistent metadata layer that sits
alongside the existing CSV files, not instead of them. The CSVs under
uploads/ and repaired/ stay the source of truth for row-level data
(that does not change here); this database is what gives the app
memory across a restart — which datasets were analyzed, what issues
were found, which branch each one belongs to, and how quality trends
over time.

SQLite is a deliberate choice for now: zero infrastructure to run, a
single file, and a straightforward later swap to Postgres (change
DATABASE_URL, nothing else) once/if this needs to run somewhere with
concurrent multi-process access.
"""

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import declarative_base, sessionmaker

from app.paths import DATA_DIR


# =========================================================
# DATABASE FILE
# =========================================================

DATABASE_PATH = DATA_DIR / "retailguard.db"

DATABASE_URL = f"sqlite:///{DATABASE_PATH}"


# =========================================================
# ENGINE + SESSION
# =========================================================

engine = create_engine(
    DATABASE_URL,
    # SQLite + a single-process dev server accessed from multiple
    # request threads needs this relaxed, same as any other FastAPI +
    # SQLite setup. `timeout` is the sqlite3 busy-timeout in seconds —
    # how long a connection waits on a lock before raising, instead of
    # failing immediately.
    connect_args={"check_same_thread": False, "timeout": 30},
)


@event.listens_for(engine, "connect")
def _set_sqlite_pragmas(dbapi_connection, connection_record):
    """
    Default SQLite locking is fragile the moment more than one thread
    touches the file at once — which this app always has, since the
    scheduler (Phase 6) polls and writes from a background thread
    while request threads are doing the same. Without this, a request
    landing mid-write from the scheduler fails outright with
    "database is locked" instead of just waiting a moment — that
    surfaced as analysis requests dying right after upload.

    WAL mode lets readers proceed while a writer is mid-transaction
    (rather than blocking everyone); busy_timeout makes any remaining
    contention retry for up to 30s instead of erroring immediately.
    """

    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA busy_timeout=30000")
    cursor.close()

SessionLocal = sessionmaker(
    autocommit=False,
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
