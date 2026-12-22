import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";

it("resolves aliased reads and respects shadowing", () => {
  const project = compileProject(`
    import { readFile as load } from "fs/promises";
    function call(load: (x: int) => int): int { return load(2); }
    async function main(): Promise<void> { console.log(await load("test", "utf-8")); }
  `);
  expect(project.features).toEqual(new Set(["rt", "fs"]));
  expect(project.rust).toContain('::tokio::fs::read("test").await');
  expect(project.rust).toContain("load(2)");
});

it("propagates deserialization to nested local interfaces only", () => {
  const project = compileProject(`
    interface Other { label: string; }
    interface Item { shortName: string; }
    interface Input { items: Item[]; }
    const data: Input = JSON.parse("{}");
  `);
  expect(project.features).toEqual(new Set(["json"]));
  expect(project.rust.match(/derive\(serde::Deserialize\)/g)).toHaveLength(2);
  expect(project.rust).toContain('#[serde(rename = "shortName")]');
});

it.each([
  ['import {readFile} from "node:fs/promises"; async function main(): Promise<void> { await readFile(); }', /encoding/],
  ['import {readFile} from "node:fs/promises"; async function main(): Promise<void> { await readFile("a", "hex"); }', /encoding/],
  ['import {writeFile} from "node:fs/promises";', /only named readFile/],
  ['const data = JSON.parse("{}");', /explicit result type/],
  ['const data: int = JSON.parse(4);', /JSON.parse/],
])("diagnoses %s", (source, message) => {
  expect(() => compileProject(source)).toThrow(message);
});
