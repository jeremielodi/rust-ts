import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const SOURCES = `
  /** @associatedType Item */
  interface Source<Item> { read(): Item; size(): int; }
  class Counter implements Source<int> {
    private n: int = 0;
    read(): int { this.n += 1; return this.n; }
    size(): int { return this.n; }
  }
  class Words implements Source<string> { read(): string { return "w"; } size(): int { return 1; } }
`;

describe("projections S::Item", () => {
  it("name the associated type of a parameter", () => {
    const code = rust(SOURCES + `
      function first<S extends Source<unknown>>(source: S): ReturnType<S["read"]> { return source.read() as ReturnType<S["read"]>; }
      console.log(first(new Counter()) + 1, first(new Words()).length);
    `);
    expect(code).toContain("fn first<S: Source>(source: &mut S) -> S::Item {\n    source.read()\n}");
  });

  it("add a where clause for a copied item, and share it with the callers", () => {
    const code = rust(SOURCES + `
      function pair<S extends Source<unknown>>(source: S): ReturnType<S["read"]>[] {
        const item = source.read() as ReturnType<S["read"]>;
        return [item, item];
      }
      function count<R extends Source<unknown>>(source: R): int { return pair(source).length + source.size(); }
      console.log(count(new Counter()));
    `);
    expect(code).toContain("fn pair<S: Source>(source: &mut S) -> Vec<S::Item> where S::Item: Clone {");
    expect(code).toContain("fn count<R: Source>(source: &mut R) -> i32 where R::Item: Clone {");
  });

  it("are the type itself once the source is known", () => {
    const code = rust(SOURCES + `
      function first<S extends Source<unknown>>(source: S): ReturnType<S["read"]> { return source.read() as ReturnType<S["read"]>; }
      const n: int = first(new Counter());
      const w: string = first(new Words());
      console.log(n, w);
    `);
    expect(code).toContain("let n: i32 = first");
    expect(code).toContain("let w: String = first");
  });

  it("explain what is refused", () => {
    expect(compileError(SOURCES + 'function f<S extends Source<unknown>>(s: S): ReturnType<S["nope"]> { return s.read(); }').message)
      .toContain("S has no method nope");
    expect(compileError(SOURCES + 'const x: ReturnType<Counter["read"]> = 1;').message)
      .toContain("ReturnType reads a method of a type parameter");
    expect(compileError("interface G<T> { read(): T; }\nfunction f<S extends G<unknown>>(s: S): int { return 1; }").message)
      .toContain("unknown stands for an associated type: T of G is not one");
    expect(compileError("const x: unknown = 1;").message).toContain("the type `unknown` is not allowed");
  });

  native("give the output of Node.js", async () => {
    const file = "examples/projections.ts";
    const r = compileAndRun(readFileSync(file, "utf8"));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1 2 3 a aa aaa\n3 2\n" });
    expect(node.stdout).toBe(r.stdout);
  });
});
