from datetime import datetime, timezone
from typing import Any, Dict, Optional
import json
import math

import pandas as pd
from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.paths import UPLOAD_DIR, REPAIR_DIR, CLEAN_DIR, ERROR_DIR
from app.services.profiler import profile_dataset
from app.services.validator import validate_dataset
from app.services.outlier_detector import detect_outliers
from app.services.auto_cleaner import (
    ANOMALY_ISSUE_LABELS,
    auto_clean_dataset,
    compute_anomaly_rows,
    PreprocessingOptions,
)
from app.services.db_writer import record_dataset_analysis
from app.services.rules_engine import get_effective_rules
from app.services.fingerprint import (
    compute_row_fingerprints,
    find_cross_file_duplicates,
    store_fingerprints,
    ROLLING_WINDOW_DAYS,
)
from app.db import SessionLocal, get_db
from app.models import AnalysisJob, Dataset, QualityIssue, User
from app.services.security import (
    get_current_user,
    require_roles,
    user_can_access_branch,
)


def utcnow():
    return datetime.now(timezone.utc)


router = APIRouter(
    prefix="/analysis",
    tags=["Analysis"]
)


# =========================================================
# DIRECTORIES (see app/paths.py)
#
# CLEAN_DIR matches the exact convention review.py's find_clean_file()
# already resolves ("<dataset_id>_<original filename>_clean.csv"), so
# downloads keep working unchanged. ERROR_DIR holds the much smaller
# error report — only the rows that had a value an active fix
# genuinely couldn't resolve (auto_cleaner.py's "unfixable" records),
# never the full set of detected issues. A dataset with nothing
# unfixable simply has no error report at all.
# =========================================================


# =========================================================
# FIND DATASET
# =========================================================

def find_dataset(dataset_id: str):

    matches = list(
        UPLOAD_DIR.glob(
            f"{dataset_id}_*.csv"
        )
    )

    return matches[0] if matches else None


# =========================================================
# JSON SAFE CONVERSION
# =========================================================

def clean_for_json(value):

    if value is None:
        return None

    # -----------------------------------------------------
    # A raw python float that's +-inf/NaN slips past the
    # pd.isna() check below (pd.isna(inf) is False) and would
    # otherwise reach Starlette's json.dumps(..., allow_nan=False)
    # and crash the whole response with a 500.
    # -----------------------------------------------------

    if isinstance(value, float):

        if not math.isfinite(value):
            return None

    if isinstance(value, dict):
        return {
            str(k): clean_for_json(v)
            for k, v in value.items()
        }

    if isinstance(value, list):
        return [
            clean_for_json(v)
            for v in value
        ]

    if isinstance(value, tuple):
        return [
            clean_for_json(v)
            for v in value
        ]

    # numpy values
    if hasattr(value, "item"):
        try:
            return clean_for_json(
                value.item()
            )
        except Exception:
            pass

    # pandas timestamps
    if isinstance(
        value,
        (
            pd.Timestamp,
            pd.Timedelta
        )
    ):
        return str(value)

    # pandas NA
    try:

        result = pd.isna(value)

        if isinstance(result, bool):

            if result:
                return None

    except Exception:
        pass

    return value


# =========================================================
# CONVERT DATAFRAME ROW TO DICT
# =========================================================

def row_to_dict(row):

    result = {}

    for column in row.index:

        value = row[column]

        if pd.isna(value):

            result[str(column)] = None

        else:

            result[str(column)] = clean_for_json(
                value
            )

    return result


# =========================================================
# BUILD MISSING VALUE RECORDS
# =========================================================

def build_missing_records(df):
    """
    Was a per-cell Python loop over every row via df.iterrows() — the
    single slowest thing in analysis, since it ran unconditionally on
    the whole dataset (iterrows() reconstructs a Series per row, and
    the nested per-column pd.isna() call multiplies that by column
    count too). df.isna() below does the same check in one vectorized,
    C-level pass over the entire frame; the only Python-level loop
    left walks just the rows that actually have something missing —
    a small fraction of a typical dataset, not all of it.
    """

    records = []

    if df.empty:
        return records

    na_mask = df.isna()
    rows_with_missing = na_mask.any(axis=1)

    if not rows_with_missing.any():
        return records

    for index in df.index[rows_with_missing]:

        missing_columns = [
            str(column)
            for column in df.columns
            if na_mask.at[index, column]
        ]

        records.append({

            "row": int(index),

            "columns": missing_columns,

            "values": row_to_dict(df.loc[index]),

            "issue_type": "missing_values"

        })

    return records


# =========================================================
# BUILD EXACT DUPLICATE RECORDS
# =========================================================

def build_duplicate_records(df, cross_file_matches=None):

    records = []

    if df.empty:

        return records

    duplicate_mask = df.duplicated(
        keep=False
    )

    duplicate_df = df[
        duplicate_mask
    ]

    if not duplicate_df.empty:

        grouped = duplicate_df.groupby(
            list(df.columns),
            dropna=False,
            sort=False
        )

        group_number = 1

        for _, group in grouped:

            duplicate_rows = []

            for index, row in group.iterrows():

                duplicate_rows.append(
                    int(index)
                )

            for index, row in group.iterrows():

                records.append({

                    "row": int(index),

                    "duplicate_group":
                        int(group_number),

                    "duplicate_rows":
                        duplicate_rows,

                    "duplicate_count":
                        int(len(duplicate_rows)),

                    "values":
                        row_to_dict(row),

                    "issue_type":
                        "duplicates"

                })

            group_number += 1

    # -------------------------------------------------------
    # Phase 5: rows that aren't duplicated *within this file* but
    # match a row already submitted in an earlier file for this
    # branch. Folded into the same "duplicates" issue type rather
    # than a new category — it's the same concept (this exact record
    # already exists), just detected across files instead of within
    # one, and it keeps every downstream consumer (issue counts,
    # dashboard, live recompute) that assumes exactly five fixed
    # categories from needing to change.
    # -------------------------------------------------------

    if cross_file_matches:

        already_flagged_rows = {
            record["row"] for record in records
        }

        for row_index, match_info in cross_file_matches.items():

            if row_index in already_flagged_rows:
                continue

            records.append({

                "row": row_index,

                "duplicate_group": None,

                "duplicate_rows": [],

                "duplicate_count": 1,

                "cross_file_duplicate": True,

                "first_seen_dataset_id":
                    match_info["first_seen_dataset_id"],

                "first_seen_at":
                    match_info["first_seen_at"],

                "values":
                    row_to_dict(df.loc[row_index]),

                "issue_type":
                    "duplicates"

            })

    return records


