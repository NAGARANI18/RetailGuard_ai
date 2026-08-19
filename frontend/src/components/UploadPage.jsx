
function UploadPage({ ctx }) {
  const {
    fileInputRef,
    file,
    loading,
    handleFileChange,
    handleDrop,
    handleDragOver,
    handleAnalyze,
    branches,
    selectedBranchId,
    setSelectedBranchId,
    branchesLoading,
    canReview,
    isAdmin
  } = ctx;


      return (
        <div className="screen-container">

          <div className="page-intro">

            <div className="step-title">
              1. UPLOAD SCREEN
            </div>

            <div className="step-subtitle">
              Upload your CSV dataset
            </div>

          </div>

          {!canReview && (
            <div className="viewer-banner">
              <span>◉</span>
              <p>
                Your account is a viewer — you can browse dashboards,
                the audit log, and quality trends, but only a
                reviewer or admin can upload files.
              </p>
            </div>
          )}


          <div className="upload-workspace">

            <div className="upload-card-main">

              <div className="upload-card-top">

                <div className="mini-logo">
                  ◈
                </div>

                <span>
                  RetailGuard AI
                </span>

              </div>


              <div className="upload-card-body">

                <div className="branch-picker">

                  <label htmlFor="branch-select">
                    Store Branch
                  </label>

                  <div className="branch-picker-row">

                    <select
                      id="branch-select"
                      value={selectedBranchId}
                      onChange={(event) =>
                        setSelectedBranchId(
                          event.target.value
                        )
                      }
                      disabled={branchesLoading || !canReview}
                    >
                      <option value="">
                        No branch (unassigned)
                      </option>

                      {branches.map((branch) => (
                        <option
                          key={branch.id}
                          value={branch.id}
                        >
                          {branch.name}
                          {branch.region
                            ? ` — ${branch.region}`
                            : ""}
                          {isAdmin
                            ? ` — ${
                                branch.assigned_users?.length
                                  ? branch.assigned_users.join(", ")
                                  : "unassigned"
                              }`
                            : ""}
                        </option>
                      ))}
                    </select>

                  </div>

                  <p className="branch-picker-hint">
                    {isAdmin
                      ? "Every upload is tagged to a branch, so quality history and automated daily ingestion can be tracked per store. Need a new branch? Add one from User Management."
                      : "Uploads go to your assigned branch. An admin will review and analyze this file before it appears on your dashboard."}
                  </p>

                </div>


                <div
                  className={`drop-zone ${
                    file
                      ? "drop-zone-selected"
                      : ""
                  } ${canReview ? "" : "drop-zone-disabled"}`}
                  onDrop={
                    canReview ? handleDrop : undefined
                  }
                  onDragOver={
                    canReview ? handleDragOver : undefined
                  }
                  onClick={() =>
                    canReview && fileInputRef.current?.click()
                  }
                >

                  <div className="cloud-icon">
                    ☁
                  </div>


                  <h2>
                    {file
                      ? file.name
                      : "Upload Your CSV Dataset"}
                  </h2>


                  <p>
                    {file
                      ? `${(
                          file.size /
                          1024
                        ).toFixed(
                          1
                        )} KB selected`
                      : "Drag and drop your file here, or click to browse"}
                  </p>


                  <span className="upload-hint">
                    Only CSV files are supported, up to 5MB
                  </span>


                  <button
                    type="button"
                    className="choose-button"
                    disabled={!canReview}
                    onClick={(
                      event
                    ) => {
                      event.stopPropagation();

                      fileInputRef.current?.click();
                    }}
                  >
                    {file
                      ? "Choose Another CSV"
                      : "Choose CSV File"}
                  </button>


                  <input
                    ref={
                      fileInputRef
                    }
                    type="file"
                    accept=".csv,text/csv"
                    onChange={
                      handleFileChange
                    }
                    hidden
                  />

                </div>


                {file && (
                  <button
                    className="analyze-main-button"
                    onClick={
                      handleAnalyze
                    }
                    disabled={
                      loading || !canReview
                    }
                  >
                    {isAdmin ? "Analyze Dataset" : "Upload Dataset"}

                    <span>
                      →
                    </span>

                  </button>
                )}

              </div>

            </div>

          </div>

        </div>
      );

}

export default UploadPage;
