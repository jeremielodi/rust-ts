// P7-6: guards (when) and nested patterns in match.

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

native("matches nested string literals before guards without hiding surrounding names", () => {
  const run = compileAndRun(`
    function classify(o: Option<string>, matchedText: int): int {
      return match(o, {
        Some: {
          "admin": [when(() => matchedText > 0, () => matchedText), () => -1],
          _: () => 2
        },
        None: () => 0
      });
    }
    console.log(classify(Some("admin"), 5), classify(Some("admin"), 0), classify(Some("guest"), 5), classify(None, 5));
  `);
  expect(run).toMatchObject({ code: 0, stdout: "5 -1 2 0\n", warnings: "" });
});

it("flattens nested arms and lists of guarded arms into Rust patterns", () => {
  const out = rust(`
    function f(r: Result<Option<int>, string>): string {
      return match(r, {
        Ok: { Some: [when(n => n > 100, n => "large " + n), n => "small " + n], None: () => "none" },
        Err: (e) => e,
      });
    }`);
  expect(out).toContain([
    "    match r {",
    '        Ok(Some(n)) if n > 100 => format!("large {n}"),',
    '        Ok(Some(n)) => format!("small {n}"),',
    '        Ok(None) => String::from("none"),',
    "        Err(e) => e,",
    "    }",
  ].join("\n"));
});

it("binds the value used only by the test, and nests inside Err and under _", () => {
  const out = rust(`
    function f(o: Option<int>, limit: int): int {
      return match(o, { Some: [when(n => n > limit, () => limit), () => 0], _: () => -1 });
    }
    function g(r: Result<int, Option<string>>): string {
      return match(r, { Ok: (v) => "ok " + v, Err: { Some: (m) => m, None: () => "unknown" } });
    }
    function h(r: Result<Option<int>, string>): int {
      return match(r, { Ok: { Some: [when(n => n > 0, n => n)], _: () => 0 }, Err: () => -1 });
    }`);
  expect(out).toContain("Some(n) if n > limit => limit,\n        Some(_) => 0,\n        _ => -1,");
  expect(out).toContain('Err(Some(m)) => m,\n        Err(None) => String::from("unknown"),');
  expect(out).toContain("Ok(Some(n)) if n > 0 => n,\n        Ok(_) => 0,\n        Err(_) => -1,");
});

it("guards literal arms, the `_` arm, a statement match and a block arm", () => {
  const out = rust(`
    function label(code: int, strict: boolean): string {
      return match(code, {
        404: [when(() => strict, () => "strict"), () => "missing"],
        _: [when(c => c >= 500, c => "server " + c), (c) => "other " + c],
      });
    }
    function show(o: Option<int>) {
      match(o, { Some: [when(n => n > 1, n => console.log("big", n)), n => console.log(n)], None: () => console.log("none") });
    }
    function twice(o: Option<int>): int {
      return match(o, { Some: [when(n => n > 1, n => { console.log(n); return n * 2; }), () => 0], None: () => -1 });
    }`);
  expect(out).toContain('404 if strict => String::from("strict"),\n        404 => String::from("missing"),\n        c if c >= 500 => format!("server {c}"),\n        c => format!("other {c}"),');
  expect(out).toContain('Some(n) if n > 1 => println!("big {n}"),\n        Some(n) => println!("{n}"),\n        None => println!("none"),\n    }');
  expect(out).toContain("Some(n) if n > 1 => {\n            println!(\"{n}\");\n            n * 2\n        }\n        Some(_) => 0,");
});

it("tests a string value with when, and clones a subject used again", () => {
  const out = rust(`
    function f(o: Option<string>): string {
      const a = match(o, { Some: [when(s => s === "x", () => "X"), s => s], None: () => "" });
      return a + o.unwrapOr("");
    }
    function g(s: string, b: boolean): int {
      return match(s, { "a": [when(() => b, () => 1), () => 2], _: [when(x => x.length > 2, () => 3), () => 4] });
    }`);
  expect(out).toContain('let a = match o.clone() {\n        Some(s) if s == "x" => String::from("X"),\n        Some(s) => s,');
  expect(out).toContain('"a" if b => 1,\n        "a" => 2,\n        x if (x.encode_utf16().count() as i32) > 2 => 3,\n        _ => 4,');
});

