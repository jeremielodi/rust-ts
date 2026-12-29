import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileError, hasRustc, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());
const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, ["--import", "tsx", ...args], { encoding: "utf8" });
  return { stdout: r.stdout.replaceAll("\r\n", "\n"), stderr: r.stderr };
};

describe("top-level arrow functions", () => {
  it("become functions when a function calls them", () => {
    const code = rust("const twice = (n: int): int => n * 2;\nfunction f(): int { return twice(3); }\nconsole.log(f());");
    expect(code).toContain("fn twice(n: i32) -> i32 {\n    n * 2\n}");
    expect(code).not.toContain("LazyLock");
  });

  it("stay closures when only main calls them", () => {
    expect(rust("const base = 2;\nconst scale = (n: int): int => n * base;\nconsole.log(scale(3));")).toContain("let scale = |n: i32| n * base;");
  });

  it("take the type of their result from the body, whatever the order", () => {
    const code = rust("const outer = (n: int) => inner(n) > 2;\nconst inner = (n: int) => n + 1;\nconst log = (s: string) => console.log(s);\nfunction f(): void { log(`${outer(3)}`); }\nf();");
    expect(code).toContain("fn outer(n: i32) -> bool {");
    expect(code).toContain("fn inner(n: i32) -> i32 {");
    expect(code).toContain("fn log(s: &str) {");
  });

  it.each([
    ["a recursive arrow without its result", "const f = (n: int) => n < 2 ? 1 : n * f(n - 1);\nfunction g(): int { return f(3); }", "write the type of the result of `f`"],
    ["an async arrow without its result", "const f = async (n: int) => n;", "write the type of the result of `f`"],
    ["an async arrow that is not a Promise", "const f = async (n: int): int => n;", "returns a Promise"],
  ])("refuse %s", (_, source, message) => {
    expect(compileError(source).message).toContain(message);
  });

  native("give the output of Node.js", () => {
    const native = run("src/index.ts", "run", "examples/arrowFunctions.ts");
    const node = run("--import", "./prelude/node.mjs", "examples/async/run.mjs", "examples/arrowFunctions.ts");
    expect(node.stdout).toContain("clock: 07:05");
    expect(native).toEqual({ stdout: node.stdout, stderr: "" });
  }, 60_000);

  native("are exported to other modules", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-arrows-"));
    try {
      writeFileSync(join(dir, "tools.ts"), "const base = 10;\nexport const scaled = (n: int) => next(n) * base;\nconst next = (n: int) => n + 1;\nexport const later = async (n: int): Promise<int> => n * 2;\n");
      writeFileSync(join(dir, "main.ts"), 'import { scaled, later } from "./tools";\nexport async function main(): Promise<void> { console.log(scaled(2), await later(4)); }\n');
      expect(run("src/index.ts", "run", join(dir, "main.ts"))).toEqual({ stdout: "30 8\n", stderr: "" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("String(x)", () => {
  it("is the text of a template", () => {
    const code = rust("function f(n: int, o: int | undefined): string { return String(n) + String(o); }");
    expect(code).toContain("rust_ts_shown(&o)");
    expect(rust("const xs = [1, 2].map(String);\nconsole.log(xs.join());")).toContain('.map(|&x| format!("{x}"))');
  });
});
