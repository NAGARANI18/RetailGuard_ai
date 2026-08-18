import pandas as pd


def detect_outliers(df, rules=None):

    records = []

    rows = set()

    by_column = []

    numeric_columns = []

    # -----------------------------------------------------
    # Identify numeric columns
    # -----------------------------------------------------

    for column in df.columns:

        converted = pd.to_numeric(
            df[column],
            errors="coerce"
        )

        valid_values = converted.notna().sum()

        if valid_values >= 5:

            numeric_columns.append(
                column
            )

    # -----------------------------------------------------
    # IQR detection
    # -----------------------------------------------------

    for column in numeric_columns:

        series = pd.to_numeric(
            df[column],
            errors="coerce"
        )

        series = series.dropna()

        if len(series) < 5:
            continue

        q1 = series.quantile(0.25)

        q3 = series.quantile(0.75)

        iqr = q3 - q1

        # Constant column
        if iqr == 0:
            continue

        # Phase 4: a ValidationRule can tune how strict/lenient
        # outlier detection is for this exact column — smaller
        # multiplier flags more values, larger flags fewer. 1.5 is
        # the conventional IQR default and stays the fallback.
        multiplier = (
            rules.outlier_multiplier_for(column)
            if rules is not None
            else None
        ) or 1.5

        lower_bound = (
            q1 - multiplier * iqr
        )

        upper_bound = (
            q3 + multiplier * iqr
        )

        mask = (

            pd.to_numeric(
                df[column],
                errors="coerce"
            ).notna()

            & (

                (
                    pd.to_numeric(
                        df[column],
                        errors="coerce"
                    )
                    < lower_bound
                )

                |

                (
                    pd.to_numeric(
                        df[column],
                        errors="coerce"
                    )
                    > upper_bound
                )

            )
        )

        indices = (
            df[
                mask
            ]
            .index
            .tolist()
        )

        if not indices:
            continue

        by_column.append({

            "column": column,

            "count": len(indices),

            "lower_bound":
                round(
                    float(lower_bound),
                    2
                ),

            "upper_bound":
                round(
                    float(upper_bound),
                    2
                )
        })

        for index in indices:

            rows.add(
                int(index)
            )

            records.append({

                "row":
                    int(index),

                "column":
                    column,

                "value":
                    df.loc[
                        index,
                        column
                    ],

                "reason":
                    "Statistical outlier",

                "lower_bound":
                    round(
                        float(lower_bound),
                        2
                    ),

                "upper_bound":
                    round(
                        float(upper_bound),
                        2
                    )
            })

    by_column.sort(
        key=lambda x: x["count"],
        reverse=True
    )

    return {

        "total_outliers":
            len(records),

        "outlier_row_count":
            len(rows),

        "outlier_row_indices":
            sorted(rows),

        "outliers_by_column":
            by_column,

        "outlier_records":
            records[:100]
    }