# =========================================================
# BUILD WRONG TYPE RECORDS
# =========================================================

def build_wrong_type_records(
    df,
    validation
):

    records = []

    wrong_types = (
        validation
        .get(
            "wrong_types",
            {}
        )
    )

    backend_records = (
        wrong_types
        .get(
            "wrong_type_records",
            []
        )
    )

    for record in backend_records:

        row_index = record.get(
            "row"
        )

        column = record.get(
            "column"
        )

        if (
            row_index is None
            or column is None
        ):
            continue

        try:

            row_index = int(
                row_index
            )

        except Exception:

            continue

        if row_index not in df.index:

            continue

        row = df.loc[
            row_index
        ]

        records.append({

            "row": row_index,

            "column": str(
                column
            ),

            "actual_value":
                clean_for_json(
                    row[column]
                )
                if column in df.columns
                else record.get(
                    "actual_value"
                ),

            "expected_type":
                record.get(
                    "expected_type"
                ),

            "actual_type":
                record.get(
                    "actual_type"
                ),

            "values":
                row_to_dict(row),

            "issue_type":
                "wrong_data_types"

        })

    return records


# =========================================================
# BUILD OUT OF RANGE RECORDS
# =========================================================

def build_out_of_range_records(
    df,
    validation
):

    records = []

    out_of_range = (
        validation
        .get(
            "out_of_range",
            {}
        )
    )

    backend_records = (
        out_of_range
        .get(
            "out_of_range_records",
            []
        )
    )

    for record in backend_records:

        row_index = record.get(
            "row"
        )

        column = record.get(
            "column"
        )

        if (
            row_index is None
            or column is None
        ):
            continue

        try:

            row_index = int(
                row_index
            )

        except Exception:

            continue

        if row_index not in df.index:

            continue

        row = df.loc[
            row_index
        ]

        records.append({

            "row": row_index,

            "column": str(
                column
            ),

            "value":
                clean_for_json(
                    row[column]
                )
                if column in df.columns
                else record.get(
                    "value"
                ),

            "minimum":
                clean_for_json(
                    record.get(
                        "minimum"
                    )
                ),

            "maximum":
                clean_for_json(
                    record.get(
                        "maximum"
                    )
                ),

            "values":
                row_to_dict(row),

            "issue_type":
                "out_of_range"

        })

    return records


# =========================================================
# BUILD OUTLIER RECORDS
# =========================================================

def build_outlier_records(
    df,
    outliers
):

    records = []

    backend_records = (
        outliers.get(
            "outlier_records",
            []
        )
    )

    for record in backend_records:

        row_index = record.get(
            "row"
        )

        column = record.get(
            "column"
        )

        if row_index is None:

            continue

        try:

            row_index = int(
                row_index
            )

        except Exception:

            continue

        if row_index not in df.index:

            continue

        row = df.loc[
            row_index
        ]

        records.append({

            "row": row_index,

            "column":
                str(column)
                if column is not None
                else None,

            "value":
                clean_for_json(
                    row[column]
                )
                if (
                    column is not None
                    and column in df.columns
                )
                else record.get(
                    "value"
                ),

            "lower_bound":
                clean_for_json(
                    record.get(
                        "lower_bound"
                    )
                ),

            "upper_bound":
                clean_for_json(
                    record.get(
                        "upper_bound"
                    )
                ),

            "z_score":
                clean_for_json(
                    record.get(
                        "z_score"
                    )
                ),

            "values":
                row_to_dict(row),

            "issue_type":
                "statistical_outliers"

        })

    return records


# =========================================================
# QUALITY SCORE SNAPSHOT (reusable — see run_analysis()'s inline
# "QUALITY SCORE" section for the original three-pillar formula this
# mirrors, and run_cleaning() for where this gets its second use:
# scoring the *cleaned* data the same way, so "before vs after" is a
# real persisted comparison instead of an assumption)
# =========================================================

def _quality_score_snapshot(
    df: pd.DataFrame, rules
) -> Dict[str, Any]:
    """
    completeness / validity / uniqueness, averaged, computed fresh
    against whatever dataframe is passed in. run_analysis() only ever
    needed this once (the raw upload) so it stayed inline there;
    run_cleaning() needs the exact same formula applied to the
    cleaned output, hence pulling it out here rather than duplicating
    it a second time.
    """

    total_rows = int(len(df))
    total_columns = int(len(df.columns))
    total_cells = total_rows * total_columns

    missing_cells = int(df.isna().sum().sum()) if total_cells else 0

    try:
        validation = validate_dataset(df, rules)

        wrong_type_count = int(
            validation.get("wrong_types", {})
            .get("total_wrong_types", 0)
        )
        out_of_range_count = int(
            validation.get("out_of_range", {})
            .get("total_out_of_range", 0)
        )
    except Exception as exc:

        print("QUALITY SCORE SNAPSHOT VALIDATION WARNING:", repr(exc))

        wrong_type_count = 0
        out_of_range_count = 0

    invalid_cells = wrong_type_count + out_of_range_count

    duplicate_count = (
        int(df.duplicated(keep=False).sum()) if total_rows else 0
    )

    if total_cells > 0:
        completeness = max(0, 100 * (1 - missing_cells / total_cells))
        validity = max(0, 100 * (1 - invalid_cells / total_cells))
    else:
        completeness = 100
        validity = 100

    if total_rows > 0:
        uniqueness = max(0, 100 * (1 - duplicate_count / total_rows))
    else:
        uniqueness = 100

    score = round((completeness + validity + uniqueness) / 3, 2)

    return {
        "quality_score": score,
        "quality_breakdown": {
            "completeness": round(completeness, 2),
            "validity": round(validity, 2),
            "uniqueness": round(uniqueness, 2),
        },
    }


# =========================================================
# ANALYZE DATASET
# =========================================================

