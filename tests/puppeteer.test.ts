// PDF files and pictures with the API of puppeteer (src/codegen/puppeteer.ts, puppeteerRuntime.ts).
import { execFile, spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const program = (body: string, imports = 'import puppeteer from "puppeteer";') => `${imports}\nasync function main(): Promise<void> {\n${body}\n}`;
const START = 'const browser = await puppeteer.launch();\nconst page = await browser.newPage();\n';

describe("puppeteer", () => {
  it("calls the runtime, and each call waits", () => {
    const code = rust(program(START + 'await page.setContent("<p>x</p>", { waitUntil: "networkidle0" });\nconst file = await page.pdf({ format: "A4" });\nconsole.log(file.length, page.url(), browser.connected);\nawait browser.close();'));
    expect(code).toContain("let browser = crate::rust_ts_launch(&serde_json::Value::Null).await.unwrap_or_else(|error| error.uncaught());");
    expect(code).toContain('page.set_content("<p>x</p>", &serde_json::json!({ "waitUntil": "networkidle0" })).await');
    expect(code).toContain('page.pdf(&serde_json::json!({ "format": "A4" })).await');
    expect(code).toContain("browser.connected()");
  });

  it("gives its errors to a try", () => {
    const code = rust(program('try { const browser = await puppeteer.launch(); await browser.close(); } catch (e) { console.log((e as Error).message); }'));
    expect(code).toMatch(/match crate::rust_ts_launch\(&serde_json::Value::Null\)\.await \{/);
  });

  it.each([
    ["a call that is not awaited", START + "page.pdf();", "pdf must be awaited"],
    ["an unknown option", START + 'await page.pdf({ colour: "red" });', "the option colour of page.pdf is not supported"],
    ["a function for the page", START + "await page.evaluate(() => 1);", "page.evaluate runs a JavaScript function in the page: it cannot be compiled to Rust"],
    ["another method", START + 'await page.click("a");', "`click` of a page is not supported yet"],
    ["another function of the package", "await puppeteer.connect({});", "puppeteer.connect is not supported yet"],
    ["HTML that is not a text", START + "await page.setContent(3);", "mismatched types for the HTML of the page: expected String, found i32"],
    ["a page that is printed", START + "console.log(page);", "a page of puppeteer cannot be printed"],
  ])("refuses %s", (_, body, message) => {
    expect(compileError(program(body)).message).toBe(message);
  });
});

describe("a variable that starts at undefined", () => {
  it("has the value undefined when something can read it", () => {
    expect(rust("function f(n: int): string { let found: string | undefined; if (n > 1) found = \"big\"; return found ?? \"none\"; }")).toContain("let mut found: Option<String> = None;");
    expect(rust("function f(n: int): string | undefined { let found: string | undefined; if (n > 1) { found = \"big\"; } else { found = undefined; } return found; }")).toContain("let found: Option<String>;");
  });

  it("has no first value when a do...while always gives one", () => {
    const loop = (first: string) => rust(`function f(q: int[]): int { let got: int | undefined; do { ${first}got = q.pop(); } while (got !== undefined && got > 2); return got ?? 0; }`);
    expect(loop("")).toContain("let mut got: Option<i32>;");
    expect(loop("if (q.length > 9) break; ")).toContain("let mut got: Option<i32> = None;");
  });

  it("calls a method when there is a value: await browser?.close();", () => {
    const code = rust(program("let browser: Browser | undefined;\ntry { browser = await puppeteer.launch(); } finally { await browser?.close(); }", 'import puppeteer, { type Browser } from "puppeteer";'));
    expect(code).toMatch(/if let Some\(browser\) = &browser \{\s*browser\.close\(\)\.await/);
  });
});

const PLACES = process.platform === "win32"
  ? ["PROGRAMFILES", "ProgramFiles(x86)", "LOCALAPPDATA"].flatMap(name => ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].map(path => join(process.env[name] ?? "", path)))
  : ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome-stable", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
const browser = process.env.PUPPETEER_EXECUTABLE_PATH ?? PLACES.find(path => existsSync(path));

describe.skipIf(!hasRustc() || !browser)("PDF files, native and Node.js, on the same browser", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-pdf-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href;
  const NAMES = ["pages", "service", "server", "example"];

  beforeAll(async () => {
    for (const name of ["pages", "service", "server"]) copyFileSync(join(root, "tests/fixtures/pdf", name + ".ts"), join(dir, name + ".ts"));
    copyFileSync(join(root, "examples/invoicePdf.ts"), join(dir, "example.ts"));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    // rust-ts calls main, Node.js does not.
    for (const name of NAMES) writeFileSync(join(dir, `${name}-node.ts`), readFileSync(join(dir, name + ".ts"), "utf8") + (name === "server" ? "" : "\nawait main();\n"));
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const builds = await Promise.all(NAMES.map(name => run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, name + ".ts"), "--dev", "-o", exe(name)], { cwd: root })));
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
  }, 900000);

  // Windows keeps the folder of a program for a moment after its end, and rmSync does not wait for a folder.
  afterAll(async () => {
    for (let tries = 60; ; tries--) {
      try {
        return rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        if (!tries) throw error;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
  }, 60000);

  /** A folder of its own, which is also the temporary folder. */
  const place = (name: string, native: boolean) => {
    const out = join(dir, `${name}-${native ? "native" : "node"}`);
    mkdirSync(out, { recursive: true });
    return { cwd: out, env: { ...process.env, PUPPETEER_EXECUTABLE_PATH: browser!, TMPDIR: out, TMP: out, TEMP: out } };
  };
  /** The profiles of the browsers that the program did not remove. */
  const profiles = (folder: string) => readdirSync(folder).filter(name => name.startsWith("rust_ts_chrome"));
  const command = (name: string, native: boolean): [string, string[]] => native ? [exe(name), []] : [process.execPath, ["--import", loader, join(dir, `${name}-node.ts`)]];
  const start = (name: string, native: boolean) => {
    const [file, args] = command(name, native), options = place(name, native);
    const result = spawnSync(file, args, { ...options, encoding: "utf8", timeout: 120000 });
    expect(result.status, result.stderr).toBe(0);
    return { out: result.stdout, in: options.cwd };
  };
  /** The dates of the file are those of the run, and Chrome numbers the tags of its documents. */
  const pdf = (path: string) => readFileSync(path, "latin1").replace(/D:\d{14}[^)]*/g, "D").replace(/\(node\d+\)/g, "(node)");

  it("makes the same files, and the same errors", () => {
    const native = start("pages", true), node = start("pages", false);
    expect(native.out).toBe(node.out);
    expect(native.out).toContain("TimeoutError Navigation timeout of 400 ms exceeded");
    expect(pdf(join(native.in, "one.pdf"))).toBe(pdf(join(node.in, "one.pdf")));
    expect(readFileSync(join(native.in, "one.png")).equals(readFileSync(join(node.in, "one.png")))).toBe(true);
    expect(profiles(native.in)).toEqual([]);
  }, 300000);

  it("makes the invoice of the example", () => {
    const native = start("example", true), node = start("example", false);
    expect(native.out).toBe(node.out);
    const file = pdf(join(native.in, "rust-ts-invoice.pdf"));
    expect(file.startsWith("%PDF-")).toBe(true);
    expect(file).toBe(pdf(join(node.in, "rust-ts-invoice.pdf")));
  }, 300000);

  it("keeps a browser in a service, prints pages together, and stops a browser that is not closed", () => {
    const native = start("service", true);
    expect(native.out.replaceAll("\r", "")).toBe("true true\ntrue true\nBrowser was not found at the configured executablePath (nowhere/chrome)\n4 0\n");
    // Forgotten by the program: its profile is removed once the process has ended.
    expect(profiles(native.in)).toEqual([]);
  }, 300000);

  it("answers a route with a PDF, while the others are answered", async () => {
    const port = await new Promise<number>(resolve => {
      const probe = createServer().listen(0, () => { const { port } = probe.address() as AddressInfo; probe.close(() => resolve(port)); });
    });
    const options = place("server", true);
    const server = spawn(exe("server"), [], { ...options, env: { ...options.env, PORT: String(port) } });
    try {
      await new Promise<void>((resolve, reject) => {
        server.stdout.on("data", (text: Buffer) => { if (String(text).includes("ready")) resolve(); });
        server.on("exit", code => reject(new Error(`the server ended: ${code}`)));
      });
      const url = `http://127.0.0.1:${port}`;
      const replies = await Promise.all(["/report", "/report", "/ping"].map(async path => {
        const reply = await fetch(url + path);
        return { type: reply.headers.get("content-type"), file: Buffer.from(await reply.arrayBuffer()), end: Date.now() };
      }));
      for (const reply of replies.slice(0, 2)) {
        expect(reply.type).toBe("application/pdf");
        expect(reply.file.subarray(0, 5).toString()).toBe("%PDF-");
      }
      expect(replies[2]!.file.toString()).toBe("pong");
      expect(replies[2]!.end).toBeLessThanOrEqual(Math.min(replies[0]!.end, replies[1]!.end));
    } finally {
      server.removeAllListeners("exit");
      server.kill();
    }
  }, 120000);
});
