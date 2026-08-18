from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.routes.review import router as review_router
from app.routes.upload import router as upload_router
from app.routes.analysis import router as analysis_router
from app.routes.datasets import router as datasets_router
from app.routes.branches import router as branches_router
from app.routes.ingestion import router as ingestion_router
from app.routes.audit import router as audit_router
from app.routes.validation_rules import router as validation_rules_router
from app.routes.analytics import router as analytics_router
from app.routes.auth import router as auth_router
from app.db import init_db
from app.services.scheduler import start_scheduler, stop_scheduler


# =========================================================
# FASTAPI APPLICATION
# =========================================================

app = FastAPI(
    title="RetailGuard AI",
    description="Enterprise Data Quality and Quarantine Pipeline",
    version="2.1.0",
)


# =========================================================
# DATABASE
#
# Phase 1 of the build plan: create the SQLite tables (if they don't
# already exist) once, at startup. This never touches the existing
# CSV files under uploads/ and repaired/ — it's a metadata layer that
# lives alongside them.
# =========================================================

@app.on_event("startup")
def on_startup():
    init_db()
    # Phase 6 — start polling every branch's incoming/ drop folder on
    # a schedule. See app/services/scheduler.py for the interval and
    # how to switch it to a real once-daily CronTrigger in production.
    start_scheduler()


@app.on_event("shutdown")
def on_shutdown():
    stop_scheduler()


# =========================================================
# CORS
# =========================================================

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# =========================================================
# ROUTES
# =========================================================

app.include_router(upload_router)
app.include_router(analysis_router)
app.include_router(review_router)
app.include_router(datasets_router)
app.include_router(branches_router)
app.include_router(ingestion_router)
app.include_router(audit_router)
app.include_router(validation_rules_router)
app.include_router(analytics_router)
app.include_router(auth_router)

# =========================================================
# ROOT
# =========================================================

@app.get("/")
def root():
    return {
        "status": "online",
        "application": "RetailGuard AI",
        "version": "2.0.0",
        "message": "RetailGuard AI backend is running",
    }


# =========================================================
# HEALTH CHECK
# =========================================================

@app.get("/health")
def health():
    return {
        "status": "healthy",
    }