def run_analysis(dataset_id: str, db: Session) -> dict:
    """
    DETECTION ONLY — profiling, rule resolution, cross-file duplicate
    matching, validation, outlier detection, and DB persistence of
    what was found. Nothing gets fixed or written to a clean file
    here; that's run_cleaning() below, a deliberately separate step
    an admin runs from the Preprocessing screen only after seeing
    what analysis actually found. As one plain function, this can be
    called two ways: synchronously from POST /analysis/{id} (for
    callers that just want to wait), and from a background task
    kicked off by POST /analysis/{id}/start (Phase 7), which returns
    immediately and lets the caller poll GET /analysis/jobs/{job_id}
    instead. Both paths produce the exact same result shape.
    """

    # =====================================================
    # FIND DATASET
    # =====================================================

    file_path = find_dataset(
        dataset_id
    )

    if file_path is None:

        raise HTTPException(
            status_code=404,
            detail="Dataset not found"
        )

    # =====================================================
    # READ CSV
    # =====================================================

    try:

        df = pd.read_csv(
            file_path
        )

    except Exception as exc:

        raise HTTPException(
            status_code=400,
            detail=(
                "Unable to read CSV: "
                f"{str(exc)}"
            )
        )

    # =====================================================
    # EMPTY DATASET
    # =====================================================

    if df.empty:

        raise HTTPException(
            status_code=400,
            detail="The uploaded CSV is empty."
        )

    # =====================================================
    # PROFILE
    # =====================================================

    try:

        profile = profile_dataset(
            df
        )

    except Exception as exc:

        raise HTTPException(
            status_code=500,
            detail=(
                "Dataset profiling failed: "
                f"{str(exc)}"
            )
        )

    # =====================================================
    # VALIDATION RULES (Phase 4)
    #
    # A branch-specific or global ValidationRule can override the
    # keyword-based defaults below for named columns. Resolved from
    # whichever branch this dataset was uploaded under (Phase 3) —
    # a dataset uploaded before branches existed, or with no branch
    # selected, simply gets the global rules (if any) and otherwise
    # behaves exactly as it always did.
    # =====================================================

    existing_dataset = (
        db.query(Dataset)
        .filter(Dataset.dataset_id == str(dataset_id))
        .first()
    )

    branch_id = (
        existing_dataset.branch_id
        if existing_dataset
        else None
    )

    try:

        rules = get_effective_rules(
            db, branch_id
        )

    except Exception as exc:

        print(
            "RULES RESOLUTION WARNING:",
            repr(exc)
        )

        rules = None

    # =====================================================
    # CROSS-FILE / CROSS-DAY DUPLICATES (Phase 5)
    #
    # Checked against fingerprints from earlier uploads for this
    # same branch, before this file's own rows are stored — a row
    # never matches itself.
    # =====================================================

    try:

        # Computed once here and reused down in the persistence step
        # below (store_fingerprints) — hashing every row is real,
        # unavoidable per-row work, so doing it twice for the same
        # dataframe in the same request was pure waste.
        row_fingerprints = compute_row_fingerprints(df)

        cross_file_matches = (
            find_cross_file_duplicates(
                db, row_fingerprints, branch_id
            )
        )

    except Exception as exc:

        print(
            "CROSS-FILE DUPLICATE CHECK WARNING:",
            repr(exc)
        )

        row_fingerprints = {}
        cross_file_matches = {}

    # =====================================================
    # VALIDATION
    # =====================================================

    try:

        validation = validate_dataset(
            df, rules
        )

    except Exception as exc:

        raise HTTPException(
            status_code=500,
            detail=(
                "Dataset validation failed: "
                f"{str(exc)}"
            )
        )

    # =====================================================
    # OUTLIERS
    # =====================================================

    try:

        outliers = detect_outliers(
            df, rules
        )

    except Exception as exc:

        raise HTTPException(
            status_code=500,
            detail=(
                "Outlier detection failed: "
                f"{str(exc)}"
            )
        )

    # =====================================================
    # ROW LEVEL RECORDS
    # =====================================================

    missing_records = (
        build_missing_records(
            df
        )
    )

    duplicate_records = (
        build_duplicate_records(
            df,
            cross_file_matches,
        )
    )

    wrong_type_records = (
        build_wrong_type_records(
            df,
            validation
        )
    )

    out_of_range_records = (
        build_out_of_range_records(
            df,
            validation
        )
    )

    outlier_records = (
        build_outlier_records(
            df,
            outliers
        )
    )

    # =====================================================
    # DATA ANOMALIES — see auto_cleaner.py's module docstring and
    # compute_anomaly_rows() for the full rule (3+ simultaneous issue
    # types on one row; statistical outliers excluded from the
    # count). Computed here too, at detection time — not just when
    # cleaning actually runs — so the Preprocessing screen can show
    # this count before an admin even clicks Apply.
    # =====================================================

    anomaly_rows = compute_anomaly_rows(
        missing_records, duplicate_records, wrong_type_records,
        out_of_range_records,
    )

    anomaly_records = [
        {
            "row": int(row),
            # NOT "columns" -- the frontend treats a record's
            # "columns" as real dataframe column names to look up in
            # "values" (see IssueDetails.jsx's describeOriginalValue);
            # these are issue-category labels, a different thing
            # entirely, so a distinct key avoids that collision.
            "issue_types": sorted(issue_types),
            "values": row_to_dict(df.loc[row]) if row in df.index else {},
            "issue_type": "data_anomalies",
            # Not mutated by auto_clean_dataset() the way the other
            # categories' own records are (it recomputes anomaly rows
            # from those lists directly, never touches this one) --
            # set directly here so "View Details" shows something
            # meaningful even before cleaning has ever run.
            "action": "flagged",
            "cleaned_value": None,
            "reason": (
                f"{len(issue_types)} simultaneous issues "
                f"({', '.join(sorted(ANOMALY_ISSUE_LABELS.get(t, t) for t in issue_types))}) "
                "— needs manual review"
            ),
        }
        for row, issue_types in sorted(anomaly_rows.items())
    ]

    # =====================================================
    # AFFECTED ROWS
    # =====================================================

    affected_rows = set()

    # Missing
    for record in missing_records:

        affected_rows.add(
            int(record["row"])
        )

    # Duplicates
    for record in duplicate_records:

        affected_rows.add(
            int(record["row"])
        )

    # Wrong types
    for record in wrong_type_records:

        affected_rows.add(
            int(record["row"])
        )

    # Out of range
    for record in out_of_range_records:

        affected_rows.add(
            int(record["row"])
        )

    # Outliers
    for record in outlier_records:

        affected_rows.add(
            int(record["row"])
        )

    # =====================================================
    # IMPORTANT:
    # CREATE A JSON-SAFE LIST ONCE
    # =====================================================

    affected_row_indices = [
        int(index)
        for index in sorted(
            affected_rows
        )
    ]

    # =====================================================
    # TOTAL ROWS
    # =====================================================

    total_rows = int(
        profile.get(
            "rows",
            len(df)
        )
    )

    affected_count = len(
        affected_row_indices
    )

    # =====================================================
    # ISSUE COUNTS
    # =====================================================

    missing_count = int(
        profile.get(
            "total_missing",
            len(missing_records)
        )
    )

    # NOTE: previously read from profile.get("duplicate_rows") — the
    # profiler's own independent count, which only ever covered
    # in-file duplicates and (being computed the same way) always
    # equalled len(duplicate_records) anyway. Reading it directly
    # from duplicate_records now keeps that exact behavior AND
    # correctly includes Phase 5's cross-file matches, which the
    # profiler has no way to know about.
    duplicate_count = len(
        duplicate_records
    )

    wrong_type_count = int(
        validation
        .get(
            "wrong_types",
            {}
        )
        .get(
            "total_wrong_types",
            len(wrong_type_records)
        )
    )

    out_of_range_count = int(
        validation
        .get(
            "out_of_range",
            {}
        )
        .get(
            "total_out_of_range",
            len(out_of_range_records)
        )
    )

    outlier_count = int(
        outliers.get(
            "total_outliers",
            len(outlier_records)
        )
    )

    # =====================================================
    # QUALITY SCORE
    #
    # A single "% of rows untouched" number used to be the whole
    # formula — cheap, but blind to how many columns a dataset has
    # and to how many separate things are wrong with one row. Two
    # datasets with the same affected-row count could earn the same
    # score even though one has a single stray missing value per row
    # and the other has five different defects per row.
    #
    # Replaced with a three-pillar score, averaged evenly:
    #
    #   completeness  % of all cells (rows x columns) that aren't
    #                 missing — counts every missing cell, not just
    #                 every affected row
    #   validity      % of all cells that aren't a wrong type or
    #                 out-of-range — same cell-weighted counting
    #   uniqueness    % of rows that aren't a duplicate
    #
    # Statistical outliers are deliberately left out of the score
    # entirely — auto_cleaner.py already treats them as "flagged, not
    # necessarily wrong" (often real, unusual-but-valid data), so
    # penalizing the headline score for them would contradict that
    # same judgment call made everywhere else in this system.
    # =====================================================

    total_columns_count = int(len(df.columns))
    total_cells = total_rows * total_columns_count

    missing_cells = sum(
        len(record.get("columns", []))
        for record in missing_records
    )

    invalid_cells = wrong_type_count + out_of_range_count

    if total_cells > 0:
        completeness = max(
            0, 100 * (1 - missing_cells / total_cells)
        )
        validity = max(
            0, 100 * (1 - invalid_cells / total_cells)
        )
    else:
        completeness = 100
        validity = 100

    if total_rows > 0:
        uniqueness = max(
            0, 100 * (1 - duplicate_count / total_rows)
        )
    else:
        uniqueness = 100

    quality_score = round(
        (completeness + validity + uniqueness) / 3, 2
    )

    quality_breakdown = {
        "completeness": round(completeness, 2),
        "validity": round(validity, 2),
        "uniqueness": round(uniqueness, 2),
    }

    # =====================================================
    # ISSUE DISTRIBUTION
    # =====================================================

    issue_distribution = [

        {
            "name":
                "Missing Values",

            "count":
                missing_count
        },

        {
            "name":
                "Wrong Data Types",

            "count":
                wrong_type_count
        },

        {
            "name":
                "Duplicates",

            "count":
                duplicate_count
        },

        {
            "name":
                "Out of Range",

            "count":
                out_of_range_count
        },

        {
            "name":
                "Statistical Outliers",

            "count":
                outlier_count
        },

        {
            "name":
                "Data Anomalies",

            "count":
                len(anomaly_records)
        }

    ]

    # =====================================================
    # COLUMN QUALITY
    # =====================================================

    column_quality = []

    for column in df.columns:

        column_affected_rows = set()

        # -------------------------------------------------
        # Missing
        # -------------------------------------------------

        for record in missing_records:

            if (
                str(column)
                in record.get(
                    "columns",
                    []
                )
            ):

                column_affected_rows.add(
                    int(record["row"])
                )

        # -------------------------------------------------
        # Wrong type
        # -------------------------------------------------

        for record in wrong_type_records:

            if (
                record.get(
                    "column"
                )
                == str(column)
            ):

                column_affected_rows.add(
                    int(record["row"])
                )

        # -------------------------------------------------
        # Out of range
        # -------------------------------------------------

        for record in out_of_range_records:

            if (
                record.get(
                    "column"
                )
                == str(column)
            ):

                column_affected_rows.add(
                    int(record["row"])
                )

        # -------------------------------------------------
        # Outlier
        # -------------------------------------------------

        for record in outlier_records:

            if (
                record.get(
                    "column"
                )
                == str(column)
            ):

                column_affected_rows.add(
                    int(record["row"])
                )

        # -------------------------------------------------
        # Duplicates deliberately excluded here — a duplicate is a
        # row-identity issue, not a defect in any one column's own
        # data. Counting it against every column equally used to mean
        # a single duplicate row could crater every column's score at
        # once, even columns whose actual values were perfectly fine.
        # -------------------------------------------------

        # -------------------------------------------------
        # Score
        # -------------------------------------------------

        if total_rows > 0:

            score = (
                1
                -
                (
                    len(
                        column_affected_rows
                    )
                    /
                    total_rows
                )
            ) * 100

        else:

            score = 0

        column_quality.append({

            "column":
                str(column),

            "score":
                round(
                    max(
                        0,
                        float(score)
                    ),
                    2
                )

        })

    # =====================================================
    # DETAILS
    # =====================================================

    details = {

        # -------------------------------------------------
        # MISSING VALUES
        # -------------------------------------------------

        "missing": {

            "count":
                missing_count,

            "records":
                missing_records,

            "rows":
                sorted(
                    list(
                        {
                            int(
                                r["row"]
                            )
                            for r
                            in missing_records
                        }
                    )
                ),

            "description":
                "Rows containing missing/null values."

        },

        # -------------------------------------------------
        # DUPLICATES
        # -------------------------------------------------

        "duplicates": {

            "count":
                duplicate_count,

            "records":
                duplicate_records,

            "rows":
                sorted(
                    list(
                        {
                            int(
                                r["row"]
                            )
                            for r
                            in duplicate_records
                        }
                    )
                ),

            "description":
                (
                    "Exact duplicate rows — both within this file "
                    "and matching a row already submitted in an "
                    f"earlier file for this branch in the last "
                    f"{ROLLING_WINDOW_DAYS} days."
                )

        },

        # -------------------------------------------------
        # WRONG DATA TYPES
        # -------------------------------------------------

        "wrong_types": {

            "count":
                wrong_type_count,

            "records":
                wrong_type_records,

            "rows":
                sorted(
                    list(
                        {
                            int(
                                r["row"]
                            )
                            for r
                            in wrong_type_records
                        }
                    )
                ),

            "description":
                (
                    "Rows containing values whose "
                    "data type does not match "
                    "the expected type."
                ),

            "summary":
                validation.get(
                    "wrong_types",
                    {}
                )

        },

        # -------------------------------------------------
        # OUT OF RANGE
        # -------------------------------------------------

        "out_of_range": {

            "count":
                out_of_range_count,

            "records":
                out_of_range_records,

            "rows":
                sorted(
                    list(
                        {
                            int(
                                r["row"]
                            )
                            for r
                            in out_of_range_records
                        }
                    )
                ),

            "description":
                (
                    "Rows containing values "
                    "outside the configured "
                    "valid range."
                ),

            "summary":
                validation.get(
                    "out_of_range",
                    {}
                )

        },

        # -------------------------------------------------
        # STATISTICAL OUTLIERS
        # -------------------------------------------------

        "outliers": {

            "count":
                outlier_count,

            "records":
                outlier_records,

            "rows":
                sorted(
                    list(
                        {
                            int(
                                r["row"]
                            )
                            for r
                            in outlier_records
                        }
                    )
                ),

            "description":
                (
                    "Rows containing statistically "
                    "unusual numeric values."
                ),

            "summary":
                outliers

        },

        # -------------------------------------------------
        # DATA ANOMALIES — rows too broken in too many
        # simultaneous ways to trust an automatic fix on. See
        # compute_anomaly_rows() in auto_cleaner.py.
        # -------------------------------------------------

        "anomalies": {

            "count":
                len(anomaly_records),

            "records":
                anomaly_records,

            "rows":
                sorted(r["row"] for r in anomaly_records),

            "description":
                (
                    "Rows with 3 or more simultaneous issues at "
                    "once — always flagged for manual review, "
                    "never automatically fixed."
                )

        }

    }

    # =====================================================
    # RESULT
    # =====================================================

    result = {

        "success":
            True,

        "dataset": {

            "dataset_id":
                str(
                    dataset_id
                ),

            "filename":
                file_path.name.replace(
                    f"{dataset_id}_",
                    "",
                    1
                )

        },

        # =================================================
        # SUMMARY
        # =================================================

        "summary": {

            "rows":
                int(
                    profile.get(
                        "rows",
                        len(df)
                    )
                ),

            "columns":
                int(
                    profile.get(
                        "columns",
                        len(df.columns)
                    )
                ),

            "numeric_columns":
                int(
                    profile.get(
                        "numeric_columns",
                        0
                    )
                ),

            "text_columns":
                int(
                    profile.get(
                        "text_columns",
                        0
                    )
                ),

            "affected_rows":
                int(
                    affected_count
                ),

            # IMPORTANT:
            # Actual row indices for quarantine
            "affected_row_indices":
                affected_row_indices,

            "quality_score":
                float(
                    quality_score
                ),

            "quality_breakdown":
                quality_breakdown

        },

        # =================================================
        # ISSUE COUNTS
        # =================================================

        "issues": {

            "missing_values":
                missing_count,

            "wrong_data_types":
                wrong_type_count,

            "duplicates":
                duplicate_count,

            "out_of_range":
                out_of_range_count,

            "outliers":
                outlier_count,

            "data_anomalies":
                len(anomaly_records)

        },

        # =================================================
        # ISSUE DISTRIBUTION
        # =================================================

        "issue_distribution":
            issue_distribution,

        # =================================================
        # COLUMN QUALITY
        # =================================================

        "column_quality":
            column_quality,

        # =================================================
        # ROW LEVEL DETAILS
        # =================================================

        "details":
            details,

        # =================================================
        # QUARANTINE ROW INDICES
        #
        # This is the important new field.
        # Frontend can directly use:
        #
        # analysis.affected_row_indices
        #
        # =================================================

        "affected_row_indices":
            affected_row_indices

    }

    # =====================================================
    # PERSIST (Phase 1 — database layer)
    #
    # Additive only: the CSV-based response above is already fully
    # built and correct by this point. A failure here is logged, not
    # raised — the existing analyze flow must keep working even if the
    # database is unavailable for some reason. record_dataset_analysis()
    # sets dataset.status = "analyzed" — that's the correct terminal
    # state for this phase; run_cleaning() below is what moves it to
    # "resolved", once an admin has actually chosen how to clean it.
    # =====================================================

    try:

        persisted_dataset = record_dataset_analysis(
            db=db,
            dataset_id=str(dataset_id),
            # The stripped display name (matches record_dataset_upload
            # and the JSON response's own "dataset.filename" below) —
            # file_path.name still carries the "<uuid>_" storage
            # prefix, which must never leak into what a user sees.
            filename=file_path.name.replace(f"{dataset_id}_", "", 1),
            source_row_count=total_rows,
            total_columns=int(len(df.columns)),
            quality_score=float(quality_score),
            issue_records_by_type={
                "missing_values": missing_records,
                "wrong_data_types": wrong_type_records,
                "duplicates": duplicate_records,
                "out_of_range": out_of_range_records,
                "statistical_outliers": outlier_records,
                "data_anomalies": anomaly_records,
            },
        )

        # Phase 5: remember this file's rows so a *future* upload
        # can be checked against them. Done here — once, at detection
        # time — and never again for this same dataset_id, so
        # run_cleaning() re-deriving the same records later never
        # risks storing (or matching against) the same fingerprints
        # twice.
        store_fingerprints(
            db=db,
            dataset_row_id=persisted_dataset.id,
            branch_id=branch_id,
            row_fingerprints=row_fingerprints,
        )

    except Exception as exc:

        print(
            "DATASET PERSIST WARNING:",
            repr(exc)
        )

    # =====================================================
    # FINAL JSON CONVERSION
    # =====================================================

    return clean_for_json(
        result
    )


