"""
Tests for Phase 5's cross-file / cross-day duplicate detection —
verified live during development with real re-uploads; these pin
that behavior down as a regression test.
"""

import pandas as pd

from app.models import Branch, Dataset
from app.services.fingerprint import (
    compute_row_fingerprint,
    compute_row_fingerprints,
    find_cross_file_duplicates,
    store_fingerprints,
)

# NOTE: asyncio_mode = auto in pytest.ini already treats every
# `async def test_*` as an asyncio test — no explicit marker needed,
# and applying one at module level warns on the sync tests below.


def test_fingerprint_is_stable_regardless_of_column_order():
    row_a = pd.Series({"a": 1, "b": "x"})
    row_b = pd.Series({"b": "x", "a": 1})

    assert compute_row_fingerprint(row_a) == compute_row_fingerprint(
        row_b
    )


def test_fingerprint_differs_for_different_values():
    row_a = pd.Series({"a": 1, "b": "x"})
    row_b = pd.Series({"a": 2, "b": "x"})

    assert compute_row_fingerprint(row_a) != compute_row_fingerprint(
        row_b
    )


async def test_resubmitted_file_is_flagged_on_second_upload(
    db_session,
):
    branch = Branch(name="Branch A")
    db_session.add(branch)
    db_session.commit()
    db_session.refresh(branch)

    dataset = Dataset(
        dataset_id="day-1",
        branch_id=branch.id,
        filename="day1.csv",
    )
    db_session.add(dataset)
    db_session.commit()
    db_session.refresh(dataset)

    df = pd.DataFrame(
        {
            "Order ID": [1, 2],
            "Product": ["Widget", "Gadget"],
        }
    )
    row_fingerprints = compute_row_fingerprints(df)

    # Nothing stored yet — a same-day upload finds no matches.
    assert (
        find_cross_file_duplicates(
            db_session, row_fingerprints, branch.id
        )
        == {}
    )

    store_fingerprints(
        db_session, dataset.id, branch.id, row_fingerprints
    )

    # The exact same rows uploaded again ("day 2") must now match.
    matches = find_cross_file_duplicates(
        db_session, row_fingerprints, branch.id
    )

    assert set(matches.keys()) == {0, 1}
    assert matches[0]["first_seen_dataset_id"] == dataset.id


async def test_duplicate_check_is_scoped_per_branch(db_session):
    branch_a = Branch(name="Branch A")
    branch_b = Branch(name="Branch B")
    db_session.add_all([branch_a, branch_b])
    db_session.commit()
    db_session.refresh(branch_a)
    db_session.refresh(branch_b)

    dataset = Dataset(
        dataset_id="day-1",
        branch_id=branch_a.id,
        filename="day1.csv",
    )
    db_session.add(dataset)
    db_session.commit()
    db_session.refresh(dataset)

    df = pd.DataFrame({"Order ID": [1], "Product": ["Widget"]})
    row_fingerprints = compute_row_fingerprints(df)

    store_fingerprints(
        db_session, dataset.id, branch_a.id, row_fingerprints
    )

    # Branch B uploading the identical row must NOT be flagged —
    # two independent branches can legitimately have similar data.
    matches = find_cross_file_duplicates(
        db_session, row_fingerprints, branch_b.id
    )

    assert matches == {}
