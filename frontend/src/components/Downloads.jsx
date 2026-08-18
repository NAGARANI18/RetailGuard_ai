import { useEffect, useState } from "react";

import { formatColumnName, formatValue, parseCSVText } from "../utils/dataHelpers";
import { DownloadCard } from "./UI";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const PREVIEW_ROW_LIMIT = 200;

// The backend only ever serves the clean/error CSVs through
// /review/download/{clean|errors}/{filename} — there is no static
// file mount for the "repaired/..." path the JSON response's
// clean_file/error_file actually contains, so that path can never be
// fetched directly. This rebuilds the real, servable URL from it.
function resolveUrl(fileReference) {
  if (!fileReference) {
    return null;
  }

  if (fileReference.startsWith("http")) {
    return fileReference;
  }

  const filename = fileReference.split("/").pop();
  const kind = fileReference.includes("/errors/") ? "errors" : "clean";

  return `${API_BASE_URL}/review/download/${kind}/${encodeURIComponent(filename)}`;
}

function Downloads({ ctx }) {
  const {
    downloadCSV,
    totalRows,
    cleanRows,
    errorRowCount,
    analysis
  } = ctx;

  const hasErrorReport = Boolean(analysis?.error_file);

  const [previewColumns, setPreviewColumns] = useState([]);
  const [previewRows, setPreviewRows] = useState([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  // The cleaned dataset itself, not just a download link for it —
  // fetched (via the app's auth-header-attaching fetch) and parsed
  // into a real table right here.
  useEffect(() => {
    const cleanFile = analysis?.clean_file;

    if (!cleanFile) {
      return;
    }

    let cancelled = false;

    const loadPreview = async () => {
      setPreviewLoading(true);
      setPreviewError("");

      try {
        const response = await fetch(resolveUrl(cleanFile));

        if (!response.ok) {
          throw new Error("Unable to load the cleaned dataset.");
        }

        const text = await response.text();
        const matrix = parseCSVText(text);

        if (cancelled) {
          return;
        }

        if (matrix.length === 0) {
          setPreviewColumns([]);
          setPreviewRows([]);
          return;
        }

        const headers = matrix[0].map(
          (header, index) =>
            String(header || `Column ${index + 1}`).trim()
        );

        const rows = matrix.slice(1).map((values) => {
          const row = {};

          headers.forEach((header, index) => {
            row[header] = values[index] ?? "";
          });

          return row;
        });

        setPreviewColumns(headers);
        setPreviewRows(rows);
      } catch (err) {
        if (!cancelled) {
          setPreviewError(
            err.message || "Unable to load the cleaned dataset."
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
  }, [analysis?.clean_file]);

      return (

        <div className="downloads-screen">

          <div className="download-complete">

            <div className="complete-circle">
              ✓
            </div>


            <h2>
              {hasErrorReport
                ? "Cleaning Complete — Some Rows Need Attention"
                : "Analysis Complete — Auto-Cleaned"}
            </h2>


            <p>
              {hasErrorReport
                ? "Every fixable issue was resolved automatically. A few rows had a value nothing could fix — see the error report below."
                : "Every issue was resolved automatically. Here's the cleaned data."}
            </p>

          </div>


          <div className="download-summary-note">
            <span>{cleanRows.toLocaleString()} clean</span>
            {hasErrorReport && (
              <span>{errorRowCount.toLocaleString()} unfixable</span>
            )}
            <strong>{Number(totalRows || 0).toLocaleString()} total records</strong>
          </div>

          <div className="download-grid">

            <DownloadCard
              title="Clean Dataset"
              description="Every row, auto-fixed in place — unfixable rows dropped."
              rows={
                cleanRows
              }
              button="Download Clean CSV"
              type="clean"
              onDownload={() =>
                downloadCSV(
                  "clean"
                )
              }
            />


            {hasErrorReport && (
              <DownloadCard
                title="Error Report"
                description="Only the rows nothing could automatically fix, and why."
                rows={
                  errorRowCount
                }
                button="Download Error Report"
                type="errors"
                onDownload={() =>
                  downloadCSV(
                    "errors"
                  )
                }
              />
            )}

          </div>


          <div className="panel" style={{ marginTop: "16px" }}>

            <h3
              style={{
                margin: 0,
                padding: "16px 17px",
                borderBottom: "1px solid var(--rg-border)",
                fontSize: "14px",
              }}
            >
              Cleaned Data
            </h3>

            {previewLoading ? (
              <div className="empty-chart">Loading…</div>
            ) : previewError ? (
              <div className="empty-chart">{previewError}</div>
            ) : previewRows.length === 0 ? (
              <div className="empty-chart">
                No cleaned rows to show.
              </div>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="cleaning-report-table">
                    <thead>
                      <tr>
                        {previewColumns.map((column) => (
                          <th key={column}>
                            {formatColumnName(column)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {previewRows
                        .slice(0, PREVIEW_ROW_LIMIT)
                        .map((row, index) => (
                          <tr key={index}>
                            {previewColumns.map((column) => (
                              <td key={column}>
                                {formatValue(row[column])}
                              </td>
                            ))}
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>

                {previewRows.length > PREVIEW_ROW_LIMIT && (
                  <p style={{ margin: "10px 17px 16px", opacity: 0.65 }}>
                    Showing the first {PREVIEW_ROW_LIMIT} of{" "}
                    {previewRows.length.toLocaleString()} rows —
                    download the full CSV above for everything.
                  </p>
                )}
              </>
            )}

          </div>

        </div>
      );

}

export default Downloads;
