import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/defaultMethods.ts", "utf8");
const native = it.skipIf(!hasRustc());

native("borrows through a specialized generic default", () => {
  const r = compileAndRun(`
    abstract class Source<T> {
      abstract read(i: int): T;
      first(): T { return this.read(0); }
    }
    class Words extends Source<string> {
      words: string[] = ["one"];
      read(i: int): string { return this.words[i]; }
    }
    const words = new Words();
    console.log(words.first().toUpperCase());
    const saved = words.first();
    console.log(saved);
  `);
  expect(r.rust).toContain("fn first(&self) -> &T");
  expect(r.rust).toContain("fn read(&self, i: i32) -> &String");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ONE\none\n" });
});

native("borrows across conditional default methods with arguments and early returns", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    abstract class Source {
      pick(i: int): Row { return i < 0 ? this.backup() : this.atIndex(i); }
      choose(i: int): Row {
        if (i < 0) { return this.backup(); }
        return this.atIndex(i);
      }
      abstract atIndex(i: int): Row;
      abstract backup(): Row;
    }
    class Rows extends Source {
      rows: Row[] = [{ name: "one" }, { name: "two" }];
      atIndex(i: int): Row { return this.rows[i]; }
      backup(): Row { return this.rows[0]; }
    }
    function show(s: Source): void {
      console.log(s.pick(-1).name, s.pick(1).name, s.choose(-1).name, s.choose(1).name);
    }
    const rows = new Rows();
    show(rows);
    const saved = rows.pick(1);
    console.log(saved.name);
  `);
  expect(r.rust).toContain("fn pick(&self, i: i32) -> &Row");
  expect(r.rust).toContain("fn choose(&self, i: i32) -> &Row");
  expect(r.rust).not.toMatch(/self\.(backup|at_index)\(.*?\)\.clone\(\)/);
  expect(r.rust).toContain("rows.pick(1).clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one two one two\ntwo\n" });
});

native("copies only the borrowed branch when another target constructs a value", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    abstract class Source {
      abstract stored(): Row;
      abstract fresh(): Row;
      pick(flag: bool): Row { return flag ? this.stored() : this.fresh(); }
    }
    class Rows extends Source {
      row: Row = { name: "one" };
      stored(): Row { return this.row; }
      fresh(): Row { return { name: "two" }; }
    }
    const rows = new Rows();
    console.log(rows.stored().name, rows.pick(true).name, rows.pick(false).name);
  `);
  expect(r.rust).toContain("fn pick(&self, flag: bool) -> Row");
  expect(r.rust).toContain("self.stored().clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one one two\n" });
});

native("borrows through a default getter and a compatible override", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    abstract class Source {
      top(): Row { return this.read(); }
      abstract read(): Row;
    }
    class Single extends Source {
      row: Row = { name: "one" };
      read(): Row { return this.row; }
    }
    class Many extends Source {
      rows: Row[] = [{ name: "two" }, { name: "three" }];
      read(): Row { return this.rows[0]; }
      top(): Row { return this.rows[1]; }
    }
    function show(s: Source): void { console.log(s.top().name); }
    const a = new Single();
    show(a);
    show(new Many());
    const saved = a.top();
    console.log(saved.name);
  `);
  expect(r.rust.match(/fn top\(&self\) -> &Row/g)).toHaveLength(2);
  expect(r.rust.match(/fn read\(&self\) -> &Row/g)).toHaveLength(3);
  expect(r.rust).not.toContain("self.read().clone()");
  expect(r.rust).toContain("a.top().clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one\nthree\none\n" });
});

native("copies a borrowed result in the default if an override needs ownership", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    abstract class Source {
      abstract read(): Row;
      top(): Row { return this.read(); }
    }
    class Custom extends Source {
      row: Row = { name: "saved" };
      read(): Row { return this.row; }
      top(): Row { return { name: "fresh" }; }
    }
    const a = new Custom();
    console.log(a.read().name, a.top().name);
  `);
  expect(r.rust.match(/fn top\(&self\) -> Row/g)).toHaveLength(2);
  expect(r.rust).toContain("self.read().clone()");
  expect(r).toMatchObject({ code: 0, stdout: "saved fresh\n" });
});

native("keeps the default getter owned if its target creates a value", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    abstract class Source {
      abstract read(): Row;
      top(): Row { return this.read(); }
    }
    class Fresh extends Source {
      read(): Row { return { name: "fresh" }; }
    }
    const a = new Fresh();
    console.log(a.top().name);
  `);
  expect(r.rust).toContain("fn top(&self) -> Row");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "fresh\n" });
});

it("emits the default once in the trait and only the override in Guest", () => {
  const code = rust(example);
  expect(code).toContain("trait Score {");
  expect(code).toContain("fn points(&self) -> i32;");
  expect(code.match(/fn twice\(/g)).toHaveLength(2);
  expect(code).toContain("impl Score for Player");
  expect(code).not.toContain("super(");
});

native("matches Node on direct and virtual calls", () => {
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "examples/defaultMethods.ts"], { encoding: "utf8" });
  expect(compileAndRun(example)).toMatchObject({ code: 0, warnings: "", stdout });
});

native("propagates mutable receivers through the default", () => {
  const run = compileAndRun(`
    abstract class Counter {
      abstract step(): int;
      twice(): int { this.step(); return this.step(); }
    }
    class Count extends Counter {
      n: int = 0;
      step(): int { this.n++; return this.n; }
    }
    let c = new Count();
    console.log(c.twice());
  `);
  expect(run.rust).toContain("fn twice(&mut self)");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "2\n" });
});

native("specializes a generic base", () => {
  expect(compileAndRun(`
    abstract class Source<T> {
      abstract read(): T;
      get(): T { return this.read(); }
    }
    class Answer extends Source<int> { read(): int { return 42; } }
    const answer = new Answer();
    console.log(answer.get());
  `)).toMatchObject({ code: 0, warnings: "", stdout: "42\n" });
});

it.each([
  ["abstract class Base { id(): int { return 1; } } const b = new Base();", /cannot instantiate abstract class/],
  ["abstract class Base { abstract id(): int; } class A extends Base {}", /missing method/],
  ["abstract class Base { id(): int { return 0; } } class A implements Base {}", /missing method/],
  ["abstract class Base { id(): int { return 0; } } class A extends Base { id(): string { return 'a'; } }", /incompatible/],
  ["abstract class Base { n: int = 1; }", /fields/],
  ["abstract class Base { constructor() {} }", /constructor/],
  ["abstract class Base { id(): int { return 1; } } class A extends Base { constructor(){ super(1); } }", /super/],
  ["class Base {} class A extends Base {}", /abstract class/],
])("rejects invalid inheritance in %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
