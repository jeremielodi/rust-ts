import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/recursive.ts", "utf8");
const native = it.skipIf(!hasRustc());

it("boxes recursive links and borrows children during traversal", () => {
  const out = rust(example);
  expect(out).toContain("next: Option<Box<Node>>");
  expect(out).toContain("match node.left.as_deref()");
  expect(out).not.toMatch(/\.clone[d]?\(/);
});

native("runs the list and binary tree", () => {
  const result = compileAndRun(example);
  expect(result.stdout.trim()).toBe("6 14");
  expect(result.warnings).toBe("");
});

native("breaks mutual recursion only at the optional edge", () => {
  const result = compileAndRun(`
    interface A { b: B }
    interface B { a?: A }
    const head: A = { b: { a: { b: {} } } };
    console.log(head.b.a.unwrap().b.a.isNone());
  `);
  expect(result.rust).toContain("b: B");
  expect(result.rust).toContain("a: Option<Box<A>>");
  expect(result.stdout.trim()).toBe("true");
});

it("keeps ordinary optional fields and vector elements unboxed", () => {
  const code = rust("interface Folder { children: Folder[]; label?: string }");
  expect(code).toContain("children: Vec<Folder>");
  expect(code).toContain("label: Option<String>");
});

it("rejects required recursion and self-assignment", () => {
  expect(() => rust("interface A { b: B } interface B { a: A }")).toThrow(/required recursive/);
  expect(() => rust("interface N { next?: N } let n: N = {}; n.next = n;")).toThrow(/cyclic/);
});

it("rejects a shared child", () => {
  expect(() => rust(`
    interface T { left?: T; right?: T }
    const leaf: T = {};
    const tree: T = { left: leaf, right: leaf };
  `)).toThrow(/shared recursive/);
});

native("allows scalar reads when attaching a child and explicit Option links", () => {
  const result = compileAndRun(`
    interface N { value: int; next: Option<N> }
    let n: N = { value: 7, next: None };
    n.next = Some({ value: n.value, next: None });
    console.log(n.next.unwrap().value);
  `);
  expect(result.stdout.trim()).toBe("7");
});
