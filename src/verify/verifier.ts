// Rattle-inspired verifier: proves contracts over signed and unsigned integers and booleans
// with the Z3 solver. Each obligation is proved, refuted with a counterexample, or left
// unproved. Unsupported code and solver timeouts are never reported as proved.
//
// Scope: source semantics only. Rust generation, rustc and LLVM remain trusted.

import type { Block, Contract, Expr, FnDecl, Program, Stmt, SwitchCase, TypeNode } from "../ast.js";
import type { Bool, BitVec, Context, Expr as ZExpr } from "z3-solver";

export type Status = "proved" | "refuted" | "unproved";

export interface ObligationResult {
  /** "postcondition", "precondition of f", "division by zero", "overflow". */
  kind: string;
  /** What must hold, in TypeScript syntax. */
  label: string;
  pos: number;
  status: Status;
  /** Refuted: values of the function's parameters that break the obligation. */
  counterexample?: [string, string][];
  /** Refuted while relying on the contracts of called functions (they may be too weak). */
  modular?: boolean;
  /** Unproved: why. */
  reason?: string;
}

export interface FunctionResult {
  name: string;
  pos: number;
  obligations: ObligationResult[];
  /** The function could not be analyzed: one unproved entry explains why. */
  unsupported?: { reason: string; pos: number };
}

export interface VerifyResult {
  functions: FunctionResult[];
  /** Functions outside the verifiable subset and without contracts (nothing promised). */
  ignored: string[];
}

export interface VerifyOptions {
  /** Solver time limit per obligation. */
  timeoutMs?: number;
}

/** Construct outside the verifiable subset: the whole function is reported unproved. */
class Unsupported extends Error {
  constructor(readonly pos: number, message: string) {
    super(message);
  }
}

type Integer = `${"i" | "u"}${8 | 16 | 32 | 64 | 128}`;
type Sort = Integer | "bool";
type Z = Context<"main">;
type Val = { sort: Integer; z: BitVec<number, "main"> } | { sort: "bool"; z: Bool<"main"> };
type Env = Map<string, Val>;
type Item = Stmt | { kind: "__restore"; saved: Map<string, Val | undefined> };

function layout(sort: Integer) {
  const bits = Number(sort.slice(1));
  const signed = sort.startsWith("i");
  const limit = 1n << BigInt(bits - (signed ? 1 : 0));
  return { bits, signed, min: signed ? -limit : 0n, max: limit - 1n };
}
const pointerBits = ["ia32", "arm", "mips", "mipsel", "ppc"].includes(process.arch) ? 32 : 64;
const MAX_PATHS = 2000;

function sortOf(t: TypeNode | undefined): Sort | undefined {
  if (!t || t.kind !== "TypeRef" || t.args.length) return undefined;
  if (/^[iu](8|16|32|64|128)$/.test(t.name)) return t.name as Integer;
  if (t.name === "int" || t.name === "number") return "i32";
  if (t.name === "long") return "i64";
  if (t.name === "short") return "i16";
  if (t.name === "byte") return "u8";
  if (t.name === "usize") return `u${pointerBits}`;
  if (t.name === "isize") return `i${pointerBits}`;
  if (t.name === "bool" || t.name === "boolean") return "bool";
  return undefined;
}

const contractsOf = (b: Block): Contract[] => b.contracts ?? [];

/** Expression in TypeScript syntax, for messages. */
export function show(e: Expr): string {
  const nested = (x: Expr) => (x.kind === "BinaryExpr" || x.kind === "ConditionalExpr" ? `(${show(x)})` : show(x));
  switch (e.kind) {
    case "Literal": return e.raw;
    case "Identifier": return e.name;
    case "BinaryExpr": return `${nested(e.left)} ${e.op} ${nested(e.right)}`;
    case "UnaryExpr": return e.op + nested(e.operand);
    case "CastExpr": return nested(e.value) + " as " + (sortOf(e.target) ?? "?");
    case "ConditionalExpr": return `${nested(e.test)} ? ${show(e.then)} : ${show(e.else)}`;
    case "CallExpr": return `${show(e.callee)}(${e.args.map(show).join(", ")})`;
    case "MemberExpr": return `${show(e.object)}.${e.property}`;
    default: return "…";
  }
}

// ---------- Z3 loading (only `verify` pays for it) ----------

let api: Promise<{ Z3: Z; em: unknown }> | undefined;

