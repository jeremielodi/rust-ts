// P7-5: Rc, Arc, Weak and RefCell.

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

const NODE = `
class Node {
  name: string;
  children: Rc<RefCell<Node>>[];
  parent: Weak<RefCell<Node>>;
  constructor(name: string) {
    this.name = name;
    this.children = [];
    this.parent = new Weak<RefCell<Node>>();
  }
}
`;

it("emits Rc, Weak and RefCell, and copies the pointer instead of the value", () => {
  const out = rust(NODE + `
    const root = new Rc(new RefCell(new Node("root")));
    const leaf = new Rc(new RefCell(new Node("leaf")));
    leaf.value.borrowMut(n => { n.parent = root.downgrade(); });
    root.value.borrowMut(n => n.children.push(leaf));
    const alias = leaf;
    const parent = leaf.value.borrow(n => n.parent.upgrade());
    console.log(alias.ptrEq(leaf), leaf.strongCount(), parent.isSome());
    const list = new Rc<int[]>([1, 2]);
    console.log(list.value.length);
  `);
  expect(out).toContain("children: Vec<Rc<RefCell<Node>>>,\n    parent: Weak<RefCell<Node>>,");
  expect(out).toContain("parent: Weak::new()");
  expect(out).toContain("let root = Rc::new(RefCell::new(Node::new(String::from(\"root\"))));");
  expect(out).toContain("let mut guard = (*leaf).borrow_mut();");
  expect(out).toContain("n.parent = Rc::downgrade(&root);");
  expect(out).toContain("let alias = leaf.clone();");
  expect(out).toContain("let guard = (*leaf).borrow();");
  expect(out).toContain("Rc::ptr_eq(&alias, &leaf), (Rc::strong_count(&leaf) as i32)");
  expect(out).toContain("(*list).len() as i32");
  // Copying an Rc never asks for a Clone derive on the value.
  expect(out).not.toContain("#[derive(Clone)]\nstruct Node");
});

native("runs the example without warnings", () => {
  const r = compileAndRun(readFileSync("examples/sharedOwnership.ts", "utf8"));
  expect(r.rust).toContain("let words = Arc::new(vec![");
  expect(r.rust).toContain("let words = words.clone();");
  expect(r).toMatchObject({
    warnings: "", code: 0,
    stdout: "home/docs/notes\nchildren of home: 1\nowners of notes: 2\nhome/docs/todo true\nvisits: 3\nletters: 14 owners: 1\n",
  });
});

native("drops a value once its last Rc is gone, so its Weak gives None", () => {
  const r = compileAndRun(`
    function weakOf(): Weak<string> {
      const temp = new Rc<string>("short-lived");
      return temp.downgrade();
    }
    const kept = new Rc<string>("kept");
    const w = kept.downgrade();
    console.log(weakOf().upgrade().isNone(), w.upgrade().isSome(), new Weak<int>().upgrade().isNone());
    const cell = new RefCell<string[]>([]);
    cell.borrowMut(xs => xs.push("a"));
    cell.set(["b", "c"]);
    console.log(cell.borrow(xs => xs.join(",")), cell.get().length);
  `);
  expect(r).toMatchObject({ warnings: "", code: 0, stdout: "true true true\nb,c 2\n" });
});

it.each([
  ['const r = new Rc(new Node("a"));\nr.value.name = "b";', "the value of an Rc is shared and cannot be changed in place"],
  ["let r = new Rc<int[]>([]);\nr.value.push(1);", "the value of an Rc is shared and cannot be changed in place"],
  ['const r = new Rc(new Node("a"));\nconsole.log(r.name);', "a Rc has no field `name`"],
  ['const r = new Rc(new Node("a"));\nconst s = r;\nconsole.log(r === s);', "=== does not compare a Rc"],
  ["const r = new Rc<int>(1);\nconsole.log(r);", "an Rc cannot be printed"],
  ["const r = new Rc<int>(1);\nconst h = spawn(() => r.value + 1);\nconsole.log(h.join());", "a thread cannot use `r`: an Rc, a Weak or a RefCell stays in its thread"],
  ["const w = new Weak();", "`new Weak` needs the type it refers to"],
  ["const c = new RefCell<int[]>([]);\nc.borrow(xs => xs.push(1));", "`borrow` cannot modify the value"],
  ["const a = new Arc<int>(1);\nconst w = a.downgrade();", "`Arc` has no method `downgrade`"],
])("diagnoses %s", (body, error) => {
  expect(() => rust(NODE + body)).toThrow(error);
});
