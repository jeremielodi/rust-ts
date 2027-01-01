// What rust-ts adds to the worksheets of exceljs. A program that uses it includes this file in its
// tsconfig.json, beside rust-ts.d.ts: "node_modules/rust-ts/prelude/exceljs.d.ts".
// Under Node.js, prelude/node.mjs prints a warning instead: the file is written without them.
import "exceljs";

declare module "exceljs" {
  interface ChartSeries {
    /** The name of the series, in the legend. */
    name?: string;
    /** The cells of the values: "B2:B13", or "Data!B2:B13" in another sheet. */
    values: string;
    /** The cells of its own categories, or of the x values of a scatter chart. */
    categories?: string;
    /** { argb: "FF2E75B6" } */
    color?: { argb: string };
  }

  interface ChartOptions {
    type: "column" | "bar" | "line" | "pie" | "doughnut" | "area" | "scatter";
    /** The cells that the chart covers: "E2:L18". */
    range: string;
    series: ChartSeries[];
    /** The cells of the categories: "A2:A13". */
    categories?: string;
    title?: string;
    /** The series one above the other, or as parts of 100 %. */
    stacked?: boolean | "percent";
    /** At the bottom by default, and none for one series. */
    legend?: "right" | "left" | "top" | "bottom" | "none";
    /** The values on the chart, or their percentages for a pie. */
    labels?: boolean | "percent";
    categoryTitle?: string;
    valueTitle?: string;
  }

  interface PivotValue {
    /** The name of a column of the source. */
    field: string;
    /** "sum" by default. */
    metric?: "sum" | "count" | "average" | "max" | "min" | "product" | "countNums" | "stdDev" | "stdDevp" | "var" | "varp";
    /** Its title: "Sum of Amount" by default. */
    name?: string;
    /** The format of its numbers, or that of the column. */
    numFmt?: string;
  }

  interface PivotOptions {
    /** A worksheet of the same workbook: its first row holds the names of the fields. */
    source: Worksheet;
    rows: string[];
    columns?: string[];
    /** The fields that a list above the table filters. */
    filters?: string[];
    values: PivotValue[];
    /** The first cell of the table: "A3". */
    at: string;
    name?: string;
  }

  interface Worksheet {
    /** A chart, drawn by Excel from the cells. */
    addChart(chart: ChartOptions): void;
    /** A pivot table of the rows that the source has now. Excel computes it again when it opens the file. */
    addPivotTable(pivot: PivotOptions): void;
  }
}
