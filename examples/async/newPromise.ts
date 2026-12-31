// new Promise((resolve, reject) => ...): a value that a callback or a timer gives later.
//   rust-ts run examples/async/newPromise.ts

// A function that gives its result to callbacks.
function readSensor(id: int, done: (value: double) => void, failed: (error: Error) => void): void {
  if (id > 2) {
    failed(new RangeError(`no sensor ${id}`));
    return;
  }
  done(20.5 + (id as double));
}

// The same as a promise. A function that returns a new Promise needs no `async`.
function sensor(id: int): Promise<double> {
  return new Promise((resolve, reject) => {
    readSensor(id, resolve, reject);
  });
}

function wait(ms: int): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Only the first call of resolve or reject counts.
function withLimit(work: int, limit: int): Promise<string> {
  return new Promise((resolve, reject) => {
    if (work < 0) return reject(new Error("negative work"));
    setTimeout(() => resolve(`done in ${work} ms`), work);
    setTimeout(() => reject(new Error(`more than ${limit} ms`)), limit);
  });
}

export async function main(): Promise<void> {
  const [a, b] = await Promise.all([sensor(1), sensor(2)]);
  console.log(a, b);
  await wait(5);

  for (const work of [1, 300, -1]) {
    try {
      console.log(await withLimit(work, 100));
    } catch (e) {
      console.log("error:", (e as Error).message);
    }
  }

  // Written where it is needed; an error thrown in its function rejects the promise.
  try {
    const value = await new Promise<double>((resolve, reject) => {
      if (a + b > 40) throw new RangeError("too hot");
      readSensor(3, resolve, reject);
    });
    console.log(value);
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
}
