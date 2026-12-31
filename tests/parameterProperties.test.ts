// constructor(private x: T) (src/parameterProperties.ts), readonly T[] and Number.isInteger, compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

describe("parameter properties: the generated code", () => {
  it("writes the same code as declared fields", () => {
    const short = rust("class A { constructor(private n: int, public s: string) {} v(): int { return this.n + this.s.length; } }\nconsole.log(new A(1, \"x\").v());");
    const long = rust("class A { private n: int; public s: string; constructor(n: int, s: string) { this.n = n; this.s = s; } v(): int { return this.n + this.s.length; } }\nconsole.log(new A(1, \"x\").v());");
    expect(short).toBe(long);
  });

  it("tests the fraction of a double", () => {
    expect(rust("const x = 2.5; console.log(Number.isInteger(x));")).toContain("f64::fract(x) == 0.0");
  });

  it.each([
    ["class A { constructor(private n) {} }", "the parameter property `n` needs a type"],
    ["class A { n: int = 1; constructor(private n: int) {} }", "the field `n` is declared twice"],
    ["const n = 1; console.log(Number.isInteger(n));", "an int is always an integer"],
    ['console.log(Number.isInteger("a"));', "isInteger tests a number"],
    ["let k: keyof int[] = 1;", "TSTypeOperator"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(code + "\nconsole.log(1);")).toThrow(message);
  });
});

const ALL = String.raw`
interface Named { name(): string }
abstract class Base { abstract id(): int; twice(): int { return this.id() * 2; } }
class Store {
  // How many reads.
  private reads: int = 0;
  constructor(private path: string, public readonly size: int = 3, protected tags: string[] = []) { this.tags.push("t" + size); }
  read(): string { this.reads++; return this.path + ":" + this.size + ":" + this.tags.join() + ":" + this.reads; }
}
class Item extends Base implements Named { constructor(private n: int, private label?: string) { super(); if (n < 0) throw new Error("negative"); } id(): int { return this.n; } name(): string { return this.label ?? "none"; } }
class Holder<T> { constructor(public value: T, readonly items: readonly T[]) {} count(): int { return this.items.length; } }
class Service { constructor(private readonly store: Store, private f: (n: int) => int) {} run(): string { return this.store.read() + this.f(2); } }
let s = new Store("a"); console.log(s.read(), s.read(), s.size);
console.log(new Store("b", 5, ["x"]).read());
const i = new Item(4, "it"); console.log(i.twice(), i.name(), new Item(1).name());
try { const j = new Item(-1); console.log(j.id()); } catch (e) { console.log((e as Error).message); }
const b = new Holder<string>("v", ["p", "q"]); console.log(b.value, b.count());
let sv = new Service(new Store("z"), n => n + 1); console.log(sv.run());
function total(xs: readonly int[], ys: ReadonlyArray<int>): int { return xs.reduce((a, b) => a + b, 0) + ys.length; }
console.log(total([1, 2], [3]));
for (const x of [1.0, 2.5, NaN, Infinity, -0.0, 1.0e300, Number("7"), Number("x")]) console.log(Number.isInteger(x), !Number.isInteger(x) && x > 0.0);
const q = Number("12"); if (Number.isInteger(q)) console.log("int"); const ok = Number.isInteger(q / 5.0); console.log(ok, [1.5, 2.0].filter(n => Number.isInteger(n)).length, [1.0, 2.0].every(n => Number.isInteger(n)));
`;

describe.skipIf(!hasRustc())("parameter properties: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-parameter-properties-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["all", ALL]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/parameterProperties.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
