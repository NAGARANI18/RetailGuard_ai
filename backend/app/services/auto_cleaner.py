"""
RetailGuard AI
Auto-Cleaner (replaces the manual quarantine review workflow)

Every issue analyze_dataset() detects used to go into a quarantine CSV
for a human to accept / reject / correct one row at a time. That whole
workflow is gone — every issue is now resolved automatically, right
here, as part of analysis itself. Each record analysis.py already
builds (build_missing_records(), build_duplicate_records(), etc.)
gets two new fields once this runs:

    action           "filled" | "coerced" | "clipped" | "dropped" |
                      "kept_first_occurrence" | "flagged" | "left_as_is"
    cleaned_value     what was actually written into the clean
                      dataset (None when the row was dropped, or
                      nothing was changed)

An admin configures how each issue type is resolved from the
Preprocessing screen, right before clicking Apply — see
PreprocessingOptions below. Nothing is saved between uploads; every
run picks its own settings.

Rules, by issue type (given the default options — see
PreprocessingOptions.default() for what "default" means)
---------------------------------------------------------
missing_values          filled with the column's own mean, median, or
                         mode — whichever PreprocessingOptions.
                         missing_strategy asks for — computed from
                         this same file's other valid values in that
                         column. "no_action" leaves the value exactly
                         as it was (still reported, never touched).
                         "drop_rows" removes the row outright instead
                         of filling anything. A column with nothing
                         valid anywhere to compute a fallback from
                         can't be filled even when a fill strategy is
                         asked for — the row is dropped and marked
                         "unfixable" instead (see below).
wrong_data_types         "coerce" converts the value to the expected
                         type (numeric via pd.to_numeric, date via
                         pd.to_datetime); a value that still can't be
                         parsed after coercion is dropped and marked
                         "unfixable". "no_action" leaves it exactly as
                         it was. "drop_rows" always drops the row,
                         whether or not coercion would have worked.
out_of_range             "clip" rescales the value to the nearest
                         valid bound — an explicit Phase 4
                         ValidationRule's min/max if one exists for
                         that column, otherwise the same implicit
                         bound detect_out_of_range() already flags
                         against (0 for quantities and financial
                         values, 0-100 for discounts). A value with no
                         bound to clip against, or nothing numeric
                         left to clip, is dropped and marked
                         "unfixable". "no_action" leaves it as-is.
                         "drop_rows" always drops the row.
duplicates               an *in-file* exact duplicate (this row repeats
                         elsewhere in the same upload) has every
                         occurrence after the first dropped, the first
                         kept untouched — but only when
                         PreprocessingOptions.remove_duplicates is on;
                         otherwise every duplicate is left in place,
                         just flagged. A *cross-file* duplicate (this
                         exact row already came in through an earlier
                         upload) is never dropped, regardless of that
                         setting — only flagged. It's still this
                         file's real data; re-submitting a file must
                         never mean most of it silently disappears.
                         Never "unfixable" — a duplicate is always
                         resolvable, one way or the other.
statistical_outliers     "no_action" (the default) leaves the value
                         exactly as-is, only flagged — outliers are
                         often real, unusual-but-valid data, not
                         errors, so silently rewriting them would be a
                         worse mistake than leaving them visible for a
                         human to look at. "drop_rows" removes the row
                         instead. Never "unfixable" — there's no
                         failure mode here, only a deliberate choice.

Column Selection scopes every rule above: a column left unchecked on
the Preprocessing screen is never filled, coerced, clipped, or
dropped for — its issues are still detected and reported (so nothing
goes silently unnoticed), just never modified.

"unfixable" vs. a deliberate drop
----------------------------------
Every record that ends up dropped gets `action = "dropped"` and a
`drop_reason`, but only some of those are also marked
`unfixable = True` — specifically, only the ones where an *active*
fix was attempted and genuinely failed (no valid value anywhere to
fill from, a value that simply won't parse, no bound to clip against).
A row dropped because an admin explicitly chose "drop rows" for that
issue type is working as designed, not a failure — it never gets
`unfixable`. This distinction is what separates the clean dataset
(everything that survived, fixed or admin-dropped) from the error
report (only what genuinely defeated an attempted fix) — see
run_cleaning() in routes/analysis.py for where that split actually
happens.

A row can be dropped for more than one reason (e.g. a duplicate that's
also missing a value) — once a row is dropped, later steps skip it
rather than acting on a row that's already gone.

The "Flagged" column
---------------------
cleaned_df always carries one extra column beyond the source data's
own: "Flagged" (or a suffixed variant if a real column is already
named that). Blank for a normal row; for a flagged row (a statistical
outlier, a duplicate deliberately left in place) it holds a
semicolon-joined, human-readable reason. Without this a flagged row
was indistinguishable from a fully clean one the moment it landed in
the exported CSV — visible only by opening that issue category's own
detail report.

Data Anomalies
--------------
A row touched by 3 or more of missing_values / duplicates /
wrong_data_types / out_of_range at once (statistical_outliers don't
count toward this — see below) is a data anomaly: too broken, in too
many independent ways at once, to trust any single-column automatic
fix on. Every one of its records across every category gets
`action = "flagged"` and the same "Data anomaly" reason in the
Flagged column above — never filled, coerced, clipped, or dropped,
regardless of what strategy is selected for its individual issues.
This overrides every other rule in this file, including an admin's
explicit "drop rows" choice for one of its issue types: dropping is
itself an automatic action, and discarding a row this broken without
a human actually looking at it risks losing real business data along
with the noise. Statistical outliers are excluded from the count
deliberately — they already get their own "flagged, never modified"
treatment as often-legitimate unusual data, so counting them here too
would flag nearly every row carrying just one extra outlier value.
"""