async function solver(): Promise<{ Z3: Z; em: unknown }> {
  api ??= import("z3-solver").then(async ({ init }) => {
    const z = await init();
    return { Z3: z.Context("main"), em: z.em };
  });
  return api;
}

/** Stops Z3's worker threads so that Node.js can exit. */
export async function shutdownVerifier(): Promise<void> {
  if (!api) return;
  const { em } = await api;
  const { killThreads } = await import("z3-solver");
  await killThreads(em);
  api = undefined;
}

// ---------- symbolic execution of one function ----------

interface Pending {
  kind: string;
  label: string;
  pos: number;
  goals: Bool<"main">[];
}

interface Signature {
  decl: FnDecl;
  params: { name: string; sort: Sort }[];
  ret: Sort;
}

class FunctionVerifier {
  private pending = new Map<string, Pending>();
  readonly axioms: Bool<"main">[] = [];
  private paths = 0;
  private fresh = 0;
  usesCalls = false;

  constructor(private Z3: Z, private sig: Signature, private fns: Map<string, Signature>) {}

  run(): Pending[] {
    const { decl, params } = this.sig;
    const env: Env = new Map();
    for (const p of params) env.set(p.name, this.constant(p.name, p.sort));
    let pc: Bool<"main"> = this.Z3.Bool.val(true);
    // The function may assume its own preconditions (callers must prove them).
    for (const c of contractsOf(decl.body)) {
      if (c.kind !== "requires") continue;
      pc = this.Z3.And(pc, this.bool(c.condition, env, pc));
    }
    this.exec([...decl.body.body], env, pc);
    return [...this.pending.values()];
  }

  private constant(name: string, sort: Sort): Val {
    return sort !== "bool" ? { sort, z: this.Z3.BitVec.const(name, layout(sort).bits) } : { sort, z: this.Z3.Bool.const(name) };
  }

  private obligation(kind: string, label: string, pos: number, pc: Bool<"main">, safe: Bool<"main">): void {
    const key = `${kind}@${pos}@${label}`;
    const entry = this.pending.get(key) ?? { kind, label, pos, goals: [] };
    entry.goals.push(this.Z3.Implies(pc, safe));
    this.pending.set(key, entry);
  }

  // ----- statements: each path is explored separately (exact, small functions only) -----

  private exec(items: Item[], env: Env, pc: Bool<"main">): void {
    for (let i = 0; i < items.length; i++) {
      const s = items[i]!;
      const rest = items.slice(i + 1);
      switch (s.kind) {
        case "__restore":
          for (const [name, v] of s.saved) {
            if (v) env.set(name, v);
            else env.delete(name);
          }
          break;
        case "LetDecl":
          if (!s.init) throw new Unsupported(s.pos, "variable without an initial value");
          if (s.type && !sortOf(s.type)) throw new Unsupported(s.pos, "unsupported local type");
          env.set(s.name, this.value(s.init, env, pc, sortOf(s.type)));
          break;
        case "ExprStmt":
          this.statementExpr(s.expr, env, pc);
          break;
        case "ReturnStmt": {
          if (!s.value) throw new Unsupported(s.pos, "return without a value");
          const v = this.value(s.value, env, pc, this.sig.ret);
          this.postconditions(v, env, pc, s.pos);
          this.endPath(s.pos);
          return;
        }
        case "IfStmt": {
          const c = this.bool(s.test, env, pc);
          this.exec([s.then, ...rest], new Map(env), this.Z3.And(pc, c));
          this.exec([...(s.else ? [s.else] : []), ...rest], new Map(env), this.Z3.And(pc, this.Z3.Not(c)));
          return;
        }
        case "Block": {
          // Variables declared in the block disappear at its end.
          const saved = new Map<string, Val | undefined>();
          for (const st of s.body) if (st.kind === "LetDecl") saved.set(st.name, env.get(st.name));
          this.exec([...s.body, { kind: "__restore", saved }, ...rest], env, pc);
          return;
        }
        case "SwitchStmt":
          this.switchStmt(s.subject, s.cases, rest, env, pc);
          return;
        case "LoopStmt":
        case "ForOfStmt":
          throw new Unsupported(s.pos, "loop: loop invariants come in a later step");
        default:
          throw new Unsupported(s.pos, "statement not supported by verification");
      }
    }
    this.endPath(this.sig.decl.pos);
  }

