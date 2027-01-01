// The pivot tables of a workbook. argv[2]: the file to write.
import ExcelJS from "exceljs";

interface Sale { region: string; product: string; year: int; amount: double; count: int; day: Date; paid: boolean }

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  book.created = new Date(0);
  book.modified = new Date(0);
  const data = book.addWorksheet("Sales & co");
  data.addRow(["Region", "Product", "Year", "Amount", "Count", "Day", "Paid", "Note"]);
  const first = new Date("2026-01-05T00:00:00Z"), second = new Date("2026-02-03T12:00:00Z");
  const sales: Sale[] = [
    { region: "South", product: "Tea", year: 2026, amount: 10.5, count: 1, day: first, paid: true },
    { region: "North", product: "Tea", year: 2025, amount: 20, count: 2, day: second, paid: true },
    { region: "north", product: "Cup", year: 2026, amount: 5.25, count: 3, day: first, paid: false },
    { region: "South", product: "Cup", year: 2025, amount: 8, count: 4, day: second, paid: true },
    { region: "South", product: "Tea", year: 2026, amount: 4.5, count: 5, day: second, paid: false },
    { region: "", product: "<Pot>", year: 2026, amount: 100, count: 6, day: first, paid: true },
  ];
  for (const s of sales) data.addRow([s.region === "" ? undefined : s.region, s.product, s.year, s.amount, s.count, s.day, s.paid]);
  data.getCell("H2").value = "last";
  data.getColumn(4).numFmt = "#,##0.00";
  data.getColumn(6).numFmt = "yyyy-mm-dd";

  const simple = book.addWorksheet("Simple");
  simple.addPivotTable({ source: data, rows: ["Region"], values: [{ field: "Amount" }], at: "A3" });
  simple.addPivotTable({ source: data, rows: ["Product"], values: [{ field: "Amount", metric: "average", numFmt: "0.000" }, { field: "Count", metric: "max", name: "Largest" }, { field: "Note", metric: "count" }], at: "F3", name: "Means" });

  const crossed = book.addWorksheet("Crossed");
  crossed.addPivotTable({ source: data, rows: ["Region", "Product"], columns: ["Year"], values: [{ field: "Amount", metric: "sum" }], filters: ["Paid"], at: "A1" });
  crossed.addPivotTable({ source: data, rows: ["Day"], columns: ["Year"], values: [{ field: "Amount" }, { field: "Amount", metric: "count" }], at: "H1" });
  crossed.addPivotTable({ source: data, rows: ["Product"], columns: ["Year", "Region"], values: [{ field: "Count", metric: "stdDev" }], at: "A20" });
  crossed.addPivotTable({ source: data, rows: ["Paid"], columns: ["Year", "Region"], values: [{ field: "Count" }, { field: "Amount", metric: "min" }], at: "A30" });

  const fields = ["Region", "Price"];
  for (const field of fields) {
    try {
      simple.addPivotTable({ source: data, rows: [field], values: [{ field: "Amount", name: "count" }], at: "A3" });
    } catch (e) {
      if (e instanceof Error) console.log(e.message);
    }
  }
  try {
    simple.addPivotTable({ source: data, rows: ["Region"], values: [{ field: "Amount" }], at: "B3" });
  } catch (e) {
    if (e instanceof Error) console.log(e.message);
  }
  console.log(book.worksheets.length, data.rowCount);
  await book.xlsx.writeFile(process.argv[2]);
}
