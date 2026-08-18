"""
Regression test for a real bug found this session: run_ingestion_scan()
reported a failed file as "processed" because _process_one_file()
caught its own exception internally and never re-raised — the
caller's try/except never saw the failure. Fixed by having
_process_one_file() return a status instead of relying on exception
propagation; this test would have caught the original bug directly.
"""

import json
from pathlib import Path

import httpx
import pytest

from app.models import Branch, IngestionJob

pytestmark = pytest.mark.asyncio


class _FakeResponse:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError(
                f"status {self.status_code}",
                request=httpx.Request("POST", "http://test/"),
                response=httpx.Response(
                    self.status_code,
                    content=json.dumps(self._payload).encode(),
                ),
            )


class _FakeHttpClient:
    """
    Stands in for the real httpx.Client scheduler.py normally opens.
    /upload always succeeds; /analysis succeeds only for datasets
    whose id doesn't start with "fail-". Analysis now auto-cleans the
    file itself — there is no separate /quarantine call anymore.
    """

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def post(self, path, **kwargs):
        if path == "/upload":
            filename = kwargs["files"]["file"][0]
            dataset_id = (
                "fail-dataset" if "broken" in filename else "ok-dataset"
            )
            return _FakeResponse(200, {"dataset_id": dataset_id})

        if path.startswith("/analysis/"):
            dataset_id = path.split("/")[-1]
            if dataset_id == "fail-dataset":
                return _FakeResponse(400, {"detail": "bad file"})
            return _FakeResponse(200, {"affected_row_indices": [0]})

        raise AssertionError(f"unexpected path: {path}")


async def test_scan_counts_match_actual_outcome(
    test_env, db_session, monkeypatch
):
    import app.services.scheduler as scheduler_mod

    monkeypatch.setattr(
        scheduler_mod.httpx, "Client", lambda **kw: _FakeHttpClient()
    )

    branch = Branch(name="Test Branch")
    db_session.add(branch)
    db_session.commit()
    db_session.refresh(branch)

    branch_dir: Path = test_env["incoming"] / str(branch.id)
    branch_dir.mkdir(parents=True, exist_ok=True)

    (branch_dir / "good.csv").write_text("a,b\n1,2\n")
    (branch_dir / "broken.csv").write_text("garbage")

    summary = scheduler_mod.run_ingestion_scan()

    assert summary["processed"] == 1, (
        "the good file must be counted as processed"
    )
    assert summary["failed"] == 1, (
        "the broken file must be counted as failed, not silently "
        "counted as processed — this is the exact bug found this "
        "session"
    )

    jobs = db_session.query(IngestionJob).all()
    statuses = {job.filename: job.status for job in jobs}

    assert statuses["good.csv"] == "completed"
    assert statuses["broken.csv"] == "failed"

    # A failed file must not be left in incoming/ to be retried
    # forever on the next scan.
    assert not (branch_dir / "broken.csv").exists()
    assert (branch_dir / "failed" / "broken.csv").exists()
    assert (branch_dir / "processed" / "good.csv").exists()
