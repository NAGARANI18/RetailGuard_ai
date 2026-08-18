"""
Tests for Phase 9's quality trends / branch-summary analytics.
"""

from datetime import datetime, timedelta, timezone

from app.models import Branch, Dataset


def _make_dataset(branch_id, dataset_id, quality_score, days_ago):
    return Dataset(
        dataset_id=dataset_id,
        branch_id=branch_id,
        filename=f"{dataset_id}.csv",
        quality_score=quality_score,
        uploaded_at=datetime.now(timezone.utc)
        - timedelta(days=days_ago),
    )


async def test_quality_trends_returns_points_in_chronological_order(
    client, db_session
):
    branch = Branch(name="Branch A")
    db_session.add(branch)
    db_session.commit()
    db_session.refresh(branch)

    db_session.add_all(
        [
            _make_dataset(branch.id, "newest", 90.0, days_ago=1),
            _make_dataset(branch.id, "oldest", 60.0, days_ago=5),
            _make_dataset(branch.id, "middle", 75.0, days_ago=3),
        ]
    )
    db_session.commit()

    response = await client.get(
        f"/analytics/quality-trends?branch_id={branch.id}"
    )
    assert response.status_code == 200

    points = response.json()["points"]
    dataset_ids = [p["dataset_id"] for p in points]

    assert dataset_ids == ["oldest", "middle", "newest"], (
        "trend points must be chronologically ordered for a line "
        "chart to render sensibly"
    )


async def test_branch_summary_ranks_sharpest_drop_first(
    client, db_session
):
    improving = Branch(name="Improving Branch")
    declining = Branch(name="Declining Branch")
    no_history = Branch(name="No History Yet")
    db_session.add_all([improving, declining, no_history])
    db_session.commit()
    db_session.refresh(improving)
    db_session.refresh(declining)
    db_session.refresh(no_history)

    db_session.add_all(
        [
            _make_dataset(improving.id, "imp-old", 70.0, days_ago=7),
            _make_dataset(improving.id, "imp-new", 95.0, days_ago=1),
            _make_dataset(declining.id, "dec-old", 90.0, days_ago=7),
            _make_dataset(declining.id, "dec-new", 40.0, days_ago=1),
            _make_dataset(no_history.id, "solo", 80.0, days_ago=1),
        ]
    )
    db_session.commit()

    response = await client.get("/analytics/branch-summary")
    assert response.status_code == 200

    branches = response.json()["branches"]
    names_in_order = [b["branch_name"] for b in branches]

    assert names_in_order[0] == "Declining Branch", (
        "the branch with the sharpest quality drop must rank first"
    )
    assert names_in_order[-1] == "No History Yet", (
        "a branch with no delta yet must not outrank branches with "
        "a real (even improving) trend"
    )

    declining_summary = next(
        b for b in branches if b["branch_name"] == "Declining Branch"
    )
    assert declining_summary["delta"] == -50.0