# =========================================================
# CLEAN DATASET (the Preprocessing screen's "Apply" step)
# =========================================================

def run_cleaning(
    dataset_id: str,
    db: Session,
    preprocessing_options: Optional[Dict[str, Any]] = None,
) -> dict:
    """
    CLEANING ONLY — reloads the issues run_analysis() already
    detected and persisted for this dataset (never re-runs detection
    itself, so this can never accidentally see a different set of
    issues than the ones an admin actually looked at on the Dashboard
    before configuring Preprocessing) and the original uploaded CSV,
    applies whatever the screen's options ask for via
    auto_clean_dataset(), and writes two files: the clean dataset
    Downloads always offers, and — only when at least one record was
    genuinely unfixable, never just admin-dropped by choice — an
    error report Downloads offers alongside it.

    Returns just what changes as a result of cleaning — clean_file,
    error_file (None when nothing was unfixable), clean_rows, the
    dropped rows, the preprocessing summary, and every record's
    action/cleaned_value under "details" — the caller already has
    everything else (summary, issue counts, issue_distribution,
    column_quality) from the earlier detection call and merges this
    in alongside it.
    """

    dataset = (
        db.query(Dataset)
        .filter(Dataset.dataset_id == str(dataset_id))
        .first()
    )

    if dataset is None or dataset.status == "uploaded":
        raise HTTPException(
            status_code=400,
            detail="This dataset must be analyzed before it can be "
            "cleaned.",
        )

    file_path = find_dataset(dataset_id)

    if file_path is None:
        raise HTTPException(
            status_code=404,
            detail="The uploaded file for this dataset is missing.",
        )

    try:
        df = pd.read_csv(file_path)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Unable to read CSV: {exc}",
        )

    # -----------------------------------------------------
    # Reload exactly what analysis already detected and persisted.
    # -----------------------------------------------------

    buckets: Dict[str, list] = {
        "missing_values": [],
        "duplicates": [],
        "wrong_data_types": [],
        "out_of_range": [],
        "statistical_outliers": [],
        "data_anomalies": [],
    }

    for issue in (
        db.query(QualityIssue)
        .filter(QualityIssue.dataset_id == dataset.id)
        .all()
    ):

        bucket = buckets.get(issue.issue_type)

        if bucket is None:
            continue

        try:
            record = (
                json.loads(issue.detail_json)
                if issue.detail_json
                else {}
            )
        except (TypeError, ValueError):
            record = {}

        bucket.append(record)

    try:
        rules = get_effective_rules(db, dataset.branch_id)
    except Exception as exc:

        print("RULES RESOLUTION WARNING (clean):", repr(exc))

        rules = None

    clean_options = (
        PreprocessingOptions.from_request(preprocessing_options)
        if preprocessing_options is not None
        else PreprocessingOptions.default()
    )

    cleaned_df, dropped_row_indices, preprocessing_summary = (
        auto_clean_dataset(
            df,
            buckets["missing_values"],
            buckets["duplicates"],
            buckets["wrong_data_types"],
            buckets["out_of_range"],
            buckets["statistical_outliers"],
            rules,
            clean_options,
        )
    )

    clean_stem = file_path.stem
    clean_path = CLEAN_DIR / f"{clean_stem}_clean.csv"

    try:
        cleaned_df.to_csv(clean_path, index=False)
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Unable to write the cleaned dataset: {exc}",
        )

    # -----------------------------------------------------
    # "AFTER CLEANING" QUALITY SCORE — scored on exactly the same
    # columns the original upload had (auto_clean_dataset() adds a
    # "Flagged" column of its own; scoring that too would make
    # "before vs after" an apples-to-oranges comparison, not a fair
    # one).
    # -----------------------------------------------------

    try:
        scoring_df = cleaned_df[
            [c for c in cleaned_df.columns if c in df.columns]
        ]
        cleaned_score_snapshot = _quality_score_snapshot(
            scoring_df, rules
        )
    except Exception as exc:

        print("CLEANED QUALITY SCORE WARNING:", repr(exc))

        cleaned_score_snapshot = {
            "quality_score": None,
            "quality_breakdown": None,
        }

    # -----------------------------------------------------
    # ERROR REPORT — only the rows an active fix genuinely couldn't
    # resolve (auto_cleaner.py's "unfixable" records), never the full
    # set of detected issues; a row admin-dropped by an explicit
    # strategy choice never shows up here. No file at all — and
    # error_file stays None — when nothing qualifies.
    # -----------------------------------------------------

    error_records = preprocessing_summary.pop("error_records", [])
    error_reasons_by_row: Dict[int, list] = {}

    # Same display names issue_distribution above already uses, so
    # the Dashboard's "Unresolved Issues" breakdown reads as the same
    # categories everywhere else in the app, not a second vocabulary.
    ISSUE_TYPE_LABELS = {
        "missing_values": "Missing Values",
        "wrong_data_types": "Wrong Data Types",
        "duplicates": "Duplicates",
        "out_of_range": "Out of Range",
        "statistical_outliers": "Statistical Outliers",
    }

    error_breakdown: Dict[str, int] = {}

    for record in error_records:
        row = record.get("row")

        if row is None:
            continue

        reason = record.get("drop_reason") or (
            f"{record.get('issue_type', 'issue')} could not be fixed"
        )
        error_reasons_by_row.setdefault(int(row), []).append(reason)

        label = ISSUE_TYPE_LABELS.get(
            record.get("issue_type"), "Other"
        )
        error_breakdown[label] = error_breakdown.get(label, 0) + 1

    error_file = None

    if error_reasons_by_row:
        error_rows = sorted(
            row for row in error_reasons_by_row if row in df.index
        )
        error_df = df.loc[error_rows].copy()
        error_df.insert(
            0,
            "_error_reason",
            [
                "; ".join(error_reasons_by_row[row])
                for row in error_rows
            ],
        )

        error_path = ERROR_DIR / f"{clean_stem}_errors.csv"

        try:
            error_df.to_csv(error_path, index=False)
            error_file = f"repaired/errors/{error_path.name}"
        except Exception as exc:
            print("ERROR REPORT WRITE WARNING:", repr(exc))

    result = {
        "success": True,
        "dataset": {
            "dataset_id": str(dataset_id),
            "filename": file_path.name.replace(
                f"{dataset_id}_", "", 1
            ),
        },
        "clean_rows": int(len(cleaned_df)),
        "dropped_row_count": len(dropped_row_indices),
        "dropped_row_indices": dropped_row_indices,
        "clean_file": f"repaired/clean/{clean_path.name}",
        "error_file": error_file,
        "error_row_count": len(error_reasons_by_row),
        "error_breakdown": error_breakdown,
        "quality_score": dataset.quality_score,
        "cleaned_quality_score": cleaned_score_snapshot["quality_score"],
        "cleaned_quality_breakdown": cleaned_score_snapshot[
            "quality_breakdown"
        ],
        "preprocessing": preprocessing_summary,
        "details": {
            "missing": {"records": buckets["missing_values"]},
            "duplicates": {"records": buckets["duplicates"]},
            "wrong_types": {"records": buckets["wrong_data_types"]},
            "out_of_range": {"records": buckets["out_of_range"]},
            "outliers": {"records": buckets["statistical_outliers"]},
            "anomalies": {"records": buckets["data_anomalies"]},
        },
    }

    dataset.status = "resolved"
    dataset.cleaned_quality_score = cleaned_score_snapshot["quality_score"]
    dataset.unresolved_row_count = len(error_reasons_by_row)
    db.commit()

    return clean_for_json(result)


