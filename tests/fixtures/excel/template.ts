// A workbook used as a template: values read with casts, styles copied, and the result written.
import ExcelJS from "exceljs";
interface Line { region: string; product: string; qty: int; price: double; day?: Date }
async function open(path: string): Promise<ExcelJS.Workbook> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(path);
  return book;
}
function num(v: ExcelJS.CellValue): double { return typeof v === "number" ? v : 0; }
function label(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (typeof v !== "string") return "(" + cell.text + ")";
  return v.trim().toUpperCase();
}
async function main(): Promise<void> {
const book = await open(process.argv[3]);
const sheet = book.worksheets[0];
let lines: Line[] = [];
sheet.eachRow((row, n) => {
  if (n === 1 || n > 30) return;
  const day = row.getCell(5).value;
  lines.push({
    region: row.getCell(1).text, product: String(row.getCell(2).value ?? "").trim(),
    qty: row.getCell(3).value as int, price: Number(row.getCell(4).result), day: day instanceof Date ? day : undefined,
  });
});
let total: double = 0;
for (const l of lines) total += (l.qty as double) * l.price;
console.log(lines.length, lines[0].region, lines[3].product, total.toFixed(2));
console.log(label(sheet.getCell("B2")), label(sheet.getCell("C2")), label(sheet.getCell("Z99")), num(sheet.getCell("C3").value));
const f = sheet.getCell("F3").value as ExcelJS.CellFormulaValue;
console.log(f.formula, f.result === undefined, sheet.getCell("F4").result as double);
const a = sheet.getCell("A2");
if (a.value && a.value !== "x") console.log("has", a.value === "East", `${a.value}!`, "v: " + a.value);
if (!sheet.getCell("Z1").value) console.log("empty", sheet.getCell("Z1").value === null, String(sheet.getCell("Z1").value));
console.log(sheet.getCell("Z1").value?.toString() ?? "none", sheet.getCell("C5").value?.toString() ?? "none");
const q = sheet.getCell("C2").value, r = sheet.getCell("A3").value;
console.log(typeof q === "number" && q > 1, typeof r === "string" && r.length > 3 ? r.length : -1, q === 2, q !== 3);
const vs = sheet.getRow(2).values as ExcelJS.CellValue[];
console.log(vs.length, vs[1] === "North", String(vs[3]));
// A template: styles copied, values changed.
const from = sheet.getCell("A1"), to = sheet.getCell("H40");
to.value = "copied"; to.font = from.font; to.fill = from.fill; to.border = from.border;
sheet.getCell("H41").style = from.style;
sheet.getCell("H42").font = { ...from.font, italic: true };
if (typeof a.value === "string") a.value = a.value.toLowerCase();
sheet.getCell("C2").value = null;
sheet.getCell("D40").value = sheet.getCell("F3").value;
sheet.addRow([null, "end", a.value]);
let any: ExcelJS.CellValue = "start";
console.log(String(any));
any = 4;
console.log(String(any), sheet.getCell("D2").numFmt ?? "-");
const kind = sheet.getCell("A33").type;
switch (kind) { case ExcelJS.ValueType.RichText: console.log("rich"); break; case ExcelJS.ValueType.String: console.log("text"); break; default: console.log("other", kind); }
for (const place of ["A1", "Z1", "D32"]) {
  try { console.log(sheet.getCell(place).value as double); } catch (e) { console.log(`${place}: ${(e as Error).message}`); }
}
await book.xlsx.writeFile(process.argv[2]);
}
