// Step 16: discriminated unions → Rust enums with data, narrowed by switch and if.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

const SHAPE = `type Shape =
  | { kind: "circle"; radius: double }
  | { kind: "rect"; width: double; height: double }
  | { kind: "dot" };
`;

describe("unions: frontend", () => {
  it("lowers inline members with their tag field and named members", () => {
    const [u] = parse('type U = { kind: "a"; n: int } | B;').body;
    expect(u).toMatchObject({
      kind: "UnionDecl", name: "U",
      members: [
        { fields: [{ name: "kind", type: { kind: "LiteralType", value: "a" } }, { name: "n" }] },
        { ref: "B" },
      ],
    });
  });

  it("keeps the comments of members and fields", () => {
    const [u] = parse('type U =\n  // first\n  | { kind: "a"; n: int } // trailing\n  | { kind: "b" };').body;
    expect(u).toMatchObject({ members: [{ comments: [{ text: "// first" }] }, {}] });
  });
});

describe("unions: generated Rust", () => {
  it("emits struct variants, unit variants and tuple variants for named members", () => {
    const out = rust(`interface Square { kind: "square"; side: double }\n${SHAPE.replace(";\n", "\n  | Square;\n")}`);
    expect(out).toContain("#[derive(Debug, Clone, PartialEq)]\nstruct Square {\n    side: f64,\n}");
    expect(out).toContain("enum Shape {\n    Circle { radius: f64 },\n    Rect { width: f64, height: f64 },\n    Dot,\n    Square(Square),\n}");
  });

  it("allows variants that are never constructed (TS does not report them), except on exported unions", () => {
    expect(rust(SHAPE)).toContain("#[allow(dead_code)]\n#[derive(Debug, Clone, PartialEq)]\nenum Shape");
    expect(rust("export " + SHAPE)).not.toContain("dead_code");
    const all = rust(SHAPE + 'const a: Shape[] = [{ kind: "circle", radius: 1 }, { kind: "rect", width: 1, height: 2 }, { kind: "dot" }];');
    expect(all).not.toContain("dead_code");
  });

  it("builds variants from object literals, checking the tag", () => {
    const out = rust(SHAPE + 'const c: Shape = { kind: "circle", radius: 2 };\nconst d: Shape = { kind: "dot" };');
    expect(out).toContain("let c: Shape = Shape::Circle { radius: 2.0 };");
    expect(out).toContain("let d: Shape = Shape::Dot;");
  });

  it("wraps a named member where the union is expected", () => {
    const out = rust('interface Dot { kind: "dot"; x: int }\ntype P = Dot | { kind: "none" };\nconst d: Dot = { kind: "dot", x: 1 };\nconst p: P = d;\nconst q: P = { kind: "dot", x: 2 };');
    expect(out).toContain("let d: Dot = Dot { x: 1 };");
    expect(out).toContain("let p: P = P::Dot(d);");
    expect(out).toContain("let q: P = P::Dot(Dot { x: 2 });");
  });

  it("turns an exhaustive switch into the function's match, binding only the fields read", () => {
    const out = rust(SHAPE + `function area(s: Shape): double {
  switch (s.kind) {
    case "circle": return 3.0 * s.radius * s.radius;
    case "rect": return s.width;
    case "dot": return 0;
  }
}`);
    expect(out).toContain("fn area(s: &Shape) -> f64 {\n    match s {\n        Shape::Circle { radius } => 3.0 * *radius * *radius,\n        Shape::Rect { width, .. } => *width,\n        Shape::Dot => 0.0,\n    }\n}");
  });

  it("rebinds a named member to its struct inside the case", () => {
    const out = rust(`interface Square { kind: "square"; side: double }\ntype S = Square | { kind: "none" };
function side(s: S): double {
  switch (s.kind) {
    case "square": return s.side;
    default: return 0;
  }
}`);
    expect(out).toContain("Square(s) => s.side,");
    expect(out).toContain("_ => 0.0,");
  });

  it("borrows the value mutably when a case modifies it", () => {
    const out = rust(`type Item = { kind: "named"; name: string; count: int } | { kind: "empty" };
function rename(item: Item, name: string): void {
  switch (item.kind) {
    case "named":
      item.name = name;
      item.count += 1;
      break;
  }
}`);
    expect(out).toContain("fn rename(item: &mut Item, name: String) {\n    match item {\n        Item::Named { name: name_, count } => {\n            *name_ = name;\n            *count += 1;\n        }\n        _ => {}\n    }\n}");
  });

  it("matches an owned local by reference", () => {
    const out = rust(SHAPE + 'let s: Shape = { kind: "dot" };\nswitch (s.kind) { case "dot": console.log("dot"); break; default: break; }');
    expect(out).toContain('match &s {\n        Shape::Dot => println!("dot"),\n        _ => {}\n    }');
  });

  it("lowers several labels to an or-pattern without bindings", () => {
    const out = rust(SHAPE + 'function round(s: Shape): boolean {\n  switch (s.kind) {\n    case "circle": case "dot": return true;\n    default: return false;\n  }\n}');
    expect(out).toContain("Shape::Circle { .. } | Shape::Dot => true,");
  });

  it("narrows `if (s.kind === ...)` with if let, and else-if chains", () => {
    const out = rust(SHAPE + `function f(s: Shape): double {
  if (s.kind === "circle") {
    return s.radius;
  } else if (s.kind === "rect") {
    return s.height;
  }
  return 0;
}`);
    expect(out).toContain("if let Shape::Circle { radius } = s {\n        return *radius;\n    } else if let Shape::Rect { height, .. } = s {\n        return *height;\n    }");
  });

  it("tests a tag without narrowing with matches!", () => {
    const out = rust(SHAPE + 'function f(s: Shape): boolean { return s.kind !== "dot" && s.kind === "rect"; }');
    expect(out).toContain("!matches!(s, Shape::Dot) && matches!(s, Shape::Rect { .. })");
  });

  it("clones borrowed non-Copy fields when a value is needed", () => {
    const out = rust(`type T = { kind: "text"; body: string } | { kind: "none" };
function keep(t: T): string {
  switch (t.kind) {
    case "text": return t.body;
    default: return "";
  }
}`);
    expect(out).toContain("T::Text { body } => body.clone(),");
  });

  it("renames bindings that would shadow a variable used in the case", () => {
    const out = rust(SHAPE + `function f(s: Shape, radius: double): double {
  switch (s.kind) {
    case "circle": return s.radius + radius;
    default: return radius;
  }
}`);
    expect(out).toContain("Shape::Circle { radius: radius_ } => *radius_ + radius,");
  });

  it("supports optional fields and the interface tag as a constant", () => {
    const out = rust(`type K = { kind: "key"; key: string; repeat?: int } | { kind: "quit" };
const k: K = { kind: "key", key: "a" };
switch (k.kind) {
  case "key": console.log(k.repeat ?? 1); break;
  default: break;
}`);
    expect(out).toContain('let k: K = K::Key { key: String::from("a"), repeat: None };');
    expect(out).toContain("K::Key { repeat, .. } => println!(\"{}\", (*repeat).unwrap_or(1)),");
  });

  it("keeps member and field comments", () => {
    const out = rust(`type U =
  // the first one
  | { kind: "a"; n: int } // trailing
  | {
      kind: "b";
      /** Doc of m. */
      m: int;
    };
const u: U[] = [{ kind: "a", n: 1 }, { kind: "b", m: 2 }];`);
    expect(out).toContain("enum U {\n    // the first one\n    A { n: i32 }, // trailing\n    B {\n        /** Doc of m. */\n        m: i32,\n    },\n}");
  });
});

