"""
Tests for the auto-cleaner that replaced manual quarantine review —
every issue analysis detects must now be resolved automatically:
fixed in place where possible, dropped where it truly can't be.
"""

import pandas as pd

from app.services.auto_cleaner import auto_clean_dataset, PreprocessingOptions


def test_missing_value_filled_with_column_median():
    df = pd.DataFrame({"price": [10.0, 20.0, None, 30.0]})

    missing_records = [
        {"row": 2, "columns": ["price"], "values": {}}
    ]

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, missing_records, [], [], [], []
    )

    assert dropped == []
    assert cleaned_df.loc[2, "price"] == 20.0  # median of 10, 20, 30
    assert missing_records[0]["action"] == "filled"
    assert missing_records[0]["cleaned_value"] == {"price": 20.0}


def test_missing_value_with_no_fallback_is_dropped():
    df = pd.DataFrame({"note": [None, None, None]})

    missing_records = [
        {"row": 0, "columns": ["note"], "values": {}},
        {"row": 1, "columns": ["note"], "values": {}},
        {"row": 2, "columns": ["note"], "values": {}},
    ]

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, missing_records, [], [], [], []
    )

    # Nothing in the whole column was ever valid — nothing to fill
    # any of the three rows with.
    assert dropped == [0, 1, 2]
    assert cleaned_df.empty
    assert all(r["action"] == "dropped" for r in missing_records)


def test_wrong_type_is_coerced_when_possible():
    df = pd.DataFrame({"qty": ["5", "abc", "10"]})

    wrong_type_records = [
        {
            "row": 0,
            "column": "qty",
            "expected_type": "numeric",
            "values": {},
        },
        {
            "row": 1,
            "column": "qty",
            "expected_type": "numeric",
            "values": {},
        },
    ]

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], [], wrong_type_records, [], []
    )

    assert dropped == [1]
    assert wrong_type_records[0]["action"] == "coerced"
    assert wrong_type_records[0]["cleaned_value"] == 5.0
    assert wrong_type_records[1]["action"] == "dropped"
    # Row 1 ("abc") is gone; row 0 was coerced to a real number; row 2
    # ("10") was never flagged as wrong-type, so it's left exactly as
    # it was — auto-cleaning only ever touches rows it actually found
    # an issue in.
    assert cleaned_df["qty"].tolist() == [5.0, "10"]


def test_out_of_range_is_clipped_to_bound():
    df = pd.DataFrame({"quantity": [-5, 10]})

    out_of_range_records = [
        {"row": 0, "column": "quantity", "values": {}},
    ]

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], [], [], out_of_range_records, []
    )

    assert dropped == []
    assert cleaned_df.loc[0, "quantity"] == 0
    assert out_of_range_records[0]["action"] == "clipped"
    assert out_of_range_records[0]["cleaned_value"] == 0


def test_duplicate_keeps_first_occurrence_drops_rest():
    df = pd.DataFrame({"a": [1, 1, 1, 2]})

    duplicate_records = [
        {
            "row": 0,
            "duplicate_rows": [0, 1, 2],
            "values": {},
        },
        {
            "row": 1,
            "duplicate_rows": [0, 1, 2],
            "values": {},
        },
        {
            "row": 2,
            "duplicate_rows": [0, 1, 2],
            "values": {},
        },
    ]

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], duplicate_records, [], [], []
    )

    assert dropped == [1, 2]
    assert len(cleaned_df) == 2
    assert duplicate_records[0]["action"] == "kept_first_occurrence"
    assert duplicate_records[1]["action"] == "dropped"
    assert duplicate_records[2]["action"] == "dropped"


def test_cross_file_duplicate_is_never_dropped():
    # A cross-file duplicate (this row already came in through an
    # earlier upload) is still this file's real data — re-submitting
    # a file must never silently lose rows. It's flagged, never
    # dropped, regardless of remove_duplicates.
    df = pd.DataFrame({"a": [1, 2]})

    duplicate_records = [
        {
            "row": 1,
            "cross_file_duplicate": True,
            "duplicate_rows": [],
            "values": {},
        },
    ]

    options = PreprocessingOptions(remove_duplicates=True)

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], duplicate_records, [], [], [], None, options
    )

    assert dropped == []
    assert duplicate_records[0]["action"] == "flagged"
    assert len(cleaned_df) == 2
    assert "earlier upload" in cleaned_df.loc[1, "Flagged"]
    assert cleaned_df.loc[0, "Flagged"] == ""


def test_outlier_is_flagged_but_never_modified():
    df = pd.DataFrame({"price": [10, 12, 11, 500]})

    outlier_records = [
        {
            "row": 3,
            "column": "price",
            "value": 500,
            "values": {},
        },
    ]

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, [], [], [], [], outlier_records
    )

    assert dropped == []
    assert cleaned_df.loc[3, "price"] == 500
    assert outlier_records[0]["action"] == "flagged"
    assert outlier_records[0]["cleaned_value"] is None
    assert "price" in cleaned_df.loc[3, "Flagged"]
    assert cleaned_df.loc[0, "Flagged"] == ""


def test_flag_column_survives_to_the_written_csv_and_avoids_collision():
    # A dataset that already has a real "Flagged" column of its own
    # must not have that column silently overwritten — the generated
    # one gets a suffixed name instead.
    df = pd.DataFrame({"price": [10, 500], "Flagged": ["mine", "mine"]})

    outlier_records = [
        {"row": 1, "column": "price", "value": 500, "values": {}},
    ]

    cleaned_df, _dropped, _summary = auto_clean_dataset(
        df, [], [], [], [], outlier_records
    )

    # The real column is untouched...
    assert list(cleaned_df["Flagged"]) == ["mine", "mine"]
    # ...and RetailGuard's own flag reason lives under a different name.
    assert "price" in cleaned_df.loc[1, "Flagged (RetailGuard)"]
    assert cleaned_df.loc[0, "Flagged (RetailGuard)"] == ""


def test_a_dropped_row_is_skipped_by_later_steps():
    """
    A row that's a duplicate AND has a missing value must only be
    dropped once — the missing-value step must not waste effort (or
    raise) trying to fill a value in a row that duplicates handling
    already removed.
    """
    df = pd.DataFrame({"a": [1, 1], "b": ["x", None]})

    duplicate_records = [
        {"row": 0, "duplicate_rows": [0, 1], "values": {}},
        {"row": 1, "duplicate_rows": [0, 1], "values": {}},
    ]
    # Row 1 is the one duplicate handling will drop (row 0, the
    # lowest index in the group, is kept) — it also has a missing
    # value, which the missing-values step must not waste effort on.
    missing_records = [
        {"row": 1, "columns": ["b"], "values": {}},
    ]

    cleaned_df, dropped, _summary = auto_clean_dataset(
        df, missing_records, duplicate_records, [], [], []
    )

    assert dropped == [1]
    assert missing_records[0]["action"] == "dropped"
    assert len(cleaned_df) == 1
