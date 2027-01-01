// Run:  rust-ts run examples/invoicePdf.ts
// Node: PUPPETEER_EXECUTABLE_PATH=<Chrome or Edge> npx tsx examples/invoicePdf.ts
// A PDF file made from an HTML template, with the API of puppeteer. rust-ts uses the Chrome or the Edge of the computer.
import { tmpdir } from "node:os";
import { join } from "node:path";
import Handlebars from "handlebars";
import puppeteer, { type Browser } from "puppeteer";

interface Line {
  label: string;
  quantity: double;
  price: double;
}

interface Invoice {
  number: string;
  customer: string;
  lines: Line[];
  total: string;
}

const page = Handlebars.compile<Invoice>(`<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8">
    <title>Invoice {{number}}</title>
    <style>
      body { font-family: Arial, sans-serif; color: #222; }
      h1 { color: #1f4e78; }
      table { width: 100%; border-collapse: collapse; }
      th { background: #1f4e78; color: white; text-align: left; }
      th, td { padding: 6px; border-bottom: 1px solid #ccc; }
      .total { text-align: right; font-weight: bold; }
    </style>
  </head>
  <body>
    <h1>Invoice {{number}}</h1>
    <p>{{customer}}</p>
    <table>
      <tr><th>Item</th><th>Quantity</th><th>Price</th></tr>
      {{#each lines}}
      <tr><td>{{label}}</td><td>{{quantity}}</td><td>{{price}}</td></tr>
      {{/each}}
    </table>
    <p class="total">Total: {{total}}</p>
  </body>
</html>`);

async function toPdf(browser: Browser, html: string, path: string): Promise<int> {
  const tab = await browser.newPage();
  await tab.setContent(html, { waitUntil: "load" });
  const file = await tab.pdf({
    path,
    format: "A4",
    printBackground: true,
    margin: { top: "20mm", bottom: "20mm", left: "15mm", right: "15mm" },
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate: `<div style="width: 100%; font-size: 8px; text-align: center">
      <span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
  });
  await tab.close();
  return file.length;
}

async function main(): Promise<void> {
  const lines: Line[] = [
    { label: "Notebook", quantity: 4, price: 3.5 },
    { label: "Pen", quantity: 10, price: 1.25 },
  ];
  const total = lines.reduce((sum, l) => sum + l.quantity * l.price, 0);
  const invoice: Invoice = { number: "2027-001", customer: "Ada Lovelace", lines, total: total.toFixed(2) };
  const html = page(invoice);

  const browser = await puppeteer.launch({ headless: true });
  try {
    const path = join(tmpdir(), "rust-ts-invoice.pdf");
    const size = await toPdf(browser, html, path);
    console.log(size > 1000 ? "the invoice is in the temporary folder: rust-ts-invoice.pdf" : "the file is too small");
  } finally {
    await browser.close();
  }
}
