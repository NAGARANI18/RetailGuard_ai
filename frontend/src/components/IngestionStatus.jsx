import { useEffect, useState } from "react";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

function formatTimestamp(value) {
  if (!value) {
    return "—";
  }

  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

function IngestionStatus({ ctx }) {
  const canReview = ctx?.canReview ?? false;

  const [status, setStatus] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const [lastRunResult, setLastRunResult] = useState(null);

  const loadStatus = async () => {
    setLoading(true);
    setError("");

    try {
      const [statusResponse, jobsResponse] = await Promise.all([
        fetch(`${API_BASE_URL}/ingestion/status`),
        fetch(`${API_BASE_URL}/ingestion/jobs`),
      ]);

      if (!statusResponse.ok || !jobsResponse.ok) {
        throw new Error("Unable to load ingestion status.");
      }

      const statusData = await statusResponse.json();
      const jobsData = await jobsResponse.json();

      setStatus(statusData);
      setJobs(Array.isArray(jobsData?.jobs) ? jobsData.jobs : []);
    } catch (err) {
      setError(err.message || "Unable to load ingestion status.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadStatus();
  }, []);

  const runNow = async () => {
    setRunning(true);
    setError("");
    setLastRunResult(null);

    try {
      const response = await fetch(
        `${API_BASE_URL}/ingestion/run-now`,
        { method: "POST" }
      );

      if (!response.ok) {
        throw new Error("Unable to trigger an ingestion scan.");
      }

      const data = await response.json();

      setLastRunResult(data);

      await loadStatus();
    } catch (err) {
      setError(err.message || "Unable to trigger an ingestion scan.");
    } finally {
      setRunning(false);
    }
  };

  const pendingEntries = Object.entries(
    status?.pending_files_by_branch || {}
  );

  const totalPending = pendingEntries.reduce(
    (sum, [, count]) => sum + Number(count || 0),
    0
  );

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">AUTOMATED INGESTION</div>
        <div className="step-subtitle">
          Files dropped into each branch's incoming folder are picked
          up on a schedule and run through analyze → quarantine with
          nobody clicking Upload.
        </div>
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>!</span>
          <div>
            <strong>Something went wrong</strong>
            <p>{error}</p>
          </div>
          <button type="button" onClick={() => setError("")}>×</button>
        </div>
      )}

      <div className="ingestion-summary">
        <div className="ingestion-summary-card">
          <span className="n">{totalPending}</span>
          <span className="l">files waiting across all branches</span>
        </div>

        <div className="ingestion-summary-card">
          <span className="n">
            {status
              ? `${status.scan_interval_seconds}s`
              : "—"}
          </span>
          <span className="l">automatic scan interval</span>
        </div>

        <button
          type="button"
          className="primary-green-button"
          onClick={runNow}
          disabled={running || !canReview}
          title={canReview ? undefined : "Only a reviewer or admin can trigger ingestion."}
        >
          {running ? "Scanning..." : "Run Ingestion Now"}
        </button>
      </div>

      {lastRunResult && (
        <div className="ingestion-run-result">
          Last manual run: scanned {lastRunResult.branches_scanned}{" "}
          branch{lastRunResult.branches_scanned === 1 ? "" : "es"},{" "}
          processed {lastRunResult.processed}, failed{" "}
          {lastRunResult.failed}.
        </div>
      )}

      <div className="panel">
        <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
          Pending files by branch
        </h3>

        {pendingEntries.length === 0 ? (
          <div className="empty-chart">
            No branches yet — create one from the Upload screen, then
            drop CSVs into its incoming folder.
          </div>
        ) : (
          <div className="ingestion-branch-list">
            {pendingEntries.map(([branchName, count]) => (
              <div className="ingestion-branch-row" key={branchName}>
                <span>{branchName}</span>
                <span className={count > 0 ? "ingestion-pending-badge" : "ingestion-clear-badge"}>
                  {count} pending
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel" style={{ marginTop: "14px" }}>
        <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
          Recent ingestion jobs
        </h3>

        {loading && jobs.length === 0 ? (
          <div className="empty-chart">Loading…</div>
        ) : jobs.length === 0 ? (
          <div className="empty-chart">
            No ingestion jobs have run yet.
          </div>
        ) : (
          <div className="record-table" style={{ overflowX: "auto" }}>
            <div
              className="record-header"
              style={{ minWidth: "700px", gridTemplateColumns: "1.4fr .9fr 1fr 1fr 1.6fr" }}
            >
              <span>File</span>
              <span>Status</span>
              <span>Started</span>
              <span>Completed</span>
              <span>Error</span>
            </div>

            {jobs.map((job) => (
              <div
                className="record-row"
                key={job.id}
                style={{ minWidth: "700px", gridTemplateColumns: "1.4fr .9fr 1fr 1fr 1.6fr" }}
              >
                <span>{job.filename}</span>
                <span className={job.status === "failed" ? "problem-value" : ""}>
                  {job.status}
                </span>
                <span>{formatTimestamp(job.started_at)}</span>
                <span>{formatTimestamp(job.completed_at)}</span>
                <span>{job.error || "—"}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default IngestionStatus;