describe("unions: diagnostics", () => {
  it.each([
    [SHAPE + "function f(s: Shape): double { return s.radius; }", /no field `radius` before narrowing/, /switch \(s\.kind\)/],
    [SHAPE + "function f(s: Shape): void { console.log(s.kind); }", /can only be compared or switched on/, undefined],
    [SHAPE + 'const s: Shape = { kind: "oval", radius: 1 };', /"oval" is not a tag of `Shape`/, /"circle", "rect", "dot"/],
    [SHAPE + "const s: Shape = { radius: 1 };", /missing tag field: Shape\.kind/, undefined],
    [SHAPE + 'const s: Shape = { kind: "circle", width: 1 };', /unknown field: Shape::Circle\.width/, /radius/],
    [SHAPE + 'const s: Shape = { kind: "circle" };', /missing required field: Shape::Circle\.radius/, undefined],
    [SHAPE + 'function f(s: Shape): void { switch (s.kind) { case "circle": case "rect": console.log(s.width); break; } }', /before narrowing/, undefined],
    [SHAPE + 'function f(s: Shape): void { switch (s.kind) { case "square": break; } }', /"square" is not a tag/, undefined],
    [SHAPE + 'function f(s: Shape): void { switch (s.kind) { case "dot": break; case "dot": break; } }', /appears twice/, undefined],
    [SHAPE + 'function f(s: Shape): void { switch (s.kind) { case "dot": console.log(1); case "rect": break; } }', /falls through/, undefined],
    ["type A = { x: int } | { y: int };", /need a common tag field/, undefined],
    ['type A = { kind: "a" } | { kind: "a"; x: int };', /same tag/, undefined],
    ['type A = { kind: "a"; tag: "x" } | { kind: "b"; tag: "y" };', /only have one string literal field/, undefined],
    ['class C { n: int = 0; }\ntype A = C | { kind: "b" };', /must be an interface of fields/, undefined],
    ["type A = int | string;", /unions of primitive types/, undefined],
    ["function f(x: int | string): void {}", /unions of primitive types/, undefined],
    ["type Id = int;", /must be a union of object types/, undefined],
    ["const p: { x: int } = { x: 1 };", /object type must be declared with a name/, undefined],
    ['class C { kind: "c" = "c"; }', /class field cannot have a string literal type/, undefined],
    ['interface P { kind: "p"; x: int }\nconst p: P = { kind: "q", x: 1 };', /`P\.kind` must be "p"/, undefined],
    ['interface P { kind: "p"; x: int }\nconst p: P = { kind: "p", x: 1 };\nconsole.log(p.kind);', /is a tag: its value is always "p"/, undefined],
    ['const k: "a" = "a";', /only allowed as the tag field/, undefined],
    ['interface D { kind: "d" }\ntype P = D | { kind: "n" };\ninterface Other { x: int }\nconst o: Other = { x: 1 };\nconst p: P = o;', /expected `P`, found `Other`/, undefined],
  ])("rejects %s", (source, message, hint) => {
    const e = compileError(source);
    expect(e.message).toMatch(message);
    if (hint) expect(e.hint).toMatch(hint);
  });
});

