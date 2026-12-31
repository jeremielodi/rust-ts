// A return before the end of a callback (src/codegen/callbackReturns.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);
const using = (code: string) => `interface P { name: string; city?: string }
function f(ps: P[], ns: int[]): void {
  ${code}
}
f([], []);`;
const flat = (code: string) => rust(using(code)).replace(/\s+/g, " ");

describe("early returns: the generated code", () => {
  it.each([
    ["ns.forEach(n => { if (n < 0) return; console.log(n); });", "if n < 0 { return; }"],
    ["console.log(ns.map(n => { if (n < 0) return 0; return n * 2; }).length);", "if n < 0 { return 0; } n * 2"],
    ["console.log(ns.map(n => { if (n > 1) return 0; return 1.5; }).length);", "return 0.0; } 1.5"],
    ["console.log(ns.map(n => { if (n > 1) return undefined; return n; }).length);", "return None; } Some(n)"],
    ['console.log(ps.map(p => { if (!p.city) return "-"; return p.city; }).length);', 'else { return String::from("-"); }; city.to_owned()'],
    ["console.log(ns.toSorted((a, b) => { if (a < b) return -1; return 1; }).length);", "'callback: { if a < b { break 'callback -1; } 1 }"],
    ["const g = (n: int): int => { if (n > 2) return 1; return 2; };\n  console.log(g(1));", "|n: i32| { if n > 2 { return 1; } 2 }"],
  ])("%s", (code, expected) => {
    expect(flat(code)).toContain(expected);
  });

  it.each([
    ['console.log(ns.map(n => { if (n > 1) return "a"; return 2; }).length);', "this callback returns `String` and `i32`"],
    ["console.log(ns.map(n => { if (n > 1) return; return 2; }).length);", "this return needs a value"],
    ["console.log(ns.map(n => { if (n > 1) return 2; }).length);", "this arm must end with `return value`"],
  ])("refuses %s", (code, message) => {
    expect(() => compile(using(code))).toThrow(message);
  });
});

