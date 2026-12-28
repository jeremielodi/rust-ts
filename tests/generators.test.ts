import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { runRust, compileError, hasRustc, rust } from "./helpers.js";

const compileAndRun = (source: string) => runRust(rust(source), "release", "2021");
const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/generators.ts", "utf8");

it("uses a state machine for scalar loops and a coroutine for owned collections", () => {
  const code = rust(example);
  expect(code).toContain("impl Iterator for GeneratorState");
  expect(code).toContain("RustTsGenerator::coroutine");
  expect(code).not.toContain("tokio::");
});

native("matches Node for loops, continue, spread and strings", () => {
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "examples/generators.ts"], { encoding: "utf8" });
  expect(compileAndRun(example)).toMatchObject({ stdout, code: 0, warnings: "" });
});

native("runs lazily, resumes after yield and drops an infinite loop on break", () => {
  const run = compileAndRun(`
    function* stream(): Generator<int> {
      console.log("start");
      let i = 0;
      while (true) {
        yield i;
        console.log("resume");
        i++;
      }
    }
    const values = stream();
    console.log("before");
    for (const value of values) {
      console.log(value);
      if (value === 1) break;
    }
  `);
  expect(run).toMatchObject({ stdout: "before\nstart\n0\nresume\n1\n", code: 0, warnings: "" });
});

native("collects named iterators once, like a hand-written Rust range", () => {
  const run = compileAndRun(`
    function* range(end: int): Generator<int> {
      for (let i = 0; i < end; i++) yield i;
    }
    const it = range(5);
    const first = Array.from(it);
    const second = [...it];
    console.log(first.join(","), second.length);
  `);
  const reference = runRust(`fn main() {
    let mut it = 0..5;
    let first: Vec<_> = it.by_ref().map(|n| n.to_string()).collect();
    println!("{} {}", first.join(","), it.count());
  }`);
  expect(run).toMatchObject({ stdout: reference.stdout, code: 0, warnings: "" });
});

native("suspends inside try and stops at a bare return", () => {
  expect(compileAndRun(`
    function* guarded(n: int): Generator<int> {
      try { yield n; if (n === 1) return; yield 2; }
      catch (error) { console.log("caught"); }
    }
    for (const value of guarded(1)) console.log(value);
  `)).toMatchObject({ stdout: "1\n", code: 0, warnings: "" });
});

it("rejects mismatched yields and delegated yields", () => {
  expect(compileError('function* f(): Generator<int> { yield "bad"; }').message).toMatch(/yielded value/);
  expect(compileError("function* f(): Generator<int> { yield* f(); }").message).toMatch(/yield\*/);
});
