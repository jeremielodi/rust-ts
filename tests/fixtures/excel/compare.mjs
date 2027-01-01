// The values that exceljs reads in two files, and their differences.
import { createRequire } from "node:module";

// The constant parts that exceljs writes and that no option changes.
const DROPPED = new Set(["dyDescent", "horizontalDpi", "verticalDpi", "usePrinterDefaults", "_rels", "rId", "knownFonts", "ssId"]);
// exceljs writes a depth of 0 for outlined rows, and Excel then shows no button: rust-ts writes the real depth.
const OTHER = /\.properties\.outlineLevel(Row|Col)$|^\.views\.0\.firstSheet$/;

function flat(value, path, out) {
  if (value === undefined || value === null || value === false || value === "") return;
  if (value instanceof Date) return void out.set(path, value.toISOString());
  if (typeof value !== "object") return void out.set(path, String(value));
  for (const [key, item] of Object.entries(value)) if (!DROPPED.has(key) && !(Array.isArray(item) && !item.length)) flat(item, `${path}.${key}`, out);
}

async function model(ExcelJS, file) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.readFile(file);
  const m = book.model, out = new Map();
  delete m.sheets;
  delete m.themes;
  for (const sheet of m.worksheets) {
    sheet.cells = {};
    for (const row of sheet.rows) {
      for (const cell of row.cells) sheet.cells[cell.address] = { ...cell, address: undefined };
      delete row.cells;
    }
    sheet.rows = Object.fromEntries(sheet.rows.map(r => [r.number, { ...r, min: undefined, max: undefined }]));
  }
  flat(m, "", out);
  return out;
}

/** { count, differences } */
export async function compare(native, node) {
  const ExcelJS = createRequire(import.meta.url)("exceljs");
  const [a, b] = await Promise.all([native, node].map(file => model(ExcelJS, file)));
  const differences = [...new Set([...a.keys(), ...b.keys()])].filter(k => a.get(k) !== b.get(k) && !OTHER.test(k));
  return { count: b.size, differences: differences.map(k => `${k}: native ${a.get(k)}, Node.js ${b.get(k)}`) };
}
