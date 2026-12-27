import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { parse } from "../src/parser.js";
import { wasmBindings } from "../src/wasm.js";

it.each([
  ["function helper(): int { return 1; }", /exported function/],
  ["export function echo(x: string): string { return x; }", /numeric/],
  ["export async function task(): Promise<int> { return 1; }", /unsupported/],
  ["console.log(1);", /top-level/],
] as const)("rejects incompatible modules %s", (source, error) => {
  expect(() => wasmBindings(parse(source))).toThrow(error);
});

const installed = spawnSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" });
it.skipIf(!installed.stdout?.includes("wasm32-unknown-unknown"))("builds and calls the ES module in Node", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-wasm-test-"));
  try {
    execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/wasm.ts",
      "--wasm", "-o", join(dir, "math.wasm")]);
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { readFileSync } from "node:fs";
      import { instantiate } from "./math.mjs";
      const api = await instantiate(readFileSync("math.wasm"));
      console.log(api.addNumbers(-2, 5), api.invert(true), api.invert(false), api.half(7));
    `], { cwd: dir, encoding: "utf8" });
    expect(output.trim()).toBe("3 false true 3.5");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
