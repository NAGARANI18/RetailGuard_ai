"""
End-to-end: upload -> analyze (detect only) -> clean (the
Preprocessing screen's Apply step) -> download the clean CSV, and —
only for the row an active fix genuinely couldn't resolve — the error
report too. The full replacement for the old upload -> analyze ->
quarantine -> manual review flow. Detection and cleaning are two
separate steps now; a row dropped by deliberate strategy choice (the
duplicate, here) never appears in the error report, only a row that
defeated an actual fix attempt does.
"""

import csv
import io


async def _poll_until_done(client, job_id, attempts=30):
    import asyncio

    for _ in range(attempts):
        response = await client.get(f"/analysis/jobs/{job_id}")
        data = response.json()
        if data["status"] in ("completed", "failed"):
            return data
        await asyncio.sleep(0.05)

    raise AssertionError("analysis job never finished")


async def test_upload_detect_then_clean_produces_clean_file(client):
    csv_bytes = (
        b"id,price,quantity\n"
        b"1,10.00,5\n"          # clean
        b"1,10.00,5\n"          # exact duplicate of row 1 (every column)
        b"3,,7\n"               # missing price — fillable (median exists)
        b"4,notanumber,3\n"     # wrong type — genuinely unfixable
        b"5,20.00,-2\n"         # out of range — clippable
    )

    upload_response = await client.post(
        "/upload",
        files={"file": ("dirty.csv", csv_bytes, "text/csv")},
    )
    assert upload_response.status_code == 200
    dataset_id = upload_response.json()["dataset_id"]

    # ---- Phase A: detect ----
    start_response = await client.post(f"/analysis/{dataset_id}/start")
    assert start_response.status_code == 200
    detect_job = await _poll_until_done(
        client, start_response.json()["job_id"]
    )
    assert detect_job["status"] == "completed", detect_job

    detect_result = detect_job["result"]
    assert "clean_file" not in detect_result
    assert detect_result["issues"]["duplicates"] > 0

    # ---- Phase B: clean (the Preprocessing screen's Apply, default
    # options: fill_median, remove duplicates, coerce wrong types,
    # clip out-of-range values) ----
    clean_start = await client.post(f"/analysis/{dataset_id}/clean/start")
    assert clean_start.status_code == 200
    clean_job = await _poll_until_done(
        client, clean_start.json()["job_id"]
    )
    assert clean_job["status"] == "completed", clean_job

    result = clean_job["result"]

    assert result["clean_file"]
    # "notanumber" can't be coerced to numeric — that's the one
    # genuinely unfixable record, so an error report must exist.
    assert result["error_file"]
    assert result["error_row_count"] == 1
    assert result["dropped_row_count"] >= 2  # the duplicate + the unfixable row
    assert result["error_breakdown"] == {"Wrong Data Types": 1}

    clean_filename = result["clean_file"].rsplit("/", 1)[-1]

    clean_response = await client.get(
        f"/review/download/clean/{clean_filename}"
    )
    assert clean_response.status_code == 200

    clean_rows = list(csv.DictReader(io.StringIO(clean_response.text)))
    assert len(clean_rows) == result["clean_rows"]
    assert len(clean_rows) < 5

    # The filled-in missing price and the clipped negative quantity
    # must actually be different from the original bad values.
    ids = {row["id"]: row for row in clean_rows}
    assert "3" in ids
    assert ids["3"]["price"] not in ("", None)
    assert "5" in ids
    assert float(ids["5"]["quantity"]) >= 0

    # The unfixable row must not be in the clean data at all.
    assert "4" not in ids

    # ---- The error report — only the unfixable row ----
    error_filename = result["error_file"].rsplit("/", 1)[-1]

    errors_response = await client.get(
        f"/review/download/errors/{error_filename}"
    )
    assert errors_response.status_code == 200

    error_rows = list(csv.DictReader(io.StringIO(errors_response.text)))
    assert len(error_rows) == 1
    assert error_rows[0]["id"] == "4"
    assert "could not be converted" in error_rows[0]["_error_reason"]

    # A nonexistent error report still 404s.
    missing_response = await client.get(
        "/review/download/errors/does-not-exist.csv"
    )
    assert missing_response.status_code == 404

    # The per-row cleaning story is in the JSON response too.
    details = result["details"]
    duplicate_actions = {
        r["action"] for r in details["duplicates"]["records"]
    }
    assert duplicate_actions & {"dropped", "kept_first_occurrence"}

    missing_actions = {
        r["action"] for r in details["missing"]["records"]
    }
    assert "filled" in missing_actions or "dropped" in missing_actions


