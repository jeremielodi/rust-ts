// Functions kept in fields, lists and Maps. Each one becomes a `Box<dyn Fn(...)>` in Rust.

class Button {
  label: string;
  onClick: (times: int) => string;

  constructor(label: string, onClick: (times: int) => string) {
    this.label = label;
    this.onClick = onClick;
  }
}

/** Listeners called in the order in which they were added. */
class Bus<T> {
  listeners: ((event: T) => void)[] = [];

  on(listener: (event: T) => void): void {
    this.listeners.push(listener);
  }

  emit(event: T): void {
    for (const listener of this.listeners) listener(event);
  }
}

interface Rule {
  name: string;
  check: (text: string) => boolean;
}

const user = "Ada";
const buttons = [
  new Button("save", times => `${user} saved ${times}x`),
  new Button("quit", () => "bye"),
];
for (const button of buttons) console.log(button.label, button.onClick(2));

const limit = 4;
let bus = new Bus<int>();
bus.on(n => console.log("received", n));
bus.on(n => { if (n > limit) console.log("too many:", n - limit); });
bus.emit(4);
bus.emit(5);

const reserved = ["root", "admin"];
const rules: Rule[] = [
  { name: "long enough", check: text => text.length >= 3 },
  { name: "not reserved", check: text => !reserved.includes(text) },
];
for (const name of ["ada", "admin", "bo"]) {
  const failed = rules.filter(rule => !rule.check(name)).map(rule => rule.name);
  console.log(name, failed.length === 0 ? "ok" : failed.join(", "));
}
const firstFailure = rules.find(rule => !rule.check("bo"));
if (firstFailure) console.log(firstFailure.name, firstFailure.check("ada"));

let operations = new Map<string, (a: int, b: int) => int>();
operations.set("+", (a, b) => a + b);
operations.set("*", (a, b) => a * b);
console.log(operations.get("+")!(3, 4), operations.get("*")!(3, 4));
const missing = operations.get("/");
console.log(missing ? `${missing(8, 2)}` : "no such operation");

let log: string[] = [];
const recorders: ((message: string) => string)[] = [
  message => { log.push(message); return log.join(", "); }
];
console.log(recorders[0]("open"), recorders[0]("close"));

interface RowHistory { count: int; rows: int[][]; }
let historyState: RowHistory = { count: 0, rows: [[1], [2]] };
const appenders: ((row: int) => string)[] = [
  row => {
    historyState.count++;
    historyState.rows[row].push(historyState.count);
    return historyState.rows[row].join(",");
  }
];
console.log(appenders[0](0), appenders[0](1), appenders[0](0));
