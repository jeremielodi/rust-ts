interface Counters {
  hits: AtomicI32;
  total: SpinLock<int>;
  ready: AtomicBool;
}

function main(): void {
  const state: Counters = {
    hits: new AtomicI32(0),
    total: new SpinLock<int>(0),
    ready: new AtomicBool(false),
  };
  let workers: JoinHandle<void>[] = [];
  for (let i = 0; i < 3; i++) {
    workers.push(spawn(() => {
      for (let j = 0; j < 100; j++) {
        state.hits.fetchAdd(1, "Relaxed");
        state.total.update(n => n + 1);
      }
      state.ready.store(true, "Release");
    }));
  }
  for (const worker of workers) worker.join();
  console.log(state.ready.load("Acquire"), state.hits.load(), state.total.get());
}
