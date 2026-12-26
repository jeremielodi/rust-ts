import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CompileError } from "../src/diagnostics.js";
import { parse } from "../src/parser.js";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const e2e = hasRustc() ? it : it.skip;

function parseError(src: string): CompileError {
  try {
    parse(src);
  } catch (e) {
    if (e instanceof CompileError) return e;
    throw e;
  }
  throw new Error("an error was expected");
}

describe("Option / Result", () => {
  it("Some / None / Ok / Err with the expected type", () => {
    const out = rust(`
      function f(b: boolean): Result<string, string> { if (b) { return Ok("yes"); } return Err("no"); }
      function g(b: boolean): Option<double> { if (b) { return Some(2); } return None; }`);
    expect(out).toContain('return Ok(String::from("yes"));');
    expect(out).toContain('Err(String::from("no"))');
    expect(out).toContain("return Some(2.0);");
    expect(out).toContain("    None\n");
  });

  it("annotated variable", () => {
    expect(rust("function main() { const r: Option<int> = None; }")).toContain("let r: Option<i32> = None;");
  });

  it("methods: unwrap, unwrapOr, expect, isSome, isErr", () => {
    const out = rust(`
      function f(o: Option<int>, r: Result<int, string>): int {
        if (o.isSome() && r.isErr()) { return o.unwrap(); }
        return o.unwrapOr(0) + r.expect("r must succeed");
      }`);
    expect(out).toContain("o.is_some() && r.is_err()");
    expect(out).toContain("return o.unwrap();");
    expect(out).toContain('o.unwrap_or(0) + r.expect("r must succeed")');
  });

  it(".try() → ?", () => {
    const out = rust(`
      function d(a: int, b: int): Result<int, string> { if (b == 0) { return Err("zero"); } return Ok(a / b); }
      function c(): Result<int, string> { const x = d(1, 2).try(); return Ok(d(x, 1).try() + 1); }`);
    expect(out).toContain("let x = d(1, 2)?;");
    expect(out).toContain("Ok(d(x, 1)? + 1)");
  });

  it("console.log of an Option shows the value or undefined, as JavaScript", () => {
    expect(rust("function main() { const o: Option<int> = Some(1); console.log(o); }")).toContain('println!("{}", crate::rust_ts_shown(&o));');
  });
});

describe("match", () => {
  it("statement: no `;`, unused binding → `_`", () => {
    const out = rust(`
      function f(r: Result<int, string>) {
        match(r, { Ok: (v) => console.log("ok"), Err: (e) => console.log(e) });
        console.log("end");
      }`);
    expect(out).toContain('    match r {\n        Ok(_) => println!("ok"),\n        Err(e) => println!("{e}"),\n    }\n    println!("end");');
  });

  it("expression with a block arm: the final return becomes the value", () => {
    const out = rust(`
      function f(o: Option<int>): int {
        const x = match(o, { Some: (v) => v * 2, None: () => { console.log("empty"); return 0; } });
        return x;
      }`);
    expect(out).toContain("let x = match o {\n        Some(v) => v * 2,\n        None => {\n            println!(\"empty\");\n            0\n        }\n    };");
  });

  it("matches integer, boolean and borrowed string literals", () => {
    expect(rust('function f(n: int): string { return match(n, { 1: () => "one", _: () => "other" }); }')).toContain(
      'match n {\n        1 => String::from("one"),\n        _ => String::from("other"),\n    }',
    );
    expect(rust("function f(b: boolean): int { return match(b, { true: () => 1, false: () => 0 }); }")).toContain("match b {\n        true => 1,\n        false => 0,\n    }");
    expect(rust('function f(s: string): int { return match(s, { "a": () => 1, _: () => 0 }); }')).toContain('match s {\n        "a" => 1,');
  });

  it("`_: (x) =>` binds the whole value", () => {
    expect(rust("function f(n: int): int { return match(n, { 0: () => 1, _: (k) => k * 2 }); }")).toContain("k => k * 2,");
  });

  it("nested match as a return value", () => {
    const out = rust(`
      function f(o: Option<Option<int>>): int {
        return match(o, { Some: (i) => match(i, { Some: (v) => v, None: () => 0 }), None: () => -1 });
      }`);
    expect(out).toContain("Some(i) => match i {\n            Some(v) => v,\n            None => 0,\n        },");
  });

  e2e("end of step 4 test: examples/divide.ts compiles and runs", () => {
    const r = compileAndRun(readFileSync("examples/divide.ts", "utf8"));
    expect(r.stdout).toBe("10 / 2 = 5\nerror: division by zero\n8 true\ntuesday another day\n");
    expect(r.stderr).toBe("computation failed\n");
    expect(r.warnings).toBe("");
  });

  e2e(".try() propagation end to end", () => {
    const r = compileAndRun(`
      function parse(s: string): Result<int, string> {
        return match(s, { "one": () => Ok(1), "two": () => Ok(2), _: () => Err("unknown: " + s) });
      }
      function sum(a: string, b: string): Result<int, string> {
        return Ok(parse(a).try() + parse(b).try());
      }
      function main(): int {
        match(sum("one", "two"), { Ok: (v) => console.log(v), Err: (e) => console.log(e) });
        match(sum("one", "three"), { Ok: (v) => console.log(v), Err: (e) => console.log(e) });
        return sum("two", "two").unwrapOr(0);
      }`);
    expect(r.stdout).toBe("3\nunknown: three\n");
    expect(r.code).toBe(4);
    expect(r.warnings).toBe("");
  });
});

