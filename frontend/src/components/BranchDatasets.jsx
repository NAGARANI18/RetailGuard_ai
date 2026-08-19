import { useEffect, useState } from "react";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

function formatDateTime(value) {
  if (!value) {
    return "—";
  }

  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

const STATUS_LABELS = {
  uploaded: "Waiting for admin review",
  analyzed: "Analyzed — not yet cleaned",
  quarantined: "Needs review",
  resolved: "Resolved",
};

function StatusBadge({ status }) {
  const label = STATUS_LABELS[status] || status;
  return (
    <span className={`branch-status-pill branch-status-${status}`}>
      {status === "uploaded" ? "⏳ " : "● "}
      {label}
    </span>
  );
}

function BranchDatasets({ ctx }) {
  const { loading, handleOpenAnalyzedDataset } = ctx;

  const [datasets, setDatasets] = useState([]);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setListLoading(true);
    setError("");

    try {
      const response = await fetch(`${API_BASE_URL}/datasets`);

      if (!response.ok) {
        throw new Error("Unable to load your branch's datasets.");
      }

      const data = await response.json();

      setDatasets(Array.isArray(data?.datasets) ? data.datasets : []);
    } catch (err) {
      setError(err.message || "Unable to load your branch's datasets.");
    } finally {
      setListLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  // Only a fully cleaned dataset is real, branch-visible data — an
  // "analyzed" dataset has been detected but not yet cleaned by an
  // admin, and /analysis/latest/{id} 404s for it (it only returns
  // once a clean job exists), so it isn't openable yet either.
  const isOpenable = (dataset) => dataset.status === "resolved";

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">MY DATASETS</div>
        <div className="step-subtitle">
          Everything your branch has uploaded. A new upload sits here
          as "waiting for admin review" until an admin analyzes it —
          only then does its dashboard become visible.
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

      <div className="panel">
        {listLoading && datasets.length === 0 ? (
          <div className="empty-chart">Loading…</div>
        ) : datasets.length === 0 ? (
          <div className="empty-chart">
            No uploads yet — head to Upload to get started.
          </div>
        ) : (
          <div className="queue-list">
            {datasets.map((dataset) => (
              <div className="queue-row" key={dataset.dataset_id}>
                <div className="queue-row-main">
                  <span className="queue-filename">
                    {dataset.filename}
                  </span>
                  <StatusBadge status={dataset.status} />
                </div>

                <span className="queue-meta">
                  uploaded {formatDateTime(dataset.uploaded_at)}
                  {dataset.quality_score !== null &&
                  dataset.quality_score !== undefined
                    ? ` · ${dataset.quality_score.toFixed(1)}% quality`
                    : ""}
                </span>

                {dataset.status === "resolved" &&
                  dataset.unresolved_row_count > 0 && (
                    <span
                      className="branch-status-pill branch-status-unresolved"
                      title="Some rows couldn't be automatically cleaned and need a manual look — open this dataset's Dashboard for details."
                    >
                      ⚠ {dataset.unresolved_row_count.toLocaleString()} unresolved
                    </span>
                  )}

                {isOpenable(dataset) ? (
                  <button
                    type="button"
                    className="analyze-queue-button"
                    disabled={loading}
                    onClick={() => handleOpenAnalyzedDataset(dataset)}
                  >
                    Open →
                  </button>
                ) : (
                  <span className="queue-pending-note">
                    Not visible yet
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default BranchDatasets;
