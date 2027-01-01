// await book.xlsx.write(res): a workbook of exceljs in the reply of a route (src/codegen/excel.ts).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, ".."), run = promisify(execFile);
const route = (line: string) => `import express from "express";
import ExcelJS from "exceljs";
const app = express();
app.get("/", async (req, res) => {
  const book = new ExcelJS.Workbook();
  ${line}
});
app.listen(3000);`;

describe("book.xlsx.write", () => {
  it("ends the reply with the file", () => {
    expect(rust(route("await book.xlsx.write(res);"))).toContain("res.end(&book.write_buffer());");
  });

  it.each([
    ["a write that is not awaited", "book.xlsx.write(res);", "the response can only be used to send a reply"],
    ["the value of a write", "const done = await book.xlsx.write(res);", "the response can only be used to send a reply"],
    ["another stream", "await book.xlsx.write(process.stdout);", "book.xlsx.write is not supported yet"],
  ])("refuses %s", (_, line, message) => {
    expect(compileError(route(line)).message).toBe(message);
  });
});

describe.skipIf(!hasRustc())("book.xlsx.write, native and Node.js", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-excel-write-")), exe = join(dir, process.platform === "win32" ? "app.exe" : "app");
  const servers: ChildProcess[] = [], errors = ["", ""];
  let ports: number[] = [];

  const freePort = () => new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject).listen(0, () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
  const start = (command: string, args: string[], port: number, at: number) => new Promise<void>((resolve, reject) => {
    const server = spawn(command, args, { cwd: dir, env: { ...process.env, PORT: String(port) } });
    servers.push(server);
    server.stderr.on("data", data => errors[at] += data);
    server.stdout.on("data", data => { if (String(data).includes("ready")) resolve(); });
    server.once("error", reject).once("exit", code => reject(new Error(`the server ended with ${code}: ${errors[at]}`)));
  });

  beforeAll(async () => {
    copyFileSync(join(root, "tests/fixtures/excelWrite/app.ts"), join(dir, "app.ts"));
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    symlinkSync(join(root, "node_modules"), join(dir, "node_modules"), "junction");
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "app.ts"), "--dev", "-o", exe], { cwd: root });
    expect(build.stderr).not.toMatch(/warning/);
    ports = [await freePort(), await freePort()];
    const loader = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href;
    await Promise.all([start(exe, [], ports[0]!, 0), start(process.execPath, ["--import", loader, "app.ts"], ports[1]!, 1)]);
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(server => server.exitCode !== null ? undefined : new Promise(resolve => { server.once("exit", resolve); server.kill(); })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it.each(["/sales.xlsx", "/plain", "/checked/Mine"])("sends the workbook of Node.js for %s", async path => {
    const answers = await Promise.all(ports.map(async port => {
      const reply = await fetch(`http://127.0.0.1:${port}${path}`);
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(await reply.arrayBuffer());
      const [sheet] = book.worksheets;
      return [reply.status, reply.headers.get("content-type"), reply.headers.get("content-disposition"), sheet!.name, sheet!.getRow(1).values];
    }));
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]![4]).toEqual([undefined, "Tea", 2.5]);
  }, 60000);

  it("prints no error for the second end", () => expect(errors).toEqual(["", ""]));
});
