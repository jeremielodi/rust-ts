// Channels, atomics and RwLock (P7-4): more ways to share work between threads.
// Run it with: rust-ts run examples/channels.ts

/** Sums the numbers of one part and sends the result to the main thread. */
function worker(part: long[], results: Sender<long>): JoinHandle<void> {
  return spawn(() => {
    let total: long = 0;
    for (const n of part) total += n;
    results.send(total);
  });
}

function main(): void {
  // A channel: every worker sends its sum, the main thread receives them.
  const [tx, rx] = channel<long>();
  let workers: JoinHandle<void>[] = [];
  for (let p = 0; p < 4; p++) {
    let part: long[] = [];
    for (let i = 1; i <= 1000; i++) part.push(p * 1000 + i);
    workers.push(worker(part, tx));
  }
  // The loop below ends once every sender is closed: close the one of this thread.
  tx.close();
  let total: long = 0;
  for (const sum of rx) total += sum;
  for (const w of workers) w.join();
  console.log("total:", total);

  // Messages read one at a time.
  const [out, inbox] = channel<string>();
  const producer = spawn(() => {
    out.send("ready");
    out.send("done");
  });
  producer.join();
  console.log(inbox.recv().unwrap(), inbox.tryRecv().unwrap(), inbox.tryRecv().isNone());

  // Atomics: counters without a lock.
  const hits = new AtomicI32(0);
  const finished = new AtomicBool(false);
  let counters: JoinHandle<void>[] = [];
  for (let t = 0; t < 8; t++) {
    counters.push(spawn(() => {
      for (let i = 0; i < 1000; i++) hits.fetchAdd(1);
      finished.store(true);
    }));
  }
  for (const c of counters) c.join();
  console.log("hits:", hits.load(), finished.load());
  console.log("swap:", hits.swap(0), hits.compareExchange(0, 1).isOk(), hits.compareExchange(0, 2).unwrapErr());

  // RwLock: many readers at once, one writer at a time.
  const names = new RwLock<string[]>(["Ada"]);
  let readers: JoinHandle<int>[] = [];
  for (let r = 0; r < 3; r++) {
    readers.push(spawn(() => names.read(list => list.length)));
  }
  let seen = 0;
  for (const h of readers) seen += h.join();
  names.write(list => list.push("Grace"));
  const limit = new RwLock<int>(10);
  limit.update(n => n * 2);
  limit.set(limit.get() + 1);
  console.log("rwlock:", seen, names.read(list => list.join(", ")), limit.get());
}
