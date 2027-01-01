// Workbooks in classes and modules, enums, spreads, records, gradients, views.
import ExcelJS from "exceljs";
import { header, boxed, GREY } from "./styles.js";
enum Size { Small = "S", Large = "L" }
enum Level { Low, High = 5 }
interface Item { name: string; size: Size; level: Level; weight?: double; tags: string[] }
interface Extra { total: long; name: string }
class Report {
  private book: ExcelJS.Workbook = new ExcelJS.Workbook();
  private sheet: ExcelJS.Worksheet;
  count: int = 0;
  constructor(name: string) { this.sheet = this.book.addWorksheet(name); }
  add(values: string[]): void { this.sheet.addRow(values); this.count += 1; }
  finish(): ExcelJS.Workbook { this.sheet.getColumn(1).width = 22; return this.book; }
}
let report = new Report("Report");
report.add(["a", "b"]);
report.add(["c"]);
const book = report.finish();
const items: Item[] = [{ name: "x", size: Size.Large, level: Level.High, weight: 2.5, tags: [] }, { name: "y", size: Size.Small, level: Level.Low, tags: ["q"] }];
const sheet = book.addWorksheet("Items " + items.length);
for (const i of items) sheet.addRow([i.name, i.size, i.level, i.weight, i.tags.length, i.weight !== undefined ? i.weight * 2 : 0]);
sheet.columns = [{ header: "Name", key: "name" }, { header: ["T1", "T2"], key: "total", width: 11 }];
const extra: Extra = { total: 9007199254740991, name: "big" };
sheet.addRow(extra);
sheet.addRow({ ...extra, name: "other" });
sheet.addRow({ name: "only" });
const values = [1.5, -2, 1e21, 0.1], words = ["p", "q"];
sheet.addRow([...words, 7, ...values, true]);
sheet.addRow(values);
const record: Record<string, double> = { total: 4, unknown: 5 };
sheet.addRow(record);
const pair: [string, int] = ["pair", 3];
sheet.addRow(pair);
sheet.addRows([["k", 1], ["l", 2]]);
sheet.addRows(words.filter(w => w !== "p").map(w => ({ name: w, total: w.length })));
header(sheet, 1);
const a1 = sheet.getCell("A1");
boxed(a1);
sheet.columns.forEach(c => { c.width = 15; });
for (let i = 1; i <= 3; i++) sheet.getCell(i, 4).fill = GREY;
for (let i = 1; i <= 3; i++) sheet.getCell(`E${i}`).value = (i as double) * 1.5;
sheet.getCell("E2").value = undefined;
const last = sheet.lastRow;
if (last) last.getCell(5).value = last.number;
sheet.getRow(20).height = 30;
sheet.addRow(["after"]).outlineLevel = 1;
sheet.getColumn("C").outlineLevel = 1;
sheet.getColumn("C").eachCell((cell, n) => { if (n % 2 === 0) cell.alignment = { textRotation: -45, indent: 2, horizontal: "left" }; });
sheet.getRow(3).eachCell({ includeEmpty: true }, c => { c.font = { underline: "double", strike: true, name: "Arial", color: { theme: 4 } }; });
sheet.getCell("B2").fill = { type: "gradient", gradient: "angle", degree: 45, stops: [{ position: 0, color: { argb: "FF0000FF" } }, { position: 1, color: { argb: "FFFFFFFF" } }] };
sheet.getCell("C2").fill = { type: "gradient", gradient: "path", center: { left: 0.5, top: 0.5 }, stops: [{ position: 0, color: { argb: "FF0000FF" } }, { position: 1, color: { argb: "FFFFFFFF" } }] };
sheet.getRow(4).addPageBreak();
sheet.mergeCells(25, 1, 26, 3);
sheet.mergeCells("E25", "F25");
sheet.unMergeCells("E25:E25");
sheet.properties.defaultRowHeight = 18;
sheet.pageSetup.margins = { left: 0.2, right: 0.2, top: 0.5, bottom: 0.5, header: 0.1, footer: 0.1 };
sheet.pageSetup.paperSize = 9;
sheet.views = [{ state: "split", xSplit: 2000, ySplit: 1000, topLeftCell: "B2", activePane: "bottomRight", showGridLines: false, zoomScale: 80 }];
const names = ["J1", "J2"];
names.forEach((n, i) => { const s = book.addWorksheet(n); s.getCell("A1").value = i; s.state = i === 1 ? "veryHidden" : "visible"; });
book.eachSheet((s, id) => console.log(id, s.name, s.rowCount, s.actualColumnCount, s.state));
console.log(report.count, sheet.getColumn("total").letter, sheet.hasMerges, a1.address);
book.removeWorksheet("J1");
const again = book.addWorksheet();
console.log(again.id, again.name);
book.views = [{ x: 0, y: 0, width: 10000, height: 20000, firstSheet: 0, activeTab: 1, visibility: "visible" }];
book.created = new Date(0); book.modified = new Date(1000);
await book.xlsx.writeFile(process.argv[2]);
