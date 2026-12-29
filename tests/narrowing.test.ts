import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const TYPES = `interface Home { city?: string }
interface User { name: string; age?: int; nick?: string; home?: Home; count: int }
interface Link { value: int; next?: Link }
`;

/** The generated Rust of one function over the types above. */
function fn(source: string): string {
  const code = rust(TYPES + source);
  return code.slice(code.indexOf("\nfn ") + 1);
}

describe("narrowing of optional fields", () => {
  it("reads the value in the branch where it is present", () => {
    expect(fn("function f(u: User): int { if (u.age !== undefined) { return u.age; } return 0; }"))
      .toContain("if let Some(age) = u.age {\n        return age;");
    expect(fn("function f(u: User): string { if (u.nick) return u.nick; return u.name; }"))
      .toContain("if let Some(nick) = u.nick.as_deref().filter(|&nick| !nick.is_empty()) {");
    expect(fn("function f(l: Link): int { if (l.next !== undefined) { return f(l.next); } return l.value; }"))
      .toContain("if let Some(next) = l.next.as_deref() {\n        return f(next);");
  });

  it("reads the value after a guard", () => {
    expect(fn("function f(u: User): int { if (u.age === undefined) return 0; return u.age + 1; }"))
      .toContain("let Some(age) = u.age else {");
    expect(fn('function f(u: User): string { if (!u.nick) return "-"; return u.nick.toUpperCase() + u.nick; }'))
      .toContain("let Some(nick) = u.nick.as_deref().filter(|&nick| !nick.is_empty()) else {");
  });

  it("reads the value in an else branch, a ternary and a chain", () => {
    expect(fn("function f(u: User): int { return u.age === undefined ? 0 : u.age; }")).toContain("if let Some(age) = u.age { age } else { 0 }");
    expect(fn('function f(u: User): string { if (u.nick === undefined) { return "-"; } else { return u.nick; } }')).toContain("if let Some(nick) = u.nick.as_deref() {");
    expect(fn("function f(u: User): boolean { return u.age !== undefined && u.age > 17; }")).toContain("u.age.is_some_and(|age| age > 17)");
  });

  it("tests two values together", () => {
    expect(fn('function f(u: User): string { if (u.age !== undefined && u.nick !== undefined) return u.nick + u.age; return "-"; }'))
      .toContain("if let (Some(age), Some(nick)) = (u.age, u.nick.as_deref()) {");
    expect(fn('function f(a: int | undefined, b: int | undefined): int { if (a === undefined || b === undefined) return 0; return a * b; }'))
      .toContain("let (Some(a), Some(b)) = (a, b) else {");
  });

  it("cuts the test of a value inside another one", () => {
    const code = fn('function f(u: User): string { if (u.home === undefined || !u.home.city) return "-"; return u.home.city; }');
    expect(code).toContain("let Some(home) = u.home.as_ref() else {");
    expect(code).toContain("let Some(city) = home.city.as_deref().filter(|&city| !city.is_empty()) else {");
    expect(fn("function f(u: User): boolean { return u.home !== undefined && u.home.city !== undefined && u.home.city.length > 2; }"))
      .toContain("u.home.as_ref().is_some_and(|home| home.city.as_deref().is_some_and(|city| ");
  });

  it("keeps the value read before a change", () => {
    const code = fn('function f(u: User): string { if (u.nick === undefined) return "-"; const old = u.nick; u.nick = undefined; return old; }');
    expect(code).toContain("let Some(nick) = u.nick.clone() else {");
    expect(fn("function f(u: User): void { if (u.age !== undefined) { u.age += 1; } }"))
      .toContain("if let Some(age) = u.age {\n        u.age = Some(age + 1);");
    // Another field may change.
    expect(fn("function f(u: User): void { if (u.age !== undefined) { u.count += u.age; } }"))
      .toContain("if let Some(age) = u.age {\n        u.count += age;");
  });

  it("does not hide a variable of the same name", () => {
    expect(fn('function f(u: User): string { const nick = "a"; if (u.nick !== undefined) { return nick + u.nick; } return nick; }'))
      .toContain("if let Some(u_nick) = u.nick.as_deref() {");
  });

  it("leaves a field optional inside a function, as TypeScript does", () => {
    expect(fn("function f(u: User, xs: int[]): int[] { if (u.age === undefined) return xs; return xs.map(x => x * (u.age ?? 1)); }"))
      .toContain("u.age.unwrap_or(1)");
  });

  it("lets the code ask again whether the value is there", () => {
    const code = fn('function f(u: User): string { if (u.nick === undefined) return "-"; if (u.nick) return u.nick; return (u.nick ?? "x") + u.nick; }');
    expect(code).toContain("let Some(nick) = u.nick.as_deref() else {");
    expect(code).toContain("match u.nick.clone() {");
    expect(fn("function f(u: User): int { if (u.nick !== undefined) { return (u.nick?.length ?? 0) + u.nick.length; } return 0; }")).toContain("if let Some(nick)");
  });

  it("reads the value that was just assigned", () => {
    const code = fn('function f(u: User): string { if (u.nick === undefined) { u.nick = "a"; } return u.nick; }');
    expect(code).toContain("let Some(nick) = u.nick.as_deref() else { unreachable!() };");
    expect(fn('function f(n: string | undefined): int { let s = n; if (!s) s = "none"; return s.length; }')).toContain("let Some(s) = s.as_deref() else { unreachable!() };");
    // Read as an optional value, or never read: nothing is added.
    expect(rust("function g(n?: int): int { return n ?? 0; }\nlet t: int | undefined = undefined;\nt = 3;\nconsole.log(g(t));")).toContain("g(t)");
    expect(fn('function f(u: User): string { u.nick = "a"; return u.nick ?? "b"; }')).not.toContain("unreachable");
    expect(fn('function f(u: User): void { u.nick = "a"; }')).not.toContain("unreachable");
  });

  it("still refuses a method of the optional value itself", () => {
    expect(compileError(TYPES + "function f(u: User): string { return u.nick.toUpperCase(); }").message).toContain("`Option` has no method `toUpperCase`");
  });

  native.each(["examples/optionalFields.ts", "examples/cachedValues.ts"])("gives the output of Node.js for %s, without warnings", file => {
    const run = compileAndRun(readFileSync(file, "utf8"));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(node.status).toBe(0);
    expect(run.stdout).toBe(node.stdout);
    expect(run.warnings).toBe("");
  }, 60_000);
});
