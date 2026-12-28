// Step 15: `rust-ts verify` proves contracts with Z3 (pure int/bool functions).

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { parse } from "../src/parser.js";
import { formatReport, summarize } from "../src/verify/report.js";
import { shutdownVerifier, verifyProgram, type ObligationResult, type VerifyResult } from "../src/verify/verifier.js";

// Z3 shares the machine with the Cargo builds of other test files.
vi.setConfig({ testTimeout: 30000 });
afterAll(shutdownVerifier);

async function verify(source: string): Promise<VerifyResult> {
  return verifyProgram(parse(source));
}

/** Obligations of one function, as `kind: label → status`. */
async function statuses(source: string, fn: string): Promise<Record<string, ObligationResult["status"]>> {
  const r = await verify(source);
  const f = r.functions.find(x => x.name === fn);
  if (!f) throw new Error("fonction absente du rapport : " + fn);
  if (f.unsupported) throw new Error("cannot be verified: " + f.unsupported.reason);
  return Object.fromEntries(f.obligations.map(o => [`${o.kind}: ${o.label}`, o.status]));
}

async function counterexample(source: string, fn: string, kind: string): Promise<Record<string, string>> {
  const r = await verify(source);
  const o = r.functions.find(x => x.name === fn)?.obligations.find(x => x.kind === kind && x.status === "refuted");
  if (!o?.counterexample) throw new Error("no counterexample for " + kind);
  return Object.fromEntries(o.counterexample);
}

it("verifies integer complement and width-masked shifts", async () => {
  const result = await statuses(`
    function bits(x: u8): u8 {
      ensures(r => (r ^ x) === 255);
      ensures(r => (r << 8) === r);
      return ~x;
    }
  `, "bits");
  expect(Object.values(result)).toEqual(["proved", "proved"]);
});

it("checks ternary obligations only on the selected path", async () => {
  const result = await statuses(`
    function safe(x: int): int {
      ensures(r => r >= -1 && r <= 1);
      return x === 0 ? 0 : 1 / x;
    }
  `, "safe");
  expect(Object.keys(result).length).toBeGreaterThan(1);
  expect(Object.values(result).every(s => s === "proved")).toBe(true);
});

describe("verify: the identity example of next_steps.md", () => {
  it("proves the postcondition with requires(x >= 0)", async () => {
    expect(await statuses("function id(x: int): int {\n  requires(x >= 0);\n  ensures((result) => result >= 0);\n  return x;\n}", "id"))
      .toEqual({ "postcondition: result >= 0": "proved" });
  });

  it("reports a negative input without it", async () => {
    const cex = await counterexample("function id(x: int): int {\n  ensures((result) => result >= 0);\n  return x;\n}", "id", "postcondition");
    expect(BigInt(cex.x!)).toBeLessThan(0n);
  });
});

describe("verify: arithmetic", () => {
  it("division by zero: refuted, then proved with a precondition", async () => {
    expect(await counterexample("function d(a: int, b: int): int { return a / b; }", "d", "division by zero")).toMatchObject({ b: "0" });
    expect(await statuses("function d(a: int, b: int): int { requires(b > 0); return a % b; }", "d")).toEqual({
      "division by zero: b != 0": "proved",
      "overflow: a % b": "proved",
    });
  });

  it("i32::MIN / -1 overflows", async () => {
    expect(await counterexample("function d(a: int, b: int): int { requires(b != 0); return a / b; }", "d", "overflow"))
      .toEqual({ a: "-2147483648", b: "-1" });
  });

  it("overflow of + - * is an obligation", async () => {
    expect(await statuses("function s(a: int, b: int): int { return a * b; }", "s")).toEqual({ "overflow: a * b": "refuted" });
    expect(await statuses("function s(a: int, b: int): int {\n  requires(a >= 0 && a <= 1000);\n  requires(b >= -1000 && b <= 0);\n  return a - b + a * b;\n}", "s"))
      .toEqual({ "overflow: a - b": "proved", "overflow: (a - b) + (a * b)": "proved", "overflow: a * b": "proved" });
  });

  it("-x needs x != -2147483648 (the literal itself is accepted)", async () => {
    expect(await statuses("function n(x: int): int { return -x; }", "n")).toEqual({ "overflow: -x": "refuted" });
    expect(await statuses("function n(x: int): int { requires(x > -2147483648); return -x; }", "n")).toEqual({ "overflow: -x": "proved" });
  });

  it("short-circuit: the right side only needs to be safe when it runs", async () => {
    expect(await statuses("function f(a: int, b: int): bool { return b != 0 && a / b > 1; }", "f")).toEqual({
      "division by zero: b != 0": "proved",
      "overflow: a / b": "refuted",
    });
  });
});

