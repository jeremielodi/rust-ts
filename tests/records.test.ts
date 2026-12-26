// Records and Object.* (src/codegen/records.ts): generated code, errors, the example, and a
// random sequence of operations on difficult keys compared with Node.js.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileAndRun, hasRustc } from "./helpers.js";

describe("Record: generated Rust", () => {
  it("fills a record key by key", () => {
    const rust = compile('function count(words: string[]): Record<string, int> {\n  let counts: Record<string, int> = {};\n  for (const w of words) counts[w] = (counts[w] ?? 0) + 1;\n  return counts;\n}\n');
    expect(rust).toContain("let mut counts: crate::RustTsRecord<i32> = crate::RustTsRecord::new();");
    expect(rust).toContain("counts.set(w.to_owned(), counts.get(w).copied().unwrap_or(0) + 1);");
    expect(rust).toContain("pub struct RustTsRecord<T>");
  });

  it("tests, removes and lists the keys", () => {
    const rust = compile('function f(r: { [key: string]: string }): string {\n  let copy: Record<string, string> = { a: "x", b: "y" };\n  delete copy.a;\n  delete copy["b"];\n  return `${"a" in r} ${Object.keys(r).length} ${Object.keys(copy).join(",")} ${Object.values(r).length}`;\n}\n');
    expect(rust).toContain('let mut copy: crate::RustTsRecord<String> = crate::RustTsRecord::from([(String::from("a"), String::from("x")), (String::from("b"), String::from("y"))]);');
    expect(rust).toContain('copy.remove("a");\n    copy.remove("b");');
    expect(rust).toContain('r.has("a"), r.len() as i32, copy.keys().join(","), r.len() as i32');
  });

  it("lists the fields of an interface that are set", () => {
    const rust = compile("interface User { id: int; name: string; email?: string }\nfunction f(u: User): string[] {\n  return Object.keys(u);\n}\ninterface Size { w: int; h: int }\nfunction g(s: Size): int[] {\n  return Object.values(s);\n}\n");
    expect(rust).toContain('if object.email.is_some() { items.push(String::from("email")); }');
    expect(rust).toContain("vec![s.w, s.h]");
  });

  it("copies the fields of Object.assign", () => {
    const rust = compile('interface User { id: int; name: string; email?: string }\nfunction f(u: User): void {\n  let v = u;\n  Object.assign(v, { name: "x", email: "e" });\n  console.log(v.name, "email" in v, "id" in v, "age" in v);\n}\n');
    expect(rust).toContain('v.name = String::from("x");\n        v.email = Some(String::from("e"));');
    expect(rust).toContain("v.email.is_some(), true, false");
  });

  it("reads and writes records in JSON", () => {
    const p = compileProject('interface Report { totals: Record<string, double> }\nconst r: Report = JSON.parse("{}");\nconsole.log(Object.keys(r.totals).length);\n');
    expect(p.runtime.find(f => f.name === "record")!.code).toContain("impl<'de, T: serde::Deserialize<'de>> serde::Deserialize<'de> for RustTsRecord<T>");
  });
});

describe("Record: errors", () => {
  it.each([
    ["const r: Record<int, string> = {};\n", "the keys of a Record are strings"],
    ["function f(r: Record<string, int>): int {\n  return r[1] ?? 0;\n}\n", "the keys of a Record are strings, not `i32`"],
    ['function f(r: Record<string, int>): void {\n  r["a"] += 1;\n}\n', "`+=` on a key of a Record is not supported"],
    ["interface U { id: int }\nfunction f(u: U): void {\n  delete u.id;\n}\n", "`id` is a required field"],
    ["interface U { id: int; name: string }\nfunction f(u: U): string[] {\n  return Object.values(u);\n}\n", "Object.values of `U` needs fields of one type"],
    ["function f(xs: int[]): string[] {\n  return Object.keys(xs);\n}\n", "Object.keys reads a Record or an interface, not `Vec<i32>`"],
    ["interface U { id: int }\nfunction f(u: U): void {\n  Object.freeze(u);\n}\n", "Object.freeze is not supported yet"],
    ["interface U { id: int }\nfunction f(u: U): U {\n  return Object.assign(u, { id: 2 });\n}\n", "the result of Object.assign is not supported yet"],
    ["interface U { id: int }\nfunction f(u: U): void {\n  Object.assign({}, u);\n}\n", "Object.assign into a new object is not supported yet"],
    ["interface U { id: int }\nfunction f(u: U): void {\n  let v = u;\n  Object.assign(v, { age: 2 });\n}\n", "unknown field: U.age"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

// Keys that JavaScript orders differently: array indexes, numbers that are not indexes, empty keys.
const KEYS = ["0", "1", "2", "10", "9", "01", "-1", "1.5", "4294967294", "4294967295", "", " ", "a", "b", "__proto__x", "é",
  ...Array.from({ length: 60 }, (_, i) => `k${i}`)];

function operations(): number[][] {
  let s = 2026;
  const next = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  return Array.from({ length: 3000 }, (_, i) => [Math.floor(next() * 4), Math.floor(next() * KEYS.length), i]);
}

const PROGRAM = `const KEYS: string[] = ${JSON.stringify(KEYS)};
const OPS: int[][] = ${JSON.stringify(operations())};

export function main(): void {
  let r: Record<string, int> = {};
  for (const op of OPS) {
    const key = KEYS[op[1]];
    if (op[0] === 0 || op[0] === 3) r[key] = op[2];
    else if (op[0] === 1) delete r[key];
    else console.log(\`\${key in r} \${r[key] ?? -1}\`);
    if (op[2] % 250 === 0) console.log(Object.keys(r).join("|"), Object.values(r).join(","), Object.keys(r).length);
  }
  console.log(Object.entries(r).map(([k, v]) => \`\${k}=\${v}\`).join("&"));
}
`;

describe.skipIf(!hasRustc())("Record: Node and native", () => {
  const node = (file: string) => execFileSync(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file], { encoding: "utf8", maxBuffer: 64 << 20 });

  it("prints what Node.js prints for the example", () => {
    // JSON.parse needs serde: a Cargo build.
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-records-"));
    try {
      const exe = join(dir, process.platform === "win32" ? "records.exe" : "records");
      const build = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/records.ts", "--dev", "-o", exe], { encoding: "utf8" });
      expect(build.status, build.stderr).toBe(0);
      expect(build.stderr).not.toMatch(/warning/);
      const native = execFileSync(exe, { encoding: "utf8" });
      expect(native).toBe(node("examples/records.ts"));
      expect(native).toContain("2 10 pens desks 7 3 12 1\n");
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  }, 600000);

  it("orders, sets and removes the keys as JavaScript does", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-record-"));
    try {
      const file = join(dir, "record.ts");
      writeFileSync(file, PROGRAM);
      const expected = node(file);
      const result = compileAndRun(PROGRAM, "debug");
      expect(result.warnings).not.toMatch(/warning/);
      expect(result.stdout.split("\n")).toEqual(expected.split("\n"));
      expect(expected.split("\n").length).toBeGreaterThan(700);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
