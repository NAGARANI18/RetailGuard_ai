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

function AdminQueue({ ctx }) {
  const { branches, loading, goToPreprocessing, handleAdminDetect } = ctx;

  const [pending, setPending] = useState([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [error, setError] = useState("");

  const branchName = (branchId) => {
    if (branchId === null || branchId === undefined) {
      return "Unassigned";
    }

    const match = branches.find(
      (branch) => String(branch.id) === String(branchId)
    );

    return match ? match.name : `Branch #${branchId}`;
  };

  // Two separate requests — the API only filters by a single status
  // at a time — merged into one queue so an admin sees both datasets
  // nobody has analyzed yet ("uploaded") and datasets that have been
  // analyzed but not yet cleaned ("analyzed"), each tagged with which
  // stage it's waiting on.
  const loadPending = async () => {
    setQueueLoading(true);
    setError("");

    try {
      const [uploadedResponse, analyzedResponse] = await Promise.all([
        fetch(`${API_BASE_URL}/datasets?status=uploaded`),
        fetch(`${API_BASE_URL}/datasets?status=analyzed`),
      ]);

      if (!uploadedResponse.ok || !analyzedResponse.ok) {
        throw new Error("Unable to load the review queue.");
      }

      const uploadedData = await uploadedResponse.json();
      const analyzedData = await analyzedResponse.json();

      const uploaded = (
        Array.isArray(uploadedData?.datasets) ? uploadedData.datasets : []
      ).map((dataset) => ({ ...dataset, queueStage: "uploaded" }));

      const analyzed = (
        Array.isArray(analyzedData?.datasets) ? analyzedData.datasets : []
      ).map((dataset) => ({ ...dataset, queueStage: "analyzed" }));

      setPending(
        [...uploaded, ...analyzed].sort(
          (a, b) => new Date(b.uploaded_at) - new Date(a.uploaded_at)
        )
      );
    } catch (err) {
      setError(err.message || "Unable to load the review queue.");
    } finally {
      setQueueLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadPending();
  }, []);

  const handleRowAction = (dataset) => {
    if (dataset.queueStage === "uploaded") {
      handleAdminDetect(dataset.dataset_id, dataset.filename);
    } else {
      goToPreprocessing(dataset.dataset_id, dataset.filename);
    }
  };

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">ADMIN QUEUE</div>
        <div className="step-subtitle">
          Every branch's uploads land here first. Nothing a branch
          uploads is visible on its own dashboard until you analyze
          and clean it here.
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
        <h3
          style={{
            margin: 0,
            padding: "16px 17px",
            borderBottom: "1px solid var(--rg-border)",
            fontSize: "14px",
          }}
        >
          Waiting for review ({pending.length})
        </h3>

        {queueLoading && pending.length === 0 ? (
          <div className="empty-chart">Loading…</div>
        ) : pending.length === 0 ? (
          <div className="empty-chart">
            Nothing waiting — every branch's uploads are analyzed and
            cleaned.
          </div>
        ) : (
          <div className="queue-list">
            {pending.map((dataset) => (
              <div className="queue-row" key={dataset.dataset_id}>
                <div className="queue-row-main">
                  <span className="queue-branch-pill">
                    {branchName(dataset.branch_id)}
                  </span>
                  <span className="queue-filename">
                    {dataset.filename}
                  </span>
                  <span
                    className={`branch-status-pill branch-status-${dataset.queueStage}`}
                  >
                    {dataset.queueStage === "uploaded"
                      ? "Needs analysis"
                      : "Needs cleaning"}
                  </span>
                </div>

                <span className="queue-meta">
                  uploaded {formatDateTime(dataset.uploaded_at)}
                  {dataset.uploaded_by
                    ? ` by ${dataset.uploaded_by}`
                    : ""}
                </span>

                <button
                  type="button"
                  className="analyze-queue-button"
                  disabled={loading}
                  onClick={() => handleRowAction(dataset)}
                >
                  {dataset.queueStage === "uploaded"
                    ? "Analyze →"
                    : "Configure Cleaning →"}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default AdminQueue;
