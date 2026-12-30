// Functions kept in fields, lists and Maps: Box<dyn Fn(..)> (src/codegen/storedFunctions.ts).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

native("moves callbacks in a class and a Map to separate threads", () => {
  const r = compileAndRun(`
    class Job {
      run: () => int;
      constructor(run: () => int) { this.run = run; }
    }
    let n: int = 0;
    const job = new Job(() => { n++; return n; });
    const tasks = new Map<string, () => int>([["a", () => 4]]);
    const a = spawn(() => job.run() + job.run());
    const b = spawn(() => tasks.get("a")!());
    console.log(a.join(), b.join());
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "3 4\n" });
});

it("rejects a stored function still needed by the caller after spawn", () => {
  expect(() => rust(`
    const fs: (() => int)[] = [() => 2];
    const h = spawn(() => fs[0]());
    console.log(h.join(), fs[0]());
  `)).toThrow(/stored function cannot be shared with a thread/);
});

it("rejects Rc captured by a callback sent to a thread", () => {
  expect(() => rust(`
    const local = new Rc(new RefCell<int>(1));
    const fs: (() => int)[] = [() => local.value.get()];
    const h = spawn(() => fs[0]());
    console.log(h.join());
  `)).toThrow(/cannot capture .*local/);
});

native("moves stored handlers into threads and keeps unrelated callbacks local", () => {
  const r = compileAndRun(`
    interface Job { run: (n: int) => int; }
    const base: int = 4;
    const job: Job = { run: n => n + base };
    const fs: (() => int)[] = [() => 7];
    const local: (() => int)[] = [() => 2];
    const a = spawn(() => job.run(3));
    const b = spawn(() => fs[0]() + fs[0]());
    console.log(a.join(), b.join(), local[0]());
  `);
  expect(r.rust).toContain("Box<dyn Fn(i32) -> i32 + Send>");
  expect(r.rust).toContain("Vec<Box<dyn Fn() -> i32 + Send>>");
  expect(r.rust).toContain("Vec<Box<dyn Fn() -> i32>>");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "7 14 2\n" });
});

it("refuses a search kept across a change of the array", () => {
  expect(() => rust(`
    interface Rule { check: () => boolean; }
    let rules: Rule[] = [{ check: () => true }];
    const selected = rules.find(r => r.check())!;
    rules.push({ check: () => false });
    console.log(selected.check());
  `)).toThrow(/lent by|share|old one/);
});

it("refuses to keep a search borrowed from a temporary", () => {
  expect(() => rust(`
    interface Rule { check: () => boolean; }
    function make(): Rule[] { return [{ check: () => true }]; }
    const selected = make().find(r => r.check())!;
    console.log(selected.check());
  `)).toThrow(/stable array/);
});

native("reads find results without copying stored functions", () => {
  const r = compileAndRun(`
    interface Rule { name: string; test: (s: string) => boolean; }
    const rules: Rule[] = [
      { name: "long", test: s => s.length > 2 },
      { name: "any", test: () => true }
    ];
    const found = rules.find(r => r.test("x"));
    if (found) console.log(found.name, found.test("abc"));
    const last = rules.findLast((r, i) => i === 0)!;
    console.log(last.name, rules.find(r => r.name === "any")!.test("x"));
    console.log(rules.find(r => r.name === "missing")?.name ?? "none", rules.length);
  `);
  expect(r.rust).not.toContain(".cloned()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "any true\nlong true\nnone 2\n" });
});

it("rejects a mutable matrix when the caller still reads a row", () => {
  expect(() => rust(`
    let rows: int[][] = [[1]];
    const row = rows[0];
    const fs: (() => int)[] = [() => { rows[0].push(2); return rows[0].length; }];
    console.log(fs[0](), row.length);
  `)).toThrow(/share|old value|old one|cannot modify/);
});

it("rejects exposing a row of a captured mutable matrix", () => {
  expect(() => rust(`
    let rows: int[][] = [[1]];
    const fs: (() => int[])[] = [() => { rows[0].push(2); return rows[0]; }];
    console.log(fs[0]().length);
  `)).toThrow(/mutable nested state/);
});

native("keeps a private record with nested arrays between calls", () => {
  const r = compileAndRun(`
    interface State { count: int; rows: int[][]; }
    let state: State = { count: 0, rows: [[1], [2]] };
    const fs: ((i: int) => int)[] = [i => {
      state.count += 1;
      state.rows[i].push(state.count);
      return state.rows[i].length;
    }];
    console.log(fs[0](0), fs[0](0), fs[0](1));
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "2 3 2\n" });
});

