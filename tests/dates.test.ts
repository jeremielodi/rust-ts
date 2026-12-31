// Date (src/codegen/dates.ts) and the numbers beside doubles (src/codegen/numbers.ts): the
// generated Rust, the errors, the time zones of the runtime, and both examples compared
// with Node.js.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { dateRuntime } from "../src/codegen/dates.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);

describe("dates: generated Rust", () => {
  it("creates dates from now, a text, a time or local parts", () => {
    const rust = compile('function f(text: string, ms: double, n: int): void {\n  const a = new Date();\n  const b = new Date(text);\n  const c = new Date(ms);\n  const d = new Date(n);\n  const e = new Date(2026, 11, 25);\n  const f = new Date(a);\n  console.log(a, b, c, d, e, f);\n}\n');
    expect(rust).toContain("let a = crate::RustTsDate::now();");
    expect(rust).toContain("let b = crate::RustTsDate::parse(text);");
    expect(rust).toContain("let c = crate::RustTsDate::from_time(ms);");
    expect(rust).toContain("let d = crate::RustTsDate::from_time(f64::from(n));");
    expect(rust).toContain("let e = crate::RustTsDate::local(&[2026.0, 11.0, 25.0]);");
    expect(rust).toContain("let f = a;");
    expect(rust).toContain('println!("{a:?} {b:?} {c:?} {d:?} {e:?} {f:?}");');
  });

  it("reads times as doubles and parts as ints", () => {
    const rust = compile('const d = new Date("2026-12-26");\nconst t = d.getTime();\nconst y = d.getFullYear();\nconst iso = d.toISOString().slice(0, 10);\nconsole.log(t, y, iso, Date.now(), Date.UTC(2026, 0), Date.parse("2026"));\n');
    expect(rust).toContain("let t = d.get_time();");
    expect(rust).toContain("let y = d.get_full_year();");
    expect(rust).toContain("d.to_iso_string()");
    expect(rust).toContain("crate::rust_ts_double(crate::RustTsDate::now().get_time()), crate::rust_ts_double(crate::RustTsDate::utc(&[2026.0, 0.0])), crate::rust_ts_double(crate::RustTsDate::parse(\"2026\").get_time())");
  });

  it("compares and subtracts the times", () => {
    const rust = compile("function f(a: Date, b: Date): boolean {\n  return a < b && b.getTime() - a.getTime() > 24 * 3600 * 1000;\n}\n");
    expect(rust).toContain("a.get_time() < b.get_time() && b.get_time() - a.get_time() > 24.0 * 3600.0 * 1000.0");
  });

  it("changes a local date with its setters", () => {
    const rust = compile("let d = new Date();\nd.setDate(d.getDate() + 1);\nd.setHours(0, 0, 0, 0);\nconsole.log(d);\n");
    expect(rust).toContain("let mut d = crate::RustTsDate::now();");
    expect(rust).toContain("d.set_date(f64::from(d.get_date() + 1));");
    expect(rust).toContain("d.set_hours(&[0.0, 0.0, 0.0, 0.0]);");
  });

  it("tests doubles with Number.isNaN and isFinite", () => {
    expect(compile("const x: double = 0.5;\nconsole.log(Number.isNaN(x), isNaN(x / 0), Number.isFinite(x), isFinite(-x));\n"))
      .toContain('println!("{} {} {} {}", x.is_nan(), (x / 0.0).is_nan(), x.is_finite(), (-x).is_finite());');
  });

  it("writes the literals of a constant expression as doubles beside a double", () => {
    expect(compile("const day: double = 24 * 3600 * 1000;\nconsole.log(day);\n")).toContain("let day: f64 = 24.0 * 3600.0 * 1000.0;");
    expect(compile("function f(x: double): double {\n  return x - (60 - 1) * 2;\n}\n")).toContain("x - (60.0 - 1.0) * 2.0");
  });

  it("reads module constants named in capitals", () => {
    const rust = compile("const DAY_MS: double = 24 * 3600 * 1000;\nconst NAMES: string[] = [\"a\"];\nfunction f(): double {\n  return DAY_MS * 2;\n}\nexport function main(): void {\n  console.log(f(), NAMES.length);\n}\n");
    expect(rust).toContain("const DAY_MS: f64 = 24.0 * 3600.0 * 1000.0;");
    expect(rust).toContain("static NAMES_STATIC: LazyLock<Vec<String>>");
    expect(rust).toContain("    #[allow(non_snake_case)]\n    let NAMES = &*NAMES_STATIC;");
    expect(rust).not.toContain("let DAY_MS");
  });

  it("sends dates in JSON as ISO text, or null", () => {
    const rust = compile('import express from "express";\ninterface Meeting {\n  title: string;\n  at: Date;\n}\nconst app = express();\napp.get("/", (req, res) => {\n  const m: Meeting = { title: "a", at: new Date() };\n  res.json(m);\n});\napp.listen(3000);\n');
    expect(rust).toContain("#[derive(serde::Serialize)]");
    expect(rust).toContain("impl serde::Serialize for RustTsDate");
  });
});