from dataclasses import dataclass
import math
from typing import Any, Dict, List, Optional, Tuple

import pandas as pd

from app.services.validator import get_expected_type


MISSING_STRATEGIES = (
    "no_action", "fill_mean", "fill_median", "fill_mode", "drop_rows"
)

WRONG_TYPE_STRATEGIES = ("no_action", "coerce", "drop_rows")

OUT_OF_RANGE_STRATEGIES = ("no_action", "clip", "drop_rows")

OUTLIER_STRATEGIES = ("no_action", "drop_rows")


# =========================================================
# PREPROCESSING OPTIONS
# =========================================================

@dataclass
class PreprocessingOptions:
    """
    What an admin chose on the Preprocessing screen for one specific
    upload — nothing here is ever saved between uploads.

    `default()` (used whenever a caller doesn't specify options at
    all — the scheduler's automated ingestion, direct API calls,
    tests) intentionally matches the auto-cleaner's original,
    unconfigurable behavior: fill missing values, remove duplicates,
    coerce wrong types, clip out-of-range values, flag outliers.
    `from_request()` (used by the Preprocessing screen itself) is
    deliberately more conservative when a key is left out of the
    request body — "do nothing extra" beats "silently guess an
    aggressive default" for a human-facing form.
    """

    missing_strategy: str = "fill_median"
    remove_duplicates: bool = True
    wrong_type_strategy: str = "coerce"
    out_of_range_strategy: str = "clip"
    outlier_strategy: str = "no_action"
    # None means "every column"; the Preprocessing screen always
    # sends an explicit list once a dataset's columns are known.
    columns: Optional[List[str]] = None

    @classmethod
    def default(cls) -> "PreprocessingOptions":
        return cls()

    @classmethod
    def from_request(
        cls, body: Optional[Dict[str, Any]]
    ) -> "PreprocessingOptions":

        if not body:
            return cls.default()

        missing_strategy = body.get("missing_values", "no_action")
        if missing_strategy not in MISSING_STRATEGIES:
            missing_strategy = "no_action"

        wrong_type_strategy = body.get("wrong_data_types", "no_action")
        if wrong_type_strategy not in WRONG_TYPE_STRATEGIES:
            wrong_type_strategy = "no_action"

        out_of_range_strategy = body.get("out_of_range", "no_action")
        if out_of_range_strategy not in OUT_OF_RANGE_STRATEGIES:
            out_of_range_strategy = "no_action"

        outlier_strategy = body.get("statistical_outliers", "no_action")
        if outlier_strategy not in OUTLIER_STRATEGIES:
            outlier_strategy = "no_action"

        columns = body.get("columns")
        if not isinstance(columns, list):
            columns = None

        return cls(
            missing_strategy=missing_strategy,
            remove_duplicates=bool(body.get("remove_duplicates", False)),
            wrong_type_strategy=wrong_type_strategy,
            out_of_range_strategy=out_of_range_strategy,
            outlier_strategy=outlier_strategy,
            columns=columns,
        )

    def in_scope(self, column: str) -> bool:
        return self.columns is None or column in self.columns


