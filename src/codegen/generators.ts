import type { Expr, FnDecl, Stmt } from "../ast.js";
import { fail, forEachExpr, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitOwned, inferType } from "./expr.js";
import { emitExprStmt, emitLet, type Out } from "./stmt.js";
import { isExchange, isReceived, machineHead, receivedType } from "./sentValues.js";
import { emitCondition } from "./truthiness.js";
import { isNumeric, renderType, ty, resolveType, type Ty } from "./types.js";
import { lastTest } from "../doWhile.js";

// Scalars live directly in the iterator. Owned values use Option fields so
// a move can leave an empty slot without requiring Default on the value.
const scalar = (t: Ty) => isNumeric(t) || t.name === "bool";
// A received value used only in a straight-line block suffix never needs
// iterator storage. Keep the declaration and its uses in the same Rust arm.
function localTail(body: Stmt[]): number {
  const i = body.findIndex(s => s.kind === "LetDecl" && !s.pattern && !s.using &&
    s.init && isReceived(s.init) && !scalar(receivedType(s.init)!));
  return i >= 0 && body.slice(i + 1).every((s, j) => s.kind === "ExprStmt" ||
    (s.kind === "YieldStmt" && i + j + 2 === body.length)) ? i : body.length;
}
// Owned slots support whole-value moves, replacement and scalar field reads.
// Other uses (including borrows or field mutation) stay in a coroutine.
function simple(fn: FnDecl, sig: FnSig, ctx: Ctx): boolean {
  const slots = new Map<string, Ty>();
  const direct = new Set<Expr>();
  function register(name: string, t: Ty): boolean {
    if (scalar(t)) return true;
    const info = ctx.types.get(t.name);
    if (t.name !== "String" && (!info || info.isClass || info.isTrait || info.unionInfo ||
        info.enumInfo || t.args.length || ![...info.fields.values()].every(f => scalar(f.ty) || f.ty.name === "String"))) return false;
    slots.set(name, t);
    return true;
  }
  for (const p of sig.params)
    if (p.input || (!scalar(p.ty) && p.mode !== "owned") || !register(p.name, p.ty)) return false;
  function visit(s: Stmt): boolean {
    switch (s.kind) {
      case "Block": {
        if (s.contracts?.length) return false;
        const tail = localTail(s.body);
        if (!s.body.slice(0, tail).every(visit)) return false;
        const last = s.body.at(-1);
        if (last?.kind === "YieldStmt") direct.add(last.value);
        return true;
      }
      case "LetDecl": {
        const e = s.init;
        if (s.pattern || s.using || !e) return false;
        const declared = s.type && resolveType(s.type, ctx.types);
        if (isReceived(e)) {
          const t = receivedType(e)!;
          return (!declared || declared.name === t.name) && register(s.name, t);
        }
        if (e.kind === "Identifier") {
          const t = slots.get(e.name) ?? ctx.lookup(e.name)?.ty;
          direct.add(e);
          return !!t && (!declared || declared.name === t.name) && register(s.name, t);
        }
        if (e.kind !== "Literal") return false;
        if (typeof e.value === "string") return (!declared || declared.name === "String") && register(s.name, ty("String"));
        return (typeof e.value === "number" || typeof e.value === "boolean") && (!declared || scalar(declared));
      }
      case "LoopStmt": return (!s.init || visit(s.init)) && visit(s.body);
      case "IfStmt": return visit(s.then) && (!s.else || visit(s.else));
      case "ReturnStmt": return !s.value;
      case "YieldStmt": direct.add(s.value); return true;
      case "ExprStmt":
        if (s.expr.kind === "AssignExpr" && s.expr.target.kind === "Identifier" &&
            s.expr.op === "=" && isReceived(s.expr.value)) direct.add(s.expr.target);
        return true;
      case "LoopControl": return !s.label;
      default: return false;
    }
  }
  if (!visit(fn.body)) return false;
  let safe = true;
  if (slots.size) forEachExpr(fn.body, e => {
    if (e.kind === "MemberExpr" && e.object.kind === "Identifier" && direct.has(e)) {
      const t = slots.get(e.object.name);
      const field = t && ctx.types.get(t.name)?.fields.get(e.property);
      if (field && scalar(field.ty)) direct.add(e.object);
    }
    if (e.kind === "Identifier" && slots.has(e.name) && !direct.has(e)) safe = false;
  });
  return safe;
}

