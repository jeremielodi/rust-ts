// A workbook written in the response of a route.
import express from "express";
import ExcelJS from "exceljs";

const app = express();

function make(title: string): ExcelJS.Workbook {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(title);
  sheet.addRow(["Tea", 2.5]);
  return book;
}

app.get("/sales.xlsx", async (req, res) => {
  const book = make("Sales");
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", "attachment; filename=sales.xlsx");
  await book.xlsx.write(res);
  res.end();
});

app.get("/plain", async (req, res) => {
  await make("Plain").xlsx.write(res);
});

app.get("/checked/:name", async (req, res) => {
  try {
    const book = make(req.params.name);
    res.status(201);
    await book.xlsx.write(res);
    res.status(200).end();
  } catch (error) {
    res.status(500).json({ error: "no workbook" });
  }
});

const port = Number(process.env.PORT ?? "3000");
app.listen(port, () => console.log("ready"));
