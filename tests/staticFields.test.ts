// static next: int = 1 (src/codegen/staticFields.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

describe("static fields: the generated code", () => {
  it("makes a constant of a value that does not change", () => {
    const code = rust('class C { static readonly MAX = 3; static names: string[] = ["a"]; }\nconsole.log(C.MAX, C.names.length);');
    expect(code).toContain("const C_MAX: i32 = 3;");
    expect(code).toContain("static C_NAMES: LazyLock<Vec<String>>");
  });

  it("makes an atomic of a number that changes", () => {
    const code = rust("class C { static n = 0; static r = 0.5; readonly id: int; constructor() { this.id = C.n++; } }\nC.r += 1.0; C.n *= 2; console.log(new C().id, C.n);");
    expect(code).toContain("static C_N: AtomicI32 = AtomicI32::new(0);");
    expect(code).toContain("static C_R: AtomicU64 = AtomicU64::new(0.5_f64.to_bits());");
    expect(code).toContain("Self { id: C_N.fetch_add(1, Ordering::Relaxed) }");
    expect(code).toContain("C_N.store(C_N.load(Ordering::Relaxed) * 2, Ordering::Relaxed);");
  });

  it.each([
    ["a text that changes", 'class C { static s = "a"; }\nC.s = "b"; console.log(C.s);', "the static field `C.s` cannot change yet: only a number or a boolean can"],
    ["a readonly field that changes", "class C { static readonly n = 1; }\nC.n = 2;", "`C.n` is readonly"],
    ["a field without a value", "class C { static n: int; }\nconsole.log(1);", "initialize the static field `n`"],
    ["a counter that starts with a call", "function f(): int { return 1; }\nclass C { static n: int = f(); }\nC.n++;", "the static field `n` changes: it starts with a number or a boolean written in place"],
    ["a private field read outside", "class C { private static n = 1; }\nconsole.log(C.n);", "access to a private member: C.n"],
    ["a field declared twice", "class C { static n = 1; static n = 2; }\nconsole.log(C.n);", "identifier already declared: `n`"],
    ["a static block", "class C { static n = 1; static { C.n = 2; } }\nconsole.log(C.n);", "TypeScript syntax not supported by rust-ts"],
  ])("refuses %s", (_, code, message) => {
    expect(() => compile(code)).toThrow(message);
  });
});