/** One state per statement. Branches select a successor, yields save it before returning. */
export function emitMachine(fn: FnDecl, sig: FnSig, ctx: Ctx, out: Out): boolean {
  if (!simple(fn, sig, ctx)) return false;
  const item = sig.ret.args[0]!;
  const fields: string[] = [], init: string[] = [], states: (number | (() => string))[] = [];
  const jump = (to: number) => "self.pc = " + target(to) + ";";
  function field(t: Ty, value: string): string {
    const name = "v" + fields.length;
    fields.push(name + ": " + renderType(t, ctx.uses));
    init.push(name + ": " + value);
    return "self." + name;
  }
  for (const param of sig.params) {
    const v = ctx.lookup(param.name)!;
    if (scalar(param.ty)) v.rustName = field(param.ty, v.rustName);
    else {
      v.generatorSlot = field(ty("Option", param.ty), "Some(" + v.rustName + ")");
      v.rustName = "(*" + v.generatorSlot + ".as_ref().unwrap())";
    }
  }
  type Loop = { break: number; continue: number };
  function build(s: Stmt, next: number, loop?: Loop): number {
    const id = states.push(-1) - 1;
    switch (s.kind) {
      case "Block": {
        ctx.pushScope();
        // Reserve a forward edge for each statement so declarations are visited in order.
        const tail = localTail(s.body);
        const edges = s.body.slice(0, tail + 1).map(() => states.push(-1) - 1);
        s.body.slice(0, tail).forEach((child, i) => {
          // In `x = yield x` the first action on resume replaces x. The
          // loop's next read therefore never needs the old allocation.
          const after = s.body[i + 1];
          if (child.kind === "YieldStmt" && child.value.kind === "Identifier" &&
              ctx.lookup(child.value.name)?.generatorSlot && after?.kind === "ExprStmt" &&
              after.expr.kind === "AssignExpr" && after.expr.op === "=" &&
              after.expr.target.kind === "Identifier" && after.expr.target.name === child.value.name &&
              isReceived(after.expr.value)) ctx.reused.delete(child.value);
          const start = build(child, edges[i + 1] ?? next, loop);
          states[edges[i]!] = start;
        });
        if (tail < s.body.length) {
          const code: string[] = [];
          let result = "";
          for (const child of s.body.slice(tail)) {
            if (child.kind === "LetDecl") code.push(emitLet(child, ctx));
            if (child.kind === "ExprStmt") code.push(emitExprStmt(child.expr, ctx) + ";");
            if (child.kind === "YieldStmt") {
              checkFieldValue(child.value, item, "the yielded value", ctx);
              result = " return Some(" + emitOwned(child.value, ctx, item) + ");";
            }
          }
          states[edges[tail]!] = () => code.join("\n") + "\n" + jump(next) + result;
        }
        states[id] = edges[0] ?? next;
        ctx.popScope();
        break;
      }
      case "LetDecl": {
        const t = s.type ? resolveType(s.type, ctx.types) : inferType(s.init!, ctx);
        const slot = scalar(t) ? undefined : field(ty("Option", t), "None");
        const name = slot ?? field(t, "Default::default()");
        checkFieldValue(s.init!, t, "this declaration", ctx);
        const init = emitOwned(s.init!, ctx, t);
        states[id] = () => name + " = " + (slot ? "Some(" + init + ")" : init) + "; " + jump(next);
        const rustName = slot ? "(*" + slot + ".as_ref().unwrap())" : name;
        ctx.declare(s.name, { rustName, generatorSlot: slot, ty: t, mutable: s.mutable });
        break;
      }
      case "ExprStmt": {
        const code = emitExprStmt(s.expr, ctx);
        states[id] = () => code + "; " + jump(next);
        break;
      }
      case "YieldStmt":
        checkFieldValue(s.value, item, "the yielded value", ctx);
        const value = emitOwned(s.value, ctx, item);
        states[id] = () => jump(next) + " return Some(" + value + ");";
        break;
      case "ReturnStmt": states[id] = -1; break;
      case "IfStmt": {
        const test = emitCondition(s.test, ctx);
        const yes = build(s.then, next, loop);
        const no = s.else ? build(s.else, next, loop) : next;
        states[id] = () => `self.pc = if ${test} { ${target(yes)} } else { ${target(no)} };`;
        break;
      }
      case "LoopStmt": {
        ctx.pushScope();
        const start = s.init ? build(s.init, id, loop) : id;
        const last = lastTest(s), again = last && emitCondition(last, ctx); // do...while (doWhile.ts)
        const update = !last && s.update && emitExprStmt(s.update, ctx);
        const step = again ? states.push(() => `self.pc = if ${again} { ${target(id)} } else { ${target(next)} };`) - 1 : update ? states.push(() => update + "; " + jump(id)) - 1 : id;
        const body = build(s.body, step, { break: next, continue: step });
        const test = s.test && emitCondition(s.test, ctx);
        states[id] = test ? () => `self.pc = if ${test} { ${target(body)} } else { ${target(next)} };` : body;
        ctx.popScope();
        return start;
      }
      case "LoopControl":
        if (!loop) fail("loop control outside a loop", s.pos);
        states[id] = loop[s.op];
        break;
    }
    return id;
  }
  const start = build(fn.body, -1);
  // Thread unconditional edges through blocks, without chasing an empty loop forever.
  function target(id: number): number {
    const seen = new Set<number>();
    while (!seen.has(id)) {
      seen.add(id);
      const edge = states[id];
      if (typeof edge !== "number") break;
      id = edge;
    }
    return id;
  }
  out.line(`struct GeneratorState { pc: i32, ${fields.join(", ")} }`);
  const head = isExchange(sig.ret) ? machineHead(fn, sig.ret, ctx) : undefined;
  out.line(head ? head.impl : "impl Iterator for GeneratorState {");
  out.indent();
  if (!head) out.line(`type Item = ${renderType(item, ctx.uses)};`);
  out.line(head ? head.step : "fn next(&mut self) -> Option<Self::Item> {");
  out.indent();
  if (head?.given) out.line(head.given);
  out.line("loop { match self.pc {");
  out.indent();
  states.forEach((code, i) => {
    if (target(i) !== i) return;
    const linked = typeof code === "number" ? jump(code) : code();
    out.line(`${i} => { ${linked} }`);
  });
  out.line("_ => return None,");
  out.dedent();
  out.line("} }");
  out.dedent();
  out.line("}");
  out.dedent();
  out.line("}");
  if (head) out.line(`RustTsExchange::machine(GeneratorState { pc: ${target(start)}, ${init.join(", ")} })`);
  else out.line(`RustTsGenerator(${ctx.types.has("Box") ? "std::boxed::" : ""}Box::new(GeneratorState { pc: ${target(start)}, ${init.join(", ")} }))`);
  return true;
}

