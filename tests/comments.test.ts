// Source comments are preserved in the generated Rust.

import { describe, expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const e2e = hasRustc() ? it : it.skip;

describe("comments: parsing", () => {
  it("attaches leading and trailing comments to statements", () => {
    const p = parse("// lead\nconst a = 1; // trail\nconst b = 2;\n// end\n");
    const [a, b] = p.body;
    expect(a?.comments?.map((c) => [c.text, c.trailing])).toEqual([["// lead", false]]);
    expect(b?.comments?.map((c) => [c.text, c.trailing])).toEqual([["// trail", true]]);
    expect(p.endComments?.map((c) => c.text)).toEqual(["// end"]);
  });

  it("records blank lines after a comment and the column", () => {
    const p = parse("  /* x */\n\nconst a = 1;");
    expect(p.body[0]?.comments?.[0]).toMatchObject({ col: 2, blankAfter: true, trailing: false });
  });

  it("does not lose comments inside expressions", () => {
    const p = parse("f(1, /* one */ 2);\ng();");
    expect(p.body[1]?.comments?.map((c) => c.text)).toEqual(["/* one */"]);
  });

  it("keeps comments on the AST of an exported function", () => {
    const p = parse("/** Doc. */\nexport function f(): void {}");
    expect(p.body[0]?.comments?.map((c) => c.text)).toEqual(["/** Doc. */"]);
  });
});

describe("comments: generated Rust", () => {
  it("keeps doc comments on functions", () => {
    expect(rust("/** Adds. */\nfunction add(a: int, b: int): int { return a + b; }")).toBe(
      "/** Adds. */\nfn add(a: i32, b: i32) -> i32 {\n    a + b\n}\n\nfn main() {\n}",
    );
  });

  it("keeps line and trailing comments in function bodies", () => {
    const out = rust("function main(): void {\n  // say hi\n  console.log(\"hi\"); // greeting\n  // done\n}");
    expect(out).toBe('fn main() {\n    // say hi\n    println!("hi"); // greeting\n    // done\n}');
  });

  it("turns doc comments on statements into plain comments (no rustc warning)", () => {
    const out = rust("function main(): void {\n  /** not an item */\n  const x = 1;\n  /// nor this\n  console.log(x);\n}");
    expect(out).toContain("    /* not an item */\n    let x = 1;");
    expect(out).toContain("    // nor this\n    println!");
  });

  it("re-indents multi-line block comments", () => {
    const out = rust("function main(): void {\n  /**\n   * Block.\n   */\n  console.log(1);\n}");
    expect(out).toContain("    /*\n     * Block.\n     */\n    println!");
  });

  it("converts a block comment containing `/*` (Rust comments nest)", () => {
    expect(rust("/* a /* b */\nfunction main(): void {}")).toBe("// a /* b\nfn main() {\n}");
  });

  it("keeps the blank line after a file header comment", () => {
    expect(rust("// Header.\n\nfunction main(): void {}")).toBe("// Header.\n\nfn main() {\n}");
  });

  it("keeps comments on struct fields, methods and match arms", () => {
    const out = rust(`
class Counter {
  /** Current value. */
  value: int = 0; // starts at zero
  /** Adds one. */
  inc(): void { this.value += 1; }
}
function name(n: int): string {
  return match(n, {
    // the first one
    1: () => "one",
    _: () => "many", // fallback
  });
}`);
    expect(out).toContain("    /** Current value. */\n    value: i32, // starts at zero\n}");
    expect(out).toContain("    /** Adds one. */\n    fn inc(&mut self) {");
    expect(out).toContain('        // the first one\n        1 => String::from("one"),\n        _ => String::from("many"), // fallback');
  });

  it("keeps the comments of top-level statements moved into main", () => {
    expect(rust("// greet\nconsole.log(1); // one")).toBe("fn main() {\n    // greet\n    println!(\"1\"); // one\n}");
  });

  e2e("a heavily commented program compiles without warnings", () => {
    const r = compileAndRun(`// Header.

/**
 * A point.
 */
class Point {
  /** X. */
  x: int; // trailing
  constructor(x: int) {
    // init
    this.x = x; // set
  }
  /// Moves.
  shift(d: int): void {
    this.x += d; // add
    // end of shift
  }
  // end of class
}

/* block
   comment */
function sign(n: int): int {
  /** not a doc */
  if (n > 0) { // positive
    return 1;
  }
  const r = match(n, {
    // zero
    0: () => 0,
    _: () => {
      // negative
      return -1; // value
    },
  });
  return r; // tail
}

function main(): void {
  let p = new Point(1); /* inline */
  p.shift(sign(-5));
  console.log(p.x);
}
// end of file
`);
    expect(r.stdout).toBe("0\n");
    expect(r.warnings).toBe("");
    expect(r.rust).toContain("// end of file");
  });
});