  private endPath(pos: number): void {
    if (++this.paths > MAX_PATHS) throw new Unsupported(pos, `more than ${MAX_PATHS} execution paths`);
  }

  private switchStmt(subject: Expr, cases: SwitchCase[], rest: Item[], env: Env, pc: Bool<"main">): void {
    const v = this.value(subject, env, pc);
    const matches = (c: SwitchCase) => c.tests.map(t => this.equal(v, this.value(t, env, pc, v.sort), t.pos));
    const labels = cases.flatMap(matches);
    const none = this.Z3.Not(this.Z3.Or(...labels));
    let hasDefault = false;
    for (const c of cases) {
      let body = c.body.length === 1 && c.body[0]?.kind === "Block" ? c.body[0].body : c.body;
      const last = body.at(-1);
      if (last?.kind === "LoopControl" && last.op === "break" && !last.label) body = body.slice(0, -1);
      const own = matches(c);
      const cond = c.isDefault ? (own.length ? this.Z3.Or(none, ...own) : none) : this.Z3.Or(...own);
      hasDefault ||= c.isDefault;
      this.exec([...body, ...rest], new Map(env), this.Z3.And(pc, cond));
    }
    if (!hasDefault) this.exec(rest, new Map(env), this.Z3.And(pc, none));
  }

  private statementExpr(e: Expr, env: Env, pc: Bool<"main">): void {
    if (e.kind === "AssignExpr") {
      if (e.target.kind !== "Identifier" || !env.has(e.target.name)) throw new Unsupported(e.pos, "only local variables can be modified");
      const op = e.op === "=" ? undefined : e.op.slice(0, -1);
      const value: Expr = op ? { kind: "BinaryExpr", op, left: e.target, right: e.value, pos: e.pos } : e.value;
      env.set(e.target.name, this.value(value, env, pc, env.get(e.target.name)!.sort));
      return;
    }
    if (e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.object.kind === "Identifier" && e.callee.object.name === "console") {
      throw new Unsupported(e.pos, "side effect (console): only pure functions are verified");
    }
    this.value(e, env, pc);
  }

  private postconditions(v: Val, env: Env, pc: Bool<"main">, pos: number): void {
    for (const c of contractsOf(this.sig.decl.body)) {
      if (c.kind !== "ensures" || !c.result) continue;
      const scope = new Map(env);
      scope.set(c.result.name, v);
      const holds = this.bool(c.condition, scope, pc);
      this.obligation("postcondition", c.source, pos, pc, holds);
    }
  }

  // ----- expressions -----

  private bool(e: Expr, env: Env, pc: Bool<"main">): Bool<"main"> {
    const v = this.value(e, env, pc);
    if (v.sort !== "bool") throw new Unsupported(e.pos, "expected a boolean");
    return v.z;
  }

  private equal(a: Val, b: Val, pos: number): Bool<"main"> {
    if (a.sort !== "bool" && b.sort === a.sort) return a.z.eq(b.z);
    if (a.sort === "bool" && b.sort === "bool") return a.z.eq(b.z);
    throw new Unsupported(pos, "comparison between different types");
  }

  // Integer literals take their width from the surrounding typed expression.
  private hint(e: Expr, env: Env): Sort | undefined {
    switch (e.kind) {
      case "Identifier": return env.get(e.name)?.sort;
      case "CastExpr": return sortOf(e.target);
      case "CallExpr": return e.callee.kind === "Identifier" ? this.fns.get(e.callee.name)?.ret : undefined;
      case "UnaryExpr": return e.op === "!" ? "bool" : this.hint(e.operand, env);
      case "BinaryExpr": return ["+", "-", "*", "/", "%", "&", "|", "^", "<<", ">>", ">>>"].includes(e.op)
        ? this.hint(e.left, env) ?? this.hint(e.right, env) : "bool";
      case "ConditionalExpr": return this.hint(e.then, env) ?? this.hint(e.else, env);
    }
  }

  private literal(e: Extract<Expr, { kind: "Literal" }>, expected?: Sort, negative = false): Val {
    if (e.litKind !== "number" || (/[.eE]/.test(e.raw) && !/^0[xX]/.test(e.raw)))
      throw new Unsupported(e.pos, "only integer literals are supported here");
    const sort = expected && expected !== "bool" ? expected : "i32";
    const { bits, min, max } = layout(sort);
    const n = BigInt(e.raw.replaceAll("_", "")) * (negative ? -1n : 1n);
    if (n < min || n > max || (negative && min === 0n)) throw new Unsupported(e.pos, "literal outside the " + sort + " range");
    return { sort, z: this.Z3.BitVec.val(n, bits) };
  }

