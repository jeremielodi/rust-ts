import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasRustc } from "./helpers.js";

const helloSource = 'function main(): void { console.log("Hello, world!"); }';

// Runs the CLI through tsx (same path as `npm run dev`).
function cli(...args: string[]): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", ...args], { encoding: "utf8", stdio: "pipe" });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status: number; stdout: string; stderr: string };
    return { code: err.status, out: err.stdout + err.stderr };
  }
}

describe("CLI", () => {
  it("writes the Rust file (-o)", () => {
    fixture(helloSource, (input, dir) => {
      const out = join(dir, "hello.rs");
      const r = cli(input, "-o", out);
      expect(r.code).toBe(0);
      expect(readFileSync(out, "utf8")).toContain('println!("Hello, world!");');
    });
  });

  it("prints errors with file:line:column", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-cli-"));
    try {
      const src = join(dir, "bad.ts");
      writeFileSync(src, "function main() {\n  const x = 1;\n  x = 2;\n}\n");
      const r = cli(src);
      expect(r.code).toBe(1);
      expect(r.out).toContain("bad.ts:3:3");
      expect(r.out).toContain("= help:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports a missing file with a hint", () => {
    const r = cli("nexiste-pas.ts");
    expect(r.code).toBe(1);
    expect(r.out).toContain("file not found");
    expect(r.out).toContain("help");
  });

  it("prints the usage without arguments", () => {
    expect(cli().out).toContain("Usage");
  });
});

function fixture(source: string, test: (input: string, dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts cli-"));
  try {
    const input = join(dir, "test program.ts");
    writeFileSync(input, source);
    test(input, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const native = it.skipIf(!hasRustc());

native("test reports failed assertions, continues and supports filters", () => {
  fixture(`
    function main(): void { throw new Error("unexpected main"); }
    test("good", () => assert(2 + 2 === 4));
    test("bad", () => assert(false, "intentional {failure}"));
  `, (input, dir) => {
    const existing = join(dir, "test program.rs");
    writeFileSync(existing, "preserve");
    const failed = cli("test", input);
    expect(failed.code).not.toBe(0);
    expect(failed.out).toContain("intentional {failure}");
    expect(failed.out).toContain("1 passed; 1 failed");
    expect(failed.out).not.toContain("unexpected main");
    const filtered = cli("test", input, "--", "good");
    expect(filtered.code, filtered.out).toBe(0);
    expect(filtered.out).toContain("1 passed; 0 failed");
    expect(readFileSync(existing, "utf8")).toBe("preserve");
  });
}, 60000);

native("test runs imported tests once per graph and once per directory", () => {
  fixture('import { sum } from "./lib"; test("entry", () => assert(sum(1,2) === 3));', (input, dir) => {
    writeFileSync(join(dir, "lib.ts"), `
      export function sum(a: int, b: int): int { return a + b; }
      test("library", () => assert(sum(1,1) === 2));
    `);
    const file = cli("test", input);
    expect(file.code, file.out).toBe(0);
    expect(file.out).toContain("2 passed; 0 failed");
    const all = cli("test", dir);
    expect(all.code, all.out).toBe(0);
    expect(all.out.match(/rust_ts_test_library/g)).toHaveLength(1);
    expect(all.out.match(/rust_ts_test_entry/g)).toHaveLength(1);
  });
}, 60000);

it("test reports malformed suites during directory discovery", () => {
  fixture('test("unfinished", () => {', (_input, dir) => {
    const result = cli("test", dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain("test program.ts:1:");
    expect(result.out).toContain("unfinished");
  });
});

it("test refuses an empty suite", () => {
  fixture(helloSource, input => {
    const result = cli("test", input);
    expect(result.code).toBe(1);
    expect(result.out).toContain("no rust-ts tests");
  });
});

it("protects imported files and locates diagnostics inside a dependency", () => {
  fixture('import { x } from "./dep"; console.log(x());', (input, dir) => {
    const file = join(dir, "dep.ts");
    const valid = "export function x(): int { return 1; }";
    writeFileSync(file, valid);
    const overlap = cli(input, "-o", file);
    expect(overlap.code).toBe(1);
    expect(overlap.out).toContain("overwrite");
    expect(readFileSync(file, "utf8")).toBe(valid);
    writeFileSync(file, "export function x(): int {\n  return missing;\n}");
    const error = cli(input);
    expect(error.code).toBe(1);
    expect(error.out).toContain("dep.ts:2:10");
    expect(error.out).toContain("return missing");
  });
}, 30000);

native("runs hello with clean stdout and writes Rust beside the input", () => {
  fixture(helloSource, (input, dir) => {
    expect(cli("run", input, "--", "--help")).toEqual({ code: 0, out: "Hello, world!\n" });
    expect(readFileSync(join(dir, "test program.rs"), "utf8")).toContain("fn main()");
  });
}, 60000);

native("forwards the program exit status", () => {
  fixture(readFileSync("examples/add.ts", "utf8"), input => {
    expect(cli("run", input)).toEqual({ code: 42, out: "40 + 2 = 42\n" });
  });
}, 60000);

native("builds a native executable and never runs a stale binary on failure", () => {
  fixture('console.log("built");', (input, dir) => {
    const target = join(dir, "custom output");
    const build = cli("build", input, "--native", "-o", target);
    expect(build.code, build.out).toBe(0);
    const binary = process.platform === "win32" ? target + ".exe" : target;
    expect(execFileSync(binary, { encoding: "utf8" })).toBe("built\n");
    writeFileSync(input, 'function main(): int { return "wrong"; }');
    const failed = cli("run", input, "-o", target);
    expect(failed.code).toBe(1);
    expect(failed.out).toContain("test program.rs");
    expect(failed.out).not.toContain("built");
  });
}, 60000);

it("protects the source from an overlapping output", () => {
  fixture("console.log(1);", input => {
    expect(cli(input, "-o", input).code).toBe(1);
    expect(readFileSync(input, "utf8")).toBe("console.log(1);");
  });
});

it.each([["--native"], ["run", "--ast"], ["build", "--unknown"], ["build", "-o"]])(
  "rejects invalid flags %s", (...args) => {
    expect(cli(...args, "examples/hello.ts").code).toBe(1);
  },
);