const CALLBACKS = `interface P { name: string; city?: string; n: int; tags: string[] }
type Shape = { kind: "circle"; r: int } | { kind: "rect"; w: int; h: int };
const ps: P[] = [{ name: "a", city: "Goma", n: 1, tags: ["x", "stop", "y"] }, { name: "", n: 5, tags: [] }, { name: "c", city: "", n: -2, tags: ["z"] }];
const ns: int[] = [3, -1, 4, -1, 5];
let log: string[] = [];
ps.forEach((p, i) => { if (!p.name) { log.push(\`skip \${i}\`); return; } for (const t of p.tags) { if (t === "stop") return; log.push(t); } log.push("end"); });
console.log(log.join());
console.log(ps.map(p => { if (!p.city) return "-"; return p.city.toUpperCase(); }).join(), ps.map(p => { if (p.city === undefined) return undefined; return p.city.length; }).map(x => x ?? -1).join());
console.log(ps.map(p => { if (p.n > 3) { return "big"; } else if (p.n < 0) { return "neg"; } else { return p.name; } }).join(), ns.map(n => { if (n < 0) return 0; return n / 1 * 1; }).join());
console.log(ns.map(n => { if (n === 3) return 0; const half = (n as double) / 2; return half; }).join(), ns.toSorted((a, b) => { if (a < b) return 1; if (a > b) return -1; return 0; }).join());
let sorted = [...ps]; sorted.sort((a, b) => { if (!a.city && b.city) return 1; if (a.city && !b.city) return -1; return a.n - b.n; }); console.log(sorted.map(p => p.n).join());
console.log(ns.reduce((best, n) => { if (n > best) return n; return best; }, -100), ps.reduce((acc, p) => { if (!p.name) return acc; return acc + p.name; }, ">"), ps.find(p => { for (const t of p.tags) if (t === "z") return true; return false; })?.name ?? "?");
console.log(ps.flatMap(p => { if (!p.tags.length) return ["none"]; return p.tags; }).join(), ps.filter(p => { if (p.n < 0) return true; return p.city; }).length, ps.some(p => { if (p.n < 0) return p.tags.length; return false; }));
const shapes: Shape[] = [{ kind: "circle", r: 2 }, { kind: "rect", w: 2, h: 3 }];
console.log(shapes.map(s => { if (s.kind === "circle") return s.r * 3; return s.w * s.h; }).join(), shapes.map(s => { switch (s.kind) { case "circle": return "c"; case "rect": return "r"; } }).join());
const grade = (n: int): string => { if (n > 3) return "high"; if (n < 0) { return "low"; } return "mid"; };
function apply(list: int[], f: (n: int) => string): string { return list.map(n => f(n)).join("/"); }
console.log(apply(ns, grade), apply(ns, n => { if (n < 0) return "x"; return \`\${n}\`; }));
function make(limit: int): (n: int) => boolean { return n => { if (n > limit) return false; return true; }; }
const small = make(3); console.log(ns.filter(n => small(n)).length);
class Bus { fs: ((s: string) => int)[] = []; on(f: (s: string) => int): void { this.fs.push(f); } emit(s: string): int { let t: int = 0; for (const f of this.fs) t += f(s); return t; } }
let bus = new Bus(); bus.on(s => { if (!s) return -1; return s.length; }); console.log(bus.emit(""), bus.emit("abc"));
function check(n: int): int { if (n > 4) throw new Error("too big"); return n; }
try { console.log(ns.map(n => { if (n < 0) return 0; return check(n); }).join()); } catch (e) { console.log((e as Error).message); }
try { ns.forEach(n => { if (n < 0) return; for (const k of [1, 2]) { if (k > 1) return; console.log("n", check(n)); } }); } catch (e) { console.log((e as Error).message); }
try { console.log(ns.filter(n => { if (n < 0) return false; return check(n - 1) > 2; }).join(), ns.findIndex(n => { if (n < 0) return false; return check(n) === 4; })); } catch (e) { console.log("no"); }
const m = new Map<string, int>([["a", 1], ["b", 0]]); console.log("a 1");
console.log(Array.from(m.entries()).map(([k, v]) => { if (!v) return k; return k + v; }).join(), [...m.values()].map(v => { if (v) return "t"; return "f"; }).join());
const nested = ps.map(p => { if (!p.tags.length) return 0; return p.tags.filter(t => { if (t === "x") return false; return true; }).length; }); console.log(nested.join());
`;
const ASYNC = `const wait = (ms: int): Promise<void> => new Promise(r => setTimeout(r, ms));
async function one(n: int): Promise<string> { await wait(5); if (n > 2) throw new Error("bad " + n); return \`r\${n}\`; }
class Bus { fs: ((s: string) => Promise<void>)[] = []; on(f: (s: string) => Promise<void>): void { this.fs.push(f); } async emit(s: string): Promise<void> { for (const f of this.fs) await f(s); } }
export async function main(): Promise<void> {
  const ns: int[] = [0, 1, 2];
  console.log("a1b22c".replace(/\\d+/g, m => { if (m.length > 1) return "#"; return m; }));
  const all = await Promise.all(ns.map(async n => { if (!n) return "zero"; await wait(1); return await one(n); })); console.log(all.join());
  try { await Promise.all([1, 3].map(async n => { if (n < 0) return "neg"; const r = await one(n); return r + "!"; })); } catch (e) { console.log((e as Error).message); }
  let bus = new Bus(); bus.on(async s => { if (!s) return; await wait(1); console.log("got", s); }); await bus.emit(""); await bus.emit("x");
  setTimeout(() => { if (ns.length > 5) return; console.log("timer"); }, 5); await wait(30);
}
`;

describe.skipIf(!hasRustc())("early returns: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-returns-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each([["example", ""], ["callbacks", CALLBACKS]])("%s", async (name, source) => {
    const file = name === "example" ? "examples/earlyReturns.ts" : join(dir, name + ".ts");
    if (source) writeFileSync(file, source);
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = compileAndRun(source || readFileSync(file, "utf8"));
    expect(native).toMatchObject({ code: 0, warnings: "" });
    expect(native.stdout.replace(/\r/g, "").split("\n")).toEqual(node.stdout.replace(/\r/g, "").split("\n"));
  }, 300_000);

  it("async callbacks and timers", async () => {
    const file = join(dir, "later.ts");
    writeFileSync(file, ASYNC);
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file]);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", file, "--dev"]);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
  }, 600_000);
});
