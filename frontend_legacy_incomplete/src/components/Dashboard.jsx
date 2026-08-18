import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";


function Dashboard({
  analysis,
  onBack
}) {

  const summary =
    analysis.summary;

  const issues =
    analysis.issues;


  return (

    <div className="dashboard">

      {/* =================================================
          HEADER
      ================================================= */}

      <div className="dashboard-header">

        <div>

          <p className="eyebrow">
            RETAIL DATA QUALITY
          </p>

          <h2>
            {analysis.dataset.filename}
          </h2>

          <p className="subtitle">
            Automated quality analysis completed
          </p>

        </div>


        <button
          className="secondary-button"
          onClick={onBack}
        >
          ← Upload Another
        </button>

      </div>


      {/* =================================================
          SUMMARY
      ================================================= */}

      <div className="stat-grid">

        <StatCard
          label="TOTAL ROWS"
          value={summary.rows}
        />

        <StatCard
          label="COLUMNS"
          value={summary.columns}
        />

        <StatCard
          label="AFFECTED ROWS"
          value={summary.affected_rows}
        />

        <StatCard
          label="TOTAL ISSUES"
          value={
            Object.values(issues)
              .reduce(
                (a, b) => a + b,
                0
              )
          }
        />

        <StatCard
          label="QUALITY SCORE"
          value={`${summary.quality_score}%`}
          quality
        />

      </div>


      {/* =================================================
          ISSUE CARDS
      ================================================= */}

      <div className="issue-grid">

        <IssueCard
          title="Missing Values"
          value={issues.missing_values}
        />

        <IssueCard
          title="Wrong Data Types"
          value={issues.wrong_data_types}
        />

        <IssueCard
          title="Duplicates"
          value={issues.duplicates}
        />

        <IssueCard
          title="Out of Range"
          value={issues.out_of_range}
        />

        <IssueCard
          title="Outliers"
          value={issues.outliers}
        />

      </div>


      {/* =================================================
          GRAPHS
      ================================================= */}

      <div className="dashboard-grid">


        {/* ISSUE GRAPH */}

        <div className="chart-card">

          <div className="card-heading">

            <h3>
              Data Quality Issues
            </h3>

            <p>
              Problems detected in the uploaded sales data
            </p>

          </div>


          <div className="chart-container">

            <ResponsiveContainer
              width="100%"
              height={330}
            >

              <BarChart
                data={
                  analysis.issue_distribution
                }
              >

                <CartesianGrid
                  strokeDasharray="3 3"
                />

                <XAxis
                  dataKey="name"
                  tick={{
                    fontSize: 10
                  }}
                />

                <YAxis
                  allowDecimals={false}
                />

                <Tooltip />

                <Bar
                  dataKey="count"
                  fill="#36dd8d"
                  radius={[
                    5,
                    5,
                    0,
                    0
                  ]}
                />

              </BarChart>

            </ResponsiveContainer>

          </div>

        </div>


        {/* QUALITY */}

        <div className="quality-panel">

          <p className="card-label">
            DATA QUALITY SCORE
          </p>


          <div className="quality-number">
            {summary.quality_score}%
          </div>


          <div className="quality-bar">

            <div
              style={{
                width:
                  `${summary.quality_score}%`
              }}
            />

          </div>


          <p className="quality-description">

            {summary.quality_score >= 90

              ? "Good quality — ready for further processing."

              : summary.quality_score >= 70

                ? "Some issues need attention before reporting."

                : "Significant quality issues detected."
            }

          </p>


          <div className="quality-meta">

            <span>
              {summary.affected_rows}
              {" "}affected rows
            </span>

            <span>
              {summary.rows}
              {" "}total rows
            </span>

          </div>

        </div>

      </div>


      {/* =================================================
          COLUMN QUALITY
      ================================================= */}

      <div className="table-card">

        <div className="card-heading">

          <h3>
            Column Quality
          </h3>

          <p>
            Quality score by field
          </p>

        </div>


        <div className="column-list">

          {analysis.column_quality.map(
            (item) => (

              <div
                className="column-row"
                key={item.column}
              >

                <span className="column-name">
                  {item.column}
                </span>


                <div className="column-progress">

                  <div
                    className="column-progress-fill"
                    style={{
                      width:
                        `${item.score}%`
                    }}
                  />

                </div>


                <span className="column-score">
                  {item.score}%
                </span>

              </div>

            )
          )}

        </div>

      </div>


      {/* =================================================
          NEXT PHASE
      ================================================= */}

      <div className="next-step-card">

        <div>

          <p className="card-label">
            NEXT STEP
          </p>

          <h3>
            Human Review
          </h3>

          <p>
            Suspicious records will be moved to a
            quarantine area for human verification.
          </p>

        </div>


        <span className="phase-badge">
          PHASE 3
        </span>

      </div>

    </div>

  );
}


/* =========================================================
   STAT CARD
========================================================= */

function StatCard({
  label,
  value,
  quality = false
}) {

  return (

    <div
      className={
        `stat-card ${
          quality
            ? "quality-card"
            : ""
        }`
      }
    >

      <span className="stat-label">
        {label}
      </span>

      <strong>
        {value}
      </strong>

    </div>

  );
}


/* =========================================================
   ISSUE CARD
========================================================= */

function IssueCard({
  title,
  value
}) {

  return (

    <div className="issue-card">

      <span>
        {title}
      </span>

      <strong>
        {value}
      </strong>

    </div>

  );

}


export default Dashboard;