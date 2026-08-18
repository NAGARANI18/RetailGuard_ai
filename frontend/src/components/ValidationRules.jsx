import { useEffect, useState } from "react";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const RULE_TYPE_LABELS = {
  type: "Column type",
  range: "Value range",
  outlier_sensitivity: "Outlier sensitivity",
};

function describeRule(rule) {
  if (rule.rule_type === "type") {
    return `must be treated as ${rule.expected_type}`;
  }

  if (rule.rule_type === "range") {
    const min = rule.min_value ?? "−∞";
    const max = rule.max_value ?? "∞";
    return `must be between ${min} and ${max}`;
  }

  if (rule.rule_type === "outlier_sensitivity") {
    return `outlier multiplier ${rule.outlier_multiplier} (default is 1.5 — lower is stricter)`;
  }

  return "";
}

function ValidationRules({ ctx }) {
  const { branches, isAdmin } = ctx;

  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [scopeBranchId, setScopeBranchId] = useState("");

  const [columnPattern, setColumnPattern] = useState("");
  const [ruleType, setRuleType] = useState("range");
  const [ruleBranchId, setRuleBranchId] = useState("");
  const [expectedType, setExpectedType] = useState("numeric");
  const [minValue, setMinValue] = useState("");
  const [maxValue, setMaxValue] = useState("");
  const [outlierMultiplier, setOutlierMultiplier] = useState("1.5");
  const [saving, setSaving] = useState(false);

  const loadRules = async (branchId) => {
    setLoading(true);
    setError("");

    try {
      const params = new URLSearchParams();

      if (branchId) {
        params.set("branch_id", branchId);
      }

      const response = await fetch(
        `${API_BASE_URL}/validation-rules?${params.toString()}`
      );

      if (!response.ok) {
        throw new Error("Unable to load validation rules.");
      }

      const data = await response.json();

      setRules(Array.isArray(data?.rules) ? data.rules : []);
    } catch (err) {
      setError(err.message || "Unable to load validation rules.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadRules(scopeBranchId);
  }, [scopeBranchId]);

  const branchName = (branchId) => {
    if (!branchId) {
      return "Every branch (global default)";
    }

    const match = branches.find(
      (branch) => String(branch.id) === String(branchId)
    );

    return match ? match.name : `Branch #${branchId}`;
  };

  const createRule = async () => {
    if (!columnPattern.trim()) {
      setError("Enter the exact column name this rule applies to.");
      return;
    }

    const body = {
      branch_id: ruleBranchId ? Number(ruleBranchId) : null,
      column_pattern: columnPattern.trim(),
      rule_type: ruleType,
    };

    if (ruleType === "type") {
      body.expected_type = expectedType;
    } else if (ruleType === "range") {
      if (minValue.trim() === "" && maxValue.trim() === "") {
        setError("Enter at least a minimum or a maximum value.");
        return;
      }
      if (minValue.trim() !== "") body.min_value = Number(minValue);
      if (maxValue.trim() !== "") body.max_value = Number(maxValue);
    } else if (ruleType === "outlier_sensitivity") {
      if (outlierMultiplier.trim() === "") {
        setError("Enter an outlier multiplier (1.5 is the default).");
        return;
      }
      body.outlier_multiplier = Number(outlierMultiplier);
    }

    setSaving(true);
    setError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/validation-rules`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );

      if (!response.ok) {
        let message = "Unable to create the rule.";

        try {
          const data = await response.json();
          message = data.detail || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      setColumnPattern("");
      setMinValue("");
      setMaxValue("");

      await loadRules(scopeBranchId);
    } catch (err) {
      setError(err.message || "Unable to create the rule.");
    } finally {
      setSaving(false);
    }
  };

  const deleteRule = async (ruleId) => {
    try {
      const response = await fetch(
        `${API_BASE_URL}/validation-rules/${ruleId}`,
        { method: "DELETE" }
      );

      if (!response.ok) {
        throw new Error("Unable to delete the rule.");
      }

      await loadRules(scopeBranchId);
    } catch (err) {
      setError(err.message || "Unable to delete the rule.");
    }
  };

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">VALIDATION RULES</div>
        <div className="step-subtitle">
          Override the built-in keyword-based detection for exact
          column names — per branch, or globally for every branch.
          Columns with no rule keep using the default behavior.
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

      {!isAdmin && (
        <div className="viewer-banner">
          <span>◉</span>
          <p>
            Only an admin can add or remove validation rules. You can
            still see every rule currently in effect below.
          </p>
        </div>
      )}

      {isAdmin && (
      <div className="panel rule-form-panel">
        <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
          Add a rule
        </h3>

        <div className="rule-form-grid">
          <div className="rule-field">
            <label>Column name (exact)</label>
            <input
              type="text"
              placeholder="e.g. Price Each"
              value={columnPattern}
              onChange={(event) =>
                setColumnPattern(event.target.value)
              }
            />
          </div>

          <div className="rule-field">
            <label>Applies to</label>
            <select
              value={ruleBranchId}
              onChange={(event) =>
                setRuleBranchId(event.target.value)
              }
            >
              <option value="">Every branch (global default)</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </div>

          <div className="rule-field">
            <label>Rule type</label>
            <select
              value={ruleType}
              onChange={(event) => setRuleType(event.target.value)}
            >
              <option value="range">Value range</option>
              <option value="type">Column type</option>
              <option value="outlier_sensitivity">
                Outlier sensitivity
              </option>
            </select>
          </div>

          {ruleType === "type" && (
            <div className="rule-field">
              <label>Expected type</label>
              <select
                value={expectedType}
                onChange={(event) =>
                  setExpectedType(event.target.value)
                }
              >
                <option value="numeric">Numeric</option>
                <option value="date">Date</option>
                <option value="text">Text</option>
              </select>
            </div>
          )}

          {ruleType === "range" && (
            <>
              <div className="rule-field">
                <label>Minimum (optional)</label>
                <input
                  type="number"
                  value={minValue}
                  onChange={(event) =>
                    setMinValue(event.target.value)
                  }
                />
              </div>
              <div className="rule-field">
                <label>Maximum (optional)</label>
                <input
                  type="number"
                  value={maxValue}
                  onChange={(event) =>
                    setMaxValue(event.target.value)
                  }
                />
              </div>
            </>
          )}

          {ruleType === "outlier_sensitivity" && (
            <div className="rule-field">
              <label>IQR multiplier (default 1.5)</label>
              <input
                type="number"
                step="0.1"
                value={outlierMultiplier}
                onChange={(event) =>
                  setOutlierMultiplier(event.target.value)
                }
              />
            </div>
          )}
        </div>

        <div className="rule-form-actions">
          <button
            type="button"
            className="primary-green-button"
            onClick={createRule}
            disabled={saving}
          >
            {saving ? "Saving..." : "Add Rule"}
          </button>
        </div>
      </div>
      )}

      <div className="rule-scope-row">
        <label>Show rules effective for</label>
        <select
          value={scopeBranchId}
          onChange={(event) => setScopeBranchId(event.target.value)}
        >
          <option value="">Every rule</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>
      </div>

      <div className="panel" style={{ marginTop: "12px" }}>
        {loading && rules.length === 0 ? (
          <div className="empty-chart">Loading…</div>
        ) : rules.length === 0 ? (
          <div className="empty-chart">
            No rules yet — everything uses the built-in keyword
            defaults.
          </div>
        ) : (
          <div className="rule-list">
            {rules.map((rule) => (
              <div className="rule-row" key={rule.id}>
                <div>
                  <strong>{rule.column_pattern}</strong>
                  <span className="rule-row-type">
                    {RULE_TYPE_LABELS[rule.rule_type]}
                  </span>
                  <p>{describeRule(rule)}</p>
                  <span className="rule-row-scope">
                    {branchName(rule.branch_id)}
                  </span>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    className="rule-delete-button"
                    onClick={() => deleteRule(rule.id)}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default ValidationRules;
