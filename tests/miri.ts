import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function runMiri(code: string): void {
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-miri-"));
  try {
    writeFileSync(join(cwd, "Cargo.toml"), '[package]\nname="abi_test"\nversion="0.1.0"\nedition="2021"\n[lib]\npath="lib.rs"\ndoctest=false\n');
    writeFileSync(join(cwd, "lib.rs"), code);
    execFileSync("cargo", ["+nightly", "miri", "test"], { cwd, stdio: "inherit" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