describe("unions: native", () => {
  native("runs examples/unions.ts like Node.js, without warnings", () => {
    const r = compileAndRun(readFileSync("examples/unions.ts", "utf8"));
    expect(r).toMatchObject({
      stdout: "not a square: 3\nnot a square: 6\ntotal area: 10\ngrown wheel: 18.75\nshapes: 4\nadd 3 to apples\nrename apples as pears\nclear everything\n",
      code: 0,
      warnings: "",
    });
  });

  native("moves a value inside the arm that matched it, and narrows inside loops", () => {
    const r = compileAndRun(`type Event = { type: "key"; key: string } | { type: "click"; x: int } | { type: "quit" };
function keep(e: Event): Event[] {
  let out: Event[] = [];
  out.push(e);
  return out;
}
function count(): int {
  const e: Event = { type: "key", key: "a" };
  switch (e.type) {
    case "key":
      console.log(e.key);
      return keep(e).length;
    default:
      return 0;
  }
}
function firstClick(events: Event[]): int {
  for (const e of events) {
    if (e.type === "click") return e.x;
    else if (e.type === "key") console.log("skip " + e.key);
  }
  return -1;
}
console.log(count());
const events: Event[] = [{ type: "key", key: "b" }, { type: "quit" }, { type: "click", x: 7 }];
console.log(firstClick(events));`);
    expect(r).toMatchObject({ stdout: "a\n1\nskip b\n7\n", code: 0, warnings: "" });
  });
});
