"""
Tests for the Preprocessing screen's configurable auto-clean options
— missing-value strategy, duplicate removal, wrong-data-type
strategy, out-of-range strategy, statistical-outlier strategy, and
Column Selection scoping. Every existing test in test_auto_cleaner.py
already proves the *default* (unconfigured) behavior is unchanged;
these prove the screen's actual choices are honored, and that only
genuinely unfixable records ever land in the error report.
"""

import pandas as pd

from app.services.auto_cleaner import auto_clean_dataset, PreprocessingOptions


def test_from_request_falls_back_to_defaults_for_missing_body():
    options = PreprocessingOptions.from_request(None)

    assert options.missing_strategy == "fill_median"
    assert options.remove_duplicates is True
    assert options.wrong_type_strategy == "coerce"
    assert options.out_of_range_strategy == "clip"
    assert options.outlier_strategy == "no_action"
    assert options.columns is None


def test_from_request_rejects_unknown_values():
    options = PreprocessingOptions.from_request({
        "missing_values": "not_a_real_strategy",
        "wrong_data_types": "not_a_real_strategy",
        "out_of_range": "not_a_real_strategy",
        "statistical_outliers": "not_a_real_strategy",
        "remove_duplicates": "yes please",
        "columns": "not-a-list",
    })

    assert options.missing_strategy == "no_action"
    assert options.wrong_type_strategy == "no_action"
    assert options.out_of_range_strategy == "no_action"
    assert options.outlier_strategy == "no_action"
    assert options.remove_duplicates is True  # truthy string -> True
    assert options.columns is None


def test_missing_values_no_action_leaves_value_untouched():
    df = pd.DataFrame({"price": [10.0, None, 30.0]})
    missing_records = [{"row": 1, "columns": ["price"], "values": {}}]

    options = PreprocessingOptions(missing_strategy="no_action")

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, missing_records, [], [], [], [], None, options
    )

    assert dropped == []
    assert pd.isna(cleaned_df.loc[1, "price"])
    assert missing_records[0]["action"] == "left_as_is"


def test_missing_values_drop_rows_removes_the_row():
    df = pd.DataFrame({"price": [10.0, None, 30.0]})
    missing_records = [{"row": 1, "columns": ["price"], "values": {}}]

    options = PreprocessingOptions(missing_strategy="drop_rows")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, missing_records, [], [], [], [], None, options
    )

    assert dropped == [1]
    assert len(cleaned_df) == 2
    assert missing_records[0]["action"] == "dropped"
    # A deliberate strategy-driven drop is not a failure — it must
    # never show up in the error report.
    assert summary["error_records"] == []


def test_missing_values_fill_mean_uses_mean_not_median():
    # mean of 10, 20, 90 = 40; median would be 20 — proves the mean
    # strategy is actually wired to numpy's mean, not silently reusing
    # the median path.
    df = pd.DataFrame({"price": [10.0, 20.0, None, 90.0]})
    missing_records = [{"row": 2, "columns": ["price"], "values": {}}]

    options = PreprocessingOptions(missing_strategy="fill_mean")

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, missing_records, [], [], [], [], None, options
    )

    assert dropped == []
    assert cleaned_df.loc[2, "price"] == 40.0
    assert missing_records[0]["cleaned_value"] == {"price": 40.0}


def test_missing_values_unfillable_column_is_unfixable():
    # Every value in "price" is missing — there's nothing valid
    # anywhere to compute a fallback from, so the fill strategy
    # genuinely fails and the record must land in the error report.
    df = pd.DataFrame({"price": [None, None]})
    missing_records = [{"row": 0, "columns": ["price"], "values": {}}]

    options = PreprocessingOptions(missing_strategy="fill_median")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, missing_records, [], [], [], [], None, options
    )

    assert dropped == [0]
    assert missing_records[0]["unfixable"] is True
    assert summary["error_records"] == [missing_records[0]]


def test_remove_duplicates_off_keeps_every_row_flagged_only():
    df = pd.DataFrame({"a": [1, 1, 2]})
    duplicate_records = [
        {"row": 0, "duplicate_rows": [0, 1], "values": {}},
        {"row": 1, "duplicate_rows": [0, 1], "values": {}},
    ]

    options = PreprocessingOptions(remove_duplicates=False)

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], duplicate_records, [], [], [], None, options
    )

    assert dropped == []
    assert len(cleaned_df) == 3
    assert duplicate_records[0]["action"] == "flagged"
    assert duplicate_records[1]["action"] == "flagged"


