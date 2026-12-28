import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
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
  it("inspects resolved calls without writing Rust or changing syntax-only AST output", () => {
    fixture('import { readFile as load } from "./io"; const n = load("abc");', (input, dir) => {
      writeFileSync(join(dir, "io.ts"), "export function readFile(s: string): int { return s.length; }");
      const typed = cli(input, "--typed-ast");
      expect(typed.code, typed.out).toBe(0);
      expect(JSON.parse(typed.out).body[0].init.binding).toMatchObject({
        kind: "import", name: "readFile", params: [{ type: "String", mode: "ref" }], result: "i32",
      });
      expect(JSON.parse(cli(input, "--ast").out).body[0].init.binding).toBeUndefined();
      expect(existsSync(input.replace(/\.ts$/, ".rs"))).toBe(false);
    });
  });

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

native("reads every byte unchanged with the binary readFile overload", () => {
  fixture(helloSource, (_, dir) => {
    const app = join(dir, "bytes");
    const result = cli("build", "examples/cli/bytes.ts", "--dev", "-o", app);
    expect(result.code, result.out).toBe(0);
    const exe = process.platform === "win32" ? app + ".exe" : app;
    const path = join(dir, "octets test.bin");
    for (const data of [Buffer.alloc(0), Buffer.from(Array.from({ length: 256 }, (_, i) => i))]) {
      writeFileSync(path, data);
      const expected = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e",
        'import { main } from "./examples/cli/bytes.ts"; await main();', "--", "bytes", path], { encoding: "utf8" });
      expect(expected).toBe(data.length + " " + data.toString("hex") + "\n");
      expect(execFileSync(exe, [path], { encoding: "utf8", env: { ...process.env, PATH: "" } })).toBe(expected);
    }
  });
}, 90000);

native("matches Node stdout, stderr and status for UTF-8 files and JSON errors", () => {
  fixture(helloSource, (_, dir) => {
    const app = join(dir, "words");
    const result = cli("build", "examples/cli/words.ts", "--dev", "-o", app);
    expect(result.code, result.out).toBe(0);
    const exe = process.platform === "win32" ? app + ".exe" : app;
    const run = (path: string, node = false) => {
      const command = node ? process.execPath : exe;
      const args = node ? ["--import", "tsx", "examples/cli/words.mjs", path] : [path];
      const { error, status, stdout, stderr } = spawnSync(command, args, {
        encoding: "utf8", env: node ? process.env : { ...process.env, PATH: "" },
      });
      if (error) throw error;
      return { status, stdout, stderr };
    };
    const file = join(dir, "échantillon test.json");
    const path = relative(process.cwd(), file);
    for (const [content, status, stdout, stderr] of [
      [undefined, 1, "", "error: cannot read file\n"],
      ['{"bad":', 1, "", "error: invalid JSON\n"],
      ['{"displayName":"Été","text":"un  deux trois"}', 0, "Été 3\n", ""],
      [Buffer.concat([Buffer.from('{"displayName":"'), Buffer.from([255]), Buffer.from('","text":""}')]), 0, "� 0\n", ""],
    ] as const) {
      if (content !== undefined) writeFileSync(file, content);
      expect(run(path, true)).toEqual({ status, stdout, stderr });
      expect(run(path)).toEqual({ status, stdout, stderr });
    }
    writeFileSync(file, '{"displayName":"wrong","text":42}');
    expect(run(path)).toEqual({ status: 1, stdout: "", stderr: "error: invalid JSON\n" });
  });
}, 120000);

native("matches Node argv and host paths in a standalone executable", () => {
  fixture(helloSource, (_, dir) => {
    const file = "examples/cli/paths.ts";
    const target = join(dir, "paths");
    const build = cli("build", file, "--dev", "-o", target);
    expect(build.code, build.out).toBe(0);
    const exe = process.platform === "win32" ? target + ".exe" : target;
    const paths = ["folder/../a b.md", ".env", "file.tar.gz", "./", "../", "a/../", "a//b//",
      join(dir, "café.txt"), "--flag", ""];
    if (process.platform === "win32") paths.push("//server/share/file.txt");
    for (const args of [[], paths]) {
      const expected = execFileSync(process.execPath, ["--import", "tsx", file, ...args], { encoding: "utf8" });
      expect(execFileSync(exe, args, { encoding: "utf8", env: { ...process.env, PATH: "" } })).toBe(expected);
    }
  });
}, 30000);

