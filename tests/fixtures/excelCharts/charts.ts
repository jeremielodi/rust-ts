// The charts of a sheet. argv[2]: the file to write.
import ExcelJS from "exceljs";

interface Month { day: Date; north: double; south: double }

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  book.created = new Date(0);
  book.modified = new Date(0);
  const data = book.addWorksheet("It's data");
  data.addRow(["Month", "North", "South", "Name", "Total"]);
  const months: Month[] = [
    { day: new Date("2026-01-01T00:00:00Z"), north: 120.5, south: 80 },
    { day: new Date("2026-02-01T00:00:00Z"), north: 99, south: 95.25 },
    { day: new Date("2026-03-01T00:00:00Z"), north: 140, south: 110 },
  ];
  const names = ["A & B", "<C>", "D"];
  months.forEach((m, i) => data.addRow([m.day, m.north, m.south, names[i], { formula: `B${i + 2}+C${i + 2}`, result: m.north + m.south }]));
  data.getColumn(1).numFmt = "mmm yyyy";
  data.getColumn(2).numFmt = "#,##0.00";

  const sheet = book.addWorksheet("Charts");
  const source = "'It''s data'!";
  sheet.addChart({
    type: "column",
    title: "Sales & more",
    categories: `${source}A2:A4`,
    series: [
      { name: "North", values: `${source}B2:B4`, color: { argb: "FF2E75B6" } },
      { name: "South", values: `${source}C2:C4`, color: { argb: "FFED7D31" } },
    ],
    categoryTitle: "Month",
    valueTitle: "Euros",
    range: "A1:H15",
  });
  sheet.addChart({ type: "bar", categories: "'It''s data'!$D$2:$D$4", series: [{ values: "'It''s data'!E2:E4" }], labels: true, range: "J1:Q15" });
  sheet.addChart({ type: "line", title: "Line", categories: "'It''s data'!A2:A4", series: [{ name: "N", values: "'It''s data'!B2:B4", color: { argb: "FF70AD47" } }, { name: "S", values: "'It''s data'!C2:C4" }], legend: "right", range: "A17:H31" });
  sheet.addChart({ type: "area", stacked: true, categories: "'It''s data'!D2:D4", series: [{ name: "N", values: "'It''s data'!B2:B4" }, { name: "S", values: "'It''s data'!C2:C4" }], range: "J17:Q31" });
  sheet.addChart({ type: "pie", title: "Pie", categories: "'It''s data'!D2:D4", series: [{ values: "'It''s data'!B2:B4" }], labels: "percent", range: "A33:H47" });
  sheet.addChart({ type: "doughnut", categories: "'It''s data'!D2:D4", series: [{ values: "'It''s data'!B2:B4" }, { values: "'It''s data'!C2:C4" }], legend: "none", range: "J33:Q47" });

  // The series of a chart can be a list that the program makes.
  const columns = ["B", "C"];
  data.addChart({ type: "column", stacked: "percent", categories: "D2:D4", series: columns.map(c => ({ name: c, values: `${c}2:${c}4` })), range: "G1:N15" });
  data.addChart({ type: "scatter", categories: "B2:B4", series: [{ name: "Points", values: "C2:C4" }], range: "G17:N31" });
  const places = ["C2:D4", "Nowhere!B2:B4", "B0:B4"];
  for (const values of places) {
    try {
      data.addChart({ type: "line", series: [{ values }], range: "A1:B2" });
    } catch (e) {
      if (e instanceof Error) console.log(e.message);
    }
  }
  console.log(book.worksheets.length, data.rowCount);
  await book.xlsx.writeFile(process.argv[2]);
}
