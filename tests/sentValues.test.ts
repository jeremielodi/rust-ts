// P8-4 follow-up: the value of a yield, given by next(x).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileError, hasRustc, runRust, rust } from "./helpers.js";

const run = (source: string) => runRust(rust(source), "debug", "2021");
const objects = `// A running average: each next(x) gives a number and reads the new mean.
function* average(): Generator<double, void, double> {
  let sum = 0.0;
  let count = 0.0;
  let mean = 0.0;
  while (true) {
    // the value given to next()
    const x = yield mean;
    sum += x; // added
    count += 1;
    mean = sum / count;
  }
}
const it = average();
it.next();
console.log(it.next(4).value, it.next(8).value);
const r = it.next(3);
if (!r.done) console.log(r.value);

function* total(start: int): Generator<int, void, int> { let t = start; while (t < 100) t += yield t; }
const acc = total(10);
console.log(acc.next().value, acc.next(5).value, acc.next(60).value, acc.next(50).done, acc.next(1).done);

interface Command { name: string; amount: int; }
function* account(owner: string): Generator<string, void, Command> {
  let balance = 0;
  try {
    let c = yield owner + " ready";
    while (c.name !== "stop") {
      if (c.name === "add") balance += c.amount;
      else balance -= c.amount;
      c = yield \`\${owner}: \${balance}\`;
    }
    yield "stopped";
  } finally { console.log("closed", balance); }
}
const a = account("Ann");
console.log(a.next().value);
const cmd: Command = { name: "add", amount: 50 };
console.log(a.next(cmd).value, cmd.amount);
console.log(a.next({ name: "take", amount: 20 }).value);
console.log(a.next({ name: "stop", amount: 0 }).value);
a.return();
console.log(a.next(cmd).done);
`;
const shapes = `function* counter(): Generator<int, void, boolean | undefined> {
  let i = 0;
  while (i < 6) { const reset = yield i; if (reset) i = 0; else i++; }
}
const c = counter(); const no: boolean | undefined = undefined;
console.log(c.next().value, c.next().value, c.next(true).value, c.next(false).value, c.next(no).value);
for (const x of c) { console.log("loop", x); if (x === 4) break; }
console.log(c.next().done);
console.log([...counter()].length);
function* echo<T>(first: T): Generator<T, void, T> { let v = first; while (true) v = yield v; }
const e = echo("a"); e.next();
console.log(e.next("b").value, e.next("c").value);
function drive(g: Generator<int, void, int>, xs: int[]): int { let last = 0; g.next(); for (const x of xs) { const r = g.next(x); if (!r.done) last = r.value; } return last; }
function* sums(): Generator<int, void, int> { let s = 0; while (true) { const n = yield s; s += n; } }
console.log(drive(sums(), [1, 2, 3]));
function* pairs(): Generator<string, void, string[]> { let out = ""; while (true) { const words = yield out; out = words.join("-"); } }
const p = pairs(); p.next(); const ws = ["x", "y"]; console.log(p.next(ws).value, ws.length);
class Meter { base: int = 5; *read(): Generator<int, void, int> { let n = this.base; while (true) { const d = yield n; n += d; } } }
const m = new Meter().read(); m.next(); console.log(m.next(2).value, m.next(3).value);
function* mixed(): Generator<int, void, int> { yield 1; yield 2; const z = yield 3; yield z * 2; }
const q = mixed(); q.next(); q.next(9); q.next(9); console.log(q.next(21).value);
`;

const fast = `
interface Delta { amount: int; }
function* totals(start: int): Generator<int, void, Delta> {
  let t = start;
  while (true) { const d = yield t; t += d.amount; }
}
const totalsIt = totals(10);
console.log(totalsIt.next().value, totalsIt.next({amount: 7}).value, totalsIt.next({amount: 2}).value);
function* repeat(): Generator<string, void, string> {
  while (true) { const text = yield "ready"; yield text; }
}
const words = repeat();
console.log(words.next().value, words.next("hello").value, words.next().value, words.next("bye").value);
`;

