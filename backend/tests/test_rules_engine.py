"""
Tests for Phase 4's rule resolution precedence: a branch-specific
rule must win over a global rule for the same column, and a global
rule must still apply to branches that have no rule of their own.
"""

import pytest

from app.models import Branch, ValidationRule
from app.services.rules_engine import get_effective_rules

pytestmark = pytest.mark.asyncio


async def test_global_rule_applies_when_no_branch_specific_rule_exists(
    db_session,
):
    branch = Branch(name="Branch A")
    db_session.add(branch)
    db_session.commit()
    db_session.refresh(branch)

    db_session.add(
        ValidationRule(
            branch_id=None,
            column_pattern="Price Each",
            rule_type="range",
            min_value=0,
            max_value=500,
        )
    )
    db_session.commit()

    effective = get_effective_rules(db_session, branch.id)

    assert effective.range_for("Price Each") == (0, 500)


async def test_branch_specific_rule_overrides_global_for_same_column(
    db_session,
):
    branch = Branch(name="Branch A")
    db_session.add(branch)
    db_session.commit()
    db_session.refresh(branch)

    db_session.add_all(
        [
            ValidationRule(
                branch_id=None,
                column_pattern="Price Each",
                rule_type="range",
                min_value=0,
                max_value=500,
            ),
            ValidationRule(
                branch_id=branch.id,
                column_pattern="Price Each",
                rule_type="range",
                min_value=0,
                max_value=10000,
            ),
        ]
    )
    db_session.commit()

    effective = get_effective_rules(db_session, branch.id)

    assert effective.range_for("Price Each") == (0, 10000), (
        "the branch-specific rule must win over the global default "
        "for the same column"
    )


async def test_another_branch_is_unaffected_by_a_branch_specific_rule(
    db_session,
):
    branch_a = Branch(name="Branch A")
    branch_b = Branch(name="Branch B")
    db_session.add_all([branch_a, branch_b])
    db_session.commit()
    db_session.refresh(branch_a)
    db_session.refresh(branch_b)

    db_session.add(
        ValidationRule(
            branch_id=branch_a.id,
            column_pattern="Price Each",
            rule_type="range",
            min_value=0,
            max_value=10000,
        )
    )
    db_session.commit()

    effective_b = get_effective_rules(db_session, branch_b.id)

    assert effective_b.range_for("Price Each") is None
