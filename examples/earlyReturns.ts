// A callback can return before its end.
//   rust-ts run examples/earlyReturns.ts

interface Task {
  title: string;
  owner?: string;
  priority: int;
}

let tasks: Task[] = [
  { title: "write", owner: "Ada", priority: 2 },
  { title: "", priority: 9 },
  { title: "test", priority: 1 },
  { title: "ship", owner: "Grace", priority: 2 },
];

// A return without a value goes to the next item.
tasks.forEach((task, i) => {
  if (!task.title) {
    console.log("no title at", i);
    return;
  }
  console.log(task.title);
});

// Each return gives the value of the item; the owner is known after the test.
const labels = tasks.map(task => {
  if (!task.title) return "?";
  if (!task.owner) return `${task.title}: nobody`;
  return `${task.title}: ${task.owner}`;
});
console.log(labels.join(", "));

tasks.sort((a, b) => {
  if (a.priority > b.priority) return -1;
  if (a.priority < b.priority) return 1;
  return a.title.localeCompare(b.title);
});
console.log(tasks.map(task => task.title || "-").join(" "));

const size = (n: int): string => {
  if (n > 5) return "high";
  if (n > 1) return "medium";
  return "low";
};
console.log(tasks.map(task => size(task.priority)).join(" "));
