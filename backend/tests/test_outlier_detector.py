"""
Tests for outlier_detector.py's IQR detection and Phase 4's
outlier_sensitivity override.
"""

import pandas as pd

from app.services.outlier_detector import detect_outliers
from app.services.rules_engine import EffectiveRules


TIGHT_CLUSTER_WITH_ONE_OUTLIER = [50, 52, 48, 51, 49, 53, 60]


def test_default_sensitivity_flags_only_the_clear_outlier():
    df = pd.DataFrame({"Price Each": TIGHT_CLUSTER_WITH_ONE_OUTLIER})

    result = detect_outliers(df)

    flagged_rows = {r["row"] for r in result["outlier_records"]}
    assert flagged_rows == {6}  # only the 60


def test_stricter_multiplier_flags_more_points():
    df = pd.DataFrame({"Price Each": TIGHT_CLUSTER_WITH_ONE_OUTLIER})

    rules = EffectiveRules()
    rules.outlier_overrides["price each"] = 0.1  # much stricter than 1.5

    result = detect_outliers(df, rules)

    assert result["total_outliers"] > 1, (
        "a stricter multiplier must flag strictly more points than "
        "the 1.5 default, proving the override actually changes "
        "detection behavior rather than being silently ignored"
    )


def test_constant_column_never_flags_anything():
    df = pd.DataFrame({"Price Each": [10.0] * 10})

    result = detect_outliers(df)

    assert result["total_outliers"] == 0
