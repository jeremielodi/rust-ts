// Rows and columns that are put in a table, and a table of a file that changes.
// argv[2]: the file to write, argv[3]: a file with the table Sales.
import ExcelJS from "exceljs";

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(process.argv[3]);
  const sheet = book.worksheets[0];
  const table = sheet.getTable("Sales");
  if (!table) return;
  console.log(table.ref, table.totalsRow);
  table.addRow(["Added", 3, 3]);
  table.commit();
  sheet.insertRow(4, [undefined, "Inserted", 9]);
  sheet.insertRow(1, []);
  sheet.spliceColumns(4, 0, [undefined, undefined, undefined, 1]);
  sheet.spliceColumns(6, 1);
  console.log(table.ref);

  const empty = book.addWorksheet("Empty");
  empty.addTable({ name: "Empty", ref: "A1", totalsRow: true, columns: [{ name: "Unit [#]" }, { name: "b", totalsRowFunction: "custom", totalsRowFormula: "1+1" }, { name: "It's", totalsRowFunction: "max" }], rows: [] });
  for (const ref of ["?", "A0"]) {
    try {
      empty.addTable({ name: "Bad", ref, columns: [{ name: "a" }], rows: [] });
    } catch (e) {
      if (e instanceof Error) console.log(e.message);
    }
  }
  await book.xlsx.writeFile(process.argv[2]);
}