describe("verify: control flow", () => {
  it("follows reassignments in branches", async () => {
    expect(await statuses("function c(x: int): int {\n  ensures((r) => r >= 0);\n  let r = x;\n  if (x < 0) {\n    r = 0;\n  }\n  return r;\n}", "c"))
      .toEqual({ "postcondition: r >= 0": "proved" });
  });

  it("checks every return path", async () => {
    const r = await verify("function sign(x: int): int {\n  ensures((r) => r >= -1 && r <= 1);\n  if (x > 0) return 1;\n  if (x < 0) return -2;\n  return 0;\n}");
    // One obligation per return, in source order: only `return -2` breaks the promise.
    expect(r.functions[0]?.obligations.map(o => o.status)).toEqual(["proved", "refuted", "proved"]);
  });

  it("handles switch on integers", async () => {
    expect(await statuses("function f(n: int): int {\n  ensures((r) => r > 0);\n  switch (n) {\n    case 1: return 10;\n    case 2: case 3: return 20;\n    default: return 1;\n  }\n}", "f"))
      .toEqual({ "postcondition: r > 0": "proved" });
  });

  it("works with booleans", async () => {
    expect(await statuses("function implies(a: bool, b: bool): bool {\n  ensures((r) => r || a);\n  return !a || b;\n}", "implies"))
      .toEqual({ "postcondition: r || a": "proved" });
    expect(await counterexample("function f(a: bool): bool { ensures((r) => r); return a; }", "f", "postcondition")).toEqual({ a: "false" });
  });
});

describe("verify: calls (modular)", () => {
  const divide = "function divide(a: int, b: int): int {\n  requires(b > 0);\n  requires(a >= 0);\n  ensures((r) => r >= 0 && r <= a);\n  return a / b;\n}\n";

  it("proves the callee's preconditions and uses its postconditions", async () => {
    expect(await statuses(divide + "function half(n: int): int {\n  requires(n >= 0);\n  ensures((r) => r <= n);\n  return divide(n, 2);\n}", "half")).toEqual({
      "precondition of divide: b > 0": "proved",
      "precondition of divide: a >= 0": "proved",
      "postcondition: r <= n": "proved",
    });
  });

  it("refutes a call that breaks a precondition", async () => {
    expect(await statuses(divide + "function bad(n: int): int { return divide(n, 0); }", "bad")).toMatchObject({
      "precondition of divide: b > 0": "refuted",
    });
  });

  it("marks counterexamples that rely on weak callee contracts", async () => {
    const r = await verify("function g(x: int): int { requires(x > 0); return x; }\nfunction f(x: int): int {\n  requires(x > 0);\n  ensures((r) => r > 0);\n  return g(x);\n}");
    expect(r.functions.find(f => f.name === "f")?.obligations.find(o => o.kind === "postcondition")).toMatchObject({ status: "refuted", modular: true });
  });

  it("supports recursion (partial correctness)", async () => {
    expect(await statuses("function down(n: int): int {\n  requires(n >= 0);\n  ensures((r) => r == 0);\n  if (n == 0) return 0;\n  return down(n - 1);\n}", "down")).toEqual({
      "postcondition: r == 0": "proved",
      "precondition of down: n >= 0": "proved",
      "overflow: n - 1": "proved",
    });
  });
});

