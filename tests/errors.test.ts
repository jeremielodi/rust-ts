import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const CHECK = `function check(n: int): int {
  if (n < 0) {
    throw new Error("negative: " + n);
  }
  return n * 2;
}
`;

describe("try/catch: code", () => {
  it("returns a Result only from the functions whose errors reach a try", () => {
    const code = rust(CHECK + `function twice(n: int): int {
  return check(n) + check(n);
}
function unused(n: int): int {
  if (n > 9) throw new Error("big");
  return n;
}
function safe(n: int): int {
  try {
    return twice(n);
  } catch (e) {
    console.log("caught " + (e as Error).message);
    return 0;
  }
}
console.log(safe(3), unused(1));`);
    expect(code).toContain("fn check(n: i32) -> Result<i32, crate::RustTsError> {");
    expect(code).toContain('return Err(crate::RustTsError::new("Error", format!("negative: {n}")));');
    expect(code).toContain("Ok(check(n)? + check(n)?)");
    // Its errors never reach a try: unchanged.
    expect(code).toContain("fn unused(n: i32) -> i32 {");
    expect(code).toContain('panic!("{}", "big");');
    expect(code).toContain(`fn safe(n: i32) -> i32 {
    let e = 'try_1: {
        return match twice(n) {
            Ok(value) => value,
            Err(error) => break 'try_1 error,
        };
    };
    println!("caught {}", e.message);
    return 0;
}`);
  });

  it("leaves programs without try unchanged", () => {
    const code = rust(CHECK + "console.log(check(2));");
    expect(code).toContain("fn check(n: i32) -> i32 {");
    expect(code).not.toContain("RustTsError");
  });

  it("ends the program as before when no try catches a Result function", () => {
    const code = rust(CHECK + "try { check(1); } catch { console.log(\"no\"); }\nconsole.log(check(2));");
    expect(code).toContain("println!(\"{}\", check(2).unwrap_or_else(|error| error.uncaught()));");
    expect(code).toContain(`    let attempt: Result<(), crate::RustTsError> = 'try_1: {
        match check(1) {
            Ok(value) => value,
            Err(error) => break 'try_1 Err(error),
        };
        Ok(())
    };
    if attempt.is_err() {`);
  });

  it("emits a plain block when nothing in the try block can fail", () => {
    const code = rust('try {\n  console.log("a");\n} catch (e) {\n  console.log("never");\n}');
    expect(code).toContain('{\n        println!("a");\n    }');
    expect(code).not.toContain("never");
  });

  it("labels the loop of a break or continue inside a try block", () => {
    const code = rust(CHECK + "for (const x of [1, -2, 3]) {\n  try {\n    if (check(x) > 4) break;\n  } catch {\n    continue;\n  }\n}");
    expect(code).toContain("'outer_1: for x in");
    expect(code).toContain("break 'outer_1;");
  });

  it("returns from a try block after the finally block", () => {
    const code = rust(CHECK + "function f(n: int): int {\n  try {\n    return check(n);\n  } finally {\n    console.log(\"done\");\n  }\n}\nconsole.log(f(1));");
    expect(code).toContain(`    let attempt: Result<i32, crate::RustTsError> = 'try_1: {
        break 'try_1 Ok(match check(n) {
            Ok(value) => value,
            Err(error) => break 'try_1 Err(error),
        });
    };
    println!("done");
    match attempt {
        Ok(value) => return value,
        Err(error) => error.uncaught(),
    }`);
  });

  it("gives the error of a try/finally to the enclosing try", () => {
    const code = rust(CHECK + "try {\n  try {\n    check(-1);\n  } finally {\n    console.log(\"inner\");\n  }\n} catch (e) {\n  console.log(String(e));\n}");
    expect(code).toContain("if let Err(error) = attempt {\n            break 'try_1 Err(error);\n        }");
    expect(code).toContain("println!(\"{}\", e.to_string());");
  });

  it("tests the class of a caught error", () => {
    const code = rust("try {\n  throw new TypeError(\"bad\");\n} catch (e) {\n  if (e instanceof TypeError) console.log(1);\n  if (e instanceof Error) console.log(2);\n}");
    expect(code).toContain('break \'try_1 crate::RustTsError::new("TypeError", String::from("bad"));');
    expect(code).toContain('if e.name == "TypeError" {');
    expect(code).toContain("if true {");
  });

  it("declares the error module with the program", () => {
    const p = compileProject(CHECK + "try { check(1); } catch { }");
    expect(p.runtime.map(f => f.path)).toEqual(["rust_ts/error.rs"]);
    expect(p.rust).toContain("mod rust_ts {\n    pub mod error;\n}\nuse rust_ts::error::RustTsError;");
    expect(p.runtime[0]!.code).toContain("pub struct RustTsError {");
  });

  it("uses the Result forms of JSON.parse, readFile, fetch and pg inside a try", () => {
    const p = compileProject(`import { readFile } from "node:fs/promises";
import pg from "pg";
interface Doc { name: string }
export async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: "postgres://localhost/db" });
  try {
    const doc: Doc = JSON.parse(await readFile("doc.json", "utf8"));
    const response = await fetch("http://localhost/" + doc.name);
    const other: Doc = await response.json();
    const result = await pool.query("SELECT 1 AS id");
    console.log(other.name, result.rowCount ?? 0);
  } catch (e) {
    console.log(String(e));
  }
}`);
    expect(p.rust).toContain("crate::rust_ts_json_parse::<Doc>(&match crate::rust_ts_read_file(\"doc.json\").await.map(");
    expect(p.rust).toContain("crate::RustTsFetchResponse::try_get(&");
    expect(p.rust).toContain("crate::rust_ts_json_parse::<Doc>(&response.text().await)");
    expect(p.rust).toContain("crate::RustTsPgResult::try_rows(sqlx::query(\"SELECT 1 AS id\").fetch_all(&pool).await)");
    expect(p.runtime.find(f => f.name === "error")!.code).toContain("pub async fn rust_ts_read_file(");
  });
});

