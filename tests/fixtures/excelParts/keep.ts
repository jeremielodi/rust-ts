// A workbook that is read and written again keeps its parts. argv[2]: the file to write, argv[3]: the file to read.
import ExcelJS from "exceljs";

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(process.argv[3]);
  for (const sheet of book.worksheets) {
    sheet.eachRow((row) => {
      row.eachCell((cell) => {
        const note = cell.note;
        if (typeof note === "string") console.log(cell.address, note);
        else if (note !== undefined) console.log(cell.address, "rich");
      });
    });
  }
  await book.xlsx.writeFile(process.argv[2]);
}
