// Shared ownership (P7-5): Rc, Weak and RefCell build a tree whose nodes know their
// parent, and Arc shares a read-only value between threads.
// Run it with: rust-ts run examples/sharedOwnership.ts

class Folder {
  name: string;
  children: Rc<RefCell<Folder>>[];
  // A Weak parent link: a child does not keep its parent alive, so there is no cycle.
  parent: Weak<RefCell<Folder>>;

  constructor(name: string) {
    this.name = name;
    this.children = [];
    this.parent = new Weak<RefCell<Folder>>();
  }
}

function folder(name: string): Rc<RefCell<Folder>> {
  return new Rc(new RefCell(new Folder(name)));
}

function add(parent: Rc<RefCell<Folder>>, child: Rc<RefCell<Folder>>): void {
  child.value.borrowMut(c => { c.parent = parent.downgrade(); });
  parent.value.borrowMut(p => p.children.push(child));
}

/** The names from the root down to this folder, through the parent links. */
function path(node: Rc<RefCell<Folder>>): string {
  const name = node.value.borrow(f => f.name);
  const parent = node.value.borrow(f => f.parent.upgrade());
  return match(parent, {
    Some: (p) => path(p) + "/" + name,
    None: () => name,
  });
}

function main(): void {
  const root = folder("home");
  const docs = folder("docs");
  const notes = folder("notes");
  add(root, docs);
  add(docs, notes);
  console.log(path(notes));
  console.log("children of home:", root.value.borrow(f => f.children.length));
  // notes is held here and by docs.
  console.log("owners of notes:", notes.strongCount());

  // Copies of an Rc share the value: a change through one is seen through the other.
  const alias = notes;
  alias.value.borrowMut(f => { f.name = "todo"; });
  console.log(path(notes), alias.ptrEq(notes));

  // A RefCell alone: a value that changes behind a constant.
  const visits = new RefCell<int>(0);
  for (let i = 0; i < 3; i++) visits.update(n => n + 1);
  console.log("visits:", visits.get());

  // Arc: one read-only list shared by several threads, without copying it.
  const words = new Arc<string[]>(["alpha", "beta", "gamma"]);
  let handles: JoinHandle<int>[] = [];
  for (let t = 0; t < 3; t++) {
    handles.push(spawn(() => words.value[t].length));
  }
  let letters = 0;
  for (const h of handles) letters += h.join();
  console.log("letters:", letters, "owners:", words.strongCount());
}
