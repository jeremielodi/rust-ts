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
import { checkFieldValue, emitOwned, inferType, usesName } from "./expr.js";
import { declareParam, emitBody, Out } from "./stmt.js";
import { closingGenerator, closingRuntime, isClosable, usesClosing } from "./generatorClose.js";
import { leavesEarly } from "./iterables.js";
import { emitMachine, generatorRuntime } from "./generators.js";
import { beginBounds, boundSet, genericList } from "./generics.js";
import { checkGeneratorReceiver } from "./iterables.js";
import { STREAM } from "./streamTypes.js";
import { UNIT, isCopy, renderType } from "./types.js";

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
  if (fn.name === "main") fail("`main` cannot be a generator", fn.pos);
  const sig = ctx.fns.get(fn.name) ?? { params: [], ret: UNIT };
  if (ctx.errors.results.has(sig))
    fail(`the errors of the ${sig.ret.name === STREAM ? "async " : ""}generator \`${fn.name}\` reach a try/catch`, fn.pos, "catch them inside the generator");
  checkGeneratorReceiver(fn, ctx);
  const out = new Out();
  out.comments(comments, { doc: true });
  const vis = fn.exported ? "pub " : "";
  ctx.currentRet = UNIT;
  ctx.currentFn = fn.name;
  const sync = sig.ret.name === "RustTsGenerator";
  ctx.inAsync = !sync;
  ctx.yieldTy = sig.ret.args[0];
  ctx.yielded = false;
  ctx.pushScope();
  const params = fn.params.map((p, i) => declareParam(p.name, sig.params[i]!, ctx));
  const header = out.lines.length;
  out.line(`${vis}fn ${rustName(fn.name)}(${params.join(", ")}) -> ${renderType(sig.ret, ctx.uses)} {`);
  out.indent();
  if (fn.typeParams?.length) {
    // The body is a boxed future: it owns its values and may move to another thread.
    beginBounds(sig, fn.typeParams, ctx);
    for (const p of fn.typeParams) for (const bound of ["Send", "Sync", "'static"]) boundSet(sig, p.name, ctx).add(bound);
    ctx.genericHeaders.push(() => {
      out.lines[header] = out.lines[header]!.replace(/(fn (?:r#)?\w+)\(/, `$1${genericList(fn.typeParams, true, ctx.inferredBounds.get(sig))}(`);
    });
  }
  const closable = isClosable(fn, ctx);
  if (sync && !closable && !fn.typeParams?.length && emitMachine(fn, sig, ctx, out)) {
    out.lines[header] = out.lines[header]!.replace(/\bmut /g, "");
    out.dedent();
    out.line("}");
    out.comments(fn.after);
    ctx.popScope();
    ctx.yieldTy = undefined;
    return out.lines;
  }
  const start = out.lines.length;
  out.line();
  emitBody(fn.body, UNIT, fn.name, fn.pos, out, ctx, sig.params);
  // A generator that never yields gives no value: its closure ignores the yielder.
  out.lines[start] = `    ${sync ? "RustTsGenerator" : "RustTsStream"}::${closable ? "closable" : sync ? "coroutine" : "new"}(move |${ctx.yielded ? YIELDER : "_"}| async move {`;
  out.line("})");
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
  return `${YIELDER}.send(${emitOwned(s.value, ctx, item)}).await`;
}

/**
 * `for await (const x of stream)`: the line that takes the stream, and the loop header.
 * Undefined for the loops of stmt.ts; a plain for...of over a stream is refused.
 */
export function streamLoop(s: ForOfStmt, ctx: Ctx): { before: string; header: string; closes?: string } | undefined {
  const t = inferType(s.iterable, ctx);
  if (!s.await) {
    if (t.name === STREAM) fail("the values of an async generator arrive one by one", s.pos, "for await (const x of stream) { ... }");
    return undefined;
  }
  if (!ctx.inAsync) fail("for await requires an async function", s.pos, "async function main(): Promise<void> { ... }");
  if (t.name !== STREAM) fail("for await iterates the values of an async generator", s.iterable.pos, HINT);
  if (s.pattern) fail("a pattern in for await is not supported yet", s.pos, "for await (const x of stream) { const [a, b] = x; ... }");
  const item = t.args[0]!;
  const stream = ctx.freshName("__stream");
  const before = `let mut ${stream} = ${emitOwned(s.iterable, ctx)};`;
  const rn = rustName(s.name);
  const body = s.body.kind === "Block" ? s.body : { kind: "Block" as const, body: [s.body], pos: s.pos };
  const binding = !usesName(body, s.name) ? "_" : (ctx.mutated.has(s) ? "mut " : "") + rn;
  ctx.declare(s.name, { rustName: rn, ty: item, mutable: s.mutable });
  return { before, header: `while let Some(${binding}) = ${stream}.next().await`, ...(ctx.closing.used && leavesEarly(s.body) && { closes: stream }) };
}

/** The runtime module: the stream of an async generator. */
export function streamRuntime(rust: string): string | undefined {
  const sync = /\bRustTsGenerator\b/.test(rust);
  const closes = usesClosing(rust);
  if (!closes && !/\bRustTsStream\b|RustTsGenerator::coroutine/.test(rust)) return sync ? generatorRuntime(false, rust) : undefined;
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
  if (closes) return closingRuntime(code) + (sync ? closingGenerator(/\bRustTsLoop\b|\bRustTsClose\b/.test(rust)) : "");
  return code + (sync ? generatorRuntime(true, rust) : "");
}
