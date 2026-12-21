import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/objects.ts", "utf8");
const native = it.skipIf(!hasRustc());

it("constructs nested structs with shorthand, optional fields and comments", () => {
  const out = rust(example);
  expect(out).toContain("User { full_name, age, address: Address { city }, nickname: None }");
  expect(out).toContain('nickname: Some(String::from("Sam")), // Optional display name');
  expect(out).toContain("fn describe(user: &User)");
  expect(out).not.toContain(".clone()");
});

native("runs the example without Rust warnings", () => {
  expect(compileAndRun(example)).toMatchObject({
    stdout: "Alice - Kinshasa (25)\nSamuel - Goma (29)\n", code: 0, warnings: "",
  });
});

native("supports typed arguments, field updates, floats and repeated values", () => {
  const run = compileAndRun(`
    interface Point { x: double; label?: string; }
    function show(p: Point) { console.log(p.x, p.label); }
    const label = "origin";
    let p: Point = { "x": 0, label };
    show({ x: 1, label: p.label });
    p.label = "moved";
    p.x = 2;
    show(p);
    console.log(label);
  `);
  expect(run.rust).toContain("x: 0.0, label: Some(label.clone())");
  expect(run.rust).toContain('p.label = Some(String::from("moved"));');
  expect(run).toMatchObject({ stdout: '1 Some("origin")\n2 Some("moved")\norigin\n', code: 0, warnings: "" });
});

native("propagates types through map, push and Option constructors", () => {
  const run = compileAndRun(`
    interface Item { id: int; }
    let items: Item[] = [1, 2].map(id => ({ id }));
    items.push({ id: 3 });
    const last: Option<Item> = Some({ id: 4 });
    console.log(items[1].id, items[2].id, last.unwrap().id);
  `);
  expect(run).toMatchObject({ stdout: "2 3 4\n", code: 0, warnings: "" });
});

native("evaluates fields in source order and keeps comments attached", () => {
  const run = compileAndRun(`
    interface Pair { left: int; right: int; }
    function trace(x: int): int { console.log(x); return x; }
    const pair: Pair = {
      // First
      right: trace(2),
      left: trace(1), // Second
    };
    console.log(pair.left, pair.right);
  `);
  expect(run.rust).toContain("// First\n        right: trace(2),");
  expect(run.rust).toContain("left: trace(1), // Second");
  expect(run).toMatchObject({ stdout: "2\n1\n1 2\n", code: 0, warnings: "" });
});

native("supports object-valued match arms, reassignment and Rust keywords", () => {
  const run = compileAndRun(`
    interface Entry { type: string; position: int; }
    function pick(flag: boolean): Entry {
      return match(flag, {
        true: () => ({ type: "first", position: 1 }),
        false: () => ({ type: "last", position: 2 }),
      });
    }
    let entry = pick(true);
    console.log(entry.type, entry.position);
    entry = { type: "next", position: 3 };
    console.log(entry.type, entry.position);
  `);
  expect(run.rust).toContain("r#type: String");
  expect(run).toMatchObject({ code: 0, warnings: "", stdout: "first 1\nnext 3\n" });
});

it.each([
  ["interface Bad { userId: int; user_id: int; }", /same Rust name/],
  ["const x = { id: 1 };", /interface of fields/],
  ["const x: Item = {};", /missing required field.*Item.id/],
  ["const x: Item = { id: 1, extra: true };", /unknown.*extra/],
  ["const x: Item = { id: 1, 'id': 2 };", /twice/],
  ["const x: Item = { id: '1' };", /mismatched.*Item.id/],
  ["const x: Item = { id: 1, tags: ['a', 2] };", /mismatched.*tags/],
  ["const x: Item = { id: 1, nested: { flag: 2 } };", /mismatched.*flag/],
  ["const x: Item = { id: 1 }; x.id = 2;", /constant/],
  ["class C {} const x: C = {};", /interface of fields/],
  ["const x: Item = { ...other };", /spread/],
])("rejects %s", (source, error) => {
  expect(() => rust("interface Nested { flag: boolean; } interface Item { id: int; tags?: string[]; nested?: Nested; } " + source)).toThrow(error);
});
