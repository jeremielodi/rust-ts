// The value of a yield: next(x) gives x to the generator (P8-4 follow-up).
// Node.js:  node --import tsx --import ./prelude/node.mjs examples/sentValues.ts
// Native:   rust-ts run examples/sentValues.ts

// A running average: each next(x) gives a number, and reads the new mean.
function* average(): Generator<double, void, double> {
  let sum = 0.0;
  let count = 0.0;
  let mean = 0.0;
  while (true) {
    const x = yield mean;
    sum += x;
    count += 1;
    mean = sum / count;
  }
}

interface Command {
  name: string;
  amount: int;
}

// An account that answers commands, until it is closed.
function* account(owner: string): Generator<string, void, Command> {
  let balance = 0;
  try {
    let command = yield `${owner} is ready`;
    while (command.name !== "stop") {
      if (command.name === "add") balance += command.amount;
      else balance -= command.amount;
      command = yield `${owner}: ${balance}`;
    }
  } finally {
    console.log("closed with", balance);
  }
}

// The value may be left out: the generator reads undefined.
function* counter(limit: int): Generator<int, void, boolean | undefined> {
  let i = 0;
  while (i < limit) {
    const restart = yield i;
    if (restart) i = 0;
    else i++;
  }
}

const mean = average();
mean.next();
console.log(mean.next(4).value, mean.next(8).value);

const ann = account("Ann");
console.log(ann.next().value);
console.log(ann.next({ name: "add", amount: 50 }).value);
console.log(ann.next({ name: "take", amount: 20 }).value);
console.log(ann.next({ name: "stop", amount: 0 }).done);

const steps = counter(4);
console.log(steps.next().value, steps.next().value, steps.next(true).value);
for (const n of steps) console.log("loop", n);