native("moves a class instance and a matrix into a stored function", () => {
  const r = compileAndRun(`
    class Counter { n: int = 0; }
    interface Runner { run: () => string; }
    let counter = new Counter();
    let matrix: int[][] = [[0]];
    const runner: Runner = { run: () => {
      counter.n++;
      matrix[0].push(counter.n);
      return matrix[0].join();
    } };
    console.log(runner.run(), runner.run());
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "0,1 0,1,2\n" });
});

it("rejects an array still visible through another name", () => {
  expect(() => rust(`
    let xs: int[] = [];
    const other = xs;
    const fs: (() => int)[] = [() => { xs.push(1); return xs.length; }];
    console.log(fs[0](), other.length);
  `)).toThrow(/share|old value|old one|cannot modify/);
});

native("moves private text and array state into a repeatable callback", () => {
  const r = compileAndRun(`
    let text: string = "start";
    let history: string[] = [];
    const fs: ((s: string) => string)[] = [
      s => { text += s; history.push(text); return history.join("/"); }
    ];
    console.log(fs[0]("a"), fs[0]("b"));
  `);
  expect(r.rust).not.toMatch(/let (text|history) = \1\.clone\(\)/);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "starta starta/startab\n" });
});

it("refuses to expose a mutable captured array as an independent copy", () => {
  expect(() => rust(`
    let xs: int[] = [];
    const fs: (() => int[])[] = [() => { xs.push(1); return xs; }];
    const first = fs[0]();
    console.log(fs[0]().length, first.length);
  `)).toThrow(/cannot return its mutable array directly/);
});

native("returns explicit snapshots without moving the captured array out of the closure", () => {
  const r = compileAndRun(`
    interface History { append: (n: int) => int[]; }
    let xs: int[] = [];
    const history: History = { append: n => { xs.push(n); return xs.slice(); } };
    console.log(history.append(1).join(), history.append(2).join());
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1 1,2\n" });
});

it.each([
  ['let x: string = "";', 'x += "a";'],
  ['let x: int[] = [];', 'x.push(1);'],
])("refuses to split mutable state still read outside the callback: %s", (init, write) => {
  expect(() => rust(`
    ${init}
    const fs: (() => int)[] = [() => { ${write} return x.length; }];
    console.log(fs[0](), x.length);
  `)).toThrow(/stored function cannot modify/);
});

native("keeps independent counters in a field and a map", () => {
  const r = compileAndRun(`
    interface Counter { next: () => int; }
    let n: int = 0;
    const c: Counter = { next: () => { n++; return n; } };
    let m: int = 10;
    const ops = new Map<string, () => int>([["next", () => { m += 2; return m; }]]);
    console.log(c.next(), ops.get("next")!(), c.next(), ops.get("next")!());
  `);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1 12 2 14\n" });
});

it("refuses a mutable capture still read by the caller", () => {
  expect(() => rust(`
    let n: int = 0;
    const fs: (() => int)[] = [() => { n++; return n; }];
    console.log(fs[0](), n);
  `)).toThrow(/a stored function cannot modify/);
});

native("keeps private mutable state between calls in a list", () => {
  const r = compileAndRun(`
    let n: int = 1;
    const fs: ((step: int) => int)[] = [
      step => { n += step; return n; },
      step => step * 2
    ];
    console.log(fs[0](2), fs[1](4), fs[0](5));
  `);
  expect(r.rust).toContain("std::cell::RefCell::new(move");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "3 8 8\n" });
});

