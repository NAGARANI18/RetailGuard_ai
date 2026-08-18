import pandas as pd


def profile_dataset(df: pd.DataFrame):

    rows = len(df)
    columns = len(df.columns)

    # -----------------------------------------------------
    # Normalize blank values
    # -----------------------------------------------------

    working_df = df.copy()

    for column in working_df.columns:

        if working_df[column].dtype == "object":

            working_df[column] = (
                working_df[column]
                .astype(str)
                .replace(
                    ["", " ", "nan", "None", "null", "NULL"],
                    pd.NA
                )
            )

    # -----------------------------------------------------
    # Missing values
    # -----------------------------------------------------

    missing_by_column = (
        working_df.isna()
        .sum()
    )

    total_missing = int(
        missing_by_column.sum()
    )

    missing_details = []

    for column in working_df.columns:

        count = int(
            missing_by_column[column]
        )

        if count > 0:

            missing_details.append({
                "column": column,
                "count": count
            })

    missing_details.sort(
        key=lambda x: x["count"],
        reverse=True
    )

    # -----------------------------------------------------
    # Rows containing missing values
    # -----------------------------------------------------

    missing_row_indices = (
        working_df[
            working_df.isna().any(axis=1)
        ]
        .index
        .tolist()
    )

    # -----------------------------------------------------
    # Duplicate records
    # -----------------------------------------------------

    duplicate_mask = (
        working_df
        .duplicated(
            keep=False
        )
    )

    duplicate_row_indices = (
        working_df[
            duplicate_mask
        ]
        .index
        .tolist()
    )

    duplicate_rows = len(
        duplicate_row_indices
    )

    # -----------------------------------------------------
    # Column types
    # -----------------------------------------------------

    column_types = {}

    numeric_columns = []
    text_columns = []

    for column in df.columns:

        dtype = str(
            df[column].dtype
        )

        if pd.api.types.is_numeric_dtype(
            df[column]
        ):

            detected_type = "numeric"

            numeric_columns.append(
                column
            )

        else:

            detected_type = "text"

            text_columns.append(
                column
            )

        column_types[column] = {
            "pandas_type": dtype,
            "detected_type": detected_type
        }

    # -----------------------------------------------------
    # Return profile
    # -----------------------------------------------------

    return {

        "rows": rows,

        "columns": columns,

        "numeric_columns": len(
            numeric_columns
        ),

        "text_columns": len(
            text_columns
        ),

        "total_missing": total_missing,

        "duplicate_rows": duplicate_rows,

        "missing_by_column":
            missing_details,

        "missing_row_indices":
            [
                int(i)
                for i in missing_row_indices
            ],

        "duplicate_row_indices":
            [
                int(i)
                for i in duplicate_row_indices
            ],

        "column_types":
            column_types
    }