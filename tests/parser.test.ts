import { describe, expect, it } from "vitest";
import { CompileError, formatError } from "../src/diagnostics.js";
import { parse } from "../src/parser.js";

/** Copy without `pos` keys (keeping `undefined` fields). */
function stripPos(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripPos);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== "pos").map(([k, x]) => [k, stripPos(x)]));
  }
  return v;
}

/** AST without positions, for easy comparison. */
function ast(src: string): unknown {
  return stripPos(parse(src));
}

function parseError(src: string): CompileError {
  try {
    parse(src);
  } catch (e) {
    if (e instanceof CompileError) return e;
    throw e;
  }
  throw new Error("an error was expected");
}

const tref = (name: string) => ({ kind: "TypeRef", name, args: [] });
const id = (name: string) => ({ kind: "Identifier", name });
const num = (value: number, raw = String(value)) => ({ kind: "Literal", litKind: "number", value, raw });

describe("functions", () => {
  it("parses `function add` (end of step 2 test)", () => {
    expect(ast("function add(a: number, b: number): number { return a + b; }")).toEqual({
      kind: "Program",
      body: [{
        kind: "FnDecl",
        name: "add",
        params: [{ name: "a", type: tref("number") }, { name: "b", type: tref("number") }],
        returnType: tref("number"),
        body: { kind: "Block", body: [{ kind: "ReturnStmt", value: { kind: "BinaryExpr", op: "+", left: id("a"), right: id("b") } }] },
        exported: false,
      }],
    });
  });

  it("`void` gives a function without a return type", () => {
    expect(ast("function main(): void {}")).toMatchObject({ body: [{ kind: "FnDecl", name: "main", returnType: undefined }] });
  });

  it("`export` marks the function as exported", () => {
    expect(ast("export function f() {}")).toMatchObject({ body: [{ exported: true }] });
  });

  it("generic types and arrays", () => {
    expect(ast("function f(xs: int[]): Result<int, string> { return x; }")).toMatchObject({
      body: [{
        params: [{ type: { kind: "ArrayType", elem: tref("int") } }],
        returnType: { name: "Result", args: [tref("int"), tref("string")] },
      }],
    });
  });
});

describe("variables", () => {
  it("immutable const, mutable let", () => {
    expect(ast("const x = 1; let y: int = 2;")).toMatchObject({
      body: [
        { kind: "LetDecl", name: "x", mutable: false, init: num(1) },
        { kind: "LetDecl", name: "y", mutable: true, type: tref("int") },
      ],
    });
  });

  it("a variable named `mut` is still allowed", () => {
    expect(ast("let mut = 1;")).toMatchObject({ body: [{ kind: "LetDecl", name: "mut", mutable: true }] });
  });

  it("ordinary statements", () => {
    expect(ast("x = 5; f(x); console.log(x); a < b;")).toMatchObject({
      body: [
        { kind: "ExprStmt", expr: { kind: "AssignExpr" } },
        { kind: "ExprStmt", expr: { kind: "CallExpr" } },
        { kind: "ExprStmt", expr: { kind: "CallExpr", callee: { kind: "MemberExpr", property: "log" } } },
        { kind: "ExprStmt", expr: { kind: "BinaryExpr", op: "<" } },
      ],
    });
  });
});

describe("expressions", () => {
  it("respects precedence and associativity", () => {
    expect(ast("x = 1 + 2 * 3 - 4;")).toMatchObject({
      body: [{
        expr: {
          value: {
            op: "-",
            left: { op: "+", left: num(1), right: { op: "*", left: num(2), right: num(3) } },
            right: num(4),
          },
        },
      }],
    });
  });

  it("parentheses, unary and logical operators", () => {
    expect(ast("x = !(a && b) || -c == 2;")).toMatchObject({
      body: [{
        expr: {
          value: {
            op: "||",
            left: { kind: "UnaryExpr", op: "!", operand: { op: "&&" } },
            right: { op: "==", left: { kind: "UnaryExpr", op: "-" } },
          },
        },
      }],
    });
  });

  it("new", () => {
    expect(ast("let p = new Point(1, 2);")).toMatchObject({ body: [{ init: { kind: "NewExpr", className: "Point", args: [num(1), num(2)] } }] });
  });

  it("keeps the raw text of floating-point numbers", () => {
    expect(ast("x = 2.0;")).toMatchObject({ body: [{ expr: { value: { raw: "2.0", value: 2 } } }] });
  });

  it("inserts missing `;` at the end of a line", () => {
    expect(ast("let a = 1\nlet b = a\nconsole.log(b)")).toMatchObject({ body: [{}, {}, { kind: "ExprStmt" }] });
  });
});

