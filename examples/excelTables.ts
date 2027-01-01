// Tables of Excel, with the npm API of exceljs: a header with its filters, stripes, and a totals row
// that Excel computes. The table grows when a row is added to the file later.
// Run: rust-ts run examples/excelTables.ts   (writes stock.xlsx in the temporary folder)
import ExcelJS from "exceljs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Article { name: string; shop: string; price: double; stock: int }

const articles: Article[] = [
  { name: "Tea", shop: "North", price: 2.5, stock: 40 },
  { name: "Coffee", shop: "South", price: 8.75, stock: 12 },
  { name: "Cup", shop: "North", price: 4, stock: 150 },
];

const path = join(tmpdir(), "stock.xlsx");

async function create(): Promise<void> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Stock");
  sheet.columns = [{ width: 20 }, { width: 12 }, { width: 12, style: { numFmt: "0.00" } }, { width: 12 }];
  const table = sheet.addTable({
    name: "Stock",
    ref: "A1",
    totalsRow: true,
    style: { theme: "TableStyleMedium9", showRowStripes: true },
    columns: [
      { name: "Article", totalsRowLabel: "Total", filterButton: true },
      { name: "Shop", filterButton: true },
      { name: "Price", totalsRowFunction: "average" },
      { name: "In stock", totalsRowFunction: "sum" },
    ],
    rows: articles.map(a => [a.name, a.shop, a.price, a.stock]),
  });
  // One more row: the totals row goes down when the table is committed.
  table.addRow(["Spoon", "South", 1.25, 80]);
  table.commit();
  await book.xlsx.writeFile(path);
}

async function main(): Promise<void> {
  await create();

  // The file is read again, with its table.
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path);
  const sheet = book.worksheets[0];
  const table = sheet.getTable("Stock");
  console.log(table ? table.name : "no table", sheet.rowCount, sheet.getCell("A5").text);
}
