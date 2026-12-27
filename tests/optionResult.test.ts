// P7-3: Option and Result combinators, and errors converted by `static from`.

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

const HELPERS = `
function find(names: string[], prefix: string): Option<string> {
  for (const n of names) {
    if (n.startsWith(prefix)) return Some(n);
  }
  return None;
}
function parsePort(text: string): Result<int, string> {
  const n = parseInt(text).unwrapOr(-1);
  if (n < 1 || n > 65535) return Err("bad port " + text);
  return Ok(n);
}
function half(n: int): Option<int> {
  if (n % 2 === 0) return Some(n / 2);
  return None;
}
const names = ["Ada", "Grace", "Linus"];
`;

it("emits the Rust combinators, borrowing what is read again", () => {
  const out = rust(HELPERS + `
    const ada = find(names, "A");
    console.log(ada.map(n => n.length).unwrapOr(0), ada.isSomeAnd(n => n === "Ada"));
    console.log(find(names, "Z").okOr("missing").isErr(), find(names, "Z").unwrapOrElse(() => "x"));
    console.log(Some(8).andThen(n => half(n)).unwrapOrDefault(), ada.unwrap());
    const good = parsePort("80");
    console.log(good.isOkAnd(p => p === 80), good.mapErr(e => e.length).unwrap());
    console.log(good.orElse(e => parsePort("81")).unwrap());
  `);
  // ada is used again: map reads it through as_ref() instead of cloning it.
  expect(out).toContain("ada.as_ref().map(|n: &String| n.encode_utf16().count() as i32).unwrap_or(0)");
  expect(out).toContain("ada.as_ref().is_some_and(|n: &String| n == \"Ada\")");
  // A literal error is built only when the value is missing.
  expect(out).toContain(".ok_or_else(|| String::from(\"missing\"))");
  expect(out).toContain(".unwrap_or_else(|| String::from(\"x\"))");
  expect(out).toContain("Some(8).and_then(|n: i32| half(n)).unwrap_or_default()");
  expect(out).toContain("good.as_ref().is_ok_and(|&p: &i32| p == 80)");
  expect(out).toContain(".map_err(|e: String| e.encode_utf16().count() as i32)");
  // An unused parameter is `_`, so rustc does not warn.
  expect(out).toContain(".or_else(|_: String| parse_port(\"81\"))");
});

native("computes what the Rust methods compute", () => {
  const r = compileAndRun(HELPERS + `
    const ada = find(names, "A");
    const none = find(names, "Z");
    console.log(ada.map(n => n + "!").unwrapOr("none"), none.map(n => n.length).unwrapOr(0));
    console.log(Some(8).andThen(n => half(n)).andThen(n => half(n)).unwrapOr(-1), Some(6).andThen(n => half(n)).andThen(n => half(n)).unwrapOr(-1));
    console.log(ada.filter(n => n.length > 5).isSome(), ada.isSomeAnd(n => n.startsWith("A")));
    console.log(none.okOr("missing").unwrapErr(), none.or(Some("other")).unwrap(), none.orElse(() => find(names, "L")).unwrap());
    const zero: Option<int> = None;
    console.log(zero.unwrapOrDefault(), ada.unwrap());
    const good = parsePort("8080");
    const bad = parsePort("x");
    console.log(good.map(p => p + 1).unwrap(), bad.mapErr(e => e.length).unwrapErr());
    console.log(bad.orElse(e => parsePort("80")).unwrap(), good.ok().isSome(), bad.err().unwrap());
    console.log(bad.unwrapOrElse(e => e.length), bad.unwrapOrDefault(), bad.expectErr("should fail"));
    console.log(good.isOkAnd(p => p === 8080), bad.isErrAnd(e => e.startsWith("bad")), good.unwrap(), bad.isErr());
    const pair = find(names, "G").map(t => [t, t]);
    console.log(pair.unwrap().length);
  `);
  expect(r).toMatchObject({
    warnings: "", code: 0,
    stdout: "Ada! 0\n2 -1\nfalse true\nmissing other Linus\n0 Ada\n8081 10\n80 true bad port x\n10 0 bad port x\ntrue true 8080 true\n2\n",
  });
});

native("converts errors in .try() through a static from method", () => {
  const r = compileAndRun(readFileSync("examples/optionResult.ts", "utf8"));
  expect(r.rust).toContain("impl From<String> for ConfigError {\n    fn from(value: String) -> Self {\n        ConfigError::from(&value)");
  expect(r).toMatchObject({
    warnings: "", code: 0,
    stdout: "4\ntrue true\nlocalhost\nshop\n3\n8081 15\n80 0\ntrue bad port eighty\ntrue true\nport 8080\nconfig: missing host\n",
  });
});

it.each([
  ["const o: Option<int> = Some(1);\nconsole.log(o.map(5).unwrap());", "`map` takes an arrow function"],
  ["const o: Option<int> = Some(1);\nconsole.log(o.andThen(n => n + 1).unwrap());", "the arrow function of `andThen` must give an Option, not `i32`"],
  ["const o: Option<int> = Some(1);\nconsole.log(o.okOr().isOk());", "`okOr` expects 1 argument(s), 0 given"],
  ["const o: Option<int> = Some(1);\nconsole.log(o.mapErr(e => e).isSome());", "has no method `mapErr`"],
  ["function f(r: Result<int, int>): Result<int, string> { const v = r.try(); return Ok(v); }", "mismatched error type"],
])("diagnoses %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});

it("keeps the mismatch error when the target error type has no matching from", () => {
  expect(() => rust(`
    class AppError {
      message: string;
      constructor(message: string) { this.message = message; }
      static from(code: int): AppError { return new AppError("code"); }
    }
    function f(r: Result<int, string>): Result<int, AppError> { const v = r.try(); return Ok(v); }
  `)).toThrow("mismatched error type: `String` propagated in a function that returns `AppError` errors");
});