describe("if / return", () => {
  it("if / else if / else", () => {
    const fn = parse("function sign(x: int): int { if (x > 0) { return 1; } else if (x < 0) return -1; else { return 0; } }").body[0];
    expect(fn?.kind === "FnDecl" && fn.body).toMatchObject({
      body: [{
        kind: "IfStmt",
        test: { op: ">" },
        then: { kind: "Block" },
        else: { kind: "IfStmt", then: { kind: "ReturnStmt", value: { kind: "UnaryExpr" } }, else: { kind: "Block" } },
      }],
    });
  });

  it("rejects a return outside a function", () => {
    expect(parseError("return 1;").message).toContain("inside a function");
  });
});

describe("interfaces and classes", () => {
  it("interface of fields", () => {
    expect(ast("interface Point { x: double; y: double, label?: string }")).toMatchObject({
      body: [{
        kind: "InterfaceDecl",
        name: "Point",
        fields: [
          { name: "x", type: tref("double"), optional: false },
          { name: "y", type: tref("double") },
          { name: "label", optional: true },
        ],
        methods: [],
      }],
    });
  });

  it("interface of methods (future trait)", () => {
    expect(ast("interface Shape { area(): double; name(): string }")).toMatchObject({
      body: [{ fields: [], methods: [{ name: "area", returnType: tref("double"), body: undefined }, { name: "name", returnType: tref("string") }] }],
    });
  });

  it("class: fields, constructor, methods, static, implements", () => {
    const src = `
      export class Counter implements Printable {
        private count: int = 0;
        name: string;
        constructor(name: string) { this.name = name; }
        increment(): void { this.count += 1; }
        value(): int { return this.count; }
        static zero(): Counter { return new Counter("0"); }
      }`;
    expect(ast(src)).toMatchObject({
      body: [{
        kind: "ClassDecl",
        name: "Counter",
        exported: true,
        implements: [tref("Printable")],
        fields: [
          { name: "count", isPrivate: true, init: num(0) },
          { name: "name", type: tref("string"), init: undefined },
        ],
        ctor: { name: "constructor", params: [{ name: "name" }], body: { body: [{ expr: { kind: "AssignExpr", target: { kind: "MemberExpr", object: { kind: "ThisExpr" } } } }] } },
        methods: [
          { name: "increment", returnType: undefined, isStatic: false },
          { name: "value", returnType: tref("int") },
          { name: "zero", isStatic: true },
        ],
      }],
    });
  });
});

describe("C / Rust habits → TypeScript suggestion", () => {
  const cases: [string, string, string][] = [
    ["C-style variable", "int x = 5;", "let x: int = ...;"],
    ["C-style function", "int add(a: int) { return a; }", "function add(a: int): int"],
    ["C-style parameter", "function f(int a) {}", "a: int"],
    ["C-style field", "class P { int x; }", "x: int;"],
    ["C-style method", "class P { int get() { return 1; } }", "get(...): int"],
    ["C-style generic type", "Result<int, string> f() {}", "function f(a: int): Result<int,string>"],
  ];
  for (const [name, src, hint] of cases) {
    it(name, () => {
      const e = parseError(src);
      expect(e.message).toContain("C-style syntax");
      expect(e.hint).toContain(hint);
    });
  }

  it("`let mut` → let", () => {
    expect(parseError("let mut x = 1;").hint).toContain("write just `let`");
  });

  it("`pub` → export", () => {
    expect(parseError("pub function f() {}").hint).toContain("export");
  });
});

describe("errors", () => {
  it("`null` is rejected, with an Option<T> suggestion", () => {
    const e = parseError("let x = null;");
    expect(e.message).toContain("`null` is not allowed");
    expect(e.hint).toContain("Option<T>");
    expect(e.pos).toBe(8);
  });

  it("`any` is rejected", () => {
    expect(parseError("let x: any = 1;").message).toContain("`any` is not allowed");
  });

  it("no `&` in the source", () => {
    expect(parseError("function f(s: &string) {}").hint).toContain("the compiler chooses the borrow");
  });

  it("inheritance rejected with a suggestion", () => {
    expect(parseError("class A extends B {}").hint).toContain("implements");
  });

  it("missing semicolon on the same line", () => {
    expect(parseError("let a = 1 let b = 2").message).toContain("';' expected");
  });

  it("unclosed block", () => {
    expect(parseError("function f() {\n  return 1;\n").message).toContain("'}' expected");
  });

  it("formatting shows file, line, column and hint", () => {
    const src = "function main() {\n  let x = null;\n}";
    const out = formatError(parseError(src), src, "app.ts");
    expect(out).toBe([
      "error: `null` is not allowed in rust-ts",
      " --> app.ts:2:11",
      "  |",
      "2 |   let x = null;",
      "  |           ^",
      "  = help: use `Option<T>`: `None` for no value, `Some(x)` for a value",
    ].join("\n"));
  });
});