  private value(e: Expr, env: Env, pc: Bool<"main">, expected?: Sort): Val {
    const result = this.evaluate(e, env, pc, expected);
    if (expected && result.sort !== expected) throw new Unsupported(e.pos, "expected " + expected + ", found " + result.sort);
    return result;
  }

  private evaluate(e: Expr, env: Env, pc: Bool<"main">, expected?: Sort): Val {
    const Z3 = this.Z3;
    switch (e.kind) {
      case "Literal": {
        if (e.litKind === "boolean") return { sort: "bool", z: Z3.Bool.val(e.value as boolean) };
        if (e.litKind === "string") throw new Unsupported(e.pos, "strings are not supported by verification");
        return this.literal(e, expected);
      }
      case "Identifier": {
        const v = env.get(e.name);
        if (!v) throw new Unsupported(e.pos, `unsupported value: ${e.name}`);
        return v;
      }
      case "UnaryExpr": {
        if (e.op === "!") return { sort: "bool", z: Z3.Not(this.bool(e.operand, env, pc)) };
        if (e.op === "-" && e.operand.kind === "Literal") return this.literal(e.operand, expected, true);
        const x = this.value(e.operand, env, pc, expected);
        if (x.sort === "bool") throw new Unsupported(e.pos, "expected an integer");
        if (e.op === "+") return x;
        if (e.op === "~") return { sort: x.sort, z: x.z.not() };
        if (e.op !== "-") throw new Unsupported(e.pos, "unsupported unary operator " + e.op);
        const { bits, signed, min } = layout(x.sort);
        if (!signed) throw new Unsupported(e.pos, "cannot negate an unsigned integer");
        this.obligation("overflow", show(e), e.pos, pc, x.z.neq(Z3.BitVec.val(min, bits)));
        return { sort: x.sort, z: x.z.neg() };
      }
      case "CastExpr": {
        const x = this.value(e.value, env, pc);
        const sort = sortOf(e.target);
        if (!sort || sort === "bool" || x.sort === "bool") throw new Unsupported(e.pos, "expected an integer cast");
        const { bits, signed } = layout(x.sort);
        const width = layout(sort).bits;
        const z = width === bits ? x.z : width < bits ? x.z.extract(width - 1, 0)
          : signed ? x.z.signExt(width - bits) : x.z.zeroExt(width - bits);
        return { sort, z };
      }
      case "BinaryExpr": return this.binary(e, env, pc, expected);
      case "ConditionalExpr": {
        const test = this.bool(e.test, env, pc);
        const hint = expected ?? this.hint(e, env);
        const yes = this.value(e.then, env, Z3.And(pc, test), hint);
        const no = this.value(e.else, env, Z3.And(pc, Z3.Not(test)), hint);
        if (yes.sort !== "bool" && no.sort === yes.sort) return { sort: yes.sort, z: Z3.If(test, yes.z, no.z) };
        if (yes.sort === "bool" && no.sort === "bool") return { sort: "bool", z: Z3.If(test, yes.z, no.z) };
        throw new Unsupported(e.pos, "incompatible ternary branches");
      }
      case "CallExpr": return this.call(e, env, pc);
      default:
        throw new Unsupported(e.pos, "expression not supported by verification");
    }
  }

