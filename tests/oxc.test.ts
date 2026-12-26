import { describe, expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { compileError, rust } from "./helpers.js";

describe("Oxc TypeScript frontend", () => {
  it("lowers identifiers, numbers and operators with source positions", () => {
    expect(parse("const y = a === 1.5;").body[0]).toMatchObject({
      kind: "LetDecl", name: "y", mutable: false,
      init: { kind: "BinaryExpr", op: "===", left: { name: "a", pos: 10 }, right: { raw: "1.5", value: 1.5, pos: 16 } },
    });
  });

  it("keeps cooked string values and raw source", () => {
    expect(parse('const s = "a\\nb"').body[0]).toMatchObject({ init: { value: "a\nb", raw: '"a\\nb"' } });
  });

  it("distinguishes nested generic closers from comparisons", () => {
    expect(parse("let x: Option<Option<int>> = None;").body[0]).toMatchObject({
      type: { name: "Option", args: [{ name: "Option", args: [{ name: "int" }] }] },
    });
  });

  it("reads template spans around nested braces", () => {
    expect(parse("`a${ {x: 1}.x }b${c}d`").body[0]).toMatchObject({
      expr: { kind: "TemplateExpr", head: "a", spans: [
        { expr: { kind: "MemberExpr", object: { kind: "ObjectExpr" } }, text: "b" },
        { expr: { name: "c" }, text: "d" },
      ] },
    });
  });

  it("respects automatic semicolon insertion and newlines", () => {
    expect(parse("a\nb").body).toMatchObject([{ pos: 0 }, { pos: 2 }]);
  });

  it("points to the start of an unterminated string", () => {
    expect(compileError('let s = "abc')).toMatchObject({ message: expect.stringContaining("unterminated"), pos: 8 });
  });

  it("preserves Unicode comments and UTF-16 diagnostic offsets", () => {
    const source = "// é🙂\r\nconst name = null;";
    expect(compileError(source).pos).toBe(source.indexOf("null"));
    expect(rust("// é🙂\nconsole.log(1);")).toContain("// é🙂");
  });

  it("rejects invalid TypeScript even when Oxc recovers a partial tree", () => {
    expect(() => parse("const x = a ?? b || c;")).toThrow(/parentheses/);
    expect(() => parse("const x = 1; const y = ;")).toThrow();
  });

  it("reports Oxc scope errors at the duplicate declaration", () => {
    const source = "const name = 1; const name = 2;";
    expect(compileError(source)).toMatchObject({
      pos: source.lastIndexOf("name"), message: expect.stringContaining("already declared"),
    });
  });

  it("rejects valid TypeScript outside the supported language subset", () => {
    expect(() => parse("let x = data;\nx ??= 1;")).toThrow(/AssignmentExpression/);
    expect(() => parse("async function f() {}")).toThrow(/async/);
    expect(() => parse("const x = 1 as any;")).toThrow(/TSAsExpression/);
  });
});
