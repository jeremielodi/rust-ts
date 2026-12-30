// P8-1: two names for one value. A change through one name, then a read through the other, is refused.
import { describe, expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const TASK = `class Task { title: string; minutes: int = 0; tags: string[] = []; constructor(t: string) { this.title = t; } spend(n: int): void { this.minutes += n; } }
class Board { tasks: Task[] = [new Task("a"), new Task("b")]; count: int = 0; add(t: Task): void { this.tasks.push(t); this.count++; } all(): void { for (let t of this.tasks) t.minutes = 7; } }
let xs = [new Task("a"), new Task("b")];
`;

describe("a copy that would keep an old value", () => {
  it.each([
    ["an element that changes", "const x = xs[0]; xs[0].minutes = 9; console.log(x.minutes);", "`xs` and `x` share, and `x` would keep the old one"],
    ["a method that changes the elements", "let b = new Board(); const x = b.tasks[0]; b.all(); console.log(x.minutes);", "`b` and `x` share"],
    ["a list whose element was stored", "const a = new Task(\"z\"); xs.push(a); xs[2].minutes = 5; console.log(a.minutes);", "`xs` and `a` share"],
    ["a stored value that changes", "let a = new Task(\"z\"); xs.push(a); a.minutes = 5; console.log(xs[2].minutes);", "`a` and `xs` share"],
    ["a filtered list", "let open = xs.filter(t => t.minutes === 0); open[0].minutes = 3; console.log(xs[0].minutes);", "`open` and `xs` share"],
    ["a row of a grid", "let g = [[1, 2], [3, 4]]; const r = g[0]; g[0].push(5); console.log(r.length);", "`g` and `r` share"],
    ["a value stored by a method", "let b = new Board(); let t = new Task(\"q\"); b.add(t); t.spend(4); console.log(b.tasks[2].minutes);", "`t` and `b` share"],
    ["a loop", "let rows: int[][] = []; let row: int[] = []; for (let i = 0; i < 3; i++) { row.push(i); rows.push(row); } console.log(rows[0].length);", "`row` and `rows` share"],
  ])("refuses %s", (_, code, message) => {
    expect(() => rust(TASK + code)).toThrow(message);
  });
});

describe("copies that show the same value as JavaScript: native", () => {
  native.each([
    ["other fields, other elements and replaced elements", `const x = xs[0]; xs[0].minutes = 9; console.log(x.title);
const y = xs[0]; xs[1].minutes = 2; console.log(y.minutes);
const z = xs[1]; xs[1] = new Task("n"); console.log(z.title); xs.push(new Task("e")); console.log(z.minutes);`, "a\n9\nb\n2\n"],
    ["a list that starts again", `let rows: int[][] = []; let row: int[] = [];
for (let i = 0; i < 6; i++) { if (row.length === 2) { rows.push(row); row = []; } row.push(i); }
rows.push(row); console.log(rows.map(r => r.join("")).join());`, "01,23,45\n"],
    ["methods that change something else", `let b = new Board(); const t = b.tasks[0]; b.add(new Task("k")); console.log(t.title, t.minutes, b.count);
let c = new Task("w"); c.spend(3); b.add(c); console.log(c.minutes, b.tasks.length);`, "a 0 1\n3 4\n"],
    ["copies made on purpose and swaps", `const copy = [...xs[0].tags]; xs[0].tags.push("v"); console.log(copy.length, xs[0].tags.length);
const tmp = xs[0]; xs[0] = xs[1]; xs[1] = tmp; console.log(xs[0].title, xs[1].title);`, "0 1\nb a\n"],
  ])("accepts %s", async (_, code, stdout) => {
    expect(compileAndRun(TASK + code)).toMatchObject({ code: 0, stdout });
  });
});
