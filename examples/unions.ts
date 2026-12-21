// Discriminated unions: a TypeScript union of object types with a tag field
// becomes a Rust enum with data. `switch` and `if` on the tag narrow the value.

/** A named member: also usable on its own. */
interface Square {
  kind: "square";
  side: double;
}

/** Shapes of a drawing. */
type Shape =
  | { kind: "circle"; radius: double }
  | {
      kind: "rect";
      width: double;
      height: double; // same unit as width
    }
  | Square;

function area(shape: Shape): double {
  switch (shape.kind) {
    case "circle":
      return 3.0 * shape.radius * shape.radius;
    case "rect":
      return shape.width * shape.height;
    case "square":
      return shape.side * shape.side;
  }
}

/** Only circles grow: the match borrows the shape mutably. */
function grow(shape: Shape, by: double): void {
  if (shape.kind === "circle") {
    shape.radius = shape.radius + by;
  }
}

type Command =
  | { type: "add"; name: string; amount: int }
  | { type: "rename"; from: string; to: string }
  | { type: "clear" };

function describe(command: Command): string {
  switch (command.type) {
    case "add":
      return "add " + command.amount + " to " + command.name;
    case "rename":
      return "rename " + command.from + " as " + command.to;
    default:
      return "clear everything";
  }
}

const unit: Square = { kind: "square", side: 1 };
let shapes: Shape[] = [{ kind: "circle", radius: 1 }, { kind: "rect", width: 2, height: 3 }, unit];
let total = 0.0;
for (const shape of shapes) {
  total += area(shape);
  if (shape.kind !== "square") console.log("not a square:", area(shape));
}
console.log("total area:", total);

let wheel: Shape = { kind: "circle", radius: 2 };
grow(wheel, 0.5);
console.log("grown wheel:", area(wheel));
shapes.push(wheel);
console.log("shapes:", shapes.length);

const commands: Command[] = [
  { type: "add", name: "apples", amount: 3 },
  { type: "rename", from: "apples", to: "pears" },
  { type: "clear" },
];
for (const command of commands) console.log(describe(command));
