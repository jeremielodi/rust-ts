// Errors thrown in the functions returned by other functions (src/codegen/returnedFunctions.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const MAKE = `function check(n: int): int { if (n < 0) throw new Error("negative"); return n; }
function make(k: int): (n: int) => int { return n => check(n + k); }
`;
const caught = "\ntry { console.log(k()); } catch { console.log(0); }";

describe("errors of returned functions: the generated code", () => {
  it("does not change when no try can catch them", () => {
    const code = rust(MAKE + "const h = make(1);\nconsole.log(h(1));");
    expect(code).toContain("fn make(k: i32) -> impl Fn(i32) -> i32 {");
    expect(code).toContain("move |n: i32| check(n + k)");
    expect(code).not.toContain("RustTsError");
  });

  it("returns the errors that a try can catch", () => {
    const code = rust(MAKE + "function k(): int { const h = make(1); return h(1); }" + caught);
    expect(code).toContain("fn make(k: i32) -> impl Fn(i32) -> Result<i32, crate::RustTsError> {");
    expect(code).toContain("move |n: i32| -> Result<i32, crate::RustTsError> {");
    expect(code).toContain("Ok(h(1)?)");
  });

  it("adapts a function made in place for a parameter without errors", () => {
    const code = rust(MAKE + "function apply(f: (n: int) => int): int { return f(1); }\nconsole.log(apply(make(2)));\nfunction k(): int { const h = make(1); return h(1); }" + caught);
    expect(code).toContain("let made = make(2);");
    expect(code).toContain("made(arg0).unwrap_or_else(|error| error.uncaught())");
  });

  it("moves what a kept arrow function reads when it is returned", () => {
    const code = rust("function add(k: int): (n: int) => int { const g = (n: int): int => n + k; return g; }\nconst h = add(1);\nconsole.log(h(1));");
    expect(code).toContain("let g = move |n: i32| n + k;");
  });
});

describe("errors of returned functions: refused programs", () => {
  const callback = "an error thrown in a callback cannot be caught yet";
  const value = "the errors of a function kept in a variable, or given to a method that cannot stop, cannot be caught yet";
  it.each([
    ["stored in a list", "try { let l: ((n: int) => int)[] = []; l.push(make(1)); console.log(l[0](-3)); } catch { console.log(0); }", callback],
    ["another name", "function k(): int { const h = make(1); const g = h; return g(-3); }" + caught, value],
    ["called by sort", "function k(): int { let xs = [2, 1]; const h = make(1); xs.sort((a, b) => h(a) - b); return xs[0]; }" + caught, callback],
    ["an optional callback", "function maybe(f?: (n: int) => int): int { return f?.(-1) ?? 0; }\nfunction k(): int { return maybe(make(-1)); }" + caught, value],
    ["a kept function that modifies a variable", "function count(): () => int { let t = 0; const g = (): int => { t += 1; return t; }; return g; }\nconst h = count();\nconsole.log(h());", "a function that modifies a variable is returned where it is written"],
  ])("%s", (_, source, message) => {
    expect(() => rust(MAKE + source)).toThrow(message);
  });

  it("accepts a stored function when no error can reach a try", () => {
    expect(() => rust(MAKE + "let l: ((n: int) => int)[] = [];\nl.push(make(1));\nconsole.log(l[0](1));")).not.toThrow();
  });
});

const LIB = `export function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
export function above(min: int): (n: int) => int { return n => { if (n <= min) throw new RangeError("not above " + min); return n; }; }
export function chain(f: (n: int) => int): (n: int) => int { return n => f(n) + 1; }
export class Maker { k: int; constructor(k: int) { this.k = k; } make(): (n: int) => int { const k = this.k; return n => check(n - k); } }
`;

const PROGRAMS: Record<string, string> = {
  forms: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
function apply(n: int, f: (n: int) => int): int { return f(n) + 1; }
interface User { id: int; name: string; }
function add(k: int): (n: int) => int { return n => check(n + k); }
function block(k: int): (n: int) => int { return n => { const a = check(n); if (a > k) throw new RangeError("over " + k); return a; }; }
function counter(step: int): () => int { let t = 0; return () => { t += check(step - t); return t; }; }
function compose(f: (n: int) => int, g: (n: int) => int): (n: int) => int { return n => g(f(n)) + 1; }
function forward(k: int): (n: int) => int { return add(k + 1); }
function named(): (n: int) => int { return check; }
function kept(k: int): (n: int) => int { const g = (n: int): int => check(n + k); return g; }
function kept2(k: string): (n: int) => string { const h = (n: int): string => k + check(n); return n => h(n) + "!"; }
function keptText(k: string): (n: int) => string { const g = (n: int): string => k + check(n); return g; }
function either(b: boolean): (n: int) => int { return b ? (n => check(n)) : (n => n); }
function printer(tag: string): (u: User) => void { return u => { if (u.name === "") throw new TypeError("no name " + u.id); console.log(tag, u.name); }; }
function texts(min: int): (s: string) => string { return s => { if (s.length < min) throw new Error("short " + s); return s.toUpperCase(); }; }
function made(k: int): (n: int) => int { check(k); return n => check(n - k); }
class Rules { min: int; constructor(min: int) { this.min = min; } rule(): (n: int) => int { const min = this.min; return n => { if (n < min) throw new Error("min " + min); return n; }; } static twice(k: int): (n: int) => int { return n => check(n * k); } }
function inside(k: int): int { const f = add(k); return f(1) + [1, 2].map(f).length + [1, 2].map(x => f(x)).length + apply(1, f) + apply(1, add(k)); }
function safe(k: int): (n: int) => int { return n => { let r = 0; try { r = check(n + k); } catch (e) { r = -1; } return r; }; }
function gen<T>(f: (x: T) => int): (x: T) => int { return x => f(x) + 1; }
for (const k of [1, -4]) {
  const f = add(k);
  try { console.log(f(1), f(2)); } catch (e) { console.log(String(e)); }
  try { const g = block(9); console.log(g(k + 3)); console.log(g(7)); } catch (e) { console.log(String(e)); }
  try { const c = counter(k + 5); console.log(c(), c(), c()); } catch (e) { console.log(String(e)); }
  try { const c = compose(check, x => x + k); console.log(c(2)); console.log(c(k)); } catch (e) { console.log(String(e)); }
  try { const h = forward(k); console.log(h(1)); } catch (e) { console.log(String(e)); }
  try { const h = named(); console.log(h(k)); } catch (e) { console.log(String(e)); }
  try { const h = kept(k); console.log(h(1)); } catch (e) { console.log(String(e)); }
  try { const h = kept2("t"); const i = keptText("u"); console.log(h(1), i(2), h(k)); } catch (e) { console.log(String(e)); }
  try { const h = either(true); console.log(h(k)); } catch (e) { console.log(String(e)); }
  try { const p = printer("p"); p({ id: 1, name: "ann" }); p({ id: k, name: "" }); } catch (e) { console.log(String(e)); }
  try { const t = texts(2); console.log(t("abc"), ["ab", "cd"].map(t).join()); console.log(t("a")); } catch (e) { console.log(String(e)); }
  try { const h = made(k); console.log(h(1)); console.log(h(0)); } catch (e) { console.log(String(e)); }
  try { const r = new Rules(2); const h = r.rule(); const i = Rules.twice(k); console.log(h(3), i(1)); console.log(h(1)); } catch (e) { console.log(String(e)); }
  try { console.log(inside(k)); } catch (e) { console.log(String(e)); }
  try { const s = safe(k); console.log(s(1), check(1)); } catch (e) { console.log(String(e)); }
  try { const s = gen((u: User) => check(u.id + k)); console.log(s({ id: 2, name: "g" })); } catch (e) { console.log(String(e)); }
}
const top = add(3);
console.log(top(1));
let l: ((n: int) => int)[] = [];
l.push(x => x);
console.log(l[0](4));
`,
  mixed: `function check(n: int): int { if (n < 0) throw new Error("x" + n); return n; }
function nm(): (n: int) => int { return check; }
function mk(k: int): (n: int) => int { return n => check(n + k); }
function ap(f: (n: int) => int): int { return f(1); }
const q = nm();
console.log(q(1), ap(mk(2)));
try { const h = mk(1); console.log(h(1), check(2)); console.log(h(-3)); } catch (e) { console.log(String(e)); }
let h = mk(3);
console.log(h(1));
h = mk(4);
try { console.log(h(1), h(-9)); } catch (e) { console.log(String(e)); }
function ap2(f: (n: int) => int): int { return f(-1); }
function ok(k: int): (n: int) => int { return n => n + k; }
try { console.log(ap2(ok(1)), ap2(mk(5))); console.log(ap2(mk(0))); } catch (e) { console.log(String(e)); }
console.log(ap2(ok(4)));
function then(f: (n: int) => int, g: (n: int) => int): (n: int) => int { return n => g(f(n)); }
function three(f: (n: int) => int, k: int): (n: int) => int { const h = mk(k); return then(f, h); }
const plain = then(ok(1), ok(2));
console.log(plain(1));
try { const t = three(check, 2); const u = then(mk(1), t); console.log(t(1), u(1)); console.log(u(-2)); } catch (e) { console.log(String(e)); }
`,
  modules: `import { above, chain, check, Maker } from "./lib.ts";
import * as lib from "./lib.ts";
for (const n of [5, 1]) {
  try { const f = above(3); console.log(f(n)); } catch (e) { console.log(String(e)); }
  try { const f = lib.above(2); console.log([4, n].map(f).join()); } catch (e) { console.log(String(e)); }
  try { const f = chain(x => check(x - 3)); console.log(f(n)); const g = chain(check); console.log(g(n)); } catch (e) { console.log(String(e)); }
  try { const f = new Maker(2).make(); console.log(f(n)); } catch (e) { console.log(String(e)); }
}
const out = above(0);
console.log(out(1));
`,
  async: `function limit(max: int): (s: string) => int { return s => { if (s.length > max) throw new Error("too long " + s); return s.length; }; }
async function rows(): Promise<string[]> { return ["a", "bb"]; }
async function load(max: int): Promise<int> { const size = limit(max); let t = 0; for (const x of await rows()) t += size(x); return t; }
export async function main(): Promise<void> { for (const m of [2, 1]) { try { console.log(await load(m)); } catch (e) { console.log(String(e)); } } }
`,
};

describe.skipIf(!hasRustc())("errors of returned functions: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-returned-errors-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const main = name === "example" ? "examples/returnedErrors.ts" : join(own, "main.ts");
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
