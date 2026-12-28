import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/defaultMethods.ts", "utf8");
const native = it.skipIf(!hasRustc());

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
