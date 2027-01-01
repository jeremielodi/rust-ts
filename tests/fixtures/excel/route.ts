// A download made by an Express route.
import express, { Request, Response } from "express";
import ExcelJS from "exceljs";

interface Sale { region: string; amount: double; day: Date }

const sales: Sale[] = [
  { region: "North", amount: 120.5, day: new Date("2026-03-01T00:00:00Z") },
  { region: "South", amount: 80, day: new Date("2026-03-02T00:00:00Z") },
];

/** The workbook of the sales. */
async function report(list: Sale[], title: string): Promise<ExcelJS.Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(title);
  sheet.columns = [
    { header: "Region", key: "region", width: 20 },
    { header: "Amount", key: "amount", width: 12, style: { numFmt: "#,##0.00" } },
    { header: "Day", key: "day" },
  ];
  for (const sale of list) sheet.addRow(sale);
  sheet.getRow(1).font = { bold: true };
  return await book.xlsx.writeBuffer();
}

const app = express();

app.get("/sales.xlsx", async (req: Request, res: Response) => {
  const file = await report(sales, "Sales");
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", 'attachment; filename="sales.xlsx"');
  res.send(file);
});

app.get("/bad", async (req: Request, res: Response) => {
  try {
    const file = await report(sales, "a/b");
    res.send(file);
  } catch (error) {
    const message = error instanceof Error ? error.message : "?";
    res.status(400).json({ message });
  }
});

const port = Number(process.env.PORT);
app.listen(port, () => console.log("ready"));