describe("try/catch: diagnostics", () => {
  it.each([
    ["try {\n  [1, 2].forEach(x => { throw new Error(\"x\"); });\n} catch { }", /error thrown in a callback cannot be caught yet/],
    [CHECK + "try {\n  const ys = [1].map(x => check(x));\n} catch { }", /error thrown in a callback cannot be caught yet/],
    [CHECK + "try {\n  const ys = [1].map(check);\n} catch { }", /error thrown in a callback cannot be caught yet/],
    ["class A {\n  f(): int {\n    throw new Error(\"x\");\n  }\n}\ntry {\n  new A().f();\n} catch { }", /methods and constructors cannot be caught yet/],
    ["export function f(): int {\n  throw new Error(\"x\");\n}\ntry {\n  f();\n} catch { }", /exported function `f` reach a try\/catch/],
    ["function f(n: int): int {\n  ensures((r) => r > 0);\n  if (n < 0) throw new Error(\"x\");\n  return 1;\n}\ntry {\n  f(1);\n} catch { }", /ensures contracts/],
    ["for (const x of [1]) {\n  try {\n    break;\n  } finally { }\n}", /break in a try with finally is not supported/],
    ["function f(): int {\n  try {\n    return 1;\n  } finally {\n    return 2;\n  }\n}", /return in a finally block is not supported/],
    ["try {\n  throw new Error(\"x\");\n} catch (e) {\n  console.log(e);\n}", /prints a caught error with its stack trace/],
    ["const x = 1;\nthrow x;", /throw a caught error or new Error/],
    ["try { } catch ({ message }) { }", /destructuring a caught error/],
    ["try { } catch (e: Error) { }", /has type unknown/],
    ["const n = 1;\nconsole.log(n instanceof Error);", /instanceof tests only a caught error/],
    ["console.log(String(1));", /String\(x\) converts a caught error/],
    ["try {\n  throw new Error(\"x\");\n} catch (e) {\n  console.log((e as Error).stack);\n}", /no property stack/],
    ["throw new Error(\"a\", \"b\");", /throw new Error\(message\)/],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });
});

describe.skipIf(!hasRustc())("try/catch: native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-errors-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /** Runs the program natively and with Node: same output. */
  function sameAsNode(source: string): string {
    const file = join(dir, "program.ts");
    writeFileSync(file, source);
    const node = execFileSync(process.execPath, [file], { encoding: "utf8" });
    const native = compileAndRun(source);
    expect(native.warnings).toBe("");
    expect(native.stdout).toBe(node);
    return node;
  }

  it("catches thrown errors through function calls, loops and finally", () => {
    const out = sameAsNode(CHECK + `function twice(n: int): int {
  return check(n) + check(n);
}
function safe(n: int): int {
  try {
    return twice(n);
  } catch (e) {
    console.log("caught " + (e as Error).message);
    return 0;
  } finally {
    console.log("safe", n);
  }
}
function guarded(n: int): int {
  try {
    if (n > 5) throw new RangeError("too big: " + n);
    return check(n);
  } catch (e) {
    if (e instanceof RangeError) return 5;
    throw e;
  }
}
console.log(safe(3));
console.log(safe(-1));
let total = 0;
for (const x of [1, -2, 3, 4]) {
  try {
    total += check(x);
    if (x > 2) break;
  } catch (e) {
    console.log(\`skip \${x}: \${e}\`);
    continue;
  }
  console.log("ok", x);
}
console.log(total);
try {
  console.log(guarded(9), guarded(2));
  console.log(guarded(-3));
} catch (e) {
  console.log("outer", String(e), (e as Error).name);
}
let attempts = 0;
while (attempts < 3) {
  attempts++;
  try {
    if (attempts < 3) throw new Error("retry");
    console.log("done after", attempts);
  } catch {
    console.log("failed", attempts);
  }
}
try {
  throw new Error("");
} catch (e) {
  console.log(String(e) + "|" + (e as Error).message + "|");
}
`);
    expect(out).toContain("outer Error: negative: -3 Error\n");
  });

  it("ends the program with the panic of an uncaught error", () => {
    const result = compileAndRun(CHECK + "function f(n: int): int {\n  try {\n    return check(n);\n  } finally {\n    console.log(\"cleanup\");\n  }\n}\nconsole.log(f(-4));");
    expect(result.warnings).toBe("");
    expect(result.stdout).toBe("cleanup\n");
    expect(result.code).toBe(101);
    expect(result.stderr).toContain("negative: -4");
  });
});

