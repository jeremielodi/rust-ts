// Math (src/codegen/math.ts): rounding, max and min, the other functions and constants,
// the conversions to int, and rust_ts/math.rs.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileError, hasRustc } from "./helpers.js";

const run = promisify(execFile);

/** A double given to console.log (doubleText.ts). */
const shown = (code: string) => `crate::rust_ts_double(${code})`;
const main = (rust: string) => rust.slice(rust.indexOf("fn main"));

describe("Math: rounding", () => {
  it("rounds doubles, halves up with the runtime function", () => {
    const rust = compile("const x: double = 2.345;\nconsole.log(Math.round(x * 100) / 100, Math.floor(x), Math.ceil(-x), Math.trunc(x), Math.round(-2.5));\n");
    expect(main(rust)).toContain(["crate::rust_ts_math_round(x * 100.0) / 100.0", "x.floor()", "(-x).ceil()", "x.trunc()", "crate::rust_ts_math_round(-2.5)"].map(shown).join(", "));
  });

  it("divides integers as doubles, and gives an integer again", () => {
    const rust = compile("const total: int = 41;\nconst limit: int = 20;\nconsole.log(Math.ceil(total / limit), Math.floor(total / 2), Math.round(total));\n");
    expect(main(rust)).toContain("(total as f64 / limit as f64).ceil() as i32, total.div_euclid(2), total)");
  });

  it("converts a double result where an int is expected", () => {
    const rust = compile("function pages(n: int): int {\n  return n;\n}\n\nconst x: double = 2.6;\nconst n: int = Math.round(x);\nconsole.log(n, pages(Math.floor(x)));\n");
    expect(rust).toContain("let n: i32 = crate::rust_ts_math_round(x) as i32;");
    expect(rust).toContain("pages(x.floor() as i32)");
  });

  it("keeps a double beside a literal", () => {
    const rust = compile("const r = Math.floor(Math.random() * 1000);\nconsole.log(r < 1000);\n");
    expect(rust).toContain("let r = (crate::rust_ts_math_random() * 1000.0).floor();");
  });

  it("types the literal of a method call", () => {
    const rust = compile("const days: int = Math.floor(200000000 / 86400000);\nconsole.log(days, Math.floor(-2.5), Math.sqrt(16));\n");
    expect(rust).toContain("let days: i32 = (200000000.0_f64 / 86400000.0).floor() as i32;");
    expect(rust).toContain(["(-2.5_f64).floor()", "16.0_f64.sqrt()"].map(shown).join(", "));
  });
});

describe("Math: max and min", () => {
  it("chains the values, a variable first", () => {
    const rust = compile("const page: int = 0;\nconst limit: int = 500;\nconsole.log(Math.max(page, 1), Math.min(Math.max(limit, 1), 200), Math.max(1, 2), Math.max(0, page));\n");
    expect(main(rust)).toContain("page.max(1), limit.max(1).min(200), 1_i32.max(2), page.max(0)");
  });

  it("folds the elements of an array", () => {
    const rust = compile("const xs: double[] = [1.5, 3];\nconst ns: int[] = [4, 9];\nconsole.log(Math.max(...xs), Math.min(...ns), Math.max(...ns, 0), Math.min(...xs, 2));\n");
    expect(main(rust)).toContain(shown("xs.iter().copied().fold(f64::NEG_INFINITY, f64::max)") + ", " +
      'ns.iter().copied().min().expect("Math.min of an empty array"), ns.iter().copied().fold(0_i32, i32::max), ' + shown("xs.iter().copied().fold(2.0_f64, f64::min)"));
  });

  it("chains several arrays", () => {
    const rust = compile("const a: int[] = [1];\nconst b: int[] = [2];\nconsole.log(Math.max(...a, ...b));\n");
    expect(rust).toContain('a.iter().chain(b.iter()).copied().max().expect("Math.max of an empty array")');
  });

  it("gives the infinities without a value", () => {
    expect(main(compile("console.log(Math.max(), Math.min());\n"))).toContain(["f64::NEG_INFINITY", "f64::INFINITY"].map(shown).join(", "));
  });
});

