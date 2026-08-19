import { useState } from "react";

import { setSession } from "../utils/authClient";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const PORTAL_COPY = {
  admin: {
    heading: "Admin sign in",
    subtitle:
      "Review every branch's uploads, analyze data, and manage users, branches, and validation rules.",
    wrongRoleError:
      "This is a branch account, not an admin account. Switch to \"Branch\" above to sign in.",
  },
  branch: {
    heading: "Branch sign in",
    subtitle:
      "Upload your store's data and review what an admin has analyzed for your branch.",
    wrongRoleError:
      "This is an admin account. Switch to \"Admin\" above to sign in.",
  },
};

// No self-service signup anywhere on this screen, for either portal —
// every account, admin or branch, is created directly by an existing
// admin from User Management. The very first admin account is a
// one-time exception handled outside the UI entirely (POST
// /auth/register called directly, or the break-glass admin-recovery
// endpoint) rather than a "create account" link sitting on a
// production login screen.
function Login({ onAuthenticated }) {
  // Two logins sharing one screen, not two separate routes — the app
  // has no URL router, so "different login pages" here means a
  // portal switch with its own copy and its own role check, rather
  // than a real /admin vs /branch URL. Picking the wrong side is a
  // rejected login with a clear message, not just a UI label — an
  // admin account can't sign in through "Branch" and vice versa.
  const [portal, setPortal] = useState("admin");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const copy = PORTAL_COPY[portal];

  const switchPortal = (nextPortal) => {
    setPortal(nextPortal);
    setError("");
  };

  const handleSubmit = async (event) => {
    event.preventDefault();

    if (submitting) {
      return;
    }

    setError("");
    setSubmitting(true);

    try {
      const response = await fetch(`${API_BASE_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.detail || "Incorrect email or password.");
      }

      const isAdminAccount = data.user?.role === "admin";

      if (portal === "admin" && !isAdminAccount) {
        throw new Error(copy.wrongRoleError);
      }

      if (portal === "branch" && isAdminAccount) {
        throw new Error(copy.wrongRoleError);
      }

      setSession(data.token, data.user);
      onAuthenticated(data.user);
    } catch (err) {
      setError(err.message || "Something went wrong.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <div className="upload-card-top">
          <div className="mini-logo">◈</div>
          <span>RetailGuard AI</span>
        </div>

        <div className="auth-portal-switch" role="tablist" aria-label="Sign in as">
          <button
            type="button"
            role="tab"
            aria-selected={portal === "admin"}
            className={`auth-portal-tab ${portal === "admin" ? "active" : ""}`}
            onClick={() => switchPortal("admin")}
          >
            Admin
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={portal === "branch"}
            className={`auth-portal-tab ${portal === "branch" ? "active" : ""}`}
            onClick={() => switchPortal("branch")}
          >
            Branch
          </button>
        </div>

        <h2 className="auth-title">{copy.heading}</h2>

        <p className="auth-subtitle">{copy.subtitle}</p>

        {error && (
          <div className="error-banner" role="alert">
            <span>!</span>
            <div>
              <strong>Couldn't sign in</strong>
              <p>{error}</p>
            </div>
            <button type="button" onClick={() => setError("")}>×</button>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <label htmlFor="auth-email">Email</label>
          <input
            id="auth-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />

          <label htmlFor="auth-password">Password</label>
          <input
            id="auth-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />

          <button
            type="submit"
            className="analyze-main-button"
            disabled={submitting}
          >
            {submitting ? "Signing in..." : "Sign in"}
          </button>
        </form>

        {portal === "branch" && (
          <p className="auth-branch-note">
            Branch accounts are created by an admin from User
            Management — ask yours for a login if you don't have one
            yet.
          </p>
        )}
      </div>
    </div>
  );
}

export default Login;
