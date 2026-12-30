// P8-6: derive macros of any crate, and attributes on fields.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { writeCargoProject } from "../src/cargo.js";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const example = readFileSync("examples/crateDerives.ts", "utf8");
const native = it.skipIf(!hasRustc());

it("writes the derive, the attributes and the dependency", () => {
  const p = compileProject(example);
  expect(p.rust).toContain("derive_builder::Builder");
  expect(p.rust).toContain("#[builder(setter(into))]\npub struct Job {");
  expect(p.rust).toContain('    #[builder(default = "3")]\n    #[serde(rename = "maxRetries")]\n    pub retries: i32,');
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-crate-"));
  try {
    const toml = writeCargoProject(dir, p.rust, p.features, p.runtime);
    expect(readFileSync(toml, "utf8")).toContain('derive_builder = "0.20"\n');
    // A project that rust-ts wrote is still its own: another program may replace the dependencies.
    writeCargoProject(dir, "fn main() {}\n", new Set(), []);
    expect(readFileSync(toml, "utf8")).not.toContain("derive_builder");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

native("runs the macro of the crate", () => {
  const p = compileProject(example);
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-crate-"));
  try {
    const check = `
      #[test] fn builder_works() {
        let job = JobBuilder::default().title("x").build().unwrap();
        assert_eq!((job.title.as_str(), job.retries), ("x", 3));
        assert_eq!(serde_json::to_string(&job).unwrap(), r#"{"title":"x","maxRetries":3}"#);
      }`;
    writeCargoProject(dir, p.rust + check, new Set([...p.features, "json" as const]), p.runtime);
    execFileSync("cargo", ["test", "--quiet"], { cwd: dir, timeout: 160000, env: { ...process.env, RUSTFLAGS: "-Dwarnings" } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 170000);

const job = (doc: string, source = "rust:derive_builder@0.20") => `import { Builder } from "${source}";\n/** @derive(Builder) ${doc} */\nexport interface Job { n: int }`;
it.each([
  ["an attribute that is not closed", job("@builder(setter(into)"), /not closed/],
  ["tokens that leave the attribute", job("@builder(a] struct X; #[b)"), /not closed/],
  ["a version rust-ts chooses", job("", "rust:serde@1"), /chooses the version/],
  ["a crate rust-ts manages", job("", "rust:tokio@1"), /already manages/],
  ["a crate without a version", job("", "rust:derive_builder"), /unsupported Rust module/],
  ["a version that is not a number", job("", "rust:derive_builder@*"), /unsupported Rust module/],
  ["two versions", 'import { A } from "rust:x@1";\nimport { B } from "rust:x@2";', /two versions/],
] as const)("refuses %s", (_, source, message) => expect(() => compileProject(source)).toThrow(message));

it("leaves the tags of documentation alone", () => {
  expect(compileProject("/** @derive(Hash, Eq) @since(2) */\nexport interface A { n: int }").rust).not.toContain("#[since");
});
