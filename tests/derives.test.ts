import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { writeCargoProject } from "../src/cargo.js";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const example = readFileSync("examples/derives.ts", "utf8");
const macros = readFileSync("examples/deriveMacros.ts", "utf8");

native("uses an explicitly hashable struct as a key without duplicate derives", () => {
  const code = rust(example);
  for (const name of ["Debug", "Clone", "Copy", "PartialEq", "Eq", "Default", "Hash", "PartialOrd", "Ord"])
    expect(code.split("\n").find(line => line.startsWith("#[derive"))?.split(/\W+/).filter(x => x === name)).toHaveLength(1);
  expect(compileAndRun(example)).toMatchObject({ stdout: "true\n", code: 0, warnings: "" });
});

native("extends enum and tagged union derives", () => {
  const code = `/** @derive(Ord, Hash) */
    export enum Mode { A, B }
    /** @derive(Eq, Hash) */
    export type Payload = { kind: "empty" } | { kind: "id"; value: int };
    /** @derive(Default, Debug) */
    export class Empty {}`;
  expect(compileAndRun(code)).toMatchObject({ code: 0, warnings: "" });
});

native("runs serde, thiserror and clap derives and their helper attributes", () => {
  const p = compileProject(macros);
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-derive-"));
  try {
    const check = `
      #[test] fn macros_work() {
        use clap::{CommandFactory, Parser};
        assert_eq!(CommandLine::command().get_name(), "inventory");
        assert_eq!(CommandLine::try_parse_from(["inventory", "12"]).unwrap().count, 12);
        assert_eq!(InvalidItem { code: 7 }.to_string(), "invalid item 7");
        let data: RecordData = serde_json::from_str(r#"{"itemCount":5}"#).unwrap();
        assert_eq!(serde_json::to_string(&data).unwrap(), r#"{"itemCount":5}"#);
      }`;
    expect([...p.features]).toEqual(expect.arrayContaining(["serde", "clap", "thiserror"]));
    writeCargoProject(dir, p.rust + check, new Set([...p.features, "json" as const]), p.runtime);
    execFileSync("cargo", ["test", "--quiet"], { cwd: dir, timeout: 160000, env: { ...process.env, RUSTFLAGS: "-Dwarnings" } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 170000);

it.each([
  ['/** @derive(Clone, Clone) */ interface A { n: int }', /duplicate/],
  ['/** @derive(Fake) */ interface A { n: int }', /unknown derive/],
  ['/** @derive(Copy) */ interface A { s: string }', /Copy fields/],
  ['/** @derive(Eq) */ interface A { n: f64 }', /floating-point/],
  ['/** @derive(Debug) */ function f(): void {}', /struct or enum/],
  ['/** @derive(Debug); */ interface A { n: int }', /expected @derive/],
  ['/** @error("x") */ interface A { n: int }', /thiserror/],
  ['/** @command(name = "app") */ interface A { n: int }', /Parser/],
  ['/** @serde(rename_all = "camelCase") */ interface A { n: int }', /Serialize/],
  ['import { Unknown } from "rust:clap";', /derive macro/],
] as const)("rejects %s", (src, message) => expect(() => compileProject(src)).toThrow(message));
