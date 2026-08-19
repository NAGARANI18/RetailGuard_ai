import { useEffect, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

function formatDate(value) {
  if (!value) {
    return "—";
  }

  try {
    return new Date(value).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  } catch {
    return value;
  }
}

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

function DeltaBadge({ delta }) {
  if (delta === null || delta === undefined) {
    return <span className="delta-badge delta-none">No trend yet</span>;
  }

  if (delta > 0) {
    return (
      <span className="delta-badge delta-up">
        ▲ +{delta.toFixed(1)}
      </span>
    );
  }

  if (delta < 0) {
    return (
      <span className="delta-badge delta-down">
        ▼ {delta.toFixed(1)}
      </span>
    );
  }

  return <span className="delta-badge delta-flat">— 0.0</span>;
}

function QualityTrends({ ctx }) {
  const { isAdmin, branches } = ctx;

  const [summary, setSummary] = useState([]);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const [trendPoints, setTrendPoints] = useState([]);
  const [trendLoading, setTrendLoading] = useState(false);
  const [error, setError] = useState("");

  const loadSummary = async () => {
    setSummaryLoading(true);
    setError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/analytics/branch-summary`
      );

      if (!response.ok) {
        throw new Error("Unable to load branch quality summary.");
      }

      const data = await response.json();

      setSummary(Array.isArray(data?.branches) ? data.branches : []);
    } catch (err) {
      setError(err.message || "Unable to load branch quality summary.");
    } finally {
      setSummaryLoading(false);
    }
  };

  useEffect(() => {
    // A branch account never sees the cross-branch "watch list" —
    // just its own branch's trend, straight away. The backend already
    // scopes /analytics/branch-summary to what this account can see,
    // so fetching it here would only ever return this account's own
    // branch(es) anyway — skip the call and go straight to a chart.
    if (isAdmin) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      loadSummary();
    } else if (branches.length > 0) {
      setSelectedBranchId(String(branches[0].id));
    }
  }, [isAdmin, branches]);

  useEffect(() => {
    if (!selectedBranchId) {
      return;
    }

    let cancelled = false;

    const loadTrend = async () => {
      setTrendLoading(true);
      setTrendPoints([]);

      try {
        const response = await fetch(
          `${API_BASE_URL}/analytics/quality-trends?branch_id=${selectedBranchId}`
        );

        if (!response.ok) {
          throw new Error("Unable to load the quality trend.");
        }

        const data = await response.json();

        if (!cancelled) {
          setTrendPoints(
            Array.isArray(data?.points) ? data.points : []
          );
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message || "Unable to load the quality trend.");
        }
      } finally {
        if (!cancelled) {
          setTrendLoading(false);
        }
      }
    };

    loadTrend();

    return () => {
      cancelled = true;
    };
  }, [selectedBranchId]);

  // Before cleaning (scored at detection time, always present once
  // analyzed) vs after (only present once/if this dataset was
  // actually cleaned — null, not 0, so the "after" line only draws
  // where cleaning actually happened instead of implying every
  // upload scored zero before its Apply step).
  const chartData = trendPoints.map((point) => ({
    date: formatDate(point.uploaded_at),
    fullDate: formatDateTime(point.uploaded_at),
    beforeScore: point.quality_score,
    afterScore: point.cleaned_quality_score ?? null,
    unresolvedCount: point.unresolved_row_count ?? null,
    filename: point.filename,
  }));

  const hasAnyCleanedPoint = chartData.some(
    (point) => point.afterScore !== null
  );

  // Row counts and percentage scores don't belong on the same 0-100
  // axis (a count of "12" would look like a rounding error next to
  // "85%") — plotted as bars against their own right-hand axis
  // instead, only once there's at least one nonzero count to show,
  // so a branch with a clean record doesn't carry an empty axis for
  // no reason.
  const hasAnyUnresolvedCount = chartData.some(
    (point) => (point.unresolvedCount || 0) > 0
  );

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">QUALITY TRENDS</div>
        <div className="step-subtitle">
          Every analyzed upload is remembered now, not just the most
          recent one — so "is this branch's data getting worse" is
          something you can actually check.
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

      {isAdmin ? (
        <div className="panel" style={{ marginBottom: "14px" }}>
          <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
            Branches to watch
          </h3>

          {summaryLoading && summary.length === 0 ? (
            <div className="empty-chart">Loading…</div>
          ) : summary.length === 0 ? (
            <div className="empty-chart">
              No branches yet — create one from User Management.
            </div>
          ) : (
            <div className="trend-branch-list">
              {summary.map((branch) => (
                <button
                  type="button"
                  key={branch.branch_id}
                  className={`trend-branch-row ${
                    String(branch.branch_id) === selectedBranchId
                      ? "active"
                      : ""
                  }`}
                  onClick={() =>
                    setSelectedBranchId(String(branch.branch_id))
                  }
                >
                  <span className="trend-branch-name">
                    {branch.branch_name}
                  </span>
                  <span className="trend-branch-score">
                    {branch.latest_quality_score !== null
                      ? `${branch.latest_quality_score.toFixed(1)}%`
                      : "—"}
                  </span>
                  <DeltaBadge delta={branch.delta} />
                  <span className="trend-branch-meta">
                    {branch.dataset_count} upload
                    {branch.dataset_count === 1 ? "" : "s"} ·{" "}
                    {formatDateTime(branch.latest_uploaded_at)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        branches.length > 1 && (
          <div className="panel" style={{ marginBottom: "14px" }}>
            <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
              Your branches
            </h3>

            <div className="trend-branch-list">
              {branches.map((branch) => (
                <button
                  type="button"
                  key={branch.id}
                  className={`trend-branch-row ${
                    String(branch.id) === selectedBranchId
                      ? "active"
                      : ""
                  }`}
                  onClick={() => setSelectedBranchId(String(branch.id))}
                >
                  <span className="trend-branch-name">{branch.name}</span>
                </button>
              ))}
            </div>
          </div>
        )
      )}

      <div className="panel">
        <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
          Quality score over time — before vs. after cleaning
          {selectedBranchId && (
            <span className="trend-chart-subtitle">
              {isAdmin
                ? summary.find(
                    (b) => String(b.branch_id) === selectedBranchId
                  )?.branch_name
                : branches.find(
                    (b) => String(b.id) === selectedBranchId
                  )?.name}
            </span>
          )}
        </h3>

        <div className="trend-chart-wrap">
          {!selectedBranchId ? (
            <div className="empty-chart">
              Pick a branch above to see its quality trend.
            </div>
          ) : trendLoading && chartData.length === 0 ? (
            <div className="empty-chart">Loading…</div>
          ) : chartData.length === 0 ? (
            <div className="empty-chart">
              Not enough uploads yet to chart a trend for this branch.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <ComposedChart
                data={chartData}
                margin={{ top: 16, right: 24, bottom: 8, left: 0 }}
              >
                <CartesianGrid
                  stroke="#edf1f4"
                  vertical={false}
                />
                <XAxis
                  dataKey="date"
                  tick={{ fontSize: 11, fill: "#8291a1" }}
                  axisLine={{ stroke: "#dce3ea" }}
                  tickLine={false}
                />
                <YAxis
                  yAxisId="score"
                  domain={[0, 100]}
                  tick={{ fontSize: 11, fill: "#8291a1" }}
                  axisLine={false}
                  tickLine={false}
                  width={34}
                />
                {hasAnyUnresolvedCount && (
                  <YAxis
                    yAxisId="count"
                    orientation="right"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "#8291a1" }}
                    axisLine={false}
                    tickLine={false}
                    width={34}
                  />
                )}
                <Tooltip
                  formatter={(value, name) => {
                    if (name === "Unresolved records") {
                      return [
                        value === null || value === undefined
                          ? "Not cleaned yet"
                          : value.toLocaleString(),
                        name,
                      ];
                    }

                    return [
                      value === null || value === undefined
                        ? "Not cleaned yet"
                        : `${value}%`,
                      name,
                    ];
                  }}
                  labelFormatter={(_, payload) =>
                    payload?.[0]?.payload?.fullDate || ""
                  }
                  contentStyle={{
                    borderRadius: 8,
                    border: "1px solid #dce3ea",
                    fontSize: 12,
                  }}
                />
                <Legend
                  wrapperStyle={{ fontSize: 11, paddingTop: 8 }}
                />
                {hasAnyUnresolvedCount && (
                  <Bar
                    yAxisId="count"
                    dataKey="unresolvedCount"
                    name="Unresolved records"
                    fill="#a8c8ea"
                    radius={[3, 3, 0, 0]}
                    barSize={18}
                  />
                )}
                <Line
                  yAxisId="score"
                  type="monotone"
                  dataKey="beforeScore"
                  name="Before cleaning"
                  stroke="#d99000"
                  strokeWidth={2.5}
                  dot={{ r: 3, fill: "#d99000" }}
                  activeDot={{ r: 5 }}
                />
                {hasAnyCleanedPoint && (
                  <Line
                    yAxisId="score"
                    type="monotone"
                    dataKey="afterScore"
                    name="After cleaning"
                    stroke="#16a66a"
                    strokeWidth={2.5}
                    dot={{ r: 3, fill: "#16a66a" }}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
}

export default QualityTrends;
