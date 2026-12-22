// `T | undefined` as Option<T>: Some/None where an Option is expected, `=== undefined`,
// and the narrowing of `if (x !== undefined)` and `if (x === undefined) { return; }`.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

describe("T | undefined", () => {
  it("is an Option<T>: a value becomes Some(value), undefined becomes None", () => {
    const code = rust(`
      function find(name: string): string | undefined {
        if (name === "a") {
          return "alpha";
        }
        if (name === "b") {
          return;
        }
        return undefined;
      }
      function count(n: int | undefined): int {
        return n ?? 0;
      }
      let t: int | undefined = undefined;
      t = 3;
      const s: string | undefined = "x";
      console.log(find("a") ?? "", count(t), count(undefined), s ?? "");
    `);
    expect(code).toContain("fn find(name: &str) -> Option<String> {\n    if name == \"a\" {\n        return Some(String::from(\"alpha\"));\n    }\n" +
      "    if name == \"b\" {\n        return None;\n    }\n    None\n}");
    expect(code).toContain("fn count(n: Option<i32>) -> i32 {");
    expect(code).toContain("let mut t: Option<i32> = None;\n    t = Some(3);");
    expect(code).toContain("let s: Option<String> = Some(String::from(\"x\"));");
    expect(code).toContain("count(t), count(None)");
  });

  it("passes a T | undefined parameter by value, like an optional parameter", () => {
    const code = rust(`
      function greet(name: string | undefined): string {
        return name ?? "nobody";
      }
      console.log(greet("Ada"), greet(undefined));
    `);
    expect(code).toContain("fn greet(name: Option<String>) -> String {");
    expect(code).toContain("greet(Some(String::from(\"Ada\"))), greet(None)");
  });

  it("accepts undefined in a ternary and in an optional field", () => {
    const code = rust(`
      interface Contact {
        name: string;
        email?: string;
      }
      function pick(flag: boolean): string | undefined {
        return flag ? "yes" : undefined;
      }
      const email = pick(false);
      const c: Contact = { name: "Ada", email: undefined };
      const d: Contact = { name: "Grace", email: email };
      console.log(c.name, d.name, c.email ?? "", d.email ?? "");
    `);
    expect(code).toContain("if flag { Some(String::from(\"yes\")) } else { None }");
    expect(code).toContain("Contact { name: String::from(\"Ada\"), email: None }");
    expect(code).toContain("Contact { name: String::from(\"Grace\"), email }");
  });

  it("tests a value against undefined with is_none and is_some", () => {
    const code = rust(`
      function find(name: string): string | undefined {
        return name === "a" ? "alpha" : undefined;
      }
      console.log(find("a") === undefined, find("b") !== undefined);
    `);
    expect(code).toContain("find(\"a\").is_none(), find(\"b\").is_some()");
  });
});

describe("narrowing of T | undefined", () => {
  it("binds the value in the branch of if (x !== undefined)", () => {
    const code = rust(`
      function label(a: string | undefined, n: int | undefined): string {
        if (a !== undefined) {
          return "a=" + a;
        } else if (n !== undefined) {
          return "n=" + (n + 1);
        }
        return "none";
      }
      console.log(label(undefined, 1));
    `);
    expect(code).toContain("    if let Some(a) = a.as_deref() {\n        return format!(\"a={a}\");\n    } else if let Some(n) = n {");
  });

  it("narrows after if (x === undefined) { return; } with let-else", () => {
    const code = rust(`
      function find(name: string): string | undefined {
        return name === "a" ? "alpha" : undefined;
      }
      function size(name: string): int {
        const found = find(name);
        // Nothing to measure.
        if (found === undefined) {
          return 0;
        }
        return found.length;
      }
      function twice(n: int | undefined): int {
        if (n === undefined) {
          return 0;
        }
        return n * 2;
      }
      console.log(size("a"), twice(4));
    `);
    expect(code).toContain("    // Nothing to measure.\n    let Some(found) = find(name) else {\n        return 0;\n    };\n    found.encode_utf16().count() as i32");
    expect(code).toContain("    let Some(n) = n else {\n        return 0;\n    };\n    n * 2");
  });

  it("refuses the comparisons and narrowings that TypeScript would not make", () => {
    expect(compileError("function f(x: int): boolean { return x === undefined; }").message).toMatch(/this value is never undefined/);
    expect(compileError(`
      function f(x: int | undefined): int {
        if (x === undefined) {
          return 0;
        }
        x = 3;
        return x;
      }
    `).message).toMatch(/`x` is modified: it cannot be narrowed after this test/);
    expect(compileError("function f(x: string | null): void {}").message).toMatch(/`null` and `undefined` are not allowed in rust-ts/);
  });

  it("still requires the arguments that have no Option type", () => {
    expect(compileError("function f(n: int, x?: int) {} f(undefined, 2);").message).toMatch(/required argument/);
  });
});

describe.skipIf(!hasRustc())("T | undefined: Node and native", () => {
  native("answers like Node.js", () => {
    const source = readFileSync("examples/optional.ts", "utf8");
    const node = execFileSync(process.execPath, ["--import", "tsx", "examples/optional.ts"], { encoding: "utf8" });
    const r = compileAndRun(source, "release", "examples/optional.ts");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: node });
  });
});
