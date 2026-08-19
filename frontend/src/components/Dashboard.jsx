import { MetricCard, PanelTitle, DonutChart } from "./UI";

// Same thresholds a judge/manager would actually read the number
// by — 80%+ genuinely looks fine, 50-79% needs attention, below
// that is a real problem. The ring (and the number next to it)
// should say that at a glance, not stay green no matter how small
// the score is.
function scoreTier(score) {
  if (score >= 80) return "good";
  if (score >= 50) return "warning";
  return "danger";
}

function Dashboard({ ctx }) {
  const {
    file,
    dataset,
    analysis,
    handleReanalyze,
    handleConfigureCleaning,
    handleViewDetails,
    navigate,
    isAdmin,
    isCleaned,
    qualityScore,
    qualityBreakdown,
    totalRows,
    totalColumns,
    affectedRows,
    totalIssues,
    issueDistribution,
    columnQuality,
    errorRowCount,
    downloadCSV
  } = ctx;

  // {"Wrong Data Types": 8, "Out of Range": 4, ...} from the clean
  // response — a dataset cleaned before this field existed (an older
  // stored job result) simply won't have it, hence the fallback to
  // the old flat wording in the panel below.
  const errorBreakdownEntries = Object.entries(
    analysis?.error_breakdown || {}
  ).filter(([, count]) => count > 0);


      return (
        <div className="dashboard-screen">

          <div className="dashboard-header">

            <div>

              <div className="dataset-title">
                Dataset:{" "}

                <strong>
                  {dataset?.filename ||
                    analysis?.dataset
                      ?.filename ||
                    file?.name ||
                    "sales_data.csv"}
                </strong>
              </div>


              <div className="dataset-time">
                {isCleaned
                  ? "Analyzed and cleaned"
                  : "Analyzed — not yet cleaned"}
              </div>

            </div>


            {isAdmin && (
              <div style={{ display: "flex", gap: "10px" }}>
                <button
                  className="reanalyze-button"
                  onClick={
                    handleReanalyze
                  }
                >
                  Re-analyze
                </button>

                {!isCleaned && (
                  <button
                    className="preprocessing-apply-button"
                    onClick={handleConfigureCleaning}
                  >
                    <span>⚙</span> Configure &amp; Apply Cleaning
                  </button>
                )}
              </div>
            )}

          </div>


          <div className="panel next-panel next-panel-top" style={{ marginBottom: "14px" }}>

            <PanelTitle
              title="What's Next?"
            />


            <div className="next-icon">
              {isCleaned ? "✓" : "⚙"}
            </div>


            <p>
              {isCleaned
                ? errorRowCount > 0
                  ? `${affectedRows.toLocaleString()} row${
                      affectedRows === 1 ? "" : "s"
                    } were auto-cleaned — ${errorRowCount.toLocaleString()} couldn't be fixed automatically and need a manual look (see Unresolved Issues below). See exactly what changed, or grab the cleaned data.`
                  : `Every issue was resolved — ${affectedRows.toLocaleString()} row${
                      affectedRows === 1 ? "" : "s"
                    } fixed. See exactly what changed, or grab the cleaned data.`
                : `${affectedRows.toLocaleString()} row${
                    affectedRows === 1 ? "" : "s"
                  } need cleaning before this dataset is visible to its branch. Configure how, then Apply.`}
            </p>


            {isCleaned ? (
              <button
                className="review-quarantine-button"
                onClick={() => navigate("downloads")}
              >
                Go to Downloads
              </button>
            ) : (
              isAdmin && (
                <button
                  className="review-quarantine-button"
                  onClick={handleConfigureCleaning}
                >
                  Configure Cleaning
                </button>
              )
            )}

          </div>


          {isCleaned && errorRowCount > 0 && (
            <div className="panel unresolved-panel" style={{ marginBottom: "14px" }}>

              <PanelTitle
                title="Unresolved Issues"
              />

              <div className="unresolved-body">

                <div className="unresolved-row">
                  <span>Records affected</span>
                  <strong>{errorRowCount.toLocaleString()}</strong>
                </div>

                <div className="unresolved-row">
                  <span>Reason</span>
                  {errorBreakdownEntries.length > 0 ? (
                    <strong>
                      {errorBreakdownEntries
                        .map(([label, count]) => `${label} (${count})`)
                        .join(", ")}
                    </strong>
                  ) : (
                    <strong>Could not be automatically cleaned</strong>
                  )}
                </div>

                <div className="unresolved-row">
                  <span>Action</span>
                  <strong>Manual review</strong>
                </div>

              </div>

              <button
                className="review-quarantine-button"
                onClick={() => downloadCSV("errors")}
              >
                Download Unresolved Records
              </button>

            </div>
          )}


          {!isCleaned && (
            <div className="warning-banner" style={{ marginBottom: "14px" }}>
              <div className="warning-symbol">!</div>
              <div>
                <strong>Not visible to its branch yet</strong>
                <span>
                  This dataset has been analyzed, but nothing has
                  been cleaned. Configure Preprocessing and click
                  Apply to generate the clean dataset.
                </span>
              </div>
            </div>
          )}


          <div className="dashboard-consistency-note">
            {totalRows.toLocaleString()} total records · {affectedRows.toLocaleString()} had issues
            {isCleaned ? " (auto-fixed)" : " (detected)"}
          </div>

          <div className="metrics-grid">

            <MetricCard
              value={
                totalRows.toLocaleString()
              }
              label="Total Rows"
            />


            <MetricCard
              value={
                totalColumns
              }
              label="Total Columns"
            />


            <MetricCard
              value={
                totalIssues.toLocaleString()
              }
              label="Total Issues"
              danger
            />


            <MetricCard
              value={
                affectedRows.toLocaleString()
              }
              label={isCleaned ? "Auto-Fixed Rows" : "Rows With Issues"}
              warning
            />


            <div className={`metric-card score-metric score-${scoreTier(qualityScore)}`}>

              <div>

                <strong>
                  {qualityScore.toFixed(
                    1
                  )}
                  %
                </strong>

                <span>
                  Data Quality Score
                </span>

                {qualityBreakdown && (
                  <span
                    className="score-breakdown"
                    title="The average of these three — outliers are flagged separately and never lower this score."
                  >
                    Compl. {qualityBreakdown.completeness.toFixed(0)}%
                    {" · "}
                    Valid. {qualityBreakdown.validity.toFixed(0)}%
                    {" · "}
                    Uniq. {qualityBreakdown.uniqueness.toFixed(0)}%
                  </span>
                )}

              </div>


              <div className="mini-score-ring">

                <div
                  style={{
                    "--score":
                      `${
                        Math.min(
                          100,
                          Math.max(
                            0,
                            qualityScore
                          )
                        ) *
                        3.6
                      }deg`,
                  }}
                />

              </div>

            </div>

          </div>


          <div className="dashboard-panels">

            <div className="panel issue-panel">

              <PanelTitle
                title="Issue Distribution"
              />


              <div className="donut-layout">

                <DonutChart
                  items={
                    issueDistribution
                  }
                />


                <div className="chart-legend">

                  {issueDistribution.map(
                    (
                      item,
                      index
                    ) => (

                      <div
                        className="legend-item"
                        key={`${item.name}-${index}`}
                      >

                        <span
                          className={`legend-dot dot-${
                            index % 5
                          }`}
                        />

                        <span>
                          {
                            item.name
                          }
                        </span>

                        <strong>
                          {Number(
                            item.count ||
                              0
                          )}
                        </strong>

                      </div>

                    )
                  )}

                </div>

              </div>

            </div>


            <div className="panel column-overview">

              <PanelTitle
                title="Column Quality Overview"
              />


              {columnQuality.length >
              0 ? (

                <div className="column-bars">

                  {columnQuality
                    .slice(
                      0,
                      6
                    )
                    .map(
                      (
                        column,
                        index
                      ) => {

                        const score =
                          Number(
                            column.score ??
                              column.quality ??
                              0
                          );

                        return (

                          <div
                            className="column-bar-item"
                            key={`${column.column}-${index}`}
                          >

                            <div className="column-bar">

                              <div
                                style={{
                                  height:
                                    `${Math.min(
                                      100,
                                      Math.max(
                                        0,
                                        score
                                      )
                                    )}%`,
                                }}
                              />

                            </div>


                            <strong>
                              {score.toFixed(
                                0
                              )}
                              %
                            </strong>


                            <span>
                              {
                                column.column
                              }
                            </span>

                          </div>

                        );
                      }
                    )}

                </div>

              ) : (

                <div className="empty-chart">
                  Column quality data unavailable
                </div>

              )}

            </div>

          </div>


          <div className="dashboard-bottom">

            <div className="panel recent-panel">

              <PanelTitle
                title="Recent Issues"
              />


              <div className="issues-table">

                <div className="table-head">

                  <span>
                    Issue Type
                  </span>

                  <span>
                    Count
                  </span>

                  <span>
                    Percentage
                  </span>

                  <span>
                    Action
                  </span>

                </div>


                {issueDistribution
                  .map(
                    (
                      item,
                      index
                    ) => {

                      const count =
                        Number(
                          item.count ||
                            0
                        );

                      const percentage =
                        totalIssues >
                        0
                          ? (
                              (count /
                                totalIssues) *
                              100
                            ).toFixed(
                              0
                            )
                          : 0;

                      return (

                        <div
                          className="table-row"
                          key={`${item.name}-${index}`}
                        >

                          <span>
                            {
                              item.name
                            }
                          </span>


                          <span>
                            {
                              count
                            }
                          </span>


                          <span>
                            {
                              percentage
                            }
                            %
                          </span>


                          <button
                            type="button"
                            onClick={() =>
                              handleViewDetails(
                                item.name
                              )
                            }
                          >
                            View Details
                          </button>

                        </div>

                      );
                    }
                  )}


                {issueDistribution.length ===
                  0 && (

                  <div className="empty-chart">
                    No detected issues.
                  </div>

                )}

              </div>

            </div>

          </div>

        </div>
      );

}

export default Dashboard;
