// Step 26: threads (spawn / join) and Mutex<T> shared between threads.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

describe("threads: generated Rust", () => {
  it("moves captured values into the thread and joins it", () => {
    const out = rust("function sum(xs: int[]): int {\n  return xs.length;\n}\nconst xs = [1, 2];\nconst h = spawn(() => sum(xs));\nconsole.log(h.join());");
    expect(out).toContain("use std::thread;");
    expect(out).toContain("let h = thread::spawn(move || sum(&xs));");
    expect(out).toContain('println!("{}", h.join().unwrap());');
  });

  it("clones a captured value that is still used after spawn", () => {
    const out = rust("const xs = [1, 2];\nconst h = spawn(() => xs.length);\nconsole.log(h.join(), xs.length);");
    expect(out).toContain("let h = thread::spawn({\n        let xs = xs.clone();\n        move || xs.len() as i32\n    });");
  });

  it("clones a value captured from outside a loop on every iteration", () => {
    const out = rust("const xs = [1, 2];\nfor (let i = 0; i < 2; i++) {\n  const h = spawn(() => xs.length + i);\n  console.log(h.join());\n}");
    expect(out).toContain("let xs = xs.clone();");
  });

  it("takes a captured parameter by value", () => {
    const out = rust("function start(name: string, xs: int[]): JoinHandle<int> {\n  return spawn(() => xs.length + name.length);\n}\nconsole.log(start(\"a\", [1]).join());");
    expect(out).toContain("fn start(name: String, xs: Vec<i32>) -> thread::JoinHandle<i32> {\n    thread::spawn(move || (xs.len() as i32) + (name.encode_utf16().count() as i32))\n}");
    expect(out).toContain('start(String::from("a"), vec![1]).join().unwrap()');
  });

  it("maps Mutex<T> to Arc<Mutex<T>> with get, set, update and lock", () => {
    const out = rust("const m = new Mutex<int>(0);\nm.set(2);\nm.update(n => n + 1);\nconsole.log(m.get() * 2);\nconst xs = new Mutex<int[]>([]);\nxs.lock(items => items.push(1));\nconsole.log(xs.lock(items => items.length));");
    expect(out).toContain("use std::sync::Arc;\nuse std::sync::Mutex;");
    expect(out).toContain("let m = Arc::new(Mutex::new(0));");
    expect(out).toContain("*m.lock().unwrap() = 2;");
    expect(out).toContain("{\n        let mut guard = m.lock().unwrap();\n        let n = *guard;\n        *guard = n + 1;\n    }");
    expect(out).toContain("{ let snapshot = *m.lock().unwrap(); snapshot } * 2");
    expect(out).toContain("{\n        let mut guard = xs.lock().unwrap();\n        let items = &mut *guard;\n        items.push(1);\n    }");
    expect(out).toContain("let guard = xs.lock().unwrap();\n        let items = &*guard;\n        items.len() as i32");
  });

  it("takes a String out of the Mutex in update instead of cloning it", () => {
    const out = rust('const m = new Mutex<string>("a");\nm.update(s => s + "!");');
    expect(out).toContain("let s = std::mem::take(&mut *guard);");
  });

  it("shares a Mutex with each thread through an Arc clone", () => {
    const out = rust("const hits = new Mutex<int>(0);\nconst h = spawn(() => hits.update(n => n + 1));\nh.join();\nconsole.log(hits.get());");
    expect(out).toContain("let hits = hits.clone();");
  });

  it("consumes an array of handles in for...of", () => {
    const out = rust("let hs: JoinHandle<int>[] = [];\nhs.push(spawn(() => 1));\nlet total = 0;\nfor (const h of hs) total += h.join();\nconsole.log(total);");
    expect(out).toContain("let mut hs: Vec<thread::JoinHandle<i32>> = vec![];");
    expect(out).toContain("for h in hs {\n        total += h.join().unwrap();");
  });
});

