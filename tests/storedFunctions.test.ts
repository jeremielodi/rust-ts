// Functions kept in fields, lists and Maps: Box<dyn Fn(..)> (src/codegen/storedFunctions.ts).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const P = "class P { n: int; constructor(n: int) { this.n = n; } }\n";
const BUS = `${P}class Bus { fs: (() => int)[] = []; on(f: () => int): void { this.fs.push(f); } sum(): int { let s: int = 0; for (const f of this.fs) s += f(); return s; } }
let bus = new Bus(); let p = new P(1); let k: int = 1;\n`;

describe("stored functions: the generated code", () => {
  it("boxes the function of a field, and moves what it reads", () => {
    const code = rust(`class Button { onClick: (n: int) => int; constructor(onClick: (n: int) => int) { this.onClick = onClick; } }
const k: int = parseInt<int>("3").unwrap(); const b = new Button(n => n + k); console.log(b.onClick(2));`);
    expect(code).toContain("on_click: Box<dyn Fn(i32) -> i32>,");
    expect(code).toContain("Button::new(Box::new(move |n: i32| n + k))");
    expect(code).toContain("(b.on_click)(2)");
  });

  it("clones a variable only when the program reads it again", () => {
    expect(rust(`${BUS}bus.on(() => p.n); console.log(bus.sum());`)).not.toContain("p.clone()");
    expect(rust(`${BUS}bus.on(() => p.n); console.log(bus.sum(), p.n);`)).toContain("let p = p.clone();");
  });

  it("keeps `impl Fn` for a function that is only called", () => {
    const code = rust("function twice(f: (x: int) => int): int { return f(f(1)); }\nconsole.log(twice(x => x + 1));");
    expect(code).toContain("fn twice(f: impl Fn(i32) -> i32) -> i32 {");
    expect(code).not.toContain("Box");
  });
});

describe("stored functions: refused programs", () => {
  it.each([
    ["an object that changes after it is read by the function", "bus.on(() => p.n); p.n = 5; console.log(bus.sum());", "`p` and `bus` share"],
    ["a number that changes afterwards", "bus.on(() => k); k = 5; console.log(bus.sum());", "`k` is modified, and the stored function would only see a copy of it"],
    ["a function that changes a variable", "bus.on(() => { p.n += 1; return p.n; }); console.log(bus.sum(), p.n);", "a stored function cannot modify a variable of the program"],
    ["a copy of an object that holds a function", "const list = [bus]; const again = list[0]; console.log(again.sum());", "a value that holds a function cannot be copied"],
    ["an object read by a returned function", "function reader(q: P): () => int { return () => q.n; }\nconst f = reader(p); p.n = 5; console.log(f());", "`p` and `f` share"],
    ["other parameters", "interface H { f: (x: int) => int; }\nconst h: H = { f: (x: string) => x.length }; console.log(h.f(1));", "mismatched types for"],
  ])("refuses %s", (_, code, message) => {
    expect(() => rust(BUS + code)).toThrow(message);
  });

  it("refuses a function that keeps `this`", () => {
    expect(() => rust("class A { n: int = 1; f: (() => int) | undefined = undefined; start(): void { this.f = () => this.n; } }\nlet a = new A(); a.start();"))
      .toThrow("a stored function cannot keep `this`");
  });
});

describe("stored functions: native", () => {
  native.each([
    ["a list of functions, in a loop", "for (let i = 0; i < 3; i++) { const j = i * 2; bus.on(() => i + j); } console.log(bus.sum(), bus.fs.map(f => f()).join(\",\"), k, p.n);", "9 0,3,6 1 1\n"],
    ["a Map of functions", "const ops = new Map<string, (a: int, b: int) => int>([[\"+\", (a, b) => a + b]]); const f = ops.get(\"+\"); if (f) console.log(f(1, 2)); console.log(ops.get(\"+\")!(3, 4), bus.sum(), k, p.n);", "3\n7 0 1 1\n"],
    ["an optional function", "class B { f: (() => int) | undefined = undefined; set(f: () => int): void { this.f = f; } call(): int { return this.f ? this.f() : -1; } }\nlet b = new B(); console.log(b.call()); b.set(() => 7); console.log(b.call(), b.f?.() ?? 0, bus.sum(), k, p.n);", "-1\n7 7 0 1 1\n"],
    ["a generic class", "class M<T> { fs: ((x: T) => T)[] = []; use(f: (x: T) => T): void { this.fs.push(f); } run(x: T): T { let v = x; for (const f of this.fs) v = f(v); return v; } }\nlet m = new M<int>(); m.use(x => x + 1); m.use(x => x * 3); let s = new M<string>(); s.use(t => t + \"!\"); console.log(m.run(2), m.fs[0](4), s.run(\"a\"), s.fs[0](\"b\"), bus.sum(), k, p.n);", "9 5 a! b! 0 1 1\n"],
    ["an interface method that keeps its argument", "interface Sub { on(f: () => int): void; }\nclass A implements Sub { fs: (() => int)[] = []; on(f: () => int): void { this.fs.push(f); } }\nlet a = new A(); a.on(() => 3); console.log(a.fs[0](), bus.sum(), k, p.n);", "3 0 1 1\n"],
    ["named and returned functions", "function add(x: int): int { return x + 1; }\nfunction pick(b: boolean): (x: int) => int { const up = 2; return x => b ? x + up : x; }\nconst sq = (x: int) => x * x; const fs: ((x: int) => int)[] = [add, pick(true), sq]; let v: int = 1; for (const f of fs) v = f(v); console.log(v, bus.sum(), k, p.n);", "16 0 1 1\n"],
    ["an object with functions, returned and passed on", "interface H { f: (x: int) => int; }\nfunction mk(n: int): H { return { f: x => x + n }; }\nfunction twice(f: (x: int) => int): int { return f(f(1)); }\nconst h = mk(4); console.log(h.f(1), twice(h.f), twice(x => h.f(x)), bus.sum(), k, p.n);", "5 9 9 0 1 1\n"],
  ])("runs %s", async (_, code, stdout) => {
    expect(compileAndRun(BUS + code)).toMatchObject({ code: 0, stdout });
  });

  // Rc exists only in native programs.
  native("shares a counter through Rc<RefCell<int>>", async () => {
    const source = "class Btn { click: () => void; constructor(click: () => void) { this.click = click; } }\nconst total = new Rc(new RefCell<int>(0)); const b = new Btn(() => total.value.set(total.value.get() + 2)); b.click(); b.click(); console.log(total.value.get());";
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: "4\n" });
  });

  native("reads filtered objects that hold functions without a copy", async () => {
    const source = `interface R { name: string; ok: (s: string) => boolean; }
const rs: R[] = [{ name: "a", ok: s => s.length > 1 }, { name: "b", ok: () => true }];
console.log(rs.filter(r => r.ok("x")).length, rs.filter((r, i) => i > 0 && r.ok("x")).map(r => r.name).join(), rs.length);`;
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: "1 b 2\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/storedFunctions.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toContain("save Ada saved 2x\nquit bye\nreceived 4\nreceived 5\ntoo many: 1\nada ok\n");
  });
});