const ALL = `class Counter {
  // The next identifier.
  private static next: int = 1;
  static made = 0;
  static ratio: double = 1.5;
  static big: long = 5;
  static open = false;
  readonly id: int;
  constructor() { this.id = Counter.next++; Counter.made += 1; }
  static reset(): void { Counter.next = 1; this.made = 0; this.log("reset"); }
  static log(m: string): void { console.log(m, this.made, Counter.next); }
  static peek(): int { return this.next; }
}
const a = new Counter(), b = new Counter(); console.log(a.id, b.id, Counter.made, Counter.peek());
Counter.made *= 10; Counter.made -= 3; console.log(Counter.made, Counter.made + 1, \`\${Counter.made}\`);
Counter.ratio += 0.25; Counter.ratio *= 2.0; console.log(Counter.ratio, Counter.ratio > 3.0); Counter.ratio++; console.log(Counter.ratio);
Counter.big += 3; Counter.big = Counter.big * 2; console.log(Counter.big);
Counter.open = true; if (Counter.open) console.log("open"); Counter.open = !Counter.open; console.log(Counter.open);
Counter.reset(); console.log(new Counter().id); const up = ++Counter.made; const old = Counter.made--; console.log(up, old, Counter.made); const r0 = Counter.ratio++; const r1 = --Counter.ratio; console.log(r0, r1);
const xs = [1, 2, 3]; for (const x of xs) Counter.made += x; xs.forEach(x => { Counter.made += x; }); console.log(Counter.made);
let t = 5; Counter.made = t; Counter.made += t * 2; console.log(Counter.made, Math.max(Counter.made, 3));

class Config {
  static readonly MAX = 10;
  static readonly MIN: int = -2;
  static readonly NAME = "app";
  static readonly RATE: double = 0.5;
  static readonly DAY = 24 * 3600;
  /** The colors. */
  static readonly COLORS: string[] = ["red", "green"];
  static readonly limits: Map<string, int> = new Map<string, int>([["a", 1], ["b", 2]]);
  static readonly DOUBLE = Config.MAX * 2;
  static label = "label-" + Config.NAME;
  private static readonly SECRET = "s";
  private static readonly UNUSED = 4;
  static has(c: string): boolean { return this.COLORS.includes(c); }
  static secret(): string { return Config.SECRET + this.NAME; }
  over(n: int): boolean { return n > Config.MAX; }
}
console.log(Config.MAX, Config.MIN, Config.NAME, Config.RATE, Config.DAY, Config.DOUBLE, Config.label, Config.secret());
console.log(Config.COLORS.length, Config.COLORS[1], Config.COLORS.join("/"), Config.has("red"), Config.limits.get("b") ?? 0, new Config().over(11));
for (const c of Config.COLORS) console.log(c.toUpperCase());
function show(list: string[], n: string): string { return list.length + n; } console.log(show(Config.COLORS, Config.NAME));
const copy = Config.NAME; const configColors = Config.COLORS; console.log(copy + configColors.length);
class Point { static readonly ORIGIN = new Point(0, 0); constructor(readonly x: int, readonly y: int) {} far(): boolean { return this.x > Point.ORIGIN.x; } } console.log(Point.ORIGIN.y, new Point(1, 2).far());
`;
const CONFIG = `export class Config { static readonly MAX = 10; static readonly COLORS: string[] = ["red", "green"]; static readonly NEVER = 1; static hits = 0; private static readonly KEY = "k"; static hit(): void { Config.hits++; } static key(): string { return Config.KEY; } }
`;
const OTHER = `import { Config } from "./config.js";
export function touch(): int { Config.hit(); Config.hits += 2; return Config.hits + Config.MAX + Config.COLORS.length; }
`;
const MAIN = `import { Config } from "./config.js";
import { touch } from "./other.js";
console.log(touch(), Config.hits, Config.MAX, Config.COLORS.join(), Config.key());
const configColors = Config.COLORS.length; console.log(configColors); function f(): int { return Config.MAX + Config.hits; } console.log(f(), touch());
`;

describe.skipIf(!hasRustc())("static fields: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-statics-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const node = async (file: string) => (await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file])).stdout.replace(/\r/g, "");

  it.each([["example", ""], ["all", ALL]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/staticFields.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const expected = await node(file);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(expected.split("\n"));
  }, 300_000);

  it("a program with a main function", () => {
    const native = compileAndRun('class Seq { static n = 0; static readonly T = "t"; static readonly unread = 2; static next(): int { return ++Seq.n; } }\nfunction main(): void { Seq.n = Seq.next() + Seq.next(); console.log(Seq.n, Seq.T); }');
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.trim()).toBe("3 t");
  }, 300_000);

  it("a class that several modules use", async () => {
    const folder = join(dir, "modules");
    mkdirSync(folder);
    for (const [name, source] of [["config", CONFIG], ["other", OTHER], ["main", MAIN]] as const) writeFileSync(join(folder, name + ".ts"), source);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", join(folder, "main.ts")]);
    expect(native.stdout.replace(/\r/g, "")).toBe(await node(join(folder, "main.ts")));
    expect(native.stderr).not.toContain("warning");
  }, 300_000);

  it("refuses a constant that another module changes", async () => {
    const folder = join(dir, "changed");
    mkdirSync(folder);
    writeFileSync(join(folder, "c.ts"), "export class C { static n = 1; }\n");
    writeFileSync(join(folder, "main.ts"), 'import { C } from "./c.js";\nC.n = 2; console.log(C.n);\n');
    await expect(run(process.execPath, ["--import", "tsx", "src/index.ts", "run", join(folder, "main.ts")])).rejects.toThrow("`C.n` only changes in another module");
  }, 300_000);
});
