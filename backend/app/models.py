"""
RetailGuard AI
Database Models (Phase 1 — persistence layer)

Three tables, matching the build plan:

    datasets            one row per uploaded file that has been analyzed
    quality_issues      one row per detected issue occurrence
    quarantine_records  one row per quarantined record, tracking its
                         review outcome over time

branch_id columns are included now (nullable) even though Phase 3
(the branch/store model) hasn't landed yet — every dataset uploaded
before that phase simply has branch_id = NULL, "unassigned". This way
Phase 3 only has to add the branches table and start populating the
column, not retrofit it onto rows that already exist.
"""

from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import relationship

from app.db import Base


def utcnow():
    return datetime.now(timezone.utc)


# =========================================================
# DATASETS
# =========================================================

class Dataset(Base):
    """
    One row per uploaded file that has gone through /analysis.

    `dataset_id` is the UUID FastAPI already generates in
    routes/upload.py — reusing it (rather than inventing a second id)
    keeps this table joinable against the existing uploads/ and
    repaired/ filenames without any translation step.
    """

    __tablename__ = "datasets"

    id = Column(Integer, primary_key=True, autoincrement=True)

    dataset_id = Column(String, unique=True, index=True, nullable=False)

    # NULL until Phase 3 introduces the branches table.
    branch_id = Column(
        Integer,
        ForeignKey("branches.id"),
        nullable=True,
        index=True,
    )

    filename = Column(String, nullable=False)

    uploaded_at = Column(DateTime, default=utcnow, nullable=False)

    # Nullable for the same reason AuditLogEntry.actor is — every
    # upload before Phase 8 (authentication) existed has no logged-in
    # user to attribute it to.
    uploaded_by = Column(String, nullable=True)

    source_row_count = Column(Integer, default=0)

    total_columns = Column(Integer, default=0)

    quality_score = Column(Float, nullable=True)

    # "analyzed" -> "quarantined" -> "reviewing" -> "resolved"
    status = Column(String, default="analyzed", nullable=False)

    quality_issues = relationship(
        "QualityIssue",
        back_populates="dataset",
        cascade="all, delete-orphan",
    )

    quarantine_records = relationship(
        "QuarantineRecord",
        back_populates="dataset",
        cascade="all, delete-orphan",
    )

    def as_dict(self):
        return {
            "id": self.id,
            "dataset_id": self.dataset_id,
            "branch_id": self.branch_id,
            "filename": self.filename,
            "uploaded_at": self.uploaded_at.isoformat()
            if self.uploaded_at
            else None,
            "uploaded_by": self.uploaded_by,
            "source_row_count": self.source_row_count,
            "total_columns": self.total_columns,
            "quality_score": self.quality_score,
            "status": self.status,
        }


# =========================================================
# QUALITY ISSUES
# =========================================================

class QualityIssue(Base):
    """
    One row per detected issue occurrence — mirrors the row-level
    records already produced by analysis.py's build_*_records()
    functions, just persisted instead of living only in the one JSON
    response of the /analysis call that found them.
    """

    __tablename__ = "quality_issues"

    id = Column(Integer, primary_key=True, autoincrement=True)

    dataset_id = Column(
        Integer,
        ForeignKey("datasets.id"),
        nullable=False,
        index=True,
    )

    issue_type = Column(
        String,
        nullable=False,
        index=True,
    )  # missing_values | wrong_data_types | duplicates | out_of_range | statistical_outliers

    column_name = Column(String, nullable=True)

    row_index = Column(Integer, nullable=False)

    detail_json = Column(Text, nullable=True)

    dataset = relationship(
        "Dataset",
        back_populates="quality_issues",
    )

    def as_dict(self):
        return {
            "id": self.id,
            "dataset_id": self.dataset_id,
            "issue_type": self.issue_type,
            "column_name": self.column_name,
            "row_index": self.row_index,
            "detail_json": self.detail_json,
        }


# =========================================================
# QUARANTINE RECORDS
# =========================================================

