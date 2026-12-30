// A variable that holds a part of another value and changes it: the change reaches the original.

class Task {
  title: string;
  minutes: int = 0;
  tags: string[] = [];

  constructor(title: string) {
    this.title = title;
  }

  spend(minutes: int): void {
    this.minutes += minutes;
  }
}

class Board {
  tasks: Task[] = [new Task("parse"), new Task("write")];
  pinned?: Task;

  // The first task, changed through a local name.
  start(): void {
    const minutes = 5;
    let first = this.tasks[0];
    first.spend(minutes);
    first.tags.push("started");
  }
}

function last(tasks: Task[]): Task {
  return tasks[tasks.length - 1];
}

let board = new Board();
board.start();

let task = last(board.tasks);
task.title = "write docs";
task.spend(30);
console.log(task.minutes, last(board.tasks).title);

// A search may find nothing: the test gives the value.
let found = board.tasks.find(t => t.title === "parse");
if (found) {
  found.spend(10);
  found.tags.push("found");
}
console.log(board.tasks[0].minutes, board.tasks[0].tags.join());

board.pinned = new Task("ship");
if (board.pinned) {
  board.pinned.minutes = 1;
}
console.log(board.pinned!.title, board.pinned!.minutes);

// The value of a Map.
let week = new Map<string, int[]>();
week.set("mon", [30]);
let monday = week.get("mon")!;
monday.push(45);
console.log(week.get("mon")!.join());

// The variable moves to another element.
let current = board.tasks[0];
current.minutes = 0;
current = board.tasks[1];
current.minutes += 1;
console.log(board.tasks.map(t => t.minutes).join());
