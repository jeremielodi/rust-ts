// A quotation made from a model, with the npm API of exceljs: lines are inserted in the middle of the
// sheet with the style of the model line, and names show where the results are.
// Run: rust-ts run examples/excelRows.ts   (writes quotation.xlsx in the temporary folder)
import ExcelJS from "exceljs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Line { name: string; price: double; quantity: int }

const lines: Line[] = [
  { name: "Desk", price: 180.5, quantity: 2 },
  { name: "Chair", price: 75, quantity: 4 },
  { name: "Lamp", price: 32.25, quantity: 4 },
];

// The model: a title, one line that shows the style, and a total. It could come from a file.
function model(book: ExcelJS.Workbook): ExcelJS.Worksheet {
  const sheet = book.addWorksheet("Quotation");
  sheet.columns = [{ key: "name", width: 24 }, { key: "price", width: 12 }, { key: "quantity", width: 12 }, { key: "total", width: 14 }];
  sheet.addRow(["Product", "Price", "Quantity", "Total"]).font = { bold: true };
  const line = sheet.addRow(["model", 0, 0, 0]);
  line.getCell(2).numFmt = "#,##0.00";
  line.getCell(4).numFmt = "#,##0.00";
  line.border = { bottom: { style: "thin" } };
  const total = sheet.addRow(["Total"]);
  total.getCell(4).numFmt = "#,##0.00";
  total.getCell(4).name = "total";
  return sheet;
}

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  const sheet = model(book);
  const first = 2;

  // "i+" gives the new rows the style of the row above, here the model line, which is removed after.
  const rows = sheet.insertRows(first + 1, lines.map(l => [l.name, l.price, l.quantity]), "i+");
  for (const row of rows) {
    const n = row.number - 1;
    row.getCell(4).value = { formula: `B${n}*C${n}` };
  }
  sheet.spliceRows(first, 1);

  // The total went down with its name.
  const last = first + lines.length - 1;
  book.definedNames.add(`Quotation!$D$${first}:$D$${last}`, "amounts");
  const total = sheet.getCell(`D${last + 1}`);
  total.value = { formula: "SUM(amounts)" };
  console.log(`${total.address}: ${total.names.join(", ")}`);
  sheet.eachRow((row, number) => console.log(number, row.getCell(1).text, row.getCell(4).formula ?? "-"));

  await book.xlsx.writeFile(join(tmpdir(), "quotation.xlsx"));
}
