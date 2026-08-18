import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import "./App.css";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";


// =========================================================
// MAIN APP
// =========================================================

function App() {
  const fileInputRef = useRef(null);

  const [activePage, setActivePage] = useState("upload");

  const [file, setFile] = useState(null);
  const [dataset, setDataset] = useState(null);
  const [analysis, setAnalysis] = useState(null);

  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [loadingStep, setLoadingStep] = useState(0);

  const [error, setError] = useState("");

  // =======================================================
  // REVIEW FEEDBACK / ACTION STATE
  // =======================================================

  const [successMessage, setSuccessMessage] = useState("");
  const [reviewProcessing, setReviewProcessing] = useState(false);
  const [rejectConfirmOpen, setRejectConfirmOpen] = useState(false);

  // =======================================================
  // QUARANTINE / REVIEW
  // =======================================================

  const [quarantineRows, setQuarantineRows] = useState([]);
  const [currentReviewIndex, setCurrentReviewIndex] =
    useState(0);

  const [reviewIssueFilter, setReviewIssueFilter] =
    useState("");

  const [reviewAction, setReviewAction] =
    useState(null);

  const [correctingRow, setCorrectingRow] =
    useState(null);

  const [correctedValue, setCorrectedValue] =
    useState("");

  const [correctionReason, setCorrectionReason] =
    useState("");

  const [correctingColumn, setCorrectingColumn] =
    useState("");

  const [processedRows, setProcessedRows] =
    useState([]);

  const [quarantineLoading, setQuarantineLoading] =
    useState(false);

  // Final datasets after human review. These are always synced
  // from the backend after Accept / Correct / Reject.
  const [finalCleanRows, setFinalCleanRows] =
    useState([]);

  const [finalQuarantineRows, setFinalQuarantineRows] =
    useState([]);

  const [finalDatasetSynced, setFinalDatasetSynced] =
    useState(false);



  // =======================================================
  // ISSUE DETAILS
  //
  // IMPORTANT:
  // This is separate from quarantine review.
  //
  // Example:
  // Missing Values -> repaired/clean records
  // Duplicates -> duplicate records
  // Wrong Types -> wrong type records
  // Outliers -> outlier records
  // =======================================================

  const [selectedIssue, setSelectedIssue] =
    useState(null);

  const [issueDetailRows, setIssueDetailRows] =
    useState([]);

  const [issueDetailColumns, setIssueDetailColumns] =
    useState([]);

  const [issueDetailSource, setIssueDetailSource] =
    useState(null);

  // =======================================================
  // LOADING STEPS
  // =======================================================

  const loadingSteps = [
    "Loading dataset",
    "Profiling columns",
    "Detecting missing values",
    "Detecting duplicates",
    "Detecting invalid values",
    "Detecting outliers",
    "Generating report",
  ];


  // =======================================================
  // FILE SELECTION
  // =======================================================

  const resetAnalysisState = () => {
    setDataset(null);
    setAnalysis(null);

    setQuarantineRows([]);
    setProcessedRows([]);
    setFinalCleanRows([]);
    setFinalQuarantineRows([]);
    setFinalDatasetSynced(false);
    setRejectConfirmOpen(false);

    setCurrentReviewIndex(0);
    setReviewIssueFilter("");

    setReviewAction(null);

    setCorrectingRow(null);
    setCorrectingColumn("");
    setCorrectedValue("");
    setCorrectionReason("");

    setSelectedIssue(null);
    setIssueDetailRows([]);
    setIssueDetailColumns([]);
    setIssueDetailSource(null);

    setProgress(0);
    setLoadingStep(0);

    setSuccessMessage("");
    setReviewProcessing(false);
  };


  const handleFileChange = (event) => {
    const selectedFile =
      event.target.files?.[0];

    if (!selectedFile) {
      return;
    }

    if (
      !selectedFile.name
        .toLowerCase()
        .endsWith(".csv")
    ) {
      setError(
        "Please select a CSV file."
      );

      return;
    }

    setError("");
    setFile(selectedFile);

    resetAnalysisState();

    setActivePage("upload");
  };


  // =======================================================
  // DRAG AND DROP
  // =======================================================

  const handleDrop = (event) => {
    event.preventDefault();

    const droppedFile =
      event.dataTransfer.files?.[0];

    if (!droppedFile) {
      return;
    }

    if (
      !droppedFile.name
        .toLowerCase()
        .endsWith(".csv")
    ) {
      setError(
        "Only CSV files are supported."
      );

      return;
    }

    setError("");
    setFile(droppedFile);

    resetAnalysisState();

    setActivePage("upload");
  };


  const handleDragOver = (event) => {
    event.preventDefault();
  };


  // =======================================================
  // LOADING PROGRESS
  // =======================================================

  useEffect(() => {
    if (!loading) {
      return;
    }

    setProgress(5);
    setLoadingStep(0);

    let cancelled = false;

    const timer = setInterval(() => {
      if (cancelled) {
        return;
      }

      setProgress((previous) => {
        if (previous >= 92) {
          return previous;
        }

        const next =
          previous +
          Math.floor(
            Math.random() * 7
          ) +
          2;

        return Math.min(
          next,
          92
        );
      });

      setLoadingStep((previous) => {
        if (
          previous >=
          loadingSteps.length - 1
        ) {
          return previous;
        }

        return previous + 1;
      });
    }, 900);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [loading]);


  // =======================================================
  // UPLOAD + ANALYZE + QUARANTINE
  // =======================================================

  const handleAnalyze = async () => {
    if (!file) {
      setError(
        "Please select a CSV file first."
      );

      return;
    }

    setLoading(true);
    setError("");

    resetAnalysisState();

    try {
      // ---------------------------------------------------
      // STEP 1: UPLOAD
      // ---------------------------------------------------

      const formData = new FormData();

      formData.append(
        "file",
        file
      );

      const uploadResponse =
        await fetch(
          `${API_BASE_URL}/upload`,
          {
            method: "POST",
            body: formData,
          }
        );

      if (!uploadResponse.ok) {
        let message =
          "Unable to upload dataset.";

        try {
          const data =
            await uploadResponse.json();

          message =
            data.detail ||
            data.message ||
            message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const uploadData =
        await uploadResponse.json();

      console.log(
        "UPLOAD RESPONSE:",
        uploadData
      );

      setDataset(uploadData);

      const datasetId =
        uploadData.dataset_id ||
        uploadData.id ||
        uploadData.file_id;

      if (!datasetId) {
        throw new Error(
          "Upload succeeded, but FastAPI did not return a dataset_id."
        );
      }


      // ---------------------------------------------------
      // STEP 2: ANALYSIS
      // ---------------------------------------------------

      const analysisResponse =
        await fetch(
          `${API_BASE_URL}/analysis/${datasetId}`,
          {
            method: "POST",
          }
        );

      if (!analysisResponse.ok) {
        let message =
          "Analysis failed.";

        try {
          const data =
            await analysisResponse.json();

          message =
            data.detail ||
            data.message ||
            message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const analysisData =
        await analysisResponse.json();

      console.log(
        "ANALYSIS RESPONSE:",
        analysisData
      );


      // ---------------------------------------------------
      // STEP 3: GET AFFECTED ROW INDICES
      // ---------------------------------------------------

      const affectedIndices =
        extractAffectedRowIndices(
          analysisData
        );

      console.log(
        "AFFECTED INDICES:",
        affectedIndices
      );


      // ---------------------------------------------------
      // STEP 4: QUARANTINE
      // ---------------------------------------------------

      let quarantineData = {};

      try {
        const quarantineResponse =
          await fetch(
            `${API_BASE_URL}/quarantine/${datasetId}`,
            {
              method: "POST",
              headers: {
                "Content-Type":
                  "application/json",
              },
              body: JSON.stringify(
                affectedIndices
              ),
            }
          );

        if (
          quarantineResponse.ok
        ) {
          quarantineData =
            await quarantineResponse.json();

          console.log(
            "QUARANTINE RESPONSE:",
            quarantineData
          );
        } else {
          console.warn(
            "Quarantine endpoint returned:",
            quarantineResponse.status
          );
        }
      } catch (quarantineError) {
        console.warn(
          "Quarantine processing unavailable:",
          quarantineError
        );
      }


      // ---------------------------------------------------
      // STEP 5: MERGE
      // ---------------------------------------------------

      const finalAnalysisData = {
        ...analysisData,
        ...quarantineData,

        dataset:
          quarantineData?.dataset ||
          analysisData?.dataset ||
          {
            dataset_id:
              datasetId,
            filename:
              file.name,
          },

        summary:
          quarantineData?.summary ||
          analysisData?.summary ||
          {},

        issues:
          analysisData?.issues ||
          quarantineData?.issues ||
          {},

        issue_distribution:
          analysisData?.issue_distribution ||
          quarantineData?.issue_distribution ||
          [],

        column_quality:
          analysisData?.column_quality ||
          quarantineData?.column_quality ||
          [],

        details:
          analysisData?.details ||
          quarantineData?.details ||
          {},

        quarantine_rows:
          quarantineData?.quarantine_rows ||
          quarantineData?.quarantineRows ||
          quarantineData?.flagged_rows ||
          quarantineData?.flaggedRows ||
          analysisData?.quarantine_rows ||
          analysisData?.quarantineRows ||
          analysisData?.flagged_rows ||
          analysisData?.flaggedRows ||
          [],

        clean_rows:
          quarantineData?.clean_rows ||
          quarantineData?.cleanRows ||
          analysisData?.clean_rows ||
          analysisData?.cleanRows ||
          [],

        clean_file:
          quarantineData?.clean_file ||
          quarantineData?.cleanFile ||
          analysisData?.clean_file ||
          analysisData?.cleanFile ||
          null,

        quarantine_file:
          quarantineData?.quarantine_file ||
          quarantineData?.quarantineFile ||
          analysisData?.quarantine_file ||
          analysisData?.quarantineFile ||
          null,

        combined_file:
          quarantineData?.combined_file ||
          quarantineData?.combinedFile ||
          analysisData?.combined_file ||
          analysisData?.combinedFile ||
          null,
      };


      console.log(
        "FINAL ANALYSIS:",
        finalAnalysisData
      );


      // ---------------------------------------------------
      // FINISH
      // ---------------------------------------------------

      setProgress(100);

      setLoadingStep(
        loadingSteps.length - 1
      );

      await new Promise(
        (resolve) =>
          setTimeout(
            resolve,
            500
          )
      );

      setAnalysis(
        finalAnalysisData
      );


      const extractedRows =
        extractQuarantineRows(
          finalAnalysisData
        );

      console.log(
        "QUARANTINE ROWS:",
        extractedRows
      );

      setQuarantineRows(
        extractedRows
      );

      setCurrentReviewIndex(0);

      setActivePage(
        "dashboard"
      );
    } catch (err) {
      console.error(
        "PIPELINE ERROR:",
        err
      );

      if (
        err instanceof TypeError &&
        err.message ===
          "Failed to fetch"
      ) {
        setError(
          "Unable to connect to FastAPI. Make sure the backend is running on http://127.0.0.1:8000."
        );
      } else {
        setError(
          err.message ||
            "Something went wrong while processing the dataset."
        );
      }
    } finally {
      setLoading(false);
    }
  };


  // =======================================================
  // RE-ANALYZE
  // =======================================================

  const handleReanalyze = () => {
    if (!file) {
      setActivePage("upload");
      return;
    }

    handleAnalyze();
  };


  // =======================================================
  // NEW DATASET
  // =======================================================

  const handleNewDataset = () => {
    setFile(null);

    resetAnalysisState();

    setError("");

    if (
      fileInputRef.current
    ) {
      fileInputRef.current.value =
        "";
    }

    setActivePage("upload");
  };


  // =======================================================
  // NAVIGATION
  // =======================================================

    // =======================================================
  // NAVIGATION
  // =======================================================

  const navigate = (page) => {
    setError("");
    setActivePage(page);
  };


  // =======================================================
  // REVIEW QUARANTINE
  // LOAD THE ACTUAL QUARANTINED DATASET
  // =======================================================

  // =======================================================
  // FINAL DATASET HELPERS
  // =======================================================

  const getDatasetFilename = (reference) => {
    if (!reference) {
      return "";
    }

    // Backend may return either a URL, a POSIX path, or a Windows
    // absolute path such as C:\\Users\\...\\file.csv.
    // The API routes expect ONLY the filename.
    let value = String(reference)
      .split("?")[0]
      .split("#")[0]
      .trim();

    // Decode only URI encoding; keep ordinary filenames untouched.
    try {
      value = decodeURIComponent(value);
    } catch {
      // Keep the original value when it is not valid URI encoding.
    }

    const parts = value.split(/[\\/]+/);
    return parts[parts.length - 1] || value;
  };


  const fetchCSVRows = async (url) => {
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(
        `Unable to fetch dataset (${response.status}).`
      );
    }

    const csvText = await response.text();
    const matrix = parseCSVText(csvText);

    if (matrix.length < 2) {
      return [];
    }

    const headers = matrix[0].map(
      (header, index) =>
        String(
          header || `Column ${index + 1}`
        ).trim()
    );

    return matrix.slice(1).map((values, rowIndex) => {
      const row = {};

      headers.forEach((header, columnIndex) => {
        row[header] =
          values[columnIndex] ?? "";
      });

      return row;
    });
  };


  const syncFinalDatasets = async () => {
    if (!analysis) {
      return {
        cleanRows: [],
        quarantineRows: [],
      };
    }

    const cleanReference =
      analysis?.clean_file ||
      analysis?.cleanFile ||
      null;

    const quarantineReference =
      analysis?.quarantine_file ||
      analysis?.quarantineFile ||
      analysis?.quarantine_report ||
      analysis?.quarantineReport ||
      null;

    let cleanRows = [];
    let remainingQuarantineRows = [];

    // -------------------------------------------------------
    // Always read the backend's actual final clean CSV.
    // -------------------------------------------------------
    if (cleanReference) {
      const cleanFilename =
        getDatasetFilename(cleanReference);

      if (cleanFilename) {
        try {
          cleanRows = await fetchCSVRows(
            `${API_BASE_URL}/review/download/clean/${encodeURIComponent(
              cleanFilename
            )}`
          );
        } catch (cleanError) {
          console.warn(
            "FINAL CLEAN DATASET SYNC FAILED:",
            cleanError
          );
        }
      }
    }

    // -------------------------------------------------------
    // Always read the backend's actual remaining quarantine CSV.
    // -------------------------------------------------------
    if (quarantineReference) {
      const quarantineFilename =
        getDatasetFilename(
          quarantineReference
        );

      if (quarantineFilename) {
        try {
          remainingQuarantineRows =
            await fetchCSVRows(
              `${API_BASE_URL}/review/download/quarantine/${encodeURIComponent(
                quarantineFilename
              )}`
            );
        } catch (quarantineError) {
          console.warn(
            "FINAL QUARANTINE DATASET SYNC FAILED:",
            quarantineError
          );
        }
      }
    }

    // -------------------------------------------------------
    // Fallback to arrays already returned by analysis.
    // -------------------------------------------------------
    if (
      cleanRows.length === 0 &&
      Array.isArray(analysis?.clean_rows)
    ) {
      cleanRows = analysis.clean_rows;
    }

    if (
      cleanRows.length === 0 &&
      Array.isArray(analysis?.cleanRows)
    ) {
      cleanRows = analysis.cleanRows;
    }

    if (
      remainingQuarantineRows.length === 0 &&
      Array.isArray(analysis?.quarantine_rows)
    ) {
      remainingQuarantineRows =
        normalizeReviewRows(
          analysis.quarantine_rows
        );
    }

    if (
      remainingQuarantineRows.length === 0 &&
      Array.isArray(analysis?.quarantineRows)
    ) {
      remainingQuarantineRows =
        normalizeReviewRows(
          analysis.quarantineRows
        );
    }

    setFinalCleanRows(cleanRows);
    setFinalQuarantineRows(
      remainingQuarantineRows
    );
    setFinalDatasetSynced(true);

    // Keep the dashboard's data source synchronized too.
    setAnalysis((previous) => {
      if (!previous) {
        return previous;
      }

      const previousSummary =
        previous.summary || {};

      return {
        ...previous,
        clean_rows: cleanRows,
        quarantine_rows:
          remainingQuarantineRows,
        summary: {
          ...previousSummary,
          clean_rows: cleanRows.length,
          quarantined_rows:
            remainingQuarantineRows.length,
          quarantine_rows:
            remainingQuarantineRows.length,
        },
      };
    });

    return {
      cleanRows,
      quarantineRows:
        remainingQuarantineRows,
    };
  };


  const getReviewFilename = () => {
    return getDatasetFilename(
      analysis?.quarantine_file ||
        analysis?.quarantineFile ||
        analysis?.quarantine_report ||
        analysis?.quarantineReport ||
        null
    );
  };


  const getBackendReviewId = (row) => {
    const value =
      row?.review_id ??
      row?.reviewId ??
      row?.original_review_id;

    if (value !== undefined && value !== null) {
      const numeric = Number(value);

      if (Number.isInteger(numeric)) {
        return numeric;
      }
    }

    return null;
  };


  const refreshReviewRowsFromBackend = async () => {
    const quarantineFilename =
      getReviewFilename();

    if (!quarantineFilename) {
      return [];
    }

    const response = await fetch(
      `${API_BASE_URL}/review/quarantine/${encodeURIComponent(
        quarantineFilename
      )}`
    );

    if (!response.ok) {
      let message =
        "Unable to refresh quarantine records.";

      try {
        const data = await response.json();
        message = data.detail || message;
      } catch {
        // ignore response parsing failure
      }

      throw new Error(message);
    }

    const data = await response.json();

    const records =
      Array.isArray(data?.records)
        ? normalizeReviewRecordsFromBackend(
            data.records
          )
        : [];

    setQuarantineRows(records);

    if (Array.isArray(data?.columns)) {
      // The review screen derives columns from row values, so
      // no separate state is required here.
    }

    return records;
  };


  const updateReviewSummary = (
    cleanCount,
    quarantineCount
  ) => {
    setAnalysis((previous) => {
      if (!previous) {
        return previous;
      }

      const previousSummary =
        previous.summary || {};

      return {
        ...previous,
        summary: {
          ...previousSummary,
          clean_rows: cleanCount,
          cleanRows: cleanCount,
          quarantined_rows: quarantineCount,
          quarantine_rows: quarantineCount,
        },
      };
    });
  };


  const handleReviewQuarantine = async () => {
    setError("");
    setQuarantineLoading(true);

    try {
      if (!file || !analysis) {
        throw new Error(
          "Please upload and analyze a dataset first."
        );
      }

      // ---------------------------------------------------
      // 1. If analysis already contains row-level quarantine
      //    records, use them directly.
      // ---------------------------------------------------

      // The backend quarantine CSV is authoritative after human review.
      // Do not return early from analysis.quarantine_rows because those
      // values are only a snapshot and can be stale after Accept/Correct.

      // ---------------------------------------------------
      // 2. The dashboard/download flow already knows the
      //    generated quarantine file. Load that actual file.
      //    This is the important fix.
      // ---------------------------------------------------

      const quarantineReference =
        analysis?.quarantine_file ||
        analysis?.quarantineFile ||
        analysis?.quarantine_report ||
        analysis?.quarantineReport ||
        analysis?.files?.quarantine_report ||
        analysis?.files?.quarantine_file ||
        null;

      let records = [];

      if (quarantineReference) {
        const reference = String(
          quarantineReference
        );

        const possibleUrls = [];

        // If backend already returned a complete URL.
        if (
          reference.startsWith("http://") ||
          reference.startsWith("https://")
        ) {
          possibleUrls.push(reference);
        } else {
          // Most importantly, use the same generated file/path
          // that the working Downloads screen uses.
          possibleUrls.push(
            `${API_BASE_URL}${
              reference.startsWith("/")
                ? reference
                : `/${reference}`
            }`
          );

          // The repair backend creates <stem>_quarantine.csv.
          // Always try the real review endpoint and the working
          // quarantine download endpoint for that generated file.
          const cleanName = reference
            .split("/")
            .pop();

          if (cleanName) {
            const cleanStem = cleanName
              .replace(/\.[^.]+$/, "")
              .replace(/_quarantine$/i, "");

            const quarantineName =
              `${cleanStem}_quarantine.csv`;

            possibleUrls.push(
              `${API_BASE_URL}/review/quarantine/${encodeURIComponent(
                quarantineName
              )}`
            );

            possibleUrls.push(
              `${API_BASE_URL}/repair/download/quarantine/${encodeURIComponent(
                quarantineName
              )}`
            );
          }
        }

        for (const url of possibleUrls) {
          try {
            const response = await fetch(url);

            if (!response.ok) {
              continue;
            }

            const contentType =
              response.headers.get("content-type") || "";

            if (
              contentType.includes("application/json")
            ) {
              const data = await response.json();

              if (Array.isArray(data?.records)) {
                records = normalizeReviewRecordsFromBackend(
                  data.records
                );
              } else if (
                Array.isArray(data?.quarantine_rows)
              ) {
                records = normalizeReviewRows(
                  data.quarantine_rows
                );
              }
            } else {
              const csvText = await response.text();

              if (csvText.trim()) {
                records = csvTextToReviewRows(
                  csvText
                );
              }
            }

            if (records.length > 0) {
              break;
            }
          } catch (loadError) {
            console.warn(
              "Quarantine source failed:",
              url,
              loadError
            );
          }
        }
      }

      // ---------------------------------------------------
      // 3. Final backend fallback.
      // ---------------------------------------------------

      if (records.length === 0) {
        try {
          const sourceName = String(file.name || "");
          const stem = sourceName
            .replace(/\.[^.]+$/, "")
            .replace(/_quarantine$/i, "");
          const quarantineName =
            `${stem}_quarantine.csv`;

          // First ask the JSON review endpoint.
          const reviewResponse = await fetch(
            `${API_BASE_URL}/review/quarantine/${encodeURIComponent(
              quarantineName
            )}`,
            {
              method: "GET",
              headers: {
                Accept: "application/json",
              },
            }
          );

          if (reviewResponse.ok) {
            const data = await reviewResponse.json();

            if (Array.isArray(data?.records)) {
              records = normalizeReviewRecordsFromBackend(
                data.records
              );
            }
          }

          // If the JSON endpoint did not return rows, use the
          // actual repair download endpoint and parse its CSV.
          if (records.length === 0) {
            const csvResponse = await fetch(
              `${API_BASE_URL}/repair/download/quarantine/${encodeURIComponent(
                quarantineName
              )}`
            );

            if (csvResponse.ok) {
              const csvText = await csvResponse.text();

              if (csvText.trim()) {
                records = csvTextToReviewRows(
                  csvText
                );
              }
            }
          }
        } catch (fallbackError) {
          console.warn(
            "Review endpoint fallback failed:",
            fallbackError
          );
        }
      }

      // ---------------------------------------------------
      // 4. Show the actual review page only when records exist.
      // ---------------------------------------------------

      if (records.length === 0) {
        throw new Error(
          "The analysis reports quarantined records, but no row-level quarantine data was returned. Re-analyze the dataset once and try Review Quarantine again."
        );
      }

      setQuarantineRows(records);

      // Synchronize the real clean/quarantine datasets from disk so the
      // dashboard counts and Downloads page always use final data.
      try {
        await syncFinalDatasets();
      } catch (syncError) {
        console.warn(
          "Initial final dataset sync failed:",
          syncError
        );
      }

      setCurrentReviewIndex(0);
      setReviewIssueFilter("");
      setReviewAction(null);
      setCorrectingRow(null);
      setCorrectingColumn("");
      setActivePage("review");
    } catch (err) {
      console.error(
        "QUARANTINE REVIEW ERROR:",
        err
      );

      setError(
        err.message ||
          "Unable to load quarantine records."
      );
    } finally {
      setQuarantineLoading(false);
    }
  };


  // =======================================================
  // SUMMARY
  // =======================================================

  const summary =
    analysis?.summary || {};

  const issues =
    analysis?.issues || {};

  const details =
    analysis?.details || {};

  const qualityScore =
    Number(
      summary.quality_score ??
        analysis?.quality_score ??
        analysis?.qualityScore ??
        0
    );


  const totalRows =
    Number(
      summary.rows ??
        summary.total_rows ??
        summary.totalRows ??
        analysis?.total_rows ??
        0
    );


  const totalColumns =
    Number(
      summary.columns ??
        summary.total_columns ??
        summary.totalColumns ??
        analysis?.total_columns ??
        0
    );


  const affectedRows =
    Number(
      summary.affected_rows ??
        summary.flagged_rows ??
        summary.quarantine_rows ??
        analysis?.affected_rows ??
        quarantineRows.length ??
        0
    );


  const backendCleanRows =
    Number(
      summary.clean_rows ??
        summary.cleanRows ??
        (Array.isArray(
          analysis?.clean_rows
        )
          ? analysis.clean_rows.length
          : 0)
    );


  const cleanRows =
    backendCleanRows > 0
      ? backendCleanRows
      : Math.max(
          0,
          totalRows -
            affectedRows
        );


  const totalIssues =
    Object.values(
      issues
    ).reduce(
      (sum, value) =>
        sum +
        Number(
          value || 0
        ),
      0
    );


  // =======================================================
  // ISSUE DISTRIBUTION
  // =======================================================

  const issueDistribution =
    useMemo(() => {
      if (
        Array.isArray(
          analysis?.issue_distribution
        )
      ) {
        return analysis.issue_distribution;
      }

      if (
        Array.isArray(
          analysis?.issueDistribution
        )
      ) {
        return analysis.issueDistribution;
      }

      return [
        {
          name: "Missing Values",
          count:
            Number(
              issues.missing_values ??
                issues.missing ??
                0
            ),
        },

        {
          name: "Wrong Data Types",
          count:
            Number(
              issues.wrong_data_types ??
                issues.wrong_types ??
                issues.invalid_types ??
                0
            ),
        },

        {
          name: "Duplicates",
          count:
            Number(
              issues.duplicates ??
                issues.duplicate ??
                0
            ),
        },

        {
          name: "Out of Range",
          count:
            Number(
              issues.out_of_range ??
                issues.out_of_range_values ??
                0
            ),
        },

        {
          name: "Statistical Outliers",
          count:
            Number(
              issues.statistical_outliers ??
                issues.outliers ??
                0
            ),
        },
      ].filter(
        (item) =>
          item.count > 0
      );
    }, [
      analysis,
      issues,
    ]);


  // =======================================================
  // COLUMN QUALITY
  // =======================================================

  const columnQuality =
    Array.isArray(
      analysis?.column_quality
    )
      ? analysis.column_quality
      : Array.isArray(
          analysis?.columnQuality
        )
      ? analysis.columnQuality
      : [];


  // =======================================================
  // QUARANTINE REVIEW FILTER
  // =======================================================

  const reviewRows =
    useMemo(() => {
      if (
        !reviewIssueFilter
      ) {
        return quarantineRows;
      }

      return quarantineRows.filter(
        (row) =>
          rowMatchesIssue(
            row,
            reviewIssueFilter
          )
      );
    }, [
      quarantineRows,
      reviewIssueFilter,
    ]);


  const currentRow =
    reviewRows[
      currentReviewIndex
    ] || null;


  // =======================================================
  // IMPORTANT:
  // VIEW DETAILS
  //
  // DO NOT USE QUARANTINE ROWS FOR EVERY CATEGORY.
  //
  // First determine whether the category has its own
  // detailed records.
  // =======================================================

  const handleViewDetails = (
    issueName
  ) => {
    console.log(
      "VIEW DETAILS CLICKED:",
      issueName
    );

    setError("");
    setReviewAction(null);
    setCorrectingRow(null);

    const normalized =
      normalizeIssueName(
        issueName
      );

    // -----------------------------------------------------
    // Extract category-specific data
    // -----------------------------------------------------

    const categoryData =
      extractIssueDetails(
        analysis,
        issueName
      );

    console.log(
      "CATEGORY DATA:",
      categoryData
    );


    // -----------------------------------------------------
    // If category has quarantined records,
    // open quarantine review.
    //
    // BUT ONLY IF THOSE RECORDS ACTUALLY BELONG TO
    // THIS CATEGORY.
    // -----------------------------------------------------

    const categoryQuarantineRows =
      quarantineRows.filter(
        (row) =>
          rowMatchesIssue(
            row,
            issueName
          )
      );


    // -----------------------------------------------------
    // Determine final disposition.
    // -----------------------------------------------------

    const categoryDisposition =
      getIssueDisposition(
        analysis,
        issueName,
        categoryData,
        categoryQuarantineRows
      );


    console.log(
      "CATEGORY DISPOSITION:",
      categoryDisposition
    );


    // -----------------------------------------------------
    // QUARANTINE
    // -----------------------------------------------------

    if (
      categoryDisposition ===
        "quarantine" &&
      categoryQuarantineRows.length >
        0
    ) {
      setReviewIssueFilter(
        issueName
      );

      setCurrentReviewIndex(
        0
      );

      setActivePage(
        "review"
      );

      return;
    }


    // -----------------------------------------------------
    // CLEANED / REPAIRED
    // -----------------------------------------------------

    if (
      categoryDisposition ===
        "clean" ||
      categoryData.rows.length >
        0
    ) {
      setSelectedIssue(
        issueName
      );

      setIssueDetailRows(
        categoryData.rows
      );

      setIssueDetailColumns(
        categoryData.columns
      );

      setIssueDetailSource(
        categoryData.source
      );

      setActivePage(
        "issue-details"
      );

      return;
    }


    // -----------------------------------------------------
    // EVEN IF THERE ARE NO RECORDS, SHOW CATEGORY DETAILS
    // INSTEAD OF "NO RECORDS FOUND".
    // -----------------------------------------------------

    setSelectedIssue(
      issueName
    );

    setIssueDetailRows([]);

    setIssueDetailColumns(
      categoryData.columns
    );

    setIssueDetailSource(
      categoryData.source ||
        {
          count:
            getIssueCount(
              analysis,
              issueName
            ),
          message:
            "The backend returned the issue count, but not row-level records for this category.",
        }
    );

    setActivePage(
      "issue-details"
    );
  };


  // =======================================================
  // SHOW ALL QUARANTINE
  // =======================================================

  const handleShowAllIssues = () => {
    setReviewIssueFilter("");

    setCurrentReviewIndex(0);

    setReviewAction(null);

    setActivePage(
      "review"
    );
  };


  // =======================================================
  // REVIEW ACTION HELPERS
  // =======================================================

  const upsertProcessedRow = (updatedRow) => {
    const identifier = getRowIdentifier(updatedRow);

    setProcessedRows((previous) => {
      const withoutCurrent = previous.filter(
        (row) => getRowIdentifier(row) !== identifier
      );

      return [
        ...withoutCurrent,
        updatedRow,
      ];
    });
  };


  // =======================================================
  // ACCEPT / REJECT / CORRECT PERSISTENCE
  // =======================================================

  const handleAccept = async () => {
    if (!currentRow || reviewProcessing) {
      return;
    }

    const reviewId = getBackendReviewId(
      currentRow
    );

    const quarantineFilename =
      getReviewFilename();

    if (
      reviewId === null ||
      !quarantineFilename
    ) {
      setError(
        "Unable to identify the quarantine record. Please re-analyze the dataset and try again."
      );
      return;
    }

    setReviewProcessing(true);
    setError("");
    setSuccessMessage("");

    const recordNumber =
      currentRow.row_number ??
      currentRow.rowNumber ??
      currentReviewIndex + 1;

    try {
      const response = await fetch(
        `${API_BASE_URL}/review/quarantine/${encodeURIComponent(
          quarantineFilename
        )}/${reviewId}/accept`,
        {
          method: "POST",
        }
      );

      if (!response.ok) {
        let message =
          "Unable to accept the record.";

        try {
          const data = await response.json();
          message = data.detail || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      const result = await response.json();

      // Keep a local review history for the current session.
      upsertProcessedRow({
        ...currentRow,
        review_status: "accepted",
        status: "clean",
        reviewer_action: "accept",
        reviewed_at: new Date().toISOString(),
      });

      // IMPORTANT: reload the actual files from backend.
      const finalData =
        await syncFinalDatasets();

      const nextRows =
        await refreshReviewRowsFromBackend();

      setQuarantineRows(nextRows);
      setReviewAction(null);

      if (nextRows.length === 0) {
        setCurrentReviewIndex(0);
        setSuccessMessage(
          `Record #${recordNumber} accepted and added to clean data. All quarantine records have been reviewed.`
        );
        setReviewProcessing(false);
        setActivePage("downloads");
        return;
      }

      // The accepted row was removed from the backend file.
      // Keep the current position when possible.
      setCurrentReviewIndex((previous) =>
        Math.min(
          previous,
          nextRows.length - 1
        )
      );

      setSuccessMessage(
        `Record #${recordNumber} accepted and added to clean data. Clean: ${finalData.cleanRows.length}, Quarantine: ${finalData.quarantineRows.length}.`
      );

      updateReviewSummary(
        finalData.cleanRows.length,
        finalData.quarantineRows.length
      );

    } catch (err) {
      console.error(
        "ACCEPT RECORD ERROR:",
        err
      );

      setError(
        err.message ||
          "Unable to accept the record."
      );
    } finally {
      setReviewProcessing(false);
    }
  };


  const handleReject = () => {
    if (!currentRow || reviewProcessing) {
      return;
    }

    // Reject must first show the same visible confirmation feedback
    // used by the other review actions. The actual API call is made
    // only after the user confirms.
    setError("");
    setSuccessMessage("");
    setRejectConfirmOpen(true);
  };


  const confirmReject = async () => {
    if (!currentRow || reviewProcessing) {
      return;
    }

    setRejectConfirmOpen(false);

    const reviewId = getBackendReviewId(
      currentRow
    );

    const quarantineFilename =
      getReviewFilename();

    if (
      reviewId === null ||
      !quarantineFilename
    ) {
      setError(
        "Unable to identify the quarantine record. Please re-analyze the dataset and try again."
      );
      return;
    }

    setReviewProcessing(true);
    setError("");
    setSuccessMessage("");

    const recordNumber =
      currentRow.row_number ??
      currentRow.rowNumber ??
      currentReviewIndex + 1;

    try {
      const response = await fetch(
        `${API_BASE_URL}/review/quarantine/${encodeURIComponent(
          quarantineFilename
        )}/${reviewId}/reject`,
        {
          method: "POST",
        }
      );

      if (!response.ok) {
        let message =
          "Unable to reject the record.";

        try {
          const data = await response.json();
          message = data.detail || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      upsertProcessedRow({
        ...currentRow,
        review_status: "rejected",
        status: "quarantine",
        reviewer_action: "reject",
        reviewed_at: new Date().toISOString(),
      });

      const finalData =
        await syncFinalDatasets();

      // Rejected rows intentionally remain in quarantine.
      // Advance the UI only; the backend record stays intact.
      setReviewAction(null);

      if (
        currentReviewIndex <
        reviewRows.length - 1
      ) {
        setCurrentReviewIndex(
          (previous) => previous + 1
        );
      } else {
        setSuccessMessage(
          `Record #${recordNumber} rejected and kept in quarantine. Clean: ${finalData.cleanRows.length}, Quarantine: ${finalData.quarantineRows.length}.`
        );
        setActivePage("downloads");
      }

      updateReviewSummary(
        finalData.cleanRows.length,
        finalData.quarantineRows.length
      );

    } catch (err) {
      console.error(
        "REJECT RECORD ERROR:",
        err
      );

      setError(
        err.message ||
          "Unable to reject the record."
      );
    } finally {
      setReviewProcessing(false);
    }
  };


  // =======================================================
  // PREVIOUS REVIEW
  // =======================================================

  const movePreviousReview = () => {
    setReviewAction(null);
    setError("");

    if (
      currentReviewIndex >
      0
    ) {
      setCurrentReviewIndex(
        (previous) => previous - 1
      );
    }
  };


  // =======================================================
  // CORRECTION
  // =======================================================

  const getCorrectionColumn = (row) => {
    if (!row) {
      return "";
    }

    const problemColumns =
      row.problem_columns ||
      row.problemColumns ||
      row.invalid_columns ||
      row.invalidColumns ||
      [];

    if (Array.isArray(problemColumns) && problemColumns.length > 0) {
      return problemColumns[0];
    }

    const firstValue = getFirstValue(row);

    return firstValue?.key || "";
  };


  const openCorrection = () => {
    if (!currentRow) {
      return;
    }

    const column = getCorrectionColumn(
      currentRow
    );

    setCorrectingRow(
      currentRow
    );

    setCorrectingColumn(
      column
    );

    setCorrectedValue(
      column
        ? currentRow[column] ?? ""
        : ""
    );

    setCorrectionReason("");
    setReviewAction("correct");

    setActivePage(
      "correct"
    );
  };


  const saveCorrection = async () => {
    if (!correctingRow || reviewProcessing) {
      return;
    }

    if (!correctedValue.trim()) {
      setError(
        "Please enter a corrected value."
      );
      return;
    }

    const column =
      correctingColumn ||
      getCorrectionColumn(
        correctingRow
      );

    const reviewId = getBackendReviewId(
      correctingRow
    );

    const quarantineFilename =
      getReviewFilename();

    if (!column) {
      setError(
        "Unable to determine which column should be corrected."
      );
      return;
    }

    if (
      reviewId === null ||
      !quarantineFilename
    ) {
      setError(
        "Unable to identify the quarantine record. Please re-analyze the dataset and try again."
      );
      return;
    }

    setReviewProcessing(true);
    setError("");
    setSuccessMessage("");

    const recordNumber =
      correctingRow.row_number ??
      currentReviewIndex + 1;

    try {
      const response = await fetch(
        `${API_BASE_URL}/review/quarantine/${encodeURIComponent(
          quarantineFilename
        )}/${reviewId}/edit`,
        {
          method: "PUT",
          headers: {
            "Content-Type":
              "application/json",
          },
          body: JSON.stringify({
            [column]: correctedValue,
          }),
        }
      );

      if (!response.ok) {
        let message =
          "Unable to save the correction.";

        try {
          const data = await response.json();
          message = data.detail || message;
        } catch {
          // ignore
        }

        throw new Error(message);
      }

      // Keep a local review history as well.
      upsertProcessedRow({
        ...correctingRow,
        [column]: correctedValue,
        review_status: "corrected",
        status: "clean",
        reviewer_action: "correct",
        corrected_column: column,
        corrected_value: correctedValue,
        correction_reason: correctionReason,
        reviewed_at: new Date().toISOString(),
      });

      // IMPORTANT: the backend has physically moved the corrected
      // row into repaired/clean. Reload the actual CSVs.
      const finalData =
        await syncFinalDatasets();

      const nextRows =
        await refreshReviewRowsFromBackend();

      setQuarantineRows(nextRows);
      setCorrectingRow(null);
      setCorrectingColumn("");
      setCorrectedValue("");
      setCorrectionReason("");
      setReviewAction(null);
      setError("");

      if (nextRows.length === 0) {
        setCurrentReviewIndex(0);
        setSuccessMessage(
          `Record #${recordNumber} corrected and moved to clean data. All quarantine records have been reviewed.`
        );
        setReviewProcessing(false);
        setActivePage("downloads");
        return;
      }

      setCurrentReviewIndex((previous) =>
        Math.min(
          previous,
          nextRows.length - 1
        )
      );

      setSuccessMessage(
        `Record #${recordNumber} corrected and moved to clean data. Clean: ${finalData.cleanRows.length}, Quarantine: ${finalData.quarantineRows.length}.`
      );

      updateReviewSummary(
        finalData.cleanRows.length,
        finalData.quarantineRows.length
      );

      setActivePage("review");

    } catch (err) {
      console.error(
        "SAVE CORRECTION ERROR:",
        err
      );

      setError(
        err.message ||
          "Unable to save the correction."
      );
    } finally {
      setReviewProcessing(false);
    }
  };


  // =======================================================
  // DOWNLOAD
  // =======================================================

  const downloadCSV = async (
    type = "combined"
  ) => {
    if (!file) {
      return;
    }

    setError("");

    try {
      // ---------------------------------------------------
      // BEFORE human review: use the backend-generated files.
      // ---------------------------------------------------
      if (!finalDatasetSynced) {
        const backendFile =
          type === "clean"
            ? analysis?.clean_file
            : type === "quarantine"
            ? analysis?.quarantine_file
            : analysis?.combined_file;

        if (
          backendFile &&
          typeof backendFile === "string"
        ) {
          const downloadUrl =
            backendFile.startsWith("http")
              ? backendFile
              : `${API_BASE_URL}${
                  backendFile.startsWith("/")
                    ? backendFile
                    : `/${backendFile}`
                }`;

          window.open(
            downloadUrl,
            "_blank"
          );

          return;
        }
      }

      // ---------------------------------------------------
      // AFTER human review: use the actual final datasets
      // synced from repaired/clean and repaired/quarantine.
      // ---------------------------------------------------
      if (type === "clean") {
        if (finalCleanRows.length === 0) {
          throw new Error(
            "The final clean dataset contains no records."
          );
        }

        const csv = objectsToCSV(
          finalCleanRows
        );

        const blob = new Blob(
          [csv],
          {
            type:
              "text/csv;charset=utf-8;",
          }
        );

        const url = URL.createObjectURL(blob);

        triggerDownload(
          url,
          `${removeExtension(
            file.name
          )}_clean.csv`
        );

        URL.revokeObjectURL(url);

        setSuccessMessage(
          `Clean CSV downloaded successfully (${finalCleanRows.length} records).`
        );

        return;
      }


      if (type === "quarantine") {
        const csv = objectsToCSV(
          finalQuarantineRows
        );

        const blob = new Blob(
          [csv],
          {
            type:
              "text/csv;charset=utf-8;",
          }
        );

        const url = URL.createObjectURL(blob);

        triggerDownload(
          url,
          `${removeExtension(
            file.name
          )}_quarantine.csv`
        );

        URL.revokeObjectURL(url);

        setSuccessMessage(
          `Quarantine CSV downloaded successfully (${finalQuarantineRows.length} records).`
        );

        return;
      }


      // ---------------------------------------------------
      // COMBINED DATASET
      // ---------------------------------------------------
      // The combined dataset must represent the COMPLETE
      // original dataset, not just clean + quarantine files.
      // The clean/quarantine files contain only the respective
      // subsets. Therefore start from the uploaded CSV and overlay
      // the human-review status for affected rows.
      // ---------------------------------------------------

      const originalText =
        await file.text();

      const matrix = parseCSVText(
        originalText
      );

      if (matrix.length < 2) {
        throw new Error(
          "The original dataset is empty."
        );
      }

      const headers = matrix[0].map(
        (header, index) =>
          String(
            header || `Column ${index + 1}`
          ).trim()
      );

      const originalRows =
        matrix.slice(1).map(
          (values) => {
            const row = {};

            headers.forEach(
              (header, index) => {
                row[header] =
                  values[index] ?? "";
              }
            );

            return row;
          }
        );

      const affectedIndices =
        extractAffectedRowIndices(
          analysis
        );

      const processedByReviewId =
        new Map(
          processedRows.map(
            (row) => [
              String(
                getBackendReviewId(row) ??
                  getRowIdentifier(row)
              ),
              row,
            ]
          )
        );

      const pendingByReviewId =
        new Map(
          quarantineRows.map(
            (row) => [
              String(
                getBackendReviewId(row) ??
                  getRowIdentifier(row)
              ),
              row,
            ]
          )
        );

      const combinedRows =
        originalRows.map(
          (row, originalIndex) => {
            const reviewIndex =
              affectedIndices.indexOf(
                originalIndex
              );

            const reviewedRow =
              reviewIndex >= 0
                ? processedByReviewId.get(
                    String(reviewIndex)
                  )
                : null;

            const pendingRow =
              reviewIndex >= 0
                ? pendingByReviewId.get(
                    String(reviewIndex)
                  )
                : null;

            const result = {
              ...row,
            };

            if (reviewedRow) {
              Object.keys(reviewedRow).forEach(
                (key) => {
                  if (
                    ![
                      "review_id",
                      "row_number",
                      "reason",
                    ].includes(key)
                  ) {
                    if (
                      key in result ||
                      [
                        "status",
                        "review_status",
                        "reviewer_action",
                        "corrected_column",
                        "corrected_value",
                        "correction_reason",
                        "reviewed_at",
                      ].includes(key)
                    ) {
                      result[key] =
                        reviewedRow[key];
                    }
                  }
                }
              );

              result.status =
                reviewedRow.review_status ===
                  "rejected"
                  ? "quarantine"
                  : "clean";

              result.review_status =
                reviewedRow.review_status;

              result.reviewer_action =
                reviewedRow.reviewer_action;
            } else if (pendingRow) {
              result.status =
                "quarantine";

              result.review_status =
                "pending";
            } else if (reviewIndex >= 0) {
              result.status =
                "quarantine";

              result.review_status =
                "pending";
            } else {
              result.status =
                "clean";

              result.review_status =
                "clean";
            }

            return result;
          }
        );

      const csv = objectsToCSV(
        combinedRows
      );

      const blob = new Blob(
        [csv],
        {
          type:
            "text/csv;charset=utf-8;",
        }
      );

      const url = URL.createObjectURL(
        blob
      );

      triggerDownload(
        url,
        `${removeExtension(
          file.name
        )}_combined.csv`
      );

      URL.revokeObjectURL(url);

      setSuccessMessage(
        `Combined CSV downloaded successfully (${combinedRows.length} records).`
      );

    } catch (err) {
      console.error(
        "DOWNLOAD ERROR:",
        err
      );

      setError(
        err.message ||
          "Unable to download file."
      );
    }
  };


  // =======================================================
  // UPLOAD PAGE
  // =======================================================

  const renderUploadPage =
    () => {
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

                <div
                  className={`drop-zone ${
                    file
                      ? "drop-zone-selected"
                      : ""
                  }`}
                  onDrop={
                    handleDrop
                  }
                  onDragOver={
                    handleDragOver
                  }
                  onClick={() =>
                    fileInputRef.current?.click()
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
                    Only CSV files are supported
                  </span>


                  <button
                    type="button"
                    className="choose-button"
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
                      loading
                    }
                  >
                    Analyze Dataset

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
    };


  // =======================================================
  // LOADING PAGE
  // =======================================================

  const renderLoadingPage =
    () => {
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
    };


  // =======================================================
  // DASHBOARD
  // =======================================================

  const getQualityVerdict = (score) => {

    if (score >= 90) {
      return "Looking great";
    }

    if (score >= 75) {
      return "Looking good";
    }

    if (score >= 50) {
      return "Worth a review";
    }

    return "Needs attention";
  };

  const renderDashboard =
    () => {

      const datasetName =
        dataset?.filename ||
        analysis?.dataset
          ?.filename ||
        file?.name ||
        "sales_data.csv";

      return (
        <div className="dashboard-screen">

          <div className="dashboard-header">

            <div>

              <div className="dataset-title">
                Just finished checking{" "}

                <strong>
                  {datasetName}
                </strong>
              </div>


              <div className="dataset-time">
                {totalRows.toLocaleString()}{" "}
                rows scanned
                {affectedRows > 0
                  ? `, ${affectedRows.toLocaleString()} need a second look`
                  : " — nothing needs a second look"}
                .
              </div>

            </div>


            <button
              className="reanalyze-button"
              onClick={
                handleReanalyze
              }
            >
              Re-analyze
            </button>

          </div>


          <div className="metrics-grid">

            <MetricCard
              value={
                totalRows.toLocaleString()
              }
              label="Total Rows"
            />


            <MetricCard
              value={
                totalColumns
              }
              label="Total Columns"
            />


            <MetricCard
              value={
                totalIssues.toLocaleString()
              }
              label="Total Issues"
              danger
            />


            <MetricCard
              value={
                affectedRows.toLocaleString()
              }
              label="In Quarantine"
              warning
            />


            <div className="metric-card score-metric">

              <div>

                <strong>
                  {qualityScore.toFixed(
                    1
                  )}
                  %
                </strong>

                <span>
                  Data Quality Score
                </span>

                <div>
                  {getQualityVerdict(
                    qualityScore
                  )}
                </div>

              </div>


              <div className="mini-score-ring">

                <div
                  style={{
                    "--score":
                      `${
                        Math.min(
                          100,
                          Math.max(
                            0,
                            qualityScore
                          )
                        ) *
                        3.6
                      }deg`,
                  }}
                />

              </div>

            </div>

          </div>


          <div className="dashboard-panels">

            <div className="panel issue-panel">

              <PanelTitle
                title="Issue Distribution"
              />


              <div className="donut-layout">

                <DonutChart
                  items={
                    issueDistribution
                  }
                />


                <div className="chart-legend">

                  {issueDistribution.map(
                    (
                      item,
                      index
                    ) => (

                      <div
                        className="legend-item"
                        key={`${item.name}-${index}`}
                      >

                        <span
                          className={`legend-dot dot-${
                            index % 5
                          }`}
                        />

                        <span>
                          {
                            item.name
                          }
                        </span>

                        <strong>
                          {Number(
                            item.count ||
                              0
                          )}
                        </strong>

                      </div>

                    )
                  )}

                </div>

              </div>

            </div>


            <div className="panel clean-panel">

              <PanelTitle
                title="Clean vs Quarantine"
              />


              <div className="clean-chart">

                <DonutChart
                  items={[
                    {
                      name:
                        "Clean",
                      count:
                        cleanRows,
                    },
                    {
                      name:
                        "Quarantine",
                      count:
                        affectedRows,
                    },
                  ]}
                  cleanMode
                />


                <div className="clean-stats">

                  <div>
                    <span className="green-dot" />

                    Clean

                    <strong>
                      {cleanRows.toLocaleString()}
                    </strong>
                  </div>


                  <div>
                    <span className="orange-dot" />

                    Quarantine

                    <strong>
                      {affectedRows.toLocaleString()}
                    </strong>
                  </div>

                </div>

              </div>

            </div>


            <div className="panel column-overview">

              <PanelTitle
                title="Column Quality Overview"
              />


              {columnQuality.length >
              0 ? (

                <div className="column-bars">

                  {columnQuality
                    .slice(
                      0,
                      6
                    )
                    .map(
                      (
                        column,
                        index
                      ) => {

                        const score =
                          Number(
                            column.score ??
                              column.quality ??
                              0
                          );

                        return (

                          <div
                            className="column-bar-item"
                            key={`${column.column}-${index}`}
                          >

                            <div className="column-bar">

                              <div
                                style={{
                                  height:
                                    `${Math.min(
                                      100,
                                      Math.max(
                                        0,
                                        score
                                      )
                                    )}%`,
                                }}
                              />

                            </div>


                            <strong>
                              {score.toFixed(
                                0
                              )}
                              %
                            </strong>


                            <span>
                              {
                                column.column
                              }
                            </span>

                          </div>

                        );
                      }
                    )}

                </div>

              ) : (

                <div className="empty-chart">
                  We couldn't score your columns for this file.
                </div>

              )}

            </div>

          </div>


          <div className="dashboard-bottom">

            <div className="panel recent-panel">

              <PanelTitle
                title="Recent Issues"
              />


              <div className="issues-table">

                <div className="table-head">

                  <span>
                    Issue Type
                  </span>

                  <span>
                    Count
                  </span>

                  <span>
                    Percentage
                  </span>

                  <span>
                    Action
                  </span>

                </div>


                {issueDistribution
                  .map(
                    (
                      item,
                      index
                    ) => {

                      const count =
                        Number(
                          item.count ||
                            0
                        );

                      const percentage =
                        totalIssues >
                        0
                          ? (
                              (count /
                                totalIssues) *
                              100
                            ).toFixed(
                              0
                            )
                          : 0;

                      return (

                        <div
                          className="table-row"
                          key={`${item.name}-${index}`}
                        >

                          <span>
                            {
                              item.name
                            }
                          </span>


                          <span>
                            {
                              count
                            }
                          </span>


                          <span>
                            {
                              percentage
                            }
                            %
                          </span>


                          <button
                            type="button"
                            onClick={() =>
                              handleViewDetails(
                                item.name
                              )
                            }
                          >
                            View Details
                          </button>

                        </div>

                      );
                    }
                  )}


                {issueDistribution.length ===
                  0 && (

                  <div className="empty-chart">
                    Nothing here — this file came back clean.
                  </div>

                )}

              </div>

            </div>


            <div className="panel next-panel">

              <PanelTitle
                title="What's Next?"
              />


              <div className="next-icon">
                !
              </div>


              <p>
                {affectedRows > 0 ? (
                  <>
                    {affectedRows.toLocaleString()}{" "}
                    row
                    {affectedRows === 1
                      ? ""
                      : "s"}{" "}
                    need a quick decision from
                    you before this file is
                    fully clean.
                  </>
                ) : (
                  "Nice — every row in this file passed. There's nothing left for you to review."
                )}
              </p>


                            <button
                className="review-quarantine-button"
                onClick={
                  handleReviewQuarantine
                }
                disabled={
                  quarantineLoading
                }
              >
                {quarantineLoading
                  ? "Loading Quarantine..."
                  : "Review Quarantine"}
              </button>

            </div>

          </div>

        </div>
      );
    };


  // =======================================================
  // ISSUE DETAILS PAGE
  //
  // THIS IS THE IMPORTANT NEW PAGE.
  //
  // It is NOT the quarantine page.
  //
  // Missing Values can therefore show repaired/clean rows.
  // =======================================================

  const renderIssueDetails =
    () => {

      if (!selectedIssue) {
        return (
          <EmptyState
            icon="◉"
            title="No issue selected"
            description="Select View Details from the dashboard."
            button="Back to Dashboard"
            onClick={() =>
              navigate(
                "dashboard"
              )
            }
          />
        );
      }


      const issueCount =
        getIssueCount(
          analysis,
          selectedIssue
        );


      const disposition =
        getIssueDisposition(
          analysis,
          selectedIssue,
          {
            rows:
              issueDetailRows,
          },
          quarantineRows.filter(
            (row) =>
              rowMatchesIssue(
                row,
                selectedIssue
              )
          )
        );


      return (
        <div className="review-screen">

          <div className="back-link">

            <button
              onClick={() =>
                navigate(
                  "dashboard"
                )
              }
            >
              ← Back to Dashboard
            </button>

          </div>


          <div className="review-heading-row">

            <div>

              <h2>
                {selectedIssue}
              </h2>

              <p>
                Detailed records for this issue category
              </p>

            </div>


            <div
              style={{
                display:
                  "flex",
                gap:
                  "10px",
                alignItems:
                  "center",
              }}
            >

              <span
                style={{
                  padding:
                    "8px 12px",
                  borderRadius:
                    "8px",
                  background:
                    disposition ===
                    "clean"
                      ? "rgba(37,216,121,0.12)"
                      : "rgba(246,162,60,0.12)",
                  color:
                    disposition ===
                    "clean"
                      ? "#25d879"
                      : "#f6a23c",
                  fontSize:
                    "13px",
                  fontWeight:
                    "600",
                }}
              >
                {disposition ===
                "clean"
                  ? "CLEAN / REPAIRED"
                  : "QUARANTINE"}
              </span>

            </div>

          </div>


          <div className="warning-banner">

            <div className="warning-symbol">
              {disposition ===
              "clean"
                ? "✓"
                : "⚠"}
            </div>


            <div>

              <strong>
                {selectedIssue}
              </strong>

              <span>
                {issueDetailRows.length >
                0
                  ? `${issueDetailRows.length.toLocaleString()} records available for inspection.`
                  : `${Number(
                      issueCount || 0
                    ).toLocaleString()} issue occurrences detected.`}
              </span>

            </div>

          </div>


          {/* =================================================
              ROW-LEVEL DATA
          ================================================= */}

          {issueDetailRows.length >
          0 ? (

            <div className="panel record-panel">

              <h3>
                {disposition ===
                "clean"
                  ? "Cleaned / Repaired Records"
                  : "Affected Records"}
              </h3>


              <div
                className="record-table"
                style={{
                  overflowX:
                    "auto",
                }}
              >

                <div
                  className="record-header"
                  style={{
                    minWidth:
                      "900px",
                    gridTemplateColumns:
                      `repeat(${
                        issueDetailColumns.length ||
                        1
                      }, minmax(140px, 1fr))`,
                  }}
                >

                  {issueDetailColumns.map(
                    (
                      column
                    ) => (

                      <span
                        key={
                          column
                        }
                      >
                        {formatColumnName(
                          column
                        )}
                      </span>

                    )
                  )}

                </div>


                {issueDetailRows
                  .slice(
                    0,
                    500
                  )
                  .map(
                    (
                      row,
                      index
                    ) => (

                      <div
                        className="record-row"
                        key={`${getRowIdentifier(
                          row
                        )}-${index}`}
                        style={{
                          minWidth:
                            "900px",
                          gridTemplateColumns:
                            `repeat(${
                              issueDetailColumns.length ||
                              1
                            }, minmax(140px, 1fr))`,
                        }}
                      >

                        {issueDetailColumns.map(
                          (
                            column
                          ) => (

                            <span
                              key={
                                column
                              }
                            >
                              {formatValue(
                                row?.[
                                  column
                                ]
                              )}
                            </span>

                          )
                        )}

                      </div>

                    )
                  )}

              </div>


              {issueDetailRows.length >
                500 && (

                <p
                  style={{
                    marginTop:
                      "15px",
                    opacity:
                      0.65,
                  }}
                >
                  Showing first 500 records.
                  The complete cleaned dataset is
                  available through Download Clean CSV.
                </p>

              )}

            </div>

          ) : (

            /* =================================================
               NO ROW-LEVEL RECORDS
            ================================================= */

            <div className="panel record-panel">

              <h3>
                Issue Details
              </h3>


              <div
                style={{
                  padding:
                    "30px",
                  textAlign:
                    "center",
                }}
              >

                <div
                  style={{
                    fontSize:
                      "40px",
                    marginBottom:
                      "12px",
                  }}
                >
                  {disposition ===
                  "clean"
                    ? "✓"
                    : "⚠"}
                </div>


                <h3>
                  {Number(
                    issueCount || 0
                  ).toLocaleString()}{" "}
                  {selectedIssue} issue occurrences
                </h3>


                <p
                  style={{
                    opacity:
                      0.65,
                    maxWidth:
                      "650px",
                    margin:
                      "10px auto 0",
                    lineHeight:
                      "1.6",
                  }}
                >
                  The backend returned the issue
                  statistics, but did not include
                  row-level records for this category.
                  The category is therefore not being
                  incorrectly treated as quarantine data.
                </p>


                {selectedIssue ===
                  "Missing Values" &&
                  details?.missing && (

                  <div
                    style={{
                      marginTop:
                        "25px",
                      textAlign:
                        "left",
                    }}
                  >

                    <h4>
                      Missing Values by Column
                    </h4>


                    {Array.isArray(
                      details.missing
                    ) &&

                      details.missing.map(
                        (
                          item,
                          index
                        ) => (

                          <div
                            key={`${item.column}-${index}`}
                            style={{
                              display:
                                "flex",
                              justifyContent:
                                "space-between",
                              padding:
                                "10px 14px",
                              borderBottom:
                                "1px solid rgba(255,255,255,0.08)",
                            }}
                          >

                            <span>
                              {
                                item.column
                              }
                            </span>

                            <strong>
                              {Number(
                                item.count ||
                                  0
                              )}
                            </strong>

                          </div>

                        )
                      )}

                  </div>

                )}

              </div>

            </div>

          )}


          {/* =================================================
              DOWNLOAD CLEAN DATA FOR CLEAN CATEGORIES
          ================================================= */}

          {disposition ===
            "clean" && (

            <div
              style={{
                marginTop:
                  "20px",
                display:
                  "flex",
                justifyContent:
                  "flex-end",
              }}
            >

              <button
                className="save-correct-button"
                onClick={() =>
                  downloadCSV(
                    "clean"
                  )
                }
              >
                Download Clean CSV
              </button>

            </div>

          )}


          {/* =================================================
              QUARANTINE BUTTON
          ================================================= */}

          {disposition ===
            "quarantine" &&
            quarantineRows.some(
              (row) =>
                rowMatchesIssue(
                  row,
                  selectedIssue
                )
            ) && (

            <div
              style={{
                marginTop:
                  "20px",
                display:
                  "flex",
                justifyContent:
                  "flex-end",
              }}
            >

              <button
                className="review-quarantine-button"
                onClick={() => {

                  setReviewIssueFilter(
                    selectedIssue
                  );

                  setCurrentReviewIndex(
                    0
                  );

                  navigate(
                    "review"
                  );

                }}
              >
                Review Quarantine Records
              </button>

            </div>

          )}

        </div>
      );
    };


  // =======================================================
  // QUARANTINE REVIEW
  // =======================================================

  const renderReview =
    () => {

      if (!analysis) {
        return (
          <EmptyState
            icon="◉"
            title="Nothing to review yet"
            description="Analyze a dataset first to identify records requiring human review."
            button="Go to Upload"
            onClick={() =>
              navigate(
                "upload"
              )
            }
          />
        );
      }


      if (!currentRow) {

        return (

          <div className="review-complete">

            <div className="complete-icon">
              ✓
            </div>


            <h2>
              No Quarantine Records Found
            </h2>


            <p>
              {reviewIssueFilter
                ? `No quarantine records were found for "${reviewIssueFilter}".`
                : "There are no quarantine records available for review."}
            </p>


            {reviewIssueFilter && (

              <button
                className="primary-green-button"
                onClick={
                  handleShowAllIssues
                }
              >
                Show All Quarantine Records
              </button>

            )}


            {!reviewIssueFilter && (

              <button
                className="primary-green-button"
                onClick={() =>
                  navigate(
                    "downloads"
                  )
                }
              >
                Continue to Downloads
              </button>

            )}

          </div>

        );
      }


      const rowEntries =
        getRowEntries(
          currentRow
        );


      const reason =
        currentRow.reason ||
        currentRow.issue ||
        currentRow.issue_type ||
        currentRow.error ||
        "Data quality issue detected";


      return (

        <div className="review-screen">

          <div className="back-link">

            <button
              onClick={() =>
                navigate(
                  "dashboard"
                )
              }
            >
              ← Back to Dashboard
            </button>

          </div>


          {reviewIssueFilter && (

            <div
              style={{
                display:
                  "flex",
                alignItems:
                  "center",
                justifyContent:
                  "space-between",
                gap:
                  "16px",
                padding:
                  "12px 16px",
                marginBottom:
                  "18px",
                border:
                  "1px solid rgba(37,216,121,0.25)",
                background:
                  "rgba(37,216,121,0.06)",
                borderRadius:
                  "10px",
              }}
            >

              <div>

                <span
                  style={{
                    fontSize:
                      "12px",
                    opacity:
                      0.65,
                    display:
                      "block",
                    marginBottom:
                      "4px",
                  }}
                >
                  QUARANTINE FILTER
                </span>


                <strong
                  style={{
                    color:
                      "#25d879",
                  }}
                >
                  {
                    reviewIssueFilter
                  }
                </strong>

              </div>


              <button
                type="button"
                onClick={
                  handleShowAllIssues
                }
                style={{
                  border:
                    "1px solid rgba(255,255,255,0.15)",
                  background:
                    "transparent",
                  color:
                    "inherit",
                  padding:
                    "8px 14px",
                  borderRadius:
                    "7px",
                  cursor:
                    "pointer",
                }}
              >
                Show All Issues
              </button>

            </div>

          )}


          <div className="review-heading-row">

            <div>

              <h2>
                Quarantine Review
              </h2>


              <p>
                Reviewing record{" "}
                {currentReviewIndex +
                  1}{" "}
                of{" "}
                {
                  reviewRows.length
                }
              </p>

            </div>


            <div className="review-navigation">

              <button
                type="button"
                disabled={
                  reviewProcessing ||
                  currentReviewIndex ===
                  0
                }
                onClick={
                  movePreviousReview
                }
              >
                Previous
              </button>


              <button
                type="button"
                disabled={
                  reviewProcessing ||
                  currentReviewIndex >=
                  reviewRows.length -
                    1
                }
                onClick={() => {
                  setReviewAction(null);
                  setCurrentReviewIndex(
                    (previous) =>
                      previous +
                      1
                  );
                }}
              >
                Next
              </button>

            </div>

          </div>


          <div className="warning-banner">

            <div className="warning-symbol">
              ⚠
            </div>


            <div>

              <strong>
                {reason}
              </strong>


              <span>
                This record was automatically
                flagged and moved to quarantine.
              </span>

            </div>

          </div>


          <div className="review-content-grid">

            <div className="panel record-panel">

              <h3>
                Record Details
              </h3>


              <div className="record-table">

                <div className="record-header">

                  <span>
                    Column
                  </span>

                  <span>
                    Current Value
                  </span>

                  <span>
                    Expected Range / Info
                  </span>

                </div>


                {rowEntries.map(
                  (
                    [key, value],
                    index
                  ) => (

                    <div
                      className="record-row"
                      key={`${key}-${index}`}
                    >

                      <span>
                        {formatColumnName(
                          key
                        )}
                      </span>


                      <span
                        className={
                          isProblemValue(
                            currentRow,
                            key
                          )
                            ? "problem-value"
                            : ""
                        }
                      >
                        {formatValue(
                          value
                        )}
                      </span>


                      <span>
                        {getExpectedInfo(
                          currentRow,
                          key
                        )}
                      </span>

                    </div>

                  )
                )}

              </div>

            </div>


            <div className="panel action-panel">

              <h3>
                Select Action
              </h3>


              <button
                type="button"
                className={`action-card accept ${
                  reviewAction ===
                  "accept"
                    ? "selected"
                    : ""
                }`}
                onClick={handleAccept}
                disabled={reviewProcessing}
              >

                <div>

                  <span className="action-icon">
                    ✓
                  </span>


                  <div>

                    <strong>
                      Accept
                    </strong>


                    <p>
                      This record is correct and
                      should be part of clean data.
                    </p>

                  </div>

                </div>

              </button>


              <button
                type="button"
                className="action-card correct"
                onClick={openCorrection}
                disabled={reviewProcessing}
              >

                <div>

                  <span className="action-icon">
                    ✎
                  </span>


                  <div>

                    <strong>
                      Correct
                    </strong>


                    <p>
                      This record has issues but
                      can be corrected.
                    </p>

                  </div>

                </div>

              </button>


              <button
                type="button"
                className={`action-card reject ${
                  reviewAction ===
                  "reject"
                    ? "selected"
                    : ""
                }`}
                onClick={handleReject}
                disabled={reviewProcessing}
              >

                <div>

                  <span className="action-icon">
                    !
                  </span>


                  <div>

                    <strong>
                      Reject
                    </strong>


                    <p>
                      This record is incorrect and
                      should remain in quarantine.
                    </p>

                  </div>

                </div>

              </button>

            </div>

          </div>

        </div>
      );
    };


  // =======================================================
  // CORRECT PAGE
  // =======================================================

  const renderCorrect =
    () => {

      if (!correctingRow) {
        return null;
      }


      const firstValue =
        getFirstValue(
          correctingRow
        );


      return (

        <div className="correct-screen">

          <button
            className="back-link-button"
            onClick={() => {
              setCorrectingRow(null);
              setCorrectingColumn("");
              setCorrectedValue("");
              setCorrectionReason("");
              setReviewAction(null);
              navigate("review");
            }}
          >
            ← Back to Review
          </button>


          <div className="correct-card">

            <h2>
              Correct Record
            </h2>


            <p>
              You are correcting record{" "}
              {currentReviewIndex +
                1}{" "}
              of{" "}
              {
                reviewRows.length
              }
            </p>


            <div className="current-value-box">

              <span>
                Current Value
              </span>


              <strong>
                {formatColumnName(
                  correctingColumn ||
                    firstValue?.key ||
                    "Value"
                )}
              </strong>


              <div>
                {formatValue(
                  correctingColumn
                    ? correctingRow?.[correctingColumn]
                    : firstValue?.value
                )}
              </div>

            </div>


            <label>
              Correct Value
            </label>


            <input
              className="correct-input"
              value={
                correctedValue
              }
              onChange={(
                event
              ) =>
                setCorrectedValue(
                  event.target.value
                )
              }
            />


            <label>
              Reason (Optional)
            </label>


            <input
              className="correct-input"
              value={
                correctionReason
              }
              onChange={(
                event
              ) =>
                setCorrectionReason(
                  event.target.value
                )
              }
              placeholder="Explain why this value was corrected..."
            />


            <div className="correct-actions">

              <button
                className="cancel-button"
                onClick={() =>
                  navigate(
                    "review"
                  )
                }
              >
                Cancel
              </button>


              <button
                className="save-correct-button"
                onClick={
                  saveCorrection
                }
              >
                Save & Move to Clean
              </button>

            </div>

          </div>

        </div>
      );
    };


  // =======================================================
  // DOWNLOADS
  // =======================================================

  const renderDownloads =
    () => {

      // -----------------------------------------------------
      // IMPORTANT:
      // After review, these counts come from the actual final
      // backend datasets, not from processedRows.length.
      // -----------------------------------------------------
      const displayedCleanRows =
        finalDatasetSynced
          ? finalCleanRows.length
          : cleanRows;

      const displayedQuarantineRows =
        finalDatasetSynced
          ? finalQuarantineRows.length
          : affectedRows;

      return (

        <div className="downloads-screen">

          <div className="download-complete">

            <div className="complete-circle">
              ✓
            </div>


            <h2>
              Analysis Complete!
            </h2>


            <p>
              You can now download your datasets.
            </p>

          </div>


          <div className="download-grid">

            <DownloadCard
              title="Clean Dataset"
              description="All clean and approved records."
              rows={
                displayedCleanRows
              }
              button="Download Clean CSV"
              type="clean"
              onDownload={() =>
                downloadCSV(
                  "clean"
                )
              }
            />


            <DownloadCard
              title="Quarantine Dataset"
              description="All quarantined and rejected records."
              rows={
                displayedQuarantineRows
              }
              button="Download Quarantine CSV"
              type="quarantine"
              onDownload={() =>
                downloadCSV(
                  "quarantine"
                )
              }
            />


            <DownloadCard
              title="Combined Dataset"
              description="All records with status information."
              rows={
                totalRows
              }
              button="Download Combined CSV"
              type="combined"
              onDownload={() =>
                downloadCSV(
                  "combined"
                )
              }
            />

          </div>

        </div>
      );
    };

  // =======================================================
  // ERROR
  // =======================================================

  const renderError =
    () => {

      if (!error) {
        return null;
      }


      return (

        <div className="error-banner">

          <span>
            !
          </span>


          <div>

            <strong>
              Something went wrong
            </strong>


            <p>
              {error}
            </p>

          </div>


          <button
            onClick={() =>
              setError("")
            }
          >
            ×
          </button>

        </div>
      );
    };


  // =======================================================
  // MAIN RENDER
  // =======================================================

  return (

    <div className="app">

      {successMessage && (
        <div className="success-banner">
          <span>✓</span>

          <div>
            <strong>Review Updated</strong>
            <p>{successMessage}</p>
          </div>

          <button
            type="button"
            onClick={() => setSuccessMessage("")}
          >
            ×
          </button>
        </div>
      )}

      {renderError()}


      {rejectConfirmOpen && currentRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-confirm-title"
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "24px",
            background: "rgba(0,0,0,0.72)",
            backdropFilter: "blur(5px)",
          }}
        >
          <div
            style={{
              width: "min(460px, 100%)",
              background: "#0b1117",
              border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: "14px",
              boxShadow: "0 24px 80px rgba(0,0,0,0.55)",
              padding: "26px",
            }}
          >
            <div
              style={{
                width: "46px",
                height: "46px",
                borderRadius: "50%",
                display: "grid",
                placeItems: "center",
                marginBottom: "16px",
                background: "rgba(240,108,56,0.14)",
                color: "#f06c38",
                fontSize: "22px",
                fontWeight: 800,
              }}
            >
              !
            </div>

            <h3
              id="reject-confirm-title"
              style={{ margin: "0 0 8px", fontSize: "20px" }}
            >
              Reject this record?
            </h3>

            <p
              style={{
                margin: "0 0 8px",
                lineHeight: 1.55,
                opacity: 0.82,
              }}
            >
              This record will remain in quarantine and will not be
              added to the clean dataset.
            </p>

            <p
              style={{
                margin: "0 0 22px",
                fontSize: "13px",
                opacity: 0.58,
              }}
            >
              Record #{
                currentRow.row_number ??
                currentRow.rowNumber ??
                currentReviewIndex + 1
              }
            </p>

            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "10px",
              }}
            >
              <button
                type="button"
                disabled={reviewProcessing}
                onClick={() => setRejectConfirmOpen(false)}
                style={{
                  padding: "10px 18px",
                  borderRadius: "8px",
                  border: "1px solid rgba(255,255,255,0.14)",
                  background: "transparent",
                  color: "inherit",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={reviewProcessing}
                onClick={confirmReject}
                style={{
                  padding: "10px 18px",
                  borderRadius: "8px",
                  border: "1px solid rgba(240,108,56,0.45)",
                  background: "#f06c38",
                  color: "#fff",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                {reviewProcessing ? "Rejecting..." : "Yes, Reject"}
              </button>
            </div>
          </div>
        </div>
      )}


      {loading ? (

        renderLoadingPage()

      ) : (

        <>

          <header className="top-header">

            <div className="brand">

              <div className="brand-logo">
                ◈
              </div>


              <span>
                RetailGuard AI
              </span>

            </div>


            {analysis && (

              <div className="header-dataset">

                {file?.name ||
                  dataset?.filename ||
                  "Dataset"}

              </div>

            )}

          </header>


          <div className="app-body">

            <aside className="sidebar">

              <button
                className={`side-nav ${
                  activePage ===
                  "upload"
                    ? "active"
                    : ""
                }`}
                onClick={() =>
                  navigate(
                    "upload"
                  )
                }
              >

                <span>
                  ⌂
                </span>

                Upload

              </button>


              <button
                className={`side-nav ${
                  activePage ===
                  "dashboard"
                    ? "active"
                    : ""
                }`}
                onClick={() =>
                  navigate(
                    "dashboard"
                  )
                }
                disabled={
                  !analysis
                }
              >

                <span>
                  ▦
                </span>

                Dashboard

              </button>


              <button
                className={`side-nav ${
                  activePage ===
                    "review" ||
                  activePage ===
                    "correct"
                    ? "active"
                    : ""
                }`}
                onClick={handleReviewQuarantine}
                disabled={
                  !analysis
                }
              >

                <span>
                  ◉
                </span>

                Quarantine Review

              </button>


              <button
                className={`side-nav ${
                  activePage ===
                  "downloads"
                    ? "active"
                    : ""
                }`}
                onClick={() =>
                  navigate(
                    "downloads"
                  )
                }
                disabled={
                  !analysis
                }
              >

                <span>
                  ⇩
                </span>

                Downloads

              </button>


              <div className="workflow-sidebar">

                <div className={`workflow-step ${
                  file ? "completed" : "pending"
                }`}>
                  <div className="step-icon">↑</div>
                  <div className="step-label">Upload</div>
                </div>

                <div className={`workflow-step ${
                  analysis ? "completed" : "pending"
                }`}>
                  <div className="step-icon">⌕</div>
                  <div className="step-label">Analyze</div>
                </div>

                <div className={`workflow-step ${
                  activePage === "dashboard" || activePage === "review" || activePage === "correct" || activePage === "issue-details" || activePage === "downloads"
                    ? "active"
                    : "pending"
                }`}>
                  <div className="step-icon">✓</div>
                  <div className="step-label">Quarantine</div>
                </div>

                <div className={`workflow-step ${
                  processedRows.length > 0 || activePage === "review" || activePage === "correct"
                    ? "completed"
                    : "pending"
                }`}>
                  <div className="step-icon">•</div>
                  <div className="step-label">Review</div>
                </div>

                <div className={`workflow-step ${
                  processedRows.some(
                    (row) =>
                      row.status === "clean" ||
                      row.review_status === "accepted" ||
                      row.review_status === "corrected"
                  )
                    ? "completed"
                    : "pending"
                }`}>
                  <div className="step-icon">□</div>
                  <div className="step-label">Clean Data</div>
                </div>

                <div className={`workflow-step ${
                  activePage === "downloads" ? "active" : "pending"
                }`}>
                  <div className="step-icon">⇩</div>
                  <div className="step-label">Download</div>
                </div>

              </div>

              <div className="sidebar-footer">

                RetailGuard AI

                <span>
                  v2.0
                </span>

              </div>

            </aside>


            <main className="main-content">

              {activePage ===
                "upload" &&
                renderUploadPage()}


              {activePage ===
                "dashboard" &&
                (analysis ? (
                  renderDashboard()
                ) : (
                  renderUploadPage()
                ))}


              {activePage ===
                "issue-details" &&
                renderIssueDetails()}


              {activePage ===
                "review" &&
                renderReview()}


              {activePage ===
                "correct" &&
                renderCorrect()}


              {activePage ===
                "downloads" &&
                renderDownloads()}

            </main>

          </div>


          <div className="bottom-pipeline">

            <span>
              ⇧ UPLOAD
            </span>

            <b>
              →
            </b>

            <span>
              ⌕ ANALYZE
            </span>

            <b>
              →
            </b>

            <span>
              ♢ QUARANTINE
            </span>

            <b>
              →
            </b>

            <span>
              ♙ REVIEW
            </span>

            <b>
              →
            </b>

            <span>
              ▣ CLEAN DATA
            </span>

            <b>
              →
            </b>

            <span>
              ⇩ DOWNLOAD
            </span>

          </div>

        </>

      )}

    </div>
  );
}


// =========================================================
// ISSUE DETAIL EXTRACTION
//
// This is the main fix.
//
// It searches the backend response for category-specific
// records instead of blindly using quarantine_rows.
// =========================================================

function extractIssueDetails(
  analysis,
  issueName
) {
  if (!analysis) {
    return {
      rows: [],
      columns: [],
      source: null,
    };
  }


  const normalized =
    normalizeIssueName(
      issueName
    );

  const details =
    analysis.details || {};


  // =======================================================
  // MISSING VALUES
  // =======================================================

  if (
    normalized ===
    "missing values"
  ) {

    const candidates = [

      details.missing_records,

      details.missing_rows,

      details.missing_data,

      details.missing?.records,

      details.missing?.rows,

      details.missing?.affected_rows,

      details.missing?.affected_records,

      analysis.missing_records,

      analysis.missing_rows,

      analysis.missing_data,

      analysis.repaired_missing_rows,

      analysis.cleaned_missing_rows,

      analysis.missing_value_rows,

    ];


    const rows =
      firstArray(
        candidates
      );


    if (rows.length) {
      return {
        rows,
        columns:
          inferColumns(
            rows
          ),
        source:
          "missing_records",
      };
    }


    // Some backends return repaired rows inside
    // clean_rows with an issue/category marker.

    const cleanRows =
      getCleanRows(
        analysis
      );


    const filteredClean =
      cleanRows.filter(
        (row) =>
          rowBelongsToIssue(
            row,
            issueName
          )
      );


    if (
      filteredClean.length
    ) {
      return {
        rows:
          filteredClean,
        columns:
          inferColumns(
            filteredClean
          ),
        source:
          "clean_rows",
      };
    }


    return {
      rows: [],
      columns:
        [],
      source:
        details.missing ||
        null,
    };
  }


  // =======================================================
  // WRONG TYPES
  // =======================================================

  if (
    normalized ===
    "wrong data types"
  ) {

    const candidates = [

      details.wrong_types?.wrong_type_records,

      details.wrong_types?.records,

      details.wrong_types?.rows,

      details.wrong_type_records,

      details.wrong_type_rows,

      analysis.wrong_type_records,

      analysis.wrong_type_rows,

    ];


    const records =
      firstArray(
        candidates
      );


    if (
      records.length
    ) {
      return {
        rows:
          records,
        columns:
          inferColumns(
            records
          ),
        source:
          "wrong_type_records",
      };
    }


    return {
      rows: [],
      columns: [],
      source:
        details.wrong_types ||
        null,
    };
  }


  // =======================================================
  // DUPLICATES
  // =======================================================

  if (
    normalized ===
    "duplicates"
  ) {

    const candidates = [

      details.duplicates?.records,

      details.duplicates?.rows,

      details.duplicates?.duplicate_records,

      details.duplicate_records,

      details.duplicate_rows,

      analysis.duplicate_records,

      analysis.duplicate_rows,

      analysis.duplicates_records,

      analysis.duplicates_rows,

    ];


    const rows =
      firstArray(
        candidates
      );


    if (
      rows.length
    ) {
      return {
        rows,
        columns:
          inferColumns(
            rows
          ),
        source:
          "duplicate_records",
      };
    }


    return {
      rows: [],
      columns: [],
      source:
        details.duplicates ||
        null,
    };
  }


  // =======================================================
  // OUT OF RANGE
  // =======================================================

  if (
    normalized ===
    "out of range"
  ) {

    const candidates = [

      details.out_of_range?.records,

      details.out_of_range?.rows,

      details.out_of_range?.affected_rows,

      details.out_of_range_records,

      details.out_of_range_rows,

      analysis.out_of_range_records,

      analysis.out_of_range_rows,

    ];


    const rows =
      firstArray(
        candidates
      );


    return {
      rows,
      columns:
        inferColumns(
          rows
        ),
      source:
        "out_of_range_records",
    };
  }


  // =======================================================
  // STATISTICAL OUTLIERS
  // =======================================================

  if (
    normalized ===
    "statistical outliers"
  ) {

    const candidates = [

      details.outliers?.records,

      details.outliers?.rows,

      details.outliers?.outlier_records,

      details.outlier_records,

      details.outlier_rows,

      details.statistical_outliers?.records,

      details.statistical_outliers?.rows,

      details.statistical_outlier_records,

      analysis.outlier_records,

      analysis.outlier_rows,

      analysis.statistical_outlier_records,

    ];


    const rows =
      firstArray(
        candidates
      );


    return {
      rows,
      columns:
        inferColumns(
          rows
        ),
      source:
        "outlier_records",
    };
  }


  return {
    rows: [],
    columns: [],
    source: null,
  };
}


// =========================================================
// ISSUE DISPOSITION
//
// Determines whether the issue should be shown as:
//
// CLEAN
// or
// QUARANTINE
// =========================================================

function getIssueDisposition(
  analysis,
  issueName,
  categoryData,
  categoryQuarantineRows
) {
  const normalized =
    normalizeIssueName(
      issueName
    );


  // -------------------------------------------------------
  // Explicit backend disposition
  // -------------------------------------------------------

  const explicit =
    findExplicitDisposition(
      analysis,
      issueName
    );


  if (
    explicit ===
      "clean" ||
    explicit ===
      "quarantine"
  ) {
    return explicit;
  }


  // -------------------------------------------------------
  // If actual quarantine records exist for this exact
  // category, it is quarantine.
  // -------------------------------------------------------

  if (
    Array.isArray(
      categoryQuarantineRows
    ) &&
    categoryQuarantineRows.length >
      0
  ) {
    return "quarantine";
  }


  // -------------------------------------------------------
  // Missing values are repaired by the cleaning pipeline.
  //
  // This is specifically important for your dataset.
  // -------------------------------------------------------

  if (
    normalized ===
    "missing values"
  ) {
    return "clean";
  }


  // -------------------------------------------------------
  // If the extracted rows are explicitly marked clean,
  // consider them clean.
  // -------------------------------------------------------

  if (
    categoryData?.rows?.some(
      (row) =>
        row?.status ===
          "clean" ||
        row?.review_status ===
          "accepted" ||
        row?.review_status ===
          "corrected" ||
        row?.disposition ===
          "clean"
    )
  ) {
    return "clean";
  }


  // -------------------------------------------------------
  // Otherwise these are normally quarantine categories.
  // -------------------------------------------------------

  return "quarantine";
}


// =========================================================
// EXPLICIT DISPOSITION
// =========================================================

function findExplicitDisposition(
  analysis,
  issueName
) {
  const normalized =
    normalizeIssueName(
      issueName
    );


  const containers = [
    analysis?.issue_disposition,
    analysis?.issueDisposition,
    analysis?.details?.issue_disposition,
    analysis?.details?.issueDisposition,
    analysis?.details?.disposition,
  ];


  for (
    const container of containers
  ) {

    if (
      !container ||
      typeof container !==
        "object"
    ) {
      continue;
    }


    for (
      const [
        key,
        value,
      ] of Object.entries(
        container
      )
    ) {

      if (
        normalizeIssueName(
          key
        ) !==
        normalized
      ) {
        continue;
      }


      const normalizedValue =
        normalizeIssueName(
          typeof value ===
            "object"
            ? value.status ||
                value.disposition ||
                value.type
            : value
        );


      if (
        normalizedValue.includes(
          "quarantine"
        )
      ) {
        return "quarantine";
      }


      if (
        normalizedValue.includes(
          "clean"
        ) ||
        normalizedValue.includes(
          "repair"
        )
      ) {
        return "clean";
      }

    }
  }


  return null;
}


// =========================================================
// GET CLEAN ROWS
// =========================================================

function getCleanRows(
  analysis
) {
  const candidates = [

    analysis?.clean_rows,

    analysis?.cleanRows,

    analysis?.details?.clean_rows,

    analysis?.details?.cleanRows,

    analysis?.details?.repaired_rows,

    analysis?.details?.repairedRows,

    analysis?.repaired_rows,

    analysis?.repairedRows,

  ];


  return (
    firstArray(
      candidates
    ) || []
  );
}


// =========================================================
// ROW BELONGS TO ISSUE
// =========================================================

function rowBelongsToIssue(
  row,
  issueName
) {
  if (!row) {
    return false;
  }


  const target =
    normalizeIssueName(
      issueName
    );


  const values = [

    row.issue,

    row.reason,

    row.issue_type,

    row.issueType,

    row.category,

    row.type,

    row.anomaly_type,

    row.anomalyType,

    row.repair_type,

    row.repairType,

    row.cleaned_issue,

    row.cleanedIssue,

  ];


  const text =
    values
      .filter(
        (value) =>
          value !==
            undefined &&
          value !== null
      )
      .map(
        normalizeIssueName
      )
      .join(" ");


  if (
    text.includes(
      target
    ) ||
    target.includes(
      text
    )
  ) {
    return true;
  }


  if (
    target ===
    "missing values"
  ) {
    return (
      text.includes(
        "missing"
      ) ||
      text.includes(
        "null"
      ) ||
      text.includes(
        "nan"
      )
    );
  }


  return false;
}


// =========================================================
// FIRST ARRAY
// =========================================================

function firstArray(
  candidates
) {
  for (
    const candidate of
      candidates || []
  ) {

    if (
      Array.isArray(
        candidate
      ) &&
      candidate.length
    ) {
      return candidate;
    }
  }

  return [];
}


// =========================================================
// ISSUE COUNT
// =========================================================

function getIssueCount(
  analysis,
  issueName
) {
  const issues =
    analysis?.issues || {};


  const normalized =
    normalizeIssueName(
      issueName
    );


  if (
    normalized ===
    "missing values"
  ) {
    return Number(
      issues.missing_values ??
        issues.missing ??
        0
    );
  }


  if (
    normalized ===
    "wrong data types"
  ) {
    return Number(
      issues.wrong_data_types ??
        issues.wrong_types ??
        issues.invalid_types ??
        0
    );
  }


  if (
    normalized ===
    "duplicates"
  ) {
    return Number(
      issues.duplicates ??
        issues.duplicate ??
        0
    );
  }


  if (
    normalized ===
    "out of range"
  ) {
    return Number(
      issues.out_of_range ??
        issues.out_of_range_values ??
        0
    );
  }


  if (
    normalized ===
    "statistical outliers"
  ) {
    return Number(
      issues.statistical_outliers ??
        issues.outliers ??
        0
    );
  }


  return 0;
}


// =========================================================
// QUARANTINE REVIEW NORMALIZATION
// =========================================================

function normalizeReviewRows(rows) {
  if (!Array.isArray(rows)) {
    return [];
  }

  return rows.map((row, index) => {
    const values =
      row?.values &&
      typeof row.values === "object"
        ? row.values
        : row;

    return {
      ...values,
      review_id:
        row?.review_id ??
        row?.reviewId ??
        index,
      row_number:
        row?.row_number ??
        row?.rowNumber ??
        row?.row_index ??
        row?.rowIndex ??
        index + 1,
      reason:
        row?.reason ??
        row?.issue ??
        row?.issue_type ??
        row?.issueType ??
        row?.error ??
        row?.category ??
        "Data quality issue detected",
      review_status:
        row?.review_status ??
        "pending",
      status:
        row?.status ??
        "quarantine",
    };
  });
}


function normalizeReviewRecordsFromBackend(records) {
  if (!Array.isArray(records)) {
    return [];
  }

  return records.map((record, index) => {
    const values =
      record?.values &&
      typeof record.values === "object"
        ? record.values
        : record;

    return {
      ...values,
      review_id:
        record?.review_id ??
        record?.reviewId ??
        index,
      row_number:
        record?.row_number ??
        record?.rowNumber ??
        index + 1,
      reason:
        record?.reason ??
        values?.reason ??
        record?.issue ??
        values?.issue ??
        record?.issue_type ??
        values?.issue_type ??
        record?.error ??
        values?.error ??
        "Data quality issue detected",
      review_status:
        record?.review_status ??
        "pending",
      status:
        record?.status ??
        "quarantine",
    };
  });
}


// Simple CSV parser that correctly handles quoted commas,
// escaped quotes and new lines inside quoted cells.
function parseCSVText(csvText) {
  const rows = [];
  let row = [];
  let cell = "";
  let insideQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const char = csvText[i];
    const next = csvText[i + 1];

    if (char === '"') {
      if (insideQuotes && next === '"') {
        cell += '"';
        i += 1;
      } else {
        insideQuotes = !insideQuotes;
      }
      continue;
    }

    if (char === "," && !insideQuotes) {
      row.push(cell);
      cell = "";
      continue;
    }

    if (
      (char === "\n" || char === "\r") &&
      !insideQuotes
    ) {
      if (char === "\r" && next === "\n") {
        i += 1;
      }

      row.push(cell);
      cell = "";

      if (
        row.some(
          (value) =>
            String(value).trim() !== ""
        )
      ) {
        rows.push(row);
      }

      row = [];
      continue;
    }

    cell += char;
  }

  row.push(cell);

  if (
    row.some(
      (value) =>
        String(value).trim() !== ""
    )
  ) {
    rows.push(row);
  }

  return rows;
}


function csvTextToReviewRows(csvText) {
  const matrix = parseCSVText(csvText);

  if (matrix.length < 2) {
    return [];
  }

  const headers = matrix[0].map((header, index) =>
    String(header || `Column ${index + 1}`).trim()
  );

  return matrix
    .slice(1)
    .map((values, rowIndex) => {
      const record = {};

      headers.forEach((header, columnIndex) => {
        record[header] =
          values[columnIndex] ?? "";
      });

      return {
        ...record,
        row_number: rowIndex + 1,
        review_id: rowIndex,
        reason:
          record.reason ||
          record.issue ||
          record.issue_type ||
          record.Issue ||
          record["Issue Type"] ||
          "Data quality issue detected",
        review_status: "pending",
        status: "quarantine",
      };
    });
}


// =========================================================
// QUARANTINE EXTRACTION
// =========================================================

function extractQuarantineRows(
  analysisData
) {
  const possibleSources = [

    analysisData?.quarantine_rows,

    analysisData?.quarantineRows,

    analysisData?.flagged_rows,

    analysisData?.flaggedRows,

    analysisData?.review_rows,

    analysisData?.reviewRows,

    analysisData?.quarantine,

    analysisData?.flagged_data,

    analysisData?.flagged_records,

    analysisData?.anomalies,

  ];


  for (
    const source of
      possibleSources
  ) {

    if (
      Array.isArray(
        source
      )
    ) {
      return source;
    }
  }


  return [];
}


// =========================================================
// AFFECTED ROW INDICES
// =========================================================

function extractAffectedRowIndices(
  analysisData
) {
  const possibleSources = [

    analysisData?.affected_row_indices,

    analysisData?.affectedRowIndices,

    analysisData?.quarantine_row_indices,

    analysisData?.quarantineRowIndices,

    analysisData?.flagged_row_indices,

    analysisData?.flaggedRowIndices,

  ];


  for (
    const source of
      possibleSources
  ) {

    if (
      Array.isArray(
        source
      )
    ) {

      return source
        .map(
          (value) =>
            Number(value)
        )
        .filter(
          (value) =>
            Number.isInteger(
              value
            )
        );

    }
  }


  const rows =
    extractQuarantineRows(
      analysisData
    );


  if (
    Array.isArray(
      rows
    )
  ) {

    return rows
      .map(
        (row) => {

          const value =
            row?.row_index ??
            row?.rowIndex ??
            row?.index ??
            row?.row_number ??
            row?.rowNumber;

          return Number(
            value
          );

        }
      )
      .filter(
        (value) =>
          Number.isInteger(
            value
          )
      );
  }


  return [];
}


// =========================================================
// ISSUE NORMALIZATION
// =========================================================

function normalizeIssueName(
  value
) {
  return String(
    value || ""
  )
    .toLowerCase()
    .replace(
      /[_-]+/g,
      " "
    )
    .replace(
      /[^a-z0-9 ]/g,
      " "
    )
    .replace(
      /\s+/g,
      " "
    )
    .trim();
}


// =========================================================
// ISSUE MATCHING
// =========================================================

function rowMatchesIssue(
  row,
  issueName
) {
  if (!row) {
    return false;
  }


  const target =
    normalizeIssueName(
      issueName
    );


  const rowIssueValues = [

    row.reason,

    row.issue,

    row.issue_type,

    row.issueType,

    row.error_type,

    row.errorType,

    row.category,

    row.type,

    row.anomaly_type,

    row.anomalyType,

  ];


  const rowIssueText =
    rowIssueValues
      .filter(
        (value) =>
          value !==
            null &&
          value !==
            undefined
      )
      .map(
        normalizeIssueName
      )
      .join(" ");


  if (
    rowIssueText.includes(
      target
    ) ||
    target.includes(
      rowIssueText
    )
  ) {
    return true;
  }


  const aliases = {

    "missing values": [
      "missing",
      "null",
      "nan",
      "missing value",
      "missing values",
    ],

    "wrong data types": [
      "wrong data type",
      "wrong data types",
      "invalid type",
      "invalid types",
      "data type",
      "datatype",
      "type mismatch",
    ],

    duplicates: [
      "duplicate",
      "duplicates",
      "duplicated",
    ],

    "out of range": [
      "out of range",
      "range",
      "invalid range",
      "range violation",
      "out of bounds",
    ],

    "statistical outliers": [
      "statistical outlier",
      "statistical outliers",
      "outlier",
      "outliers",
      "anomaly",
      "anomalies",
    ],

  };


  const targetAliases =
    aliases[target] || [];


  return targetAliases.some(
    (alias) =>
      rowIssueText.includes(
        alias
      )
  );
}


// =========================================================
// ROW HELPERS
// =========================================================

function getRowEntries(
  row
) {
  if (
    !row ||
    typeof row !==
      "object"
  ) {
    return [];
  }


  const ignored =
    new Set([

      "reason",

      "issue",

      "issue_type",

      "issueType",

      "error",

      "error_type",

      "errorType",

      "status",

      "review_status",

      "reviewer_action",

      "corrected_value",

      "correction_reason",

      "expected",

      "expected_range",

      "expectedRange",

      "expected_info",

      "expectedInfo",

      "problem_columns",

      "problemColumns",

      "invalid_columns",

      "invalidColumns",

      "row_index",

      "rowIndex",

    ]);


  return Object.entries(
    row
  ).filter(
    ([key]) =>
      !ignored.has(
        key
      )
  );
}


function getFirstValue(
  row
) {
  const entries =
    getRowEntries(
      row
    );


  return entries.length >
    0
    ? {
        key:
          entries[0][0],

        value:
          entries[0][1],
      }
    : null;
}


function getRowIdentifier(
  row
) {
  if (!row) {
    return "";
  }


  return (
    row.id ||
    row.row_id ||
    row.row_index ||
    row.rowIndex ||
    row.index ||
    row.row_number ||
    row.rowNumber ||
    JSON.stringify(
      row
    )
  );
}


function inferColumns(
  rows
) {
  if (
    !Array.isArray(
      rows
    ) ||
    !rows.length
  ) {
    return [];
  }


  return [
    ...new Set(
      rows.flatMap(
        (row) =>
          Object.keys(
            row || {}
          )
      )
    ),
  ].filter(
    (column) =>
      ![
        "reason",
        "issue",
        "issue_type",
        "issueType",
        "status",
        "review_status",
        "reviewer_action",
      ].includes(
        column
      )
  );
}


function formatColumnName(
  name
) {
  return String(
    name
  )
    .replaceAll(
      "_",
      " "
    )
    .replace(
      /\b\w/g,
      (letter) =>
        letter.toUpperCase()
    );
}


function formatValue(
  value
) {
  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return "—";
  }


  if (
    typeof value ===
    "object"
  ) {

    try {
      return JSON.stringify(
        value
      );
    } catch {
      return String(
        value
      );
    }

  }


  return String(
    value
  );
}


function isProblemValue(
  row,
  key
) {
  const problemColumns =
    row?.problem_columns ||
    row?.problemColumns ||
    row?.invalid_columns ||
    row?.invalidColumns;


  if (
    Array.isArray(
      problemColumns
    )
  ) {
    return problemColumns.includes(
      key
    );
  }


  return false;
}


function getExpectedInfo(
  row,
  key
) {
  if (!row) {
    return "—";
  }


  const expected =
    row.expected_range ||
    row.expectedRange ||
    row.expected_info ||
    row.expectedInfo;


  if (
    expected &&
    typeof expected ===
      "object"
  ) {
    return formatValue(
      expected[key]
    );
  }


  if (
    expected &&
    typeof expected !==
      "object"
  ) {
    return formatValue(
      expected
    );
  }


  return "—";
}


// =========================================================
// CSV
// =========================================================

function objectsToCSV(
  rows
) {
  if (
    !Array.isArray(
      rows
    ) ||
    !rows.length
  ) {
    return "";
  }


  const keys = [
    ...new Set(
      rows.flatMap(
        (row) =>
          Object.keys(
            row || {}
          )
      )
    ),
  ];


  const header =
    keys
      .map(
        csvEscape
      )
      .join(",");


  const body =
    rows.map(
      (row) =>
        keys
          .map(
            (key) =>
              csvEscape(
                row?.[
                  key
                ] ?? ""
              )
          )
          .join(",")
    );


  return [
    header,
    ...body,
  ].join("\n");
}


function csvEscape(
  value
) {
  const stringValue =
    value === null ||
    value === undefined
      ? ""
      : String(value);


  if (
    stringValue.includes(
      ","
    ) ||
    stringValue.includes(
      '"'
    ) ||
    stringValue.includes(
      "\n"
    )
  ) {

    return `"${stringValue.replaceAll(
      '"',
      '""'
    )}"`;

  }


  return stringValue;
}


function triggerDownload(
  url,
  filename
) {
  const link =
    document.createElement(
      "a"
    );


  link.href = url;

  link.download =
    filename;


  document.body.appendChild(
    link
  );


  link.click();


  document.body.removeChild(
    link
  );
}


function removeExtension(
  filename
) {
  return filename.replace(
    /\.csv$/i,
    ""
  );
}


// =========================================================
// METRIC CARD
// =========================================================

function MetricCard({
  value,
  label,
  danger = false,
  warning = false,
}) {
  return (
    <div
      className={`metric-card ${
        danger
          ? "danger"
          : ""
      } ${
        warning
          ? "warning"
          : ""
      }`}
    >

      <strong>
        {value}
      </strong>

      <span>
        {label}
      </span>

    </div>
  );
}


// =========================================================
// PANEL TITLE
// =========================================================

function PanelTitle({
  title,
}) {
  return (
    <div className="panel-title">

      <h3>
        {title}
      </h3>

    </div>
  );
}


// =========================================================
// DONUT
// =========================================================

function DonutChart({
  items,
  cleanMode = false,
}) {
  const total =
    items.reduce(
      (sum, item) =>
        sum +
        Number(
          item.count || 0
        ),
      0
    );


  if (total === 0) {
    return (
      <div className="donut empty-donut">

        <div>
          0
        </div>

      </div>
    );
  }


  let current = 0;


  const segments =
    items.map(
      (
        item,
        index
      ) => {

        const count =
          Number(
            item.count ||
              0
          );


        const start =
          (current /
            total) *
          360;


        current += count;


        const end =
          (current /
            total) *
          360;


        return `${donutColor(
          index,
          cleanMode
        )} ${start}deg ${end}deg`;

      }
    );


  return (
    <div
      className="donut"
      style={{
        background:
          `conic-gradient(${segments.join(
            ", "
          )})`,
      }}
    >

      <div>
        {total.toLocaleString()}
      </div>

    </div>
  );
}


// =========================================================
// DOWNLOAD CARD
// =========================================================

function DownloadCard({
  title,
  description,
  rows,
  button,
  type,
  onDownload,
}) {
  return (
    <div className="download-card">

      <h3>
        {title}
      </h3>


      <p>
        {description}
      </p>


      <div className="download-rows">

        Rows:{" "}

        <strong>
          {Number(
            rows || 0
          ).toLocaleString()}
        </strong>

      </div>


      <button
        className={`download-button ${type}`}
        onClick={
          onDownload
        }
      >
        {button}
      </button>

    </div>
  );
}


// =========================================================
// EMPTY STATE
// =========================================================

function EmptyState({
  icon,
  title,
  description,
  button,
  onClick,
}) {
  return (
    <div className="empty-state-page">

      <div className="empty-large-icon">
        {icon}
      </div>


      <h2>
        {title}
      </h2>


      <p>
        {description}
      </p>


      <button
        className="primary-green-button"
        onClick={
          onClick
        }
      >
        {button}
      </button>

    </div>
  );
}


// =========================================================
// COLORS
// =========================================================

function donutColor(
  index,
  cleanMode
) {
  if (cleanMode) {
    return index === 0
      ? "#25d879"
      : "#f6a23c";
  }


  const colors = [
    "#ffc42e",
    "#24d879",
    "#f06c38",
    "#e84747",
    "#71809a",
  ];


  return colors[
    index %
      colors.length
  ];
}


export default App;