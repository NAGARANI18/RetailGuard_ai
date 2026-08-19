"""
RetailGuard AI
Cross-File / Cross-Day Duplicate Detection (Phase 5)

The existing exact-duplicate check (build_duplicate_records in
analysis.py) only ever compares rows *within the single file just
uploaded* — it has no memory of any earlier upload, so a re-sent
file, or the same transaction submitted again a different day, is
completely invisible to it.

This extends the exact same definition of a duplicate ("every column
matches") across files and across days: every row's values are
hashed and stored per branch, and each new upload's rows are checked
against a rolling recent window of those hashes before analysis
finishes. A match means "this exact row was already submitted in an
earlier file for this branch" — genuinely useful for the use case's
"a new file every day from multiple branches" scenario, where a
resubmitted or duplicated daily drop is a real, common failure mode.
"""

import hashlib
import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Mapping, Optional

import pandas as pd
from sqlalchemy.orm import Session

from app.models import RowFingerprint

# How far back to look for a match. A duplicate submitted more than
# this many days apart is unlikely to be the same daily-ingestion
# mistake — this is a rolling window, not permanent global state, so
# the fingerprint table doesn't grow forever unboundedly relevant.
ROLLING_WINDOW_DAYS = 30


def utcnow():
    return datetime.now(timezone.utc)


def compute_row_fingerprint(row: Mapping[str, Any]) -> str:
    """
    A stable hash of a row's values, independent of column order and
    of whether a missing value happens to be represented as NaN vs
    None vs empty string across different reads of "the same" CSV.
    """

    normalized = {}

    for column, value in row.items():

        if pd.isna(value):
            normalized[str(column)] = None
        else:
            normalized[str(column)] = str(value)

    canonical = json.dumps(
        normalized,
        sort_keys=True,
    )

    return hashlib.sha256(
        canonical.encode("utf-8")
    ).hexdigest()


def compute_row_fingerprints(df: pd.DataFrame) -> Dict[int, str]:
    """
    {row_index: fingerprint} for every row in df, computed once. Used
    by both find_cross_file_duplicates() (check against earlier
    uploads) and store_fingerprints() (persist for future ones) —
    run_analysis() computes this a single time per analysis and hands
    it to both, instead of each hashing the exact same rows over
    again independently (this used to be a straight df.iterrows()
    loop in each function; itertuples() avoids reconstructing a full
    Series per row, which iterrows() does even though only the raw
    values are needed here).
    """

    return {
        int(row.Index): compute_row_fingerprint(
            dict(zip(df.columns, row[1:]))
        )
        for row in df.itertuples(index=True)
    }


def find_cross_file_duplicates(
    db: Session,
    row_fingerprints: Dict[int, str],
    branch_id: Optional[int],
) -> Dict[int, Dict[str, Any]]:
    """
    Returns {row_index: {fingerprint, first_seen_dataset_id,
    first_seen_at}} for every row whose fingerprint already exists
    somewhere in the rolling window for this branch — i.e. rows that
    look identical to something already submitted before, in an
    earlier file.

    branch_id=None checks (and is checked against) the "unassigned"
    pool, same as everything else in this app before Phase 3 tags a
    branch onto it.
    """

    cutoff = utcnow() - timedelta(
        days=ROLLING_WINDOW_DAYS
    )

    existing = (
        db.query(RowFingerprint)
        .filter(
            RowFingerprint.branch_id == branch_id,
            RowFingerprint.created_at >= cutoff,
        )
        .order_by(RowFingerprint.created_at.asc())
        .all()
    )

    # Keep the EARLIEST sighting per hash — that's the one worth
    # reporting as "first seen".
    earliest_by_hash: Dict[str, RowFingerprint] = {}

    for entry in existing:

        if entry.fingerprint not in earliest_by_hash:
            earliest_by_hash[entry.fingerprint] = entry

    matches: Dict[int, Dict[str, Any]] = {}

    for index, fingerprint in row_fingerprints.items():

        match = earliest_by_hash.get(fingerprint)

        if match is not None:

            matches[index] = {
                "fingerprint": fingerprint,
                "first_seen_dataset_id": match.dataset_id,
                "first_seen_at": match.created_at.isoformat(),
            }

    return matches


def store_fingerprints(
    db: Session,
    dataset_row_id: int,
    branch_id: Optional[int],
    row_fingerprints: Dict[int, str],
) -> None:
    """
    Persist a fingerprint for every row in this dataset so that
    future uploads can be checked against it. dataset_row_id is the
    Dataset table's internal integer id (not the upload UUID).
    """

    for index, fingerprint in row_fingerprints.items():

        db.add(
            RowFingerprint(
                branch_id=branch_id,
                dataset_id=dataset_row_id,
                row_index=index,
                fingerprint=fingerprint,
            )
        )

    db.commit()
