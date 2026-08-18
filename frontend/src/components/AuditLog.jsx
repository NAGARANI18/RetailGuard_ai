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

function diffSummary(beforeJson, afterJson) {
  if (!afterJson) {
    return null;
  }

  try {
    const before = JSON.parse(beforeJson || "{}");
    const after = JSON.parse(afterJson);

    const changedFields = Object.keys(after).filter(
      (key) =>
        JSON.stringify(after[key]) !==
        JSON.stringify(before[key])
    );

    if (changedFields.length === 0) {
      return null;
    }

    return changedFields
      .map(
        (key) =>
          `${key}: ${JSON.stringify(
            before[key]
          )} → ${JSON.stringify(after[key])}`
      )
      .join(", ");
  } catch {
    return null;
  }
}

const ACTION_LABELS = {
  accepted: "Accepted",
  rejected: "Rejected",
  corrected: "Corrected",
};

function AuditLog() {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [actionFilter, setActionFilter] = useState("");

  const loadEntries = async (filter) => {
    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams();

      if (filter) {
        params.set("action", filter);
      }

      const response = await fetch(
        `${API_BASE_URL}/audit-log?${params.toString()}`
      );

      if (!response.ok) {
        throw new Error("Unable to load the audit log.");
      }

      const data = await response.json();

      setEntries(Array.isArray(data?.entries) ? data.entries : []);
    } catch (err) {
      setError(err.message || "Unable to load the audit log.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadEntries(actionFilter);
  }, [actionFilter]);

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">AUDIT LOG</div>
        <div className="step-subtitle">
          Every accept, reject, and correction, ever — who decided,
          when, why, and what the record actually looked like before
          and after.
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

      <div className="audit-filter-row">
        <button
          type="button"
          className={`audit-filter-chip ${actionFilter === "" ? "active" : ""}`}
          onClick={() => setActionFilter("")}
        >
          All actions
        </button>

        {Object.entries(ACTION_LABELS).map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={`audit-filter-chip ${actionFilter === value ? "active" : ""}`}
            onClick={() => setActionFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="panel">
        {loading && entries.length === 0 ? (
          <div className="empty-chart">Loading…</div>
        ) : entries.length === 0 ? (
          <div className="empty-chart">
            No review decisions recorded yet.
          </div>
        ) : (
          <div className="audit-entry-list">
            {entries.map((entry) => {
              const changeSummary = diffSummary(
                entry.before_json,
                entry.after_json
              );

              return (
                <div className="audit-entry" key={entry.id}>
                  <div className="audit-entry-top">
                    <span
                      className={`audit-action-pill audit-action-${entry.action}`}
                    >
                      {ACTION_LABELS[entry.action] || entry.action}
                    </span>

                    <span className="audit-entry-meta">
                      row #{Number(entry.original_row_index) + 1} ·{" "}
                      {entry.actor} ·{" "}
                      {formatTimestamp(entry.created_at)}
                    </span>
                  </div>

                  {entry.reason && (
                    <p className="audit-entry-reason">
                      "{entry.reason}"
                    </p>
                  )}

                  {changeSummary && (
                    <p className="audit-entry-diff">
                      {changeSummary}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default AuditLog;
