// Charts in a workbook: sheet.addChart is a method that rust-ts adds to the sheets of exceljs. Excel
// draws them from the cells, so they follow the values that somebody changes later.
// Run: rust-ts run examples/excelCharts.ts   (writes report.xlsx in the temporary folder)
// Under Node.js, prelude/node.mjs prints a warning, and the workbook has no charts.
import ExcelJS from "exceljs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Month { name: string; north: double; south: double }

const months: Month[] = [
  { name: "January", north: 1200.5, south: 800 },
  { name: "February", north: 990, south: 952.25 },
  { name: "March", north: 1400, south: 1100 },
  { name: "April", north: 1310, south: 1275.5 },
];

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Sales");
  sheet.addRow(["Month", "North", "South"]);
  for (const m of months) sheet.addRow([m.name, m.north, m.south]);
  const last = sheet.rowCount;

  sheet.addChart({
    type: "column",
    title: "Sales of 2026",
    categories: `A2:A${last}`,
    series: [
      { name: "North", values: `B2:B${last}`, color: { argb: "FF2E75B6" } },
      { name: "South", values: `C2:C${last}`, color: { argb: "FFED7D31" } },
    ],
    valueTitle: "Euros",
    range: "E2:L16",
  });

  // A chart can show the cells of another sheet.
  const summary = book.addWorksheet("Summary");
  summary.addChart({ type: "pie", title: "North", categories: `Sales!A2:A${last}`, series: [{ values: `Sales!B2:B${last}` }], labels: "percent", range: "A1:G16" });

  const path = join(tmpdir(), "report.xlsx");
  await book.xlsx.writeFile(path);
  console.log(book.worksheets.length, "sheets,", last, "rows");
}
