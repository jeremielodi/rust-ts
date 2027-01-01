// The tables of a sheet. argv[2]: the file to write.
import ExcelJS from "exceljs";

interface Sale { product: string; price: double; count: int; day?: Date }

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  book.created = new Date(0);
  book.modified = new Date(0);
  const sales: Sale[] = [
    { product: "Tea", price: 2.5, count: 4, day: new Date("2026-03-02T00:00:00Z") },
    { product: "Coffee", price: 8.75, count: 2 },
    { product: "Cup", price: 4, count: 10 },
  ];
  const sheet = book.addWorksheet("Sales");
  const table = sheet.addTable({
    name: "Sales",
    ref: "B2",
    totalsRow: true,
    style: { theme: "TableStyleDark3", showRowStripes: true, showFirstColumn: true },
    columns: [
      { name: "Product", totalsRowLabel: "All:", filterButton: true },
      { name: "Price", totalsRowFunction: "average", style: { numFmt: "0.00", font: { italic: true } } },
      { name: "Count", totalsRowFunction: "sum", totalsRowResult: 16 },
      { name: "Day" },
    ],
    rows: sales.map(s => [s.product, s.price, s.count, s.day]),
  });
  console.log(table.name, table.ref, table.headerRow, table.totalsRow, table.showRowStripes, table.showColumnStripes);
  table.addRow(["Spoon", 1.25, 6, undefined]);
  table.addRow(["First", 0, 0, undefined], 0);
  table.removeRows(2, 1);
  table.commit();
  table.showColumnStripes = true;

  const plain = book.addWorksheet("Plain");
  plain.addTable({ name: "Plain", ref: "A1", columns: [{ name: "a" }, { name: "b" }], rows: [["x", 1], ["y", 2]] });
  const moved = plain.addTable({ name: "Moved", displayName: "Shown", ref: "D1", columns: [{ name: "c" }], rows: [["1"], ["2"], ["3"]] });
  moved.ref = "F4";
  moved.totalsRow = true;
  moved.commit();
  plain.addTable({ name: "Gone", ref: "H1", columns: [{ name: "d" }], rows: [["kept"]] });
  plain.removeTable("Gone");
  const found = plain.getTable("Moved");
  console.log(found ? found.ref : "no table", plain.getTable("Gone") === undefined, plain.rowCount);
  await book.xlsx.writeFile(process.argv[2]);
}
