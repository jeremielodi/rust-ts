// P7-7b: async generators and `for await`.
//
//   async function* ticks(n: int): AsyncGenerator<int> { for (...) { await sleep(10); yield i; } }
//   for await (const t of ticks(3)) console.log(t);
//
// → fn ticks(n: i32) -> RustTsStream<i32> {
//       RustTsStream::new(move |rust_ts_yield| async move { ... rust_ts_yield.send(i).await; ... })
//   }
//   let mut __stream = ticks(3);
//   while let Some(t) = __stream.next().await { ... }
//
// RustTsStream is rust-ts runtime code, without a dependency. As in JavaScript, the body of the
// generator runs only when the loop asks for the next value, and stops at each yield until the loop
// asks again. Leaving the loop early drops the generator.

import type { Comment, FnDecl, ForOfStmt, YieldStmt } from "../ast.js";
import { fail, rustName, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, inferType, rustStringLiteral, usesName } from "./expr.js";
import { patternTypes, rustPattern } from "./iteration.js";
import { declareParam, emitBody, Out } from "./stmt.js";
import { closingGenerator, closingRuntime, hasInlineYield, isClosable, usesClosing } from "./generatorClose.js";
import { acceptsInput, checkExchangeLoop, delegateInput, EXCHANGE, exchangeHead, exchangeRuntime, usesExchangeCoroutine } from "./sentValues.js";
import { emitMachine, generatorRuntime } from "./generators.js";
import { checkGeneratorCaptures } from "./generatorExpressions.js";
import { beginBounds, boundSet, genericList } from "./generics.js";
import { projectionClauses } from "./projections.js";
import { ASYNC_EXCHANGE, isStream } from "./streamTypes.js";
import { UNIT, isCopy, renderType } from "./types.js";
import { fallibleGenerator, generatorOutput, generatorStep } from "./errors.js";

const YIELDER = "rust_ts_yield";
const HINT = "async function* name(): AsyncGenerator<T> { ... yield value; ... }";

/** The parameters of a generator move into its body, which outlives the call: they are owned. */
export function ownGeneratorParams(fn: FnDecl, sig: FnSig | undefined): void {
  if (!fn.generator || !sig) return;
  for (const p of sig.params) {
    if (!isCopy(p.ty)) p.mode = "owned";
    p.fixed = true;
  }
}