describe("Math: the other functions and constants", () => {
  it("compiles abs, sign, sqrt, pow, hypot, log and the constants", () => {
    const rust = compile("const a: double = -3.5;\nconst n: int = -4;\nconst u: u8 = 3;\n" +
      "console.log(Math.abs(a), Math.abs(n), Math.abs(u), Math.sign(a), Math.sign(n), Math.sqrt(n), Math.pow(2, 10), Math.pow(a, 2), Math.pow(n, n), Math.hypot(3, 4), Math.log(Math.E), Math.PI);\n");
    expect(main(rust)).toContain([shown("a.abs()"), "n.abs()", "u", shown("crate::rust_ts_math_sign(a)"), "n.signum()", shown("(n as f64).sqrt()"), "2_i32.pow(10)",
      ...["a.powf(2.0)", "(n as f64).powf(n as f64)", "3.0_f64.hypot(4.0)", "std::f64::consts::E.ln()", "std::f64::consts::PI"].map(shown)].join(", "));
  });

  it("adds rust_ts/math.rs with only the functions the program uses", () => {
    const { runtime } = compileProject("const x: double = 1.5;\nconsole.log(Math.round(x), Math.random() < 1);\n");
    const math = runtime.find(f => f.name === "math")!;
    expect(math.code).toContain("pub fn rust_ts_math_round(x: f64) -> f64 {");
    expect(math.code).toContain("pub fn rust_ts_math_random() -> f64 {");
    expect(math.code).not.toContain("rust_ts_math_sign");
    expect(compileProject("console.log(Math.max(1, 2));\n").runtime.some(f => f.name === "math")).toBe(false);
  });

  it("leaves a Math of the file alone", () => {
    const rust = compile("class Math {\n  static twice(n: int): int {\n    return n * 2;\n  }\n}\n\nconsole.log(Math.twice(2));\n");
    expect(rust).toContain("Math::twice(2)");
  });
});

describe("Math: the refused uses", () => {
  it.each([
    ["const n: int = 3;\nconst d: double = 1.5;\nconsole.log(Math.max(n, d));\n", /Math.max between `i32` and `f64`/],
    ["const n: int = 3;\nconsole.log(Math.max(n, 0.5));\n", /Math.max between `i32` and `f64`/],
    ["const s = \"a\";\nconsole.log(Math.abs(s));\n", /Math.abs expects a number, found `String`/],
    ["const s = new Set<int>();\nconsole.log(Math.max(...s));\n", /Math.max\(\.\.\.values\) expects an array/],
    ["console.log(Math.floor());\n", /Math.floor expects one number/],
    ["console.log(Math.clz32(1));\n", /`Math.clz32` is not supported/],
    ["console.log(Math.TAU);\n", /`Math.TAU` is not a constant of Math/],
  ])("%s", (source, message) => {
    expect(compileError(source).message).toMatch(message);
  });
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("Math: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-math-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const servers: ChildProcess[] = [];
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let log = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  beforeAll(async () => {
    ports.native = await freePort();
    ports.node = await freePort();
    const source = readFileSync("examples/http/quotes.ts", "utf8");
    writeFileSync(join(dir, "quotes-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "quotes-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/math.ts", "--dev", "-o", exe("math")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "quotes-native.ts"), "--dev", "-o", exe("quotes")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("quotes"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "quotes-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("prints what Node.js prints", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/math.ts"]);
    const native = await run(exe("math"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("\n3 -2 0 -3 -2 -2\n");
  });

  it("gives random numbers in [0, 1)", async () => {
    const source = "let low = 0;\nfor (let i = 0; i < 10000; i++) {\n  const r = Math.random();\n  if (r < 0 || r >= 1) console.log(\"out\", r);\n  if (r < 0.5) low++;\n}\nconsole.log(low > 4500 && low < 5500);\n";
    writeFileSync(join(dir, "random.ts"), source);
    await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "random.ts"), "--dev", "-o", exe("random")]);
    expect((await run(exe("random"), [])).stdout).toBe("true\n");
  }, 120000);

  it("answers like Express with rounded totals and pages", async () => {
    const json = { "content-type": "application/json" };
    const cases: [string, string][] = [
      ["/quotes", '{"prices":[19.99,4.5,120],"quantity":3,"discount":0.15}'], ["/quotes", '{"prices":[0.1,0.2],"quantity":1,"discount":-1}'],
      ["/quotes", '{"prices":[],"quantity":2,"discount":2}'], ["/pages", '{"total":41,"limit":20}'], ["/pages", '{"total":0,"limit":0}'],
      ["/pages", '{"total":1000,"limit":5000}'],
    ];
    for (const [path, body] of cases) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: json, body });
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, `POST ${path} ${body}`).toEqual(b);
    }
  });
});