class QuarantineRecord(Base):
    """
    One row per quarantined record. Unlike the quarantine CSV (which
    only ever reflects the *current* state of a row), this table is
    append/update-friendly and durable — it is what Phase 2's audit
    trail and Phase 9's trend reporting will read from, instead of
    re-parsing CSVs on every request.
    """

    __tablename__ = "quarantine_records"

    id = Column(Integer, primary_key=True, autoincrement=True)

    dataset_id = Column(
        Integer,
        ForeignKey("datasets.id"),
        nullable=False,
        index=True,
    )

    # Position within the quarantine CSV at the moment this row was
    # written — NOT stable across accepts (rows shift when others are
    # removed). original_row_index (the position in the *original*
    # uploaded file) is the stable identifier.
    row_index = Column(Integer, nullable=False)

    original_row_index = Column(Integer, nullable=True)

    status = Column(
        String,
        default="pending",
        nullable=False,
        index=True,
    )  # pending | accepted | rejected | corrected

    reviewed_by = Column(String, nullable=True)

    reviewed_at = Column(DateTime, nullable=True)

    reason = Column(Text, nullable=True)

    created_at = Column(DateTime, default=utcnow, nullable=False)

    dataset = relationship(
        "Dataset",
        back_populates="quarantine_records",
    )

    def as_dict(self):
        return {
            "id": self.id,
            "dataset_id": self.dataset_id,
            "row_index": self.row_index,
            "original_row_index": self.original_row_index,
            "status": self.status,
            "reviewed_by": self.reviewed_by,
            "reviewed_at": self.reviewed_at.isoformat()
            if self.reviewed_at
            else None,
            "reason": self.reason,
            "created_at": self.created_at.isoformat()
            if self.created_at
            else None,
        }


# =========================================================
# BRANCHES (stub — Phase 3 fills this in properly)
# =========================================================
#
# Declared now only so Dataset.branch_id has a real table to
# ForeignKey against. Phase 3 is what actually builds branch
# management (routes, uniqueness rules, assignment UI); this is
# intentionally minimal.

class Branch(Base):

    __tablename__ = "branches"

    id = Column(Integer, primary_key=True, autoincrement=True)

    name = Column(String, unique=True, nullable=False)

    region = Column(String, nullable=True)

    created_at = Column(DateTime, default=utcnow, nullable=False)


# =========================================================
# INGESTION JOBS (Phase 6 — scheduled automated ingestion)
# =========================================================

class IngestionJob(Base):
    """
    One row per file the scheduler picked up from a branch's
    incoming/ drop folder and ran through upload -> analyze ->
    quarantine headlessly, with no human clicking anything.
    """

    __tablename__ = "ingestion_jobs"

    id = Column(Integer, primary_key=True, autoincrement=True)

    branch_id = Column(
        Integer,
        ForeignKey("branches.id"),
        nullable=False,
        index=True,
    )

    filename = Column(String, nullable=False)

    dataset_id = Column(String, nullable=True)

    status = Column(
        String,
        default="running",
        nullable=False,
        index=True,
    )  # running | completed | failed

    started_at = Column(DateTime, default=utcnow, nullable=False)

    completed_at = Column(DateTime, nullable=True)

    error = Column(Text, nullable=True)

    def as_dict(self):
        return {
            "id": self.id,
            "branch_id": self.branch_id,
            "filename": self.filename,
            "dataset_id": self.dataset_id,
            "status": self.status,
            "started_at": self.started_at.isoformat()
            if self.started_at
            else None,
            "completed_at": self.completed_at.isoformat()
            if self.completed_at
            else None,
            "error": self.error,
        }


# =========================================================
# AUDIT LOG (Phase 2 — wire up the audit trail)
# =========================================================

