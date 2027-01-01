// i++ and ++i as values, user["name"], user && user.city (src/codegen/valueForms.ts), process.exit
// and process.exitCode (src/codegen/processExit.ts), compared with Node.js.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

describe("++ and -- as values", () => {
  it("gives the value before or after", () => {
    const code = rust("let i = 1;\nconst a = i++;\nconst b = ++i;\nconsole.log(a, b);");
    expect(code).toContain("let a = { let before = i; i += 1; before };");
    expect(code).toContain("let b = { i += 1; i };");
  });

  it("stays a plain statement where nothing reads it", () => {
    const code = rust("let i = 1;\ni++;\n++i;\nfor (let j = 0; j < 2; ++j) i--;\nconsole.log(i);");
    expect(code).toContain("i += 1;");
    expect(code).not.toContain("before");
  });

  it.each([
    ["two arguments", "let i = 1; console.log(i, i++);"],
    ["the index and the value", "let i = 0; let a = [1, 2]; a[i++] = i; console.log(a[0]);"],
    ["a method that may read the field", "class C { n: int = 0; xs: int[] = [0, 0]; get2(): int { return this.n; } f(): void { this.xs[this.n++] = this.get2(); } }\nlet c = new C(); c.f(); console.log(c.xs[0]);"],
  ])("refuses a value read beside it: %s", (_, code) => {
    expect(() => rust(code)).toThrow("the value that ++ or -- changes is read beside it");
  });

  native("gives the results of Node.js", async () => {
    const r = await compileAndRun(`interface Row { id: int; name: string }
class Ids { next: int = 1; rows: Row[] = []; take(): int { return this.next++; } add(name: string): void { this.rows.push({ id: this.next++, name }); } }
let ids = new Ids(); console.log(ids.take(), ids.take()); ids.add("a"); ids.add("b"); console.log(ids.rows[1].id, ids.rows[1].name, ids.next);
let i = 0; const src = [3, 4, 5]; let out = [0, 0, 0]; let j = 0;
while (i < 3) out[j++] = src[i++] * 2;
console.log(out[0], out[2], i, j); let k = 3; while (k-- > 0) { if (k === 1) break; } console.log(k);
const a = ++k; const b = k-- + 1; console.log(a, b, k, src[--i]);
let f = (x: int): int => { let c = x; return ++c * 2; }; console.log(f(2)); let d = 1.5; const e = d++; console.log(e, d);
let hits = 0; [1, 2].forEach(() => hits++); console.log(hits);`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("1 2\n4 b 5\n6 10 3 3\n1\n2 3 1 5\n6\n1.5 2.5\n2\n");
    expect(r.warnings).toBe("");
  });
});

describe("a value behind &&, and a field read by its name", () => {
  const USER = "interface City { name: string }\ninterface User { name: string; age: int; city?: City; active: boolean }\n";

  it("keeps a condition as it is", () => {
    const code = rust(USER + "function f(u?: User): boolean { if (u && u.active) return true; return false; }\nconsole.log(f());");
    expect(code).toContain("is_some_and");
  });

  it("refuses a value that JavaScript may give as false or an empty text", () => {
    expect(() => rust('function f(ok: boolean): void { const label = ok && "yes"; console.log(label); }\nf(true);')).toThrow("applies to booleans");
    expect(() => rust("function f(s?: string): void { const n = s && s.length; console.log(n ?? 0); }\nf();")).toThrow("applies to booleans");
  });

  it("refuses a name that is not a field", () => {
    expect(() => rust(USER + 'function f(u: User): void { console.log(u["size"]); }')).toThrow("indexing is only allowed");
  });

  native("gives the results of Node.js", async () => {
    const r = await compileAndRun(`${USER}function f(u: User | undefined): string { const n = u && u.name; const c = u && u.city && u.city.name; const on = u && u.active; return \`\${n ?? "none"} \${c ?? "-"} \${on ?? false}\`; }
function age(u?: User): int | undefined { return u && u.age; }
const u: User = { name: "x", age: 3, city: { name: "P" }, active: true };
console.log(f(u), f(undefined), age(u) ?? 0, age() ?? -1); if (u.city && u.city.name === "P") console.log("ok");
const xs = [u].filter(x => x.city && x.active); console.log(xs.length, u["name"], u["city"]!["name"]);
let w = { ...u }; w["name"] = "z"; w["age"] += 2; console.log(w.name, w["age"]);`);
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("x P true none - false 3 -1\nok\n1 x P\nz 5\n");
    expect(r.warnings).toBe("");
  });
});

describe("the end of the program", () => {
  it("narrows after process.exit, as after a throw", () => {
    const code = rust('function f(s: string | undefined): int { if (s === undefined) { process.exit(4); } return s.length; }\nconsole.log(f("a"));');
    expect(code).toContain("std::process::exit(4);");
    expect(code).not.toContain("rust_ts_program");
  });

  native("ends at once, also in a try", async () => {
    const r = await compileAndRun('function f(n: int): int { process.exit(n + 1); }\ntry { console.log("a"); f(4); } catch (e) { console.log("never"); }');
    expect(r.stdout).toBe("a\n");
    expect(r.code).toBe(5);
    expect(r.warnings).toBe("");
  });

  native("goes on with process.exitCode", async () => {
    const r = await compileAndRun('function stop(): void { if (process.exitCode === 3) process.exit(); }\nprocess.exitCode = 3;\nconsole.log("still");\nif (1 > 2) stop();');
    expect(r.stdout).toBe("still\n");
    expect(r.code).toBe(3);
    expect(r.warnings).toBe("");
  });
});

native("runs the example", async () => {
  const r = await compileAndRun(readFileSync("examples/valueForms.ts", "utf8"));
  expect(r.stderr).toBe("");
  expect(r.code).toBe(0);
  expect(r.stdout).toBe("Lisbon unknown unknown\nAna Bob 2 2 3\ntry 2\ntry 1\n");
  expect(r.warnings).toBe("");
});
