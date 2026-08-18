import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

// Duplicates are split into their own chart, deliberately — a
// duplicate count comes from comparing every row against a rolling
// window of prior uploads, so it can legitimately run into the tens
// of thousands for a branch that gets the same-ish file re-uploaded
// often, while the other four issue types rarely exceed a few
// hundred. Sharing one linear scale between them means the smaller
// bars round down to an invisible sliver next to duplicates — two
// charts, each auto-scaled to its own data, keeps both readable.
const OTHER_ISSUE_LABELS = {
  missing_values: "Missing values",
  wrong_data_types: "Wrong types",
  out_of_range: "Out of range",
  statistical_outliers: "Outliers",
};

const OTHER_ISSUE_COLORS = {
  missing_values: "#f4b942",
  wrong_data_types: "#e8674b",
  out_of_range: "#c96bd8",
  statistical_outliers: "#2fb3a8",
};

function BranchComparison({ ctx }) {
  const { isAdmin } = ctx;

  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = async () => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/analytics/branch-comparison`
      );

      if (!response.ok) {
        throw new Error("Unable to load the branch comparison.");
      }

      const data = await response.json();

      setBranches(Array.isArray(data?.branches) ? data.branches : []);
    } catch (err) {
      setError(err.message || "Unable to load the branch comparison.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, []);

  if (!isAdmin) {
    return (
      <div className="screen-container">
        <div className="page-intro">
          <div className="step-title">BRANCH COMPARISON</div>
          <div className="step-subtitle">
            This view is only available to admins.
          </div>
        </div>
      </div>
    );
  }

  const scoreChartData = branches.map((branch) => ({
    name: branch.branch_name,
    "Average score": branch.average_quality_score ?? 0,
  }));

  const duplicateChartData = branches.map((branch) => ({
    name: branch.branch_name,
    Duplicates: branch.issue_totals?.duplicates || 0,
  }));

  const otherIssueTypes = Object.keys(OTHER_ISSUE_LABELS);

  const otherIssueChartData = branches.map((branch) => {
    const row = { name: branch.branch_name };

    otherIssueTypes.forEach((type) => {
      row[OTHER_ISSUE_LABELS[type]] = branch.issue_totals?.[type] || 0;
    });

    return row;
  });

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">BRANCH COMPARISON</div>
        <div className="step-subtitle">
          Every branch's analyzed data, side by side — not just which
          branch is worse, but what's actually driving it.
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

      <div className="panel" style={{ marginBottom: "14px" }}>
        <h3
          style={{
            margin: 0,
            padding: "16px 17px",
            borderBottom: "1px solid var(--rg-border)",
            fontSize: "14px",
          }}
        >
          Average quality score by branch
        </h3>

        <div className="trend-chart-wrap">
          {loading && branches.length === 0 ? (
            <div className="empty-chart">Loading…</div>
          ) : branches.length === 0 ? (
            <div className="empty-chart">
              No branches with analyzed data yet.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={scoreChartData}>
                <CartesianGrid stroke="#edf1f4" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: "#8291a1" }}
                  axisLine={{ stroke: "#dce3ea" }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  tick={{ fontSize: 11, fill: "#8291a1" }}
                  axisLine={false}
                  tickLine={false}
                  width={34}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 8,
                    border: "1px solid #dce3ea",
                    fontSize: 12,
                  }}
                />
                <Bar
                  dataKey="Average score"
                  fill="#16a66a"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="comparison-chart-grid" style={{ marginBottom: "14px" }}>

        <div className="panel">
          <h3
            style={{
              margin: 0,
              padding: "16px 17px",
              borderBottom: "1px solid var(--rg-border)",
              fontSize: "14px",
            }}
          >
            Duplicates by branch
          </h3>

          <div className="trend-chart-wrap">
            {branches.length === 0 ? (
              <div className="empty-chart">
                No branches with analyzed data yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={duplicateChartData}>
                  <CartesianGrid stroke="#edf1f4" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: "#8291a1" }}
                    axisLine={{ stroke: "#dce3ea" }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "#8291a1" }}
                    axisLine={false}
                    tickLine={false}
                    width={40}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 8,
                      border: "1px solid #dce3ea",
                      fontSize: 12,
                    }}
                  />
                  <Bar
                    dataKey="Duplicates"
                    fill="#6a7dd6"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="panel">
          <h3
            style={{
              margin: 0,
              padding: "16px 17px",
              borderBottom: "1px solid var(--rg-border)",
              fontSize: "14px",
            }}
          >
            Other issues by branch
          </h3>

          <div className="trend-chart-wrap">
            {branches.length === 0 ? (
              <div className="empty-chart">
                No branches with analyzed data yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={otherIssueChartData}>
                  <CartesianGrid stroke="#edf1f4" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 11, fill: "#8291a1" }}
                    axisLine={{ stroke: "#dce3ea" }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 11, fill: "#8291a1" }}
                    axisLine={false}
                    tickLine={false}
                    width={34}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      borderRadius: 8,
                      border: "1px solid #dce3ea",
                      fontSize: 12,
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: "12px" }}
                  />
                  {otherIssueTypes.map((type) => (
                    <Bar
                      key={type}
                      dataKey={OTHER_ISSUE_LABELS[type]}
                      stackId="issues"
                      fill={OTHER_ISSUE_COLORS[type]}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

      </div>

      <div className="panel">
        <h3
          style={{
            margin: 0,
            padding: "16px 17px",
            borderBottom: "1px solid var(--rg-border)",
            fontSize: "14px",
          }}
        >
          All branches
        </h3>

        {branches.length === 0 ? (
          <div className="empty-chart">No branches yet.</div>
        ) : (
          <div className="trend-branch-list">
            {branches.map((branch) => (
              <div className="trend-branch-row" key={branch.branch_id}>
                <span className="trend-branch-name">
                  {branch.branch_name}
                </span>
                <span className="trend-branch-score">
                  {branch.average_quality_score !== null
                    ? `${branch.average_quality_score.toFixed(1)}%`
                    : "—"}
                </span>
                <span className="trend-branch-meta">
                  {branch.dataset_count} upload
                  {branch.dataset_count === 1 ? "" : "s"} ·{" "}
                  {branch.total_issues} issue
                  {branch.total_issues === 1 ? "" : "s"} total
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default BranchComparison;
