from pathlib import Path
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, Form, UploadFile, File, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.paths import UPLOAD_DIR
from app.services.db_writer import record_dataset_upload
from app.services.security import require_roles, user_can_access_branch


# =========================================================
# ROUTER
# =========================================================

router = APIRouter(
    prefix="/upload",
    tags=["Upload"]
)


# Kept in sync with the frontend's own check (see MAX_UPLOAD_SIZE_BYTES
# in frontend/src/App.jsx) — that check just saves a round trip; this
# is the enforcement that actually matters, since a client-side limit
# alone can always be bypassed (curl, a modified frontend, etc.).
MAX_UPLOAD_SIZE_MB = 5
MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024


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
    # Phase 8b — a branch account can only upload into its one
    # assigned branch; an admin can upload to any branch. A branch
    # account with no branch assigned yet can't upload anywhere —
    # "every branch" is an admin-only concept, see
    # get_assigned_branch_ids().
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

        if len(contents) > MAX_UPLOAD_SIZE_BYTES:

            raise HTTPException(
                status_code=413,
                detail=(
                    f"'{safe_filename}' is "
                    f"{len(contents) / (1024 * 1024):.1f}MB — the "
                    f"limit is {MAX_UPLOAD_SIZE_MB}MB."
                ),
            )

        with open(
            file_path,
            "wb"
        ) as output:

            output.write(contents)

    except HTTPException:

        raise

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