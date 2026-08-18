"""
RetailGuard AI
Download Routes

Every issue analysis detects is now auto-cleaned as part of
POST /analysis/{id}/clean (see app/services/auto_cleaner.py) — there
is no more manual quarantine review step, and no more accept / reject
/ correct actions. Downloads offers the cleaned dataset, and — only
when at least one record genuinely defeated an attempted fix (see
auto_cleaner.py's "unfixable") — a much smaller error report
alongside it. The full per-row "what was wrong and how it got fixed"
story for everything else still lives in the Cleaning Report page,
straight from the analysis JSON, not a separate file.

Endpoints
---------

GET  /review/download/clean/{filename}
GET  /review/download/errors/{filename}
"""

from pathlib import Path
from typing import Optional
from urllib.parse import unquote
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Dataset, User
from app.services.security import get_current_user, user_can_access_branch


router = APIRouter(
    prefix="/review",
    tags=["Review"],
)


# ============================================================
# DIRECTORIES
#
# Matches app/routes/analysis.py's CLEAN_DIR exactly — that's where
# cleaning actually writes this file now.
# ============================================================

BASE_DIR = Path(__file__).resolve().parents[2]

REPAIR_DIR = BASE_DIR / "repaired"

CLEAN_DIR = REPAIR_DIR / "clean"

ERROR_DIR = REPAIR_DIR / "errors"


for directory in (REPAIR_DIR, CLEAN_DIR, ERROR_DIR):
    directory.mkdir(parents=True, exist_ok=True)


# ============================================================
# SAFE FILENAME
# ============================================================

def safe_filename(
    filename: str,
) -> str:
    """
    Convert any filename/path received from the frontend
    into a safe basename.
    """

    if filename is None:
        return ""

    filename = unquote(
        str(filename)
    )

    filename = filename.replace(
        "\\",
        "/",
    )

    return Path(
        filename
    ).name


# ============================================================
# EXTRACT DATASET ID (Phase 1 — database layer)
# ============================================================

UUID_PREFIX_PATTERN = re.compile(
    r"^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}"
    r"-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})_"
)


def extract_dataset_id(filename: str) -> Optional[str]:
    """
    Pull the UUID dataset_id back out of a generated filename such as
    "<uuid>_Sales_January_2019_clean.csv" — the naming convention
    routes/upload.py stamps onto every uploaded file.
    """

    match = UUID_PREFIX_PATTERN.match(
        safe_filename(filename)
    )

    return match.group(1) if match else None


# ============================================================
# BRANCH ACCESS CHECK (Phase 8b — admin vs. branch separation)
# ============================================================

def ensure_branch_access(
    db: Session,
    filename: str,
    current_user: User,
) -> None:
    """
    A branch account may only download files for one of its own
    assigned branches. Filenames that don't carry a recognizable
    dataset_id have no branch to check against and are left alone.
    """

    dataset_id = extract_dataset_id(filename)

    if dataset_id is None:
        return

    dataset = (
        db.query(Dataset)
        .filter(Dataset.dataset_id == dataset_id)
        .first()
    )

    if dataset is None:
        return

    if not user_can_access_branch(db, current_user, dataset.branch_id):
        raise HTTPException(
            status_code=403,
            detail="This dataset does not belong to one of your "
            "assigned branches.",
        )


# ============================================================
# NORMALIZE DATASET BASE NAME
# ============================================================

def get_dataset_base_stem(
    filename: str,
) -> str:
    """
    Extract the real dataset stem.

    input:  abc_Sales.csv          -> abc_Sales
    input:  abc_Sales_clean.csv    -> abc_Sales
    """

    filename = safe_filename(
        filename
    )

    stem = Path(
        filename
    ).stem

    lower_stem = stem.lower()

    if lower_stem.endswith("_clean"):

        stem = stem[: -len("_clean")]

    return stem


# ============================================================
# FIND FILE BY EXACT / CASE INSENSITIVE NAME
# ============================================================

