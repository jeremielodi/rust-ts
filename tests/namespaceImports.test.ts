import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { parse } from "../src/parser.js";
import { compileAndRun, hasRustc } from "./helpers.js";

const native = it.skipIf(!hasRustc());

function project(files: Record<string, string>, run: (entry: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "rust-ts namespace imports "));
  try {
    for (const [name, source] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
    run(join(root, "main.ts"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function projectError(files: Record<string, string>): CompileError {
  let error: unknown;
  project(files, entry => {
    try {
      compileProject(files["main.ts"]!, entry);
    } catch (e) {
      error = e;
    }
  });
  if (!(error instanceof CompileError)) throw new Error("expected a compile error, got " + String(error));
  return error;
}

const MATH = `
  export function double(n: int): int { return n * 2; }
  export interface Pair { a: int; b: int; }
  export enum Sign { Plus, Minus }
  export const LIMIT = 10;
`;

describe("namespace imports", () => {
  it("become the named imports of the members read", () => {
    const program = parse(`
      import * as M from "./math";
      const p: M.Pair = { a: M.double(1), b: M.LIMIT };
      console.log(p.a, M.Sign.Plus);
    `);
    expect(program.imports).toMatchObject([{ source: "./math", bindings: [
      { name: "Pair", local: "Pair", via: "M.Pair" },
      { name: "double", local: "double" },
      { name: "LIMIT", local: "LIMIT" },
      { name: "Sign", local: "Sign" },
    ] }]);
  });

  it("alias a member whose name the module already uses", () => {
    const program = parse(`
      import * as M from "./math";
      function double(n: int): int { return n + n; }
      console.log(M.double(1), double(2));
    `);
    expect(program.imports?.[0]?.bindings).toMatchObject([{ name: "double", local: "M_double" }]);
  });

  it("reuse a named import of the same module", () => {
    const program = parse(`
      import * as M from "./math";
      import { double } from "./math";
      console.log(M.double(1), double(2));
    `);
    expect(program.imports?.map(i => i.bindings.map(b => b.local))).toEqual([[], ["double"]]);
  });

  native("compile to Rust use declarations", () => {
    project({ "math.ts": MATH }, file => {
      const r = compileAndRun(`
        import * as M from "./math";
        function double(n: int): int { return n + 1; }
        const p: M.Pair = { a: M.double(4), b: double(4) };
        const signs: M.Sign[] = [M.Sign.Plus, M.Sign.Minus];
        console.log(p.a, p.b, M.LIMIT, signs[1] === M.Sign.Minus);
      `, "release", file);
      expect(r.rust).toContain("use crate::math::double as m_double;");
      expect(r.rust).toContain("use crate::math::Pair;");
      expect(r).toMatchObject({ code: 0, warnings: "", stdout: "8 5 10 true\n" });
    });
  });

  native("read the Node.js modules that take named imports", () => {
    const r = compileAndRun(`
      import * as path from "node:path";
      console.log(path.basename("a/b.txt"), path.extname("b.txt"));
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "b.txt .txt\n" });
  });

  it("are refused when read as a value", () => {
    expect(() => parse('import * as M from "./math"; const m = M; console.log(m);'))
      .toThrow(/M is a namespace import: rust-ts reads it through its members/);
    expect(() => parse('import * as M from "./math"; console.log(M["double"](1));'))
      .toThrow(/read a member of a namespace import by its name/);
  });

  it("refuse a type member whose name the module declares", () => {
    const error = projectError({
      "math.ts": MATH,
      "main.ts": 'import * as M from "./math"; interface Pair { x: int; } const p: M.Pair = { a: 1, b: 2 }; const q: Pair = { x: 1 }; console.log(p.a, q.x);',
    });
    expect(error.message).toBe("M.Pair is a type, and this module uses the name Pair too");
    expect(error.hint).toBe("rename one of them");
  });
});

describe("re-exports", () => {
  it("are kept in the AST", () => {
    const program = parse(`
      export { f, g as h } from "./a";
      export * from "./b";
    `);
    expect(program.reexports).toMatchObject([
      { source: "./a", names: [{ name: "f", exported: "f" }, { name: "g", exported: "h" }] },
      { source: "./b" },
    ]);
    expect(program.reexports?.[1]?.names).toBeUndefined();
  });

  it("export the local declarations and re-export the imports", () => {
    const program = parse(`
      import { f, g } from "./a";
      function helper(): int { return g(); }
      export { helper, f };
    `);
    expect(program.body[0]).toMatchObject({ kind: "FnDecl", name: "helper", exported: true });
    // f only serves the re-export: the module no longer imports it.
    expect(program.imports?.[0]?.bindings.map(b => b.local)).toEqual(["g"]);
    expect(program.reexports).toMatchObject([{ source: "./a", names: [{ name: "f", exported: "f" }] }]);
  });

  native("import the names from the module that declares them", () => {
    project({
      "math.ts": MATH.replace("export enum Sign { Plus, Minus }", ""),
      "text.ts": 'export function shout(s: string): string { return s.toUpperCase(); }',
      "lib/index.ts": 'export * from "../math"; export { shout as loud } from "../text";',
      "middle.ts": 'import { double } from "./math"; export { double }; export function triple(n: int): int { return n * 3; }',
    }, file => {
      const r = compileAndRun(`
        import { double, LIMIT, loud, type Pair } from "./lib";
        import { double as twice, triple } from "./middle";
        const p: Pair = { a: double(2), b: twice(LIMIT) };
        console.log(loud("ok"), p.a, p.b, triple(2));
      `, "release", file);
      expect(r.rust).toContain("use crate::math::double;");
      expect(r.rust).toContain("use crate::text::shout as loud;");
      expect(r.rust).toContain("use crate::math::double as twice;");
      expect(r.rust).not.toMatch(/mod index/);
      expect(r).toMatchObject({ code: 0, warnings: "", stdout: "OK 4 20 6\n" });
    });
  });

  native("evaluate the module of the names before the module that re-exports them", () => {
    const files = {
      "a.ts": 'export function f(): int { return 1; }\nconsole.log("a");',
      "lib.ts": 'export { f } from "./a";\nconsole.log("lib");',
      "main.ts": 'import { f } from "./lib";\nconsole.log("main", f());',
    };
    project(files, file => {
      const r = compileAndRun(files["main.ts"], "release", file);
      const node = execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
      expect(node).toBe("a\nlib\nmain 1\n");
      expect(r).toMatchObject({ code: 0, warnings: "", stdout: node });
    });
  });

  it("report a name that no module exports", () => {
    const error = projectError({
      "math.ts": MATH,
      "lib.ts": 'export * from "./math";',
      "main.ts": 'import { triple } from "./lib"; console.log(triple(1));',
    });
    expect(error.message).toBe("./lib does not export triple");
  });

  it("refuse export * as and a declaration exported under another name", () => {
    expect(() => parse('export * as m from "./math";')).toThrow(/export \* as is not supported yet/);
    expect(() => parse("function f(): int { return 1; } export { f as g };"))
      .toThrow(/exporting a declaration under another name is not supported yet/);
    expect(() => parse("export { missing };")).toThrow(/cannot export missing: this module does not declare it/);
  });
});

native("runs the barrel example as Node.js does", () => {
  const file = "examples/barrel/main.ts";
  const r = compileAndRun(readFileSync(file, "utf8"), "release", file);
  const node = execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
  expect(r).toMatchObject({ code: 0, warnings: "" });
  expect(r.stdout).toBe(node);
  expect(node).toBe("area=12 x=4 y=6\ndistance 7 6\nDONE! OK! | n=1\n");
  expect(r.rust).toContain("use crate::geometry::distance as shapes_distance;");
});
