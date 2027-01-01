import puppeteer, { type Browser, type Page, type PDFOptions } from "puppeteer";

const html = `<!DOCTYPE html><html><head><title>Invoice 42</title><style>
h1 { color: #1f4e78; } .next { page-break-before: always; } th { background: #ddd; }
</style></head><body><h1>Invoice 42 — été</h1><table><tr><th>Item</th><th>Price</th></tr><tr><td>Pen</td><td>12.50</td></tr></table>
<p class="next">Second page</p><iframe srcdoc="<p>inner</p>"></iframe></body></html>`;

async function pdfOf(browser: Browser, text: string, options: PDFOptions): Promise<Uint8Array> {
  const page = await browser.newPage();
  try {
    await page.setContent(text, { waitUntil: "load" });
    return await page.pdf(options);
  } finally {
    await page.close();
  }
}

async function look(page: Page): Promise<void> {
  console.log(page.url(), await page.title());
  const text = await page.content();
  console.log(text.length, text.slice(0, 40));
}

async function main(): Promise<void> {
  const browser = await puppeteer.launch({ headless: true, args: ["--disable-gpu"] });
  console.log(browser.connected);
  const file = await pdfOf(browser, html, { format: "A4", printBackground: true, margin: { top: "2cm", bottom: "20mm", left: 40, right: "0.5in" },
    displayHeaderFooter: true, headerTemplate: "<span style='font-size:10px'>Header</span>", footerTemplate: "<span class='pageNumber' style='font-size:10px'></span>" });
  console.log(file.length > 1000);
  const page = await browser.newPage();
  await page.setContent(html);
  await look(page);
  await page.setViewport({ width: 400, height: 300 });
  await page.emulateMediaType("screen");
  await page.pdf({ path: "one.pdf", width: "10cm", height: 300, landscape: true, scale: 0.8, pageRanges: "1" });
  const picture = await page.screenshot({ path: "one.png", fullPage: true });
  console.log(picture.length > 100);
  await page.goto("data:text/html,<title>Data</title>hello", { waitUntil: ["load", "networkidle2"] });
  await look(page);
  try {
    await page.goto("http://127.0.0.1:1/");
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
  try {
    await page.goto("nothing");
  } catch (e) {
    console.log((e as Error).message);
  }
  try {
    await page.pdf({ format: "A4", path: "no/where.pdf" });
  } catch (e) {
    console.log((e as Error).message.startsWith("ENOENT: no such file or directory, open"));
  }
  try {
    await page.pdf({ width: "abc" });
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
  try {
    await page.pdf({ format: "A4", pageRanges: "9" });
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
  try {
    await page.screenshot({ quality: 50 });
  } catch (e) {
    console.log((e as Error).message);
  }
  try {
    await page.setContent("<img src='http://10.255.255.1/x.png'>", { timeout: 400 });
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
  await page.close();
  console.log(page.isClosed());
  try {
    await page.title();
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
  await browser.close();
  console.log(browser.connected);
  try {
    await browser.newPage();
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
  try {
    await puppeteer.launch({ executablePath: "nowhere/chrome" });
  } catch (e) {
    console.log((e as Error).message);
  }
}
