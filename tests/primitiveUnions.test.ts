// Lot 1 of the parser limitations: named unions of primitive types (told apart by typeof) and const enums.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/primitiveUnions.ts", "utf8");

describe("unions of primitive types: the generated code", () => {
  it("declares an enum that prints its value", () => {
    const code = rust(example);
    expect(code).toContain("enum Key {\n    String(String),\n    Number(i32),\n}");
    expect(code).toContain("impl std::fmt::Display for Key {");
    expect(code).toContain('Key::String(value) => write!(f, "{value}"),');
    expect(code).toContain('let keys: Vec<Key> = vec![Key::String(String::from("alpha")), Key::Number(3), Key::String(String::from("be"))];');
  });

  it("narrows each branch of a typeof test, and the code after an early return", () => {
    const code = rust(example);
    // if ... return ...; then code that reads key: the code after holds the other variant.
    expect(code).toContain("fn label(key: &Key) -> String {\n    match key {\n        Key::String(key) => {\n            return key.to_uppercase();\n        }\n        &Key::Number(key) => {\n            return format!(\"#{key}\");");
    expect(code).toContain("        &Key::Number(key) => {\n            return key * 2;\n        }\n        Key::String(key) => {");
    expect(code).toContain("matches!(key, Key::String(_))");
  });

  it("compiles a const enum as an enum", () => {
    const code = rust(example);
    expect(code).toContain("enum Mode {\n    Read = 1,\n    Write = 2,\n}");
  });

  it("tests a union with if let when there is no else", () => {
    const code = rust(`
type Id = string | int;
function show(id: Id): void {
  if (typeof id === "string") console.log(id.length);
  console.log("done");
}
show("ab");
show(1);
`);
    expect(code).toContain("if let Id::String(id) = id {");
  });
});

describe("unions of primitive types: diagnostics", () => {
  it("refuses two types of the same kind for typeof", () => {
    expect(compileError("type N = int | double;\n").message).toMatch(/`int` and `double` are both a number for typeof/);
    expect(compileError("type S = string | char;\n").message).toMatch(/both a string for typeof/);
  });

  it("keeps refusing unions of literal types and unnamed unions", () => {
    expect(compileError('type A = "a" | "b";\n').message).toMatch(/unions of primitive types are not supported yet/);
    const inline = compileError("function f(x: int | string): void {}\n");
    expect(inline.message).toMatch(/unions of primitive types are not supported yet/);
    expect(inline.hint).toMatch(/type Id = string \| int/);
  });
});

describe.skipIf(!hasRustc())("unions of primitive types: Node and native", () => {
  it("prints what Node.js prints for examples/primitiveUnions.ts, without warnings", () => {
    const node = execFileSync(process.execPath, ["--import", "tsx", "examples/primitiveUnions.ts"], { encoding: "utf8" });
    expect(node).toBe("ALPHA 5 true\n#3 6 false\nBE 2 true\n7 7 alpha,3,be\nseven SEVEN\ntrue false 2\n");
    expect(compileAndRun(example)).toMatchObject({ code: 0, warnings: "", stdout: node });
  });

  it("runs booleans and doubles, negated tests and if let", () => {
    const source = `
type Flag = boolean | double;
type Id = string | int;
function describe(f: Flag): string {
  if (typeof f !== "boolean") return "weight " + f;
  return f ? "on" : "off";
}
function size(id: Id): int {
  let n = 0;
  if (typeof id === "string") n = id.length;
  return n;
}
const flags: Flag[] = [true, 2.5, false];
console.log(flags.map(describe).join(", "), size("abc"), size(4));
`;
    expect(compileAndRun(source)).toMatchObject({ code: 0, warnings: "", stdout: "on, weight 2.5, off 3 0\n" });
  });
});
