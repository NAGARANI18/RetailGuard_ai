
function LoadingPage({ ctx }) {
  const {
    progress,
    loadingStep,
    loadingSteps,
  } = ctx;


      return (
        <div className="screen-container">

          <div className="page-intro">

            <div className="step-title">
              2. ANALYSIS IN PROGRESS
            </div>

            <div className="step-subtitle">
              System is analyzing your dataset
            </div>

          </div>


          <div className="loading-workspace">

            <div className="loading-card">

              <h2>
                Analyzing Dataset...
              </h2>

              <p>
                Please wait while we analyze your
                data for quality issues.
              </p>


              <div
                className="progress-ring"
                style={{
                  "--progress":
                    `${progress * 3.6}deg`,
                }}
              >

                <div className="progress-ring-inner">

                  <strong>
                    {progress}%
                  </strong>

                </div>

              </div>


              <div className="loading-checklist">

                {loadingSteps.map(
                  (
                    step,
                    index
                  ) => (

                    <div
                      className={`loading-check ${
                        index <
                        loadingStep
                          ? "completed"
                          : index ===
                            loadingStep
                          ? "current"
                          : ""
                      }`}
                      key={
                        step
                      }
                    >

                      <span>
                        {index <
                        loadingStep
                          ? "✓"
                          : index ===
                            loadingStep
                          ? "●"
                          : "○"}
                      </span>

                      <div>
                        {step}
                      </div>

                    </div>

                  )
                )}

              </div>

            </div>

          </div>

        </div>
      );

}

export default LoadingPage;
