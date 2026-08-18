"""
RetailGuard AI
Shared runtime data root (deploy-time configurable)

Every directory this app writes to at runtime — the SQLite database,
uploaded CSVs, generated clean/error CSVs, and the scheduler's
per-branch incoming/ drop folders — lives under one root. Locally
that's just the backend/ folder itself (unchanged from how every
module used to compute its own BASE_DIR independently). In
production, RETAILGUARD_DATA_ROOT points at a single mounted
persistent disk (see render.yaml) — Render's default filesystem is
wiped on every restart/redeploy, so anything durable has to live on
that disk instead, all under one mount path.

Every route/service module that used to declare its own UPLOAD_DIR /
CLEAN_DIR / etc. now imports the same constant from here instead —
tests/conftest.py's per-test monkeypatching still works exactly the
same way (it overrides the name on each importing module, regardless
of where the value first came from).
"""

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]

DATA_ROOT = Path(
    os.environ.get("RETAILGUARD_DATA_ROOT", str(BACKEND_DIR))
)

DATA_DIR = DATA_ROOT / "data"
UPLOAD_DIR = DATA_ROOT / "uploads"
REPAIR_DIR = DATA_ROOT / "repaired"
CLEAN_DIR = REPAIR_DIR / "clean"
ERROR_DIR = REPAIR_DIR / "errors"
INCOMING_DIR = DATA_ROOT / "incoming"

for _directory in (DATA_DIR, UPLOAD_DIR, CLEAN_DIR, ERROR_DIR, INCOMING_DIR):
    _directory.mkdir(parents=True, exist_ok=True)
