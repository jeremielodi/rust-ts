import puppeteer, { type Browser } from "puppeteer";

class PdfService {
  private browser: Browser | undefined = undefined;

  async ready(): Promise<Browser> {
    if (this.browser && this.browser.connected) {
      return this.browser;
    }
    const started = await puppeteer.launch();
    this.browser = started;
    return started;
  }

  async pdf(html: string): Promise<Uint8Array> {
    const browser = await this.ready();
    const page = await browser.newPage();
    await page.setContent(html);
    const file = await page.pdf({ format: "A4" });
    await page.close();
    return file;
  }
}

async function safely(html: string, executablePath: string): Promise<int> {
  let browser: Browser | undefined;
  try {
    browser = await puppeteer.launch({ executablePath });
    const page = await browser.newPage();
    await page.setContent(html);
    return 1;
  } catch (e) {
    console.log((e as Error).message);
    return 0;
  } finally {
    await browser?.close();
  }
}

async function count(browser: Browser, n: int): Promise<int> {
  const page = await browser.newPage();
  await page.setContent(`<h1>Page ${n}</h1>`);
  const file = await page.pdf({ format: "a5" });
  await page.close();
  return file.length;
}

async function main(): Promise<void> {
  let service = new PdfService();
  const first = await service.pdf("<p>one</p>");
  const second = await service.pdf("<p>two</p>");
  console.log(first.length > 0, second.length > 0);
  const browser = await service.ready();
  const [a, b] = await Promise.all([count(browser, 1), count(browser, 2)]);
  console.log(a > 0, b > 0);
  const sizes = await Promise.all([1, 2, 3, 4].map(async n => await count(browser, n)));
  console.log(sizes.length, await safely("<p>x</p>", "nowhere/chrome"));
  // The program is killed here, or the forgotten browser stops with it.
  if (process.argv.length > 2) {
    console.log("waiting");
    await new Promise(resolve => setTimeout(resolve, 60000));
  }
}
