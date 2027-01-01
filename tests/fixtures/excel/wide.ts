// A wide workbook: styles, formulas, links, validations, conditional formats, errors.
import ExcelJS from "exceljs";
interface Line { id: int; name: string; price: double; day: Date; paid: boolean; note?: string }
const lines: Line[] = [
  { id: 1, name: "Tea & <milk>", price: 2.5, day: new Date("2026-12-31T10:30:00.000Z"), paid: true },
  { id: 2, name: " Cup\nblue", price: 12.25, day: new Date("2026-01-02T00:00:00.000Z"), paid: false, note: "fragile" },
];
const book = new ExcelJS.Workbook();
book.creator = "rust-ts";
book.title = "Sales";
book.created = new Date("2026-12-31T10:00:00.000Z");
book.modified = new Date("2026-12-31T11:00:00.000Z");
const sheet = book.addWorksheet("Sales", { views: [{ state: "frozen", ySplit: 1 }], properties: { tabColor: { argb: "FF00AA00" } }, pageSetup: { orientation: "landscape", fitToWidth: 1, fitToHeight: 0 } });
sheet.columns = [
  { header: "Id", key: "id", width: 6 },
  { header: "Name", key: "name", width: 30, style: { font: { italic: true } } },
  { header: "Price", key: "price", width: 12, style: { numFmt: "#,##0.00" } },
  { header: "Day", key: "day", width: 14 },
  { header: "Paid", key: "paid" },
  { header: "Note", key: "note", hidden: true },
];
const HEADER: Partial<ExcelJS.Font> = { bold: true, color: { argb: "FFFFFFFF" }, size: 12 };
const head = sheet.getRow(1);
head.font = HEADER;
head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF336699" } };
head.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
head.height = 20;
for (const l of lines) sheet.addRow(l);
sheet.addRows(lines.map(l => [l.id, l.name, l.price]));
sheet.addRows(lines);
const total = sheet.addRow([undefined, "Total", { formula: "SUM(C2:C3)", result: 14.75 }]);
total.font = { bold: true };
total.getCell("price").numFmt = '#,##0.00 "€"';
sheet.getCell("D9").value = { text: "Site", hyperlink: "https://example.org/?a=1&b=2", tooltip: "Open" };
sheet.getCell("E9").value = { richText: [{ text: "red", font: { color: { argb: "FFFF0000" }, name: "Arial" } }, { text: " plain" }] };
sheet.getCell("F9").value = { error: "#N/A" };
sheet.mergeCells("A12:C13");
sheet.getCell("B13").value = "merged";
sheet.getCell("A12").border = { top: { style: "thin" }, bottom: { style: "double", color: { argb: "FF0000FF" } } };
sheet.eachRow((row, n) => {
  if (n === 1) return;
  row.eachCell({ includeEmpty: true }, (cell, c) => {
    if (c > 2) return;
    cell.protection = { locked: false };
  });
});
sheet.autoFilter = "A1:F1";
sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 6 } };
sheet.pageSetup.printArea = "A1:F12";
sheet.pageSetup.printTitlesRow = "1:1";
sheet.headerFooter.oddFooter = "Page &P of &N";
sheet.getColumn("price").alignment = { horizontal: "right" };
sheet.getColumn(5).width = 8.5;
sheet.getCell("E2").dataValidation = { type: "list", allowBlank: true, formulae: ['"Yes,No"'] };
sheet.getCell("E3").dataValidation = { type: "list", allowBlank: true, formulae: ['"Yes,No"'] };
sheet.getCell("D3").dataValidation = { type: "date", operator: "greaterThan", showErrorMessage: true, error: "late", formulae: [new Date("2026-01-01T00:00:00.000Z")] };
sheet.addConditionalFormatting({ ref: "C2:C8", rules: [
  { type: "cellIs", priority: 1, operator: "greaterThan", formulae: [10], style: { fill: { type: "pattern", pattern: "solid", bgColor: { argb: "FFFFC7CE" } } } },
  { type: "containsText", priority: 2, operator: "containsText", text: "x", style: { font: { bold: true } } },
  { type: "top10", priority: 3, rank: 3, percent: false, bottom: true, style: { font: { italic: true } } },
  { type: "colorScale", priority: 4, cfvo: [{ type: "min" }, { type: "max" }], color: [{ argb: "FFFFFFFF" }, { argb: "FF00FF00" }] },
] });
const second = book.addWorksheet("Other");
second.state = "hidden";
second.getCell(3, 2).value = new Date("2000-01-01T12:00:00.000Z");
second.getRow(5).values = ["a", 1, true];
second.getRow(5).hidden = true;
second.getColumn(1).values = ["t1", "t2"];
console.log(sheet.rowCount, sheet.columnCount, sheet.actualRowCount, second.rowCount, sheet.name, sheet.getCell("B13").isMerged);
for (const s of book.worksheets) console.log(s.id, s.name);
for (const c of sheet.columns) console.log(c.letter, c.key ?? "-", c.width ?? 0);
try { book.addWorksheet("sales"); } catch (e) { console.log((e as Error).message); }
try { sheet.mergeCells("A13:B14"); } catch (e) { console.log((e as Error).message); }
try { sheet.getColumn("nope" + "x"); } catch (e) { console.log((e as Error).message); }
const found = book.getWorksheet("Other");
if (found) console.log(found.getRow(5).cellCount, found.getRow(5).getCell(2).address);
const file = await book.xlsx.writeBuffer();
console.log((file as Buffer).length > 5000);
await book.xlsx.writeFile(process.argv[2]);
