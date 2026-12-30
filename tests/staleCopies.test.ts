// P8-1: two names for one value. A change through one name, then a read through the other, is refused.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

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

describe("one value in two parts of an object", () => {
  const P = "class P { id: int; n: int = 0; constructor(id: int) { this.id = id; } }\n";
  it.each([
    ["two fields", "class H { a: P = new P(1); b: P = new P(2); link(): void { this.a = this.b; this.b.n = 9; } }", "`this.b` and `this.a` share"],
    ["a list and a field, in two methods", "class H { all: P[] = []; last: P = new P(0); add(p: P): void { this.all.push(p); this.last = p; } hit(): void { this.last.n++; } }", "`this.last` and `this.all[]` share"],
    ["a list and a Map", "class H { all: P[] = []; byId: Map<int, P> = new Map(); add(p: P): void { this.all.push(p); this.byId.set(p.id, p); } hit(id: int): void { this.byId.get(id)!.n++; } }", "`this.byId[]` and `this.all[]` share"],
    ["a method that links two fields for its caller", "class H { a: P = new P(1); b: P = new P(2); link(): void { this.a = this.b; } }\nlet h = new H(); h.link(); h.b.n = 9; console.log(h.a.n);", "`h.b` and `h.a` share"],
    ["a history without copies", "class H { past: int[][] = []; now: int[] = []; save(): void { this.past.push(this.now); } add(n: int): void { this.now.push(n); } }", "`this.now` and `this.past[]` share"],
    ["two elements", "let xs = [new P(1), new P(2)]; xs[0] = xs[1]; xs[1].n = 9; console.log(xs[0].n);", "`xs[1]` and `xs[0]` share"],
    ["a function that stores its argument", "function put(p: P, xs: P[]): void { xs.push(p); }\nlet p = new P(1); let xs: P[] = []; put(p, xs); p.n = 5; console.log(xs[0].n);", "`p` and `xs` share"],
    ["an arrow function that stores its argument", "let last: P[] = []; const keep = (p: P): void => { last.push(p); }; let p = new P(1); keep(p); p.n = 7; console.log(last[0].n);", "`p` and `last` share"],
  ])("refuses %s", (_, code, message) => {
    expect(() => rust(P + code)).toThrow(message);
  });

  native("accepts values that move, swap or are replaced", async () => {
    const source = `
class Step { prev: P = new P(0); cur: P = new P(1); next(): void { this.prev = this.cur; this.cur = new P(this.prev.id + 1); } hit(): void { this.cur.n += 10; } }
let s = new Step(); s.next(); s.hit(); s.next(); s.cur.n = 5; console.log(s.prev.n, s.cur.n);
class Pool { free: P[]; busy: P[] = []; constructor(n: int) { let xs: P[] = []; for (let i = 0; i < n; i++) xs.push(new P(i)); this.free = xs; }
  take(): int { const p = this.free[0]; this.free.shift(); this.busy.push(p); return p.id; }
  give(id: int): void { const i = this.busy.findIndex(p => p.id === id); const p = this.busy[i]; this.busy.splice(i, 1); this.free.push(p); }
  use(): void { for (let p of this.busy) p.n += 1; } }
let q = new Pool(2); const id = q.take(); q.use(); q.give(id); q.take(); q.use(); console.log(q.free.map(p => p.n).join(","), q.busy.map(p => p.n).join(","));
let ys: P[] = []; let zs: P[] = []; for (const x of [new P(1), new P(2), new P(3)]) { if (x.id > 1) ys.push(x); else zs.push(x); }
zs[0].n = 9; console.log(ys.length, zs[0].n, ys[0].n);
function sort(xs: P[]): void { for (let i = 1; i < xs.length; i++) { const t = xs[i]; let j = i - 1; while (j >= 0 && xs[j].id < t.id) { xs[j + 1] = xs[j]; j--; } xs[j + 1] = t; } }
sort(ys); ys[0].n = 4; const t = ys[0]; ys[0] = ys[1]; ys[1] = t; ys[0].n = 8; ys[1].n = 7; console.log(ys.map(y => y.id * 10 + y.n).join(","));
`;
    expect(compileAndRun(P + source)).toMatchObject({ code: 0, stdout: "10 5\n1 1\n2 9 0\n28,37\n" });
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

describe("a returned function that reads an argument", () => {
  native("takes the argument by value", async () => {
    const source = `class P { n: int; constructor(n: int) { this.n = n; } }
function reader(p: P, names: string[]): () => string { return () => names.join("+") + p.n; }
const names = ["a", "b"]; const f = reader(new P(4), names); console.log(f(), f(), names.length);`;
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout: "a+b4 a+b4 2\n" });
  });
});

// One object in two elements of a list, with indices that only the program knows (slotCopies.ts).
const N = "class P { n: int; constructor(n: int) { this.n = n; } }\nfunction dup(xs: P[], i: int, j: int): void { xs[i] = xs[j]; }\nlet xs = [new P(3), new P(1), new P(2)]; let i: int = 0;\n";

describe("one value in several elements of a list", () => {
  it.each([
    ["an element stored over another one", "xs[i] = xs[i + 1]; xs[i].n = 9; console.log(xs[1].n);", "several elements share (`xs[]`)"],
    ["a function that does it", "dup(xs, 0, 1); xs[1].n = 9; console.log(xs[0].n);", "several elements share (`xs[]`)"],
    ["a change of every element", "xs[i] = xs[i + 1]; for (const x of xs) x.n += 1; console.log(xs[0].n);", "several elements share (`xs[]`)"],
    ["elements moved along, without a new first one", "for (let k = xs.length - 1; k > 0; k--) xs[k] = xs[k - 1]; xs[0].n++; console.log(xs[1].n);", "several elements share"],
    ["a list filled with one row", "let g: int[][] = new Array<int[]>(2).fill([0, 0]); g[0][1] = 7; console.log(g[1][1]);", "several elements share (`g[]`)"],
    ["a list that a function returns", "function make(): int[][] { const g = new Array<int[]>(2).fill([0, 0]); return g; }\nlet g = make(); g[0][1] = 7; console.log(g[1][1]);", "several elements share (`g[]`)"],
    ["a returned object, through two functions", "interface Grid { rows: int[][]; } function make(): Grid { return { rows: new Array<int[]>(2).fill([0, 0]) }; } function outer(): Grid { return make(); }\nlet g = outer(); g.rows[0][1] = 7; console.log(g.rows[1][1]);", "several elements share (`g.rows[]`)"],
    ["an element taken out and read", "xs[i] = xs[xs.length - 1]; xs[i].n = 9; const q = xs.pop()!; console.log(q.n);", "several elements share (`xs[]`)"],
    ["a grid made by a constructor", "class G { g: int[][]; constructor() { this.g = new Array<int[]>(2).fill([0, 0]); } set(y: int): void { this.g[y][0] = 1; } get(y: int): int { return this.g[y][0]; } }\nlet g = new G(); g.set(0); console.log(g.get(1));", "several elements share (`g.g[]`)"],
  ])("refuses %s", (_, code, message) => {
    expect(() => rust(N + code)).toThrow(message);
  });

  native.each([
    ["a sort", "for (let a = 1; a < xs.length; a++) { const t = xs[a]; let j = a - 1; while (j >= 0 && xs[j].n > t.n) { xs[j + 1] = xs[j]; j--; } xs[j + 1] = t; } xs[0].n = 9;", "9,2,3\n"],
    ["a swap", "const j: int = 2; const t = xs[i]; xs[i] = xs[j]; xs[j] = t; xs[i].n = 8;", "8,1,3\n"],
    ["an element replaced by the last one", "xs[i] = xs[xs.length - 1]; xs[i].n += 10; xs.pop(); xs[0].n += 1;", "13,1\n"],
    ["elements moved along, with a new first one", "for (let k = xs.length - 1; k > 0; k--) xs[k] = xs[k - 1]; xs[0] = new P(7); xs[0].n++;", "8,3,1\n"],
    ["a filter in place", "let w: int = 0; for (let r = 0; r < xs.length; r++) { if (xs[r].n > 1) { xs[w] = xs[r]; w++; } } while (xs.length > w) xs.pop(); xs[1].n = 6;", "3,6\n"],
    ["elements that are only read", "xs[i] = xs[i + 1];", "1,1,2\n"],
    ["a returned list whose rows are new", "function make(n: int): int[][] { let g: int[][] = new Array<int[]>(n).fill([]); for (let k = 0; k < n; k++) g[k] = [k, 0]; return g; }\nlet g = make(3); g[0][1] = 7; xs[0].n = g[0][1] + g[1][1];", "7,1,2\n"],
    ["rows made one by one after fill", "let g: int[][] = new Array<int[]>(3).fill([]); for (let k = 0; k < 3; k++) g[k] = [k, 0]; g[1][1] = 5; xs[0].n = g[1][1] + g[2][1];", "5,1,2\n"],
  ])("accepts %s", async (_, code, stdout) => {
    expect(compileAndRun(`${N}${code}\nconsole.log(xs.map(x => x.n).join(","));`)).toMatchObject({ code: 0, stdout });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/elementMoves.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toBe("plan:10 test:2 ship:3 rest:4\nrest:5 test:2 ship:3\nrest:5 test:2 again:5\n");
  });
});