describe("dates: errors", () => {
  it.each([
    ["const d = new Date();\nconsole.log(`at ${d}`);\n", "the text of a Date depends on the language of the system"],
    ['const d = new Date();\nconsole.log("at " + d);\n', "the text of a Date depends on the language of the system"],
    ["const d = new Date();\nconst s = String(d);\n", "the text of a Date depends on the language of the system"],
    ["const d = new Date();\nconsole.log(d.toString());\n", "the text of a Date depends on the language of the system"],
    ['const d = new Date();\nconsole.log(d.toLocaleDateString("de-DE"));\n', 'the language "de-DE" is not supported yet'],
    ["const a = new Date();\nconst b = new Date();\nconsole.log(a === b);\n", "=== compares two Date objects, not their times"],
    ["const d = new Date();\nd.setDate(2);\n", "`setDate()` modifies `d`, which is a constant"],
    ["function f(d: Date): void {\n  d.setDate(2);\n}\n", "setDate on `d`: JavaScript would change the date of the caller"],
    ["let d = new Date();\nlet all: Date[] = [];\nfor (let i = 0; i < 3; i++) {\n  all.push(d);\n  d.setDate(d.getDate() + 1);\n}\n", "`d` is copied and later changed by a setter"],
    ["let d = new Date();\nconst copy = d;\nd.setDate(2);\nconsole.log(copy);\n", "`d` is copied and later changed by a setter"],
    ["interface E {\n  at: Date;\n}\nconst e: E = JSON.parse(\"{}\");\n", "JSON.parse gives the text of a date, not a Date"],
    ["const n: int = 3;\nconsole.log(Number.isNaN(n));\n", "an int is never NaN nor infinite: isNaN tests a double"],
    ["const d = new Date(2026, 0, 1, 0, 0, 0, 0, 9);\n", "new Date takes at most 7 values"],
    ["let d = new Date();\nd.setHours(1, 2, 3, 4, 5);\n", "setHours takes 1 to 4 values"],
    ["const t = Date.foo();\n", "Date.foo is not supported"],
    ["function f(d: Date, n: int): double {\n  return d.getTime() + n;\n}\n", "operation `+` between `f64` and `i32`"],
  ])("%s", (source, message) => {
    expect(() => compile(source)).toThrow(message);
  });

  it("accepts a setter after the date is printed or compared, and a copy after the last setter", () => {
    const rust = compile("let d = new Date();\nconsole.log(d, d < new Date());\nd.setDate(2);\nconst kept = d;\nconsole.log(kept);\n");
    expect(rust).toContain("d.set_date(2.0);");
  });
});

/** A folder of TZif files with Europe/Paris: the system's, or the one of Git for Windows. */
function zoneinfo(): string | undefined {
  return [process.env.TZDIR, "/usr/share/zoneinfo", "C:/Program Files/Git/mingw64/share/zoneinfo", "C:/Program Files/Git/usr/share/zoneinfo"]
    .find(dir => dir && existsSync(join(dir, "Europe/Paris")));
}

const ZONE_MAIN = `
fn main() {
    for s in ["1950-07-01T00:00:00Z", "2026-03-29T00:59:59Z", "2026-03-29T01:00:00Z", "2026-10-25T00:59:59Z", "2026-10-25T01:00:00Z",
        "2026-04-04T15:59:59Z", "2026-04-04T16:00:00Z", "2026-10-03T15:59:59Z", "2026-10-03T16:00:00Z", "2050-07-01T00:00:00Z", "2100-12-01T00:00:00Z"] {
        print!("{} ", RustTsDate::parse(s).get_timezone_offset());
    }
    // A time skipped in spring reads with the offset before; a time repeated in autumn is the first one.
    println!("{} {}", RustTsDate::local(&[2026.0, 2.0, 29.0, 2.0, 30.0]), RustTsDate::local(&[2026.0, 9.0, 25.0, 2.0, 30.0]));
}
`;

