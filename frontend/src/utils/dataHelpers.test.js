import { describe, expect, it } from "vitest";

import {
  computeLiveIssueCounts,
  getDatasetFilename,
  parseCSVText,
  unwrapIssueRecords,
} from "./dataHelpers.js";

// =========================================================
// parseCSVText — regression test for a real bug found this session:
// a data row where every field was empty (",,,,," for a 6-column
// file) was silently treated the same as a blank line and dropped,
// undercounting the dataset's true row total by exactly its number
// of fully-blank rows.
// =========================================================

describe("parseCSVText", () => {
  it("keeps a data row where every field is empty (not a blank line)", () => {
    const csv = "a,b,c\n1,2,3\n,,,\n4,5,6\n";
    const rows = parseCSVText(csv);

    expect(rows).toHaveLength(4); // header + 3 data rows
    expect(rows[2]).toEqual(["", "", "", ""]);
  });

  it("still drops a genuinely blank line", () => {
    const csv = "a,b,c\n1,2,3\n\n4,5,6\n";
    const rows = parseCSVText(csv);

    expect(rows).toHaveLength(3); // header + 2 data rows, blank line gone
  });

  it("matches the real dataset shape this bug was found against", () => {
    // 6-column header, one fully-blank data row among real ones.
    const csv =
      "Order ID,Product,Quantity Ordered,Price Each,Order Date,Purchase Address\n" +
      "1,Widget,5,9.99,01/01/19 10:00,123 Main St\n" +
      ",,,,,\n" +
      "2,Gadget,3,4.99,01/02/19 11:00,456 Oak Ave\n";

    const rows = parseCSVText(csv);

    expect(rows).toHaveLength(4); // header + 3 data rows, including the blank one
  });
});

// =========================================================
// unwrapIssueRecords — regression test for a real bug found this
// session: the Issue Details table showed literal "Columns" /
// "Values" cells containing raw JSON instead of the actual
// per-column dataset values, because the backend's wrapper record
// shape ({ row, columns, values: {...}, issue_type }) was displayed
// as-is instead of being unwrapped.
// =========================================================

describe("unwrapIssueRecords", () => {
  it("unwraps a backend wrapper record into real dataset columns", () => {
    const records = [
      {
        row: 5,
        columns: ["Product"],
        values: { "Order ID": 2, Product: null, "Price Each": 4.99 },
        issue_type: "missing_values",
      },
    ];

    const unwrapped = unwrapIssueRecords(records);

    expect(unwrapped).toEqual([
      {
        row_number: 6, // 1-based reference to the original row
        "Order ID": 2,
        Product: null,
        "Price Each": 4.99,
      },
    ]);

    // The wrapper's own "columns" / "values" keys must not survive —
    // those are what produced the raw-JSON-in-a-cell bug.
    expect(unwrapped[0]).not.toHaveProperty("columns");
    expect(unwrapped[0]).not.toHaveProperty("values");
  });

  it("leaves an already-flat row untouched", () => {
    const records = [{ "Order ID": 2, Product: "Widget" }];

    expect(unwrapIssueRecords(records)).toEqual(records);
  });
});

// =========================================================
// computeLiveIssueCounts — regression test for a real bug found
// this session: "Total Issues" / "Issue Distribution" stayed frozen
// at their detection-time values forever, even after every
// quarantined row had been accepted/corrected and nothing was
// actually still outstanding.
// =========================================================

describe("computeLiveIssueCounts", () => {
  const analysis = {
    issues: {
      missing_values: 3,
      wrong_data_types: 2,
      duplicates: 0,
      out_of_range: 0,
      outliers: 1,
    },
    details: {
      missing: { records: [{ row: 5 }, { row: 9 }, { row: 20 }] },
      wrong_types: { records: [{ row: 5 }, { row: 15 }] },
      duplicates: { records: [] },
      out_of_range: { records: [] },
      outliers: { records: [{ row: 20 }] },
    },
  };

  it("matches the static counts before anything has been resolved", () => {
    const stillQuarantined = new Set([5, 9, 15, 20]);

    expect(computeLiveIssueCounts(analysis, stillQuarantined)).toEqual({
      missing_values: 3,
      wrong_data_types: 2,
      duplicates: 0,
      out_of_range: 0,
      outliers: 1,
    });
  });

  it("shrinks as rows are resolved out of quarantine", () => {
    const stillQuarantined = new Set([15, 20]); // rows 5, 9 accepted

    expect(computeLiveIssueCounts(analysis, stillQuarantined)).toEqual({
      missing_values: 1,
      wrong_data_types: 1,
      duplicates: 0,
      out_of_range: 0,
      outliers: 1,
    });
  });

  it("goes to zero once everything is resolved — the exact bug scenario", () => {
    const stillQuarantined = new Set();

    expect(computeLiveIssueCounts(analysis, stillQuarantined)).toEqual({
      missing_values: 0,
      wrong_data_types: 0,
      duplicates: 0,
      out_of_range: 0,
      outliers: 0,
    });
  });
});

// =========================================================
// getDatasetFilename — regression test for a real bug found this
// session: the backend can return a Windows absolute path
// (C:\Users\...\quarantine\x.csv), and splitting on "/" alone left
// it completely untouched instead of extracting the basename.
// =========================================================

describe("getDatasetFilename", () => {
  it("extracts the basename from a Windows absolute path", () => {
    expect(
      getDatasetFilename(
        "C:\\Users\\name\\repaired\\quarantine\\abc_sales_quarantine.csv"
      )
    ).toBe("abc_sales_quarantine.csv");
  });

  it("extracts the basename from a POSIX path", () => {
    expect(
      getDatasetFilename("/srv/app/repaired/quarantine/abc_sales_quarantine.csv")
    ).toBe("abc_sales_quarantine.csv");
  });

  it("passes through a plain filename unchanged", () => {
    expect(getDatasetFilename("abc_sales_quarantine.csv")).toBe(
      "abc_sales_quarantine.csv"
    );
  });
});
