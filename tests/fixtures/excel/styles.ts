// Styles shared by parts.ts.
import type ExcelJS from "exceljs";
export const TITLE: Partial<ExcelJS.Font> = { bold: true, size: 14 };
export const GREY: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEEEEEE" } };
export function header(sheet: ExcelJS.Worksheet, row: int): void {
  const r = sheet.getRow(row);
  r.font = TITLE;
  r.eachCell(cell => { cell.fill = GREY; });
}
export function boxed(cell: ExcelJS.Cell): void {
  cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
}
