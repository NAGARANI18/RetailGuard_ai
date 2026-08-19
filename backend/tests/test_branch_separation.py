"""
Tests for Phase 8b — admin vs. branch account separation.

A branch (reviewer) account can upload into its own assigned branch,
but only an admin can trigger analysis (which auto-cleans the data) —
a branch account only sees the results once an admin has approved
them. "Every branch" is an admin-only concept: a branch account with
no assignment yet sees nothing at all, not everything.
"""

import httpx
import pytest

from app.models import Branch, User
from app.services.security import create_access_token, hash_password


async def _make_client(app, test_env, email, role):
    session = test_env["SessionLocal"]()
    try:
        user = User(
            email=email,
            hashed_password=hash_password("password123"),
            role=role,
        )
        session.add(user)
        session.commit()
        session.refresh(user)
        token = create_access_token(user)
        user_id = user.id
    finally:
        session.close()

    transport = httpx.ASGITransport(app=app)
    client = httpx.AsyncClient(
        transport=transport,
        base_url="http://test",
        headers={"Authorization": f"Bearer {token}"},
    )
    return client, user_id


async def _assign_branch(test_env, user_id, branch_id):
    session = test_env["SessionLocal"]()
    try:
        from app.models import UserBranchAssignment

        session.add(
            UserBranchAssignment(user_id=user_id, branch_id=branch_id)
        )
        session.commit()
    finally:
        session.close()


async def _make_branch(test_env, name):
    session = test_env["SessionLocal"]()
    try:
        branch = Branch(name=name)
        session.add(branch)
        session.commit()
        session.refresh(branch)
        return branch.id
    finally:
        session.close()


async def test_reviewer_cannot_start_or_run_analysis(
    client, app, test_env
):
    branch_id = await _make_branch(test_env, "Only Branch")

    reviewer, reviewer_id = await _make_client(
        app, test_env, "reviewer1@example.com", "reviewer"
    )
    # This test is about the analyze endpoints being admin-only, not
    # about branch scoping — so give the reviewer its one branch
    # first (an unassigned reviewer can't upload anywhere at all now).
    await _assign_branch(test_env, reviewer_id, branch_id)

    async with reviewer:
        upload_response = await reviewer.post(
            "/upload",
            files={"file": ("sales.csv", b"a,b\n1,2\n", "text/csv")},
            data={"branch_id": str(branch_id)},
        )
        assert upload_response.status_code == 200
        dataset_id = upload_response.json()["dataset_id"]

        # A branch account uploads, but it does not get to analyze —
        # neither the async (job-polling) nor the synchronous
        # endpoint.
        start_response = await reviewer.post(
            f"/analysis/{dataset_id}/start"
        )
        assert start_response.status_code == 403

        sync_response = await reviewer.post(f"/analysis/{dataset_id}")
        assert sync_response.status_code == 403


async def test_dataset_hidden_from_branch_until_admin_analyzes(
    client, app, test_env
):
    branch_id = await _make_branch(test_env, "Gate Branch")

    reviewer, reviewer_id = await _make_client(
        app, test_env, "reviewer2@example.com", "reviewer"
    )
    await _assign_branch(test_env, reviewer_id, branch_id)

    async with reviewer:
        upload_response = await reviewer.post(
            "/upload",
            files={
                "file": ("prices.csv", b"a,b\n1,2\n3,4\n", "text/csv")
            },
            data={"branch_id": str(branch_id)},
        )
        dataset_id = upload_response.json()["dataset_id"]

        # Not analyzed yet — the branch account must see this as
        # "still pending", not as real data.
        pending_response = await reviewer.get(
            f"/analysis/latest/{dataset_id}"
        )
        assert pending_response.status_code == 404

        # Admin (the default `client` fixture) detects...
        admin_start = await client.post(f"/analysis/{dataset_id}/start")
        assert admin_start.status_code == 200
        job_id = admin_start.json()["job_id"]

        job_response = await client.get(f"/analysis/jobs/{job_id}")
        assert job_response.json()["status"] == "completed"

        # ...but detection alone still isn't enough — only a fully
        # *cleaned* dataset is branch-visible.
        still_pending_response = await reviewer.get(
            f"/analysis/latest/{dataset_id}"
        )
        assert still_pending_response.status_code == 404

        # Admin cleans it — through the async job endpoint, exactly
        # like the real Preprocessing screen does (the sync endpoint
        # doesn't create an AnalysisJob row, so /analysis/latest/{id}
        # — which only ever looks at jobs — would never see a
        # sync-only clean).
        clean_start = await client.post(
            f"/analysis/{dataset_id}/clean/start"
        )
        assert clean_start.status_code == 200

        clean_job_id = clean_start.json()["job_id"]
        clean_job_response = await client.get(
            f"/analysis/jobs/{clean_job_id}"
        )
        assert clean_job_response.json()["status"] == "completed"

        # Now that an admin has analyzed *and* cleaned it, the branch
        # account can see the real (merged) result.
        visible_response = await reviewer.get(
            f"/analysis/latest/{dataset_id}"
        )
        assert visible_response.status_code == 200
        visible_result = visible_response.json()["result"]
        assert visible_result["success"] is True
        assert visible_result["clean_file"]
        # The merged view still carries the detect phase's summary.
        assert "summary" in visible_result


