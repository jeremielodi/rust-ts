// Every cell of a workbook, which is then written and read again.
import ExcelJS from "exceljs";
import { readFileSync } from "node:fs";
const book = new ExcelJS.Workbook();
await book.xlsx.readFile(process.argv[3]);
function show(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "nothing";
  if (typeof v === "string") return "text " + v.trim().length;
  if (typeof v === "number") return `number ${v * 2}`;
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (v instanceof Date) return v.toISOString();
  return "object " + String(v);
}
for (const s of book.worksheets) {
  console.log(s.id, s.name, s.state, s.rowCount, s.columnCount, s.actualRowCount, s.hasMerges);
  s.eachRow((row, n) => {
    row.eachCell((cell, c) => {
      if (cell.type !== ExcelJS.ValueType.Date && cell.effectiveType !== ExcelJS.ValueType.Date) console.log(cell.address, cell.type, cell.isMerged ? "m" : cell.text, "|", show(cell.value), cell.formula ?? "-", cell.hyperlink ?? "-");
      else console.log(cell.address, "date", show(cell.value));
    });
    if (row.height !== undefined) console.log(n, row.height, row.hidden);
  });
}
await book.xlsx.writeFile(process.argv[2]);
const other = new ExcelJS.Workbook();
await other.xlsx.load(readFileSync(process.argv[2]) as unknown as ExcelJS.Buffer);
console.log(other.worksheets.length, other.creator);
try { await other.xlsx.readFile("absent.xlsx"); } catch (e) { console.log((e as Error).message); }
