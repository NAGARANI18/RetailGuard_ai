"""
Tests for Phase 8's authentication & roles layer, and Phase 9's
env-anchored root admin login.
"""

import httpx


async def test_admin_can_create_another_admin_directly(client):
    """
    Multiple admins: an existing admin creates a new account with
    role "admin" directly, in one step — no create-as-branch-then-
    promote dance required.
    """
    response = await client.post(
        "/auth/users",
        json={
            "email": "second-admin@example.com",
            "password": "correct-horse-battery",
            "role": "admin",
        },
    )

    assert response.status_code == 200
    assert response.json()["user"]["role"] == "admin"


async def test_login_wrong_password_is_rejected(client, app):
    create_response = await client.post(
        "/auth/users",
        json={
            "email": "wrongpw@example.com",
            "password": "the-real-password",
        },
    )
    assert create_response.status_code == 200

    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as anon_client:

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


# =========================================================
# ROOT ADMIN (env-anchored — see app/routes/auth.py's module
# docstring for why this replaced self-service registration and the
# break-glass recovery endpoint that used to live here)
# =========================================================

async def _post_login(app, email, password):
    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport, base_url="http://test"
    ) as anon_client:

        return await anon_client.post(
            "/auth/login",
            json={"email": email, "password": password},
        )


async def test_root_admin_logs_in_on_a_completely_empty_database(
    app, test_env, monkeypatch
):
    # No client fixture here — this is the "database was just wiped,
    # or never provisioned at all" scenario the whole mechanism exists
    # for. There is no admin row anywhere.
    monkeypatch.setenv("RETAILGUARD_ADMIN_EMAIL", "root@retailguard.ai")
    monkeypatch.setenv("RETAILGUARD_ADMIN_PASSWORD", "correct-horse-battery")

    response = await _post_login(
        app, "root@retailguard.ai", "correct-horse-battery"
    )

    assert response.status_code == 200
    assert response.json()["user"]["role"] == "admin"
    assert response.json()["user"]["is_active"] is True


async def test_root_admin_self_heals_a_demoted_and_deactivated_row(
    app, test_env, monkeypatch
):
    from app.models import User
    from app.services.security import hash_password

    monkeypatch.setenv("RETAILGUARD_ADMIN_EMAIL", "root@retailguard.ai")
    monkeypatch.setenv("RETAILGUARD_ADMIN_PASSWORD", "correct-horse-battery")

    session = test_env["SessionLocal"]()
    try:
        # A row exists for this email, but with a stale password hash,
        # demoted to reviewer, and deactivated -- as if someone else
        # had messed with it, or it survived from before this account
        # was the root admin.
        tampered = User(
            email="root@retailguard.ai",
            hashed_password=hash_password("some-other-password"),
            role="reviewer",
            is_active=False,
        )
        session.add(tampered)
        session.commit()
    finally:
        session.close()

    response = await _post_login(
        app, "root@retailguard.ai", "correct-horse-battery"
    )

    assert response.status_code == 200
    assert response.json()["user"]["role"] == "admin"
    assert response.json()["user"]["is_active"] is True


async def test_root_admin_wrong_password_falls_through_to_normal_401(
    app, test_env, monkeypatch
):
    monkeypatch.setenv("RETAILGUARD_ADMIN_EMAIL", "root@retailguard.ai")
    monkeypatch.setenv("RETAILGUARD_ADMIN_PASSWORD", "correct-horse-battery")

    response = await _post_login(
        app, "root@retailguard.ai", "totally-wrong-password"
    )

    assert response.status_code == 401


async def test_root_admin_login_disabled_when_env_vars_unset(
    app, test_env, monkeypatch
):
    monkeypatch.delenv("RETAILGUARD_ADMIN_EMAIL", raising=False)
    monkeypatch.delenv("RETAILGUARD_ADMIN_PASSWORD", raising=False)

    response = await _post_login(
        app, "root@retailguard.ai", "correct-horse-battery"
    )

    assert response.status_code == 401
