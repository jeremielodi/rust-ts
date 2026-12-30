// Values returned by a function: read without a copy, and changed where they are stored.

class Task {
  id: int;
  title: string;
  minutes: int = 0;
  tags: string[] = [];

  constructor(id: int, title: string) {
    this.id = id;
    this.title = title;
  }

  // `return this`: the calls can be chained.
  spend(minutes: int): Task {
    this.minutes += minutes;
    return this;
  }

  tag(name: string): Task {
    this.tags.push(name);
    return this;
  }
}

function byId(tasks: Task[], id: int): Task {
  for (const task of tasks) {
    if (task.id === id) return task;
  }
  throw new Error(`no task ${id}`);
}

function last(tasks: Task[]): Task {
  return tasks[tasks.length - 1];
}

class Board {
  columns: Task[][] = [[], []];

  column(i: int): Task[] {
    return this.columns[i];
  }
}

// Both texts of the record are borrowed: struct Label<'a> { text: &'a str, color: &'a str }.
interface Label {
  text: string;
  color: string;
}

function describe(label: Label): string {
  return `${label.text} (${label.color})`;
}

let tasks = [new Task(1, "parse"), new Task(2, "check"), new Task(3, "write")];

// The changes reach the array, as in JavaScript.
byId(tasks, 2).minutes = 15;
last(tasks).spend(5).spend(10).tag("rust");
tasks.find((task) => task.id === 1)!.title = "parse files";
tasks.at(-1)!.tags.push("done");

let board = new Board();
board.column(1).push(new Task(4, "ship"));
board.column(1)[0].spend(tasks.length);

let week = new Map<string, int[]>([["mon", [30]]]);
week.get("mon")!.push(45);

for (const task of tasks) console.log(task.id, task.title, task.minutes, task.tags.join("+"));
console.log(board.columns[1].length, board.columns[1][0].minutes, week.get("mon")!.join(", "));

// Read through a reference: the task is not copied.
const final = last(tasks);
const color = "green";
const label: Label = { text: "stable", color };
console.log(final.title, last(tasks).tags.length, describe(label), color);