export function generatorRuntime(coroutine: boolean, rust: string): string {
  return `
pub struct RustTsGenerator<T>(pub Box<dyn Iterator<Item = T> + Send>);

impl<T> Iterator for RustTsGenerator<T> {
    type Item = T;
    fn next(&mut self) -> Option<T> { self.0.next() }
}
` + (/\bRustTsLoop\b|\bRustTsClose\b/.test(rust) ? `
impl<T: 'static> crate::rust_ts::iteration::RustTsClose for RustTsGenerator<T> {
    /** Left early, a generator is finished: next() gives no other value. */
    fn close(&mut self) { self.0 = Box::new(std::iter::empty()); }
}
` : "") + (coroutine ? `
impl<T: Send + 'static> RustTsGenerator<T> {
    pub fn coroutine<F, B>(body: F) -> Self
    where F: FnOnce(RustTsYield<T>) -> B, B: Future<Output = ()> + Send + 'static {
        let mut stream = RustTsStream::new(body);
        Self(Box::new(std::iter::from_fn(move || {
            // Only yield can suspend a synchronous generator.
            match stream.poll_next(&mut Context::from_waker(std::task::Waker::noop())) {
                Poll::Ready(value) => value,
                Poll::Pending => unreachable!("unexpected asynchronous suspension"),
            }
        })))
    }
}
` : "");
}