def test_column_selection_scopes_missing_value_fixes():
    # "note" has a missing value but is NOT in the selected columns —
    # it must be left untouched even though the strategy would
    # otherwise fill it.
    df = pd.DataFrame({"price": [10.0], "note": [None]})
    missing_records = [{"row": 0, "columns": ["note"], "values": {}}]

    options = PreprocessingOptions(
        missing_strategy="fill_mode", columns=["price"]
    )

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, missing_records, [], [], [], [], None, options
    )

    assert dropped == []
    assert pd.isna(cleaned_df.loc[0, "note"])
    assert missing_records[0]["action"] == "left_as_is"


def test_column_selection_scopes_wrong_type_and_out_of_range():
    df = pd.DataFrame({"qty": ["abc"], "price": [-5.0]})

    wrong_type_records = [
        {"row": 0, "column": "qty", "expected_type": "numeric", "values": {}}
    ]
    out_of_range_records = [
        {"row": 0, "column": "price", "values": {}}
    ]

    # Neither "qty" nor "price" is in scope — both issues must be
    # left exactly as detected.
    options = PreprocessingOptions(columns=["something_else"])

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], [], wrong_type_records, out_of_range_records, [], None, options
    )

    assert dropped == []
    assert cleaned_df.loc[0, "qty"] == "abc"
    assert cleaned_df.loc[0, "price"] == -5.0
    assert wrong_type_records[0]["action"] == "left_as_is"
    assert out_of_range_records[0]["action"] == "left_as_is"


# =========================================================
# WRONG DATA TYPES
# =========================================================

def test_wrong_type_no_action_leaves_value_untouched():
    df = pd.DataFrame({"qty": ["abc"]})
    wrong_type_records = [
        {"row": 0, "column": "qty", "expected_type": "numeric", "values": {}}
    ]

    options = PreprocessingOptions(wrong_type_strategy="no_action")

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], [], wrong_type_records, [], [], None, options
    )

    assert dropped == []
    assert cleaned_df.loc[0, "qty"] == "abc"
    assert wrong_type_records[0]["action"] == "left_as_is"


def test_wrong_type_drop_rows_always_drops_even_if_coercible():
    # "42" *would* coerce cleanly, but the strategy is "drop rows" —
    # coercion must never even be attempted.
    df = pd.DataFrame({"qty": ["42"]})
    wrong_type_records = [
        {"row": 0, "column": "qty", "expected_type": "numeric", "values": {}}
    ]

    options = PreprocessingOptions(wrong_type_strategy="drop_rows")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], wrong_type_records, [], [], None, options
    )

    assert dropped == [0]
    assert wrong_type_records[0]["action"] == "dropped"
    # Deliberate, not a failure.
    assert summary["error_records"] == []


def test_wrong_type_coerce_succeeds_on_parseable_value():
    df = pd.DataFrame({"qty": ["42"]})
    wrong_type_records = [
        {"row": 0, "column": "qty", "expected_type": "numeric", "values": {}}
    ]

    options = PreprocessingOptions(wrong_type_strategy="coerce")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], wrong_type_records, [], [], None, options
    )

    assert dropped == []
    assert cleaned_df.loc[0, "qty"] == 42.0
    assert wrong_type_records[0]["action"] == "coerced"
    assert summary["error_records"] == []


def test_wrong_type_coerce_failure_is_unfixable():
    df = pd.DataFrame({"qty": ["not-a-number"]})
    wrong_type_records = [
        {"row": 0, "column": "qty", "expected_type": "numeric", "values": {}}
    ]

    options = PreprocessingOptions(wrong_type_strategy="coerce")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], wrong_type_records, [], [], None, options
    )

    assert dropped == [0]
    assert wrong_type_records[0]["unfixable"] is True
    assert summary["error_records"] == [wrong_type_records[0]]


# =========================================================
# OUT OF RANGE
# =========================================================

