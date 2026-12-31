// The steps of a request, kept in records: each one has a check and an async function.
// Node.js: npx tsx examples/http/steps.ts
// Native:  rust-ts run examples/http/steps.ts
//   curl http://localhost:3000/orders/abc
import express from "express";

interface Step {
  name: string;
  check: (amount: int) => int;
  run: (amount: int) => Promise<int>;
}

class Journal {
  listeners: ((line: string) => void)[] = [];

  on(listener: (line: string) => void): void {
    this.listeners.push(listener);
  }

  write(line: string): void {
    for (const listener of this.listeners) listener(line);
  }
}

async function reserve(amount: int): Promise<int> {
  if (amount > 6) throw new Error(`only 6 in stock, ${amount} asked`);
  return amount * 2;
}

function positive(amount: int): int {
  if (amount < 3) throw new RangeError(`amount ${amount}`);
  return amount;
}

const app = express();

// The length of the code is the amount, to keep the example short.
app.get("/orders/:code", async (req, res) => {
  const amount = req.params.code.length;
  const steps: Step[] = [
    { name: "reserve", check: positive, run: reserve },
    { name: "charge", check: value => value + amount, run: async value => value + 1 },
  ];
  let journal = new Journal();
  let count = 0;
  journal.on(line => {
    count += 1;
    console.log(count, line);
  });
  try {
    let value: int = amount;
    for (const step of steps) {
      value = await step.run(step.check(value));
      journal.write(`${step.name} ${value}`);
    }
    res.json({ value });
  } catch (e) {
    journal.write("failed");
    res.status(400).json({ error: String(e) });
  }
});

app.listen(3000, () => console.log("Server on :3000"));
