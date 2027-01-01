// A route that reads the workbook that a form sends.
import express from "express";
import multer from "multer";
import ExcelJS from "exceljs";
interface Item { name: string; qty: double }
const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50_000 } });
app.post("/import", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) { res.status(400).json({ error: "no file" }); return; }
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(file.buffer as unknown as ExcelJS.Buffer);
  } catch (e) {
    res.status(400).json({ error: "not a workbook" });
    return;
  }
  const sheet = book.getWorksheet(1);
  if (!sheet) { res.status(400).json({ error: "no sheet" }); return; }
  let items: Item[] = [];
  sheet.eachRow((row, n) => {
    if (n > 1) items.push({ name: row.getCell(1).text, qty: Number(row.getCell(3).value ?? 0) });
  });
  res.json({ sheet: sheet.name, items });
});
const port = Number(process.env.PORT ?? "3999");
app.listen(port, () => console.log("ready"));