# =========================================================
# SYNCHRONOUS ENDPOINT (unchanged behavior)
# =========================================================

@router.post("/{dataset_id}")
def analyze_dataset(
    dataset_id: str,
    db: Session = Depends(get_db),
    # Phase 8b — a branch account can upload, but only an admin
    # decides when a dataset actually gets analyzed and becomes
    # visible to the branch it belongs to. See start_analysis_job()
    # below for the pipeline the UI actually drives this through.
    _: User = Depends(require_roles("admin")),
):
    """
    Detection only — see run_analysis(). Cleaning is a deliberately
    separate step; see /{dataset_id}/clean below.
    """

    return run_analysis(dataset_id, db)


# =========================================================
# BACKGROUND JOB (Phase 7 — background job processing)
# =========================================================

def _run_analysis_job(job_id: int, dataset_id: str) -> None:
    """
    Runs on FastAPI's background-task thread, after the response to
    POST /analysis/{id}/start has already gone out — its own DB
    session, independent of the request that kicked it off, exactly
    like scheduler.py's ingestion jobs.
    """

    db = SessionLocal()

    job = (
        db.query(AnalysisJob)
        .filter(AnalysisJob.id == job_id)
        .first()
    )

    if job is None:
        db.close()
        return

    job.status = "running"
    db.commit()

    try:
        result = run_analysis(dataset_id, db)

        job.status = "completed"
        job.result_json = json.dumps(result, default=str)

    except HTTPException as exc:

        job.status = "failed"
        job.error = str(exc.detail)

    except Exception as exc:

        job.status = "failed"
        job.error = str(exc)

    finally:

        job.completed_at = utcnow()
        db.commit()
        db.close()


