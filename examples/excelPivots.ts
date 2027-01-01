// A pivot table in a workbook: sheet.addPivotTable is a method that rust-ts adds to the sheets of exceljs.
// Its totals are written in the cells, and Excel computes them again when it opens the file.
// Run: rust-ts run examples/excelPivots.ts   (writes pivot.xlsx in the temporary folder)
// Under Node.js, prelude/node.mjs prints a warning, and the workbook has no pivot table.
import ExcelJS from "exceljs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Sale { region: string; product: string; year: int; amount: double }

const sales: Sale[] = [
  { region: "North", product: "Tea", year: 2025, amount: 120.5 },
  { region: "North", product: "Coffee", year: 2026, amount: 80 },
  { region: "South", product: "Tea", year: 2025, amount: 99 },
  { region: "South", product: "Tea", year: 2026, amount: 140.25 },
  { region: "South", product: "Coffee", year: 2026, amount: 60 },
];

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  // The first row of the source holds the names of the fields.
  const data = book.addWorksheet("Sales");
  data.addRow(["Region", "Product", "Year", "Amount"]);
  for (const s of sales) data.addRow([s.region, s.product, s.year, s.amount]);
  data.getColumn(4).numFmt = "#,##0.00";

  const summary = book.addWorksheet("Summary");
  summary.addPivotTable({
    source: data,
    rows: ["Region", "Product"],
    columns: ["Year"],
    values: [{ field: "Amount", metric: "sum", name: "Total amount" }],
    at: "A3",
  });
  summary.addPivotTable({
    source: data,
    rows: ["Product"],
    values: [{ field: "Amount", metric: "average" }, { field: "Amount", metric: "count", name: "Sales" }],
    filters: ["Year"],
    at: "F1",
  });

  const path = join(tmpdir(), "pivot.xlsx");
  await book.xlsx.writeFile(path);
  console.log(book.worksheets.length, "sheets,", data.rowCount, "rows");
}
