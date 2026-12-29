import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const HAND = "fn main() {\n    println!(\"by hand\");\n}\n";
const REFUSED = "refusing to overwrite a file that rust-ts did not generate";

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-outputs-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const put = (name: string, text: string) => { writeFileSync(join(dir, name), text); return join(dir, name); };
const read = (name: string) => readFileSync(join(dir, name), "utf8");
function cli(...args: string[]) {
  const r = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", ...args], { encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
}

describe("files written by hand", () => {
  it("are kept by build, run and the generation of Rust", () => {
    const app = put("app.ts", "console.log(Math.round(2.5));");
    put("app.rs", HAND);
    for (const args of [["build", app], ["run", app], [app], [app, "-o", join(dir, "app.rs")]]) {
      const r = cli(...args);
      expect(r.code).toBe(1);
      expect(r.out).toContain(REFUSED);
      expect(r.out).toContain("app.rs");
    }
    expect(read("app.rs")).toBe(HAND);
    expect(existsSync(join(dir, "rust_ts"))).toBe(false);
  }, 60_000);

  it("are kept in rust_ts/, before anything is written", () => {
    const app = put("app.ts", "console.log(Math.round(2.5));");
    mkdirSync(join(dir, "rust_ts"));
    put("rust_ts/math.rs", "// mine\n");
    expect(cli(app).out).toContain(REFUSED);
    expect(read("rust_ts/math.rs")).toBe("// mine\n");
    expect(existsSync(join(dir, "app.rs"))).toBe(false);
  }, 60_000);

  it("are kept in the Rust folder of a folder", () => {
    mkdirSync(join(dir, "node"));
    mkdirSync(join(dir, "rust"));
    put("node/app.ts", 'import { sum } from "./sum";\nconsole.log(sum(1, 2));');
    put("node/sum.ts", "export function sum(a: int, b: int): int { return a + b; }");
    put("node/sum.rs", "pub fn sum(a: i32, b: i32) -> i32 {\n    a + b\n}\n");
    const compile = () => cli(join(dir, "node"), "-o", join(dir, "rust"));
    // Twice: the copy of a Rust twin is an output too.
    expect(compile().code).toBe(0);
    expect(compile().code).toBe(0);
    put("rust/app.rs", HAND);
    expect(compile().out).toContain(REFUSED);
    expect(read("rust/app.rs")).toBe(HAND);
  }, 60_000);

  it("are kept beside a WebAssembly module", () => {
    const app = put("app.ts", "export function twice(n: int): int { return n * 2; }");
    put("app.mjs", "// mine\n");
    expect(cli("build", app, "--wasm").out).toContain(REFUSED);
    expect(read("app.mjs")).toBe("// mine\n");
  }, 60_000);
});

it("replaces its own output and empty files", () => {
  const app = put("app.ts", "console.log(1);");
  put("app.rs", "");
  expect(cli(app).code).toBe(0);
  put("app.ts", "console.log(2);");
  writeFileSync(join(dir, "app.rs"), read("app.rs").replaceAll("\n", "\r\n"));
  expect(cli(app).code).toBe(0);
  expect(read("app.rs")).toContain('println!("2");');
}, 60_000);
