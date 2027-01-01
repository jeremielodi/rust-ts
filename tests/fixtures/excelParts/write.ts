// The notes, the images and the protection of a sheet. argv[2]: the file to write.
import ExcelJS from "exceljs";
import { readFileSync, writeFileSync } from "node:fs";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHxcCAr7cIHIAAAAASUVORK5CYII=";

interface Line { name: string; price: double; remark?: string }

function annotate(cell: ExcelJS.Cell, text: string): void {
  cell.note = text;
}

async function main(): Promise<void> {
  const book = new ExcelJS.Workbook();
  book.created = new Date(0);
  book.modified = new Date(0);
  const sheet = book.addWorksheet("Parts");
  sheet.getColumn(2).width = 20;
  sheet.getRow(1).height = 40;
  const lines: Line[] = [{ name: "Pen", price: 1.5, remark: "Out of stock" }, { name: "Paper", price: 4.25 }];
  for (const line of lines) {
    const row = sheet.addRow([line.name, line.price]);
    if (line.remark !== undefined) annotate(row.getCell(1), line.remark);
  }
  sheet.getCell("B2").note = {
    texts: [{ text: "Price: ", font: { bold: true, size: 12, color: { argb: "FFFF6600" } } }, { text: "without tax" }],
    margins: { insetmode: "custom", inset: [0.25, 0.25, 0.35, 0.35] },
    protection: { locked: "True", lockText: "False" },
    editAs: "twoCells",
  };
  sheet.getCell("D9").note = { texts: [{ text: "one" }], editAs: "oneCells" };
  const copied = sheet.getCell("B2").note;
  sheet.getCell("C1").note = `n° ${lines.length}`;
  console.log(typeof copied === "string", typeof sheet.getCell("C1").note === "string", sheet.getCell("A2").note === undefined);
  const note = sheet.getCell("A1").note;
  if (typeof note === "string") console.log(note.toUpperCase());

  writeFileSync(process.argv[2] + ".png", Buffer.from(PIXEL, "base64"));
  writeFileSync(process.argv[2] + ".gif", Buffer.from("R0lGODlhAQABAIAAAP8AAP///yH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==", "base64"));
  const logo = book.addImage({ filename: process.argv[2] + ".png", extension: "png" });
  const again = book.addImage({ buffer: readFileSync(process.argv[2] + ".gif") as any, extension: "gif" });
  const text = book.addImage({ base64: "data:image/png;base64," + PIXEL, extension: "png" });
  console.log(logo, again, text);
  sheet.addImage(logo, "B5:D9");
  sheet.addImage(logo, { tl: { col: 1.5, row: 2.25 }, ext: { width: 120, height: 60.5 }, hyperlinks: { hyperlink: "https://example.org/?a=1&b=2", tooltip: "Site" } });
  sheet.addImage(again, { tl: { col: 4.1, row: 11 } as ExcelJS.Anchor, br: { col: 6.75, row: 14.5 } as ExcelJS.Anchor, editAs: "absolute" });
  const second = book.addWorksheet("Second");
  second.addBackgroundImage(text);
  second.addImage(text, { tl: { col: 0, row: 0 }, ext: { width: 32, height: 32 } });
  second.addRow(["x"]).getCell(1).note = "second";
  console.log(sheet.rowCount, second.rowCount);
  await second.protect("", { selectLockedCells: false, formatCells: true, objects: false, sort: true });
  const third = book.addWorksheet("Third");
  third.addRow([1]);
  await third.protect("secret", { spinCount: 10 });
  third.unprotect();
  try {
    third.addImage(7, "A1:B2");
  } catch {
    console.log("no image 7");
  }
  try {
    book.addImage({ filename: "missing.png", extension: "png" });
  } catch (e) {
    console.log(e instanceof Error && e.message.startsWith("ENOENT: no such file or directory, open "));
  }
  await book.xlsx.writeFile(process.argv[2]);
}
