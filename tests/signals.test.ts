import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { writeCargoProject } from "../src/cargo.js";
import { compileProject } from "../src/compiler.js";
import { compileError, hasRustc, rust } from "./helpers.js";

const example = readFileSync("examples/signals.ts", "utf8");
const main = (body: string) => "async function main(): Promise<void> { " + body + " }";

it("selects signal and timer support only for the builtin", () => {
  const project = compileProject(example);
  expect(project.features.has("signal")).toBe(true);
  expect(project.rust).toContain("tokio::signal::ctrl_c()");
  expect(rust(main('const x = await waitForSignal("SIGTERM", 5);'))).toContain("SignalKind::terminate()");
  expect(rust(main('const x = await waitForSignal("SIGBREAK", 5);'))).toContain("windows::ctrl_break()");
  expect(compileProject("function waitForSignal(): int { return 2; } console.log(waitForSignal());").features.has("signal")).toBe(false);
});

it.each([
  ['waitForSignal("SIGINT", 1);', /await/],
  ['await waitForSignal("SIGKILL", 1);', /SIGINT/],
  ['await waitForSignal("SIGINT", 0.5);', /integer/],
  ['await waitForSignal("SIGINT");', /timeout/],
  ['await waitForSignal("SIGINT", 1, 2);', /timeout/],
] as const)("rejects %s", (body, error) => expect(compileError(main(body)).message).toMatch(error));

it("cleans up Node listeners after delivery and timeout", () => {
  const code = `
    const n = process.listenerCount("SIGINT");
    const a = waitForSignal("SIGINT", 5000);
    process.emit("SIGINT");
    console.log(await a, await waitForSignal("SIGINT", 1), process.listenerCount("SIGINT") === n);
  `;
  expect(execFileSync(process.execPath, ["--import", "./prelude/node.mjs", "--input-type=module", "-e", code],
    { encoding: "utf8", timeout: 3000 }).trim()).toBe("true false true");
});

it.skipIf(!hasRustc())("runs portable and platform-specific timeouts without warnings", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-signal-"));
  try {
    const signal = process.platform === "win32" ? "SIGBREAK" : "SIGTERM";
    const src = main(`const listener = 5;
      const a = await waitForSignal("SIGINT", listener);
      const b = await waitForSignal("${signal}", listener); console.log(a, b);
      const delivered = await waitForSignal("${signal}", 1500);
      console.log(delivered);`);
    const p = compileProject(src);
    writeCargoProject(cwd, p.rust, p.features, p.runtime);
    const out = execFileSync("cargo", ["run", "--quiet"], {
      cwd, encoding: "utf8", timeout: 100000, env: { ...process.env, CARGO_TARGET_DIR: join(cwd, "target"), RUSTFLAGS: "-Dwarnings" },
    });
    expect(out.trim().split(/\r?\n/)).toEqual(["false false", "false"]);
    if (process.env.RUST_TS_SIGNAL_DELIVERY === "1") {
      // The child has its own Windows process group. Never broadcast a console event.
      const exe = join(cwd, "target", "debug", process.platform === "win32" ? "rust_ts_app.exe" : "rust_ts_app");
      const delivery = spawnSync(process.platform === "win32" ? "python" : "python3", ["-c", `
import os, signal, subprocess, sys, time
windows = os.name == "nt"
flags = subprocess.CREATE_NEW_PROCESS_GROUP if windows else 0
with subprocess.Popen([sys.argv[1]], stdout=subprocess.PIPE, text=True, creationflags=flags) as child:
    assert child.stdout.readline().strip() == "false false"
    time.sleep(0.1)
    assert child.pid > 0 and child.poll() is None
    child.send_signal(signal.CTRL_BREAK_EVENT if windows else signal.SIGTERM)
    print(child.stdout.read().strip())
    assert child.wait() == 0
`, exe], { encoding: "utf8", timeout: 8000, env: process.env });
      expect(delivery.status, delivery.stderr).toBe(0);
      expect(delivery.stdout.trim()).toBe("true");
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 110000);