class AuditLogEntry(Base):
    """
    One row per review decision, ever — append-only, never updated or
    overwritten. This is different from QuarantineRecord (which only
    holds a row's *current* status): if a record gets rejected and
    later corrected, QuarantineRecord shows just the latest state,
    but this table still has both events, in order, with who/when/why
    and the actual before/after values.
    """

    __tablename__ = "audit_log"

    id = Column(Integer, primary_key=True, autoincrement=True)

    dataset_id = Column(
        Integer,
        ForeignKey("datasets.id"),
        nullable=False,
        index=True,
    )

    quarantine_record_id = Column(
        Integer,
        ForeignKey("quarantine_records.id"),
        nullable=True,
        index=True,
    )

    original_row_index = Column(Integer, nullable=True)

    action = Column(
        String,
        nullable=False,
        index=True,
    )  # accepted | rejected | corrected

    # Nullable because every entry recorded before Phase 8
    # (authentication) shipped has no logged-in user to attribute it
    # to — "anonymous" for those rows is itself useful information,
    # not a placeholder to hide. From Phase 8 on, this is the acting
    # user's email.
    actor = Column(String, nullable=True)

    reason = Column(Text, nullable=True)

    before_json = Column(Text, nullable=True)

    after_json = Column(Text, nullable=True)

    created_at = Column(
        DateTime,
        default=utcnow,
        nullable=False,
        index=True,
    )

    def as_dict(self):
        return {
            "id": self.id,
            "dataset_id": self.dataset_id,
            "quarantine_record_id": self.quarantine_record_id,
            "original_row_index": self.original_row_index,
            "action": self.action,
            "actor": self.actor or "anonymous",
            "reason": self.reason,
            "before_json": self.before_json,
            "after_json": self.after_json,
            "created_at": self.created_at.isoformat()
            if self.created_at
            else None,
        }


# =========================================================
# VALIDATION RULES (Phase 4 — configurable validation)
# =========================================================

class ValidationRule(Base):
    """
    An override for the hardcoded keyword-matching validator.py
    otherwise relies on (a column is "numeric" if its name contains
    "price", "quantity", etc; negative is invalid for anything
    matching "price"/"amount"/...). That heuristic still works fine
    as the *default* — this table is only consulted first, and only
    for columns it explicitly names.

    branch_id = NULL means the rule applies to every branch (a global
    default); a specific branch_id overrides the global rule for that
    one branch's uploads only.

    column_pattern is matched case-insensitively against the *exact*
    column name — deliberately not a substring match like the
    keyword heuristic, so a rule for "Price Each" can't accidentally
    also apply to an unrelated "Total Price" column.
    """

    __tablename__ = "validation_rules"

    id = Column(Integer, primary_key=True, autoincrement=True)

    branch_id = Column(
        Integer,
        ForeignKey("branches.id"),
        nullable=True,
        index=True,
    )

    column_pattern = Column(String, nullable=False, index=True)

    rule_type = Column(
        String,
        nullable=False,
        index=True,
    )  # type | range | outlier_sensitivity

    # rule_type == "type"
    expected_type = Column(String, nullable=True)  # numeric | date | text

    # rule_type == "range"
    min_value = Column(Float, nullable=True)
    max_value = Column(Float, nullable=True)

    # rule_type == "outlier_sensitivity"
    # The IQR multiplier detect_outliers() uses — smaller = stricter
    # (flags more as outliers), larger = more lenient. Default is 1.5.
    outlier_multiplier = Column(Float, nullable=True)

    created_at = Column(DateTime, default=utcnow, nullable=False)

    def as_dict(self):
        return {
            "id": self.id,
            "branch_id": self.branch_id,
            "column_pattern": self.column_pattern,
            "rule_type": self.rule_type,
            "expected_type": self.expected_type,
            "min_value": self.min_value,
            "max_value": self.max_value,
            "outlier_multiplier": self.outlier_multiplier,
            "created_at": self.created_at.isoformat()
            if self.created_at
            else None,
        }


# =========================================================
# ROW FINGERPRINTS (Phase 5 — cross-file / cross-day duplicates)
# =========================================================

class RowFingerprint(Base):
    """
    A hash of one row's values, scoped to the branch it was uploaded
    under. The in-file exact-duplicate check only ever compares rows
    within a single upload; this is what lets a later upload detect
    "this exact row already came in through an earlier file."
    """

    __tablename__ = "row_fingerprints"

    id = Column(Integer, primary_key=True, autoincrement=True)

    branch_id = Column(
        Integer,
        ForeignKey("branches.id"),
        nullable=True,
        index=True,
    )

    dataset_id = Column(
        Integer,
        ForeignKey("datasets.id"),
        nullable=False,
        index=True,
    )

    row_index = Column(Integer, nullable=False)

    fingerprint = Column(String, nullable=False, index=True)

    created_at = Column(
        DateTime,
        default=utcnow,
        nullable=False,
        index=True,
    )


# =========================================================
# USERS (Phase 8 — authentication & roles)
# =========================================================