describe("the value of a yield", () => {
  it("keeps scalar parameter copies and short-lived inputs on the machine", () => {
    expect(rust(fast).match(/RustTsExchange::machine\(GeneratorState/g)).toHaveLength(2);
  });
  it("stores owned values across suspensions", () => {
    expect(rust(persistent).match(/RustTsExchange::machine\(GeneratorState/g)).toHaveLength(4);
    expect(rust(persistent)).toContain(".take().unwrap()");
  });
  it("moves a value that is replaced immediately on resume", () => {
    const code = rust(persistent).split("fn relay(")[1]!.split("RustTsExchange::machine(")[0]!;
    expect(code).toContain("return Some(self.v1.take().unwrap())");
    expect(code).not.toContain(".clone()");
  });
  it("reads what next() gave", () => {
    const code = rust(objects);
    expect(code).toContain("fn average() -> RustTsExchange<f64, f64> {");
    expect(code).toContain("RustTsExchange::machine(GeneratorState {");
    expect(code).toMatch(/rust_ts_yield\.send\([^\n]+\n?[^;]*;\s+(\}\s+)?(let mut )?c = rust_ts_sent\.received\(\);/);
    expect(code).toContain("it.send(None);");
    expect(code).toContain("it.send(Some(4.0))");
  });

  it("leaves the other generators as they were", () => {
    expect(rust("function* a(): Generator<int> { yield 1; }\nfor (const x of a()) console.log(x);")).not.toContain("RustTsExchange");
  });

  const G = "function* g(): Generator<int, void, int> { const x = yield 1; console.log(x); }\n";
  const A = "async function* g(): AsyncGenerator<int, void, int> { const x = yield 1; yield x; }\n";
  it.each([
    ["a generator without the type", "function* g(): Generator<int> { const x = yield 1; }", "the generator must declare its type"],
    ["an invalid final value", 'function* g(): Generator<int, int, int> { yield 1; return "bad"; }', "mismatched types for the final value"],
    ["a loop that gives nothing", G + "for (const y of g()) console.log(y);", "a loop gives no value to the generator"],
    ["incompatible delegation", G + "function* h(): Generator<int, void, string> { yield* g(); }", "yield* requires compatible next() input types"],
    ["missing delegated input", G + "function* h(): Generator<int, void, int | undefined> { yield* g(); }", "yield* requires compatible next() input types"],
    ["a value of another type", G + 'const it = g();\nit.next("s");', "mismatched types for the value of next()"],
    ["an untyped async input", "async function* g(): AsyncGenerator<int> { const x = yield 1; }", "declare AsyncGenerator<T, void, N>"],
    ["a missing await", A + "async function main(): Promise<void> { const it = g(); it.next(); }", "async calls must be awaited"],
    ["a wrong async input", A + 'async function main(): Promise<void> { const it = g(); await it.next("bad"); }', "mismatched types for the value of next()"],
    ["a required input in for await", A + "async function main(): Promise<void> { for await (const n of g()) console.log(n); }", "a loop gives no value"],
  ])("refuses %s", (_, source, message) => {
    expect(compileError(source).message).toContain(message);
  });
});

const persistent = fast.replace("yield text;", 'yield "waiting"; yield text;') + `
interface Packet { name: string; size: int; }
function* relay(first: Packet): Generator<Packet, void, Packet> {
  let current = first;
  while (true) current = yield current;
}
const packets = relay({name: "a", size: 1});
console.log(packets.next().value.name, packets.next({name: "b", size: 2}).value.name);
const packet = packets.next({name: "c", size: 3});
if (!packet.done) console.log(packet.value.size);
function* greeting(start: string): Generator<string, void, string> {
  yield start;
  const reply = yield start;
  yield reply;
}
const g = greeting("hi");
console.log(g.next().value, g.next("ignored").value, g.next("ok").value, g.next().done);
`;

describe.skipIf(!hasRustc())("the value of a yield: native", () => {
  it("reports the final value once, and excludes it from iteration", () => {
    expect(run(`
      function* count(completion: int): Generator<int, int> { yield 1; return completion; }
      const it = count(42);
      const a = it.next();
      const b = it.next();
      console.log(a.value, a.done, b.value, b.done, it.next().value, it.next().done);
      for (const n of count(42)) console.log(n);
      function* finish(): Generator<int, string, int> {
        const n = yield 3;
        if (n > 0) return "yes";
        return "no";
      }
      const f = finish(); f.next();
      const r = f.next(1);
      console.log(r.done, r.value);
      function* saved(): Generator<int, int> {
        try { yield 2; return 17; } finally { console.log("cleanup"); }
      }
      const savedIt = saved();
      const first = savedIt.next();
      if (!first.done) console.log(first.value);
      const { value, done } = savedIt.next();
      console.log(value, done);
    `)).toMatchObject({ code: 0, warnings: "", stdout: "1 false 42 true undefined true\n1\ntrue yes\n2\ncleanup\n17 true\n" });
  });
  it("suspends in expression order and unwinds an unfinished expression", () => {
    expect(run(`
      function* sums(): Generator<int, void, int> {
        try {
          const n = (yield 1) + (yield 2) * 3;
          yield n;
        } finally { console.log("end"); }
      }
      const a = sums();
      console.log(a.next().value, a.next(4).value, a.next(5).value);
      a.return();
      const b = sums(); b.next(); b.return();
    `)).toMatchObject({ code: 0, warnings: "", stdout: "1 2 19\nend\nend\n" });
  });
  it("forwards missing and owned inputs without reusing the previous value", () => {
    expect(run(`
      function* words(): Generator<string, void, string | undefined> {
        const a = yield "start";
        const b = yield a ?? "missing";
        yield b ?? "missing";
      }
      function* relay(): Generator<string, void, string | undefined> { yield* words(); }
      const it = relay();
      console.log(it.next("ignored").value, it.next("hello").value, it.next().value, it.next().done);
    `)).toMatchObject({ code: 0, warnings: "", stdout: "start hello missing true\n" });
  });
  it("forwards through nested delegates and closes the inner generator first", () => {
    expect(run(`
      function* inner(): Generator<int, void, int> {
        try {
          const n = yield 1;
          const m = yield n;
          yield m + n;
        } finally { console.log("inner"); }
      }
      function* middle(): Generator<int, void, int> { const child = inner(); yield* child; }
      function* outer(): Generator<int, void, int> {
        try { yield 0; yield* middle(); yield 99; }
        finally { console.log("outer"); }
      }
      const it = outer();
      console.log(it.next().value, it.next(42).value, it.next(3).value, it.next(5).value);
      it.return();
      console.log(it.next().done);
    `)).toMatchObject({ code: 0, warnings: "", stdout: "0 1 3 8\ninner\nouter\ntrue\n" });
  });
  it("moves and replaces owned values after resuming", () => {
    expect(run(persistent)).toMatchObject({ code: 0, warnings: "", stdout: "10 17 19\nready waiting hello ready\na b\n3\nhi hi ok true\n" });
  });
  it("resumes after consuming objects and forwarding text", () => {
    expect(run(fast)).toMatchObject({ code: 0, warnings: "", stdout: "10 17 19\nready hello ready bye\n" });
  });
  it("gives numbers and objects, and closes the generator", () => {
    expect(run(objects)).toMatchObject({ code: 0, warnings: "", stdout: "4 6\n5\n10 15 75 true true\nAnn ready\nAnn: 50 50\nAnn: 30\nstopped\nclosed 30\ntrue\n" });
  });

  it("accepts optional values, loops, type parameters, arrays and methods", () => {
    expect(run(shapes)).toMatchObject({ code: 0, warnings: "", stdout: "0 1 0 1 2\nloop 3\nloop 4\ntrue\n6\nb c\n6\nx-y 2\n7 10\n42\n" });
  });

  it("stops where JavaScript would read undefined", () => {
    const r = run("function* g(): Generator<int, void, int> { let n = 0; n = yield 1; console.log(n); }\nconst it = g();\nit.next();\nit.next();");
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("next() was called without the value that yield gives back");
  });

  it("prints what Node.js prints for examples/sentValues.ts", () => {
    const file = "examples/sentValues.ts";
    const stdout = execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(run(readFileSync(file, "utf8"))).toMatchObject({ code: 0, stdout, warnings: "" });
  });
});
