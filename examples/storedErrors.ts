// Functions kept in fields, lists and maps may throw: a try around their calls catches the error.
// Node.js: node --import tsx examples/storedErrors.ts
// Native:  rust-ts run examples/storedErrors.ts

interface Payment { id: int; amount: int; }

interface Rule {
  name: string;
  check: (payment: Payment) => int;
}

function positive(payment: Payment): int {
  if (payment.amount <= 0) throw new RangeError(`payment ${payment.id}: amount ${payment.amount}`);
  return payment.amount;
}

// The errors of the listeners go through emit.
class Events {
  listeners: ((payment: Payment) => void)[] = [];

  on(listener: (payment: Payment) => void): void {
    this.listeners.push(listener);
  }

  emit(payment: Payment): int {
    for (const listener of this.listeners) listener(payment);
    return this.listeners.length;
  }
}

const limit = 500;
const rules: Rule[] = [
  { name: "positive", check: positive },
  {
    name: "limit",
    check: payment => {
      if (payment.amount > limit) throw new Error(`payment ${payment.id} is over ${limit}`);
      return limit - payment.amount;
    },
  },
];

let events = new Events();
events.on(payment => { console.log("received", payment.id); });
events.on(payment => {
  if (payment.id === 4) throw new TypeError("payment 4 is blocked");
});

const payments: Payment[] = [{ id: 1, amount: 120 }, { id: 2, amount: 0 }, { id: 3, amount: 900 }, { id: 4, amount: 50 }];
for (const payment of payments) {
  try {
    for (const rule of rules) console.log(rule.name, rule.check(payment));
    console.log(events.emit(payment), "listeners");
  } catch (e) {
    console.log(String(e));
  }
}
