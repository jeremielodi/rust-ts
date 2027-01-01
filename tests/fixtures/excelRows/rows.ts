// The rows and the columns that move, and the names of the cells. argv[2]: the file to write.
import ExcelJS from "exceljs";

interface Line { name: string; price: double }

function fill(sheet: ExcelJS.Worksheet): void {
  sheet.columns = [{ header: "Name", key: "name", width: 20 }, { header: "Price", key: "price", width: 12 }, { header: "Count", key: "count" }];
  for (let i = 1; i <= 6; i++) {
    const row = sheet.addRow([`item ${i}`, (i as double) * 1.5, i]);
    if (i % 2 === 0) row.font = { italic: true };
    if (i === 3) row.height = 33;
  }
}

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  book.created = new Date(0);
  book.modified = new Date(0);
  const lines: Line[] = [{ name: "x", price: 1.25 }, { name: "y", price: 2.5 }];
  const names = ["p", "q"];
  const grid: string[][] = [["g1", "g2"], ["g3", "g4"]];

  const a = book.addWorksheet("Insert");
  fill(a);
  a.getRow(2).getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
  a.insertRow(2, ["first", 0]);
  a.insertRow(4, { name: "keyed", price: 7 }, "i");
  const first = lines[0];
  a.insertRow(5, first, "o");
  a.insertRows(3, lines.map(l => [l.name, l.price]), "i+");
  const added = a.insertRows(6, [["a", 1], ["b", 2]], "o+");
  console.log(added.length, added[1].number, a.rowCount);
  a.insertRows(1, grid);
  a.addRow(["last", 99], "i");
  a.addRow(["plain"], "n").getCell(3).value = 3;

  const b = book.addWorksheet("Remove");
  fill(b);
  b.spliceRows(3, 1);
  b.spliceRows(4, 2, ["one"], ["two", 2], ["three"]);
  b.spliceRows(2, 1, ...grid);
  b.spliceRows(5, 0, names, ...lines.map(l => [l.name, l.price]));
  console.log(b.rowCount, b.getRow(2).getCell(1).value === "g1");

  const c = book.addWorksheet("Copies");
  fill(c);
  c.duplicateRow(4, 2, true);
  c.duplicateRow(1, 1, false);

  const d = book.addWorksheet("Columns");
  fill(d);
  d.spliceColumns(2, 0, ["new", 1, 2], ["other", "x"]);
  d.getColumn("price").numFmt = "0.00";
  d.spliceColumns(1, 1);

  const e = book.addWorksheet("My names");
  fill(e);
  book.definedNames.add("'My names'!$B$2:$B$7", "prices");
  book.definedNames.add("Insert!$A$1", "one");
  book.definedNames.add("Insert!$C$1", "one");
  e.getCell("A1").name = "title";
  e.getCell("C2").addName("counts");
  e.getCell("C3").addName("counts");
  e.getCell("C4").addName("counts");
  e.getCell("B4").removeName("prices");
  e.insertRow(2, ["moved"]);
  e.spliceColumns(1, 0, ["left"]);
  console.log(e.getCell("C4").names.join(), e.getCell("C5").names.length, e.getCell("B1").names.join());
  await book.xlsx.writeFile(process.argv[2]);
}