it("checks exhaustiveness without the guarded arms, and level by level", () => {
  expect(compileError(`function f(r: Result<Option<int>, string>): int {
    return match(r, { Ok: { Some: (n) => n }, Err: () => -1 }); }`).message).toBe("non-exhaustive match: case `Ok(None)` is missing");
  expect(compileError(`function f(o: Option<int>): int {
    return match(o, { Some: [when(n => n > 0, n => n)], None: () => 0 }); }`).message)
    .toBe("non-exhaustive match: case `Some` is missing (the arms with when(...) do not count: end the list with an arm without it)");
  // Without a guard on the missing case, the message of a flat match is kept.
  const flat = compileError(`function f(o: Option<int>): int { return match(o, { Some: [when(n => n > 1, n => n), n => n] }); }`);
  expect(flat.message).toBe("non-exhaustive match: case `None` is missing");
  expect(flat.hint).toBe("add `None: () => ...` or `_: () => ...`");
  expect(compileError(`function f(r: Result<Option<int>, string>): int {
    return match(r, { Ok: { _: () => 0, Some: (n) => n }, Err: () => -1 }); }`).message).toBe("the `_` arm must be the last one");
});

it("checks the type at each level, and the type of the test", () => {
  expect(compileError(`function f(r: Result<int, string>): int {
    return match(r, { Ok: { Some: (n) => n, None: () => 0 }, Err: () => -1 }); }`).message)
    .toBe("this match expects a `Option` inside `Ok(_)`, but the value has type `i32`");
  expect(compileError(`function f(o: Option<int>): int { return match(o, { Some: [when(n => n + 1, n => n), n => n], None: () => 0 }); }`).message)
    .toBe("the test of `when` gives a `i32`, not a boolean");
});

it("refuses badly formed lists and nested arms", () => {
  const msg = (arms: string) => compileError(`function f(o: Option<int>): int { return match(o, ${arms}); }`).message;
  expect(msg("{ Some: [n => n, when(a => a > 1, a => a)], None: () => 0 }")).toBe("an arm without when(...) must be the last of its list");
  expect(msg("{ Some: [when(a => a > 1, b => b), n => n], None: () => 0 }")).toBe("the test and the arm of `when` name the value differently: a and b");
  expect(msg("{ Some: (n) => n, None: [when(x => x, () => 1), () => 0] }")).toBe("this arm gives no value to test");
  expect(msg("{ Some: [when(n => n > 1)], None: () => 0 }")).toBe("`when` takes a test and an arm, both arrow functions");
  expect(msg("{ Some: [], None: () => 0 }")).toBe("an empty list of arms");
  expect(msg("{ Some: (n) => n, None: { Some: () => 1 } }")).toBe("nested arms need a value to match: Some, Ok or Err");
  expect(msg("{ Some: { Some: () => 1, Some: () => 2 }, None: () => 0 }")).toBe("the arm Some appears twice");
  expect(msg("{ Some: [when(n => { return n > 1; }, n => n), n => n], None: () => 0 }")).toBe("the test of `when` is an expression");
});

native("runs the example without warnings", () => {
  const r = compileAndRun(readFileSync("examples/matchGuards.ts", "utf8"));
  expect(r.stdout).toBe([
    "-1 error: negative id",
    "0 not found",
    "5 small: 50",
    "42 large: 420",
    "A B C (12) absent",
    "ok missing (strict) missing server error 503 other 301",
    "welcome back hello Ana who are you?",
    "",
  ].join("\n"));
  expect(r.warnings).toBe("");
});

native("guards that read a String and a value moved by the arm compile and run", () => {
  const r = compileAndRun(`
    function shout(o: Option<string>): string {
      return match(o, { Some: [when(s => s.length > 3, s => s.toUpperCase()), s => s + "!"], None: () => "-" });
    }
    function main(): void {
      const list: Result<Option<string>, int>[] = [Ok(Some("hello")), Ok(Some("hi")), Ok(None), Err(7)];
      for (const r of list) {
        console.log(match(r, { Ok: { Some: (s) => shout(Some(s)), None: () => "none" }, Err: [when(c => c > 5, c => "big " + c), (c) => "code " + c] }));
      }
    }`);
  expect(r.stdout).toBe("HELLO\nhi!\nnone\nbig 7\n");
  expect(r.warnings).toBe("");
});

native("a guard that gives away a String binding clones it, since Rust only lends it to the guard", () => {
  const r = compileAndRun(`
    function keep(list: string[], s: string): boolean { list.push(s); return list.length > 1; }
    function main(): void {
      let names: string[] = ["a"];
      const o: Option<string> = Some("b");
      console.log(match(o, { Some: [when(s => keep(names, s), () => "kept"), s => s], None: () => "-" }), names.length);
    }`);
  expect(r.rust).toContain('Some(s) if keep(&mut names, s.to_owned()) => String::from("kept"),');
  expect(r.stdout).toBe("kept 2\n");
  expect(r.warnings).toBe("");
});