native("moves an optional callback into a list after a presence check", () => {
  const r = compileAndRun(`
    class Bus {
      fs: (() => int)[] = [];
      add(f?: () => int): void { if (f) this.fs.push(f); }
      on(f?: () => int): void { if (f !== undefined) { this.fs.push(f); } }
    }
    let bus = new Bus();
    bus.add();
    bus.on(undefined);
    const n: int = 7;
    bus.add(() => n);
    bus.on(() => 9);
    console.log(bus.fs.length, bus.fs[0](), bus.fs[1]());
  `);
  expect(r.rust.match(/if let Some\(f\) = f \{/g)).toHaveLength(2);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "2 7 9\n" });
});

it("refuses to move an optional callback twice", () => {
  expect(() => rust(`
    class Bus {
      fs: (() => int)[] = [];
      add(f?: () => int): void { if (f) { this.fs.push(f); this.fs.push(f); } }
    }
    let bus = new Bus();
    bus.add(() => 1);
  `)).toThrow(/stored function cannot be copied/);
});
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

describe("stored functions that modify an object or a list", () => {
  // JavaScript shares the object: a copy would keep the old value without a message.
  it.each([
    ["an argument that is stored", "let xs: int[][] = [];\nconst fs: ((v: int[]) => int)[] = [v => { xs.push(v); return xs.length; }];\nconsole.log(fs[0]([1]));"],
    ["an argument that replaces the state", "let xs: int[] = [1];\nconst fs: ((v: int[]) => int)[] = [v => { xs = v; xs.push(7); return xs.length; }];\nconsole.log(fs[0]([1]));"],
    ["a captured list", "interface Row { tags: string[]; }\nlet row: Row = { tags: [] };\nconst base: string[] = [\"z\"];\nconst fs: ((t: string) => int)[] = [t => { row.tags = base; row.tags.push(t); return row.tags.length; }];\nconsole.log(fs[0](\"x\"));"],
    ["the state through a variable", "let xs: int[] = [1];\nconst fs: ((v: int) => int[])[] = [v => { xs.push(v); const r = xs; return r; }];\nconsole.log(fs[0](2).length);"],
    ["the state through a function", "function id(v: int[]): int[] { return v; }\nlet xs: int[] = [1];\nconst fs: ((v: int) => int[])[] = [v => { xs.push(v); return id(xs); }];\nconsole.log(fs[0](2).length);"],
    ["the state inside an object", "interface Out { xs: int[]; }\nlet xs: int[] = [1];\nconst fs: ((v: int) => Out)[] = [v => { xs.push(v); return { xs }; }];\nconsole.log(fs[0](2).xs.length);"],
  ])("refuses %s", (_, source) => {
    expect(() => rust(source)).toThrow(/cannot store or return an object that others can see/);
  });

  native("accepts explicit copies, local reads and a field read after find(...)!", () => {
    const r = compileAndRun(`
      interface P { n: int; tag: string; }
      interface Rule { name: string; check: (s: string) => boolean; }
      let ps: P[] = [];
      const add: ((p: P) => int)[] = [p => { ps.push({ ...p }); let s: int = 0; for (let i: int = 0; i < ps.length; i++) { const x = ps[i]; s += x.n + x.tag.length; } return s; }];
      let q: P = { n: 1, tag: "t" };
      const first = add[0](q);
      q.n = 50;
      console.log(first, add[0](q));
      let xs: string[] = ["a"];
      const snap: ((v: string) => string[])[] = [v => { xs.push(v); return [...xs]; }];
      const a = snap[0]("b");
      console.log(a.length, snap[0]("c").length);
      const rules: Rule[] = [{ name: "a", check: s => s.length > 1 }, { name: "b", check: s => s === "x" }];
      const name = rules.find(x => x.check("x"))!.name;
      console.log(name, rules.find(x => x.check("xy"))!.name);
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "2 53\n2 3\nb a\n" });
  });
});