# =========================================================
# JSON-SAFE VALUE
# =========================================================

def _json_safe(value: Any) -> Any:

    if value is None:
        return None

    if isinstance(value, float) and not math.isfinite(value):
        return None

    try:
        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass

    if hasattr(value, "isoformat"):
        try:
            return value.isoformat()
        except Exception:
            pass

    if hasattr(value, "item"):
        try:
            value = value.item()
        except Exception:
            pass

    if isinstance(value, float) and not math.isfinite(value):
        return None

    return value


# =========================================================
# SAFE CELL ASSIGNMENT
# =========================================================

def _safe_set(df: pd.DataFrame, row: int, column: str, value: Any) -> None:
    """
    pandas 3.x infers a strict StringDtype for plain string columns —
    assigning anything but a str/NA into one of those cells (e.g. a
    coerced float replacing a bad numeric-looking string) raises a
    TypeError instead of just accepting it the way a normal object
    column always has. Widening the column to `object` first (once;
    a no-op on later calls) keeps every other value in it untouched
    while making it permissive enough for that one cell.
    """

    if str(df[column].dtype) != "object":
        df[column] = df[column].astype(object)

    df.at[row, column] = value


# =========================================================
# COLUMN FALLBACK (for filling a missing value)
# =========================================================

def _column_fallback(
    df: pd.DataFrame, column: str, expected_type: str, strategy: str
) -> Optional[Any]:
    """
    A best-effort fill value for `column`, computed only from this
    column's own valid values elsewhere in `df`. None if there is
    nothing valid anywhere in the column to compute one from.

    `strategy` picks mean vs. median for a numeric column; every
    other combination (text/date columns, or "fill_mode" itself)
    always uses the column's mode — a mean/median of dates or text
    doesn't mean anything.
    """

    series = df[column]

    if strategy == "fill_mode":
        valid = series.dropna()

        if expected_type == "text":
            valid = valid[valid.astype(str).str.strip() != ""]

        if valid.empty:
            return None

        return valid.mode().iloc[0]

    if expected_type == "numeric":
        numeric = pd.to_numeric(series, errors="coerce").dropna()

        if numeric.empty:
            return None

        if strategy == "fill_mean":
            return float(numeric.mean())

        return float(numeric.median())

    if expected_type == "date":
        parsed = pd.to_datetime(series, errors="coerce").dropna()

        if parsed.empty:
            return None

        return parsed.mode().iloc[0]

    # text, asked for mean/median — neither applies, fall back to mode
    text = series.dropna()
    text = text[text.astype(str).str.strip() != ""]

    if text.empty:
        return None

    return text.mode().iloc[0]


# =========================================================
# IMPLICIT OUT-OF-RANGE BOUND (mirrors validator.detect_out_of_range)
# =========================================================

def _resolve_bound(
    column: str, rules=None
) -> Optional[Tuple[Optional[float], Optional[float]]]:

    if rules is not None:
        custom_range = rules.range_for(column)
        if custom_range is not None:
            return custom_range

    name = column.lower()

    if "quantity" in name or "qty" in name or "units" in name:
        return (0, None)

    if any(
        word in name
        for word in (
            "price", "amount", "sales", "revenue",
            "cost", "total", "tax",
        )
    ):
        return (0, None)

    if "discount" in name:
        return (0, 100)

    return None


# =========================================================
# DATA ANOMALIES — see the module docstring's "Data Anomalies"
# section for the full rule. Factored out to module scope (not just
# inline in auto_clean_dataset() below) so analysis.py's detection
# pass can compute the exact same rows/count *before* cleaning ever
# runs — an admin should see "N data anomalies" on the Preprocessing
# screen up front, not discover it only after clicking Apply.
# =========================================================

ANOMALY_THRESHOLD = 3

ANOMALY_ISSUE_LABELS = {
    "missing_values": "Missing Values",
    "duplicates": "Duplicates",
    "wrong_data_types": "Wrong Data Types",
    "out_of_range": "Out of Range",
}


