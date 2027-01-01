// Stored functions that keep a callback or a generic value, module constants that hold functions, and
// classes named like a Rust type (src/rustNames.ts, src/codegen/storedFunctions.ts).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const RULE = "interface Rule { ok: (n: int) => boolean }\n";

describe("a class named like a Rust type", () => {
  const BOX = "class Box { w: int; constructor(w: int) { this.w = w; } }\nconst b = new Box(3);\n";

  it("keeps its name when the generated code does not use the one of Rust", () => {
    const code = rust(BOX + "console.log(b.w); // a Box");
    expect(code).toContain("struct Box {");
    expect(code).not.toContain("Box_");
  });

  it("takes another name beside a stored function", () => {
    const code = rust(BOX + "let fs: ((n: int) => int)[] = [];\nfs.push(n => n + 1);\nconsole.log(fs[0](1), b.w);");
    expect(code).toContain("struct Box_ {");
    expect(code).toContain("Box_::new(3)");
    expect(code).toContain("Vec<Box<dyn Fn(i32) -> i32>>");
  });

  it("keeps the name of the program in the messages", () => {
    expect(() => rust("class Box {}\nconst b = new Box<int>();")).toThrow("class `Box` is not generic");
    expect(() => rust("class Rc { v: int = 1; }\nconsole.log(new Rc().w);")).toThrow(/Rc`? has no field `w`/);
  });

  it("does not rename a field, a text or a crate", () => {
    const code = rust(`interface Result { Box: int; text: string }\nclass Box { v: int = 1; }\nfunction f(n: int): Result { if (n < 0) throw new Error("Result"); return { Box: n, text: "Box" }; }\ntry { console.log(f(1).Box, f(1).text, new Box().v); } catch (e) { console.log("Result"); }`);
    expect(code).toContain("struct Result_ {");
    expect(code).toContain('"Box"');
    expect(code).not.toContain('"Result_"');
  });

  native("runs with the types of Rust beside", async () => {
    const r = await compileAndRun(`class Option { name: string; constructor(name: string) { this.name = name; } }
class Vec { x: int; constructor(x: int) { this.x = x; } }
class Rc { v: int = 2; }
enum Result { Win, Lose }
function find(xs: int[], n: int): int | undefined { return xs.find(x => x === n); }
function play(n: int): Result { if (n < 0) throw new Error("negative"); return n > 1 ? Result.Win : Result.Lose; }
const o = new Option("a"); const v = new Vec(2);
try { console.log(o.name, v.x, new Rc().v, find([1, 2], 2) ?? 0, play(2) === Result.Win, play(0) === Result.Lose); play(-1); } catch (e) { console.log((e as Error).message); }`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("a 2 2 2 true true\nnegative\n");
    expect(r.warnings).toBe("");
  });

  it("renames it in every module", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-names-"));
    try {
      writeFileSync(join(dir, "shapes.ts"), `export class Box { w: int; constructor(w: int) { this.w = w; } }
export interface Option { f: (n: int) => int }
export function wrap(w: int): Box { return new Box(w); }\n`);
      const entry = join(dir, "main.ts");
      writeFileSync(entry, `import { Box, wrap } from "./shapes";\nimport type { Option } from "./shapes";
const o: Option = { f: n => n + 1 };\nconst b: Box = wrap(4);\nconsole.log(b.w, o.f(2));\n`);
      const code = compileProject(readFileSync(entry, "utf8"), entry).rust;
      expect(code).toContain("pub struct Box_ {");
      expect(code).toContain("pub struct Option_ {");
      expect(code).not.toMatch(/struct (Box|Option) /);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a stored function that keeps what it receives", () => {
  it("receives the callback in a box", () => {
    const code = rust(RULE + "function not(f: (n: int) => boolean): Rule { return { ok: n => !f(n) }; }\nconsole.log(not(n => n > 2).ok(1));");
    expect(code).toContain("fn not(f: Box<dyn Fn(i32) -> bool>) -> Rule");
    expect(code).toContain("Box::new(move |n: i32| !f(n))");
  });

  it("asks for a type that owns its data", () => {
    expect(rust("class Bag<T> { fs: (() => T)[] = []; add(v: T): void { this.fs.push(() => v); } }\nlet b = new Bag<int>(); b.add(1);\nconsole.log(b.fs.length);")).toMatch(/where T: .*'static/);
  });

  it.each([
    ["a second stored function", "function two(f: (n: int) => boolean): Rule[] { return [{ ok: n => f(n) }, { ok: n => !f(n) }]; }\nconsole.log(two(n => n > 1).length);"],
    ["a later call", "function wrap(f: (n: int) => boolean): Rule { const r: Rule = { ok: n => !f(n) }; console.log(f(1)); return r; }\nconsole.log(wrap(n => n > 1).ok(2));"],
  ])("refuses %s of the same callback", (_, code) => {
    expect(() => rust(RULE + code)).toThrow("`f` is used again, and a function cannot be copied into the stored function");
  });

  native("gives the results of Node.js", async () => {
    const r = await compileAndRun(`interface Calc { run: (n: int) => int }
function wrap(f: (n: int) => int): Calc { console.log(f(1)); return { run: n => f(n) + 1 }; }
function outer(g: (n: int) => int): Calc { return wrap(g); }
function parse(n: int): int { if (n > 5) throw new Error("big"); return n; }
class Bus { hs: ((s: string) => void)[] = []; on(f: (s: string) => void): void { this.hs.push(s => f(s + "!")); } emit(s: string): void { for (const h of this.hs) h(s); } }
class Bag<T> { fs: (() => T)[] = []; add(v: T): void { this.fs.push(() => v); } first(): T { return this.fs[0](); } }
function bagOf<U>(v: U): Bag<U> { let b = new Bag<U>(); b.add(v); return b; }
class Chain<T> { fs: ((v: T) => T)[] = []; then(f: (v: T) => T): void { this.fs.push(v => f(f(v))); } run(v: T): T { let r = v; for (const f of this.fs) r = f(r); return r; } }
const r = wrap(parse); const q = outer(n => n * 3); const double = (n: int): int => n * 2;
console.log(wrap(double).run(4));
let bus = new Bus(); bus.on(s => console.log("got " + s)); bus.emit("a");
let c = new Chain<int>(); c.then(n => n + 1); c.then(n => n * 2); let d = new Chain<string>(); d.then(s => s + "a");
console.log(bagOf<int>(5).first(), bagOf<string>("x").first(), bagOf<int[]>([1, 2]).first().length, c.run(1), d.run("b"));
try { console.log(r.run(2), q.run(2)); r.run(9); } catch (e) { console.log((e as Error).message); }`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("1\n3\n2\n9\ngot a!\n5 x 2 12 baa\n3 7\nbig\n");
    expect(r.warnings).toBe("");
  });

  native("returns a function of a generic type", async () => {
    const r = await compileAndRun(`function make<T>(f: (x: T) => int): (x: T) => int { return x => f(x) + 1; }
interface P { n: int }
const g = make((s: string) => s.length); const h = make((n: int) => n * 2); const k = make((p: P) => p.n);
const word = "four"; const n = 5;
console.log(g("abc"), g(word), h(4), h(n), k({ n: 7 }));`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("4 5 9 11 8\n");
    expect(r.warnings).toBe("");
  });
});

describe("a module constant that holds functions", () => {
  native("calls them from any function", async () => {
    const r = await compileAndRun(`const ops: ((n: int) => int)[] = [n => n + 1, n => n * 2];
const cmds = new Map<string, (n: int) => int>([["inc", n => n + 1], ["bad", n => { if (n > 1) throw new Error("no"); return n; }]]);
function all(n: int): int { let r = n; for (const f of ops) r = f(r); return r; }
function exec(k: string, n: int): int { if (!cmds.has(k)) return -1; return cmds.get(k)!(n); }
try { console.log(all(3), exec("inc", 1), exec("x", 1)); exec("bad", 2); } catch (e) { console.log((e as Error).message); }`);
    expect(r.rust).toMatch(/Box<dyn Fn\(i32\) -> [^;]* \+ Send \+ Sync>/);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("8 2 -1\nno\n");
  });

  it("refuses one beside a stored function that reads an Rc", () => {
    expect(() => compile(`const ops: ((n: int) => int)[] = [n => n + 1];
interface H { get: () => int }
function mk(): H { const c = new Rc(new RefCell<int>(1)); return { get: () => c.value.get() }; }
function all(): int { return ops[0](1) + mk().get(); }
console.log(all());`)).toThrow("`ops` is a module constant that holds functions");
  });
});

native("runs the example", async () => {
  const r = await compileAndRun(readFileSync("examples/keptCallbacks.ts", "utf8"));
  expect(r.stderr).toBe("");
  expect(r.stdout).toBe("small true\neven true\nlarge false true\none two\n5 9\n");
  expect(r.warnings).toBe("");
});
