import { expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

it.skipIf(!hasRustc())("distinguishes aliased path functions from local bindings", () => {
  const r = compileAndRun(`
    import { join as combine, basename as name } from "node:path";
    interface Input { argv: int; }
    function read(process: Input): int { return process.argv; }
    function apply(name: (x: int) => int): int { return name(4); }
    console.log(name(combine("a", "..", "b.txt")), combine(), read({ argv: 6 }), apply(x => x + 1));
  `, "debug");
  expect(r).toMatchObject({ code: 0, stdout: "b.txt . 6 5\n" });
});

it.each([
  ['import {parse} from "node:path";', /unsupported node:path/],
  ['import {join} from "node:path"; join(1);', /node:path/],
  ['import {basename} from "path"; basename();', /argument/],
  ['process.argv[0] = "x";', /constant/],
  ['console.log(process.env);', /process.env is read one variable at a time/],
  ['console.log(process.pid);', /unsupported process/],
])("rejects %s", (source, error) => {
  expect(() => rust(source)).toThrow(error);
});
