function AppShell({ ctx, children }) {
  const {
    successMessage,
    setSuccessMessage,
    error,
    setError,
    activePage,
    navigate,
    analysis,
    file,
    dataset,
    loading,
    isCleaned,
    currentUser,
    isAdmin,
    canReview,
    handleLogout,
    handleConfigureCleaning,
  } = ctx;

  // The workflow follows the user's current product location.
  // Completed stages stay green; the current screen is the active
  // stage. Analysis (detection) and Preprocessing (cleaning) are two
  // separate, ordered steps now — analysis has to happen first, so
  // an admin actually sees what's wrong before configuring how to
  // fix it.
  let currentStep = 0;

  if (loading) {
    currentStep = 1;
  } else if (activePage === "upload") {
    currentStep = 0;
  } else if (activePage === "preprocessing") {
    currentStep = 2;
  } else if (activePage === "downloads") {
    currentStep = 4;
  } else if (activePage === "dashboard" || activePage === "issue-details") {
    currentStep = isCleaned ? 3 : 1;
  } else if (file) {
    currentStep = 0;
  }

  const steps = [
    { label: "Upload", icon: "↑" },
    { label: "Analyze", icon: "⌕" },
    { label: "Preprocessing", icon: "⚙" },
    { label: "Auto-Clean", icon: "◆" },
    { label: "Download", icon: "↓" },
  ];

  const stepState = (index) => {
    if (index < currentStep) return "completed";
    if (index === currentStep) return "active";
    return "pending";
  };

  return (
    <div className="app">
      {successMessage && (
        <div className="success-banner" role="status">
          <span>✓</span>
          <div>
            <strong>Done</strong>
            <p>{successMessage}</p>
          </div>
          <button type="button" onClick={() => setSuccessMessage("")}>×</button>
        </div>
      )}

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

      <div className="app-body">
        <aside className="sidebar">
          <div className="sidebar-brand" onClick={() => navigate("upload")} role="button" tabIndex={0}>
            <div className="brand-logo">✓</div>
            <div>
              <strong>RetailGuard AI</strong>
              <span>Data Quality Guardian</span>
            </div>
          </div>

          <nav className="sidebar-nav" aria-label="Primary navigation">
            {isAdmin ? (
              <>
                <button className={`side-nav ${activePage === "upload" ? "active" : ""}`} onClick={() => navigate("upload")}>
                  <span>⌂</span> Upload
                </button>
                <button className={`side-nav ${activePage === "admin-queue" ? "active" : ""}`} onClick={() => navigate("admin-queue")}>
                  <span>▣</span> Admin Queue
                </button>
                <button className={`side-nav ${activePage === "dashboard" || activePage === "issue-details" ? "active" : ""}`} onClick={() => navigate("dashboard")} disabled={!analysis}>
                  <span>▦</span> Dashboard
                </button>
                <button className={`side-nav ${activePage === "preprocessing" ? "active" : ""}`} onClick={handleConfigureCleaning} disabled={!analysis}>
                  <span>⚙</span> Preprocessing
                </button>
                <button className={`side-nav ${activePage === "downloads" ? "active" : ""}`} onClick={() => navigate("downloads")} disabled={!isCleaned}>
                  <span>⇩</span> Downloads
                </button>
                <button className={`side-nav ${activePage === "branch-comparison" ? "active" : ""}`} onClick={() => navigate("branch-comparison")}>
                  <span>◫</span> Branch Comparison
                </button>
                <button className={`side-nav ${activePage === "quality-trends" ? "active" : ""}`} onClick={() => navigate("quality-trends")}>
                  <span>▲</span> Quality Trends
                </button>
                <button className={`side-nav ${activePage === "users" ? "active" : ""}`} onClick={() => navigate("users")}>
                  <span>☺</span> Users
                </button>
              </>
            ) : (
              <>
                {canReview && (
                  <button className={`side-nav ${activePage === "upload" ? "active" : ""}`} onClick={() => navigate("upload")}>
                    <span>⌂</span> Upload
                  </button>
                )}
                <button className={`side-nav ${activePage === "branch-datasets" ? "active" : ""}`} onClick={() => navigate("branch-datasets")}>
                  <span>▤</span> My Datasets
                </button>
                <button className={`side-nav ${activePage === "dashboard" || activePage === "issue-details" ? "active" : ""}`} onClick={() => navigate("dashboard")} disabled={!analysis}>
                  <span>▦</span> Dashboard
                </button>
                <button className={`side-nav ${activePage === "downloads" ? "active" : ""}`} onClick={() => navigate("downloads")} disabled={!isCleaned}>
                  <span>⇩</span> Downloads
                </button>
                <button className={`side-nav ${activePage === "quality-trends" ? "active" : ""}`} onClick={() => navigate("quality-trends")}>
                  <span>▲</span> Quality Trends
                </button>
              </>
            )}
          </nav>

          <div className="sidebar-status">
            <span className="status-check">✓</span>
            <div>
              <strong>System Status</strong>
              <span>All Systems Operational</span>
            </div>
          </div>

          {currentUser && (
            <div className="sidebar-user">
              <div className="sidebar-user-info">
                <span className="sidebar-user-email">{currentUser.email}</span>
                <span className="sidebar-user-role">
                  {currentUser.role === "admin" ? "Admin" : "Branch"}
                </span>
              </div>
              <button type="button" className="sidebar-logout" onClick={handleLogout}>
                Log out
              </button>
            </div>
          )}

          <div className="sidebar-footer">
            <span>RetailGuard AI</span>
            <strong>v2.0</strong>
          </div>
        </aside>

        <main className="main-content">
          <header className="content-topbar">
            <div>
              <span className="topbar-kicker">DATA QUALITY PLATFORM</span>
              <h1>
                {activePage === "upload" && "Upload Dataset"}
                {activePage === "preprocessing" && "Preprocessing"}
                {activePage === "dashboard" && "Dashboard"}
                {activePage === "issue-details" && "Cleaning Report"}
                {activePage === "downloads" && "Downloads"}
                {activePage === "quality-trends" && "Quality Trends"}
                {activePage === "users" && "User Management"}
                {activePage === "admin-queue" && "Admin Queue"}
                {activePage === "branch-comparison" && "Branch Comparison"}
                {activePage === "branch-datasets" && "My Datasets"}
              </h1>
              <p>{analysis ? (file?.name || dataset?.filename || "Dataset") : "Validate, analyze and automatically clean your data quality."}</p>
            </div>
            <div className="topbar-dataset">
              <span className="dataset-dot" />
              {analysis ? "Cleaned" : "Ready for Upload"}
            </div>
          </header>

          {children}

          <div className="workflow-bar" aria-label="Pipeline workflow">
            <div className="workflow-title">
              <span>WORKFLOW</span>
              <strong>{steps[currentStep].label}</strong>
            </div>
            <div className="workflow-steps">
              {steps.map((step, index) => (
                <div
                  className={`workflow-node ${stepState(index)}`}
                  key={step.label}
                  aria-current={index === currentStep ? "step" : undefined}
                >
                  <div className="workflow-line" aria-hidden="true" />
                  <div className="workflow-marker">{stepState(index) === "completed" ? "✓" : step.icon}</div>
                  <span>{step.label}</span>
                </div>
              ))}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export default AppShell;
