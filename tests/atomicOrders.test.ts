import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { writeCargoProject } from "../src/cargo.js";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";
import { runMiri } from "./miri.js";

const native = it.skipIf(!hasRustc());
const source = readFileSync("examples/atomicOrders.ts", "utf8");
const cell = `const x = new UnsafeCell<int>(3);
// SAFETY: Only this thread accesses x, with no outstanding references to its contents.
unsafe(() => { x.write(x.read() + 1); console.log(x.read()); });`;

native("checks explicit orders, compare-exchange failure orders and fences", () => {
  const src = `
    const n = new AtomicI32(0);
    n.store(5, "Release");
    atomicFence("Acquire");
    console.log(n.fetchAdd(2, "Relaxed"), n.swap(8, "AcqRel"));
    console.log(n.compareExchange(8, 1, "Release").isOk(), n.compareExchange(8, 2, "AcqRel", "Acquire").unwrapErr());
    atomicFence("SeqCst");
    console.log(n.load("Acquire"));
  `;
  expect(rust(src)).toContain("Ordering::Release, Ordering::Relaxed");
  expect(compileAndRun(src)).toMatchObject({ code: 0, warnings: "", stdout: "5 7\ntrue 1\n1\n" });
});

native("publishes a relaxed payload through release and acquire fences", () => {
  const code = `function main(): void {
    const payload = new AtomicUsize(0);
    const flag = new AtomicBool(false);
    const writer = spawn(() => {
      payload.store(17, "Relaxed");
      atomicFence("Release");
      flag.store(true, "Relaxed");
    });
    while (!flag.load("Relaxed")) {}
    atomicFence("Acquire");
    console.log(payload.load("Relaxed"));
    writer.join();
  }`;
  expect(compileAndRun(code)).toMatchObject({ code: 0, warnings: "", stdout: "17\n" });
});

native("shares standard mutex and rwlock fields across threads", () => {
  const src = `
    interface Shared { m: Mutex<int>; r: RwLock<int> }
    function main(): void {
      const shared: Shared = { m: new Mutex<int>(0), r: new RwLock<int>(4) };
      const h = spawn(() => { shared.m.set(7); shared.r.update(n => n + 1); });
      h.join();
      console.log(shared.m.get(), shared.r.get());
    }
  `;
  expect(compileAndRun(src)).toMatchObject({ code: 0, warnings: "", stdout: "7 5\n" });
});

native("accesses an UnsafeCell locally", () => {
  expect(compileAndRun(cell)).toMatchObject({ code: 0, warnings: "", stdout: "4\n" });
  if (process.env.RUST_TS_MIRI === "1") runMiri(rust(cell) + "\n#[test] fn local_cell() { main(); }");
}, 60000);

native("keeps spin lock and atomic fields shared across three workers", () => {
  const p = compileProject(source.replace("state.total.get()", "state.total.get(), state.total.get()"));
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-spin-"));
  try {
    writeCargoProject(cwd, p.rust, p.features, p.runtime);
    const out = execFileSync("cargo", ["run", "--quiet"], {
      cwd, encoding: "utf8", timeout: 60000, env: { ...process.env, RUSTFLAGS: "-Dwarnings" },
    });
    expect(out.trim()).toBe("true 300 300 300");
    if (process.env.RUST_TS_MIRI === "1") {
      const small = compileProject(source.replace("j < 100", "j < 2"));
      writeCargoProject(cwd, small.rust, small.features, small.runtime);
      const result = execFileSync("cargo", ["+nightly", "miri", "run"], { cwd, encoding: "utf8", timeout: 60000 });
      expect(result.trim()).toBe("true 6 6");
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}, 70000);

it.each([
  'n.load("Release")', 'n.load("AcqRel")', 'n.store(1, "Acquire")',
  'n.store(2, "AcqRel")', 'n.swap(1, "bad")', 'n.fetchAdd(1, 3)',
  'n.compareExchange(0, 1, "Acquire", "Release")', 'atomicFence("Relaxed")',
])("refuses invalid ordering in %s", expr => {
  expect(compileError("const n = new AtomicI32(0); " + expr + ";").message).toMatch(/memory ordering/);
});

it("requires unsafe for cell access", () => {
  expect(compileError("const x = new UnsafeCell<int>(0); x.read();").message).toMatch(/unsafe/);
  expect(compileError('const x = new UnsafeCell<int>(0); const h = spawn(() => { const y = x; }); h.join();').message).toMatch(/stays local/);
});