@router.post("/{dataset_id}/start")
def start_analysis_job(
    dataset_id: str,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    # Admin-only (Phase 8b) — see analyze_dataset() above.
    current_user: User = Depends(require_roles("admin")),
) -> dict:
    """
    Kicks off run_analysis() (detection only) in the background, and
    returns immediately with a job id to poll instead of making the
    caller wait on the full request. Existence of the dataset file
    itself is checked up front so an obviously bad dataset_id 404s
    right away rather than after a round trip through the job system.
    """

    if find_dataset(dataset_id) is None:
        raise HTTPException(
            status_code=404,
            detail="Dataset not found",
        )

    job = AnalysisJob(
        dataset_id=str(dataset_id),
        requested_by=current_user.email,
        status="pending",
    )

    db.add(job)
    db.commit()
    db.refresh(job)

    background_tasks.add_task(
        _run_analysis_job, job.id, str(dataset_id)
    )

    return {
        "success": True,
        "job_id": job.id,
        "status": job.status,
    }


# =========================================================
# CLEAN DATASET (the Preprocessing screen's "Apply" step)
# =========================================================

@router.post("/{dataset_id}/clean")
def clean_dataset(
    dataset_id: str,
    options: Optional[Dict[str, Any]] = Body(default=None),
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
):
    """
    Synchronous cleaning — see run_cleaning(). `options` is whatever
    the Preprocessing screen collected; omitted entirely (no request
    body — the scheduler's automated ingestion, direct API use), it
    falls back to the historical fill/dedup auto-clean behavior. See
    PreprocessingOptions.default().
    """

    return run_cleaning(dataset_id, db, options)