def compute_anomaly_rows(
    missing_records: List[Dict[str, Any]],
    duplicate_records: List[Dict[str, Any]],
    wrong_type_records: List[Dict[str, Any]],
    out_of_range_records: List[Dict[str, Any]],
) -> Dict[int, set]:
    """
    {row_index: {issue types touching it}} for every row hit by
    ANOMALY_THRESHOLD or more of missing_values / duplicates /
    wrong_data_types / out_of_range at once. statistical_outliers is
    deliberately not one of the inputs here — see the module
    docstring for why.
    """

    rows_by_issue_type: Dict[int, set] = {}

    for issue_type, records in (
        ("missing_values", missing_records),
        ("duplicates", duplicate_records),
        ("wrong_data_types", wrong_type_records),
        ("out_of_range", out_of_range_records),
    ):
        for record in records:
            row = record.get("row")

            if row is None:
                continue

            rows_by_issue_type.setdefault(row, set()).add(issue_type)

    return {
        row: issue_types
        for row, issue_types in rows_by_issue_type.items()
        if len(issue_types) >= ANOMALY_THRESHOLD
    }


# =========================================================
# MAIN ENTRY POINT
# =========================================================

def auto_clean_dataset(
    df: pd.DataFrame,
    missing_records: List[Dict[str, Any]],
    duplicate_records: List[Dict[str, Any]],
    wrong_type_records: List[Dict[str, Any]],
    out_of_range_records: List[Dict[str, Any]],
    outlier_records: List[Dict[str, Any]],
    rules=None,
    options: Optional[PreprocessingOptions] = None,
) -> Tuple[pd.DataFrame, List[int], Dict[str, Any]]:
    """
    Mutates every record list in place (adding "action" /
    "cleaned_value" / "unfixable" to each dict) and returns
    (cleaned_df, dropped_row_indices, preprocessing_summary).
    preprocessing_summary["error_records"] is every record marked
    unfixable — see the module docstring for what separates that from
    a plain deliberate drop.

    Order matters: duplicates are resolved first (so later steps
    never waste effort fixing a value in a row that's about to be
    dropped anyway), then missing values, then type coercion, then
    range clipping, then outliers.
    """

    options = options or PreprocessingOptions.default()

    working = df.copy()
    dropped_rows = set()

    # A "flagged" row (kept, but with an issue nothing was allowed to
    # touch — a statistical outlier, a duplicate left in place) used
    # to be invisible once it landed in the clean dataset: same as any
    # other row, no marker anywhere. This collects why each row was
    # flagged so it can be written into the clean CSV itself as a
    # "Flagged" column, not just buried in a per-category report.
    flag_reasons: Dict[int, List[str]] = {}

    def _add_flag(row: int, reason: str) -> None:
        reasons = flag_reasons.setdefault(row, [])
        if reason not in reasons:
            reasons.append(reason)

    anomaly_rows = compute_anomaly_rows(
        missing_records, duplicate_records, wrong_type_records,
        out_of_range_records,
    )

    def _flag_if_anomaly(record: Dict[str, Any], row: int) -> bool:
        """
        True (and the record fully handled) if this row is a data
        anomaly — every per-category loop below calls this first and
        `continue`s on True, before its own dropped_rows / strategy
        logic ever runs.
        """

        issue_types = anomaly_rows.get(row)

        if issue_types is None:
            return False

        record["action"] = "flagged"
        record["cleaned_value"] = None

        labels = sorted(
            ANOMALY_ISSUE_LABELS.get(t, t) for t in issue_types
        )
        _add_flag(
            row,
            f"Data anomaly — {len(issue_types)} simultaneous issues "
            f"({', '.join(labels)}), needs manual review",
        )

        return True

    # -----------------------------------------------------
    # 1. DUPLICATES
    # -----------------------------------------------------

    for record in duplicate_records:

        row = record["row"]

        if _flag_if_anomaly(record, row):
            continue

        # A cross-file duplicate (this exact row already appeared in
        # an earlier upload) is never dropped automatically, no
        # matter what "Remove duplicate rows" is set to — it's still
        # genuinely this file's data, and re-submitting a file (a
        # correction, a re-run, a recurring report) must never mean
        # "most of the data silently vanishes." It stays flagged, so
        # the signal ("this looks like a re-upload") is still visible
        # on the Dashboard, without ever touching the row count.
        if record.get("cross_file_duplicate"):
            record["action"] = "flagged"
            record["cleaned_value"] = None
            _add_flag(row, "Duplicate of a row from an earlier upload")
            continue

        if not options.remove_duplicates:
            record["action"] = "flagged"
            _add_flag(row, "Duplicate row (duplicates not removed)")
            record["cleaned_value"] = None
            continue

        group = record.get("duplicate_rows") or [row]
        keep_row = min(group)

        if row == keep_row:
            record["action"] = "kept_first_occurrence"
            record["cleaned_value"] = None
        else:
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["cleaned_value"] = None

    # -----------------------------------------------------
    # 2. MISSING VALUES
    # -----------------------------------------------------

    for record in missing_records:

        row = record["row"]

        if _flag_if_anomaly(record, row):
            continue

        if row in dropped_rows:
            record["action"] = "dropped"
            record["cleaned_value"] = None
            continue

        applicable_columns = [
            column for column in record["columns"]
            if options.in_scope(column)
        ]

        if not applicable_columns:
            # Every affected column is outside Column Selection —
            # nothing here is allowed to be touched.
            record["action"] = "left_as_is"
            record["cleaned_value"] = None
            continue

        if options.missing_strategy == "no_action":
            record["action"] = "left_as_is"
            record["cleaned_value"] = None
            continue

        if options.missing_strategy == "drop_rows":
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["drop_reason"] = (
                "Missing-value strategy: drop rows with missing values"
            )
            record["cleaned_value"] = None
            continue

        filled = {}
        unfillable = []

        for column in applicable_columns:

            expected_type = get_expected_type(column, rules)
            fallback = _column_fallback(
                working, column, expected_type, options.missing_strategy
            )

            if fallback is None:
                unfillable.append(column)
                continue

            _safe_set(working, row, column, fallback)
            filled[column] = fallback

        if unfillable:
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["drop_reason"] = (
                "No valid values anywhere in this file to fill: "
                + ", ".join(unfillable)
            )
            record["unfixable"] = True
            record["cleaned_value"] = None
        else:
            record["action"] = "filled"
            record["cleaned_value"] = {
                column: _json_safe(value)
                for column, value in filled.items()
            }

    # -----------------------------------------------------
    # 3. WRONG DATA TYPES
    # -----------------------------------------------------

    for record in wrong_type_records:

        row = record["row"]

        if _flag_if_anomaly(record, row):
            continue

        if row in dropped_rows:
            record["action"] = "dropped"
            record["cleaned_value"] = None
            continue

        column = record["column"]

        if not options.in_scope(column):
            record["action"] = "left_as_is"
            record["cleaned_value"] = None
            continue

        if options.wrong_type_strategy == "no_action":
            record["action"] = "left_as_is"
            record["cleaned_value"] = None
            continue

        if options.wrong_type_strategy == "drop_rows":
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["drop_reason"] = (
                "Wrong-type strategy: drop rows with wrong data types"
            )
            record["cleaned_value"] = None
            continue

        # "coerce" (default)
        expected_type = record.get("expected_type")
        raw_value = working.at[row, column]

        coerced = None

        if expected_type == "numeric":
            coerced = pd.to_numeric(
                pd.Series([raw_value]), errors="coerce"
            ).iloc[0]
        elif expected_type == "date":
            coerced = pd.to_datetime(
                pd.Series([raw_value]), errors="coerce"
            ).iloc[0]

        if coerced is None or pd.isna(coerced):
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["drop_reason"] = (
                f"'{raw_value}' could not be converted to "
                f"{expected_type}."
            )
            record["unfixable"] = True
            record["cleaned_value"] = None
        else:
            _safe_set(working, row, column, coerced)
            record["action"] = "coerced"
            record["cleaned_value"] = _json_safe(coerced)

    # -----------------------------------------------------
    # 4. OUT OF RANGE
    # -----------------------------------------------------

    for record in out_of_range_records:

        row = record["row"]

        if _flag_if_anomaly(record, row):
            continue

        if row in dropped_rows:
            record["action"] = "dropped"
            record["cleaned_value"] = None
            continue

        column = record["column"]

        if not options.in_scope(column):
            record["action"] = "left_as_is"
            record["cleaned_value"] = None
            continue

        if options.out_of_range_strategy == "no_action":
            record["action"] = "left_as_is"
            record["cleaned_value"] = None
            continue

        if options.out_of_range_strategy == "drop_rows":
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["drop_reason"] = (
                "Out-of-range strategy: drop rows with out-of-range "
                "values"
            )
            record["cleaned_value"] = None
            continue

        # "clip" (default)
        bound = _resolve_bound(column, rules)

        current = pd.to_numeric(
            pd.Series([working.at[row, column]]), errors="coerce"
        ).iloc[0]

        if pd.isna(current) or bound is None:
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["drop_reason"] = (
                "No numeric value left to clip into range."
            )
            record["unfixable"] = True
            record["cleaned_value"] = None
            continue

        min_value, max_value = bound
        clipped = current

        if min_value is not None and clipped < min_value:
            clipped = min_value

        if max_value is not None and clipped > max_value:
            clipped = max_value

        _safe_set(working, row, column, clipped)
        record["action"] = "clipped"
        record["cleaned_value"] = _json_safe(clipped)

    # -----------------------------------------------------
    # 5. STATISTICAL OUTLIERS — flagged by default, never
    #    "unfixable" (there's no failure mode here, only a choice)
    # -----------------------------------------------------

    for record in outlier_records:

        row = record["row"]

        if _flag_if_anomaly(record, row):
            continue

        if row in dropped_rows:
            record["action"] = "dropped"
            record["cleaned_value"] = None
            continue

        column = record.get("column")

        if column is not None and not options.in_scope(column):
            record["action"] = "left_as_is"
            record["cleaned_value"] = None
            continue

        if options.outlier_strategy == "drop_rows":
            dropped_rows.add(row)
            record["action"] = "dropped"
            record["drop_reason"] = (
                "Outlier strategy: drop flagged outlier rows"
            )
            record["cleaned_value"] = None
            continue

        # "no_action" (default) — flagged only, never modified
        record["action"] = "flagged"
        record["cleaned_value"] = None
        _add_flag(
            row,
            f"Statistical outlier in '{column}'"
            if column
            else "Statistical outlier",
        )

    # -----------------------------------------------------
    # FLAG COLUMN — written into the surviving data itself so a
    # flagged row (kept, but carrying something an admin should
    # still look at — a statistical outlier, a duplicate left in
    # place) is visible right there in the clean CSV and its preview,
    # not just buried in a per-category report nobody opens. Blank
    # for every row with nothing flagged. Named defensively in case a
    # real column in the source data is already called "Flagged".
    # -----------------------------------------------------

    flag_column = "Flagged"
    while flag_column in working.columns:
        flag_column = f"{flag_column} (RetailGuard)"

    working[flag_column] = [
        "; ".join(flag_reasons.get(row, [])) for row in working.index
    ]

    # -----------------------------------------------------
    # SURVIVING ROWS
    # -----------------------------------------------------

    existing_dropped = [
        row for row in dropped_rows if row in working.index
    ]

    cleaned_df = (
        working.drop(index=existing_dropped)
        .reset_index(drop=True)
    )

    # -----------------------------------------------------
    # ERROR REPORT — every record an active fix genuinely couldn't
    # resolve, regardless of issue type. A record dropped because an
    # admin explicitly chose "drop rows" is not included here — that
    # was a deliberate cleaning decision, not a failure. See the
    # module docstring.
    # -----------------------------------------------------

    error_records = [
        record
        for bucket in (
            missing_records, duplicate_records, wrong_type_records,
            out_of_range_records, outlier_records,
        )
        for record in bucket
        if record.get("unfixable")
    ]

    preprocessing_summary = {
        "missing_strategy": options.missing_strategy,
        "remove_duplicates": options.remove_duplicates,
        "wrong_type_strategy": options.wrong_type_strategy,
        "out_of_range_strategy": options.out_of_range_strategy,
        "outlier_strategy": options.outlier_strategy,
        "error_records": error_records,
    }

    return cleaned_df, sorted(dropped_rows), preprocessing_summary
