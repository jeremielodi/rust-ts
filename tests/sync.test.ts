// P7-4: channels, RwLock and atomics.

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

it("emits mpsc channels, Arc atomics and Arc<RwLock>", () => {
  const out = rust(`
    function main(): void {
      const [tx, rx] = channel<int>();
      let hs: JoinHandle<void>[] = [];
      for (let i = 0; i < 2; i++) hs.push(spawn(() => { tx.send(i); }));
      tx.close();
      let sum = 0;
      for (const n of rx) sum += n;
      for (const h of hs) h.join();
      const hits = new AtomicI64(0);
      hits.fetchAdd(2);
      const lock = new RwLock<int>(1);
      console.log(sum, hits.load(), lock.read(n => n + 1), rx.tryRecv().isNone());
    }
  `);
  expect(out).toContain("let (tx, rx) = mpsc::channel::<i32>();");
  expect(out).toContain("let tx = tx.clone();");
  expect(out).toContain("tx.send(i).unwrap();");
  expect(out).toContain("drop(tx);");
  expect(out).toContain("for n in rx.iter() {");
  expect(out).toContain("let hits = Arc::new(AtomicI64::new(0));");
  expect(out).toContain("hits.fetch_add(2, Ordering::SeqCst);");
  expect(out).toContain("let lock = Arc::new(RwLock::new(1));");
  expect(out).toContain("let guard = lock.read().unwrap();");
  expect(out).toContain("rx.try_recv().ok().is_none()");
  expect(out).toContain("use std::sync::atomic::Ordering;");
});

native("runs the example without warnings", () => {
  const r = compileAndRun(readFileSync("examples/channels.ts", "utf8"));
  expect(r).toMatchObject({
    warnings: "", code: 0,
    stdout: "total: 8002000\nready done true\nhits: 8000 true\nswap: 8000 true 1\nrwlock: 3 Ada, Grace 21\n",
  });
});

native("computes a set value before taking the lock, for Mutex and RwLock", () => {
  const r = compileAndRun(`
    const m = new Mutex<int>(1);
    m.set(m.get() + 1);
    const l = new RwLock<string>("a");
    l.set(l.get() + "b");
    console.log(m.get(), l.get());
  `);
  expect(r.rust).toContain("let value = { let snapshot = *m.lock().unwrap(); snapshot } + 1;\n        *m.lock().unwrap() = value;");
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "2 ab\n" });
});

native("passes owned messages and moves the receiver into one thread", () => {
  const r = compileAndRun(`
    interface Job { id: int; name: string; }
    function main(): void {
      const [tx, rx] = channel<Job>();
      const consumer = spawn(() => {
        let names: string[] = [];
        for (const job of rx) names.push(job.name + ":" + job.id);
        return names.join(",");
      });
      for (let i = 0; i < 3; i++) {
        const job: Job = { id: i, name: "job" + i };
        tx.send(job);
      }
      tx.close();
      console.log(consumer.join());
    }
  `);
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "job0:0,job1:1,job2:2\n" });
});

it.each([
  ["const [tx, rx] = channel();", "`channel` needs the type of its messages"],
  ["const [tx, rx] = channel<int>();\nconst h = spawn(() => rx.recv().unwrapOr(0));\nconsole.log(rx.tryRecv().isNone(), h.join());", "a Receiver cannot be shared: `rx`"],
  ["const [tx, rx] = channel<int>();\ntx.close();\ntx.send(1);", "`tx` is used after close"],
  ["const l = new RwLock<int[]>([]);\nl.read(xs => xs.push(1));", "`read` cannot modify the value"],
  ["const b = new AtomicBool(false);\nb.fetchAdd(1);", "`AtomicBool` has no method `fetchAdd`"],
  ["const n = new AtomicI32(0);\nconsole.log(n);", "an AtomicI32 cannot be printed"],
  ["const l = new RwLock<int>(0);\nl.lock(n => n);", "`RwLock` has no method `lock`"],
  ["const n = new AtomicI32<int>(0);", "`AtomicI32` takes no type arguments"],
])("diagnoses %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
