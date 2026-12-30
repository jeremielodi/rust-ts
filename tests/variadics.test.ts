// P8-6: functions with any number of arguments of any types.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { compileAndRun, hasRustc, runRust, rust } from "./helpers.js";

const SHOW = "function show<A extends Display[]>(...args: A): string { let out = \"\"; for (const a of args) out += `[${a}]`; return out; }\n";
const native = it.concurrent.skipIf(!hasRustc());

describe("any number of arguments", () => {
  it("writes one function per number of arguments", () => {
    const code = rust(SHOW + 'console.log(show(1, "a"), show(2, 3), show(true));');
    expect(code).toContain("fn show_2<A1: std::fmt::Display, A2: std::fmt::Display>(args1: &A1, args2: &A2) -> String {");
    expect(code.match(/fn show_\d/g)).toEqual(["fn show_1", "fn show_2"]);
  });

  it.each([
    ["an index that is not a literal", "function f<A extends Display[]>(...args: A): void { const i = 0; console.log(args[i]); }\nf(1);", "must be a literal here"],
    ["a missing argument", "function f<A extends Display[]>(...args: A): void { console.log(args[1]); }\nf(1);", "`f` reads the argument 2, and a call gives 1"],
    ["the arguments as an array", "function f<A extends Display[]>(...args: A): void { const all = args; }\nf(1);", "it is not an array in Rust"],
    ["break", "function f<A extends Display[]>(...args: A): void { for (const a of args) { break; } }\nf(1);", "`break` is not supported"],
    ["the function as a value", SHOW + "const g = show;", "it is not a value"],
    ["a list spread in the call", SHOW + "const xs = [1, 2];\nconsole.log(show(...xs));", "the number of arguments must be known"],
    ["an exported function", "export " + SHOW, "cannot be exported yet"],
    ["the types elsewhere", "function f<A extends Display[]>(...args: A): A { return args; }", "those of the rest parameter only"],
    ["a list without a text", SHOW + "console.log(show([1, 2]));", "`Vec<i32>` has no text"],
    ["an object without toString", SHOW + "class Q { n: int = 1; }\nconsole.log(show(new Q()));", "`Q` has no text"],
    ["a call that never ends", "function f<A extends Display[]>(...args: A): void { f(1, ...args); }\nf(1);", "more than 64 arguments"],
  ])("refuses %s", (_, source, message) => {
    expect(() => rust(source)).toThrow(message);
  });

  native("keeps the branch that the number of arguments decides", async () => {
    const source = `function first<A extends Display[]>(...args: A): string { if (args.length === 0) return "none"; return args.length > 1 ? \`\${args[0]}+\` : \`\${args[0]}\`; }
class P { n: int = 4; toString(): string { return "P" + this.n; } }
function twice<T>(x: T): string { return show(x, x); }
const kept = "k";
console.log(first(), first(1), first("a", 2), show(new P(), 1.5), twice(3), show(kept, kept), kept);
`;
    expect(compileAndRun(SHOW + source)).toMatchObject({ code: 0, stdout: "none 1 a+ [P4][1.5] [3][3] [k][k] k\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/variadics.ts";
    const r = runRust(compile(readFileSync(file, "utf8"), file));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(node.stdout).toBe(r.stdout);
    expect(r.stdout).toBe("[1][a][true]\ninfo 2 [port][8080]\nwarn nothing to say\n14 9 9\n");
  });
});
