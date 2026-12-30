// P8-1g: methods, ternaries and loops that return a reference instead of a copy.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const BOX = `interface Row { name: string; tags: string[]; }
class Box { last: Row = { name: "none", tags: [] }; rows: Row[] = [{ name: "a", tags: ["x"] }];
  latest(): Row { return this.last; } nm(): string { return this.last.name; } first(): Row { return this.rows[0]; }
  rename(n: string): string { this.last.name = n; return n; } same(o: string): boolean { return this.latest().name === o; } }
function show(r: Row): string { return r.name + r.tags.length; }
let b = new Box();
`;

describe("a part of a value: generated code", () => {
  it("returns a reference from a method whose result is read", () => {
    const code = rust(BOX + "console.log(b.latest().tags.length, b.nm());");
    expect(code).toContain("fn latest(&self) -> &Row {\n        &self.last\n    }");
    expect(code).toContain("fn nm(&self) -> &str {\n        &self.last.name\n    }");
    expect(code).toContain("b.latest().tags.len() as i32, b.nm())");
  });
  it("keeps the owned result of a method whose result is only kept", () => {
    expect(rust(BOX + "const r = b.first(); console.log(r.name);")).toContain("fn first(&self) -> Row {");
  });
  it("copies beside a call that changes the object", () => {
    expect(rust(BOX + 'console.log(b.latest().name, b.rename("z"));')).toContain("b.latest().clone().name, b.rename(");
  });
  it("lends the branches of a ternary, a loop variable and a literal", () => {
    const code = rust(`interface P { a: string; b: string; }
function pick(p: P, ok: boolean): string { return ok ? p.a : p.b; }
function find(ps: P[], a: string): P { for (const p of ps) { if (p.a === a) return p; } return ps[0]; }
function word(p: P, on: boolean): string { if (!on) return "off"; return p.a; }
const ps: P[] = [{ a: "1", b: "2" }]; console.log(pick(ps[0], true), find(ps, "1").b, word(ps[0], false));`);
    expect(code).toContain("fn pick<'a>(p: &'a P, ok: bool) -> &'a str {\n    if ok { &p.a } else { &p.b }");
    expect(code).toContain("return p;");
    expect(code).toContain('return "off";');
  });
});

describe("a part of a value: native", () => {
  native("copies where the value is kept, moved or changed beside", async () => {
    const source = `const old = b.latest().name; const n = b.rename("k"); console.log(old, n, b.latest().name === b.rename("p"), b.latest().name, b.same("p"));
const held = b.latest(); console.log(show(b.latest()), show(held), b.nm() + b.first().name, \`\${b.nm()}!\`);
let last = b.latest(); last.tags.push("t"); console.log(b.latest().tags.length, [b.nm(), b.first().name].join());
const m = new Map<string, int>([[b.nm(), 3]]); console.log(m.get(b.nm()) ?? 0, b.nm() === "p" ? b.nm() : "no", b.nm().toUpperCase());
for (const t of b.first().tags) console.log(t, b.first().tags.map(x => x + b.nm()).join());`;
    expect(compileAndRun(BOX + source)).toMatchObject({ code: 0, stdout: "none k false p true\np0 p0 pa p!\n1 p,a\n3 p P\nx xp\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/lentParts.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toBe("2 stock 0\npaper card card hidden\nfound\n");
  });
});
