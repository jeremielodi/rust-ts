import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NIL, validate, version } from "uuid";
import { writeCargoProject } from "../src/cargo.js";
import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc, runRust } from "./helpers.js";

const example = readFileSync("examples/duration.ts", "utf8");
const head = 'import { Duration } from "rust:std/time";\n';
const uuid = 'import { Uuid as Id } from "rust:uuid";\n';

it("shares the UUID v4 dependency with the Node API", () => {
  const p = compileProject(uuid + 'import { v4 } from "uuid"; const id: Id = Id.newV4(); console.log(id.toString(), v4());');
  expect([...p.features]).toEqual(["uuid"]);
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-uuid-manifest-"));
  try {
    const manifest = readFileSync(writeCargoProject(dir, p.rust, p.features, p.runtime), "utf8");
    expect(manifest.match(/^uuid = .*$/gm)).toEqual(['uuid = { version = "1", features = ["v4"] }']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("checks UUID constructors and methods", () => {
  expect(() => compileProject(uuid + "Id.newV4(1);")).toThrow(/no arguments/);
  expect(() => compileProject(uuid + "Id.newV7();")).toThrow(/unknown Uuid factory/);
  expect(() => compileProject(uuid + "Id.nil().toString(1);")).toThrow(/no arguments/);
  expect(() => compileProject(uuid.replace("import", "import type") + "Id.nil();")).toThrow(/as a value/);
});

it.skipIf(!hasRustc())("builds Uuid and Duration together and produces a valid version 4 UUID", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-uuid-"));
  try {
    const exe = join(dir, process.platform === "win32" ? "uuid.exe" : "uuid");
    execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", "examples/uuid.ts", "--dev", "-o", exe], { timeout: 600000 });
    const [id, ...rest] = execFileSync(exe, { encoding: "utf8" }).trim().split(/\r?\n/);
    expect(validate(id!)).toBe(true);
    expect(version(id!)).toBe(4);
    expect(rest).toEqual(["false", NIL, "30000"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 610000);

it("uses std::time directly without a runtime module", () => {
  const p = compileProject(example);
  expect(p.rust).toContain("std::time::Duration::from_secs(30)");
  expect(p.rust).toContain("timeout: std::time::Duration");
  expect(p.features.size).toBe(0);
});

it.skipIf(!hasRustc())("runs aliased durations, integer conversions and subsecond queries", () => {
  const source = example.replace("{ Duration }", "{ Duration as Span }")
    .replaceAll("Duration.", "Span.").replace(": Duration", ": Span") + `
function delayFor(n: int): Span { return Span.fromMicros(n); }
const d = delayFor(1234567);
console.log(d.asSecs());
console.log(d.asMicros());
console.log(d.asNanos());
`;
  const r = runRust(compileProject(source).rust);
  expect(r.warnings).toBe("");
  expect(r.stdout.trim().split(/\r?\n/)).toEqual(["30000", "1.25", "true", "1", "1234567", "1234567000"]);
});

it.skipIf(!hasRustc())("rejects a negative variable instead of wrapping it to u64", () => {
  const r = runRust(compileProject(head + "const n: int = -1; console.log(Duration.fromSecs(n).asSecs());").rust);
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("Duration expects a non-negative integer");
});

it.each([
  ["Duration.fromSecs(-1)", /non-negative/],
  ["Duration.fromMillis(1.5)", /non-negative/],
  ['Duration.fromSecs("30")', /non-negative/],
  ["Duration.fromSecs()", /expects one/],
  ["Duration.fromSecs(1).asMillis(2)", /takes no arguments/],
  ["Duration.fromWeeks(1)", /unknown Duration factory/],
])("rejects %s", (expr, error) => {
  expect(() => compileProject(head + "const d = " + expr + ";")).toThrow(error);
});

it("rejects unsupported Rust paths, names and type-only construction", () => {
  expect(() => compileProject(head.replace("std/time", "unknown"))).toThrow(/unsupported Rust module/);
  expect(() => compileProject(head.replace("Duration", "Instant"))).toThrow(/Duration/);
  expect(() => compileProject(example.replace("import {", "import type {"))).toThrow(/as a value/);
});
