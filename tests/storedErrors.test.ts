// Errors thrown in the functions kept in fields, lists and maps (src/codegen/storedErrors.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileFolder } from "../src/folders.js";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const LISTS = `function check(n: int): int { if (n < 0) throw new Error("negative"); return n; }
function k(): int { let l: ((n: int) => int)[] = []; l.push(n => check(n)); l.push(check); l.push(n => n + 1); return l[0](1); }
`;
const caught = "try { console.log(k()); } catch { console.log(0); }";

describe("errors of stored functions: the generated code", () => {
  it("does not change when no try can catch them", () => {
    const code = rust(LISTS + "console.log(k());");
    expect(code).toContain("let mut l: Vec<Box<dyn Fn(i32) -> i32>> = vec![];");
    expect(code).toContain("l.push(Box::new(check));");
    expect(code).not.toContain("RustTsError");
  });

  it("gives one type to all the functions of a list", () => {
    const code = rust(LISTS + caught);
    expect(code).toContain("let mut l: Vec<Box<dyn Fn(i32) -> Result<i32, crate::RustTsError>>> = vec![];");
    expect(code).toContain("l.push(Box::new(check));");
    expect(code).toContain("Ok(n + 1)");
    expect(code).toContain("Ok(l[0](1)?)");
  });

  it("does not change the functions of another type", () => {
    const code = rust(LISTS + "const names: ((s: string) => string)[] = [s => s];\nconsole.log(names[0](\"a\"));\n" + caught);
    expect(code).toContain("Vec<Box<dyn Fn(&str) -> String>>");
  });

  it("does not change functions that cannot throw", () => {
    const code = rust(LISTS.replace("n => check(n)", "n => n").replace("l.push(check); ", "") + "try { console.log(k(), check(1)); } catch { console.log(0); }");
    expect(code).toContain("Vec<Box<dyn Fn(i32) -> i32>>");
  });
});

describe("errors of functions stored by a module used by several programs", () => {
  it("writes the same Rust for the program that throws and for the other", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-shared-stored-"));
    try {
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app", "lib.ts"), "export class Bus { hs: ((n: int) => void)[] = []; on(h: (n: int) => void): void { this.hs.push(h); } emit(n: int): int { for (const h of this.hs) h(n); return n; } }");
      writeFileSync(join(dir, "app", "one.ts"), `import { Bus } from "./lib";\nlet b = new Bus();\nb.on(n => { if (n > 1) throw new Error("over"); });\ntry { console.log(b.emit(2)); } catch (e) { console.log(String(e)); }`);
      writeFileSync(join(dir, "app", "two.ts"), `import { Bus } from "./lib";\nlet b = new Bus();\nb.on(n => { console.log(n); });\nconsole.log(b.emit(2));`);
      compileFolder({ command: "emit", input: join(dir, "app"), output: join(dir, "out"), native: false, dev: true, programArgs: [] } as Parameters<typeof compileFolder>[0], undefined as never);
      expect(readFileSync(join(dir, "out", "lib.rs"), "utf8")).toContain("hs: Vec<Box<dyn Fn(i32) -> Result<(), crate::RustTsError>>>");
      expect(readFileSync(join(dir, "out", "two.rs"), "utf8")).toContain("-> Result<(), crate::RustTsError> {");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("errors of stored functions: refused programs", () => {
  const arrow = "an error thrown in an arrow function kept in a variable cannot be caught yet";
  it.each([
    ["an async function", "async function wait(n: int): Promise<int> { return check(n); }\nexport async function main(): Promise<void> { let l: ((n: int) => Promise<int>)[] = []; l.push(async n => await wait(n)); try { console.log(await l[0](-1)); } catch { console.log(0); } }", arrow],
    ["a function chosen by a condition", "function pick(): int { const g = check(1) > 0 ? ((n: int): int => check(n)) : ((n: int): int => n); return g(-1); }\ntry { console.log(pick()); } catch { console.log(0); }", arrow],
    ["called by sort", "function low(): int { const l: ((a: int, b: int) => int)[] = [(a, b) => check(a) - b]; let xs = [2, 1]; xs.sort((a, b) => l[0](a, b)); return xs[0]; }\ntry { console.log(low()); } catch { console.log(0); }", "an error thrown in a callback cannot be caught yet"],
  ])("%s", (_, source, message) => {
    expect(() => rust(LISTS + source)).toThrow(message);
  });
});

const LIB = `export interface Row { id: int; name: string; }
export class Events { hs: ((r: Row) => void)[] = []; on(h: (r: Row) => void): void { this.hs.push(h); } emit(r: Row): int { for (const h of this.hs) h(r); return this.hs.length; } }
export function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
export function through(n: int): int { const steps: ((n: int) => int)[] = [n => check(n), n => n + 1]; let t = n; for (const s of steps) t = s(t); return t; }
`;

const PROGRAMS: Record<string, string> = {
  places: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
function plus(n: int): int { return n + 1; }
function make(k: int): (n: int) => int { return n => check(n + k); }
function apply(n: int, f: (n: int) => int): int { return f(n); }
interface Rule { name: string; test: (n: int) => int; }
interface User { id: int; name: string; }
class Button { onClick: (n: int) => int; constructor(f: (n: int) => int) { this.onClick = f; } click(n: int): int { return this.onClick(n) + 1; } }
class Bus {
  hs: ((s: string) => void)[] = [];
  byName: Map<string, (u: User) => string> = new Map();
  on(h: (s: string) => void): void { this.hs.push(h); }
  emit(s: string): int { for (const h of this.hs) h(s); return this.hs.length; }
  name(k: string, f: (u: User) => string): void { this.byName.set(k, f); }
  show(k: string, u: User): string { const f = this.byName.get(k); if (f) return f(u); return "none"; }
}
class Start { f: (n: int) => int = n => check(n - 1); g: (n: int) => int = n => { if (n > 5) throw new RangeError("start " + n); return n; }; }
function list(k: int): int { let l: ((n: int) => int)[] = []; l.push(n => check(n + k)); l.push(check); l.push(plus); l.push(make(k)); return l[0](1) + l[1](k) + l[2](1) + l[3](2); }
function literal(k: int): int { const l: ((n: int) => int)[] = [n => check(n), check, plus, make(1)]; let t = 0; for (const f of l) t += f(k); return t; }
function first(k: int): int { const l: ((n: int) => int)[] = [n => check(n)]; const f = l[0]; return f(k) + l.map(f => f(k)).length; }
function mapped(k: int): int { let m = new Map<string, (n: int) => int>(); m.set("a", n => check(n)); m.set("b", check); return m.get("a")!(k) + (m.get("b")!(k)); }
function rules(k: int): string { const rs: Rule[] = [{ name: "a", test: check }, { name: "b", test: n => { if (n > 6) throw new TypeError("b " + n); return n; } }]; let out = ""; for (const r of rs) out += r.name + r.test(k); return out + rs.filter(r => r.test(k) > 1).length; }
function kept(k: int): int { let l: ((n: int) => int)[] = []; const g = (n: int): int => check(n + k); const a = g(3); l.push(g); return a + l[0](1); }
function renamed(f: (n: int) => int, n: int): int { const g = f; return g(n); }
function given(k: int): int { const b = new Button(n => check(n)); return apply(k, x => b.onClick(x)); }
function own(k: int): int { let l: ((n: int) => int)[] = []; l.push(n => { let r = 0; try { r = check(n); } catch (e) { r = -9; } return r; }); return l[0](k); }
for (const k of [1, 7, -4]) {
  try { console.log(list(k)); } catch (e) { console.log(String(e)); }
  try { console.log(literal(k)); } catch (e) { console.log(String(e)); }
  try { console.log(first(k)); } catch (e) { console.log(String(e)); }
  try { console.log(mapped(k)); } catch (e) { console.log(String(e)); }
  try { console.log(rules(k)); } catch (e) { console.log(String(e)); }
  try { console.log(kept(k)); } catch (e) { console.log(String(e)); }
  try { console.log(renamed(n => check(n), k), renamed(check, k)); } catch (e) { console.log(String(e)); }
  try { console.log(given(k)); } catch (e) { console.log(String(e)); }
  console.log(own(k));
  try { const b = new Button(check); console.log(b.click(k)); console.log(b.onClick(k)); } catch (e) { console.log(String(e)); }
  try { let b = new Button(plus); b.onClick = n => check(n) + 5; console.log(b.click(k)); } catch (e) { console.log(String(e)); }
  try { const s = new Start(); console.log(s.f(k)); console.log(s.g(k)); } catch (e) { console.log(String(e)); }
  try {
    let bus = new Bus();
    bus.on(s => { console.log("got", s); });
    bus.on(s => { check(s.length + k); });
    console.log(bus.emit("ab"));
    bus.name("x", u => { if (u.id < 0) throw new Error("id " + u.id); return u.name; });
    console.log(bus.show("x", { id: k, name: "ann" }), bus.show("y", { id: 1, name: "b" }));
  } catch (e) { console.log(String(e)); }
}
const top: ((n: int) => int)[] = [n => check(n)];
console.log(top[0](4), new Button(plus).click(2));
`,
  generic: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
