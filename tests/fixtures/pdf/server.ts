import express, { type Request, type Response } from "express";
import puppeteer from "puppeteer";

async function toPdf(html: string): Promise<Buffer> {
  const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "load" });
    const pdf = await page.pdf({ format: "A4", printBackground: true });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}

const app = express();
app.get("/report", async (req: Request, res: Response) => {
  try {
    const file = await toPdf("<h1>Report</h1>");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", 'attachment; filename="report.pdf"');
    res.send(file);
  } catch (error) {
    res.status(500).json({ message: (error as Error).message });
  }
});
app.get("/ping", (req: Request, res: Response) => {
  res.send("pong");
});
app.listen(Number(process.env.PORT), () => {
  console.log("ready");
});