  private binary(e: Expr & { kind: "BinaryExpr" }, env: Env, pc: Bool<"main">, expected?: Sort): Val {
    const Z3 = this.Z3;
    if (e.op === "&&" || e.op === "||") {
      const l = this.bool(e.left, env, pc);
      // Short-circuit: the right side only runs (and only needs to be safe) when it is evaluated.
      const r = this.bool(e.right, env, Z3.And(pc, e.op === "&&" ? l : Z3.Not(l)));
      return { sort: "bool", z: e.op === "&&" ? Z3.And(l, r) : Z3.Or(l, r) };
    }
    const hint = this.hint(e.left, env) ?? this.hint(e.right, env) ?? (expected === "bool" ? undefined : expected);
    const left = this.value(e.left, env, pc, hint);
    const right = this.value(e.right, env, pc, left.sort);
    if (["==", "===", "!=", "!=="].includes(e.op)) {
      const eq = this.equal(left, right, e.pos);
      return { sort: "bool", z: e.op.startsWith("=") ? eq : Z3.Not(eq) };
    }
    if (left.sort === "bool" || right.sort === "bool") throw new Unsupported(e.pos, "expected integers");
    const { sort, z: a } = left;
    const b = right.z;
    const { bits, signed, min, max } = layout(sort);
    if (["&", "|", "^", "<<", ">>", ">>>"].includes(e.op) && right.sort !== sort)
      throw new Unsupported(e.pos, "bitwise verification requires matching integer types");
    switch (e.op) {
      case "&": return { sort, z: a.and(b) };
      case "|": return { sort, z: a.or(b) };
      case "^": return { sort, z: a.xor(b) };
      case "<<": return { sort, z: a.shl(b.and(bits - 1)) };
      case ">>": return { sort, z: signed ? a.shr(b.and(bits - 1)) : a.lshr(b.and(bits - 1)) };
      case ">>>": return { sort, z: a.lshr(b.and(bits - 1)) };
      case "<": return { sort: "bool", z: signed ? a.slt(b) : a.ult(b) };
      case "<=": return { sort: "bool", z: signed ? a.sle(b) : a.ule(b) };
      case ">": return { sort: "bool", z: signed ? a.sgt(b) : a.ugt(b) };
      case ">=": return { sort: "bool", z: signed ? a.sge(b) : a.uge(b) };
      case "+": case "-": case "*": {
        const wa = signed ? a.signExt(bits) : a.zeroExt(bits);
        const wb = signed ? b.signExt(bits) : b.zeroExt(bits);
        const wide = e.op === "+" ? wa.add(wb) : e.op === "-" ? wa.sub(wb) : wa.mul(wb);
        const upper = Z3.BitVec.val(max, bits * 2);
        const fits = signed ? Z3.And(wide.sge(Z3.BitVec.val(min, bits * 2)), wide.sle(upper)) : wide.ule(upper);
        this.obligation("overflow", show(e), e.pos, pc, fits);
        return { sort, z: e.op === "+" ? a.add(b) : e.op === "-" ? a.sub(b) : a.mul(b) };
      }
      case "/": case "%": {
        this.obligation("division by zero", `${show(e.right)} != 0`, e.right.pos, pc, b.neq(Z3.BitVec.val(0, bits)));
        if (!signed) return { sort, z: e.op === "/" ? a.udiv(b) : a.urem(b) };
        const overflow = Z3.And(a.eq(Z3.BitVec.val(min, bits)), b.eq(Z3.BitVec.val(-1, bits)));
        this.obligation("overflow", show(e), e.pos, pc, Z3.Not(overflow));
        return { sort, z: e.op === "/" ? a.sdiv(b) : a.srem(b) };
      }
      default:
        throw new Unsupported(e.pos, `operator ${e.op} not supported by verification`);
    }
  }

  /** Modular call: prove the callee's preconditions, assume its postconditions. */
  private call(e: Expr & { kind: "CallExpr" }, env: Env, pc: Bool<"main">): Val {
    const Z3 = this.Z3;
    if (e.callee.kind !== "Identifier") throw new Unsupported(e.pos, "call not supported by verification");
    const callee = this.fns.get(e.callee.name);
    if (!callee) throw new Unsupported(e.pos, `call to \`${e.callee.name}\`, which is not a verifiable function`);
    this.usesCalls = true;
    if (callee.params.length !== e.args.length) throw new Unsupported(e.pos, "wrong number of arguments");
    const args = e.args.map((a, i) => this.value(a, env, pc, callee.params[i]!.sort));
    const scope: Env = new Map();
    callee.params.forEach((p, i) => scope.set(p.name, args[i]!));
    const contracts = contractsOf(callee.decl.body);
    const pre: Bool<"main">[] = [];
    for (const c of contracts) {
      if (c.kind !== "requires") continue;
      const holds = this.instantiate(c.condition, scope);
      this.obligation(`precondition of ${callee.decl.name}`, c.source, e.pos, Z3.And(pc, ...pre), holds);
      pre.push(holds);
    }
    const result = this.constant(`${callee.decl.name}_result_${++this.fresh}`, callee.ret);
    for (const c of contracts) {
      if (c.kind !== "ensures" || !c.result) continue;
      const post = new Map(scope);
      post.set(c.result.name, result);
      this.axioms.push(Z3.Implies(Z3.And(pc, ...pre), this.instantiate(c.condition, post)));
    }
    return result;
  }