def test_out_of_range_no_action_leaves_value_untouched():
    df = pd.DataFrame({"price": [-5.0]})
    out_of_range_records = [{"row": 0, "column": "price", "values": {}}]

    options = PreprocessingOptions(out_of_range_strategy="no_action")

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], [], [], out_of_range_records, [], None, options
    )

    assert dropped == []
    assert cleaned_df.loc[0, "price"] == -5.0
    assert out_of_range_records[0]["action"] == "left_as_is"


def test_out_of_range_drop_rows_always_drops():
    df = pd.DataFrame({"price": [-5.0]})
    out_of_range_records = [{"row": 0, "column": "price", "values": {}}]

    options = PreprocessingOptions(out_of_range_strategy="drop_rows")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], [], out_of_range_records, [], None, options
    )

    assert dropped == [0]
    assert out_of_range_records[0]["action"] == "dropped"
    assert summary["error_records"] == []


def test_out_of_range_clip_rescales_into_bound():
    df = pd.DataFrame({"price": [-5.0]})
    out_of_range_records = [{"row": 0, "column": "price", "values": {}}]

    options = PreprocessingOptions(out_of_range_strategy="clip")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], [], out_of_range_records, [], None, options
    )

    assert dropped == []
    assert cleaned_df.loc[0, "price"] == 0.0
    assert out_of_range_records[0]["action"] == "clipped"
    assert summary["error_records"] == []


def test_out_of_range_clip_failure_is_unfixable():
    # "note" has no implicit or explicit bound to clip against.
    df = pd.DataFrame({"note": [999.0]})
    out_of_range_records = [{"row": 0, "column": "note", "values": {}}]

    options = PreprocessingOptions(out_of_range_strategy="clip")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], [], out_of_range_records, [], None, options
    )

    assert dropped == [0]
    assert out_of_range_records[0]["unfixable"] is True
    assert summary["error_records"] == [out_of_range_records[0]]


# =========================================================
# STATISTICAL OUTLIERS
# =========================================================

def test_outlier_no_action_only_flags():
    df = pd.DataFrame({"price": [999.0]})
    outlier_records = [{"row": 0, "column": "price", "values": {}}]

    options = PreprocessingOptions(outlier_strategy="no_action")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], [], [], outlier_records, None, options
    )

    assert dropped == []
    assert cleaned_df.loc[0, "price"] == 999.0
    assert outlier_records[0]["action"] == "flagged"
    # Never a failure — there's no fix attempt to fail here.
    assert summary["error_records"] == []


def test_outlier_drop_rows_removes_the_row():
    df = pd.DataFrame({"price": [999.0]})
    outlier_records = [{"row": 0, "column": "price", "values": {}}]

    options = PreprocessingOptions(outlier_strategy="drop_rows")

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, [], [], [], [], outlier_records, None, options
    )

    assert dropped == [0]
    assert outlier_records[0]["action"] == "dropped"
    assert summary["error_records"] == []


# =========================================================
# ERROR REPORT — mixed issue types
# =========================================================

def test_error_records_only_include_unfixable_across_all_issue_types():
    # "a" is None in every row — no fill strategy can ever compute a
    # fallback from it. "b" and "c" each have exactly one genuinely
    # unparseable value, in different rows, for different issue types.
    df = pd.DataFrame({
        "a": [None, None, None],
        "b": ["ok", "abc", "ok"],
        "c": ["ok", "ok", "xyz"],
    })

    missing_records = [{"row": 0, "columns": ["a"], "values": {}}]
    wrong_type_records = [
        {"row": 1, "column": "b", "expected_type": "numeric", "values": {}}
    ]
    out_of_range_records = [{"row": 2, "column": "c", "values": {}}]

    options = PreprocessingOptions(
        missing_strategy="fill_median",
        wrong_type_strategy="coerce",
        out_of_range_strategy="clip",
    )

    cleaned_df, dropped, summary = auto_clean_dataset(
        df, missing_records, [], wrong_type_records, out_of_range_records,
        [], None, options,
    )

    assert dropped == [0, 1, 2]

    error_row_indices = {record["row"] for record in summary["error_records"]}
    assert error_row_indices == {0, 1, 2}
    assert len(summary["error_records"]) == 3
