// Destructors: a class with [Symbol.dispose]() is released at the end of the block of its
// `using`, on every exit path, in reverse order; drop(x) releases it at once.
// Native only: rust-ts run examples/dispose.ts. JavaScript has no drop(): a `using` keeps the
// dispose method it read at its declaration, and calls it at the end of its block.
class Guard {
  name: string;
  constructor(name: string) { this.name = name; }
  [Symbol.dispose](): void { console.log("close", this.name); }
}

function visit(early: boolean): void {
  using outer = new Guard("outer");
  {
    using inner = new Guard("inner");
    if (early) return;
    drop(inner);
    console.log("after drop");
  }
  console.log("done");
}

export function main(): void {
  visit(false);
  visit(true);
}
