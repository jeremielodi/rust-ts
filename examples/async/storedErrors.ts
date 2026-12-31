// Async functions kept in fields, lists and maps may throw: a try around their await catches the error.
// Node.js: node examples/async/run.mjs examples/async/storedErrors.ts
// Native:  rust-ts run examples/async/storedErrors.ts

interface Step {
  name: string;
  run: (amount: int) => Promise<int>;
  undo?: (amount: int) => Promise<void>;
}

async function reserve(amount: int): Promise<int> {
  if (amount > 100) throw new RangeError(`only 100 in stock, ${amount} asked`);
  return amount;
}

async function release(amount: int): Promise<void> {
  console.log("released", amount);
}

// The errors of the steps go through runAll.
async function runAll(steps: Step[], amount: int): Promise<int> {
  let value: int = amount;
  for (const step of steps) {
    value = await step.run(value);
    console.log(step.name, value);
  }
  return value;
}

export async function main(): Promise<void> {
  const fee: int = 5;
  const steps: Step[] = [
    { name: "reserve", run: reserve, undo: release },
    {
      name: "charge",
      run: async amount => {
        if (amount === 13) throw new Error("payment refused");
        return amount * 2 + fee;
      },
    },
  ];

  for (const amount of [10, 13, 500]) {
    try {
      console.log("total", await runAll(steps, amount));
    } catch (e) {
      console.log(String(e));
      const undo = steps[0].undo;
      if (undo) await undo(amount);
    }
  }

  let handlers = new Map<string, (id: int) => Promise<string>>();
  handlers.set("show", async id => {
    if (id < 0) throw new TypeError(`bad id ${id}`);
    return `order ${id}`;
  });
  for (const id of [1, -1]) {
    try {
      console.log(await handlers.get("show")!(id));
    } catch (e) {
      console.log(String(e));
    }
  }
}
