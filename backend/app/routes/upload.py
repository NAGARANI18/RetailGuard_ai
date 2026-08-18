from pathlib import Path
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, Form, UploadFile, File, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.services.db_writer import record_dataset_upload
from app.services.security import require_roles, user_can_access_branch


# =========================================================
# ROUTER
# =========================================================

router = APIRouter(
    prefix="/upload",
    tags=["Upload"]
)


# =========================================================
# DIRECTORIES
# =========================================================

BASE_DIR = Path(__file__).resolve().parents[2]

UPLOAD_DIR = BASE_DIR / "uploads"

UPLOAD_DIR.mkdir(
    parents=True,
    exist_ok=True
)


# =========================================================
# UPLOAD DATASET
# =========================================================

@router.post("")
async def upload_dataset(
    file: UploadFile = File(...),
    # Optional so uploads keep working exactly as before for anyone
    # not using the branch selector yet (or for the scheduled
    # ingestion pipeline in Phase 6, which always sends one).
    branch_id: Optional[int] = Form(default=None),
    db: Session = Depends(get_db),
    # Phase 8 — uploading is a reviewer/admin action; a viewer can
    # look but not touch data.
    current_user: User = Depends(require_roles("admin", "reviewer")),
):

    # -----------------------------------------------------
    # Validate filename
    # -----------------------------------------------------

    if not file.filename:

        raise HTTPException(
            status_code=400,
            detail="No file selected."
        )

    if not file.filename.lower().endswith(".csv"):

        raise HTTPException(
            status_code=400,
            detail="Only CSV files are supported."
        )

    # -----------------------------------------------------
    # Phase 8b — a branch account can only upload into a branch it's
    # actually assigned to (an admin, or a branch account with no
    # assignments at all yet, can upload to any branch — see
    # get_assigned_branch_ids()'s permissive-default policy).
    # -----------------------------------------------------

    if not user_can_access_branch(db, current_user, branch_id):

        raise HTTPException(
            status_code=403,
            detail="You can only upload to one of your assigned "
            "branches.",
        )

    # -----------------------------------------------------
    # Generate dataset ID
    # -----------------------------------------------------

    dataset_id = str(uuid.uuid4())

    safe_filename = Path(
        file.filename
    ).name

    stored_filename = (
        f"{dataset_id}_{safe_filename}"
    )

    file_path = UPLOAD_DIR / stored_filename

    # -----------------------------------------------------
    # Save file
    # -----------------------------------------------------

    try:

        contents = await file.read()

        with open(
            file_path,
            "wb"
        ) as output:

            output.write(contents)

    except Exception as exc:

        raise HTTPException(
            status_code=500,
            detail=f"Unable to save uploaded file: {exc}"
        )

    # -----------------------------------------------------
    # PERSIST (Phase 1/3 — database layer). Additive only.
    # -----------------------------------------------------

    try:

        record_dataset_upload(
            db=db,
            dataset_id=dataset_id,
            filename=safe_filename,
            branch_id=branch_id,
            uploaded_by=current_user.email,
        )

    except Exception as exc:

        print(
            "UPLOAD PERSIST WARNING:",
            repr(exc)
        )

    # -----------------------------------------------------
    # Response
    # -----------------------------------------------------

    return {
        "success": True,

        "dataset_id": dataset_id,

        "filename": safe_filename,

        "stored_filename": stored_filename,

        "file_path": str(file_path),

        "branch_id": branch_id,
    }