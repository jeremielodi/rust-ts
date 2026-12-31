import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { parse } from "../src/parser.js";
import { compileAndRun, hasRustc } from "./helpers.js";

const native = it.skipIf(!hasRustc());

native("links borrowed trait results across the declaration, implementations and caller", () => {
  project({
    "source.ts": `export interface Source { title(): string; }`,
    "first.ts": `import { Source } from "./source";
      export class First implements Source {
        name: string = "one";
        title(): string { return this.name; }
      }`,
    "second.ts": `import { Source } from "./source";
      export class Second implements Source {
        names: string[] = ["two"];
        title(): string { return this.names[0]; }
      }`,
  }, file => {
    const r = compileAndRun(`
      import { Source } from "./source";
      import { First } from "./first";
      import { Second } from "./second";
      function show(s: Source): void { console.log(s.title().toUpperCase()); }
      const a = new First();
      show(a);
      show(new Second());
      const saved = a.title();
      console.log(saved);
    `, "release", file);
    expect(r.rust.match(/fn title\(&self\) -> &str/g)).toHaveLength(3);
    expect(r.rust).toContain("a.title().to_owned()");
    expect(r).toMatchObject({ code: 0, stdout: "ONE\nTWO\none\n" });
  });
});

native("keeps the imported trait owned when a downstream implementation creates text", () => {
  project({
    "source.ts": `export interface Source { title(): string; }
      export class First implements Source {
        name: string = "one";
        title(): string { return this.name; }
      }`,
  }, file => {
    const r = compileAndRun(`
      import { Source, First } from "./source";
      class Fresh implements Source {
        title(): string { return "two".toUpperCase(); }
      }
      function show(s: Source): void { console.log(s.title().toUpperCase()); }
      show(new First());
      show(new Fresh());
    `, "release", file);
    expect(r.rust.match(/fn title\(&self\) -> String/g)).toHaveLength(3);
    expect(r).toMatchObject({ code: 0, stdout: "ONE\nTWO\n" });
  });
});

native("specializes an imported field interface", () => {
  project({ "slot.ts": "export interface Slot<T> { item: T; }" }, file => {
    const r = compileAndRun(`
      import type { Slot } from "./slot";
      const s: Slot<string> = { item: "ready" };
      console.log(s.item.toUpperCase());
    `, "release", file);
    expect(r.stdout).toBe("READY\n");
  });
});

it("attaches the declaration, specialized types and borrow modes to imported calls", () => {
  project({ "io.ts": `
    export function readFile(lines: string[]): void { lines.push("ok"); }
    export function first<T>(items: T[]): T { return items[0]; }
  ` }, file => {
    const { program } = compileProject(`
      import { readFile as load, first } from "./io";
      let lines: string[] = [];
      load(lines);
      const line = first(lines);
    `, file);
    expect(program.body[1]).toMatchObject({ expr: { binding: {
      kind: "import", name: "readFile", source: expect.stringMatching(/io\.ts$/),
      params: [{ type: "Vec<String>", mode: "mut" }], result: "()",
    } } });
    expect(program.body[2]).toMatchObject({ init: { binding: {
      kind: "import", name: "first", params: [{ type: "Vec<String>", mode: "ref" }], result: "String",
    } } });
  });
});

native("keeps imported, local and callback names distinct after Rust normalization", () => {
  project({ "io.ts": "export function get(n: int): int { return n + 10; }" }, file => {
    const result = compileAndRun(`
      import { get as readFile } from "./io";
      function read_file(n: int): int { return n + 1; }
      function apply(readFile: (n: int) => int): int { return readFile(3); }
      console.log(readFile(3), read_file(3), apply(read_file), apply(readFile));
    `, "debug", file);
    expect(result).toMatchObject({ code: 0, warnings: "", stdout: "13 4 4 13\n" });
  });
});

native("resolves prelude-looking aliases to their actual declarations", () => {
  project({ "lib.ts": "export function length(value: string): int { return value.length; }" }, file => {
    const result = compileAndRun(`
      import { length as Some, length as parseInt } from "./lib";
      function readFile(s: string): int { return Some(s) + parseInt(s); }
      const read_file = 3;
      console.log(readFile("ok"), read_file);
    `, "debug", file);
    expect(result).toMatchObject({ code: 0, warnings: "", stdout: "4 3\n" });
    expect(result.rust).toContain("fn read_file(s: &str)");
  });
});

native("loads package exports and initializes a shared dependency once in import order", () => {
  const source = `
    import type { Row } from "@shop/core";
    import "./setup";
    import { add as sum } from "@shop/core/math";
    import { read } from "@shop/core";
    const row: Row = { id: 7 };
    console.log(sum(read(row), 5));
  `;
  project({
    "main.ts": source,
    "setup.ts": 'import "audit"; console.log("setup");',
    "node_modules/audit/package.json": '{"main":"./src/log.ts"}',
    "node_modules/audit/src/log.ts": 'console.log("audit");',
    "node_modules/@shop/core/package.json": JSON.stringify({ exports: {
      ".": { import: "./index.ts", default: "./fallback.js" }, "./math": "./math.ts",
    } }),
    "node_modules/@shop/core/math.ts": `
      import "audit";
      console.log("math");
      export function add(a: int, b: int): int { return a + b; }
    `,
    "node_modules/@shop/core/index.ts": `
      console.log("core");
      export interface Row { id: int; }
      export function read(row: Row): int { return row.id; }
    `,
  }, file => {
    const result = compileAndRun(source, "debug", file);
    expect(result).toMatchObject({ code: 0, warnings: "", stdout: "audit\nsetup\nmath\ncore\n12\n" });
  });
});