def find_file_case_insensitive(
    directory: Path,
    filename: str,
) -> Path | None:

    if not directory.exists():
        return None

    target = filename.lower()

    candidates = []

    for path in directory.glob(
        "*.csv"
    ):

        if (
            path.name.lower()
            == target
        ):

            candidates.append(
                path
            )

    if not candidates:
        return None

    candidates.sort(
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )

    return candidates[0]


# ============================================================
# FIND CLEAN FILE
# ============================================================

def find_clean_file(
    filename: str,
) -> Path:
    """
    Resolve the corresponding clean dataset.
    """

    filename = safe_filename(
        filename
    )

    if not filename:

        raise HTTPException(
            status_code=400,
            detail="A clean filename is required.",
        )

    exact_path = (
        CLEAN_DIR /
        filename
    )

    if exact_path.exists():

        return exact_path

    base_stem = get_dataset_base_stem(
        filename
    )

    expected_filename = (
        f"{base_stem}_clean.csv"
    )

    expected_path = (
        CLEAN_DIR /
        expected_filename
    )

    if expected_path.exists():

        return expected_path

    case_match = find_file_case_insensitive(
        CLEAN_DIR,
        expected_filename,
    )

    if case_match is not None:

        return case_match

    base_lower = (
        base_stem.lower()
    )

    candidates = []

    if CLEAN_DIR.exists():

        for path in CLEAN_DIR.glob(
            "*.csv"
        ):

            candidate_lower = (
                path.stem.lower()
            )

            if (
                base_lower in candidate_lower
                and candidate_lower.endswith(
                    "_clean"
                )
            ):

                candidates.append(
                    path
                )

    if candidates:

        candidates.sort(
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )

        return candidates[0]

    raise HTTPException(
        status_code=404,
        detail=(
            "Clean dataset was not found. "
            f"Requested: '{filename}'. "
            f"Expected: '{expected_filename}'. "
            f"Directory: '{CLEAN_DIR}'."
        ),
    )


# ============================================================
# FIND ERROR REPORT
# ============================================================

def find_errors_file(
    filename: str,
) -> Path:
    """
    Resolve the corresponding error report — the much smaller file
    run_cleaning() writes only when at least one record was
    genuinely unfixable (see auto_cleaner.py). No fuzzy base-stem
    fallback here the way find_clean_file() has — analysis.py always
    hands the frontend the exact filename it wrote, so an exact (or
    case-insensitive) match is all this ever needs to do.
    """

    filename = safe_filename(
        filename
    )

    if not filename:

        raise HTTPException(
            status_code=400,
            detail="An error report filename is required.",
        )

    exact_path = ERROR_DIR / filename

    if exact_path.exists():
        return exact_path

    case_match = find_file_case_insensitive(
        ERROR_DIR,
        filename,
    )

    if case_match is not None:
        return case_match

    raise HTTPException(
        status_code=404,
        detail=(
            "Error report was not found. "
            f"Requested: '{filename}'. "
            f"Directory: '{ERROR_DIR}'."
        ),
    )


# ============================================================
# DOWNLOAD CLEAN DATASET
# ============================================================

@router.get(
    "/download/clean/{filename:path}"
)
async def download_clean(
    filename: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):

    file_path = find_clean_file(
        filename
    )

    ensure_branch_access(db, file_path.name, current_user)

    return FileResponse(
        path=str(
            file_path
        ),

        media_type="text/csv",

        filename=file_path.name,
    )


# ============================================================
# DOWNLOAD ERROR REPORT
# ============================================================

@router.get(
    "/download/errors/{filename:path}"
)
async def download_errors(
    filename: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):

    file_path = find_errors_file(
        filename
    )

    ensure_branch_access(db, file_path.name, current_user)

    return FileResponse(
        path=str(
            file_path
        ),

        media_type="text/csv",

        filename=file_path.name,
    )