class Cell<T> { v: T; hs: ((x: T) => void)[] = []; constructor(v: T) { this.v = v; } watch(h: (x: T) => void): void { this.hs.push(h); } set(x: T): void { for (const h of this.hs) h(x); this.v = x; } }
class Pipe<A> { steps: ((x: A) => A)[] = []; add(f: (x: A) => A): void { this.steps.push(f); } size(): int { return this.steps.length; } }
function run(k: int): int { let c = new Cell<int>(1); c.watch(x => { check(x); }); c.set(k); return c.v; }
function text(s: string): string { let c = new Cell<string>("a"); c.watch(x => { if (x === "bad") throw new TypeError("bad"); }); c.set(s); return c.v; }
for (const k of [3, -3]) { try { console.log(run(k)); } catch (e) { console.log(String(e)); } }
for (const s of ["ok", "bad"]) { try { console.log(text(s)); } catch (e) { console.log(String(e)); } }
let p = new Pipe<int>(); p.add(x => x + 1); console.log(p.size());
`,
  mixed: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
class B { f: (n: int) => int; g?: (n: int) => int; constructor(f: (n: int) => int, g?: (n: int) => int) { this.f = f; this.g = g; } go(n: int): int { return this.g?.(n) ?? 0; } }
function ap(n: int, f: (n: int) => int): int { return f(n); }
function counter(): (() => int)[] { let t = 0; const l: (() => int)[] = [() => { t += 1; if (t > 2) throw new RangeError("end " + t); return t; }]; return l; }
for (const n of [2, -2]) {
  try { const b = new B(check, x => check(x + 1)); console.log(ap(n + 2, b.f)); console.log(b.go(n)); console.log(ap(n, b.f)); } catch (e) { console.log(String(e)); }
  try { const b = new B(check); console.log(b.go(n)); } catch (e) { console.log(String(e)); }
  try { const l: ((n: int) => int)[] = [x => check(x)]; console.log(ap(n, l[0])); } catch (e) { console.log(String(e)); }
}
try { const c = counter(); console.log(c[0](), c[0]()); console.log(c[0]()); } catch (e) { console.log(String(e)); }
`,
  modules: `import { check, Events, through, type Row } from "./lib.ts";
for (const id of [1, -1]) {
  try { const row: Row = { id, name: "n" + id }; let e = new Events(); e.on(r => { console.log("row", r.name); }); e.on(r => { check(r.id); }); console.log(e.emit(row)); } catch (e) { console.log(String(e)); }
  try { console.log(through(id)); } catch (e) { console.log(String(e)); }
}
`,
};

describe.skipIf(!hasRustc())("errors of stored functions: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-stored-errors-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const main = name === "example" ? "examples/storedErrors.ts" : join(own, "main.ts");
    if (name !== "example") writeFileSync(main, PROGRAMS[name]!);
    if (name === "modules") writeFileSync(join(own, "lib.ts"), LIB);
    const launcher = name === "async" ? ["examples/async/run.mjs"] : [];
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...launcher, main]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", main, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(20);
  }, 240_000);
});