describe.skipIf(!hasRustc())("try/catch: JSON.parse, readFile and fetch like Node", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-errors-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? name + ".exe" : name);
  let server: Server;
  let base = "";
  let closed = "";

  beforeAll(async () => {
    const files: [string, string][] = [["config", "examples/cli/config.ts"], ["json", join(dir, "json.ts")]];
    writeFileSync(files[1]![1], `interface Doc {
  a: int;
}
const inputs: string[] = ["", "{", "bad", "{\\"a\\":1,}", "[1,2", "{\\"a\\" 1}", "nul", "\\"abc", "1 2",
  "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx", "[1,]", "{\\"a\\":}", "tru1", "tru\\"", "-", "-a", "01", "1.", "1e", "1e+",
  "\\"\\\\x\\"", "\\"\\\\u12g4\\"", "\\"a\\tb\\"", "{\\"a\\":1 \\"b\\":2}", "[1 2]", "{\\"a\\":1}x", "{\\"a\\":1,\\"b\\":2,\\"c\\":3,\\"d\\":4,}",
  "\\n\\n  {", "{\\"a\\":\\r\\n1,}", "  ", "[\\"é\\" x]", "\\"\\\\", "[\\"\\\\uD83D\\\\uDE00\\" 1]", "{1:2}", "nulx", "[-]", "{\\"a\\":01}",
  "{\\"a\\":7}"];
for (const text of inputs) {
  try {
    const doc: Doc = JSON.parse(text);
    console.log("ok", doc.a);
  } catch (e) {
    console.log(String(e));
  }
}
`);
    await Promise.all(files.map(([name, file]) =>
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe(name)], { maxBuffer: 1 << 24 })
        .then(b => expect(b.stderr).not.toMatch(/warning/))));
    writeFileSync(join(dir, "config.json"), '{"name": "local", "retries": 1}');
    writeFileSync(join(dir, "run.mjs"), "const [file] = process.argv.splice(2, 1);\nconst m = await import(file);\nawait m.main();\n");
    server = createServer((req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(req.url === "/bad" ? "{ nope" : JSON.stringify({ name: "remote", retries: 2 }));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no local port");
    base = "http://127.0.0.1:" + address.port;
    const refused = createServer();
    await new Promise<void>(resolve => refused.listen(0, "127.0.0.1", resolve));
    const port = (refused.address() as { port: number }).port;
    await new Promise<void>(resolve => refused.close(() => resolve()));
    closed = `http://127.0.0.1:${port}/`;
  }, 900000);

  afterAll(async () => {
    if (server?.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
  });

  it("reports the messages of V8 for invalid JSON", async () => {
    const node = await run(process.execPath, [join(dir, "json.ts")]);
    const native = await run(exe("json"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("SyntaxError: Unexpected token 'b', \"bad\" is not valid JSON\n");
    expect(native.stdout).toContain("ok 7\n");
  }, 60000);

  it("catches the errors of JSON.parse, readFile and fetch like Node", async () => {
    const args = [join(dir, "config.json"), base + "/ok", base + "/bad", closed];
    const node = await run(process.execPath, [join(dir, "run.mjs"), pathToFileURL("examples/cli/config.ts").href, ...args], { cwd: dir });
    const native = await run(exe("config"), args, { cwd: dir });
    expect(native).toMatchObject({ stdout: node.stdout, stderr: "" });
    expect(native.stdout).toContain("unavailable (TypeError: fetch failed)\n");
    expect(native.stdout).toContain("cannot load: ENOENT: no such file or directory, open '");
  }, 60000);
});
