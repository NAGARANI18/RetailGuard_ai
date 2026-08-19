import { useEffect, useState } from "react";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const ROLES = ["admin", "reviewer"];

const ROLE_LABELS = {
  admin: "Admin",
  reviewer: "Branch",
};

const ROLE_DESCRIPTIONS = {
  admin: "Manages users, branches, and validation rules; analyzes and cleans every branch's uploads.",
  reviewer: "A branch account — uploads files and sees analysis once an admin has cleaned it; scoped to their one assigned branch, with no access to anything until one is assigned.",
};

function UserManagement({ ctx }) {
  const {
    branches,
    fetchBranches,
    currentUser,
    branchesLoading,
    newBranchName,
    setNewBranchName,
    createBranch,
  } = ctx;

  const [creatingBranch, setCreatingBranch] = useState(false);

  const handleCreateBranch = async () => {
    if (!newBranchName.trim()) {
      return;
    }

    setCreatingBranch(true);

    try {
      await createBranch();
    } finally {
      setCreatingBranch(false);
    }
  };

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [savingUserId, setSavingUserId] = useState(null);

  const [newEmail, setNewEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState("reviewer");
  const [creating, setCreating] = useState(false);

  const [expandedUserId, setExpandedUserId] = useState(null);

  const loadUsers = async () => {
    setLoading(true);
    setError("");

    try {
      const response = await fetch(`${API_BASE_URL}/auth/users`);

      if (!response.ok) {
        throw new Error("Unable to load users.");
      }

      const data = await response.json();
      setUsers(Array.isArray(data?.users) ? data.users : []);
    } catch (err) {
      setError(err.message || "Unable to load users.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadUsers();
  }, []);

  const createUser = async (event) => {
    event.preventDefault();

    if (!newEmail.trim() || !newPassword) {
      setError("Email and password are required.");
      return;
    }

    setCreating(true);
    setError("");

    try {
      const response = await fetch(`${API_BASE_URL}/auth/users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: newEmail.trim(),
          password: newPassword,
          role: newRole,
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.detail || "Unable to create the user.");
      }

      setNewEmail("");
      setNewPassword("");
      setNewRole("reviewer");
      await loadUsers();
    } catch (err) {
      setError(err.message || "Unable to create the user.");
    } finally {
      setCreating(false);
    }
  };

  const updateRole = async (userId, role) => {
    setSavingUserId(userId);
    setError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/auth/users/${userId}/role`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ role }),
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.detail || "Unable to update the role.");
      }

      await loadUsers();
    } catch (err) {
      setError(err.message || "Unable to update the role.");
    } finally {
      setSavingUserId(null);
    }
  };

  const toggleActive = async (user) => {
    setSavingUserId(user.id);
    setError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/auth/users/${user.id}/active`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: !user.is_active }),
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.detail || "Unable to update the account.");
      }

      await loadUsers();
    } catch (err) {
      setError(err.message || "Unable to update the account.");
    } finally {
      setSavingUserId(null);
    }
  };

  const toggleBranch = async (user, branchId) => {
    // One branch per account — picking a branch replaces whatever was
    // assigned before; branchId === null is the explicit "every
    // branch, none assigned" option in the radio group.
    const nextIds = branchId === null ? [] : [branchId];

    setSavingUserId(user.id);
    setError("");

    try {
      const response = await fetch(
        `${API_BASE_URL}/auth/users/${user.id}/branches`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            branch_ids: nextIds,
          }),
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.detail || "Unable to update branch assignments."
        );
      }

      await loadUsers();
      // Keeps the "Create a branch" chips (which show who's assigned)
      // in sync right away, instead of only after a full reload.
      await fetchBranches();
    } catch (err) {
      setError(err.message || "Unable to update branch assignments.");
    } finally {
      setSavingUserId(null);
    }
  };

  return (
    <div className="screen-container">
      <div className="page-intro">
        <div className="step-title">USER MANAGEMENT</div>
        <div className="step-subtitle">
          Every account is either Admin or Branch. "Every branch" is
          an admin-only view — a Branch account gets exactly one
          branch and has no access at all until an admin assigns one.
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

      <div className="panel rule-form-panel" style={{ marginBottom: "12px" }}>
        <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
          Create a branch
        </h3>

        <div className="rule-form-grid" style={{ padding: "16px 17px" }}>
          <div className="rule-field" style={{ gridColumn: "1 / -1" }}>
            <label>Branch name</label>
            <div className="branch-picker-row">
              <input
                type="text"
                className="branch-new-input"
                placeholder="e.g. Kompally"
                value={newBranchName}
                disabled={branchesLoading || creatingBranch}
                onChange={(event) => setNewBranchName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleCreateBranch();
                  }
                }}
              />
              <button
                type="button"
                className="branch-add-button"
                onClick={handleCreateBranch}
                disabled={!newBranchName.trim() || creatingBranch}
              >
                {creatingBranch ? "Adding..." : "+ Add Branch"}
              </button>
            </div>
            <p className="rule-form-note">
              Every upload is tagged to a branch. Once a branch
              exists, assign a branch account to it below.
            </p>
          </div>

          {branches.length > 0 && (
            <div className="owns-tags-row" style={{ gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {branches.map((branch) => {
                const assigned = branch.assigned_users?.length
                  ? branch.assigned_users.join(", ")
                  : "unassigned";

                return (
                  <span
                    key={branch.id}
                    className={`branch-status-pill ${
                      branch.assigned_users?.length
                        ? "branch-status-resolved"
                        : "branch-status-uploaded"
                    }`}
                  >
                    {branch.name} — {assigned}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="panel rule-form-panel">
        <h3 style={{ margin: 0, padding: "16px 17px", borderBottom: "1px solid var(--rg-border)", fontSize: "14px" }}>
          Add a user
        </h3>

        <form className="rule-form-grid" onSubmit={createUser}>
          <div className="rule-field">
            <label>Email</label>
            <input
              type="email"
              value={newEmail}
              onChange={(event) => setNewEmail(event.target.value)}
              placeholder="name@store.com"
            />
          </div>

          <div className="rule-field">
            <label>Password</label>
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="At least 8 characters"
            />
          </div>

          <div className="rule-field">
            <label>Role</label>
            <select
              value={newRole}
              onChange={(event) => setNewRole(event.target.value)}
            >
              {ROLES.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </select>
          </div>

          <div className="rule-form-actions" style={{ gridColumn: "1 / -1" }}>
            <p className="rule-form-note">
              {newRole === "admin"
                ? "A new Admin has access to every branch, no assignment needed — the system supports as many admins as you need."
                : "A new Branch account has no access until you assign it a branch below."}
            </p>
            <button
              type="submit"
              className="primary-green-button"
              disabled={creating}
            >
              {creating
                ? "Adding..."
                : newRole === "admin"
                ? "Add Admin"
                : "Add Branch User"}
            </button>
          </div>
        </form>
      </div>

      <div className="panel" style={{ marginTop: "12px" }}>
        {loading && users.length === 0 ? (
          <div className="empty-chart">Loading…</div>
        ) : users.length === 0 ? (
          <div className="empty-chart">No users yet.</div>
        ) : (
          <div className="rule-list">
            {users.map((user) => {
              const isSelf = user.id === currentUser?.id;
              const isExpanded = expandedUserId === user.id;
              const isSaving = savingUserId === user.id;

              return (
                <div className="rule-row user-row" key={user.id}>
                  <div>
                    <strong>
                      {user.email}
                      {isSelf && <span className="user-you-tag">you</span>}
                    </strong>
                    <p>{ROLE_DESCRIPTIONS[user.role]}</p>
                    <span className="rule-row-scope">
                      {user.is_active ? "Active" : "Deactivated"}
                      {user.role === "admin"
                        ? " · every branch"
                        : user.branch_ids?.length > 0
                        ? ` · ${
                            branches.find((b) => b.id === user.branch_ids[0])
                              ?.name || "1 branch"
                          } only`
                        : " · no branch (no access yet)"}
                    </span>

                    {/* "Every branch" is an admin-only concept — an
                        admin's access is unrestricted regardless of
                        what's picked here, so there's nothing for
                        this picker to actually do on an admin row. */}
                    {isExpanded && user.role !== "admin" && (
                      <div className="user-branch-picker">
                        {branches.length === 0 ? (
                          <span className="user-branch-empty">
                            No branches exist yet.
                          </span>
                        ) : (
                          <>
                            {/* One branch per account, capped at one —
                                this radio group's "none" option is
                                what an empty branch_ids list means:
                                no branch, no access, not "every
                                branch." Unassigning is a real,
                                explicit choice here rather than an
                                un-clickable checkbox. */}
                            <label className="user-branch-checkbox">
                              <input
                                type="radio"
                                name={`branch-picker-${user.id}`}
                                checked={!(user.branch_ids?.length > 0)}
                                disabled={isSaving}
                                onChange={() => toggleBranch(user, null)}
                              />
                              No branch (no access until assigned)
                            </label>

                            {branches.map((branch) => {
                              const checked = (
                                user.branch_ids || []
                              ).includes(branch.id);

                              // A branch already owned by someone else
                              // can't be picked here too — it has to
                              // be freed up on their row first.
                              const ownedByOther = (
                                branch.assigned_users || []
                              ).find((email) => email !== user.email);

                              return (
                                <label
                                  key={branch.id}
                                  className={`user-branch-checkbox${
                                    ownedByOther
                                      ? " user-branch-checkbox-locked"
                                      : ""
                                  }`}
                                  title={
                                    ownedByOther
                                      ? `Already assigned to ${ownedByOther}`
                                      : undefined
                                  }
                                >
                                  <input
                                    type="radio"
                                    name={`branch-picker-${user.id}`}
                                    checked={checked}
                                    disabled={
                                      isSaving || (ownedByOther && !checked)
                                    }
                                    onChange={() =>
                                      toggleBranch(user, branch.id)
                                    }
                                  />
                                  {branch.name}
                                  {ownedByOther && (
                                    <span className="user-branch-owner">
                                      {" "}
                                      ({ownedByOther})
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="user-row-actions">
                    <select
                      value={user.role}
                      disabled={isSaving || isSelf}
                      onChange={(event) =>
                        updateRole(user.id, event.target.value)
                      }
                    >
                      {ROLES.map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      className="rule-delete-button"
                      disabled={isSaving || isSelf}
                      onClick={() => toggleActive(user)}
                    >
                      {user.is_active ? "Deactivate" : "Reactivate"}
                    </button>

                    {user.role !== "admin" && (
                      <button
                        type="button"
                        className="branch-add-button"
                        onClick={() =>
                          setExpandedUserId(isExpanded ? null : user.id)
                        }
                      >
                        {isExpanded ? "Hide branches" : "Branches"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export default UserManagement;
