export function extractIssueDetails(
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
      unwrapIssueRecords(
        firstArray(
          candidates
        )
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
      unwrapIssueRecords(
        firstArray(
          candidates
        )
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
      unwrapIssueRecords(
        firstArray(
          candidates
        )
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
      unwrapIssueRecords(
        firstArray(
          candidates
        )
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
      unwrapIssueRecords(
        firstArray(
          candidates
        )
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

export function getIssueDisposition(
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

export function findExplicitDisposition(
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

export function getCleanRows(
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

export function rowBelongsToIssue(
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
// DATASET FILENAME
// =========================================================

// The backend can return a reference to a generated file as a URL, a
// POSIX path, or a Windows absolute path (C:\Users\...\file.csv) —
// the API routes that actually serve/accept these files expect just
// the filename. A prior bug here (splitting on "/" only) left a
// Windows path completely untouched, since it has no forward
// slashes at all.
export function getDatasetFilename(
  reference
) {
  if (!reference) {
    return "";
  }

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
}


// =========================================================
// FIRST ARRAY
// =========================================================

// The backend's per-category issue records (missing / duplicates / wrong
// types / out of range / outliers) are all wrapper objects shaped like
// `{ row, column(s), ...metadata, values: { ...actual dataset columns } }`.
// Displaying the wrapper as-is (as `extractIssueDetails` used to) shows
// literal "Columns" / "Values" cells containing raw JSON instead of the
// real per-column data. This unwraps each record down to the actual
// dataset row, keeping a `row_number` reference column so reviewers can
// still tell which source row it came from.
export function unwrapIssueRecords(
  records
) {
  if (
    !Array.isArray(
      records
    )
  ) {
    return [];
  }

  return records.map(
    (record) => {
      const values =
        record &&
        typeof record ===
          "object" &&
        record.values &&
        typeof record.values ===
          "object"
          ? record.values
          : null;

      // Already a flat row (no wrapper) — leave it untouched.
      if (!values) {
        return record;
      }

      const rowNumber =
        record.row !==
          undefined &&
        record.row !== null
          ? Number(
              record.row
            ) + 1
          : undefined;

      return {
        ...(rowNumber !==
        undefined
          ? {
              row_number:
                rowNumber,
            }
          : {}),
        ...values,
      };
    }
  );
}


export function firstArray(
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

export function getIssueCount(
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

export function normalizeReviewRows(rows) {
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


export function normalizeReviewRecordsFromBackend(records) {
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
export function parseCSVText(csvText) {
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

      // Only drop a genuinely blank line (no delimiters at all, i.e. a
      // single empty cell) — NOT a real data row that happens to have
      // every field empty (e.g. ",,,,," for a 6-column file). The latter
      // is a legitimate row with missing values, not noise, and dropping
      // it silently undercounts the dataset's true row total.
      if (
        !(
          row.length === 1 &&
          String(row[0]).trim() === ""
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
    !(
      row.length === 1 &&
      String(row[0]).trim() === ""
    )
  ) {
    rows.push(row);
  }

  return rows;
}


export function csvTextToReviewRows(csvText) {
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

export function extractQuarantineRows(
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

export function extractAffectedRowIndices(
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

export function normalizeIssueName(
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

export function rowMatchesIssue(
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

export function getRowEntries(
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

      // Internal bookkeeping columns written by the quarantine CSV
      // (see backend QuarantineService.create_quarantine). These are not
      // part of the original record and should never be shown to a
      // reviewer.
      "_original_row_index",

      "quarantine_status",

      "review_action",

      "review_reason",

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


export function getFirstValue(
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


export function getRowIdentifier(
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


export function inferColumns(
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


export function formatColumnName(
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


export function formatValue(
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


// =========================================================
// REAL ISSUE DETAIL LOOKUP
//
// The quarantine CSV only records which rows were pulled out and their
// review status — it does not carry over *why* a row was flagged. That
// information already exists in `analysis.details` from the original
// analysis pass, keyed by each row's position in the source dataset.
// The quarantine service stamps that original position onto every
// quarantined row as `_original_row_index`, so these helpers join the
// two back together to show the actual failing value / expected range
// instead of a generic placeholder.
// =========================================================

const ISSUE_TYPE_LABELS = {
  missing_values: "Missing Value",
  wrong_data_types: "Wrong Data Type",
  duplicates: "Duplicate",
  out_of_range: "Out of Range",
  statistical_outliers: "Statistical Outlier",
};


function getOriginalRowIndex(row) {
  const value =
    row?._original_row_index ??
    row?.original_row_index ??
    row?.originalRowIndex;

  if (
    value === null ||
    value === undefined ||
    value === ""
  ) {
    return null;
  }

  const numeric = Number(value);

  return Number.isFinite(numeric)
    ? numeric
    : null;
}


export function getIssueRecordsForRow(
  analysis,
  row
) {
  const originalIndex =
    getOriginalRowIndex(row);

  if (
    originalIndex === null ||
    !analysis?.details
  ) {
    return [];
  }

  const details = analysis.details;

  const categories = [
    ["missing_values", details.missing?.records],
    ["wrong_data_types", details.wrong_types?.records],
    ["duplicates", details.duplicates?.records],
    ["out_of_range", details.out_of_range?.records],
    ["statistical_outliers", details.outliers?.records],
  ];

  const matches = [];

  categories.forEach(([issueType, records]) => {
    if (!Array.isArray(records)) {
      return;
    }

    records.forEach((record) => {
      if (Number(record?.row) === originalIndex) {
        matches.push({
          ...record,
          issue_type: record.issue_type || issueType,
        });
      }
    });
  });

  return matches;
}


export function getRealReason(
  analysis,
  row
) {
  const matches =
    getIssueRecordsForRow(
      analysis,
      row
    );

  if (matches.length === 0) {
    return "";
  }

  const labels = [
    ...new Set(
      matches.map(
        (match) =>
          ISSUE_TYPE_LABELS[
            match.issue_type
          ] ||
          formatColumnName(
            match.issue_type
          )
      )
    ),
  ];

  return labels.join(", ");
}


export function getRealProblemColumns(
  analysis,
  row
) {
  const matches =
    getIssueRecordsForRow(
      analysis,
      row
    );

  const columns = new Set();

  matches.forEach((match) => {
    if (match.column) {
      columns.add(
        String(match.column)
      );
    }

    if (
      Array.isArray(match.columns)
    ) {
      match.columns.forEach(
        (column) =>
          columns.add(
            String(column)
          )
      );
    }
  });

  return [...columns];
}


// =========================================================
// LIVE ISSUE COUNTS
//
// analysis.issues / analysis.issue_distribution are a frozen snapshot
// from the moment the dataset was analyzed — they never change again on
// their own, even after a reviewer has accepted or corrected every
// quarantined record. That makes "Total Issues" / "Issue Distribution"
// look stuck at their original values forever, even once nothing is
// actually still outstanding. This recomputes each category's count
// using only the rows that are STILL in quarantine (pending or
// rejected — anything not yet moved into clean), so the dashboard
// reflects what's actually left to deal with.
// =========================================================

export function computeLiveIssueCounts(
  analysis,
  remainingOriginalRowIndexSet
) {
  const details =
    analysis?.details || {};

  const staticIssues =
    analysis?.issues || {};

  const countRemaining = (
    records,
    fallbackCount
  ) => {
    if (
      !Array.isArray(records)
    ) {
      // No row-level records to filter by — can't tell what's still
      // outstanding, so keep the original static count rather than
      // silently reporting zero.
      return Number(
        fallbackCount || 0
      );
    }

    return records.filter(
      (record) => {
        const rowIndex = Number(
          record?.row
        );

        return (
          Number.isFinite(
            rowIndex
          ) &&
          remainingOriginalRowIndexSet.has(
            rowIndex
          )
        );
      }
    ).length;
  };

  return {
    missing_values:
      countRemaining(
        details.missing?.records,
        staticIssues.missing_values
      ),

    wrong_data_types:
      countRemaining(
        details.wrong_types?.records,
        staticIssues.wrong_data_types
      ),

    duplicates:
      countRemaining(
        details.duplicates?.records,
        staticIssues.duplicates
      ),

    out_of_range:
      countRemaining(
        details.out_of_range?.records,
        staticIssues.out_of_range
      ),

    outliers:
      countRemaining(
        details.outliers?.records,
        staticIssues.outliers
      ),
  };
}


export function isProblemValue(
  analysis,
  row,
  key
) {
  const realProblemColumns =
    getRealProblemColumns(
      analysis,
      row
    );

  if (realProblemColumns.includes(key)) {
    return true;
  }


  // Fall back to any explicit problem-column markers a row might already
  // carry (e.g. rows added through a future flow that sets these).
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


export function getExpectedInfo(
  analysis,
  row,
  key
) {
  const matches =
    getIssueRecordsForRow(
      analysis,
      row
    ).filter((match) => {
      if (match.column) {
        return match.column === key;
      }

      if (Array.isArray(match.columns)) {
        return match.columns.includes(key);
      }

      return false;
    });

  if (matches.length > 0) {
    const parts = matches
      .map((match) => {
        switch (match.issue_type) {
          case "wrong_data_types":
            return `Expected ${
              match.expected_type ?? "a valid"
            } value, got ${
              match.actual_type ?? "an invalid"
            } type`;

          case "out_of_range":
            return `Valid range: ${formatValue(
              match.minimum
            )} – ${formatValue(match.maximum)}`;

          case "statistical_outliers":
            return `Expected range: ${formatValue(
              match.lower_bound
            )} – ${formatValue(match.upper_bound)}${
              match.z_score !== undefined &&
              match.z_score !== null
                ? ` (z-score ${formatValue(match.z_score)})`
                : ""
            }`;

          case "missing_values":
            return "Required field — value is missing";

          case "duplicates":
            return Array.isArray(match.duplicate_rows)
              ? `Duplicate of row(s): ${match.duplicate_rows
                  .map((value) => Number(value) + 1)
                  .join(", ")}`
              : "Duplicate record";

          default:
            return "";
        }
      })
      .filter(Boolean);

    if (parts.length > 0) {
      return parts.join("; ");
    }
  }


  if (!row) {
    return "—";
  }


  // Fall back to any explicit expected-range markers a row might already
  // carry (e.g. rows added through a future flow that sets these).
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

export function objectsToCSV(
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


export function csvEscape(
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


export function triggerDownload(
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


export function removeExtension(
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