async def test_cleaning_records_a_before_and_after_quality_score(
    client, db_session
):
    """
    quality_score is set at detection time (before cleaning);
    cleaned_quality_score only shows up once/if this dataset is
    actually cleaned, and — for a file with real, fixable issues —
    should score higher than the raw one, since cleaning fixed
    exactly what dragged it down.
    """
    csv_bytes = (
        b"id,price,quantity\n"
        b"1,10.00,5\n"
        b"2,,7\n"          # missing price -- fillable
        b"3,20.00,-2\n"    # out of range -- clippable
    )

    upload_response = await client.post(
        "/upload",
        files={"file": ("dirty.csv", csv_bytes, "text/csv")},
    )
    dataset_id = upload_response.json()["dataset_id"]

    start_response = await client.post(f"/analysis/{dataset_id}/start")
    await _poll_until_done(client, start_response.json()["job_id"])

    from app.models import Dataset

    dataset = (
        db_session.query(Dataset)
        .filter(Dataset.dataset_id == dataset_id)
        .first()
    )
    assert dataset.quality_score is not None
    assert dataset.cleaned_quality_score is None, (
        "no 'after' score should exist before cleaning has actually run"
    )

    clean_response = await client.post(f"/analysis/{dataset_id}/clean")
    assert clean_response.status_code == 200

    result = clean_response.json()
    assert result["cleaned_quality_score"] is not None
    assert result["cleaned_quality_score"] >= result["quality_score"]

    db_session.refresh(dataset)
    assert dataset.cleaned_quality_score == result["cleaned_quality_score"]
    assert dataset.unresolved_row_count == 0, (
        "everything here was fillable/clippable -- nothing should be "
        "left unresolved"
    )

    # The analytics trend endpoint must surface all three numbers too
    # — this dataset has no branch, so the unscoped ("every branch the
    # account can see") call is what actually includes it.
    trend_response = await client.get("/analytics/quality-trends")
    points = trend_response.json()["points"]
    point = next(p for p in points if p["dataset_id"] == dataset_id)
    assert point["quality_score"] == result["quality_score"]
    assert point["cleaned_quality_score"] == result["cleaned_quality_score"]
    assert point["unresolved_row_count"] == 0


async def test_unresolved_row_count_persists_and_appears_in_trends(
    client, db_session
):
    csv_bytes = (
        b"id,price,quantity\n"
        b"1,10.00,5\n"
        b"2,notanumber,7\n"  # genuinely unfixable
    )

    upload_response = await client.post(
        "/upload",
        files={"file": ("dirty2.csv", csv_bytes, "text/csv")},
    )
    dataset_id = upload_response.json()["dataset_id"]

    start_response = await client.post(f"/analysis/{dataset_id}/start")
    await _poll_until_done(client, start_response.json()["job_id"])

    clean_response = await client.post(f"/analysis/{dataset_id}/clean")
    result = clean_response.json()
    assert result["error_row_count"] == 1

    from app.models import Dataset

    dataset = (
        db_session.query(Dataset)
        .filter(Dataset.dataset_id == dataset_id)
        .first()
    )
    assert dataset.unresolved_row_count == 1

    trend_response = await client.get("/analytics/quality-trends")
    points = trend_response.json()["points"]
    point = next(p for p in points if p["dataset_id"] == dataset_id)
    assert point["unresolved_row_count"] == 1


async def test_clean_with_nothing_unfixable_has_no_error_file(client):
    csv_bytes = b"id,price\n1,10.00\n2,20.00\n"

    upload_response = await client.post(
        "/upload",
        files={"file": ("tidy.csv", csv_bytes, "text/csv")},
    )
    dataset_id = upload_response.json()["dataset_id"]

    start_response = await client.post(f"/analysis/{dataset_id}/start")
    detect_job = await _poll_until_done(
        client, start_response.json()["job_id"]
    )
    assert detect_job["status"] == "completed", detect_job

    clean_start = await client.post(f"/analysis/{dataset_id}/clean/start")
    clean_job = await _poll_until_done(
        client, clean_start.json()["job_id"]
    )
    assert clean_job["status"] == "completed", clean_job

    result = clean_job["result"]
    assert result["clean_file"]
    assert result["error_file"] is None
    assert result["error_row_count"] == 0
    assert result["error_breakdown"] == {}


async def test_cleaning_before_analysis_is_rejected(client):
    csv_bytes = b"a,b\n1,2\n"

    upload_response = await client.post(
        "/upload",
        files={"file": ("raw.csv", csv_bytes, "text/csv")},
    )
    dataset_id = upload_response.json()["dataset_id"]

    response = await client.post(f"/analysis/{dataset_id}/clean")
    assert response.status_code == 400


async def test_no_quarantine_endpoints_remain(client):
    response = await client.post("/quarantine/some-id", json=[])
    assert response.status_code == 404

    response = await client.get("/review/quarantine/some-file.csv")
    assert response.status_code == 404