describe("clear errors", () => {
  const cases: [string, string, string, string?][] = [
    ["non-exhaustive match (None)", "function f(o: Option<int>) { match(o, { Some: (v) => console.log(v) }); }", "case `None` is missing", "None: () =>"],
    ["non-exhaustive match (literals)", "function f(n: int) { match(n, { 1: () => console.log(1) }); }", "add a `_` arm"],
    ["`_` not last", "function f(n: int) { match(n, { _: () => console.log(0), 1: () => console.log(1) }); }", "must be the last one"],
    ["Some arm on a Result", "function f(r: Result<int, string>) { match(r, { Ok: (v) => console.log(v), Some: (x) => console.log(x), _: () => console.log(0) }); }", "is impossible in a match on a `Result`"],
    ["subject of the wrong type", "function f(n: int) { match(n, { Ok: (v) => console.log(v), Err: (e) => console.log(e) }); }", "expects a `Result`, but the value has type `i32`"],
    ["literal of the wrong type", 'function f(n: int) { match(n, { "a": () => console.log(1), _: () => console.log(0) }); }', "does not match type `i32`"],
    ["match on a double", "function f(x: double) { match(x, { 1: () => console.log(1), _: () => console.log(0) }); }", "floating-point number"],
    ["Option matched with literals", "function f(o: Option<int>) { match(o, { 1: () => console.log(1), _: () => console.log(0) }); }", "is matched with its cases", "Some: (x)"],
    [".try() in a void function", "function d(): Result<int, string> { return Ok(1); } function main() { const x = d().try(); }", "requires `main` to return a Result", "match(...)"],
    [".try() with a different error type", "function d(): Result<int, string> { return Ok(1); } function f(): Result<int, int> { return Ok(d().try()); }", "mismatched error type"],
    [".try() on an int", "function f(): Option<int> { const x: int = 1; return Some(x.try()); }", "applies to an `Option` or `Result` value"],
    ["return in the middle of an arm", "function f(o: Option<int>): int { return match(o, { Some: (v) => { if (v > 0) { return 1; } return 2; }, None: () => 0 }); }", "`return` in the middle of a match arm"],
    ["block arm without a value", "function f(o: Option<int>): int { return match(o, { Some: (v) => { console.log(v); }, None: () => 0 }); }", "must end with `return value`"],
    ["value ignored in a match statement", "function f(o: Option<int>) { match(o, { Some: (v) => v + 1, None: () => console.log(0) }); }", "is not used"],
    ["let without a type for None", "function main() { let r = None; }", "cannot infer the full type", "let r: Option<int>"],
    ["Some where an int is expected", "function f(): int { return Some(1); }", "is a `Option`, but a `i32` is expected"],
    ["isOk on an Option", "function f(o: Option<int>): boolean { return o.isOk(); }", "only exists on `Result`"],
    ["unknown method on Option", "function f(o: Option<int>): int { return o.getOrElse(1); }", "has no method `getOrElse`", "unwrapOr"],
  ];
  for (const [name, src, msg, hint] of cases) {
    it(name, () => {
      const e = compileError(src);
      expect(e.message).toContain(msg);
      if (hint) expect(e.hint).toContain(hint);
    });
  }

  it("unknown arm (parser)", () => {
    const e = parseError("match(x, { Foo: () => 1 });");
    expect(e.message).toContain("unknown match arm `Foo`");
    expect(e.hint).toContain("Some, None, Ok, Err");
  });

  it("None takes no value (parser)", () => {
    expect(parseError("match(x, { None: (v) => 1 });").hint).toContain("None: () =>");
  });

  it("duplicate arm (parser)", () => {
    expect(parseError("match(x, { Ok: (v) => 1, Ok: (w) => 2 });").message).toContain("appears twice");
  });

  it("invalid syntax (parser)", () => {
    expect(parseError("match(x) { Ok(v) => 1 }").hint).toContain("match(value, {");
  });
});
