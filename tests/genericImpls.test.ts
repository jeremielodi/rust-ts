// P8-3, P8-5b and P8-5c2 follow-ups: @blanket with generic interfaces, operators and inferred bounds,
// operators between two classes, generic methods of abstract classes, kinds as class parameters.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const SHOW = "interface Show { show(): string; }\n";

describe("implementations for many types: generated code", () => {
  const code = compile(readFileSync("examples/genericImpls.ts", "utf8"), "examples/genericImpls.ts");
  it.each([
    "impl<T, S: Source<T>> Pairs<T> for S {",
    "impl<T: Priced> Bill for T where for<'a> &'a T: std::ops::Add<&'a Vat, Output = T> {",
    "<Counter as Pairs<i32>>::pair(",
    "impl std::ops::Add<&Vat> for &Price {",
    "struct Shelf<C: Container> {",
    "kept: C::F<String>,",
  ])("writes %s", line => { expect(code).toContain(line); });

  it("adds the bounds that the body needs", () => {
    expect(rust(SHOW + `interface Log { log(): string; }
/** @blanket Log */
function log<T extends Show>(value: T): string { const kept = [value, value]; return kept[1].show(); }
class A implements Show { show(): string { return "a"; } }
console.log(log(new A()));`)).toContain("impl<T: Show + Clone> Log for T {");
  });

  it.each([
    ["type parameters that the interface does not have", SHOW + "interface Log { log(): string; }\n/** @blanket Log */\nfunction log<U, T extends Show>(value: T): string { return value.show(); }", "the type parameters of @blanket Log are those of Log, and T"],
    ["a text as operand", "function f<T extends Add<string, T>>(a: T): T { return a.add(\"x\"); }", "the operand of Add is T, a class or a number"],
  ])("refuses %s", (_, source, message) => { expect(() => rust(source)).toThrow(message); });
});

describe("implementations for many types: native", () => {
  native("gives the output of Node.js", async () => {
    const file = "examples/genericImpls.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toBe("3-3 120 cents\naa 22\nink\n");
  });

  native("adds a list of another class through a type parameter", async () => {
    const source = `class Vat { rate: int; constructor(rate: int) { this.rate = rate; } }
class Price implements Add<Vat, Price>, AddAssign<Vat> { c: int; constructor(c: int) { this.c = c; } add(v: Vat): Price { return new Price(this.c + v.rate); } addAssign(v: Vat): void { this.c += v.rate; } }
function all<T extends Add<U, T>, U>(x: T, us: U[]): T { let r = x; for (const u of us) r = r.add(u); return r; }
function bump<T extends AddAssign<Vat>>(x: T, v: Vat): void { x.addAssign(v); }
let p = new Price(5); bump(p, new Vat(2)); console.log(all(p, [new Vat(1), new Vat(3)]).c, p.c);`;
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: "11 7\n" });
  });
});
