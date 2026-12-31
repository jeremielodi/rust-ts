// Predicates that give any value (src/codegen/predicates.ts) and optional values compared with
// ordinary ones (src/codegen/optionalEquality.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const HEAD = "interface P { name: string; n: int; tags: string[]; ok?: boolean; s?: string; c?: int; x?: double; l?: long }\n";
const using = (value: string) => HEAD + `type C = { kind: "dot"; size: int } | { kind: "line" };\nconst cs: C[] = [{ kind: "line" }];\nfunction f(ps: P[], p: P, k: int, t: string): void {\n  console.log(${value});\n}\nf([], { name: "", n: 0, tags: [] }, 1, "a");`;

describe("predicates and optional values: the generated code", () => {
  it.each([
    ["ps.filter(p => p.name).length", "!p.name.is_empty()"],
    ["ps.some(p => p.n)", ".any(|p| {\n        p.n != 0\n"],
    ["ps.every(p => p.tags.length)", "!p.tags.is_empty()"],
    ["ps.filter(p => p.ok).length", "p.ok == Some(true)"],
    ["ps.filter(p => p.n > 1).length", "p.n > 1"],
    ['cs.filter(c => c.kind === "dot" && c.size).length', "if *size != 0)"],
    ["p.c === k", "p.c == Some(k)"],
    ["k !== p.c", "Some(k) != p.c"],
    ["p.ok === true", "p.ok == Some(true)"],
    ["p.s === t", "p.s.as_deref() == Some(t)"],
    ["p.x === 1", "p.x == Some(1.0)"],
  ])("%s", (value, code) => {
    expect(rust(using(value))).toContain(code);
  });

  it.each([
    ["ps.filter(p => p.tags).length", "an array is always true in a condition"],
    ["p.l === k", "operation `===` between `Option<i64>` and `i32`"],
  ])("refuses %s", (value, message) => {
    expect(() => compile(using(value))).toThrow(message);
  });
});

const PREDICATES = `interface P { name: string; ok?: boolean; n: int; tags: string[]; note?: string; price: double }
const ps: P[] = [{ name: "a", n: 1, tags: ["x"], price: 0 }, { name: "", ok: true, n: 0, tags: [], note: "", price: 2.5 }, { name: "c", ok: false, n: 3, tags: ["y", "z"], note: "hey", price: NaN }];
const show = (list: P[]): string => list.map(p => \`\${p.name}\${p.n}\`).join(",");
console.log(show(ps.filter(p => p.name)), show(ps.filter(p => p.ok)), show(ps.filter(p => p.n)), show(ps.filter(p => p.tags.length)), show(ps.filter(p => p.note)), show(ps.filter(p => p.price)));
console.log(ps.some(p => p.n && p.name), ps.every(p => p.name || p.ok), ps.find(p => p.tags.length)?.name ?? "?", ps.findIndex(p => p.note), ps.findLastIndex(p => p.n), ps.findLast(p => p.name)?.n ?? -1);
console.log(show(ps.filter(p => { const t = p.name.trim(); return t && p.tags.length > 1; })), show(ps.filter((p, i) => i)), show(ps.filter(p => p.name).filter(p => p.note)));
console.log(ps.map(p => p.name).filter(n => n).length, ["a", ""].filter(x => x.trim()).join(), [0, 1, 2].filter(n => n % 2).join(), ps.filter(p => p.tags.some(t => t && p.n)).length);
const m = new Map<string, int>([["a", 0], ["b", 2]]); console.log([...m.entries()].filter(([k, v]) => k && v).length, Array.from(m.values()).filter(v => v).length);
const found = ps.filter(p => p.name).map(p => p.name.toUpperCase()); console.log(found.join());
let k: P[] = ps.filter(p => p.note && p.n); console.log(show(k));
console.log(Array.from(m.keys().filter(x => x.length)).length, ps.filter(p => p.ok === true).length);
`;
const EQUALITY = `enum C { A, B }
interface P { ok?: boolean; n?: int; s?: string; x?: double; c?: C; l?: long }
const ps: P[] = [{}, { ok: true, n: 3, s: "a", x: 1, c: C.A, l: 5 }, { ok: false, n: 0, s: "", x: NaN, c: C.B }];
function test(p: P, b: boolean, k: int, t: string, d: double, c: C, q: int | undefined): string {
  return [p.ok === true, p.ok !== false, true === p.ok, p.ok === b, p.n === 3, p.n === k, k === p.n, p.n !== k, p.s === t, t !== p.s, p.s !== "a", p.s === t + "", p.s === t.trim(), p.x === 1, p.x === d, p.x === 1.5, p.c === C.A, c !== p.c, q === p.n, q === k, p.l === 5].map(x => x ? "1" : "0").join("");
}
for (const p of ps) { console.log(test(p, true, 3, "a", 1.0, C.A, undefined)); console.log(test(p, false, 0, "", NaN, C.B, 0)); }
const wanted: string = "a"; const id: int = 3;
console.log(ps.filter(p => p.s === wanted).length, ps.findIndex(p => p.n === id), ps.some(p => p.ok === true && p.s === wanted), ps.find(p => p.s === wanted)?.n === id);
if (ps[1].n === id && ps[1].s) console.log("yes");
const m = new Map<string, int>([["a", 3]]); console.log(m.get("a") === id, m.get("b") === id, m.get("a") !== 3);
`;

describe.skipIf(!hasRustc())("predicates and optional values: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-predicates-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["predicates", PREDICATES], ["equality", EQUALITY]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/predicates.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);
});
