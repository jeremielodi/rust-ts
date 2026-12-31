// Errors thrown in the arrow functions kept in a const (src/codegen/callbackParams.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const CHECK = `function check(n: int): int { if (n < 0) throw new Error("negative"); return n; }
`;
const caught = "\ntry { console.log(k()); } catch { console.log(0); }";

describe("errors of kept arrow functions: the generated code", () => {
  const source = CHECK + "function k(): int { const g = (n: int): int => check(n); return g(1); }";

  it("does not change when no try can catch them", () => {
    const code = rust(source + "\nconsole.log(k());");
    expect(code).toContain("let g = |n: i32| check(n);");
    expect(code).not.toContain("RustTsError");
  });

  it("returns the errors that a try can catch", () => {
    const code = rust(source + caught);
    expect(code).toContain("let g = |n: i32| -> Result<i32, crate::RustTsError> {");
    expect(code).toContain("Ok(check(n)?)");
    expect(code).toContain("Ok(g(1)?)");
  });

  it("does not change an arrow function that cannot throw", () => {
    const code = rust(CHECK + "function k(): int { const g = (n: int): int => n * 2; return g(check(1)); }" + caught);
    expect(code).toContain("let g = |n: i32| n * 2;");
  });
});

describe("errors of kept arrow functions: refused programs", () => {
  const callback = "an error thrown in a callback cannot be caught yet";
  const value = "the errors of a function kept in a variable, or given to a method that cannot stop, cannot be caught yet";
  it.each([
    ["another name", "function k(): int { const g = (n: int): int => check(n); const h = g; return h(-1); }" + caught, value],
    ["given to sort", "function k(): int { let xs = [2, 1]; const g = (a: int, b: int): int => check(a) - b; xs.sort(g); return xs[0]; }" + caught, value],
    ["a function given to sort", "function order(a: int, b: int): int { return check(a) - b; }\nfunction k(): int { let xs = [2, 1]; xs.sort(order); return xs[0]; }" + caught, value],
    ["called by sort", "function k(): int { let xs = [2, 1]; const g = (a: int): int => check(a); xs.sort((a, b) => g(a) - b); return xs[0]; }" + caught, callback],
    ["stored in a list", "try { let l: ((n: int) => int)[] = []; const g = (n: int): int => check(n); l.push(g); console.log(l[0](-1)); } catch { console.log(0); }", callback],
    ["called by a returned function", "function make(f: (n: int) => int): (n: int) => int { const g = (n: int): int => f(n); return x => g(x); }\ntry { const h = make(n => check(n)); console.log(h(-1)); } catch { console.log(0); }", callback],
  ])("%s", (_, source, message) => {
    expect(() => rust(CHECK + source)).toThrow(message);
  });

  it("accepts a stored arrow function that cannot throw", () => {
    expect(() => rust(CHECK + "function k(): int { let l: ((n: int) => int)[] = []; const g = (n: int): int => n; l.push(g); return check(l[0](1)); }" + caught)).not.toThrow();
  });
});

const PROGRAMS: Record<string, string> = {
  forms: `function check(n: int): int { if (n < 0) throw new Error("negative " + n); return n * 2; }
function apply(n: int, f: (n: int) => int): int { return f(n) + 1; }
interface User { id: int; name: string; }
function simple(k: int): int { const g = (n: int): int => check(n + k); return g(1) + g(2); }
function typed(k: int): int { const g: (n: int) => int = n => check(n + k); return g(1); }
function block(k: int): int { const g = (n: int): int => { const a = check(n + k); if (a > 20) throw new RangeError("big " + a); return a; }; return g(1); }
function nothing(k: int): int { const g = (n: int): void => { check(n + k); }; g(1); const h = (n: int): void => { if (n + k < 0) throw new Error("neg"); }; h(2); return k; }
function state(k: int): int { let t = 0; const g = (n: int): void => { t += check(n + k); }; g(1); g(2); return t; }
function counter(k: int): int { let t = 0; const g = (n: int): int => { t += check(n + k); return t; }; return g(1) + g(2); }
function text(k: int): string { const g = (s: string): string => { check(s.length + k); return s + k; }; return g("a") + g("bcd"); }
function chain(k: int): int { const g = (n: int): int => check(n + k); const h = (n: int): int => g(n) + 1; return h(1); }
function lists(k: int): string { const g = (n: int): int => check(n + k); return [1, 2].map(g).join() + [1, 2].map(x => g(x)).join() + [1, 2].filter(x => g(x) > 2).length; }
function given(k: int): int { const g = (n: int): int => check(n + k); return apply(1, g) + apply(2, x => g(x)); }
function noret(k: int): int { const g = (n: int) => check(n + k); return g(1); }
function param(f: (n: int) => int): int { const g = (n: int): int => f(n) + 1; return g(3) + apply(1, g); }
function objects(k: int): string { const valid = (u: User): boolean => { if (u.id < 0) throw new TypeError("id " + u.id); return u.name !== ""; }; const show = (u: User): string => valid(u) ? u.name : "?"; const us: User[] = [{ id: k, name: "ann" }, { id: 1, name: "" }]; return us.filter(valid).length + us.map(show).join() + show(us[0]); }
function made(k: int): User { const make = (id: int): User => { check(id); const u: User = { id, name: "u" + id }; return u; }; const a = make(k); return make(a.id + 1); }
function own(k: int): int { const g = (n: int): int => { let r = 0; try { r = check(n + k); } catch (e) { r = -1; } return r; }; return g(1); }
function mixed(k: int): int { const safe = (n: int): int => n * 2; const g = (n: int): int => safe(check(n)); return safe(k) + g(k) + apply(k, safe); }
function optional(k: int): string { const find = (id: int): string | undefined => { check(id); return id > 3 ? "x" + id : undefined; }; return find(k) ?? "none"; }
for (const k of [1, 9, -5]) {
  try { console.log(simple(k)); } catch (e) { console.log(String(e)); }
  try { console.log(typed(k)); } catch (e) { console.log(String(e)); }
  try { console.log(block(k)); } catch (e) { console.log(String(e)); }
  try { console.log(nothing(k)); } catch (e) { console.log(String(e)); }
  try { console.log(state(k)); } catch (e) { console.log(String(e)); }
  try { console.log(counter(k)); } catch (e) { console.log(String(e)); }
  try { console.log(text(k)); } catch (e) { console.log(String(e)); }
  try { console.log(chain(k)); } catch (e) { console.log(String(e)); }
  try { console.log(lists(k)); } catch (e) { console.log(String(e)); }
  try { console.log(given(k)); } catch (e) { console.log(String(e)); }
  try { console.log(noret(k)); } catch (e) { console.log(String(e)); }
  try { console.log(param(n => check(n + k))); } catch (e) { console.log(String(e)); }
  try { console.log(objects(k)); } catch (e) { console.log(String(e)); }
  try { console.log(made(k).name); } catch (e) { console.log(String(e)); }
  try { console.log(own(k), optional(k)); } catch (e) { console.log(String(e)); }
  try { console.log(mixed(k)); } catch (e) { console.log(String(e)); }
}
const base = 4;
const direct = (n: int): int => check(n - base);
const report = (n: int): void => { console.log("report", direct(n)); };
for (const n of [5, 3]) { try { console.log(direct(n)); report(n); } catch (e) { console.log(String(e)); } }
try { const inner = (n: int): int => check(n); console.log(inner(2)); console.log(inner(-2)); } catch (e) { console.log(String(e)); }
console.log(direct(8));
`,
  places: `function parse(t: string): int { const n = t.length; if (n > 3) throw new Error("long " + t); return n; }