async def test_reviewer_cannot_see_another_branchs_dataset(
    app, test_env
):
    branch_a = await _make_branch(test_env, "Branch A")
    branch_b = await _make_branch(test_env, "Branch B")

    reviewer_a, reviewer_a_id = await _make_client(
        app, test_env, "reviewer-a@example.com", "reviewer"
    )
    await _assign_branch(test_env, reviewer_a_id, branch_a)

    reviewer_b, reviewer_b_id = await _make_client(
        app, test_env, "reviewer-b@example.com", "reviewer"
    )
    await _assign_branch(test_env, reviewer_b_id, branch_b)

    async with reviewer_a:
        upload_response = await reviewer_a.post(
            "/upload",
            files={"file": ("a.csv", b"a,b\n1,2\n", "text/csv")},
            data={"branch_id": str(branch_a)},
        )
        dataset_id = upload_response.json()["dataset_id"]

    async with reviewer_b:
        # branch B's account must not even be able to upload into
        # branch A...
        cross_upload = await reviewer_b.post(
            "/upload",
            files={"file": ("b.csv", b"a,b\n1,2\n", "text/csv")},
            data={"branch_id": str(branch_a)},
        )
        assert cross_upload.status_code == 403

        # ...nor read branch A's dataset detail...
        detail_response = await reviewer_b.get(f"/datasets/{dataset_id}")
        assert detail_response.status_code == 403

        # ...nor branch A itself.
        branch_response = await reviewer_b.get(f"/branches/{branch_a}")
        assert branch_response.status_code == 403


async def test_unassigned_reviewer_sees_no_branches(app, test_env):
    # "Every branch" is an admin-only concept — a reviewer with no
    # assignment yet sees nothing, not everything.
    await _make_branch(test_env, "Some Branch")
    await _make_branch(test_env, "Another Branch")

    reviewer, _ = await _make_client(
        app, test_env, "unassigned@example.com", "reviewer"
    )

    async with reviewer:
        response = await reviewer.get("/branches")
        assert response.status_code == 200
        assert response.json()["count"] == 0


async def test_branch_comparison_is_admin_only(client, app, test_env):
    reviewer, _ = await _make_client(
        app, test_env, "reviewer3@example.com", "reviewer"
    )

    async with reviewer:
        response = await reviewer.get("/analytics/branch-comparison")
        assert response.status_code == 403

    admin_response = await client.get("/analytics/branch-comparison")
    assert admin_response.status_code == 200
    assert admin_response.json()["success"] is True


async def test_branch_summary_scoped_to_assigned_branches(
    client, app, test_env
):
    """
    A branch account must never see another branch in "Branches to
    watch" — /analytics/branch-summary is scoped exactly like
    /branches already is.
    """
    branch_a = await _make_branch(test_env, "Summary Branch A")
    await _make_branch(test_env, "Summary Branch B")

    reviewer, reviewer_id = await _make_client(
        app, test_env, "summary-reviewer@example.com", "reviewer"
    )
    await _assign_branch(test_env, reviewer_id, branch_a)

    async with reviewer:
        response = await reviewer.get("/analytics/branch-summary")
        assert response.status_code == 200

        branch_ids = {b["branch_id"] for b in response.json()["branches"]}
        assert branch_ids == {branch_a}

    admin_response = await client.get("/analytics/branch-summary")
    assert admin_response.status_code == 200
    admin_branch_ids = {
        b["branch_id"] for b in admin_response.json()["branches"]
    }
    assert branch_a in admin_branch_ids


async def test_quality_trends_rejects_another_branch(client, app, test_env):
    branch_a = await _make_branch(test_env, "Trend Branch A")
    branch_b = await _make_branch(test_env, "Trend Branch B")

    reviewer, reviewer_id = await _make_client(
        app, test_env, "trend-reviewer@example.com", "reviewer"
    )
    await _assign_branch(test_env, reviewer_id, branch_a)

    async with reviewer:
        own_response = await reviewer.get(
            f"/analytics/quality-trends?branch_id={branch_a}"
        )
        assert own_response.status_code == 200

        other_response = await reviewer.get(
            f"/analytics/quality-trends?branch_id={branch_b}"
        )
        assert other_response.status_code == 403


async def test_create_branch_is_admin_only(app, test_env):
    reviewer, _ = await _make_client(
        app, test_env, "reviewer4@example.com", "reviewer"
    )

    async with reviewer:
        response = await reviewer.post(
            "/branches", json={"name": "Should Not Work"}
        )
        assert response.status_code == 403


async def test_branches_list_shows_assigned_user_emails(
    client, app, test_env
):
    branch_id = await _make_branch(test_env, "Assignment Check Branch")

    reviewer, reviewer_id = await _make_client(
        app, test_env, "assigned-reviewer@example.com", "reviewer"
    )
    await _assign_branch(test_env, reviewer_id, branch_id)

    response = await client.get("/branches")
    assert response.status_code == 200

    branch = next(
        b for b in response.json()["branches"] if b["id"] == branch_id
    )
    assert branch["assigned_users"] == ["assigned-reviewer@example.com"]

    unassigned_branch_id = await _make_branch(
        test_env, "No One Assigned Branch"
    )
    response = await client.get("/branches")
    branch = next(
        b
        for b in response.json()["branches"]
        if b["id"] == unassigned_branch_id
    )
    assert branch["assigned_users"] == []


async def test_branch_cannot_be_assigned_to_two_users(
    client, app, test_env
):
    branch_id = await _make_branch(test_env, "Exclusive Branch")

    _, owner_id = await _make_client(
        app, test_env, "owner@example.com", "reviewer"
    )
    await _assign_branch(test_env, owner_id, branch_id)

    _, other_id = await _make_client(
        app, test_env, "other@example.com", "reviewer"
    )

    response = await client.patch(
        f"/auth/users/{other_id}/branches",
        json={"branch_ids": [branch_id]},
    )
    assert response.status_code == 409
    assert "owner@example.com" in response.json()["detail"]

    # Re-assigning it back to its current owner is still fine — it's
    # only a *different* owner that's rejected.
    response = await client.patch(
        f"/auth/users/{owner_id}/branches",
        json={"branch_ids": [branch_id]},
    )
    assert response.status_code == 200
