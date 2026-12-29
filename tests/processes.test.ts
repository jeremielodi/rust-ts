import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const file = "examples/processes.ts";
const source = readFileSync(file, "utf8");
const native = it.skipIf(!hasRustc());

native("matches Node for literal arguments, UTF-8, separate pipes and nonzero status", () => {
  const stdout = execFileSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
  expect(stdout).toBe("7 false\nCAFÉ\ntwo words & more\n");
  expect(compileAndRun(source)).toMatchObject({ code: 0, warnings: "", stdout });
});

native("distinguishes spawn errors from a child exit and closes empty stdin", () => {
  expect(compileAndRun(`
    const bad = runProcess("rust-ts-does-not-exist-469290");
    console.log(bad.status, bad.ok, bad.error.length > 0);
    const child = runProcess("node", ["-e", "process.stdout.write(String(require('fs').readFileSync(0).length))"]);
    console.log(child.status, child.ok, child.stdout, child.error.length);
  `)).toMatchObject({ code: 0, warnings: "", stdout: "-1 false true\n0 true 0 0\n" });
});

native("drains stdout and stderr while the input pipe is full", () => {
  const js = "const fs=require('fs');fs.writeFileSync(1,'x'.repeat(262144));fs.writeFileSync(2,'y'.repeat(262144));fs.writeFileSync(1,String(fs.readFileSync(0).length))";
  const result = compileAndRun(`
    const args = ["-e", "${js}"];
    const r = runProcess("node", args, "z".repeat(262144));
    console.log(r.ok, r.stdout.length, r.stderr.length, args.length);
  `);
  expect(result).toMatchObject({ code: 0, warnings: "", stdout: "true 262150 262144 2\n" });
});

native("passes output between children and reads the result in a typed function", () => {
  expect(compileAndRun(`
    function succeeded(output: ProcessOutput): boolean { return output.ok; }
    const first = runProcess("node", ["-e", "process.stdout.write('echo')"]);
    const second = runProcess("node", ["-e", "process.stdin.pipe(process.stdout)"], first.stdout);
    console.log(succeeded(second), second.stdout, first.stdout);
  `)).toMatchObject({ code: 0, warnings: "", stdout: "true echo echo\n" });
});

it("rejects writes to a process result", () => {
  expect(compileError('let child = runProcess("node"); child.status = 0;').message).toMatch(/read-only/);
});

it("respects user-defined functions", () => {
  expect(rust("function runProcess(): int { return 2; } console.log(runProcess());")).not.toContain("Command::new");
});

it.each(["runProcess()", "runProcess(1)", 'runProcess("node", [1])', 'runProcess("node", [], 1)',
  'runProcess("node").pid', 'runProcess("node", [], "", true)'])("rejects %s", expr => {
  expect(compileError("const x = " + expr + ";").message).toBeTruthy();
});
