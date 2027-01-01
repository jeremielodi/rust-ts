// A change of a copy that a module constant, or the source of a new list, would not show
// (src/codegen/constantPlaces.ts, src/codegen/staleCopies.ts).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const P = "interface P { name: string; n: int; tags: string[] }\n";
const A = `{ name: "a", n: 1, tags: [] }`, B = `{ name: "b", n: 2, tags: [] }`;
const CONST = `${P}const ps: P[] = [${A}, ${B}];\nconst one: P = ${A};\n`;
const body = (code: string): string => `function run(): void { ${code} }\nrun();`;
const LOCAL = (code: string): string => P + body(`let ps: P[] = [${A}, ${B}]; ${code}`);

describe("a module constant keeps the old object", () => {
  it.each([
    ["a Map of lists", `let m = new Map<string, P[]>(); for (const p of ps) m.set(p.name, [p]); m.get("a")![0].n = 9; console.log(ps[0].n);`, "`m` and `ps` share"],
    ["a list", "let l: P[] = []; l.push(ps[0]); l[0].n = 9; console.log(ps[0].n);", "`l` and `ps` share"],
    ["a variable", "let p = one; p.n = 9; console.log(one.n);", "`p` and `one` share"],
    ["a filtered list", `let l = ps.filter(p => p.n > 0); l[0].tags.push("x"); console.log(ps[0].tags.length);`, "`l` and `ps` share"],
    ["a spread list", "let l = [...ps]; l[1].n = 9; console.log(ps[1].n);", "`l` and `ps` share"],
  ])("refuses %s", (_, code, message) => {
    expect(() => rust(CONST + body(code))).toThrow(message);
  });

  it.each([
    ["read by another function", `function show(): void { console.log(ps[0].n); }\n${body("let l = [ps[0]]; l[0].n = 9; show();")}`],
    ["read by another function, from the top level", "function show(): void { console.log(ps[0].n); }\nlet l = [ps[0]]; l[0].n = 9; show();"],
    ["given by a function", `function pick(): P { return ps[0]; }\n${body("let p = pick(); p.n = 9; console.log(ps[0].n);")}`],
    ["stored by a function", `function add(l: P[]): void { l.push(ps[0]); }\n${body("let l: P[] = []; add(l); l[0].n = 9; console.log(ps[0].n);")}`],
    ["changed by a function", `function bump(p: P): void { p.n++; }\n${body("let l = [ps[0]]; bump(l[0]); console.log(ps[0].n);")}`],
  ])("refuses an object %s", (_, code) => {
    expect(() => rust(CONST + code)).toThrow("and `ps` would keep the old one");
  });

  it("refuses a field that holds the constant", () => {
    expect(() => rust(`const DEFAULTS: string[] = ["a"];
class Cart { items: string[]; constructor() { this.items = DEFAULTS; } add(x: string): void { this.items.push(x); } }
${body(`let c = new Cart(); c.add("b"); console.log(DEFAULTS.length);`)}`)).toThrow("and `DEFAULTS` would keep the old one");
  });

  it("follows a constant of another module", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-constant-copies-"));
    try {
      writeFileSync(join(dir, "plans.ts"), `export ${P}export const ps: P[] = [${A}];\nexport function pick(): P { return ps[0]; }\n`);
      const entry = join(dir, "main.ts");
      const errorOf = (code: string): (() => unknown) => {
        writeFileSync(entry, `import { ps, pick } from "./plans";\n${body(code)}\n`);
        return () => compileProject(readFileSync(entry, "utf8"), entry);
      };
      expect(errorOf("let l = [ps[0]]; l[0].n = 9; console.log(pick().n);")).toThrow("`l` and `ps` share");
      expect(errorOf("let p = pick(); p.n = 9; console.log(ps[0].n);")).toThrow("`p` and `ps` share");
      expect(errorOf("const p = pick(); console.log(ps[0].n, p.n);")).not.toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a new list shares the elements of its source", () => {
  it.each([
    ["a spread", "let l = [...ps]; l[1].n = 9; console.log(ps[1].n);"],
    ["Array.from", "let l = Array.from(ps); l[1].n = 9; console.log(ps[1].n);"],
    ["a sorted copy", "let l = [...ps].sort((a, b) => b.n - a.n); l[0].n = 9; console.log(ps[1].n);"],
    ["two filters", "let l = ps.filter(p => p.n > 0).filter(p => p.n > 1); l[0].n = 9; console.log(ps[1].n);"],
    ["map", "let l = ps.map(p => p); l[0].n = 9; console.log(ps[0].n);"],
    ["map with a block", "let l = ps.map(p => { if (p.n > 1) return { ...p, n: 0 }; return p; }); l[0].n = 9; console.log(ps[0].n);"],
    ["the lists of copied objects", `let l = ps.map(p => ({ ...p })); l[0].tags.push("x"); console.log(ps[0].tags.length);`],
  ])("refuses a change after %s", (_, code) => {
    expect(() => rust(LOCAL(code))).toThrow("`l` and `ps` share");
  });

  it("refuses a change of the values of a Map or a Record", () => {
    expect(() => rust(P + body(`let m = new Map<string, P>([["a", ${A}]]); let l = [...m.values()]; l[0].n = 9; console.log(m.get("a")!.n);`))).toThrow("`l` and `m` share");
    expect(() => rust(P + body(`let r: Record<string, P> = { a: ${A} }; let l = Object.values(r); l[0].n = 9; console.log(r["a"]!.n);`))).toThrow("`l` and `r` share");
  });

  it("refuses a change of the result of a function or a method", () => {
    expect(() => rust(`${P}function wrap(ps: P[]): P[] { return [ps[0]]; }\n${body(`let ps: P[] = [${A}]; let l = wrap(ps); l[0].n = 9; console.log(ps[0].n);`)}`)).toThrow("`l` and `ps` share");
    expect(() => rust(`${P}class St { items: P[] = []; all(): P[] { return [...this.items]; } show(): void { console.log(this.items[0].n); } }
${body(`let s = new St(); s.items.push(${A}); let l = s.all(); l[0].n = 9; s.show();`)}`)).toThrow("`l` and `s` share");
  });
});

describe.skipIf(!hasRustc())("copies made on purpose", () => {
  it.concurrent("runs the example", async () => {
    const r = await compileAndRun(readFileSync("examples/constantCopies.ts", "utf8"));
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("12 2\n35 2\nteam 3\nbasic 10 1\nteam 30 2\n1\n");
    expect(r.warnings).toBe("");
  });

  it.concurrent("accepts lists that change, objects that do not", async () => {
    const r = await compileAndRun(`${P}class St {
  items: P[] = [];
  add(p: P): void { this.items.push(p); }
  all(): P[] { return [...this.items]; }
  first(): P { return this.items[0]; }
  total(): int { let t = 0; for (const p of this.all()) t += p.n; return t; }
  bump(): void { for (let p of this.items) p.n++; }
}
function top(ps: P[]): P[] { return [...ps].filter(p => p.n > 1); }
${body(`let s = new St(); s.add(${A}); s.add(${B}); let l = s.all(); l.push(${A}); const f = s.first();
  console.log(l.length, f.n, f.name, f.tags.length, s.total()); s.bump(); console.log(s.total(), s.all().length);
  let t = top(s.all()); t.push(${A}); console.log(t.length);`)}`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("3 1 a 0 3\n5 2\n3\n");
  });
});