  /** A callee's contract over the call's arguments (its own safety was proved in the callee). */
  private instantiate(e: Expr, scope: Env): Bool<"main"> {
    const sub = new FunctionVerifier(this.Z3, this.sig, new Map());
    try {
      return sub.bool(e, scope, this.Z3.Bool.val(true));
    } catch (err) {
      if (err instanceof Unsupported) throw new Unsupported(e.pos, "called contract outside the verifiable subset: " + err.message);
      throw err;
    }
  }
}

// ---------- program ----------

function signature(fn: FnDecl): Signature | string {
  if (fn.name === "main") return "main is not verified";
  if (fn.typeParams) return "generic functions are not yet supported by verify";
  const params: Signature["params"] = [];
  for (const p of fn.params) {
    if (p.optional || p.defaultValue) return "optional and default parameters are not yet supported by verify";
    const sort = sortOf(p.type);
    if (!sort) return `parameter \`${p.name}\` is neither an int nor a bool`;
    params.push({ name: p.name, sort });
  }
  const ret = sortOf(fn.returnType);
  if (!ret) return "the function must return an int or a bool";
  return { decl: fn, params, ret };
}

function integerText(v: bigint, sort: Integer): string {
  const { signed, bits } = layout(sort);
  return String(signed ? BigInt.asIntN(bits, v) : BigInt.asUintN(bits, v));
}

export async function verifyProgram(program: Program, options: VerifyOptions = {}): Promise<VerifyResult> {
  const fns = new Map<string, Signature>();
  const results: FunctionResult[] = [];
  const ignored: string[] = [];
  const outside: { fn: FnDecl; reason: string }[] = [];
  for (const s of program.body) {
    if (s.kind === "FnDecl") {
      if (s.testName) continue;
      const sig = signature(s);
      if (typeof sig === "string") outside.push({ fn: s, reason: sig });
      else fns.set(s.name, sig);
    } else if (s.kind === "ClassDecl") {
      for (const m of [...(s.ctor ? [s.ctor] : []), ...s.methods]) {
        if (m.body && contractsOf(m.body).length) {
          results.push({ name: `${s.name}.${m.name}`, pos: m.pos, obligations: [], unsupported: { reason: "class methods are not verified yet", pos: m.pos } });
        }
      }
    }
  }

  const { Z3 } = await solver();
  for (const sig of fns.values()) {
    const fv = new FunctionVerifier(Z3, sig, fns);
    let pending: Pending[];
    try {
      pending = fv.run();
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      results.push({ name: sig.decl.name, pos: sig.decl.pos, obligations: [], unsupported: { reason: e.message, pos: e.pos } });
      continue;
    }
    const obligations: ObligationResult[] = [];
    // One solver per function: the callees' contracts stay, each obligation is checked in its own frame.
    const s = new Z3.Solver();
    s.set("timeout", options.timeoutMs ?? 10_000);
    for (const a of fv.axioms) s.add(a);
    for (const p of pending.sort((a, b) => a.pos - b.pos)) {
      s.push();
      s.add(Z3.Not(Z3.And(...p.goals)));
      const answer = await s.check();
      const base = { kind: p.kind, label: p.label, pos: p.pos };
      if (answer === "unsat") obligations.push({ ...base, status: "proved" });
      else if (answer === "sat") {
        const model = s.model();
        const counterexample = sig.params.map(({ name, sort }): [string, string] => {
          const z = sort === "bool" ? Z3.Bool.const(name) : Z3.BitVec.const(name, layout(sort).bits);
          const v = model.eval(z as ZExpr<"main">, true);
          return [name, sort === "bool" ? String(v) : integerText((v as unknown as { value(): bigint }).value(), sort)];
        });
        obligations.push({ ...base, status: "refuted", counterexample, modular: fv.usesCalls });
      } else obligations.push({ ...base, status: "unproved", reason: "timeout or unknown answer from the solver" });
      s.pop();
    }
    results.push({ name: sig.decl.name, pos: sig.decl.pos, obligations });
  }
  for (const { fn, reason } of outside) {
    if (contractsOf(fn.body).length) {
      results.push({ name: fn.name, pos: fn.pos, obligations: [], unsupported: { reason: "outside the verifiable subset: " + reason, pos: fn.pos } });
    } else ignored.push(fn.name);
  }
  results.sort((a, b) => a.pos - b.pos);
  return { functions: results, ignored };
}