describe.skipIf(!hasRustc())("dates: time zones of the runtime", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-zones-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  async function build(name: string, code: string): Promise<string> {
    const exe = join(dir, process.platform === "win32" ? `${name}.exe` : name);
    writeFileSync(join(dir, `${name}.rs`), code + ZONE_MAIN);
    await run("rustc", ["--edition", "2021", "-A", "warnings", "-o", exe, join(dir, `${name}.rs`)]);
    return exe;
  }

  it.skipIf(!zoneinfo())("reads TZif files and POSIX rules (the code of Unix)", async () => {
    // Built on any system: the zone is named by ZONE_TEST, as Git Bash does not pass TZ on.
    const code = dateRuntime("RustTsDate", false)!.replace('std::env::var("TZ")', 'std::env::var("ZONE_TEST")')
      .replace("#[cfg(windows)]\nmod zone", "#[cfg(any())]\nmod zone").replace("#[cfg(unix)]\nmod zone", "mod zone")
      .replace("#[cfg(not(any(windows, unix)))]", "#[cfg(any())]");
    const exe = await build("unix", code);
    const zone = async (name: string) => (await run(exe, [], { env: { ...process.env, ZONE_TEST: name, TZDIR: zoneinfo() } })).stdout.trim();
    expect(await zone("Europe/Paris")).toBe("-60 -60 -120 -120 -60 -120 -120 -120 -120 -120 -60 2026-03-29T01:30:00.000Z 2026-10-25T00:30:00.000Z");
    expect(await zone("Australia/Sydney")).toBe("-600 -660 -660 -660 -660 -660 -600 -600 -660 -600 -660 2026-03-28T15:30:00.000Z 2026-10-24T15:30:00.000Z");
    expect(await zone("Asia/Kolkata")).toMatch(/^(-330 ){11}/);
    expect(await zone("XST5XDT,M3.2.0,M11.1.0")).toMatch(/^(240 ){10}300 2026-03-29T06:30:00.000Z/);
    expect(await zone("<+0530>-5:30")).toMatch(/^(-330 ){11}/);
    expect(await zone("")).toMatch(/^(0 ){11}2026-03-29T02:30:00.000Z/);
  }, 120000);

  it.skipIf(process.platform !== "win32")("follows the rules of a Windows zone for each year", async () => {
    // The zone of Paris instead of the zone of the system.
    const code = dateRuntime("RustTsDate", false)!.replace("unsafe { GetDynamicTimeZoneInformation(&mut zone) };", `let mut index = 0;
            while unsafe { EnumDynamicTimeZoneInformation(index, &mut zone) } == 0 {
                if String::from_utf16_lossy(&zone.key_name).split('\\0').next() == Some("Romance Standard Time") { break; }
                index += 1;
            }`).replace('#[link(name = "kernel32")]', `#[link(name = "advapi32")]
    unsafe extern "system" {
        fn EnumDynamicTimeZoneInformation(index: u32, zone: *mut TimeZone) -> u32;
    }
    #[link(name = "kernel32")]`);
    const { stdout } = await run(await build("windows", code), []);
    // Windows applies its oldest rules to 1950, when Paris had no summer time.
    expect(stdout.trim()).toBe("-120 -60 -120 -120 -60 -120 -120 -120 -120 -120 -60 2026-03-29T01:30:00.000Z 2026-10-25T00:30:00.000Z");
  }, 120000);
});

// The examples run on Node.js and natively: the output and the responses must match.
describe.skipIf(!hasRustc())("dates: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-dates-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? `${name}.exe` : name);
  const servers: ChildProcess[] = [];
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<void> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let log = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        log += chunk;
        if (log.includes("Server on")) resolve();
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${log}`)));
    });
  }

  beforeAll(async () => {
    ports.native = await freePort();
    ports.node = await freePort();
    const source = readFileSync("examples/http/agenda.ts", "utf8");
    writeFileSync(join(dir, "agenda-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "agenda-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const builds = await Promise.all([
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/dates.ts", "--dev", "-o", exe("dates")]),
      run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "agenda-native.ts"), "--dev", "-o", exe("agenda")]),
    ]);
    for (const build of builds) expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe("agenda"), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "agenda-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 900000);

  afterAll(async () => {
    await Promise.all(servers.map(child => new Promise(resolve => {
      if (child.exitCode !== null) return resolve(null);
      child.once("exit", resolve);
      child.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  it("prints what Node.js prints, in the time zone of the machine", async () => {
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", "examples/dates.ts"]);
    const native = await run(exe("dates"), []);
    expect(native.stdout).toBe(node.stdout);
    expect(native.stdout).toContain("2026-02-30 2026-03-02T00:00:00.000Z\n");
    expect(native.stdout).toContain("Invalid Date true 1798279200000\n");
  });

  it("answers like Express, with the dates in JSON", async () => {
    for (const path of ["/meetings", "/meetings?from=2027-01-01", "/meetings?from=nope", "/meetings/next",
      "/meetings/next?after=2027-01-05T00:00:00Z", "/meetings/next?after=2028-01-01", "/health"]) {
      const [a, b] = await Promise.all([ports.native, ports.node].map(async port => {
        const r = await fetch(`http://127.0.0.1:${port}${path}`);
        return { status: r.status, type: r.headers.get("content-type"), body: await r.text() };
      }));
      expect(a, path).toEqual(b);
    }
  });
});
