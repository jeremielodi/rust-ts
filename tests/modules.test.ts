import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { parse } from "../src/parser.js";
import { compileAndRun, hasRustc } from "./helpers.js";

const native = it.skipIf(!hasRustc());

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
  ['import {x} from "node:fs";', "", /relative/],
  ['import x from "./lib";', "", /named imports/],
  ['import {x} from "./lib";', "function x():int{return 1;}", /does not export/],
  ['import {x} from "./lib";', 'import {y} from "./main";', /cyclic/],
  ['import {x} from "./lib";', 'console.log(1);', /only contain declarations/],
  ['import type {X} from "./lib"; const x = new X();', "export class X {}", /type only/],
])("diagnoses %s", (entry, dep, error) => {
  project({ "lib.ts": dep, "main.ts": entry }, file => {
    expect(() => compile(entry, file)).toThrow(error);
  });
});
