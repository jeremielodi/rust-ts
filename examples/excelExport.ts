// An Excel workbook, with the npm API of exceljs: columns, styles, formulas, rules.
// Run: rust-ts run examples/excelExport.ts   (writes sales.xlsx in the temporary folder)
import ExcelJS from "exceljs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Sale { region: string; product: string; quantity: int; price: double; day: Date }

const sales: Sale[] = [
  { region: "North", product: "Tea", quantity: 12, price: 2.5, day: new Date("2026-03-02T00:00:00Z") },
  { region: "South", product: "Coffee", quantity: 5, price: 8.75, day: new Date("2026-03-04T00:00:00Z") },
  { region: "North", product: "Cup", quantity: 30, price: 4, day: new Date("2026-03-09T00:00:00Z") },
];

const HEADER: Partial<ExcelJS.Font> = { bold: true, color: { argb: "FFFFFFFF" } };

function salesSheet(book: ExcelJS.Workbook, list: Sale[]): ExcelJS.Worksheet {
  const sheet = book.addWorksheet("Sales", { views: [{ state: "frozen", ySplit: 1 }] });
  sheet.columns = [
    { header: "Region", key: "region", width: 14 },
    { header: "Product", key: "product", width: 18 },
    { header: "Quantity", key: "quantity", width: 10 },
    { header: "Price", key: "price", width: 12, style: { numFmt: "#,##0.00" } },
    { header: "Day", key: "day", width: 14, style: { numFmt: "dd/mm/yyyy" } },
    { header: "Total", key: "total", width: 14, style: { numFmt: '#,##0.00 "€"' } },
  ];

  const head = sheet.getRow(1);
  head.font = HEADER;
  head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
  head.alignment = { horizontal: "center" };

  // The fields of a sale go to the columns with the same key.
  for (const sale of list) {
    const row = sheet.addRow(sale);
    row.getCell("total").value = { formula: `C${row.number}*D${row.number}`, result: (sale.quantity as double) * sale.price };
  }

  const end = sheet.rowCount;
  const total = sheet.addRow({ region: "Total", total: { formula: `SUM(F2:F${end})` } });
  total.font = { bold: true };
  total.eachCell({ includeEmpty: true }, cell => { cell.border = { top: { style: "thin" } }; });

  sheet.autoFilter = `A1:F${end}`;
  sheet.getCell("A2").dataValidation = { type: "list", allowBlank: false, formulae: ['"North,South"'] };
  sheet.addConditionalFormatting({
    ref: `C2:C${end}`,
    rules: [{ type: "cellIs", priority: 1, operator: "greaterThan", formulae: [10], style: { font: { bold: true, color: { argb: "FF008000" } } } }],
  });
  return sheet;
}

const book = new ExcelJS.Workbook();
book.creator = "rust-ts";
const sheet = salesSheet(book, sales);

const notes = book.addWorksheet("Notes");
notes.mergeCells("A1:C1");
notes.getCell("A1").value = { richText: [{ text: "Prices " }, { text: "without tax", font: { italic: true } }] };
notes.getCell("A2").value = { text: "The documentation", hyperlink: "https://example.org/" };

const path = join(tmpdir(), "sales.xlsx");
await book.xlsx.writeFile(path);
console.log(sheet.name, sheet.rowCount, sheet.columnCount, sheet.getColumn("total").letter);

// The same file in memory, for a response: res.send(file).
const file = await book.xlsx.writeBuffer();
console.log(file.byteLength > 1000);