describe("threads: diagnostics", () => {
  it.each([
    ["let n = 0;\nconst h = spawn(() => { n += 1; });\nh.join();", /a thread cannot modify the captured variable `n`/],
    ["let xs = [1];\nconst h = spawn(() => xs.push(2));\nh.join();", /a thread cannot modify the captured variable `xs`/],
    ["const h = spawn(() => 1);\nconsole.log(h.join(), h.join());", /`h` is joined, but it is still used afterwards/],
    ["const m = new Mutex<int>(0);\nconsole.log(m);", /a Mutex cannot be printed/],
    ["const h = spawn(() => 1);\nconsole.log(h);", /a thread handle cannot be printed/],
    ["interface S { m: JoinHandle<int> }", /cannot be stored in a field yet: `S.m`/],
    ["const h = spawn((x: int) => x);", /takes no parameters/],
    ["const h = spawn(1);", /`spawn` expects an arrow function/],
    ["const m = new Mutex<int>(0);\nm.push(1);", /`Mutex` has no method `push`/],
    ["const m = new Mutex<int>(0);\nconst x = m.set(1);", /`set` returns nothing/],
    ["const m = new Mutex<int>(0);\nm.update(1);", /`update` expects an arrow function with one parameter/],
    ['const m = new Mutex<int>(0);\nm.set("a");', /the value of Mutex.set: expected i32, found String/],
    ["const m = new Mutex();", /`new Mutex` expects the initial value/],
    ["class C {\n  n: int;\n  constructor() {\n    this.n = 1;\n  }\n  go(): int {\n    return spawn(() => this.n).join();\n  }\n}", /a thread cannot use `this`/],
    ["let hs: JoinHandle<int>[] = [];\nhs.push(spawn(() => 1));\nfor (const h of hs) h.join();\nconsole.log(hs.length);", /a loop over thread handles consumes them/],
    ["const h = spawn(() => 1);\nh.cancel();", /a thread handle has no method `cancel`/],
  ])("rejects %s", (source, error) => {
    expect(() => rust(source)).toThrow(error);
  });

  it("suggests a Mutex for a modified capture", () => {
    expect(compileError("let n = 0;\nconst h = spawn(() => { n += 1; });\nh.join();").hint)
      .toBe("share it with a Mutex: const n = new Mutex(...); then n.update(...) or n.lock(...)");
  });
});

describe("threads: native", () => {
  native("runs examples/threads.ts without warnings", () => {
    const r = compileAndRun(readFileSync("examples/threads.ts", "utf8"));
    expect(r.rust).toContain("for part in parts.into_iter()");
    expect(r.rust).not.toContain("part.clone()");
    expect(r.rust).toContain("part, done.clone()");
    expect(r).toMatchObject({ stdout: "total: 800020000\nfinished parts: 4\nhits: 8000\n", code: 0, warnings: "" });
  });

  native("passes Mutex and borrowed values to functions that spawn", () => {
    const r = compileAndRun(`function addAll(total: Mutex<long>, values: long[], label: string): JoinHandle<string> {
  return spawn(() => {
    let local: long = 0;
    for (const v of values) local += v;
    total.update(t => t + local);
    return label + " done";
  });
}
const total = new Mutex<long>(0);
const a = addAll(total, [1, 2, 3], "first");
const b = addAll(total, [10, 20], "second");
console.log(a.join());
console.log(b.join());
console.log(total.get());
const words = new Mutex<string>("go");
words.update(w => w + "!");
console.log(words.get(), spawn(() => 6 * 7).join());
`);
    expect(r).toMatchObject({ stdout: "first done\nsecond done\n36\ngo! 42\n", code: 0, warnings: "" });
  });

  native("borrows partitions when the source is reused or borrowed", () => {
    const r = compileAndRun(`
function worker(part: int[]): JoinHandle<int> {
  return spawn(() => part.length);
}
function inspect(parts: int[][]): void {
  for (const part of parts) console.log(worker(part).join());
}
const parts: int[][] = [[1, 2]];
for (const part of parts) console.log(worker(part).join());
inspect(parts);
`);
    expect(r.rust.match(/for part in parts\.iter\(\)/g)).toHaveLength(2);
    expect(r).toMatchObject({ stdout: "2\n2\n", code: 0, warnings: "" });
  });

  native("propagates a panic of the thread to join", () => {
    const r = compileAndRun("const h = spawn((): int => {\n  throw new Error(\"boom\");\n});\nconsole.log(h.join());");
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain("boom");
  });
});
