import {
  useEffect,
  useRef,
  useState,
} from "react";

import "./App.css";

import AppShell from "./components/AppShell";
import UploadPage from "./components/UploadPage";
import Preprocessing from "./components/Preprocessing";
import LoadingPage from "./components/LoadingPage";
import Dashboard from "./components/Dashboard";
import IssueDetails from "./components/IssueDetails";
import Downloads from "./components/Downloads";
import IngestionStatus from "./components/IngestionStatus";
import ValidationRules from "./components/ValidationRules";
import QualityTrends from "./components/QualityTrends";
import Login from "./components/Login";
import UserManagement from "./components/UserManagement";
import AdminQueue from "./components/AdminQueue";
import BranchComparison from "./components/BranchComparison";
import BranchDatasets from "./components/BranchDatasets";

import * as helpers from "./utils/dataHelpers";
import {
  AUTH_CHANGED_EVENT,
  clearSession,
  getStoredUser,
  getToken,
  installAuthFetch,
} from "./utils/authClient";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

// Kept in sync with the backend's own limit (see MAX_UPLOAD_SIZE_BYTES
// in app/routes/upload.py) — rejecting an oversized file here saves a
// round trip, but the backend still enforces this itself since a
// client-side check alone can always be bypassed.
const MAX_UPLOAD_SIZE_MB = 5;
const MAX_UPLOAD_SIZE_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024;

// Installed once, at module load — before any component has a chance
// to fire its first fetch() — so every request this app makes to its
// own backend already carries the current session's Bearer token.
installAuthFetch();

const { parseCSVText, triggerDownload } = helpers;

// Maps a Dashboard "Issue Distribution" display name to the matching
// key in analysis.details — where the row-level cleaning records for
// that category live (each one now carrying an "action" and
// "cleaned_value" from the auto-cleaner, replacing the old manual
// quarantine review workflow).
const ISSUE_NAME_TO_DETAILS_KEY = {
  "Missing Values": "missing",
  "Wrong Data Types": "wrong_types",
  Duplicates: "duplicates",
  "Out of Range": "out_of_range",
  "Statistical Outliers": "outliers",
  "Data Anomalies": "anomalies",
};


// =========================================================
// MAIN APP
// =========================================================

