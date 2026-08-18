"""
End-to-end: upload -> analyze (detect) -> GET preview -> POST
/clean/start with Preprocessing options -> confirm the options
actually drove the result, through the real API (not just the
auto_cleaner function directly).
"""

import asyncio


async def _poll_until_done(client, job_id, attempts=30):
    for _ in range(attempts):
        response = await client.get(f"/analysis/jobs/{job_id}")
        data = response.json()
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.05)

    raise AssertionError(f"Analysis job {job_id} never finished polling")


async def test_preview_returns_columns_and_duplicate_count(client):
    csv_bytes = b"a,b\n1,x\n1,x\n2,y\n"

    upload_response = await client.post(
        "/upload",
        files={"file": ("preview.csv", csv_bytes, "text/csv")},
    )
    dataset_id = upload_response.json()["dataset_id"]

    response = await client.get(f"/analysis/{dataset_id}/preview")
    assert response.status_code == 200

    data = response.json()
    assert data["columns"] == ["a", "b"]
    assert data["row_count"] == 3
    assert data["duplicate_row_count"] == 2


async def test_preview_404s_for_unknown_dataset(client):
    response = await client.get("/analysis/does-not-exist/preview")
    assert response.status_code == 404


async def test_clean_with_no_action_and_duplicates_off_keeps_every_row(
    client,
):
    csv_bytes = b"id,price\n1,10\n1,10\n2,\n"

    upload_response = await client.post(
        "/upload",
        files={"file": ("options.csv", csv_bytes, "text/csv")},
    )
    dataset_id = upload_response.json()["dataset_id"]

    detect_response = await client.post(f"/analysis/{dataset_id}/start")
    detect_job = await _poll_until_done(
        client, detect_response.json()["job_id"]
    )
    assert detect_job["status"] == "completed", detect_job

    clean_response = await client.post(
        f"/analysis/{dataset_id}/clean/start",
        json={
            "missing_values": "no_action",
            "remove_duplicates": False,
            "columns": ["id", "price"],
        },
    )
    assert clean_response.status_code == 200

    job = await _poll_until_done(client, clean_response.json()["job_id"])
    assert job["status"] == "completed", job

    result = job["result"]
    # Nothing was dropped — duplicates are off and missing values are
    # left as-is.
    assert result["dropped_row_count"] == 0
    assert result["clean_rows"] == 3
    assert result["preprocessing"]["missing_strategy"] == "no_action"
    assert result["preprocessing"]["remove_duplicates"] is False


async def test_clean_with_no_body_preserves_historical_defaults(client):
    """
    A caller that never talks to the Preprocessing screen at all (the
    scheduler, a direct API call) must keep getting the exact
    auto-clean behavior that existed before Preprocessing did:
    duplicates removed, missing values filled.
    """
    csv_bytes = b"id,price\n1,10\n1,10\n2,\n"

    upload_response = await client.post(
        "/upload",
        files={"file": ("nobody.csv", csv_bytes, "text/csv")},
    )
    dataset_id = upload_response.json()["dataset_id"]

    detect_response = await client.post(f"/analysis/{dataset_id}/start")
    detect_job = await _poll_until_done(
        client, detect_response.json()["job_id"]
    )
    assert detect_job["status"] == "completed", detect_job

    clean_response = await client.post(f"/analysis/{dataset_id}/clean/start")
    assert clean_response.status_code == 200

    job = await _poll_until_done(client, clean_response.json()["job_id"])
    assert job["status"] == "completed", job

    result = job["result"]
    assert result["preprocessing"]["missing_strategy"] == "fill_median"
    assert result["preprocessing"]["remove_duplicates"] is True
    assert result["dropped_row_count"] >= 1  # the duplicate row


async def test_reviewer_cannot_preview_dataset(app, test_env):
    from app.models import User
    from app.services.security import create_access_token, hash_password

    session = test_env["SessionLocal"]()
    try:
        reviewer = User(
            email="preview-reviewer@example.com",
            hashed_password=hash_password("password123"),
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

        response = await reviewer_client.get(
            "/analysis/whatever/preview"
        )

    assert response.status_code == 403
