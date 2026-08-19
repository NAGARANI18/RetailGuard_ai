import { useEffect, useState } from "react";

import { setSession } from "../utils/authClient";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

const PORTAL_COPY = {
  admin: {
    heading: "Admin sign in",
    subtitle:
      "Review every branch's uploads, analyze data, and manage users, branches, and validation rules.",
    registerSubtitle:
      "The first account ever created becomes an admin automatically — this is that setup step. Branch accounts aren't self-registered; an admin creates them from User Management once signed in.",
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

function Login({ onAuthenticated }) {
  // Two logins sharing one screen, not two separate routes — the app
  // has no URL router, so "different login pages" here means a
  // portal switch with its own copy and its own role check, rather
  // than a real /admin vs /branch URL. Picking the wrong side is a
  // rejected login with a clear message, not just a UI label — an
  // admin account can't sign in through "Branch" and vice versa.
  const [portal, setPortal] = useState("admin");

  // Branch accounts are provisioned by an admin (User Management),
  // never self-registered — only the Admin portal ever offers this,
  // and only for the one-time bootstrap step before any admin exists
  // yet (the backend closes POST /auth/register for good after that
  // — see needsSetup below, sourced from GET /auth/setup-status).
  const [mode, setMode] = useState("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Defaults to false (register hidden) so a slow/failed status check
  // never accidentally reveals a bootstrap step that's actually
  // already closed.
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    let cancelled = false;

    fetch(`${API_BASE_URL}/auth/setup-status`)
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setNeedsSetup(Boolean(data.needs_setup));
        }
      })
      .catch(() => {
        // Stay hidden on failure — see the default above.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const isRegister = portal === "admin" && mode === "register" && needsSetup;
  const copy = PORTAL_COPY[portal];

  const switchPortal = (nextPortal) => {
    setPortal(nextPortal);
    setMode("login");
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
      const response = await fetch(
        `${API_BASE_URL}/auth/${isRegister ? "register" : "login"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.detail ||
            (isRegister
              ? "Unable to create your account."
              : "Incorrect email or password.")
        );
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

        <h2 className="auth-title">
          {isRegister ? "Create the first admin account" : copy.heading}
        </h2>

        <p className="auth-subtitle">
          {isRegister ? copy.registerSubtitle : copy.subtitle}
        </p>

        {error && (
          <div className="error-banner" role="alert">
            <span>!</span>
            <div>
              <strong>
                {isRegister ? "Couldn't create account" : "Couldn't sign in"}
              </strong>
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
            autoComplete={isRegister ? "new-password" : "current-password"}
            required
            minLength={isRegister ? 8 : undefined}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {isRegister && (
            <span className="auth-hint">At least 8 characters.</span>
          )}

          <button
            type="submit"
            className="analyze-main-button"
            disabled={submitting}
          >
            {submitting
              ? isRegister
                ? "Creating account..."
                : "Signing in..."
              : isRegister
              ? "Create account"
              : "Sign in"}
          </button>
        </form>

        {portal === "admin" && needsSetup && (
          <button
            type="button"
            className="auth-switch-mode"
            onClick={() => {
              setMode(isRegister ? "login" : "register");
              setError("");
            }}
          >
            {isRegister
              ? "Already have an account? Sign in"
              : "Setting this up for the first time? Create the admin account"}
          </button>
        )}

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
