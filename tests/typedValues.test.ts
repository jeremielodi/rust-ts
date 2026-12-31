// `value as T` for JSON, an object and an array (src/codegen/typedValues.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `interface P { n: int; s?: string }\nclass C { n: int = 1; }\n${code}\nconsole.log(1);\n`;

describe("typed values: the generated code", () => {
  it.each([
    ['const p = JSON.parse("{}") as P; console.log(p.n);', "from_str::<P>("],
    ["const p = { n: 1 } as P; console.log(p.n);", "P { n: 1, s: None }"],
    ["const xs = [] as int[]; console.log(xs.length);", "Vec::<i32>::new()"],
  ])("%s", (code, expected) => {
    expect(rust(using(code))).toContain(expected);
  });

  it.each([
    ["const p = {} as P; console.log(p.n);", "missing required field: P.n"],
    ['const p = { n: "a" } as P; console.log(p.n);', "mismatched types for P.n"],
    ["const p = { n: 1, z: 2 } as P; console.log(p.n);", "unknown field: P.z"],
    ['const p = JSON.parse("1") as C; console.log(p.n);', "JSON.parse expects primitives, arrays or local data interfaces"],
    ["const p = [1] as string[]; console.log(p.length);", "mismatched types for `as`"],
    ['const p = "a" as P; console.log(p.n);', "as requires two numeric types"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const VALUES = String.raw`
interface Address { city: string; zip?: string }
interface User { id: int; name: string; address?: Address; tags: string[] }
type Shape = { kind: "dot"; x: int } | { kind: "box"; w: int };
function parse(text: string): User { return JSON.parse(text) as User; }
function show(u: User): string { return u.id + " " + u.name + " " + (u.address?.city ?? "-") + " " + u.tags.join("+"); }
const text = '{"id":3,"name":"Ann","tags":["a","b"],"address":{"city":"Goma"}}';
const a = JSON.parse(text) as User;
console.log(show(a), show(parse(text)), show(JSON.parse(text) as User));
console.log((JSON.parse(text) as User).name, (JSON.parse("[1,2,3]") as int[]).length);
const name = "Bob";
const b = { id: 4, name, tags: [] } as User;
console.log(show(b), name);
let list = [] as User[];
list.push(b); list.push({ ...a, id: 9 } as User);
console.log(list.length, list.map(show).join("|"));
const none = [] as int[];
console.log(none.length);
const many = ["1", "2"].map(n => ({ id: Number(n) as int, name: "u" + n, tags: [n] } as User));
console.log(many.map(u => show(u)).join());
try { const bad = JSON.parse("{") as User; console.log(bad.id); } catch (e) { console.log((e as Error).name); }
const maybe: User | undefined = JSON.parse(text) as User;
console.log(maybe?.name ?? "?");
const s = { kind: "box", w: 3 } as Shape;
if (s.kind === "box") console.log(s.w);
const ks = JSON.parse('{"a":1}') as Record<string, int>;
console.log(ks["a"] ?? 0);
let m = new Map<string, User>(); m.set("k", { id: 1, name: "z", tags: ["q"] } as User); console.log(m.get("k")?.name ?? "");
`;
const FETCHED = `interface User { id: int; name: string }
async function load(url: string): Promise<User> { const r = await fetch(url); return (await r.json()) as User; }
export async function main(): Promise<void> {
  const u = await load("URL");
  console.log(u.id, u.name);
  const r = await fetch("URL");
  const v = await r.json() as User;
  console.log(v.name);
}
`;

describe.skipIf(!hasRustc())("typed values: Node and native", () => {
  let dir = "";
  const server = http.createServer((_, res) => { res.end('{"id":7,"name":"Zoe"}'); });
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "rust-ts-typed-values-"));
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  });
  afterAll(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const native = async (file: string) => {
    const { stdout, stderr } = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", file]);
    expect(stderr).not.toContain("warning");
    return stdout.replace(/\r/g, "");
  };

  it.each([["example", ""], ["values", VALUES]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/typedValues.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    expect(await native(file)).toBe(node.stdout.replace(/\r/g, ""));
  }, 300_000);

  it("the JSON of a response", async () => {
    const file = join(dir, "fetched.ts");
    writeFileSync(file, FETCHED.replaceAll("URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/`));
    expect(await native(file)).toBe("7 Zoe\nZoe\n");
  }, 300_000);
});
