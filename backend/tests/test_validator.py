"""
Tests for validator.py's keyword-based defaults and Phase 4's
ValidationRule overrides.
"""

import pandas as pd
import pytest

from app.services.validator import (
    detect_out_of_range,
    detect_wrong_types,
    get_expected_type,
)
from app.services.rules_engine import EffectiveRules


def test_default_numeric_keyword_detection():
    assert get_expected_type("Price Each") == "numeric"
    assert get_expected_type("Quantity Ordered") == "numeric"
    assert get_expected_type("Order Date") == "date"
    assert get_expected_type("Product") == "text"


def test_wrong_type_flags_non_numeric_value_in_numeric_column():
    df = pd.DataFrame(
        {
            "Price Each": ["9.99", "not-a-number", "4.50"],
        }
    )

    result = detect_wrong_types(df)

    assert result["total_wrong_types"] == 1
    assert result["wrong_type_records"][0]["row"] == 1


def test_default_range_rule_only_rejects_negative_price():
    df = pd.DataFrame(
        {
            "Price Each": [10.0, -5.0, 9999.0],
        }
    )

    result = detect_out_of_range(df)

    # Only the negative one — 9999 is unusual but not caught by the
    # default keyword rule, which only checks "not negative".
    assert result["total_out_of_range"] == 1
    assert result["out_of_range_records"][0]["row"] == 1


def test_custom_range_rule_overrides_the_keyword_default():
    df = pd.DataFrame(
        {
            "Price Each": [10.0, -5.0, 9999.0],
        }
    )

    rules = EffectiveRules()
    rules.range_overrides["price each"] = (0.0, 1000.0)

    result = detect_out_of_range(df, rules)

    # Now both the negative AND the 9999 value should be caught.
    flagged_rows = {r["row"] for r in result["out_of_range_records"]}
    assert flagged_rows == {1, 2}


def test_type_rule_overrides_a_column_that_would_default_to_numeric():
    df = pd.DataFrame(
        {
            "Quantity Ordered": ["ABC-100", "ABC-200", "ABC-300"],
        }
    )

    # Without a rule, "Quantity Ordered" defaults to numeric and
    # every one of these values would be flagged as wrong-type.
    default_result = detect_wrong_types(df)
    assert default_result["total_wrong_types"] == 3

    rules = EffectiveRules()
    rules.type_overrides["quantity ordered"] = "text"

    overridden_result = detect_wrong_types(df, rules)
    assert overridden_result["total_wrong_types"] == 0
