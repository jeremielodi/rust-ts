// An order form for Excel, with the npm API of exceljs: a logo, notes that explain the cells, and a
// sheet where only the quantities can be changed.
// Run: rust-ts run examples/excelParts.ts   (writes order-form.xlsx in the temporary folder)
import ExcelJS from "exceljs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Product { name: string; price: double; remark?: string }

const LOGO = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7cIHIAAAAASUVORK5CYII=";

const products: Product[] = [
  { name: "Tea", price: 2.5 },
  { name: "Coffee", price: 8.75, remark: "Two weeks to deliver" },
  { name: "Cup", price: 4 },
];

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Order");
  sheet.columns = [{ key: "name", width: 24 }, { key: "price", width: 12 }, { key: "quantity", width: 12 }, { key: "total", width: 12 }];

  // The image comes from a text, a file ({ filename }) or bytes ({ buffer }). Its size is in pixels.
  const logo = book.addImage({ base64: LOGO, extension: "png" });
  sheet.addImage(logo, { tl: { col: 0, row: 0 }, ext: { width: 48, height: 48 }, hyperlinks: { hyperlink: "https://example.org", tooltip: "Our site" } });
  sheet.getRow(1).height = 42;

  sheet.getRow(2).values = ["Product", "Price", "Quantity", "Total"];
  sheet.getRow(2).font = { bold: true };
  for (const { name, price, remark } of products) {
    const row = sheet.addRow([name, price, 0]);
    row.getCell(4).value = { formula: `B${row.number}*C${row.number}`, result: 0 };
    if (remark !== undefined) row.getCell(1).note = remark;
    // Every cell of a protected sheet is locked, but those that the style unlocks.
    row.getCell(3).protection = { locked: false };
  }
  sheet.getCell("C2").note = {
    texts: [{ text: "Quantity\n", font: { bold: true } }, { text: "The only column that you can change." }],
  };

  await sheet.protect("secret", { formatColumns: true });

  const path = join(tmpdir(), "order-form.xlsx");
  await book.xlsx.writeFile(path);

  // Read again: the notes are texts, or rich texts.
  const read = new ExcelJS.Workbook();
  await read.xlsx.readFile(path);
  read.worksheets[0].eachRow((row) => {
    row.eachCell((cell) => {
      const note = cell.note;
      if (typeof note === "string") console.log(`${cell.address}: ${note}`);
      else if (note !== undefined) console.log(`${cell.address}: a rich note`);
    });
  });
}
