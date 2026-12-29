import type { FnDecl, Stmt } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitOwned, inferType } from "./expr.js";
import { emitExprStmt, type Out } from "./stmt.js";
import { emitCondition } from "./truthiness.js";
import { isNumeric, renderType, resolveType, type Ty } from "./types.js";

// Scalar locals can live directly in the iterator. For other storage (including
// borrows across a yield) let Rust lower the coroutine and track initialization.
const scalar = (t: Ty) => isNumeric(t) || t.name === "bool";
function simple(s: Stmt, ctx: Ctx): boolean {
  switch (s.kind) {
    case "Block": return !s.contracts?.length && s.body.every(child => simple(child, ctx));
    case "LetDecl": return !s.pattern && !s.using && s.init?.kind === "Literal" &&
      (typeof s.init.value === "number" || typeof s.init.value === "boolean") && (!s.type || scalar(resolveType(s.type, ctx.types)));
    case "LoopStmt": return (!s.init || simple(s.init, ctx)) && simple(s.body, ctx);
    case "IfStmt": return simple(s.then, ctx) && (!s.else || simple(s.else, ctx));
    case "ReturnStmt": return !s.value;
    case "ExprStmt": case "YieldStmt": case "LoopControl": return true;
    default: return false;
  }
}

/** One state per statement. Branches select a successor, yields save it before returning. */
export function emitMachine(fn: FnDecl, sig: FnSig, ctx: Ctx, out: Out): boolean {
  if (!simple(fn.body, ctx) || sig.params.some(p => p.input || !scalar(p.ty))) return false;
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
    v.rustName = field(param.ty, v.rustName);
  }
  type Loop = { break: number; continue: number };
  function build(s: Stmt, next: number, loop?: Loop): number {
    const id = states.push(-1) - 1;
    switch (s.kind) {
      case "Block": {
        ctx.pushScope();
        // Reserve a forward edge for each statement so declarations are visited in order.
        const edges = s.body.map(() => states.push(-1) - 1);
        s.body.forEach((child, i) => {
          const start = build(child, edges[i + 1] ?? next, loop);
          states[edges[i]!] = start;
        });
        states[id] = edges[0] ?? next;
        ctx.popScope();
        break;
      }
      case "LetDecl": {
        const t = s.type ? resolveType(s.type, ctx.types) : inferType(s.init!, ctx);
        const name = field(t, "Default::default()");
        checkFieldValue(s.init!, t, "this declaration", ctx);
        const init = emitOwned(s.init!, ctx, t);
        states[id] = () => name + " = " + init + "; " + jump(next);
        ctx.declare(s.name, { rustName: name, ty: t, mutable: s.mutable });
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
        const update = s.update && emitExprStmt(s.update, ctx);
        const step = update ? states.push(() => update + "; " + jump(id)) - 1 : id;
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
  out.line("impl Iterator for GeneratorState {");
  out.indent();
  out.line(`type Item = ${renderType(item, ctx.uses)};`);
  out.line("fn next(&mut self) -> Option<Self::Item> {");
  out.indent();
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
  out.line(`RustTsGenerator(${ctx.types.has("Box") ? "std::boxed::" : ""}Box::new(GeneratorState { pc: ${target(start)}, ${init.join(", ")} }))`);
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