class Bill {
  lines: string[] = [];
  limit: int = 3;
  add(t: string): void { const ok = (s: string): boolean => { if (s === "bad") throw new TypeError("bad line"); return s.length < this.limit; }; if (ok(t)) this.lines.push(t); }
  sum(): int { const size = (s: string): int => parse(s); let t = 0; for (const l of this.lines) t += size(l); return t + this.lines.map(size).length; }
}
let b = new Bill();
for (const t of ["a", "bb", "bad"]) { try { b.add(t); console.log(b.sum()); } catch (e) { console.log(String(e)); } }
function nested(k: int): int { const outer = (n: int): int => { const inner = (m: int): int => { if (m > 5) throw new RangeError("m " + m); return m; }; return inner(n) + [n, k].map(inner).length; }; let t = 0; for (let i = 0; i < 3; i += 1) t += outer(i + k); return t; }
for (const k of [1, 4]) { try { console.log(nested(k)); } catch (e) { console.log(String(e)); } }
function rows(xs: string[]): string[] { let seen: string[] = []; const push = (s: string): void => { parse(s); seen.push(s + "!"); }; xs.forEach(x => push(x)); push("z"); return seen; }
for (const xs of [["a", "b"], ["a", "abcd"]]) { try { console.log(rows(xs).join()); } catch (e) { console.log(String(e)); } }
function fin(k: int): int { const g = (n: int): int => { if (n > 1) throw new Error("fin"); return n; }; try { return g(k); } finally { console.log("done", k); } }
for (const k of [1, 2]) { try { console.log(fin(k)); } catch (e) { console.log(String(e)); } }
function json(t: string): int { const read = (s: string): int[] => { const v: int[] = JSON.parse(s); return v; }; return read(t).length; }
for (const t of ["[1,2]", "[1"]) { try { console.log(json(t)); } catch (e) { console.log((e as Error).name); } }
const list = (n: int): string[] => { if (n > 2) throw new Error("n"); return ["q", "r"]; };
try { for (const s of list(1)) console.log(s); const [x, y] = list(2); console.log(x + y, list(1)[0], list(3).length); } catch (e) { console.log(String(e)); }
`,
  async: `class Repo { async all(): Promise<string[]> { return ["a", "bb"]; } }
async function load(r: Repo, max: int): Promise<int> { const size = (s: string): int => { if (s.length > max) throw new Error("too long " + s); return s.length; }; const rows = await r.all(); let t = 0; for (const x of rows) t += size(x); return t; }
export async function main(): Promise<void> { const r = new Repo(); for (const m of [2, 1]) { try { console.log(await load(r, m)); } catch (e) { console.log(String(e)); } } }
`,
};

describe.skipIf(!hasRustc())("errors of kept arrow functions: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-arrow-errors-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it.concurrent.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const main = name === "example" ? "examples/arrowErrors.ts" : join(own, "main.ts");
    if (name !== "example") writeFileSync(main, PROGRAMS[name]!);
    const launcher = name === "async" ? ["examples/async/run.mjs"] : [];
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", ...launcher, main]);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", main, "--dev", "-o", exe]);
    expect(build.stderr).not.toContain("warning:");
    const native = await run(exe);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
    expect(native.stdout.length).toBeGreaterThan(20);
  }, 240_000);
});
