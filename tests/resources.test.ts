// P8-2 and P8-3 follow-ups: several resources, await using, for (using ...), drop under Node.js, compound
// operators, other index keys; and x!, the length push returns, rows of an array of arrays.
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const operators = `
class Cells implements Index<long, int> {
  xs: int[] = [1, 2, 3];
  get(i: long): int { return this.xs[i]; }
  set(i: long, v: int): void { this.xs[i] = v; }
}
class Tally implements AddAssign<Tally>, MulAssign<int> {
  n: int;
  constructor(n: int) { this.n = n; }
  addAssign(o: Tally): void { this.n += o.n; }
  mulAssign(k: int): void { this.n *= k; }
}
class Names implements Index<string, string> {
  m: Map<string, string> = new Map();
  get(k: string): string { return this.m.get(k)!; }
  set(k: string, v: string): void { this.m.set(k, v); }
}
function grow(m: Tally, by: Tally): void { m.addAssign(by); m.mulAssign(2); }
let c = new Cells();
c.set(1, c.get(1) + 10);
console.log(c.get(1), c.get(2));
let t = new Tally(2);
const u = new Tally(5);
t.addAssign(u);
grow(t, u);
console.log(t.n, u.n);
let n = new Names();
n.set("a", "one");
console.log(n.get("a"), n.get("a").length);
`;

describe("compound operators and index keys", () => {
  it("writes them as Rust operators", () => {
    const code = rust(operators);
    expect(code).toContain("c[1] += 10;");
    expect(code).toContain("t += &u;");
    expect(code).toContain("*m += by;");
    expect(code).toContain("impl std::ops::AddAssign<&Tally> for Tally {");
    expect(code).toContain("impl std::ops::MulAssign<i32> for Tally {");
    expect(code).toContain("impl std::ops::Index<&str> for Names {");
    expect(code).toContain('n["a"]');
  });

  it("checks the interfaces", () => {
    expect(compileError("class A implements AddAssign<A> { n: int = 0; }\n").message).toBe("AddAssign needs a method addAssign()");
    expect(compileError("class A implements AddAssign<A> { n: int = 0; addAssign(o: A): int { this.n += o.n; return this.n; } }\n").message)
      .toBe("addAssign() returns nothing");
  });
});

describe("resources", () => {
  it("refuses what would dispose at another moment than JavaScript", () => {
    const R = "class R { n: int = 1; [Symbol.dispose](): void { console.log(this.n); } }\n";
    expect(compileError(R + "const rs = [new R()];\nfor (using r of rs) console.log(r.n);\n").message)
      .toBe("for (using ... of ...) reads a generator or an iterator class");
    expect(compileError("for (let i = 0, j = i + 1; i < j; i++) console.log(i);\n").message).toBe("one variable per declaration");
  });
});

describe.skipIf(!hasRustc())("resources: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-resources-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it("prints what Node.js prints for examples/resources.ts", async () => {
    const exe = join(dir, process.platform === "win32" ? "resources.exe" : "resources");
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/resources.ts", "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    const [node, native] = await Promise.all([
      run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", "examples/resources.ts"]),
      run(exe, []),
    ]);
    expect(native.stdout).toBe(node.stdout.replace(/\r\n/g, "\n"));
    expect(native.stdout).toContain("from source to target\ndisconnected target\ndisconnected source\n");
  }, 900000);

  it("runs the operators as the methods", () => {
    expect(compileAndRun(operators)).toMatchObject({ code: 0, warnings: "", stdout: "12 3\n24 5\none 3\n" });
  });

  it("asserts optional values with !, and stops where JavaScript would read undefined", () => {
    const source = `
const m = new Map<string, string>([["a", "b"]]);
const xs = [1, 2, 3];
const v = m.get("a")!;
console.log(v + m.get("a")!, xs.find(x => x > 2)! + 1, m.get("a")!.length, v!);
console.log(m.get("z")!);
`;
    const result = compileAndRun(source);
    expect(result.stdout).toBe("bb 4 1 b\n");
    expect(result.stderr).toContain("a value asserted with ! is undefined");
    expect(result.warnings).toBe("");
  });
});
