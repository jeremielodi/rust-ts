// The smallest workbook: the runtime has no unused code to report.
import ExcelJS from "exceljs";

const book = new ExcelJS.Workbook();
const created = book.addWorksheet("One");
created.addRow(["a", 1]);
await book.xlsx.writeFile(process.argv[2]);
console.log(created.rowCount);
