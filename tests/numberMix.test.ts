// Numbers of two types in an assignment, a declaration, an argument or a return (src/codegen/numberMix.ts).
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const start = "let d: double = 1.5; let n: int = 3; let big: long = 4; let f: float = 2.5; let xs: int[] = [1, 2]; let ds: double[] = [1.5];\n" +
  "interface P { x: double; n: int }\nlet p: P = { x: 1, n: 2 };\nfunction add(v: double): void { console.log(v); }\n";
const error = (line: string) => compileError(start + line);

describe("numbers of two types", () => {
  it("refuses them in a compound assignment, with the conversion to write", () => {
    const e = error("d += n;");
    expect(e.message).toBe("operation `+=` between `f64` and `i32`");
    expect(e.hint).toBe("convert the value: n as double");
    for (const line of ["d -= n;", "d *= n * 2;", "d /= -n;", "d += xs.length;", "p.x += n;", "p.x += p.n;", "ds[0] += n;", "d += n > 1 ? n : 2;", "n += d;", "big += n;", "big += xs.length;", "d += f;", "f += n;",
      "for (const x of xs) d += x;", "xs.forEach(x => { d += x; });"])
      expect(error(line).message).toMatch(/^operation `.=` between/);
  });

  it("refuses them where a value takes a type", () => {
    for (const line of ["d = n;", "const a: double = n;", "add(n);", "ds.push(n);", "ds[0] = n;", "const a: double[] = [n];", "n = d;", "const a: long = n * 2;", "const a: int = 1.5;", "n = Math.round(d * 10) / 10;",
      "function g(k: int): double { return k; }\nconsole.log(g(1));"])
      expect(error(line).message).toMatch(/^mismatched types: expected/);
    expect(error("n = d;").hint).toBe("convert the value: d as int");
  });

  it("gives an int to a sum of rounded numbers", () => {
    const code = rust("let d: double = 7.9;\nconst a: int = Math.floor(d) + 1;\nconsole.log(a, d);");
    expect(code).toContain("let a: i32 = d.floor() as i32 + 1;");
  });
});

/** What is accepted: literals, conversions, types found from the uses, and Math where an int is expected. */
const ACCEPTED = `function first<T>(t: T): T { return t; }
function half(n: int): double { return n > 1 ? 1 : 2.5; }
function main(): void {
  let d: double = 1.5; let n: int = 3; let xs: int[] = [1, 2]; let ds: double[] = [1.5, 2.5];
  d += 1; d += n as double; d *= 2; d -= (xs.length as double) * 0.5; d++;
  n += Math.floor(d); n += Math.round(d * 2) - 1;
  console.log(n, xs.length);
  n = (Math.floor(d) + 1) * 3 - Math.round(d * 2);
  xs.push(Math.floor(d) % 4 + 1); xs[0] = Math.ceil(d) + xs[1];
  console.log(xs.join());
  xs = ds.map(v => Math.trunc(v) + n);
  const a: double = first(3); const b: double = n > 2 ? 1 : d; const c: double = ds.find(v => v > 9) ?? 0;
  const root: int = Math.sqrt(9); const e: double = Math.floor(d) + 1; const g: int = Math.abs(-4) * Math.floor(2.5);
  let total = 0; for (const x of xs) total += x;
  ds.push(4); ds[0] = 2; d = total as double;
  console.log(d, n, a, b, c, root, e, g, total, half(1), half(2), xs.join(), ds.join());
}
`;

describe.skipIf(!hasRustc())("numbers of two types: Node and native", () => {
  it("prints what Node.js prints", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-mix-"));
    try {
      writeFileSync(join(dir, "mix.ts"), ACCEPTED + "main();\n");
      const node = spawnSync(process.execPath, ["--import", "tsx", join(dir, "mix.ts")], { encoding: "utf8", cwd: join(import.meta.dirname, "..") });
      const native = compileAndRun(ACCEPTED);
      expect(native.warnings).toBe("");
      expect(node.stderr).toBe("");
      expect(native.stdout).toBe(node.stdout);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
