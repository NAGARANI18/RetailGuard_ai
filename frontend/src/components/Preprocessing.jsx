import { useEffect, useState } from "react";

import { EmptyState } from "./UI";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const MISSING_VALUE_OPTIONS = [
  { value: "no_action", label: "No action" },
  { value: "fill_mean", label: "Fill with mean" },
  { value: "fill_median", label: "Fill with median" },
  { value: "fill_mode", label: "Fill with mode" },
  { value: "drop_rows", label: "Drop rows" },
];

const WRONG_TYPE_OPTIONS = [
  { value: "no_action", label: "No action" },
  { value: "coerce", label: "Auto-correct to expected type" },
  { value: "drop_rows", label: "Drop rows" },
];

const OUT_OF_RANGE_OPTIONS = [
  { value: "no_action", label: "No action" },
  { value: "clip", label: "Clip to valid range" },
  { value: "drop_rows", label: "Drop rows" },
];

const OUTLIER_OPTIONS = [
  { value: "no_action", label: "Flag only — don't modify" },
  { value: "drop_rows", label: "Drop rows" },
];

function Preprocessing({ ctx }) {
  const {
    pendingDatasetId,
    pendingFilename,
    analysis,
    handleApplyPreprocessing,
    loading,
    navigate,
  } = ctx;

  const [columns, setColumns] = useState([]);
  const [selectedColumns, setSelectedColumns] = useState([]);
  const [duplicateCount, setDuplicateCount] = useState(0);
  const [rowCount, setRowCount] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  const [missingStrategy, setMissingStrategy] = useState("no_action");
  const [wrongTypeStrategy, setWrongTypeStrategy] = useState("no_action");
  const [removeDuplicates, setRemoveDuplicates] = useState(false);
  const [outOfRangeStrategy, setOutOfRangeStrategy] = useState("no_action");
  const [outlierStrategy, setOutlierStrategy] = useState("no_action");

  // Detection already ran before this screen is ever reached — these
  // are the real counts an admin just saw on the Dashboard, not a
  // guess made before Apply is clicked.
  const issues = analysis?.issues || {};
  const wrongTypeCount = Number(issues.wrong_data_types || 0);
  const outOfRangeCount = Number(issues.out_of_range || 0);
  const outlierCount = Number(issues.outliers || 0);
  const anomalyCount = Number(issues.data_anomalies || 0);

  useEffect(() => {
    if (!pendingDatasetId) {
      return;
    }

    let cancelled = false;

    const loadPreview = async () => {
      setPreviewLoading(true);
      setPreviewError("");

      try {
        const response = await fetch(
          `${API_BASE_URL}/analysis/${pendingDatasetId}/preview`
        );

        if (!response.ok) {
          throw new Error("Unable to load this dataset's columns.");
        }

        const data = await response.json();

        if (cancelled) {
          return;
        }

        const columnList = Array.isArray(data.columns) ? data.columns : [];

        setColumns(columnList);
        setSelectedColumns(columnList);
        setDuplicateCount(Number(data.duplicate_row_count) || 0);
        setRowCount(Number(data.row_count) || 0);
      } catch (err) {
        if (!cancelled) {
          setPreviewError(
            err.message || "Unable to load this dataset's columns."
          );
        }
      } finally {
        if (!cancelled) {
          setPreviewLoading(false);
        }
      }
    };

    loadPreview();

    return () => {
      cancelled = true;
    };
  }, [pendingDatasetId]);

  const toggleColumn = (column) => {
    setSelectedColumns((previous) =>
      previous.includes(column)
        ? previous.filter((entry) => entry !== column)
        : [...previous, column]
    );
  };

  const toggleAllColumns = () => {
    setSelectedColumns((previous) =>
      previous.length === columns.length ? [] : [...columns]
    );
  };

  const handleApply = () => {
    handleApplyPreprocessing({
      missing_values: missingStrategy,
      wrong_data_types: wrongTypeStrategy,
      remove_duplicates: removeDuplicates,
      out_of_range: outOfRangeStrategy,
      statistical_outliers: outlierStrategy,
      columns: selectedColumns,
    });
  };

  if (!pendingDatasetId) {
    return (
      <EmptyState
        icon="⚙"
        title="No dataset waiting for preprocessing"
        description="Analyze a dataset first, then configure how it gets cleaned from here."
        button="Go to Upload"
        onClick={() => navigate("upload")}
      />
    );
  }

  return (
    <div className="screen-container">
      <div className="preprocessing-header">
        <div className="page-intro">
          <div className="step-title">PREPROCESSING</div>
          <div className="step-subtitle">
            Choose how each issue type gets fixed — {pendingFilename}
            {rowCount > 0
              ? ` (${rowCount.toLocaleString()} rows)`
              : ""}
          </div>
        </div>

        <button
          type="button"
          className="preprocessing-apply-button"
          disabled={loading || previewLoading}
          onClick={handleApply}
        >
          <span>⚙</span>
          {loading ? "Applying…" : "Apply"}
        </button>
      </div>

      {previewError && (
        <div className="error-banner" role="alert">
          <span>!</span>
          <div>
            <strong>Something went wrong</strong>
            <p>{previewError}</p>
          </div>
          <button type="button" onClick={() => setPreviewError("")}>×</button>
        </div>
      )}

      <div className="preprocessing-grid">

        <div className="panel preprocessing-card">
          <h3>Missing Values</h3>
          <select
            value={missingStrategy}
            onChange={(event) => setMissingStrategy(event.target.value)}
          >
            {MISSING_VALUE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="panel preprocessing-card">
          <h3>Wrong Data Types ({wrongTypeCount.toLocaleString()})</h3>
          <select
            value={wrongTypeStrategy}
            onChange={(event) => setWrongTypeStrategy(event.target.value)}
          >
            {WRONG_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="panel preprocessing-card">
          <h3>Duplicates ({duplicateCount.toLocaleString()})</h3>
          <label className="preprocessing-toggle">
            <input
              type="checkbox"
              checked={removeDuplicates}
              onChange={(event) =>
                setRemoveDuplicates(event.target.checked)
              }
            />
            <span className="preprocessing-toggle-track">
              <span className="preprocessing-toggle-thumb" />
            </span>
            Remove duplicate rows
          </label>
        </div>

        <div className="panel preprocessing-card">
          <h3>Out of Range ({outOfRangeCount.toLocaleString()})</h3>
          <select
            value={outOfRangeStrategy}
            onChange={(event) => setOutOfRangeStrategy(event.target.value)}
          >
            {OUT_OF_RANGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="panel preprocessing-card">
          <h3>Statistical Outliers ({outlierCount.toLocaleString()})</h3>
          <select
            value={outlierStrategy}
            onChange={(event) => setOutlierStrategy(event.target.value)}
          >
            {OUTLIER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="panel preprocessing-card preprocessing-card-readonly">
          <h3>Data Anomalies ({anomalyCount.toLocaleString()})</h3>
          <p className="preprocessing-card-note">
            Rows with 3+ issues at once — too broken to trust an
            automatic fix on. Always flagged for manual review,
            never filled, coerced, clipped, or dropped, no matter
            what's chosen above.
          </p>
        </div>

      </div>

      <div className="panel preprocessing-columns-card">
        <div className="preprocessing-columns-head">
          <h3>Column Selection</h3>
          <button
            type="button"
            className="preprocessing-toggle-all"
            onClick={toggleAllColumns}
            disabled={columns.length === 0}
          >
            {selectedColumns.length === columns.length
              ? "Deselect all"
              : "Select all"}
          </button>
        </div>

        {previewLoading ? (
          <div className="empty-chart">Loading…</div>
        ) : columns.length === 0 ? (
          <div className="empty-chart">No columns found.</div>
        ) : (
          <div className="preprocessing-column-list">
            {columns.map((column) => (
              <label
                key={column}
                className="preprocessing-column-checkbox"
              >
                <input
                  type="checkbox"
                  checked={selectedColumns.includes(column)}
                  onChange={() => toggleColumn(column)}
                />
                {column}
              </label>
            ))}
          </div>
        )}

        <p className="preprocessing-columns-hint">
          Unchecked columns are still analyzed and reported on, but
          never modified — no filling, coercing, clipping, or
          dropping for.
        </p>
      </div>

    </div>
  );
}

export default Preprocessing;
