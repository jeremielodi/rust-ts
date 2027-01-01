// What a cell holds moves with it. argv[2]: the file to write.
import ExcelJS from "exceljs";

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Held");
  for (let i = 1; i <= 8; i++) sheet.addRow([`r${i}`, i, i * 2]);
  sheet.mergeCells("A3:B4");
  sheet.mergeCells("A6:C6");
  sheet.getCell("C5").note = "five";
  sheet.getCell("C2").note = "two";
  sheet.getCell("B5").dataValidation = { type: "whole", operator: "between", formulae: [1, 9] };
  sheet.getRow(5).hidden = true;
  sheet.insertRow(4, ["inside"]);
  sheet.insertRow(1, ["top"]);
  sheet.spliceRows(3, 1);
  sheet.spliceColumns(3, 0, ["new"]);
  console.log(sheet.getCell("A3").isMerged, sheet.getCell("A7").isMerged, sheet.getRow(6).hidden, sheet.rowCount);
  sheet.spliceRows(8, 50);
  console.log(sheet.rowCount);
  for (const [start, count] of [[0, 1], [1048577, 0]]) {
    try {
      sheet.spliceRows(start, count);
    } catch (e) {
      if (e instanceof Error) console.log(e.message);
    }
  }
  try {
    book.definedNames.add("no sheet", "x");
  } catch (e) {
    if (e instanceof Error) console.log(e.message);
  }
  await book.xlsx.writeFile(process.argv[2]);
}
