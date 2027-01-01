// A workbook that is read with the npm API of exceljs: a price list checked line by line, then a
// template whose cells are filled.
// Run: rust-ts run examples/excelImport.ts   (writes order.xlsx in the temporary folder)
import ExcelJS from "exceljs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface Product { name: string; price: double; since?: Date }

// The file that a user would send: the cells hold what was typed.
async function priceList(): Promise<ExcelJS.Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Prices");
  sheet.addRow(["Product", "Price", "Since"]);
  sheet.addRow([" Tea ", 2.5, new Date("2026-03-02T00:00:00Z")]);
  sheet.addRow(["Coffee", "8.75"]);
  sheet.addRow(["Cup", "four"]);
  sheet.addRow([undefined, 3]);
  sheet.addRow(["Spoon", { formula: "B2*2", result: 5 }]);
  return await book.xlsx.writeBuffer();
}

// The type of a cell is known when the program runs: each test proves it.
function priceOf(cell: ExcelJS.Cell): double | undefined {
  const value = cell.value;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const price = Number(value.replace(",", "."));
    return Number.isNaN(price) ? undefined : price;
  }
  const result = cell.result;
  return typeof result === "number" ? result : undefined;
}

function readProducts(sheet: ExcelJS.Worksheet): Product[] {
  let products: Product[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const name = row.getCell(1).text.trim(), price = priceOf(row.getCell(2)), since = row.getCell(3).value;
    if (name === "") {
      console.log(`line ${number}: no name`);
      return;
    }
    if (price === undefined) {
      console.log(`line ${number}: "${row.getCell(2).text}" is not a price`);
      return;
    }
    products.push({ name, price, since: since instanceof Date ? since : undefined });
  });
  return products;
}

async function template(): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Order");
  sheet.getColumn(1).width = 24;
  sheet.getCell("A1").value = "Order of {customer}";
  sheet.getCell("A1").font = { bold: true, size: 14 };
  sheet.getCell("B3").numFmt = '#,##0.00 "€"';
  sheet.getCell("B3").border = { bottom: { style: "thin" } };
  return book;
}

async function main(): Promise<void> {
  const list = new ExcelJS.Workbook();
  await list.xlsx.load(await priceList());
  const prices = list.getWorksheet("Prices");
  if (!prices) {
    console.log("no sheet Prices");
    return;
  }
  const products = readProducts(prices);
  for (const product of products) console.log(product.name, product.price, product.since?.toISOString() ?? "-");

  const order = await template();
  const sheet = order.worksheets[0], title = sheet.getCell("A1"), model = sheet.getCell("B3");
  title.value = title.text.replace("{customer}", "Ada");
  let line = 3;
  for (const product of products) {
    sheet.getCell(line, 1).value = product.name;
    const cell = sheet.getCell(line, 2);
    cell.value = product.price;
    cell.style = model.style;
    line++;
  }
  sheet.getCell(line, 2).value = { formula: `SUM(B3:B${line - 1})` };

  const path = process.argv.length > 2 ? process.argv[2] : join(tmpdir(), "order.xlsx");
  await order.xlsx.writeFile(path);

  const check = new ExcelJS.Workbook();
  await check.xlsx.readFile(path);
  const written = check.worksheets[0];
  console.log(written.name, written.rowCount, written.getCell("A1").text, written.getCell("B4").numFmt ?? "-", written.getCell("B6").formula ?? "-");
}
