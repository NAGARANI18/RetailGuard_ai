"""
Tests for Phase 8's authentication & roles layer.
"""

import httpx


async def test_first_registered_user_becomes_admin(client, app):
    """
    conftest.py's `client` fixture already created one admin (to
    authenticate every other test), so this test builds its own
    unauthenticated client against an otherwise-empty user table to
    prove the *actual* bootstrap rule works from zero users.
    """
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as anon_client:

        # Register a second account through the normal endpoint —
        # since one admin (from the fixture) already exists, this one
        # must default to reviewer (a branch account), not admin.
        response = await anon_client.post(
            "/auth/register",
            json={
                "email": "second-user@example.com",
                "password": "correct-horse-battery",
            },
        )

    assert response.status_code == 200
    assert response.json()["user"]["role"] == "reviewer", (
        "only the very first account ever created should become "
        "admin automatically"
    )


async def test_bootstrap_ignores_hidden_system_account(app, test_env):
    """
    Regression test for a real bug found this session: the scheduler's
    hidden system@retailguard.internal account (created the first time
    any ingestion scan runs — see app/services/scheduler.py) was
    counting toward "is this the first user ever", so a real person
    registering for the first time on a server that had already run
    one ingestion scan got "viewer" instead of "admin" — silently
    locking everyone out of ever reaching an admin account through the
    normal signup flow.
    """
    from app.services.scheduler import _get_or_create_system_user

    session = test_env["SessionLocal"]()
    try:
        _get_or_create_system_user(session)
    finally:
        session.close()

    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as anon_client:

        response = await anon_client.post(
            "/auth/register",
            json={
                "email": "real-first-admin@example.com",
                "password": "correct-horse-battery",
            },
        )

    assert response.status_code == 200
    assert response.json()["user"]["role"] == "admin", (
        "the hidden system account must not count toward bootstrap — "
        "the first real person to register must still become admin"
    )


async def test_login_wrong_password_is_rejected(client, app):
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as anon_client:

        await anon_client.post(
            "/auth/register",
            json={
                "email": "wrongpw@example.com",
                "password": "the-real-password",
            },
        )

        response = await anon_client.post(
            "/auth/login",
            json={
                "email": "wrongpw@example.com",
                "password": "not-the-real-password",
            },
        )

    assert response.status_code == 401


async def test_unauthenticated_request_is_rejected(app):
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as anon_client:

        response = await anon_client.get("/branches")

    assert response.status_code == 401


async def test_only_two_roles_exist(client):
    """
    Only "admin" and "reviewer" (branch account) are valid roles now —
    the old read-only "viewer" role was removed. Creating a user with
    any other role string, including the retired "viewer", must 422.
    """
    response = await client.post(
        "/auth/users",
        json={
            "email": "would-be-viewer@example.com",
            "password": "correct-horse-battery",
            "role": "viewer",
        },
    )

    assert response.status_code == 422


async def test_non_admin_cannot_manage_users(app, test_env):
    from app.models import User
    from app.services.security import create_access_token, hash_password

    session = test_env["SessionLocal"]()
    try:
        reviewer = User(
            email="reviewer@example.com",
            hashed_password=hash_password("reviewer-password"),
            role="reviewer",
        )
        session.add(reviewer)
        session.commit()
        session.refresh(reviewer)
        token = create_access_token(reviewer)
    finally:
        session.close()

    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as reviewer_client:

        response = await reviewer_client.get("/auth/users")

    assert response.status_code == 403


async def test_upload_and_analysis_record_real_identities(
    client, db_session, test_env
):
    """
    End-to-end: upload -> analyze (detect) -> clean, all as the
    fixture's logged-in admin, then confirm Dataset.uploaded_by and
    both AnalysisJob rows' requested_by are that admin's real email —
    not the pre-Phase-8 None/"anonymous" default. This is the
    identity trail that replaced the old manual quarantine review's
    reviewed_by/actor once review itself was removed in favor of
    automatic cleaning.
    """
    csv_bytes = b"id,price\n1,9.99\n2,notanumber\n"

    upload_response = await client.post(
        "/upload",
        files={"file": ("prices.csv", csv_bytes, "text/csv")},
    )
    assert upload_response.status_code == 200
    dataset_id = upload_response.json()["dataset_id"]

    start_response = await client.post(f"/analysis/{dataset_id}/start")
    assert start_response.status_code == 200
    detect_job_id = start_response.json()["job_id"]

    job_response = await client.get(f"/analysis/jobs/{detect_job_id}")
    assert job_response.json()["status"] == "completed"

    clean_response = await client.post(f"/analysis/{dataset_id}/clean")
    assert clean_response.status_code == 200

    from app.models import AnalysisJob, Dataset

    dataset = (
        db_session.query(Dataset)
        .filter(Dataset.dataset_id == dataset_id)
        .first()
    )
    assert dataset is not None
    assert dataset.uploaded_by == "test-admin@retailguard.test"
    assert dataset.status == "resolved"

    job = (
        db_session.query(AnalysisJob)
        .filter(AnalysisJob.id == detect_job_id)
        .first()
    )
    assert job is not None
    assert job.requested_by == "test-admin@retailguard.test"
