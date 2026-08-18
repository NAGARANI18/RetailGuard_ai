import re
import pandas as pd


# =========================================================
# RETAIL COLUMN RULES
# =========================================================

NUMERIC_KEYWORDS = [
    "quantity",
    "qty",
    "price",
    "amount",
    "sales",
    "revenue",
    "cost",
    "discount",
    "tax",
    "total",
    "units",
    "stock"
]


DATE_KEYWORDS = [
    "date",
    "timestamp",
    "datetime"
]


def is_numeric_column(column):

    name = column.lower()

    return any(
        keyword in name
        for keyword in NUMERIC_KEYWORDS
    )


def is_date_column(column):

    name = column.lower()

    return any(
        keyword in name
        for keyword in DATE_KEYWORDS
    )


# =========================================================
# EXPECTED TYPE DETECTION
# =========================================================

def get_expected_type(column, rules=None):
    """
    A Phase 4 ValidationRule naming this exact column wins first;
    the keyword heuristic below is the fallback default, exactly as
    it always was.
    """

    if rules is not None:

        override = rules.expected_type_for(
            column
        )

        if override:
            return override

    if is_numeric_column(column):

        return "numeric"

    if is_date_column(column):

        return "date"

    return "text"


# =========================================================
# WRONG TYPE DETECTION
# =========================================================

def detect_wrong_types(df, rules=None):

    records = []

    rows = set()

    by_column = {}

    for column in df.columns:

        expected_type = get_expected_type(
            column,
            rules,
        )

        series = df[column]

        # -------------------------------------------------
        # Numeric expected
        # -------------------------------------------------

        if expected_type == "numeric":

            converted = pd.to_numeric(
                series,
                errors="coerce"
            )

            invalid_mask = (
                series.notna()
                & converted.isna()
            )

            indices = (
                series[
                    invalid_mask
                ]
                .index
                .tolist()
            )

            for index in indices:

                rows.add(int(index))

                by_column[column] = (
                    by_column.get(column, 0)
                    + 1
                )

                records.append({

                    "row": int(index),

                    "column": column,

                    "value": str(
                        series.loc[index]
                    ),

                    "expected_type": "numeric",

                    "reason":
                        "Expected numeric value"
                })

        # -------------------------------------------------
        # Date expected
        # -------------------------------------------------

        elif expected_type == "date":

            converted = pd.to_datetime(
                series,
                errors="coerce"
            )

            invalid_mask = (
                series.notna()
                & converted.isna()
            )

            indices = (
                series[
                    invalid_mask
                ]
                .index
                .tolist()
            )

            for index in indices:

                rows.add(int(index))

                by_column[column] = (
                    by_column.get(column, 0)
                    + 1
                )

                records.append({

                    "row": int(index),

                    "column": column,

                    "value": str(
                        series.loc[index]
                    ),

                    "expected_type": "date",

                    "reason":
                        "Invalid date format"
                })

    details = []

    for column, count in by_column.items():

        details.append({

            "column": column,

            "count": count
        })

    details.sort(
        key=lambda x: x["count"],
        reverse=True
    )

    return {

        "total_wrong_types":
            len(records),

        "wrong_type_row_count":
            len(rows),

        "wrong_type_row_indices":
            sorted(rows),

        "wrong_types_by_column":
            details,

        "wrong_type_records":
            records[:100]
    }


# =========================================================
# OUT-OF-RANGE DETECTION
# =========================================================

def detect_out_of_range(df, rules=None):

    records = []

    rows = set()

    by_column = {}

    for column in df.columns:

        name = column.lower()

        series = df[column]

        # Convert numeric-looking fields
        numeric_series = pd.to_numeric(
            series,
            errors="coerce"
        )

        # -------------------------------------------------
        # Phase 4: an explicit ValidationRule for this exact
        # column wins over every keyword guess below.
        # -------------------------------------------------

        custom_range = (
            rules.range_for(column)
            if rules is not None
            else None
        )

        if custom_range is not None:

            min_value, max_value = custom_range

            conditions = []

            if min_value is not None:
                conditions.append(
                    numeric_series < min_value
                )

            if max_value is not None:
                conditions.append(
                    numeric_series > max_value
                )

            if not conditions:
                continue

            mask = numeric_series.notna()

            out_of_bounds = conditions[0]

            for condition in conditions[1:]:
                out_of_bounds = out_of_bounds | condition

            mask = mask & out_of_bounds

            bound_text = (
                f"{min_value if min_value is not None else '-∞'}"
                f" – "
                f"{max_value if max_value is not None else '∞'}"
            )

            reason = f"Value must be within {bound_text}"

        # -------------------------------------------------
        # Quantity / units
        # -------------------------------------------------

        elif (
            "quantity" in name
            or "qty" in name
            or "units" in name
        ):

            mask = (
                numeric_series.notna()
                & (numeric_series < 0)
            )

            reason = "Quantity cannot be negative"

        # -------------------------------------------------
        # Price / cost / sales / revenue
        # -------------------------------------------------

        elif any(
            word in name
            for word in [
                "price",
                "amount",
                "sales",
                "revenue",
                "cost",
                "total",
                "tax"
            ]
        ):

            mask = (
                numeric_series.notna()
                & (numeric_series < 0)
            )

            reason = (
                "Financial value cannot be negative"
            )

        # -------------------------------------------------
        # Discount
        # -------------------------------------------------

        elif "discount" in name:

            mask = (
                numeric_series.notna()
                & (
                    (numeric_series < 0)
                    | (numeric_series > 100)
                )
            )

            reason = (
                "Discount must be between 0 and 100"
            )

        else:

            continue

        indices = (
            df[
                mask
            ]
            .index
            .tolist()
        )

        for index in indices:

            rows.add(int(index))

            by_column[column] = (
                by_column.get(column, 0)
                + 1
            )

            records.append({

                "row": int(index),

                "column": column,

                "value": str(
                    series.loc[index]
                ),

                "reason": reason
            })

    details = []

    for column, count in by_column.items():

        details.append({

            "column": column,

            "count": count
        })

    details.sort(
        key=lambda x: x["count"],
        reverse=True
    )

    return {

        "total_out_of_range":
            len(records),

        "out_of_range_row_count":
            len(rows),

        "out_of_range_row_indices":
            sorted(rows),

        "out_of_range_by_column":
            details,

        "out_of_range_records":
            records[:100]
    }


# =========================================================
# COMPLETE VALIDATION
# =========================================================

def validate_dataset(df, rules=None):

    wrong_types = detect_wrong_types(
        df,
        rules,
    )

    out_of_range = detect_out_of_range(
        df,
        rules,
    )

    return {

        "wrong_types":
            wrong_types,

        "out_of_range":
            out_of_range,

        "total_invalid":
            (
                wrong_types[
                    "total_wrong_types"
                ]
                +
                out_of_range[
                    "total_out_of_range"
                ]
            ),

        "invalid_row_indices":
            sorted(
                set(
                    wrong_types[
                        "wrong_type_row_indices"
                    ]
                    +
                    out_of_range[
                        "out_of_range_row_indices"
                    ]
                )
            )
    }