native("emits Tokio only for async entry points and supports both Result paths", () => {
  fixture(helloSource, (input, dir) => {
    const project = join(dir, "async project");
    const manifest = join(project, "Cargo.toml");
    const generate = (file: string) => cli("cargo", file, "-o", project);
    expect(generate(input).code).toBe(0);
    expect(readFileSync(manifest, "utf8")).not.toContain("tokio");
    expect(generate("examples/async/main.ts").code).toBe(0);
    expect(readFileSync(manifest, "utf8")).toContain('tokio = { version = "1", features = ["rt"] }');
    expect(execFileSync("cargo", ["run", "--quiet"], { cwd: project, encoding: "utf8" }))
      .toBe("share: 4\nerror: division by zero\n");
    expect(generate(input).code).toBe(0);
    expect(readFileSync(manifest, "utf8")).not.toContain("tokio");
  });
}, 90000);

it("refreshes Cargo sources while protecting custom manifests and edited Rust", () => {
  fixture(helloSource, (input, dir) => {
    const project = join(dir, "test program-cargo");
    const manifest = join(project, "Cargo.toml");
    const main = join(project, "src", "main.rs");
    expect(cli("cargo", input, "-o", dir).code).toBe(1);
    expect(cli("cargo", input).code).toBe(0);
    const custom = readFileSync(manifest, "utf8") + "\n# local settings\n";
    writeFileSync(manifest, custom);
    writeFileSync(input, 'console.log("updated");');
    expect(cli("cargo", input).code).toBe(0);
    expect(readFileSync(main, "utf8")).toContain("updated");
    expect(readFileSync(manifest, "utf8")).toBe(custom);
    writeFileSync(main, "// my edits");
    expect(cli("cargo", input).out).toContain("refusing to overwrite");
    expect(readFileSync(main, "utf8")).toBe("// my edits");
  });
}, 30000);

native("runs a generated multi-module Cargo project offline", () => {
  fixture(helloSource, (_, dir) => {
    const project = join(dir, "cargo project");
    const result = cli("cargo", "examples/packages/main.ts", "-o", project);
    expect(result.code, result.out).toBe(0);
    expect(execFileSync("cargo", ["run", "--quiet", "--offline"], { cwd: project, encoding: "utf8" }))
      .toBe("Cart ready\nTotal 29\n");
  });
}, 60000);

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

native("runs imported initialization once across tests", () => {
  fixture(`import "./setup";
    test("one", () => assert(true));
    test("two", () => assert(true));`, (input, dir) => {
    writeFileSync(join(dir, "setup.ts"), 'console.log("setup-once");');
    const result = cli("test", input, "--", "--nocapture");
    expect(result.code, result.out).toBe(0);
    expect(result.out.match(/setup-once/g)).toHaveLength(1);
  });
});

native("reuses verified dev builds and invalidates changed inputs, profiles and binaries", () => {
  fixture('import { value } from "./value"; console.log(value());', (input, dir) => {
    const dep = join(dir, "value.ts");
    const exe = join(dir, process.platform === "win32" ? "cache.exe" : "cache");
    const run = (...flags: string[]) => cli("run", input, "-o", exe, ...flags);
    writeFileSync(dep, "export function value(): int { return 1; }");
    expect(run("--dev")).toEqual({ code: 0, out: "1\n" });
    utimesSync(exe, 1000000000, 1000000000);
    expect(run("--dev")).toEqual({ code: 0, out: "1\n" });
    expect(statSync(exe).mtimeMs).toBe(1000000000000);
    writeFileSync(exe, "invalid");
    expect(run("--dev")).toEqual({ code: 0, out: "1\n" });
    writeFileSync(dep, "export function value(): int { ensures(result => result > 0); return -1; }");
    expect(run("--dev").out).toContain("postcondition violated");
    expect(run().out).toContain("postcondition violated");
    // Only the dev profile checks integer overflow, so the two binaries must differ.
    writeFileSync(dep, "export function value(): int { let n = 2147483647; for (let i = 0; i < 1; i++) n += 1; return n; }");
    expect(run("--dev").out).toContain("attempt to add with overflow");
    expect(run()).toEqual({ code: 0, out: "-2147483648\n" });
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

it.each([["--native"], ["--dev"], ["test", "--dev"], ["verify", "--dev"], ["run", "--ast"],
  ["--ast", "--typed-ast"], ["run", "--typed-ast"], ["build", "--unknown"], ["build", "-o"]])(
  "rejects invalid flags %s", (...args) => {
    expect(cli(...args, "examples/hello.ts").code).toBe(1);
  },
);
