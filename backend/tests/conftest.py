"""
RetailGuard AI — test fixtures (Phase 10)

Every hardcoded directory this app writes to, plus the database, gets
redirected to an isolated tmp_path per test. Nothing a test does can
touch the real uploads/ / repaired/ / data/ this project actually
uses — that's deliberate: these tests exist so backend changes can be
verified without a human re-running the exact manual curl sequences
this session used to catch real bugs.
"""

import sys
from pathlib import Path

import httpx
import pytest
import pytest_asyncio

BACKEND_DIR = Path(__file__).resolve().parents[1]

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


@pytest.fixture()
def test_env(tmp_path, monkeypatch):

    uploads = tmp_path / "uploads"
    repaired = tmp_path / "repaired"
    clean = repaired / "clean"
    errors = repaired / "errors"
    data = tmp_path / "data"
    incoming = tmp_path / "incoming"

    for directory in (
        uploads,
        clean,
        errors,
        data,
        incoming,
    ):
        directory.mkdir(parents=True, exist_ok=True)

    import app.routes.upload as upload_mod
    import app.routes.review as review_mod
    import app.routes.analysis as analysis_mod
    import app.services.scheduler as scheduler_mod
    import app.db as db_mod

    monkeypatch.setattr(upload_mod, "UPLOAD_DIR", uploads)

    monkeypatch.setattr(review_mod, "REPAIR_DIR", repaired)
    monkeypatch.setattr(review_mod, "CLEAN_DIR", clean)
    monkeypatch.setattr(review_mod, "ERROR_DIR", errors)

    monkeypatch.setattr(analysis_mod, "UPLOAD_DIR", uploads)
    monkeypatch.setattr(analysis_mod, "REPAIR_DIR", repaired)
    monkeypatch.setattr(analysis_mod, "CLEAN_DIR", clean)
    monkeypatch.setattr(analysis_mod, "ERROR_DIR", errors)

    monkeypatch.setattr(scheduler_mod, "INCOMING_DIR", incoming)

    # Isolated SQLite database, separate from the real
    # backend/data/retailguard.db this project actually uses.
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    test_db_path = data / "test.db"

    test_engine = create_engine(
        f"sqlite:///{test_db_path}",
        connect_args={"check_same_thread": False},
    )

    TestSessionLocal = sessionmaker(
        autocommit=False,
        autoflush=True,
        bind=test_engine,
    )

    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(db_mod, "SessionLocal", TestSessionLocal)

    # scheduler.py and analysis.py both do `from app.db import
    # SessionLocal` (a name import, not a module import) — each
    # captured the real SessionLocal at import time, so each needs
    # its own patch too. analysis.py's background job runner
    # (Phase 7) opens its own session exactly like scheduler.py's
    # ingestion jobs do, for the same reason.
    monkeypatch.setattr(
        scheduler_mod, "SessionLocal", TestSessionLocal
    )
    monkeypatch.setattr(
        analysis_mod, "SessionLocal", TestSessionLocal
    )

    db_mod.Base.metadata.create_all(bind=test_engine)

    return {
        "tmp_path": tmp_path,
        "uploads": uploads,
        "clean": clean,
        "incoming": incoming,
        "SessionLocal": TestSessionLocal,
    }


@pytest.fixture()
def app(test_env):
    """
    Import app.main AFTER the directories/database above are already
    patched, so nothing during import touches the real filesystem.
    """
    from app.main import app as fastapi_app

    return fastapi_app


@pytest.fixture()
def db_session(test_env):
    session = test_env["SessionLocal"]()
    try:
        yield session
    finally:
        session.close()


@pytest_asyncio.fixture()
async def client(app, test_env):
    """
    Every route except /auth/* and /health now requires a logged-in
    user (Phase 8). Rather than making every existing test log in by
    hand, this fixture creates one admin account up front and attaches
    its token as the client's default Authorization header — the vast
    majority of tests exercise the app's actual behavior, not the auth
    layer itself, and shouldn't have to care that auth exists. Tests
    that DO care (test_auth.py) build their own client/headers.
    """
    from app.models import User
    from app.services.security import create_access_token, hash_password

    session = test_env["SessionLocal"]()

    try:
        admin = User(
            email="test-admin@retailguard.test",
            hashed_password=hash_password("test-password-123"),
            role="admin",
        )
        session.add(admin)
        session.commit()
        session.refresh(admin)
        token = create_access_token(admin)
    finally:
        session.close()

    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as async_client:
        yield async_client