class User(Base):
    """
    One row per login. `role` is one of:

        admin     manage users, branches, validation rules; do
                  everything a reviewer can

        reviewer  a branch account — upload files, and see analysis
                  once an admin has analyzed and cleaned it — scoped
                  to their assigned branches (see
                  UserBranchAssignment); no assignments at all means
                  "every branch", so a single-branch shop never has
                  to bother assigning anyone

    `hashed_password` is `salt$pbkdf2-hex` — see
    app.services.security for the hashing/verification code. Plain
    passwords are never stored or logged.
    """

    __tablename__ = "users"

    id = Column(Integer, primary_key=True, autoincrement=True)

    email = Column(String, unique=True, nullable=False, index=True)

    hashed_password = Column(String, nullable=False)

    role = Column(String, default="reviewer", nullable=False, index=True)

    is_active = Column(Boolean, default=True, nullable=False)

    created_at = Column(DateTime, default=utcnow, nullable=False)

    branch_assignments = relationship(
        "UserBranchAssignment",
        back_populates="user",
        cascade="all, delete-orphan",
    )

    def as_dict(self):
        return {
            "id": self.id,
            "email": self.email,
            "role": self.role,
            "is_active": self.is_active,
            "created_at": self.created_at.isoformat()
            if self.created_at
            else None,
            "branch_ids": [
                assignment.branch_id
                for assignment in self.branch_assignments
            ],
        }


# =========================================================
# USER <-> BRANCH ASSIGNMENTS (Phase 8 — authentication & roles)
# =========================================================

class UserBranchAssignment(Base):
    """
    Restricts a reviewer (branch account) to specific branches. Admins
    ignore this table entirely (they always see every branch). A user
    with zero rows here is unrestricted too — this table only ever
    narrows access, it never has to be populated for the app to work.
    """

    __tablename__ = "user_branch_assignments"

    id = Column(Integer, primary_key=True, autoincrement=True)

    user_id = Column(
        Integer,
        ForeignKey("users.id"),
        nullable=False,
        index=True,
    )

    branch_id = Column(
        Integer,
        ForeignKey("branches.id"),
        nullable=False,
        index=True,
    )

    user = relationship(
        "User",
        back_populates="branch_assignments",
    )


# =========================================================
# ANALYSIS JOBS (Phase 7 — background job processing)
# =========================================================

class AnalysisJob(Base):
    """
    One row per /analysis/{id}/start call. Before this phase, a large
    upload's analysis ran synchronously inside the HTTP request that
    triggered it — profiling, validation, outlier detection, and
    cross-file duplicate checks all had to finish before the browser
    got a response at all, with no way to show real progress and a
    real risk of a slow request just timing out. This table is what
    lets the same work run in the background instead: the request
    that starts it returns immediately with a job id, and the caller
    polls GET /analysis/jobs/{id} until status is "completed" (with
    the exact same result payload the old synchronous endpoint always
    returned) or "failed" (with `error` explaining why).
    """

    __tablename__ = "analysis_jobs"

    id = Column(Integer, primary_key=True, autoincrement=True)

    dataset_id = Column(String, nullable=False, index=True)

    requested_by = Column(String, nullable=True)

    status = Column(
        String,
        default="pending",
        nullable=False,
        index=True,
    )  # pending | running | completed | failed

    # The full JSON payload analyze_dataset() has always returned —
    # stored as text so a poller gets back exactly what a synchronous
    # call would have, not a second, different shape to learn.
    result_json = Column(Text, nullable=True)

    error = Column(Text, nullable=True)

    created_at = Column(DateTime, default=utcnow, nullable=False)

    completed_at = Column(DateTime, nullable=True)

    def as_dict(self, include_result: bool = False):
        data = {
            "id": self.id,
            "dataset_id": self.dataset_id,
            "requested_by": self.requested_by,
            "status": self.status,
            "error": self.error,
            "created_at": self.created_at.isoformat()
            if self.created_at
            else None,
            "completed_at": self.completed_at.isoformat()
            if self.completed_at
            else None,
        }

        if include_result and self.status == "completed":
            import json

            data["result"] = (
                json.loads(self.result_json)
                if self.result_json
                else None
            )

        return data
