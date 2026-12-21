// Threads: `spawn(() => ...)` runs a function on a new thread and `join()` waits for its
// result. A `Mutex<T>` shares a value between threads (Rust `Arc<Mutex<T>>`). Captured values
// are moved into each thread, or cloned when they are still needed afterwards.

function sum(values: long[]): long {
  let total: long = 0;
  for (const v of values) total += v;
  return total;
}

/** Sums one part of the work on its own thread and records its name when it is done. */
function worker(name: string, values: long[], done: Mutex<string[]>): JoinHandle<long> {
  return spawn(() => {
    const total = sum(values);
    done.lock(names => names.push(name));
    return total;
  });
}

function main(): void {
  // Split the numbers 1..=40000 into four parts, one thread per part.
  let parts: long[][] = [];
  for (let p = 0; p < 4; p++) {
    let part: long[] = [];
    for (let i = 1; i <= 10000; i++) part.push(p * 10000 + i);
    parts.push(part);
  }

  const done = new Mutex<string[]>([]);
  let handles: JoinHandle<long>[] = [];
  let index = 0;
  for (const part of parts) {
    handles.push(worker(`part ${index}`, part, done));
    index++;
  }
  let total: long = 0;
  for (const handle of handles) total += handle.join();
  console.log("total:", total);
  console.log("finished parts:", done.lock(names => names.length));

  // A counter shared by several threads.
  const hits = new Mutex<int>(0);
  let counters: JoinHandle<void>[] = [];
  for (let t = 0; t < 8; t++) {
    counters.push(spawn(() => {
      for (let i = 0; i < 1000; i++) hits.update(n => n + 1);
    }));
  }
  for (const counter of counters) counter.join();
  console.log("hits:", hits.get());
}
