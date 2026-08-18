"""
RetailGuard AI
Database write-through (Phase 1 — persistence layer)

Bridges the upload/analyze flow into the SQL tables from app.models,
without changing any of the CSV behavior those flows already rely on.
Every function here is additive: if it raises, the caller is expected
to log and continue rather than fail the CSV operation that already
succeeded — the CSVs remain the system of record for row data; the
database is the system of record for history and metadata.

The old manual quarantine-review write path (record_quarantine_created,
record_review_action) lived here too, until the auto-cleaner replaced
manual review entirely — see app/services/auto_cleaner.py. Removed
along with QuarantineRecord and AuditLogEntry once nothing wrote to
them anymore.
"""

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from app.models import Dataset, QualityIssue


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