describe("verify: integer widths and signedness", () => {
  it.each(["u8", "u32", "u64", "usize", "i8", "i64"])("detects overflow at the maximum of %s", async type => {
    const bits = type === "usize" ? (process.arch === "ia32" || process.arch === "arm" ? 32 : 64) : Number(type.slice(1));
    const max = (1n << BigInt(bits - (type.startsWith("i") ? 1 : 0))) - 1n;
    expect(await counterexample(`function f(x: ${type}): ${type} { return x + 1; }`, "f", "overflow"))
      .toEqual({ x: String(max) });
    const r = await statuses(`function f(x: ${type}): ${type} { requires(x < ${max}); return x + 1; }`, "f");
    expect(r["overflow: x + 1"]).toBe("proved");
  });

  it("models unsigned underflow, division and narrowing casts", async () => {
    expect(await counterexample("function f(x: u8): u8 { return x - 1; }", "f", "overflow")).toEqual({x: "0"});
    const r = await statuses("function f(x: u32): u8 { ensures(r => r <= 127); return (x as u8) / 2; }", "f");
    expect(r["postcondition: r <= 127"]).toBe("proved");
    const widening = await statuses("function f(x: i8): i64 { ensures(r => r >= -128 && r <= 127); return x as i64; }", "f");
    expect(Object.values(widening)).toEqual(["proved"]);
  });
});

describe("verify: unsupported code is never a success", () => {
  it.each([
    ["function f(n: int): int { requires(n >= 0); let s = 0; for (let i = 0; i < n; i++) s += i; return s; }", /loop/],
    ["function f(n: int): int { console.log(n); return n; }", /side effect/],
    ['function f(s: string): int { requires(s.length > 0); return 1; }', /outside the verifiable subset/],
    ["function f(x: double): double { requires(x > 0); return x; }", /outside the verifiable subset/],
    ["function g(s: string): int { return 1; }\nfunction f(n: int): int { return g(\"a\"); }", /strings|g/],
    ["class C { m(x: int): int { requires(x > 0); return x; } }", /class methods/],
  ])("reports %s as unproved", async (source, reason) => {
    const r = await verify(source);
    const f = r.functions.find(x => x.unsupported);
    expect(f?.unsupported?.reason).toMatch(reason);
    expect(summarize(r).success).toBe(false);
  });

  it("ignores functions without contracts outside the subset, and main", async () => {
    const r = await verify('function greet(name: string): string { return name; }\nfunction main(): void { console.log(greet("a")); }');
    expect(r).toEqual({ functions: [], ignored: ["greet", "main"] });
    expect(summarize(r).success).toBe(false);
  });

  it("a timeout or unknown answer fails the verification", () => {
    const r: VerifyResult = { ignored: [], functions: [{ name: "f", pos: 0, obligations: [
      { kind: "postcondition", label: "r > 0", pos: 0, status: "proved" },
      { kind: "postcondition", label: "r < 9", pos: 0, status: "unproved", reason: "timeout" },
    ] }] };
    expect(summarize(r)).toEqual({ proved: 1, refuted: 0, unproved: 1, success: false });
    expect(formatReport(r, "", "a.ts")).toContain("unproved");
  });
});

describe("rust-ts verify (CLI)", () => {
  const cli = (file: string) => {
    try {
      return { code: 0, out: execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "verify", file], { encoding: "utf8", stdio: "pipe" }) };
    } catch (e) {
      const err = e as { status: number; stdout: string; stderr: string };
      return { code: err.status, out: err.stdout + err.stderr };
    }
  };

  it("prints file:line:col for each obligation and fails on the refuted ones", () => {
    const r = cli("examples/verify.ts");
    expect(r.code).toBe(1);
    expect(r.out).toContain("proved          examples/verify.ts:7:3  postcondition: result >= 0");
    expect(r.out).toContain("counterexample  examples/verify.ts:13:3  postcondition: result >= 0");
    expect(r.out).toContain("summary: 10 proved, 2 refuted, 0 unproved — verification failed");
  }, 60_000);

  it("exits with 0 when everything is proved", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-verify-"));
    try {
      const file = join(dir, "ok.ts");
      writeFileSync(file, "function id(x: int): int {\n  requires(x >= 0);\n  ensures((result) => result >= 0);\n  return x;\n}\n");
      const r = cli(file);
      expect(r.out).toContain("everything is proved");
      expect(r.code).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
