// Objects that move inside one list. In JavaScript, `tasks[i] = tasks[j]` puts one object in two elements;
// each function below ends with every object in one element, so the native program shows the same values.

class Task {
  title: string;
  rank: int;

  constructor(title: string, rank: int) {
    this.title = title;
    this.rank = rank;
  }
}

/** An insertion sort: the elements move along, then `task` takes the free place. */
function sortByRank(tasks: Task[]): void {
  for (let i = 1; i < tasks.length; i++) {
    const task = tasks[i];
    let j = i - 1;
    while (j >= 0 && tasks[j].rank > task.rank) {
      tasks[j + 1] = tasks[j];
      j--;
    }
    tasks[j + 1] = task;
  }
}

/** Removes an element without moving all the others: the last one takes its place. */
function removeAt(tasks: Task[], i: int): void {
  tasks[i] = tasks[tasks.length - 1];
  tasks.pop();
}

function show(tasks: Task[]): void {
  console.log(tasks.map(task => `${task.title}:${task.rank}`).join(" "));
}

let tasks = [new Task("ship", 3), new Task("plan", 1), new Task("test", 2), new Task("rest", 4)];
sortByRank(tasks);
tasks[0].rank = 10;
show(tasks);

removeAt(tasks, 0);
tasks[0].rank += 1;
show(tasks);

// A copy made on purpose: the two elements change apart.
const last = tasks.length - 1;
tasks[last] = new Task(tasks[0].title, tasks[0].rank);
tasks[last].title = "again";
show(tasks);
