"""
RetailGuard AI
Database write-through (Phase 1 — persistence layer)

Bridges the existing CSV-based analyze / quarantine / review flow into
the SQL tables from app.models, without changing any of the CSV
behavior those flows already rely on. Every function here is additive:
if it raises, the caller is expected to log and continue rather than
fail the CSV operation that already succeeded — the CSVs remain the
system of record for row data; the database is the system of record
for review history and metadata.
"""

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import (
    AuditLogEntry,
    Dataset,
    QualityIssue,
    QuarantineRecord,
)


def utcnow():
    return datetime.now(timezone.utc)


def get_dataset(
    db: Session,
    dataset_id: str,
) -> Optional[Dataset]:

    return (
        db.query(Dataset)
        .filter(Dataset.dataset_id == dataset_id)
        .first()
    )


# =========================================================
# UPLOAD (Phase 3 — branch model)
# =========================================================

def record_dataset_upload(
    db: Session,
    dataset_id: str,
    filename: str,
    branch_id: Optional[int] = None,
    uploaded_by: Optional[str] = None,
) -> Dataset:
    """
    Create the Dataset row at upload time, before analysis has run,
    so branch_id has somewhere to live from the very first moment a
    file enters the system. /analysis/{id} later finds this same row
    (by dataset_id) and fills in row counts / quality score / issues
    — it never touches branch_id, so this is the one place that sets it.
    """

    dataset = get_dataset(db, dataset_id)

    if dataset is None:
        dataset = Dataset(dataset_id=dataset_id)
        db.add(dataset)

    dataset.filename = filename
    dataset.branch_id = branch_id
    dataset.uploaded_by = uploaded_by
    dataset.status = "uploaded"

    db.commit()
    db.refresh(dataset)

    return dataset


# =========================================================
# ANALYSIS
# =========================================================

def record_dataset_analysis(
    db: Session,
    dataset_id: str,
    filename: str,
    source_row_count: int,
    total_columns: int,
    quality_score: float,
    issue_records_by_type: Dict[str, List[Dict[str, Any]]],
) -> Dataset:
    """
    Upsert the Dataset row and replace its QualityIssue rows for one
    /analysis call. Safe to call again for the same dataset_id (e.g. a
    "Re-analyze" click) — old issue rows are replaced, not accumulated.
    """

    dataset = get_dataset(db, dataset_id)

    if dataset is None:
        dataset = Dataset(dataset_id=dataset_id)
        db.add(dataset)

    dataset.filename = filename
    dataset.source_row_count = source_row_count
    dataset.total_columns = total_columns
    dataset.quality_score = quality_score
    dataset.status = "analyzed"

    # Assigns dataset.id when this is a brand new row, without
    # needing a full commit yet.
    db.flush()

    db.query(QualityIssue).filter(
        QualityIssue.dataset_id == dataset.id
    ).delete()

    for issue_type, records in issue_records_by_type.items():

        for record in records or []:

            row_index = record.get("row")

            if row_index is None:
                continue

            db.add(
                QualityIssue(
                    dataset_id=dataset.id,
                    issue_type=issue_type,
                    column_name=record.get("column"),
                    row_index=int(row_index),
                    detail_json=json.dumps(
                        record,
                        default=str,
                    ),
                )
            )

    db.commit()
    db.refresh(dataset)

    return dataset


# =========================================================
# QUARANTINE CREATION
# =========================================================

def record_quarantine_created(
    db: Session,
    dataset_id: str,
    affected_row_indices: List[int],
) -> None:
    """
    Called right after create_quarantine() splits the original file.
    Writes one pending QuarantineRecord per affected row, matching the
    exact ordering quarantine_service.create_quarantine() uses when it
    builds the quarantine CSV (sorted original indices, reset to a
    fresh 0..N-1 position) — so row_index here lines up with row
    position in the quarantine CSV at creation time.
    """

    dataset = get_dataset(db, dataset_id)

    if dataset is None:
        return

    db.query(QuarantineRecord).filter(
        QuarantineRecord.dataset_id == dataset.id
    ).delete()

    ordered_indices = sorted(
        {int(index) for index in (affected_row_indices or [])}
    )

    for position, original_index in enumerate(ordered_indices):

        db.add(
            QuarantineRecord(
                dataset_id=dataset.id,
                row_index=position,
                original_row_index=original_index,
                status="pending",
            )
        )

    dataset.status = (
        "quarantined" if ordered_indices else "resolved"
    )

    db.commit()


# =========================================================
# REVIEW ACTIONS
# =========================================================

def record_review_action(
    db: Session,
    dataset_id: str,
    original_row_index: Optional[int],
    action: str,
    reason: str = "",
    reviewed_by: Optional[str] = None,
    before_values: Optional[Dict[str, Any]] = None,
    after_values: Optional[Dict[str, Any]] = None,
) -> None:
    """
    Called from the accept / reject / edit / accept-all handlers.
    Looked up by original_row_index (stable across the whole review
    session) rather than the CSV's current row_index, which shifts
    every time a different row is removed ahead of it.

    Writes to two places: QuarantineRecord (this row's *current*
    state — overwritten on every call, one row per record) and
    AuditLogEntry (Phase 2 — an append-only history of every
    decision ever made, including the actual before/after values,
    which QuarantineRecord alone can't show once a record has been
    reviewed more than once).
    """

    if original_row_index is None:
        return

    dataset = get_dataset(db, dataset_id)

    if dataset is None:
        return

    record = (
        db.query(QuarantineRecord)
        .filter(
            QuarantineRecord.dataset_id == dataset.id,
            QuarantineRecord.original_row_index
            == int(original_row_index),
        )
        .first()
    )

    if record is None:
        return

    record.status = action
    record.reason = reason
    record.reviewed_by = reviewed_by
    record.reviewed_at = utcnow()

    db.add(
        AuditLogEntry(
            dataset_id=dataset.id,
            quarantine_record_id=record.id,
            original_row_index=int(original_row_index),
            action=action,
            actor=reviewed_by,
            reason=reason,
            before_json=json.dumps(
                before_values, default=str
            )
            if before_values is not None
            else None,
            after_json=json.dumps(
                after_values, default=str
            )
            if after_values is not None
            else None,
        )
    )

    _refresh_dataset_status(db, dataset)

    db.commit()


def _refresh_dataset_status(db: Session, dataset: Dataset) -> None:
    """
    A dataset is "resolved" once every quarantine record has left the
    pending state (accepted, rejected, or corrected), "quarantined"
    while any are still pending.
    """

    pending_count = (
        db.query(QuarantineRecord)
        .filter(
            QuarantineRecord.dataset_id == dataset.id,
            QuarantineRecord.status == "pending",
        )
        .count()
    )

    dataset.status = (
        "quarantined" if pending_count > 0 else "resolved"
    )
