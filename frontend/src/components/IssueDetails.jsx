import { formatColumnName, formatValue } from "../utils/dataHelpers";
import { EmptyState } from "./UI";

const ACTION_LABELS = {
  filled: "Filled in",
  coerced: "Converted",
  clipped: "Clipped to range",
  dropped: "Dropped",
  kept_first_occurrence: "Kept (first occurrence)",
  flagged: "Flagged (not modified)",
};

const ACTION_CLASSES = {
  filled: "cleaning-action-fixed",
  coerced: "cleaning-action-fixed",
  clipped: "cleaning-action-fixed",
  dropped: "cleaning-action-dropped",
  kept_first_occurrence: "cleaning-action-kept",
  flagged: "cleaning-action-flagged",
};

function describeColumn(record) {
  if (record.column) {
    return record.column;
  }

  if (Array.isArray(record.columns) && record.columns.length > 0) {
    return record.columns.join(", ");
  }

  return "—";
}

function describeOriginalValue(record) {
  if (record.value !== undefined) {
    return formatValue(record.value);
  }

  if (record.actual_value !== undefined) {
    return formatValue(record.actual_value);
  }

  if (Array.isArray(record.columns) && record.values) {
    return record.columns
      .map((column) => `${column}: ${formatValue(record.values[column])}`)
      .join(", ");
  }

  return "—";
}

function describeCleanedValue(record) {
  const value = record.cleaned_value;

  if (value === null || value === undefined) {
    return "—";
  }

  if (typeof value === "object") {
    return Object.entries(value)
      .map(([column, v]) => `${column}: ${formatValue(v)}`)
      .join(", ");
  }

  return formatValue(value);
}

function IssueDetails({ ctx }) {
  const {
    selectedIssue,
    issueDetailRecords,
    navigate,
    downloadCSV,
  } = ctx;


      if (!selectedIssue) {
        return (
          <EmptyState
            icon="◉"
            title="No issue selected"
            description="Select View Details from the dashboard."
            button="Back to Dashboard"
            onClick={() =>
              navigate(
                "dashboard"
              )
            }
          />
        );
      }

      const fixedCount = issueDetailRecords.filter((r) =>
        ["filled", "coerced", "clipped", "kept_first_occurrence"].includes(
          r.action
        )
      ).length;

      const droppedCount = issueDetailRecords.filter(
        (r) => r.action === "dropped"
      ).length;

      const flaggedCount = issueDetailRecords.filter(
        (r) => r.action === "flagged"
      ).length;

      return (
        <div className="review-screen">

          <div className="back-link">

            <button
              onClick={() =>
                navigate(
                  "dashboard"
                )
              }
            >
              ← Back to Dashboard
            </button>

          </div>


          <div className="review-heading-row">

            <div>

              <h2>
                {selectedIssue}
              </h2>

              <p>
                Every row this check flagged, and exactly what was
                done about it.
              </p>

            </div>

          </div>


          <div className="warning-banner">

            <div className="warning-symbol">
              ◆
            </div>

            <div>

              <strong>
                {selectedIssue}
              </strong>

              <span>
                {issueDetailRecords.length.toLocaleString()} row
                {issueDetailRecords.length === 1 ? "" : "s"} flagged
                {fixedCount > 0 ? ` · ${fixedCount} auto-fixed` : ""}
                {droppedCount > 0 ? ` · ${droppedCount} dropped` : ""}
                {flaggedCount > 0 ? ` · ${flaggedCount} flagged only` : ""}
              </span>

            </div>

          </div>


          {issueDetailRecords.length > 0 ? (

            <div className="panel record-panel">

              <h3>
                Cleaning Report
              </h3>

              <div className="table-wrap">
                <table className="cleaning-report-table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>{formatColumnName("column")}</th>
                      <th>Original</th>
                      <th>Action</th>
                      <th>Result</th>
                      <th>Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {issueDetailRecords.slice(0, 500).map((record, index) => (
                      <tr key={`${record.row}-${index}`}>
                        <td>{Number(record.row) + 1}</td>
                        <td>{describeColumn(record)}</td>
                        <td>{describeOriginalValue(record)}</td>
                        <td>
                          <span
                            className={`cleaning-action-pill ${
                              ACTION_CLASSES[record.action] || ""
                            }`}
                          >
                            {ACTION_LABELS[record.action] ||
                              record.action ||
                              "—"}
                          </span>
                        </td>
                        <td>{describeCleanedValue(record)}</td>
                        <td>
                          {record.drop_reason || record.reason || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {issueDetailRecords.length > 500 && (
                <p style={{ marginTop: "15px", opacity: 0.65 }}>
                  Showing the first 500 rows. The full report is
                  available through the Error Report download.
                </p>
              )}

            </div>

          ) : (

            <div className="panel record-panel">

              <h3>
                No rows flagged
              </h3>

              <div style={{ padding: "30px", textAlign: "center" }}>
                <div style={{ fontSize: "40px", marginBottom: "12px" }}>
                  ✓
                </div>
                <p style={{ opacity: 0.65 }}>
                  Nothing in this category needed attention.
                </p>
              </div>

            </div>

          )}


          <div
            style={{
              marginTop: "20px",
              display: "flex",
              justifyContent: "flex-end",
              gap: "10px",
            }}
          >

            <button
              className="save-correct-button"
              onClick={() => downloadCSV("clean")}
            >
              Download Clean CSV
            </button>

            <button
              className="save-correct-button"
              onClick={() => downloadCSV("errors")}
            >
              Download Error Report
            </button>

          </div>

        </div>
      );

}

export default IssueDetails;