native("skips type-only initialization and initializes before an explicit main", () => {
  const source = `import type { Row } from "./types";
    import "setup";
    function main(): int { const item: Row = { id: 2 }; console.log(item.id); return 0; }`;
  project({
    "main.ts": source,
    "types.ts": 'console.log("skipped"); export interface Row { id: int; }',
    "node_modules/setup/index.ts": 'console.log("ready");',
  }, file => {
    expect(compileAndRun(source, "debug", file)).toMatchObject({ code: 0, warnings: "", stdout: "ready\n2\n" });
  });
});

it.each([
  ["pkg/private", /cannot resolve package/],
  ["pkg/missing", /cannot resolve package/],
  ["pkg/js", /TypeScript source/],
  ["pkg/types", /TypeScript source/],
  ["pkg/../other", /invalid package path/],
])("rejects unsupported or unexported package targets %s", (specifier, error) => {
  const source = `import "${specifier}";`;
  project({
    "main.ts": source,
    "node_modules/pkg/package.json": '{"exports":{"./js":"./index.js","./types":"./index.d.ts"}}',
    "node_modules/pkg/index.js": "throw new Error();",
    "node_modules/pkg/index.d.ts": "export declare function hello(): void;",
    "node_modules/pkg/private.ts": "console.log(1);",
  }, file => expect(() => compile(source, file)).toThrow(error));
});

native("combines local and aliased namespaces with automatic file modules", () => {
  const file = "examples/modules/namespaces.ts";
  const r = compileAndRun(readFileSync(file, "utf8"), "release", file);
  expect(r.rust).toContain("mod shipping {");
  expect(r.rust).not.toContain("mod pricing {");
  expect(r.rust).toContain("mod math {");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "33\n" });
});

it("keeps namespace helpers private and rejects declaration merging", () => {
  expect(() => compile("namespace N { function hidden(): void {} } N.hidden();"))
    .toThrow("N does not export hidden");
  expect(() => compile("namespace N {} namespace N {}")).toThrow("duplicate namespace N");
});

function project(files: Record<string, string>, run: (entry: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "rust-ts modules "));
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

it("preserves named imports, aliases and type-only bindings in the AST", () => {
  expect(parse('import { add as sum, type Item } from "./math";').imports).toMatchObject([
    { source: "./math", bindings: [{ name: "add", local: "sum" }, { name: "Item", typeOnly: true }] },
  ]);
});

native("emits a shared dependency once and keeps the output self-contained", () => {
  const file = "examples/modules/main.ts";
  const r = compileAndRun(readFileSync(file, "utf8"), "release", file);
  expect(r.rust.match(/mod math \{/g)).toHaveLength(1);
  expect(r.rust).toContain("use crate::math::add as with_shipping;");
  expect(r.rust).toContain("pub fn total(items: &Vec<Item>)");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "Subtotal 30\nWith shipping 35\n" });
});

native("resolves index, parent, .js and .ts paths with duplicate basenames", () => {
  project({
    "left/index.ts": 'import { step } from "../right/index.js"; export function calc(x:int):int { return step(x)+1; }',
    "right/index.ts": "export function step(x:int):int { return x*2; }",
  }, file => {
    const r = compileAndRun(`
      import { calc } from "./left";
      import { step } from "./right/index.ts";
      console.log(calc(5), step(2));
    `, "release", file);
    expect(r.stdout).toBe("11 4\n");
    expect(r.rust.match(/mod index/g)).toHaveLength(2);
  });
});

native("preserves ownership, generic constraints, classes and enum formatting", () => {
  project({ "api.ts": `
    export class Counter { n: int = 0; increment(): void { this.n++; } }
    export enum Mode { Fast = "fast", Slow = "slow" }
    export function bump(c: Counter): void { c.increment(); }
    export function first<T>(xs: T[]): T { return xs[0]; }
  ` }, file => {
    const r = compileAndRun(`
      import { Counter, Mode, bump, first } from "./api";
      function head<U>(items: U[]): U { return first(items); }
      let counter = new Counter();
      bump(counter);
      console.log(counter.n, Mode.Fast, head(["Ada"]));
    `, "release", file);
    expect(r.stdout).toBe("1 fast Ada\n");
  });
});

native("shares ordered collection types across modules", () => {
  project({ "data.ts": 'export function make(): Map<string,int> { return new Map([["b",2],["a",1]]); }' }, file => {
    const r = compileAndRun('import {make} from "./data"; const m = make(); for(const [k,v] of m) console.log(k,v);', "release", file);
    expect(r.stdout).toBe("b 2\na 1\n");
    expect(r.rust.match(/struct OrderedMap/g)).toHaveLength(1);
  });
});

it.each([
  ['import {x} from "./missing";', "", /cannot find module/],
  ['import {x} from "node:zlib";', "", /built-ins/],
  ['import x from "./lib";', "", /has no default export/],
  ['import * as x from "./lib"; console.log(x);', "", /x is a namespace import: rust-ts reads it through its members/],
  ['import {x} from "./lib";', "function x():int{return 1;}", /does not export/],
  ['import {x} from "./lib";', 'import {y} from "./main";', /cyclic/],
  ['import {x} from "./lib";', 'const { state } = { state: 1 };', /only contain declarations/],
  ['import type {X} from "./lib"; const x = new X();', "export class X {}", /type only/],
])("diagnoses %s", (entry, dep, error) => {
  project({ "lib.ts": dep, "main.ts": entry }, file => {
    expect(() => compile(entry, file)).toThrow(error);
  });
});