def _run_cleaning_job(
    job_id: int,
    dataset_id: str,
    options: Optional[Dict[str, Any]] = None,
) -> None:
    """
    Background counterpart to _run_analysis_job() — same pattern,
    just calling run_cleaning() instead.
    """

    db = SessionLocal()

    job = (
        db.query(AnalysisJob)
        .filter(AnalysisJob.id == job_id)
        .first()
    )

    if job is None:
        db.close()
        return

    job.status = "running"
    db.commit()

    try:
        result = run_cleaning(dataset_id, db, options)

        job.status = "completed"
        job.result_json = json.dumps(result, default=str)

    except HTTPException as exc:

        job.status = "failed"
        job.error = str(exc.detail)

    except Exception as exc:

        job.status = "failed"
        job.error = str(exc)

    finally:

        job.completed_at = utcnow()
        db.commit()
        db.close()


@router.post("/{dataset_id}/clean/start")
def start_cleaning_job(
    dataset_id: str,
    background_tasks: BackgroundTasks,
    options: Optional[Dict[str, Any]] = Body(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin")),
) -> dict:
    """
    Kicks off run_cleaning() in the background — what the
    Preprocessing screen's "Apply" button actually calls. The
    dataset must already have been analyzed (POST /{id}/start), or
    this 400s immediately rather than after a round trip through the
    job system.
    """

    dataset = (
        db.query(Dataset)
        .filter(Dataset.dataset_id == str(dataset_id))
        .first()
    )

    if dataset is None or dataset.status == "uploaded":
        raise HTTPException(
            status_code=400,
            detail="This dataset must be analyzed before it can be "
            "cleaned.",
        )

    job = AnalysisJob(
        dataset_id=str(dataset_id),
        requested_by=current_user.email,
        status="pending",
    )

    db.add(job)
    db.commit()
    db.refresh(job)

    background_tasks.add_task(
        _run_cleaning_job, job.id, str(dataset_id), options
    )

    return {
        "success": True,
        "job_id": job.id,
        "status": job.status,
    }


@router.get("/{dataset_id}/preview")
def preview_dataset(
    dataset_id: str,
    _: User = Depends(require_roles("admin")),
) -> dict:
    """
    What the Preprocessing screen loads before an admin picks any
    options at all — the dataset's real column names and its in-file
    exact-duplicate count, read directly off the uploaded CSV. No
    detection or cleaning runs yet; this only exists so the screen
    can show real numbers (e.g. "Duplicates (108)") instead of
    guessing before Apply is ever clicked.
    """

    file_path = find_dataset(dataset_id)

    if file_path is None:
        raise HTTPException(
            status_code=404,
            detail="Dataset not found",
        )

    try:
        df = pd.read_csv(file_path)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Unable to read CSV: {exc}",
        )

    duplicate_count = int(df.duplicated(keep=False).sum())

    return {
        "success": True,
        "dataset_id": str(dataset_id),
        "filename": file_path.name.replace(f"{dataset_id}_", "", 1),
        "row_count": int(len(df)),
        "columns": [str(column) for column in df.columns],
        "duplicate_row_count": duplicate_count,
    }


