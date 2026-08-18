"""
Tests for Phase 7's background job processing — POST
/analysis/{id}/start + GET /analysis/jobs/{id}.
"""

import asyncio

import pytest


async def _poll_until_done(client, job_id, attempts=20):
    for _ in range(attempts):
        response = await client.get(f"/analysis/jobs/{job_id}")
        assert response.status_code == 200
        data = response.json()

        if data["status"] in ("completed", "failed"):
            return data

        await asyncio.sleep(0.05)

    pytest.fail(f"Analysis job {job_id} never finished polling")


async def test_async_analysis_job_completes_with_full_result(client):
    csv_bytes = b"id,price\n1,9.99\n2,notanumber\n"

    upload_response = await client.post(
        "/upload",
        files={"file": ("prices.csv", csv_bytes, "text/csv")},
    )
    assert upload_response.status_code == 200
    dataset_id = upload_response.json()["dataset_id"]

    start_response = await client.post(f"/analysis/{dataset_id}/start")
    assert start_response.status_code == 200

    start_data = start_response.json()
    assert start_data["status"] in ("pending", "running", "completed")
    job_id = start_data["job_id"]

    job = await _poll_until_done(client, job_id)

    assert job["status"] == "completed", job
    assert job["error"] is None

    result = job["result"]
    # Same shape POST /analysis/{id} has always returned — a poller
    # must not have to learn a second response format.
    assert result["success"] is True
    assert result["summary"]["rows"] == 2
    assert result["issues"]["wrong_data_types"] == 1
    assert "affected_row_indices" in result


async def test_async_analysis_job_404_for_missing_dataset(client):
    response = await client.post("/analysis/does-not-exist/start")
    assert response.status_code == 404


async def test_get_unknown_job_404s(client):
    response = await client.get("/analysis/jobs/999999")
    assert response.status_code == 404


async def test_reviewer_cannot_start_analysis_job(app, test_env):
    """
    Only "admin" and "reviewer" (branch account) roles exist now — a
    branch account still can't start an analysis job, exactly like
    the retired read-only "viewer" role never could.
    """
    from app.models import User
    from app.services.security import create_access_token, hash_password

    session = test_env["SessionLocal"]()
    try:
        reviewer = User(
            email="reviewer-jobs@example.com",
            hashed_password=hash_password("reviewer-password"),
            role="reviewer",
        )
        session.add(reviewer)
        session.commit()
        session.refresh(reviewer)
        token = create_access_token(reviewer)
    finally:
        session.close()

    import httpx

    transport = httpx.ASGITransport(app=app)

    async with httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    ) as reviewer_client:

        response = await reviewer_client.post(
            "/analysis/whatever/start"
        )

    assert response.status_code == 403
