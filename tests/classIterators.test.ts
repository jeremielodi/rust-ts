// P8-4a: class iterators of the TypeScript protocol (IterableIterator<T>, next(): IteratorResult<T>,
// [Symbol.iterator]() { return this; }) become impl Iterator; for...of, spreads and Array.from read them.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/classIterators.ts", "utf8");

const countdown = `
class Countdown implements IterableIterator<int> {
  n: int;
  constructor(start: int) { this.n = start; }
  next(): IteratorResult<int> {
    if (this.n === 0) return { value: undefined, done: true };
    this.n--;
    return { value: this.n + 1, done: false };
  }
  [Symbol.iterator]() { return this; }
}
`;

/** Node.js output of a program (written to a temporary file). */
function node(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-iterators-"));
  try {
    const file = join(dir, "main.ts");
    writeFileSync(file, source);
    return execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("class iterators: the generated code", () => {
  it("implements Iterator and reads the iterator in place", () => {
    const code = rust(example);
    expect(code).toContain("impl Iterator for Countdown {\n    type Item = i32;\n\n    fn next(&mut self) -> Option<i32> {");
    expect(code).toContain("impl Iterator for Numbered {\n    type Item = (i32, String);");
    expect(code).toContain("return None;");
    expect(code).toContain("Some(self.n + 1)");
    expect(code).toContain("fn sum_next(values: &mut Countdown, mut count: i32) -> i32 {");
    expect(code).toContain("for v in values.by_ref() {");
    expect(code).toContain("for i in Countdown::new(3) {");
    expect(code).toContain("for (position, word) in Numbered::new(words.clone()) {");
    expect(code).toContain("rest.by_ref().collect::<Vec<_>>()");
    expect(code).not.toContain("Symbol");
  });

  it("puts the bounds of a generic next() on the impl", () => {
    const code = rust(`
class Repeat<T> implements IterableIterator<T> {
  value: T;
  left: int;
  constructor(value: T, times: int) { this.value = value; this.left = times; }
  next(): IteratorResult<T> {
    if (this.left === 0) return { value: undefined, done: true };
    this.left--;
    return { value: this.value, done: false };
  }
  [Symbol.iterator]() { return this; }
}
console.log([...new Repeat("ab", 2)].join("-"));
`);
    expect(code).toContain("impl<T: Clone> Iterator for Repeat<T> {");
    expect(code).toContain("    fn next(&mut self) -> Option<T> {");
  });

  it("keeps a method named next in a class that is not an iterator", () => {
    const code = rust(`
class Ticket {
  n: int;
  constructor() { this.n = 0; }
  next(): int { this.n++; return this.n; }
}
let t = new Ticket();
console.log(t.next(), t.next());
`);
    expect(code).toContain("fn next(&mut self) -> i32 {");
    expect(code).not.toContain("impl Iterator");
  });
});

describe("class iterators: diagnostics", () => {
  it("asks for [Symbol.iterator]() that returns this", () => {
    expect(compileError(countdown.replace("  [Symbol.iterator]() { return this; }\n", "")).message)
      .toMatch(/needs \[Symbol\.iterator\]\(\) \{ return this; \}/);
    expect(compileError(countdown.replace("return this; }", "return new Countdown(1); }")).message)
      .toMatch(/\[Symbol\.iterator\]\(\) must return this/);
    expect(compileError(countdown.replace("[Symbol.iterator]()", "static [Symbol.iterator]()")).message)
      .toMatch(/public synchronous instance method without parameters/);
  });

  it("asks next() to return IteratorResult<T> literals", () => {
    expect(compileError(countdown.replace("next(): IteratorResult<int>", "next(): int | undefined")
      .replace("return { value: undefined, done: true }", "return undefined").replace("return { value: this.n + 1, done: false }", "return this.n + 1")).message)
      .toMatch(/next\(\) of an iterator returns IteratorResult<T>/);
    expect(compileError(countdown.replace("{ value: undefined, done: true }", "{ value: 0, done: true }") + "for (const i of new Countdown(1)) console.log(i);\n").message)
      .toMatch(/a finished iterator result has no value/);
    expect(compileError(countdown.replace("done: false", "done: this.n < 0") + "for (const i of new Countdown(1)) console.log(i);\n").message)
      .toMatch(/the done of an iterator result is true or false/);
    expect(compileError(countdown.replace("next(): IteratorResult<int> {", "next(n: int): IteratorResult<int> {")).message)
      .toMatch(/next\(\) of an iterator must be a public synchronous instance method without parameters/);
  });
});

describe.skipIf(!hasRustc())("class iterators: Node and native", () => {
  it("prints what Node.js prints for examples/classIterators.ts, without warnings", () => {
    const expected = execFileSync(process.execPath, ["--import", "tsx", "examples/classIterators.ts"], { encoding: "utf8" });
    expect(expected).toContain("11 4,3,2,1 0\n");
    expect(compileAndRun(example)).toMatchObject({ code: 0, warnings: "", stdout: expected });
  });

  it("reads generic iterators, endless iterators and iterator fields as Node.js does", () => {
    const source = `
class Repeat<T> implements IterableIterator<T> {
  value: T;
  left: int;
  constructor(value: T, times: int) { this.value = value; this.left = times; }
  next(): IteratorResult<T> {
    if (this.left === 0) return { value: undefined, done: true };
    this.left--;
    return { value: this.value, done: false };
  }
  [Symbol.iterator]() { return this; }
}
class Ones implements IterableIterator<int> {
  next(): IteratorResult<int> { return { value: 1, done: false }; }
  [Symbol.iterator]() { return this; }
}
class Reader {
  source: Ones;
  constructor() { this.source = new Ones(); }
  take(n: int): int {
    let total = 0;
    for (const x of this.source) { total += x; if (total >= n) break; }
    return total;
  }
}
console.log([...new Repeat("ab", 3)].join("-"), new Reader().take(4));
let r = new Reader();
console.log(r.take(2), r.take(3));
let pairs = new Repeat<[int, string]>([7, "seven"], 2);
for (const [n, name] of pairs) console.log(n, name);
console.log(Array.from(pairs).length);
`;
    expect(compileAndRun(source)).toMatchObject({ code: 0, warnings: "", stdout: node(source) });
  });
});