@router.get("/{dataset_id}/latest-detect")
def get_latest_detect(
    dataset_id: str,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
) -> dict:
    """
    What the Preprocessing screen loads to have the earlier detection
    result on hand before Apply is clicked — needed because an admin
    can land on Preprocessing for a dataset detected in an *earlier*
    session (via the Admin Queue), not just one just analyzed in this
    same browser session. Admin-only and deliberately unconcerned
    with clean_file — unlike GET /latest/{id} (the branch-visible
    view), this exists purely to hand the UI back its own working
    context, not to gate anything.
    """

    job = (
        db.query(AnalysisJob)
        .filter(
            AnalysisJob.dataset_id == str(dataset_id),
            AnalysisJob.status == "completed",
        )
        .order_by(AnalysisJob.completed_at.desc())
        .all()
    )

    for candidate in job:

        try:
            parsed = (
                json.loads(candidate.result_json)
                if candidate.result_json
                else {}
            )
        except (TypeError, ValueError):
            continue

        if "clean_file" not in parsed:

            return {
                "success": True,
                "result": parsed,
            }

    raise HTTPException(
        status_code=404,
        detail="This dataset has not been analyzed yet.",
    )


@router.get("/jobs/{job_id}")
def get_analysis_job(
    job_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> dict:
    """
    Poll this until status is "completed" (then `result` holds the
    exact same payload POST /analysis/{id} always returned) or
    "failed" (then `error` explains why).
    """

    job = (
        db.query(AnalysisJob)
        .filter(AnalysisJob.id == job_id)
        .first()
    )

    if job is None:
        raise HTTPException(
            status_code=404,
            detail=f"Analysis job {job_id} was not found.",
        )

    return {
        "success": True,
        **job.as_dict(include_result=True),
    }


# =========================================================
# LATEST RESULT FOR A DATASET (Phase 8b — branch visibility gate)
# =========================================================

@router.get("/latest/{dataset_id}")
def get_latest_analysis(
    dataset_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict:
    """
    What a branch account's dashboard actually loads. Detection and
    cleaning are two separate jobs now — this merges the latest
    completed one of each: the detect job's summary / issue counts /
    issue_distribution / column_quality, overlaid with the clean
    job's clean_file / clean_rows / dropped rows / preprocessing
    summary / per-row actions. A dataset with no completed *clean*
    job yet 404s — an admin having only detected (not yet cleaned) it
    is still "not visible to the branch", exactly like never having
    been analyzed at all.
    """

    dataset = (
        db.query(Dataset)
        .filter(Dataset.dataset_id == str(dataset_id))
        .first()
    )

    if dataset is not None and not user_can_access_branch(
        db, current_user, dataset.branch_id
    ):
        raise HTTPException(
            status_code=403,
            detail="This dataset does not belong to one of your "
            "assigned branches.",
        )

    completed_jobs = (
        db.query(AnalysisJob)
        .filter(
            AnalysisJob.dataset_id == str(dataset_id),
            AnalysisJob.status == "completed",
        )
        .order_by(AnalysisJob.completed_at.desc())
        .all()
    )

    detect_job = None
    clean_job = None

    for job in completed_jobs:

        try:
            parsed = json.loads(job.result_json) if job.result_json else {}
        except (TypeError, ValueError):
            continue

        if clean_job is None and "clean_file" in parsed:
            clean_job = job

        elif detect_job is None and "clean_file" not in parsed:
            detect_job = job

        if clean_job is not None and detect_job is not None:
            break

    if clean_job is None:
        raise HTTPException(
            status_code=404,
            detail="This dataset has not been cleaned yet.",
        )

    detect_result = (
        json.loads(detect_job.result_json)
        if detect_job is not None and detect_job.result_json
        else {}
    )

    clean_result = (
        json.loads(clean_job.result_json) if clean_job.result_json else {}
    )

    merged_details = {}

    for key in set(detect_result.get("details", {})) | set(
        clean_result.get("details", {})
    ):
        merged_details[key] = {
            **detect_result.get("details", {}).get(key, {}),
            **clean_result.get("details", {}).get(key, {}),
        }

    merged_result = {
        **detect_result,
        **clean_result,
        "details": merged_details,
    }

    return {
        "success": True,
        "id": clean_job.id,
        "dataset_id": clean_job.dataset_id,
        "requested_by": clean_job.requested_by,
        "status": clean_job.status,
        "error": clean_job.error,
        "created_at": clean_job.created_at.isoformat()
        if clean_job.created_at
        else None,
        "completed_at": clean_job.completed_at.isoformat()
        if clean_job.completed_at
        else None,
        "result": merged_result,
    }