/** `async function* name(...): AsyncGenerator<T>` → a function that returns a RustTsStream<T>. */
export function emitGenerator(fn: FnDecl, ctx: Ctx, comments: Comment[] | undefined): string[] {
  checkGeneratorCaptures(fn, ctx);
  if (fn.name === "main") fail("`main` cannot be a generator", fn.pos);
  const sig = ctx.fns.get(fn.name) ?? { params: [], ret: UNIT };
  const fallible = ctx.errors.results.has(sig);
  const out = new Out();
  out.comments(comments, { doc: true });
  const vis = fn.exported ? "pub " : "";
  ctx.currentRet = UNIT;
  ctx.currentFn = fn.name;
  const exchange = sig.ret.name === EXCHANGE || sig.ret.name === ASYNC_EXCHANGE;
  const sync = sig.ret.name === EXCHANGE || sig.ret.name === "RustTsGenerator";
  ctx.inAsync = !sync;
  ctx.yieldTy = sig.ret.args[0];
  ctx.forwardsInput = false;
  ctx.yielded = false;
  ctx.pushScope();
  const params = fn.params.map((p, i) => declareParam(p.name, sig.params[i]!, ctx));
  const header = out.lines.length;
  const output = generatorOutput(sig.ret, ctx);
  out.line(`${vis}fn ${rustName(fn.name)}(${params.join(", ")}) -> ${renderType(output, ctx.uses)} {`);
  out.indent();
  if (fn.typeParams?.length) {
    // The body is a boxed future: it owns its values and may move to another thread.
    beginBounds(sig, fn.typeParams, ctx);
    for (const p of fn.typeParams) for (const bound of ["Send", "Sync", "'static"]) boundSet(sig, p.name, ctx).add(bound);
    ctx.genericHeaders.push(() => {
      out.lines[header] = out.lines[header]!.replace(/(fn (?:r#)?\w+)\(/, `$1${genericList(fn.typeParams, true, ctx.inferredBounds.get(sig))}(`)
        .replace(/ \{$/, projectionClauses(fn.typeParams, undefined) + " {");
    });
  }
  const closable = isClosable(fn, ctx);
  const completion = exchange && sig.ret.args[2];
  if (sync && !fallible && !completion && !closable && !fn.typeParams?.length && !hasInlineYield(fn.body.body) && emitMachine(fn, sig, ctx, out)) {
    out.lines[header] = out.lines[header]!.replace(/\bmut /g, "");
    out.dedent();
    out.line("}");
    out.comments(fn.after);
    ctx.popScope();
    ctx.yieldTy = undefined;
    return out.lines;
  }
  const slot = ctx.freshName("__rust_ts_completion");
  if (completion) {
    const writer = ctx.freshName("__rust_ts_final");
    out.line(`let ${slot} = std::sync::Arc::new(std::sync::Mutex::new(None));`);
    out.line(`let ${writer} = ${slot}.clone();`);
    ctx.generatorResult = { type: completion, slot: writer };
  }
  const start = out.lines.length;
  out.line();
  ctx.closingYield = closable;
  if (fallible) {
    ctx.resultMode = true;
    ctx.yielded = true;
    out.line("    let result: Result<(), crate::RustTsError> = async {");
    out.indent();
  }
  emitBody(fn.body, UNIT, fn.name, fn.pos, out, ctx, sig.params);
  if (fallible) {
    out.dedent();
    out.line("    }.await;");
    out.line(`    if let Err(error) = result { ${YIELDER}.send(Err(error)).await; }`);
    ctx.resultMode = false;
  }
  ctx.closingYield = false;
  ctx.generatorResult = undefined;
  // A generator that never yields gives no value: its closure ignores the yielder.
  const binding = completion ? "let mut generator = " : "";
  out.lines[start] = `    ${binding}${exchange ? exchangeHead(fn, sig.ret, ctx) : ""}${sync ? "RustTsGenerator" : "RustTsStream"}::${closable ? "closable" : sync ? "coroutine" : "new"}(move |${ctx.yielded ? YIELDER : "_"}| async move {`;
  if (completion) {
    out.line("}));");
    out.line(`generator.completion = Some(${slot});`);
    out.line("generator");
  } else out.line(exchange ? "}))" : "})");
  out.dedent();
  out.line("}");
  out.comments(fn.after);
  ctx.popScope();
  ctx.inAsync = false;
  ctx.yieldTy = undefined;
  return out.lines;
}

/** `yield value;` → hands the value to the loop, then waits for the loop to ask for the next one. */
export function emitYield(s: YieldStmt, ctx: Ctx): string {
  const item = ctx.yieldTy;
  if (!item) return fail("yield is only allowed in an async generator", s.pos, HINT);
  checkFieldValue(s.value, item, "the yielded value", ctx);
  ctx.yielded = true;
  const value = emitOwned(s.value, ctx, item);
  return `${YIELDER}.send(${ctx.resultMode ? "Ok(" + value + ")" : value}).await`;
}

/**
 * `for await (const x of stream)`: the line that takes the stream, and the loop header.
 * Undefined for the loops of stmt.ts; a plain for...of over a stream is refused.
 */
export function streamLoop(s: ForOfStmt, ctx: Ctx): { before: string; header: string; closes?: string } | undefined {
  const t = inferType(s.iterable, ctx);
  if (s.delegate && acceptsInput(t)) {
    if (isStream(t) && !ctx.inAsync) fail("yield* of an async generator requires an async generator", s.pos);
    const { before, input } = delegateInput(t, s.iterable, ctx);
    const child = ctx.freshName("__delegate");
    const borrow = ["Identifier", "MemberExpr", "IndexExpr"].includes(s.iterable.kind);
    const init = borrow ? "&mut " + emitExpr(s.iterable, ctx) : emitOwned(s.iterable, ctx);
    const binding = rustName(s.name);
    ctx.declare(s.name, { rustName: binding, ty: t.args[0]!, mutable: false });
    return {
      before: before + `let ${borrow ? "" : "mut "}${child} = ${init};`,
      header: `while let Some(${binding}) = ${generatorStep(child + ".send(" + input + ")" + (isStream(t) ? ".await" : ""), s, t, ctx)}`,
      ...(ctx.closing.used && { closes: child }),
    };
  }
  const sync = !s.await && !isStream(t) && fallibleGenerator(t, ctx);
  if (!s.await && !sync) {
    if (isStream(t)) fail("the values of an async generator arrive one by one", s.pos, "for await (const x of stream) { ... }");
    return undefined;
  }
  if (!sync && !ctx.inAsync) fail("for await requires an async function", s.pos, "async function main(): Promise<void> { ... }");
  if (!sync && !isStream(t)) fail("for await iterates the values of an async generator", s.iterable.pos, HINT);
  checkExchangeLoop(t, s.iterable);
  const item = t.args[0]!;
  const bindings = s.pattern ? patternTypes(s.pattern, item, ctx) : [];
  const stream = ctx.freshName("__stream", s.pattern ? bindings.map(([b]) => rustName(b.name)) : [rustName(s.name)]);
  const before = sync ? `let ${stream} = &mut ${emitExpr(s.iterable, ctx)};\nlet mut ${stream} = crate::RustTsLoop::new(${stream});`
    : `let mut ${stream} = ${emitOwned(s.iterable, ctx)};`;
  const body = s.body.kind === "Block" ? s.body : { kind: "Block" as const, body: [s.body], pos: s.pos };
  let next = generatorStep(`${stream}.next()${sync ? "" : ".await"}`, s, t, ctx);
  let binding: string;
  if (!s.pattern) {
    const rn = rustName(s.name);
    binding = !usesName(body, s.name) ? "_" : (ctx.mutated.has(s) ? "mut " : "") + rn;
    ctx.declare(s.name, { rustName: rn, ty: item, mutable: s.mutable });
  } else {
    // Each step owns its item. Move selected array elements out in index order.
    const pattern = s.pattern.kind === "ArrayPattern"
      ? { ...s.pattern, elems: s.pattern.elems.map(b => b && usesName(body, b.name) ? b : undefined) }
      : { ...s.pattern, props: s.pattern.props.filter(b => usesName(body, b.name)) };
    if (item.name === "Vec" || item.name === "serde_json::Value") {
      const selected = new Set(pattern.kind === "ArrayPattern" ? pattern.elems : pattern.props);
      const names = bindings.filter(([b]) => selected.has(b)).map(([b, ty]) => {
        const rn = rustName(b.name);
        ctx.declare(b.name, { rustName: rn, ty, mutable: s.mutable });
        return (s.mutable && ctx.mutated.has(b) ? "mut " : "") + rn;
      });
      binding = names.length ? `(${names.join(", ")},)` : "_";
      if (names.length && pattern.kind === "ArrayPattern") {
        let offset = 0;
        const reads = pattern.elems.flatMap((b, i) => {
          if (!b) return [];
          const skip = i - offset;
          offset = i + 1;
          return [`items.nth(${skip}).expect("missing array element ${i}")`];
        });
        next += `.map(|row| { let mut items = row.into_iter(); (${reads.join(", ")},) })`;
      } else if (names.length && pattern.kind === "ObjectPattern") {
        const reads = pattern.props.map(b => `row[${rustStringLiteral(b.key)}].clone()`);
        next += `.map(|row| (${reads.join(", ")},))`;
      }
    } else {
      const p = rustPattern(pattern, item, false, s.mutable, ctx);
      for (const [b, v] of p.bindings) ctx.declare(b.name, v);
      binding = p.code;
    }
  }
  return { before, header: `while let Some(${binding}) = ${next}`, ...(!sync && ctx.closing.used && { closes: stream }) };
}

/** The runtime module: the stream of an async generator. */
export function streamRuntime(rust: string): string | undefined {
  const sync = /\bRustTsGenerator\b/.test(rust) || usesExchangeCoroutine(rust);
  const exchange = exchangeRuntime(rust);
  const closes = usesClosing(rust);
  if (!closes && !/\bRustTs(?:Stream|AsyncExchange)\b|RustTsGenerator::coroutine/.test(rust)) return sync || exchange ? (sync ? generatorRuntime(false, rust) : "") + exchange : undefined;
  const code = `use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};

/**
 * The values of an async generator. Its body runs only when the next value is asked for,
 * and stops at each yield until the next request, as in JavaScript.
 */
pub struct RustTsStream<T> {
    slot: Arc<Mutex<Option<T>>>,
    body: Option<Pin<Box<dyn Future<Output = ()> + Send>>>,
}

/** \`yield\` in the body of an async generator. */
pub struct RustTsYield<T> {
    slot: Arc<Mutex<Option<T>>>,
}

#[allow(dead_code)]
impl<T: Send + 'static> RustTsStream<T> {
    pub fn new<F, B>(body: F) -> Self
    where
        F: FnOnce(RustTsYield<T>) -> B,
        B: Future<Output = ()> + Send + 'static,
    {
        let slot = Arc::new(Mutex::new(None));
        let body = body(RustTsYield { slot: slot.clone() });
        RustTsStream { slot, body: Some(Box::pin(body)) }
    }

    /** The next value, or None once the generator has returned. → \`for await\` */
    pub async fn next(&mut self) -> Option<T> {
        std::future::poll_fn(|cx| self.poll_next(cx)).await
    }

    fn poll_next(&mut self, cx: &mut Context<'_>) -> Poll<Option<T>> {
        let Some(body) = self.body.as_mut() else { return Poll::Ready(None) };
        let done = body.as_mut().poll(cx).is_ready();
        if done {
            self.body = None;
        }
        match self.slot.lock().unwrap().take() {
            Some(value) => Poll::Ready(Some(value)),
            None if done => Poll::Ready(None),
            // The body waits for something else (a timer, a query): it wakes this task itself.
            None => Poll::Pending,
        }
    }
}

impl<T> RustTsYield<T> {
    /** Gives the value to the loop and pauses the body until the loop asks for the next one. */
    pub fn send(&self, value: T) -> impl Future<Output = ()> {
        *self.slot.lock().unwrap() = Some(value);
        Handover { given: false }
    }
}

/** Pending once, so that the loop takes the value before the body goes on. */
struct Handover {
    given: bool,
}

impl Future for Handover {
    type Output = ();
    fn poll(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<()> {
        if self.given {
            Poll::Ready(())
        } else {
            self.given = true;
            Poll::Pending
        }
    }
}`;
  if (closes) return closingRuntime(code) + (sync ? closingGenerator(/\bRustTsLoop\b|\bRustTsClose\b/.test(rust)) : "") + exchange;
  return code + (sync ? generatorRuntime(true, rust) : "") + exchange;
}
