import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileProject } from "../src/compiler.js";
import { runMiri } from "./miri.js";
import { cDeclarations } from "../src/cHeaders.js";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const source = readFileSync("examples/cInterop.ts", "utf8");
const api = source.slice(source.lastIndexOf("/**"), source.indexOf("// SAFETY"));
const strings = readFileSync("examples/cStrings.ts", "utf8");
const callbacks = `/** @extern("C") */
declare function apply_once(value: i32, callback: (n: i32) => i32): i32;
/** @extern("C") */
export function identity(n: i32): i32 { return n; }
// SAFETY: apply_once takes a valid C function pointer and calls it once with an i32.
unsafe(() => { console.log(apply_once(42, identity)); });`;

it.skipIf(!hasRustc())("counts UTF-8 bytes in C and copies the borrowed string", () => {
  expect(compileAndRun(strings)).toMatchObject({ code: 0, warnings: "", stdout: "5 café\n" });
});

it.skipIf(!hasRustc())("rejects interior NUL bytes before passing the buffer to C", () => {
  const result = compileAndRun(strings.replace("café", "a\\0b"));
  expect(result.code).not.toBe(0);
  expect(result.stderr).toContain("interior NUL in CString");
});

it("passes a named export with a C function pointer signature", () => {
  expect(rust(callbacks)).toContain('extern "C" fn(i32) -> i32');
  expect(compileError(callbacks.replace("i32) => i32", "i32) => u32")).message).toMatch(/callback signature/);
});

it.runIf(process.env.RUST_TS_MIRI === "1")("checks the generated C boundary with Miri", () => {
  // Miri can resolve a C symbol implemented in the same crate.
  const caller = rust(`/** @extern("C") */
    declare function larger(a: i32, b: i32): i32;
    // SAFETY: The symbol below has the same ABI and both arguments are valid i32 values.
    unsafe(() => { console.log(larger(42, 7)); });`);
  const library = compileProject(api, undefined, { cLibrary: true }).rust;
  runMiri(caller + "\nmod implementation {\n" + library + "\n}\n#[test] fn c_boundary() { main(); }\n");
  runMiri(rust(callbacks) + `
    mod implementation {
      #[unsafe(no_mangle)]
      pub extern "C" fn apply_once(n: i32, cb: extern "C" fn(i32) -> i32) -> i32 { cb(n) }
    }
    #[test] fn callback() { main(); }`);
  runMiri(rust(strings.replace("strlen(text), ", "").slice(strings.indexOf("const greeting"))) +
    "\n#[test] fn string_roundtrip() { main(); }");
}, 300_000);

it("generates checked TypeScript prototypes from a C header", () => {
  const result = execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "bindgen", "examples/cInterop.h"], { encoding: "utf8" });
  expect(result).toContain("strlen(arg0: Ptr<i8>): usize;");
  expect(result).toContain("apply_once(arg0: i32, arg1: (arg0: i32) => i32): i32;");
  expect(rust(result)).toContain('extern "C" fn(i32) -> i32');
});

it.each(["int f();", "long f(void);", "int f(int long);", "int f(int, ...);", "#define T int\nT f(void);",
  "int f(int); void f(int);", "void f(void *data);", "int f(int)"])("refuses unsupported header %s", header => {
  expect(() => cDeclarations(header)).toThrow();
});

it("keeps the C symbol and link library", () => {
  const code = rust(source.replace('@extern("C")', '@extern("C") @link("math_lib")'));
  expect(code).toContain('#[link(name = "math_lib")]');
  expect(code).toContain('unsafe extern "C"');
  expect(code).toContain('#[link_name = "abs"]');
  expect(code).toContain('pub extern "C" fn larger');
});

it.skipIf(!hasRustc())("calls C and an exported function", () => {
  expect(compileAndRun(source)).toMatchObject({ code: 0, warnings: "", stdout: "42\n" });
});

it("rejects library builds that would drop top-level execution", () => {
  expect(() => compileProject(source, undefined, { cLibrary: true })).toThrow(/top-level execution/);
});

it.skipIf(!hasRustc())("builds a static library and calls the shared library from C", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-abi-"));
  try {
    const input = join(cwd, "api.ts");
    writeFileSync(input, api);
    const win = process.platform === "win32";
    for (const kind of ["staticlib", "cdylib"]) {
      execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", input, "--" + kind, "--dev"]);
      const ext = kind === "staticlib" ? (win ? ".lib" : ".a") : win ? ".dll" : process.platform === "darwin" ? ".dylib" : ".so";
      expect(statSync(join(cwd, "api" + ext)).size).toBeGreaterThan(0);
    }
    writeFileSync(join(cwd, "caller.c"), "extern int larger(int, int);\nint main(void) { return larger(42, 7) == 42 ? 0 : 1; }\n");
    writeFileSync(join(cwd, "apply.c"), "int apply_once(int n, int (*cb)(int)) { return cb(n); }\n");
    if (win) {
      const installer = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio", "Installer");
      const vswhere = join(installer, "vswhere.exe");
      if (!existsSync(vswhere)) return;
      const root = execFileSync(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"], { encoding: "utf8" }).trim();
      if (!root) return;
      const setup = join(root, "VC", "Auxiliary", "Build", "vcvars64.bat");
      writeFileSync(join(cwd, "build.cmd"), '@call "' + setup + '" && cl /nologo caller.c api.dll.lib && cl /MD /nologo /c apply.c\r\n');
      execFileSync("cmd.exe", ["/d", "/c", ".\\build.cmd"], { cwd, env: { ...process.env, PATH: installer + ";" + process.env.PATH } });
    } else {
      execFileSync("cc", ["caller.c", join(cwd, process.platform === "darwin" ? "api.dylib" : "api.so"), "-o", "caller"], { cwd });
      execFileSync("cc", ["-c", "apply.c"], { cwd });
    }
    execFileSync(join(cwd, win ? "caller.exe" : "caller"), [], { cwd });
    writeFileSync(join(cwd, "callback.rs"), rust(callbacks));
    const exe = win ? "callback.exe" : "callback";
    execFileSync("rustc", ["--edition=2021", "-Dwarnings", "callback.rs", "-C", "link-arg=" + (win ? "apply.obj" : "apply.o"), "-o", exe], { cwd });
    expect(execFileSync(join(cwd, exe), [], { cwd, encoding: "utf8" }).trim()).toBe("42");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60_000);

it.each([
  ["const x = new CString(42);", /CString/],
  ["const x = CStr.read(nullPtr<i8>());", /unsafe/],
  [callbacks.replace('export function identity', 'function identity').replace('/** @extern("C") */\nfunction', 'function'), /C callbacks/],
  ["declare function f(): int;", /@extern/],
  ['/** @extern("C") */ declare function f(): int; f();', /unsafe/],
  ['/** @extern("C") */ declare function f(): int; const alias = f;', /unsafe/],
  ['/** @extern("Rust") */ declare function f(): int;', /@extern/],
  ['/** @extern("C") @link("../lib") */ declare function f(): int;', /@link/],
  ['/** @extern("C") */ declare function f(a: string): int;', /C ABI/],
  ['/** @extern("C") */ function f(): void {}', /export function/],
] as const)("rejects %s", (src, message) => expect(compileError(src).message).toMatch(message));
