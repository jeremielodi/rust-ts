// What the tests of a value prove.
import ExcelJS from "exceljs";
interface Box { v: ExcelJS.CellValue; name: string }
function kind(v: ExcelJS.CellValue): string {
  if (typeof v === "string") return "text";
  else if (typeof v === "number") return "number";
  return "other";
}
function show(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "<empty>";
  if (typeof v === "string") {
    return v.length > 3 && v.startsWith("N") ? v.slice(0, 3) : `[${v}]`;
  } else if (typeof v === "number") {
    return (v * 2).toFixed(1);
  } else if (typeof v === "boolean") {
    return v ? "yes" : "no";
  } else if (v instanceof Date) {
    return v.toISOString();
  }
  return "object";
}
async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(process.argv[3]);
  const sheet = book.worksheets[0];
  let seen = new Map<string, number>();
  let all: ExcelJS.CellValue[] = [];
  sheet.eachRow({ includeEmpty: true }, (row, r) => {
    if (r > 60) return;
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      const k = kind(cell.value);
      seen.set(k, (seen.get(k) ?? 0) + 1);
      console.log(r, c, show(cell.value), cell.address);
      all.push(cell.value);
    });
  });
  console.log(seen.get("text") ?? 0, seen.get("number") ?? 0, seen.get("other") ?? 0);
  let sum: double = 0, texts = 0, longest = "";
  for (const v of all) {
    if (typeof v === "number") { sum += v; continue; }
    if (typeof v !== "string") continue;
    texts++;
    if (v.length > longest.length) longest = v;
  }
  console.log(sum.toFixed(3), texts, longest);
  const box: Box = { v: sheet.getCell("A2").value, name: "b" };
  if (typeof box.v === "string") console.log(box.v.toUpperCase(), box.name);
  let values: Record<string, ExcelJS.CellValue> = {};
  values["a"] = box.v;
  values["b"] = sheet.getCell("C2").value;
  for (const [key, v] of Object.entries(values)) console.log(key, String(v));
  let row = 2;
  while (sheet.getCell(row, 1).value) row++;
  console.log("first empty", row);
  let w: ExcelJS.CellValue = "start";
  if (typeof w === "string") { console.log(w.length); w = 5; }
  console.log(String(w), Number(w) + 1, Boolean(w));
  const names = all.filter(v => typeof v === "string").map(v => String(v).trim()).slice(0, 4);
  console.log(names.join("|"));
  const first = all.find(v => typeof v === "number" && v > 4);
  console.log(String(first ?? "none"));
  for (const s of book.worksheets) console.log(s.name, s.rowCount, s.columnCount, s.actualRowCount, s.state);
  const other = book.getWorksheet("nothing");
  console.log(other === undefined, other?.rowCount ?? 0);
  let header: string[] = [];
  sheet.getRow(1).eachCell(cell => { header.push(cell.text); });
  console.log(header.join(","));
  try {
    const broken = new ExcelJS.Workbook();
    await broken.xlsx.load(Buffer.from("this is not a zip") as unknown as ExcelJS.Buffer);
    console.log("loaded");
  } catch (e) { console.log("refused"); }
}
