// P8-1: `let x = xs[0]; x.n = 1;` changes the element, and a tested optional value is changed in place.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

const ITEM = `class Item { id: int; n: int = 0; name: string = "a"; tags: string[] = []; constructor(id: int) { this.id = id; } bump(): void { this.n++; } show(): int { return this.n; } }
function last(xs: Item[]): Item { return xs[xs.length - 1]; }
function change(i: Item): void { i.n += 10; }
function get(b: boolean): Item | undefined { if (b) return new Item(1); return undefined; }
let xs = [new Item(1), new Item(2)];
`;

const places = ITEM + `let a = xs[0]; a.n = 4; a.tags.push("t"); change(a); console.log(xs[0].n, xs[0].tags.length);
let b = last(xs); b.bump(); console.log(b.n, last(xs).n);
let c = xs[0].tags; c.push("u"); console.log(xs[0].tags.join());
let m = new Map<string, int[]>(); m.set("k", [1]); let l = m.get("k")!; l.push(2); console.log(m.get("k")!.length);
let copy = new Item(9); let other = copy; other.n = 3; console.log(other.n);
`;
const searches = ITEM + `let f = xs.find(x => x.id === 2); if (f !== undefined) { f.n = 8; f.bump(); } console.log(xs[1].n);
let g = xs.find(x => x.id === 1); if (g && g.n === 0) { change(g); g.bump(); } else { console.log("none"); } console.log(xs[0].n);
function mark(ys: Item[], id: int): boolean { let y = ys.find(x => x.id === id); if (!y) return false; y.n = 50; return true; }
console.log(mark(xs, 2), mark(xs, 7), xs[1].n);
`;
const moves = ITEM + `let c = xs[0]; c.n = 1; c = xs[1]; c.n = 2; console.log(xs[0].n, xs[1].n);
class Bag { items: Item[] = [new Item(3)]; count: int = 0; go(): int { let it = this.items[0]; it.n = 6; this.count++; it.bump(); return this.items[0].n; } }
let bag = new Bag(); console.log(bag.go(), bag.count);
for (let i = 0; i < 2; i++) { let x = xs[i]; x.n += i; x.bump(); } console.log(xs[0].n, xs[1].n);
`;
const storedAgain = `let groups = new Map<string, int[]>();
for (const n of [1, 2, 3]) { const k = n % 2 === 0 ? "even" : "odd"; let list = groups.get(k) ?? []; list.push(n); groups.set(k, list); }
console.log(groups.get("odd")!.join(), groups.get("even")!.join());
`;
const optionals = ITEM + `let f = get(true); if (f) { f.bump(); f.n += 2; console.log(f.show()); }
let a = get(true); let b = get(true); if (a && b) { a.n = 3; console.log(a.n + b.n); } console.log(a!.n);
if (a !== undefined) { a.n = 4; console.log(a.n); a = undefined; } console.log(a === undefined);
function param(p: Item | undefined): int { if (p) { p.bump(); return p.n; } return -1; }
console.log(param(get(true)), param(undefined));
let l: int[] | undefined = [1]; if (l) { l.push(2); } console.log(l!.length);
class User { home?: Item; } let u = new User(); u.home = new Item(4); if (u.home) { u.home.name = "z"; } console.log(u.home!.name);
`;
const printed = ITEM + "function label(i: Item): string { return `#${i.id}`; }\nlet m = last(xs); m.n = 5; console.log(m.n, last(xs).n, xs.length);\nlet q = xs[0]; q.n = 3; const s = `${q.n}/${xs[0].n}`; console.log(s);\nlet t = xs[0]; t.tags.push(\"k\"); console.log(t.tags.map(x => x + \"!\").join(), xs.length); let v = xs[0]; v.n = 6; console.log(label(v), xs.length);\n";

describe("a variable that changes a part of another value: generated code", () => {
  it.each([
    ["an element", "let a = xs[0]; a.n = 4;", "let a = &mut xs[0];"],
    ["a returned element", "let a = last(xs); a.n = 4;", "let a = last_mut(&mut xs);"],
    ["a second borrow", "let a = xs[0]; a.n = 4; a = xs[1]; a.n = 5;", "a = &mut xs[1];"],
    ["an optional variable", "let a = get(true); if (a) { a.n = 4; }", "if let Some(a) = &mut a {"],
  ])("borrows %s", (_, code, expected) => {
    expect(rust(ITEM + code)).toContain(expected);
  });

  it("keeps a copy that is only read, and values that are given away", () => {
    expect(rust(ITEM + "let a = xs[0]; console.log(a.n);")).not.toContain("&mut xs[0]");
    expect(rust(readFileSync("examples/operatorBounds.ts", "utf8"))).not.toContain("start: &mut");
  });
});

describe("a variable that changes a part of another value: refusals", () => {
  it.each([
    ["the array is used too early", "let a = xs[0]; a.n = 1; console.log(xs.length); a.n = 2;", "`xs` is used while `a` still changes a part of it"],
    ["two elements at once", "let a = xs[0]; let b = xs[1]; a.n = 1; b.n = 2; a.n = 3;", "`xs` is used while `a` still changes a part of it"],
    ["a text printed with the array", "let a = xs[0]; a.name = \"z\"; console.log(a.name, xs[0].name);", "`xs` is used while `a` still changes a part of it"],
    ["a lent text printed with the array", "function name(i: Item): string { return i.name; } let a = xs[0]; a.n = 1; console.log(name(a), xs[0].n);", "`xs` is used while `a` still changes a part of it"],
    ["both given to a function", "function f(i: Item, ys: Item[]): int { i.n = 1; return ys.length; } let a = xs[0]; a.n = 1; console.log(f(a, xs));", "`xs` is used while `a`"],
    ["a stored function", "let a = xs[0]; const f = (): int => a.id; a.n = 1; console.log(f());", "a stored function uses it"],
    ["one value or another", "let a = xs.length > 1 ? xs[0] : new Item(4); a.n = 1;", "`a` may be a part of another value, and rust-ts would change a copy"],
    ["a constant", "const ys = [new Item(1)]; let a = ys[0]; a.n = 1;", "`ys`"],
  ])("refuses when %s", (_, code, message) => {
    expect(() => rust(ITEM + code)).toThrow(message);
  });
});

describe("a variable that changes a part of another value: native", () => {
  native.each([
    ["elements, fields and Map values", places, "14 1\n1 1\nt,u\n2\n3\n"],
    ["searches", searches, "9\n11\ntrue false 50\n"],
    ["methods, loops and moves", moves, "1 2\n7 1\n2 4\n"],
    ["a list stored again", storedAgain, "1,3 2\n"],
    ["optional values", optionals, "3\n3\n3\n4\ntrue\n1 -1\n2\nz\n"],
    ["printed numbers", printed, "5 5 2\n3/3\nk! 2\n#1 2\n"],
  ])("runs %s", async (_, source, stdout) => {
    expect(compileAndRun(source)).toMatchObject({ code: 0, stdout });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/changedElements.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toContain("30 write docs\n15 started,found\nship 1\n30,45\n0,31\n");
  });
});
