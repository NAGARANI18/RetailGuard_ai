"""
RetailGuard AI
Validation Rules API (Phase 4 — configurable validation)
"""

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User, ValidationRule
from app.services.security import get_current_user, require_roles


router = APIRouter(prefix="/validation-rules", tags=["Validation Rules"])

VALID_RULE_TYPES = {"type", "range", "outlier_sensitivity"}
VALID_EXPECTED_TYPES = {"numeric", "date", "text"}


# =========================================================
# LIST
# =========================================================

@router.get("")
def list_rules(
    branch_id: Optional[int] = None,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """
    Omit branch_id to see every rule (global and every branch's).
    Pass it to see exactly what a given branch's uploads will use:
    its own rules plus the global defaults.
    """

    query = db.query(ValidationRule)

    if branch_id is not None:
        query = query.filter(
            (ValidationRule.branch_id == branch_id)
            | (ValidationRule.branch_id.is_(None))
        )

    rules: List[ValidationRule] = (
        query.order_by(ValidationRule.column_pattern).all()
    )

    return {
        "success": True,
        "count": len(rules),
        "rules": [rule.as_dict() for rule in rules],
    }


# =========================================================
# CREATE
# =========================================================

@router.post("")
def create_rule(
    body: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:

    column_pattern = str(
        body.get("column_pattern") or ""
    ).strip()

    rule_type = str(body.get("rule_type") or "").strip()

    if not column_pattern:
        raise HTTPException(
            status_code=422,
            detail="column_pattern is required — the exact column "
            "name this rule applies to.",
        )

    if rule_type not in VALID_RULE_TYPES:
        raise HTTPException(
            status_code=422,
            detail=(
                "rule_type must be one of: "
                f"{', '.join(sorted(VALID_RULE_TYPES))}."
            ),
        )

    rule = ValidationRule(
        branch_id=body.get("branch_id"),
        column_pattern=column_pattern,
        rule_type=rule_type,
    )

    if rule_type == "type":

        expected_type = str(
            body.get("expected_type") or ""
        ).strip()

        if expected_type not in VALID_EXPECTED_TYPES:
            raise HTTPException(
                status_code=422,
                detail=(
                    "expected_type must be one of: "
                    f"{', '.join(sorted(VALID_EXPECTED_TYPES))}."
                ),
            )

        rule.expected_type = expected_type

    elif rule_type == "range":

        min_value = body.get("min_value")
        max_value = body.get("max_value")

        if min_value is None and max_value is None:
            raise HTTPException(
                status_code=422,
                detail="A range rule needs at least a min_value or "
                "a max_value.",
            )

        rule.min_value = (
            float(min_value) if min_value is not None else None
        )
        rule.max_value = (
            float(max_value) if max_value is not None else None
        )

    elif rule_type == "outlier_sensitivity":

        multiplier = body.get("outlier_multiplier")

        if multiplier is None:
            raise HTTPException(
                status_code=422,
                detail="outlier_multiplier is required for an "
                "outlier_sensitivity rule (1.5 is the standard "
                "default — smaller is stricter).",
            )

        rule.outlier_multiplier = float(multiplier)

    db.add(rule)
    db.commit()
    db.refresh(rule)

    return {
        "success": True,
        "rule": rule.as_dict(),
    }


# =========================================================
# DELETE
# =========================================================

@router.delete("/{rule_id}")
def delete_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(require_roles("admin")),
) -> Dict[str, Any]:

    rule = (
        db.query(ValidationRule)
        .filter(ValidationRule.id == rule_id)
        .first()
    )

    if rule is None:
        raise HTTPException(
            status_code=404,
            detail=f"Validation rule {rule_id} was not found.",
        )

    db.delete(rule)
    db.commit()

    return {"success": True}