function App() {
  const fileInputRef = useRef(null);

  const [activePage, setActivePage] = useState("upload");

  // =======================================================
  // AUTH (Phase 8)
  // =======================================================

  // Seeded from localStorage so a refresh doesn't flash the login
  // screen for someone who's already signed in; validated against
  // /auth/me below in case the role changed (or the account was
  // deactivated) since the token was issued.
  const [currentUser, setCurrentUser] = useState(() => getStoredUser());
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const validateSession = async () => {
      if (!getToken()) {
        if (!cancelled) setAuthChecked(true);
        return;
      }

      try {
        const response = await fetch(`${API_BASE_URL}/auth/me`);

        if (!response.ok) {
          throw new Error("Session expired.");
        }

        const data = await response.json();

        if (!cancelled) {
          setCurrentUser(data.user);
        }
      } catch {
        clearSession();
        if (!cancelled) setCurrentUser(null);
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    };

    validateSession();

    // The fetch interceptor clears the stored session on any 401
    // (a token that expires mid-session, or gets invalidated
    // elsewhere) — this keeps currentUser in sync with that without
    // every individual fetch call needing to know about auth at all.
    const handleAuthChanged = () => {
      const stored = getStoredUser();
      setCurrentUser(stored);
    };

    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChanged);

    return () => {
      cancelled = true;
      window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChanged);
    };
  }, []);

  const handleAuthenticated = (user) => {
    setCurrentUser(user);

    // Phase 8b — admin and branch accounts land on different home
    // bases: an admin's real job starts at the review queue, not
    // the upload screen; a branch account's starts at its own
    // dataset list.
    setActivePage(user?.role === "admin" ? "admin-queue" : "branch-datasets");
  };

  const handleLogout = () => {
    clearSession();
    setCurrentUser(null);
    setActivePage("upload");
  };

  const isAdmin = currentUser?.role === "admin";
  const canReview =
    currentUser?.role === "admin" || currentUser?.role === "reviewer";

  const [file, setFile] = useState(null);
  const [dataset, setDataset] = useState(null);
  const [analysis, setAnalysis] = useState(null);

  // The dataset waiting on the Preprocessing screen — set the moment
  // an upload succeeds (or an admin picks "Analyze" from the queue,
  // or "Re-analyze" from the dashboard), read back when Apply
  // actually kicks analysis off.
  const [pendingDatasetId, setPendingDatasetId] = useState(null);
  const [pendingFilename, setPendingFilename] = useState("");

  // =======================================================
  // BRANCHES (Phase 3)
  // =======================================================

  const [branches, setBranches] = useState([]);
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [newBranchName, setNewBranchName] = useState("");

  // The uploaded CSV is the authoritative source for the original
  // record count.
  const [sourceRowCount, setSourceRowCount] = useState(0);

  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [loadingStep, setLoadingStep] = useState(0);

  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  // =======================================================
  // CLEANING REPORT (replaces quarantine review — Phase X)
  //
  // One issue category's row-level records at a time, each already
  // carrying the auto-cleaner's action ("filled" / "coerced" /
  // "clipped" / "dropped" / "kept_first_occurrence" / "flagged") and
  // cleaned_value, straight from analysis.details.
  // =======================================================

  const [selectedIssue, setSelectedIssue] = useState(null);
  const [issueDetailRecords, setIssueDetailRecords] = useState([]);

  // =======================================================
  // LOADING STEPS
  // =======================================================

  const loadingSteps = [
    "Loading dataset",
    "Profiling columns",
    "Detecting issues",
    "Auto-cleaning rows",
    "Writing clean dataset",
    "Generating report",
  ];


  // =======================================================
  // BRANCHES (Phase 3)
  // =======================================================

  const fetchBranches = async () => {
    setBranchesLoading(true);

    try {
      const response = await fetch(
        `${API_BASE_URL}/branches`
      );

      if (!response.ok) {
        throw new Error(
          "Unable to load branches."
        );
      }

      const data = await response.json();

      const list = Array.isArray(data?.branches)
        ? data.branches
        : [];

      setBranches(list);

      // Keep whatever the reviewer already picked; only default to
      // the first branch when nothing is selected yet.
      if (!selectedBranchId && list.length > 0) {
        setSelectedBranchId(
          String(list[0].id)
        );
      }
    } catch (err) {
      console.warn(
        "FETCH BRANCHES FAILED:",
        err
      );
    } finally {
      setBranchesLoading(false);
    }
  };


  const createBranch = async () => {
    const name = newBranchName.trim();

    if (!name) {
      return;
    }

    try {
      const response = await fetch(
        `${API_BASE_URL}/branches`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ name }),
        }
      );

      if (!response.ok) {
        let message = "Unable to create branch.";

        try {
          const data = await response.json();
          message = data.detail || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const data = await response.json();

      setNewBranchName("");

      await fetchBranches();

      if (data?.branch?.id) {
        setSelectedBranchId(
          String(data.branch.id)
        );
      }
    } catch (err) {
      setError(
        err.message || "Unable to create branch."
      );
    }
  };


  useEffect(() => {
    // Runs once on mount, and again right after login — branches are
    // a protected endpoint now (Phase 8), so fetching before a user
    // is actually signed in would just 401. Re-fetched explicitly
    // afterward too (e.g. after creating a new one), not on every
    // render.
    if (!currentUser) {
      return;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchBranches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);


  // =======================================================
  // FILE SELECTION
  // =======================================================

  const resetAnalysisState = () => {
    setDataset(null);
    setAnalysis(null);
    setSourceRowCount(0);

    setSelectedIssue(null);
    setIssueDetailRecords([]);

    setProgress(0);
    setLoadingStep(0);

    setSuccessMessage("");
  };


  const handleFileChange = (event) => {
    const selectedFile =
      event.target.files?.[0];

    if (!selectedFile) {
      return;
    }

    if (
      !selectedFile.name
        .toLowerCase()
        .endsWith(".csv")
    ) {
      setError(
        "Please select a CSV file."
      );

      return;
    }

    if (selectedFile.size > MAX_UPLOAD_SIZE_BYTES) {
      setError(
        `"${selectedFile.name}" is ${(
          selectedFile.size /
          (1024 * 1024)
        ).toFixed(1)}MB — the limit is ${MAX_UPLOAD_SIZE_MB}MB.`
      );

      return;
    }

    setError("");
    setFile(selectedFile);

    resetAnalysisState();

    setActivePage("upload");
  };


  // =======================================================
  // DRAG AND DROP
  // =======================================================

  const handleDrop = (event) => {
    event.preventDefault();

    const droppedFile =
      event.dataTransfer.files?.[0];

    if (!droppedFile) {
      return;
    }

    if (
      !droppedFile.name
        .toLowerCase()
        .endsWith(".csv")
    ) {
      setError(
        "Only CSV files are supported."
      );

      return;
    }

    if (droppedFile.size > MAX_UPLOAD_SIZE_BYTES) {
      setError(
        `"${droppedFile.name}" is ${(
          droppedFile.size /
          (1024 * 1024)
        ).toFixed(1)}MB — the limit is ${MAX_UPLOAD_SIZE_MB}MB.`
      );

      return;
    }

    setError("");
    setFile(droppedFile);

    resetAnalysisState();

    setActivePage("upload");
  };


  const handleDragOver = (event) => {
    event.preventDefault();
  };


  // =======================================================
  // LOADING PROGRESS
  // =======================================================

  useEffect(() => {
    if (!loading) {
      return;
    }

    let cancelled = false;

    const timer = setInterval(() => {
      if (cancelled) {
        return;
      }

      setProgress((previous) => {
        if (previous >= 92) {
          return previous;
        }

        const next =
          previous +
          Math.floor(
            Math.random() * 7
          ) +
          2;

        return Math.min(
          next,
          92
        );
      });

      setLoadingStep((previous) => {
        if (
          previous >=
          loadingSteps.length - 1
        ) {
          return previous;
        }

        return previous + 1;
      });
    }, 900);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [loading, loadingSteps.length]);


  // =======================================================
  // UPLOAD + ANALYZE (auto-cleans in place — no quarantine step)
  // =======================================================

  const pollAnalysisJob = async (jobId) => {
    let job = null;

    // Polled at a fixed interval rather than exponential backoff —
    // analysis jobs are seconds, not minutes, so simplicity wins.
    for (let attempt = 0; attempt < 150; attempt += 1) {
      const jobResponse = await fetch(
        `${API_BASE_URL}/analysis/jobs/${jobId}`
      );

      if (!jobResponse.ok) {
        throw new Error("Lost track of the analysis job.");
      }

      job = await jobResponse.json();

      if (job.status === "completed" || job.status === "failed") {
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    if (!job || job.status !== "completed") {
      throw new Error(job?.error || "Analysis did not complete.");
    }

    return job.result;
  };


  const handleAnalyze = async () => {
    if (!file) {
      setError(
        "Please select a CSV file first."
      );

      return;
    }

    setLoading(true);
    setError("");

    resetAnalysisState();

    try {
      // The uploaded CSV is the single source of truth for total records.
      const sourceMatrix = parseCSVText(await file.text());
      setSourceRowCount(Math.max(0, sourceMatrix.length - 1));

      // ---------------------------------------------------
      // STEP 1: UPLOAD
      // ---------------------------------------------------

      const formData = new FormData();

      formData.append("file", file);

      if (selectedBranchId) {
        formData.append("branch_id", selectedBranchId);
      }

      const uploadResponse = await fetch(
        `${API_BASE_URL}/upload`,
        {
          method: "POST",
          body: formData,
        }
      );

      if (!uploadResponse.ok) {
        let message = "Unable to upload dataset.";

        try {
          const data = await uploadResponse.json();
          message = data.detail || data.message || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const uploadData = await uploadResponse.json();

      setDataset(uploadData);

      const datasetId =
        uploadData.dataset_id ||
        uploadData.id ||
        uploadData.file_id;

      if (!datasetId) {
        throw new Error(
          "Upload succeeded, but FastAPI did not return a dataset_id."
        );
      }

      // ---------------------------------------------------
      // Phase 8b: a branch account's job stops at "uploaded" — only
      // an admin decides when it actually gets analyzed (the Admin
      // Queue page). The backend already 403s a reviewer's attempt
      // to call /analysis/{id}/start, so this isn't just cosmetic —
      // it's what makes the resulting UI make sense instead of
      // just failing loudly one step later.
      // ---------------------------------------------------

      if (!isAdmin) {
        setSuccessMessage(
          `"${file.name}" was uploaded. An admin will review and ` +
            "analyze it before it appears in your dashboard."
        );

        setActivePage("branch-datasets");

        return;
      }

      // ---------------------------------------------------
      // Uploaded — analyze it (detect only; cleaning is a separate,
      // deliberate step an admin runs from the Preprocessing screen
      // after actually seeing what was found).
      // ---------------------------------------------------

      const startResponse = await fetch(
        `${API_BASE_URL}/analysis/${datasetId}/start`,
        { method: "POST" }
      );

      if (!startResponse.ok) {
        let message = "Analysis failed.";

        try {
          const data = await startResponse.json();
          message = data.detail || data.message || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const { job_id: jobId } = await startResponse.json();

      const analysisData = await pollAnalysisJob(jobId);

      setProgress(100);
      setLoadingStep(loadingSteps.length - 1);

      await new Promise((resolve) => setTimeout(resolve, 500));

      setAnalysis(analysisData);

      setActivePage("dashboard");
    } catch (err) {
      console.error("PIPELINE ERROR:", err);

      if (
        err instanceof TypeError &&
        err.message === "Failed to fetch"
      ) {
        setError(
          "Unable to connect to FastAPI. Make sure the backend is running on http://127.0.0.1:8000."
        );
      } else {
        setError(
          err.message ||
            "Something went wrong while processing the dataset."
        );
      }
    } finally {
      setLoading(false);
    }
  };


  // =======================================================
  // GO TO PREPROCESSING
  //
  // The single entry point onto the Preprocessing screen, no matter
  // where it's reached from: "Configure & Apply Cleaning" on the
  // Dashboard, or "Clean" on a still-pending dataset in the Admin
  // Queue. If the dataset wasn't just analyzed in *this* browser
  // session (e.g. reached from the Admin Queue for something
  // detected earlier), fetch that detection result first — Apply
  // needs it to merge the cleaning result into.
  // =======================================================

  const goToPreprocessing = async (datasetId, filename) => {
    setPendingDatasetId(datasetId);
    setPendingFilename(filename);
    setError("");

    if (analysis?.dataset?.dataset_id !== datasetId) {
      try {
        const response = await fetch(
          `${API_BASE_URL}/analysis/${datasetId}/latest-detect`
        );

        if (response.ok) {
          const data = await response.json();
          setAnalysis(data.result);
          setDataset(
            data.result?.dataset || { dataset_id: datasetId, filename }
          );
        }
      } catch (err) {
        console.warn(
          "Unable to load prior analysis for preprocessing:",
          err
        );
      }
    }

    setActivePage("preprocessing");
  };


  // =======================================================
  // RE-ANALYZE — re-runs detection for the current dataset
  // =======================================================

  const handleReanalyze = async () => {
    const datasetId =
      dataset?.dataset_id || analysis?.dataset?.dataset_id;

    if (!datasetId) {
      setActivePage("upload");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const startResponse = await fetch(
        `${API_BASE_URL}/analysis/${datasetId}/start`,
        { method: "POST" }
      );

      if (!startResponse.ok) {
        let message = "Analysis failed.";

        try {
          const data = await startResponse.json();
          message = data.detail || data.message || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const { job_id: jobId } = await startResponse.json();

      const analysisData = await pollAnalysisJob(jobId);

      setAnalysis(analysisData);
      setActivePage("dashboard");
    } catch (err) {
      console.error("RE-ANALYZE ERROR:", err);

      setError(
        err.message || "Something went wrong while re-analyzing."
      );
    } finally {
      setLoading(false);
    }
  };


  // =======================================================
  // ADMIN DETECT — Admin Queue's entry point for a dataset that
  // hasn't been analyzed at all yet (status "uploaded"). Runs
  // detection and lands on the Dashboard so the admin actually sees
  // what was found before deciding how to clean it — mirrors
  // handleAnalyze's post-upload behavior, but for a dataset that was
  // uploaded by a branch account in an earlier session.
  // =======================================================

  const handleAdminDetect = async (datasetId, filename) => {
    setLoading(true);
    setError("");

    try {
      setDataset({ dataset_id: datasetId, filename });

      const startResponse = await fetch(
        `${API_BASE_URL}/analysis/${datasetId}/start`,
        { method: "POST" }
      );

      if (!startResponse.ok) {
        let message = "Analysis failed.";

        try {
          const data = await startResponse.json();
          message = data.detail || data.message || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const { job_id: jobId } = await startResponse.json();

      const analysisData = await pollAnalysisJob(jobId);

      setAnalysis(analysisData);
      setActivePage("dashboard");
    } catch (err) {
      console.error("ADMIN DETECT ERROR:", err);

      setError(
        err.message ||
          "Something went wrong while analyzing this dataset."
      );
    } finally {
      setLoading(false);
    }
  };


  // =======================================================
  // CONFIGURE CLEANING — Dashboard's CTA into Preprocessing for
  // whichever dataset is currently loaded.
  // =======================================================

  const handleConfigureCleaning = () => {
    const datasetId =
      dataset?.dataset_id || analysis?.dataset?.dataset_id;

    const filename =
      dataset?.filename || analysis?.dataset?.filename || file?.name;

    if (!datasetId) {
      setError("No dataset to configure cleaning for.");
      return;
    }

    goToPreprocessing(datasetId, filename);
  };


  // =======================================================
  // APPLY PREPROCESSING — actually runs cleaning
  //
  // Reads pendingDatasetId/pendingFilename (set by goToPreprocessing)
  // and starts the cleaning job with whatever options the
  // Preprocessing screen collected. The clean result deliberately
  // doesn't repeat summary/issue_distribution/column_quality — it's
  // merged into the existing `analysis` (already populated by
  // goToPreprocessing, one way or another) rather than replacing it.
  // =======================================================

  const handleApplyPreprocessing = async (options) => {
    if (!pendingDatasetId) {
      setError("No dataset is waiting for preprocessing.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const startResponse = await fetch(
        `${API_BASE_URL}/analysis/${pendingDatasetId}/clean/start`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(options),
        }
      );

      if (!startResponse.ok) {
        let message = "Cleaning failed.";

        try {
          const data = await startResponse.json();
          message = data.detail || data.message || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const { job_id: jobId } = await startResponse.json();

      const cleanData = await pollAnalysisJob(jobId);

      setDataset(
        cleanData?.dataset || {
          dataset_id: pendingDatasetId,
          filename: pendingFilename,
        }
      );

      setAnalysis((previous) => {
        const mergedDetails = { ...(previous?.details || {}) };

        Object.keys(cleanData?.details || {}).forEach((key) => {
          mergedDetails[key] = {
            ...(mergedDetails[key] || {}),
            ...cleanData.details[key],
          };
        });

        return {
          ...previous,
          ...cleanData,
          details: mergedDetails,
        };
      });

      setSuccessMessage(
        `"${pendingFilename}" cleaned using your preprocessing ` +
          "settings."
      );

      setPendingDatasetId(null);
      setPendingFilename("");

      setActivePage("dashboard");
    } catch (err) {
      console.error("APPLY PREPROCESSING ERROR:", err);

      setError(
        err.message ||
          "Something went wrong while cleaning this dataset."
      );
    } finally {
      setLoading(false);
    }
  };


  // =======================================================
  // BRANCH DATASETS — OPEN AN ALREADY-ANALYZED DATASET
  // (Phase 8b — what a branch account's "My Datasets" page uses once
  // an admin has approved one of its uploads)
  // =======================================================

  const handleOpenAnalyzedDataset = async (dataset) => {
    setLoading(true);
    setError("");

    resetAnalysisState();

    try {
      const response = await fetch(
        `${API_BASE_URL}/analysis/latest/${dataset.dataset_id}`
      );

      if (!response.ok) {
        if (response.status === 404) {
          throw new Error(
            "This dataset hasn't been analyzed by an admin yet."
          );
        }

        throw new Error("Unable to load this dataset's results.");
      }

      const job = await response.json();
      const analysisData = job.result;

      setDataset(
        analysisData?.dataset || {
          dataset_id: dataset.dataset_id,
          filename: dataset.filename,
        }
      );

      setSourceRowCount(
        Math.max(0, Number(analysisData?.summary?.rows) || 0)
      );

      setAnalysis(analysisData);

      setActivePage("dashboard");
    } catch (err) {
      console.error("OPEN DATASET ERROR:", err);

      setError(
        err.message || "Unable to load this dataset's results."
      );
    } finally {
      setLoading(false);
    }
  };


  // =======================================================
  // NEW DATASET
  // =======================================================

  const handleNewDataset = () => {
    setFile(null);

    resetAnalysisState();

    setError("");

    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    setActivePage("upload");
  };


  // =======================================================
  // NAVIGATION
  // =======================================================

  const navigate = (page) => {
    setError("");
    setActivePage(page);
  };


  // =======================================================
  // DASHBOARD DERIVED VALUES
  //
  // Analysis auto-cleans everything itself now, in one pass — there
  // is no more manual review that could change these values after
  // the fact, so (unlike the old quarantine-review-era code this
  // replaced) these are just straight reads off `analysis`, not a
  // live recomputation kept in sync with in-progress review actions.
  // =======================================================

  const summary = analysis?.summary || {};
  const issues = analysis?.issues || {};
  const details = analysis?.details || {};

  const qualityScore = Number(summary.quality_score ?? 0);

  // Completeness / validity / uniqueness — the three pillars
  // quality_score is itself just the average of. Outliers are
  // deliberately excluded (see analysis.py) so this never contradicts
  // auto_cleaner's "flagged, not necessarily wrong" treatment of them.
  const qualityBreakdown = summary.quality_breakdown || null;

  const totalRows =
    sourceRowCount > 0
      ? sourceRowCount
      : Number(summary.rows ?? 0);

  const totalColumns = Number(summary.columns ?? 0);

  const affectedRows = Number(summary.affected_rows ?? 0);

  // Detection and cleaning are two separate steps now — this is
  // false the moment analysis finishes (only "summary"/"issues" are
  // populated yet) and only becomes true once the Preprocessing
  // screen's Apply has actually run and produced a clean file.
  const isCleaned = Boolean(analysis?.clean_file);

  const cleanRows = Number(analysis?.clean_rows ?? 0);

  const droppedRowCount = Number(analysis?.dropped_row_count ?? 0);

  // Only the rows an active fix genuinely couldn't resolve — never
  // the full set of detected issues. Zero (and analysis?.error_file
  // is null) whenever nothing was unfixable.
  const errorRowCount = Number(analysis?.error_row_count ?? 0);

  const totalIssues = Object.values(issues).reduce(
    (sum, value) => sum + Number(value || 0),
    0
  );

  const issueDistribution = Array.isArray(analysis?.issue_distribution)
    ? analysis.issue_distribution
    : [];

  const columnQuality = Array.isArray(analysis?.column_quality)
    ? analysis.column_quality
    : [];


  // =======================================================
  // VIEW DETAILS — the cleaning report for one issue category
  // =======================================================

  const handleViewDetails = (issueName) => {
    const key = ISSUE_NAME_TO_DETAILS_KEY[issueName];
    const bucket = key ? details[key] : null;
    const records = Array.isArray(bucket?.records) ? bucket.records : [];

    setSelectedIssue(issueName);
    setIssueDetailRecords(records);
    setActivePage("issue-details");
  };


  // =======================================================
  // DOWNLOAD
  //
  // Both files are backend-generated the moment analysis finishes —
  // fetched (not window.open()'d, so the session's Bearer token
  // actually gets attached — window.open() can't carry a custom
  // header) and handed to the browser as a blob.
  // =======================================================

  const downloadCSV = async (type = "clean") => {
    const backendFile =
      type === "errors" ? analysis?.error_file : analysis?.clean_file;

    if (!backendFile) {
      setError("This file isn't available yet.");
      return;
    }

    setError("");

    try {
      // The backend only ever serves this through
      // /review/download/{clean|errors}/{filename} — there's no
      // static file mount for the "repaired/..." path backendFile
      // actually contains, so that path alone is never fetchable.
      const filename = backendFile.split("/").pop();

      const downloadUrl = backendFile.startsWith("http")
        ? backendFile
        : `${API_BASE_URL}/review/download/${type}/${encodeURIComponent(
            filename
          )}`;

      const response = await fetch(downloadUrl);

      if (!response.ok) {
        throw new Error(`Unable to download file (${response.status}).`);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);

      // A proper, human-readable name — the original filename plus
      // what this file actually is — instead of the raw storage
      // name on disk, which is prefixed with the internal dataset
      // UUID (e.g. "48ca6a67-..._Sales_January_2019_clean.csv").
      const originalName =
        analysis?.dataset?.filename || dataset?.filename || "dataset.csv";
      const baseName = originalName.replace(/\.csv$/i, "");
      const suggestedName =
        type === "errors"
          ? `${baseName}_errors.csv`
          : `${baseName}_clean.csv`;

      triggerDownload(url, suggestedName);

      URL.revokeObjectURL(url);

      setSuccessMessage(
        type === "errors"
          ? "Error report downloaded successfully."
          : "Clean CSV downloaded successfully."
      );
    } catch (err) {
      console.error("DOWNLOAD ERROR:", err);

      setError(err.message || "Unable to download file.");
    }
  };


  const ctx = {
    fileInputRef,
    activePage,
    setActivePage,
    currentUser,
    isAdmin,
    canReview,
    handleLogout,
    file,
    setFile,
    dataset,
    setDataset,
    analysis,
    setAnalysis,
    sourceRowCount,
    pendingDatasetId,
    pendingFilename,
    branches,
    fetchBranches,
    selectedBranchId,
    setSelectedBranchId,
    branchesLoading,
    newBranchName,
    setNewBranchName,
    createBranch,
    loading,
    setLoading,
    progress,
    setProgress,
    loadingStep,
    setLoadingStep,
    error,
    setError,
    successMessage,
    setSuccessMessage,
    selectedIssue,
    setSelectedIssue,
    issueDetailRecords,
    setIssueDetailRecords,
    loadingSteps,
    resetAnalysisState,
    handleFileChange,
    handleDrop,
    handleDragOver,
    handleAnalyze,
    handleReanalyze,
    handleAdminDetect,
    goToPreprocessing,
    handleConfigureCleaning,
    handleApplyPreprocessing,
    handleOpenAnalyzedDataset,
    handleNewDataset,
    navigate,
    handleViewDetails,
    downloadCSV,
    summary,
    issues,
    details,
    qualityScore,
    qualityBreakdown,
    totalRows,
    totalColumns,
    affectedRows,
    isCleaned,
    cleanRows,
    droppedRowCount,
    errorRowCount,
    totalIssues,
    issueDistribution,
    columnQuality,
  };

  const pageContent = loading ? (
    <LoadingPage ctx={ctx} />
  ) : (
    <>
      {activePage === "upload" && <UploadPage ctx={ctx} />}
      {activePage === "preprocessing" && isAdmin && <Preprocessing ctx={ctx} />}
      {activePage === "dashboard" && (analysis ? <Dashboard ctx={ctx} /> : <UploadPage ctx={ctx} />)}
      {activePage === "issue-details" && <IssueDetails ctx={ctx} />}
      {activePage === "downloads" && <Downloads ctx={ctx} />}
      {activePage === "ingestion" && <IngestionStatus ctx={ctx} />}
      {activePage === "validation-rules" && <ValidationRules ctx={ctx} />}
      {activePage === "quality-trends" && <QualityTrends ctx={ctx} />}
      {activePage === "users" && isAdmin && <UserManagement ctx={ctx} />}
      {activePage === "admin-queue" && isAdmin && <AdminQueue ctx={ctx} />}
      {activePage === "branch-comparison" && isAdmin && <BranchComparison ctx={ctx} />}
      {activePage === "branch-datasets" && <BranchDatasets ctx={ctx} />}
    </>
  );

  // Every route except /auth/* and /health requires a logged-in user
  // (Phase 8) — mirror that at the UI level too, so nobody sees a
  // shell full of 401s while the session check above is still
  // resolving, or after logging out.
  if (!authChecked) {
    return null;
  }

  if (!currentUser) {
    return <Login onAuthenticated={handleAuthenticated} />;
  }

  return <AppShell ctx={ctx}>{pageContent}</AppShell>;
}

export default App;
