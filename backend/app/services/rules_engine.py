"""
RetailGuard AI
Rules Engine (Phase 4 — configurable validation)

Resolves the ValidationRule rows relevant to one branch into three
plain lookup dicts that validator.py / outlier_detector.py can check
before falling back to their built-in keyword heuristics. Kept
entirely separate from those detectors so neither has to import
SQLAlchemy or know what a "branch" is — they just receive dicts.
"""

from typing import Any, Dict, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import ValidationRule


class EffectiveRules:
    """
    type_overrides:     {column_pattern_lower: "numeric" | "date" | "text"}
    range_overrides:    {column_pattern_lower: (min_value, max_value)}
    outlier_overrides:  {column_pattern_lower: multiplier}
    """

    def __init__(self):
        self.type_overrides: Dict[str, str] = {}
        self.range_overrides: Dict[str, Tuple[Optional[float], Optional[float]]] = {}
        self.outlier_overrides: Dict[str, float] = {}

    def expected_type_for(self, column: str) -> Optional[str]:
        return self.type_overrides.get(column.strip().lower())

    def range_for(self, column: str):
        return self.range_overrides.get(column.strip().lower())

    def outlier_multiplier_for(self, column: str) -> Optional[float]:
        return self.outlier_overrides.get(column.strip().lower())


def get_effective_rules(
    db: Session,
    branch_id: Optional[int],
) -> EffectiveRules:
    """
    Global rules (branch_id IS NULL) apply to everyone. A branch-
    specific rule for the same column_pattern overrides the global
    one for that branch only — branch-specific rules are applied
    after global ones, in the loop below, so they win the dict
    assignment.
    """

    effective = EffectiveRules()

    query = db.query(ValidationRule).filter(
        (ValidationRule.branch_id.is_(None))
        | (ValidationRule.branch_id == branch_id)
        if branch_id is not None
        else ValidationRule.branch_id.is_(None)
    )

    rules = query.order_by(
        # NULL (global) first, so a real branch_id row processed
        # after it in the loop below overwrites the global default.
        ValidationRule.branch_id.is_(None).desc()
    ).all()

    for rule in rules:

        key = (rule.column_pattern or "").strip().lower()

        if not key:
            continue

        if rule.rule_type == "type" and rule.expected_type:
            effective.type_overrides[key] = rule.expected_type

        elif rule.rule_type == "range":
            effective.range_overrides[key] = (
                rule.min_value,
                rule.max_value,
            )

        elif (
            rule.rule_type == "outlier_sensitivity"
            and rule.outlier_multiplier
        ):
            effective.outlier_overrides[key] = (
                rule.outlier_multiplier
            )

    return effective
