// A label names a loop: break and continue can leave the loops inside it.

interface Order { id: int; items: string[] }

const orders: Order[] = [
  { id: 1, items: ["tea", "pan"] },
  { id: 2, items: ["tea", "gone", "cup"] },
  { id: 3, items: ["cup"] },
];

// The orders whose items are all in stock.
nextOrder: for (const order of orders) {
  for (const item of order.items) {
    if (item === "gone") continue nextOrder;
  }
  console.log("ready:", order.id);
}

function find(grid: string[][], wanted: string): string {
  let place = "nowhere";
  search: for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < grid[y].length; x++) {
      if (grid[y][x] === wanted) {
        place = `${x}, ${y}`;
        break search;
      }
    }
  }
  return place;
}

console.log(find([["a", "b"], ["c", "d"]], "c"), find([["a"]], "z"));

// Inside a switch, a plain break ends the case: the label ends the loop.
let done = 0;
reading: for (const command of ["add", "add", "stop", "add"]) {
  switch (command) {
    case "stop":
      break reading;
    default:
      done++;
  }
}
console.log(done);
