// P8-4 follow-ups: the value of a yield.
//
//   function* average(): Generator<double, void, double> { ... const x = yield mean; ... }
//   const it = average();  it.next();  it.next(4).value
//
// → fn average() -> RustTsExchange<f64, f64> {
//       RustTsExchange::new(move |rust_ts_sent: RustTsSent<f64>| RustTsGenerator::coroutine(move |rust_ts_yield| async move {
//           ... rust_ts_yield.send(mean).await; let x = rust_ts_sent.received(); ...
//       }))
//   }
// The machine stores scalar state and can consume owned inputs within one step.
//   it.send(None);  it.send(Some(4.0))
//
// next() without a value leaves undefined in JavaScript. It is None when the type is `N | undefined`;
// otherwise the program stops where the generator reads the missing value.
import type { CallExpr, Expr, FnDecl, MemberExpr, Program } from "../ast.js";
import { usesClosing } from "./generatorClose.js";
import { RECEIVED } from "../sentValues.js";
import { iteratorValues } from "../iteratorResults.js";
import { fallibleGenerator, generatorStep } from "./errors.js";
import { fail, forEachExpr, type Ctx, type FnSig } from "./context.js";
import { ATOM, checkFieldValue, emitOwned, inferType, wrap } from "./expr.js";
import { ASYNC_EXCHANGE, STREAM } from "./streamTypes.js";
import { isKnown, renderType, ty, type Ty } from "./types.js";

export const EXCHANGE = "RustTsExchange";
const SENT = "rust_ts_sent";
const MISSING = "next() was called without the value that yield gives back";
const HINT = "function* name(): Generator<T, void, N> { const x = yield value; ... }";

const received = new WeakMap<Expr, Ty>();

export const isExchange = (t: Ty): boolean => t.name === EXCHANGE;
export const acceptsInput = (t: Ty) => isExchange(t) || t.name === ASYNC_EXCHANGE;
/** What a yield gives back: N, or N | undefined. */
const sentType = (t: Ty): Ty => t.sentOptional ? ty("Option", t.args[1]!) : t.args[1]!;

export const isReceived = (e: Expr): boolean => e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === RECEIVED;
const reads = (fn: FnDecl): Expr[] => {
  const found: Expr[] = [];
  forEachExpr(fn.body, e => { if (isReceived(e)) found.push(e); });
  return found;
};

/** After the signatures: the type of each value that a yield gives back. */
export function typeReceived(program: Program, ctx: Ctx): void {
  for (const fn of program.body) {
    if (fn.kind !== "FnDecl" || !fn.generator) continue;
    const ret = ctx.fns.get(fn.name)?.ret;
    for (const e of reads(fn)) {
      if (ret?.name === STREAM) fail("this yield gives a value back: declare AsyncGenerator<T, void, N>", e.pos, "async function* name(): AsyncGenerator<T, void, N> { const x = yield value; }");
      if (!ret || !acceptsInput(ret)) return fail("this yield gives a value back: the generator must declare its type", e.pos, HINT);
      received.set(e, sentType(ret));
    }
  }
}

export const receivedType = (e: Expr): Ty | undefined => received.get(e);

export function emitReceived(e: Expr): string | undefined {
  const t = received.get(e);
  return t && `${SENT}.${t.name === "Option" ? "optional" : "received"}()`;
}

/** The code around the coroutine: `RustTsExchange::new(move |rust_ts_sent: RustTsSent<f64>| ...)`. */
export const exchangeHead = (fn: FnDecl, t: Ty, ctx: Ctx): string =>
  `${t.name}::new(move |${ctx.forwardsInput || reads(fn).length ? SENT : "_"}: RustTsSent<${renderType(t.args[1]!, ctx.uses)}>| `;

/** `it.next(x)`: x moves into the generator. */
export function exchangeSig(c: MemberExpr, t: Ty): FnSig | undefined {
  if (t.name === STREAM && c.property === "next")
    return { async: true, params: [], ret: ty("Option", t.args[0]!) };
  if (!acceptsInput(t) || c.property !== "next") return undefined;
  const [item, input, result] = t.args;
  const value = result && renderType(item!) !== renderType(result) ? ty("RustTsOutput", item!, result) : item!;
  return { async: t.name === ASYNC_EXCHANGE, params: [{ name: "value", ty: input!, mode: "owned" }],
    ret: result ? ty("RustTsOutcome", value) : ty("Option", value) };
}

/** `it.next()` → `it.send(None)`; `it.next(x)` → `it.send(Some(x))`. */
export function emitExchange(e: CallExpr, c: MemberExpr, t: Ty, ctx: Ctx): string | undefined {
  if (t.name === STREAM && c.property === "next") {
    if (e.args.length) fail("declare AsyncGenerator<T, void, N> to send a value to next()", e.pos);
    return generatorStep(`${wrap(c.object, ctx, ATOM)}.next().await`, e, t, ctx);
  }
  if (!acceptsInput(t) || c.property !== "next") return undefined;
  const [value] = e.args;
  if (e.args.length > 1 || value?.kind === "SpreadExpr") return fail("next() takes one value", e.pos);
  const wanted = ty("Option", t.args[1]!);
  if (value && isKnown(wanted)) checkFieldValue(value, inferType(value, ctx).name === "Option" && t.sentOptional ? wanted : t.args[1]!, "the value of next()", ctx);
  const result = t.args[2];
  const mixed = result && renderType(t.args[0]!) !== renderType(result);
  const fallible = fallibleGenerator(t, ctx);
  const args = !result ? "" : fallible
    ? mixed ? ", |x| x.map(RustTsOutput::Yielded), |x| Ok(RustTsOutput::Returned(x))" : ", |x| x, Ok"
    : mixed ? ", RustTsOutput::Yielded, RustTsOutput::Returned" : ", |x| x, |x| x";
  const call = `${wrap(c.object, ctx, ATOM)}.${result ? "advance" : "send"}(${value ? emitOwned(value, ctx, wanted) : "None"}${args})${t.name === ASYNC_EXCHANGE ? ".await" : ""}`;
  if (!result) return generatorStep(call, e, t, ctx);
  const outcome = fallible ? `{ let step = ${call}; RustTsOutcome { value: ${generatorStep("step.value", e, t, ctx)}, done: step.done } }` : call;
  return outcome + (iteratorValues.has(e) ? ".value" : "");
}

/** A loop calls next() without a value. */
export function checkExchangeLoop(t: Ty, e: Expr): void {
  if (acceptsInput(t) && !t.sentOptional)
    fail("a loop gives no value to the generator, which reads the result of its yield", e.pos, "call next(value) by hand, or declare Generator<T, void, N | undefined>");
}

/** Start the delegate without input, then pass on each resumption, including None. */
export function delegateInput(t: Ty, e: Expr, ctx: Ctx): { before: string; input: string } {
  const outer = ctx.fns.get(ctx.currentFn)?.ret;
  if (!outer || !acceptsInput(outer)) {
    checkExchangeLoop(t, e);
    return { before: "", input: "None" };
  }
  if (renderType(outer.args[1]!) !== renderType(t.args[1]!) || (outer.sentOptional && !t.sentOptional))
    fail("yield* requires compatible next() input types", e.pos, "match the third generator type argument");
  ctx.forwardsInput = true;
  const first = ctx.freshName("__first");
  return { before: `let mut ${first} = true;\n`, input: `if std::mem::take(&mut ${first}) { None } else { ${SENT}.optional() }` };
}

/** The state machine of a generator on numbers and booleans (generators.ts): no coroutine, no lock. */
export function machineHead(fn: FnDecl, ret: Ty, ctx: Ctx): { impl: string; step: string; given?: string } {
  const [item, sent] = ret.args.map(a => renderType(a, ctx.uses));
  const used = reads(fn).length > 0;
  return {
    impl: `impl RustTsSteppable<${item}, ${sent}> for GeneratorState {`,
    step: `fn step(&mut self, ${used ? "value" : "_"}: Option<${sent}>) -> Option<${item}> {`,
    ...(used && { given: `let mut ${SENT} = RustTsGiven(value);` }),
  };
}

const COROUTINE = /\bRustTsExchange::new\b/;

/** The generators of the program are iterators or coroutines, not only the machines above. */
export const usesExchangeCoroutine = (rust: string): boolean => COROUTINE.test(rust);

export function exchangeRuntime(rust: string): string {
  const asyncInput = /\bRustTsAsyncExchange\b/.test(rust);
  const syncInput = /\bRustTsExchange\b/.test(rust);
  if (!asyncInput && !syncInput) return "";
  const closes = /\bRustTsLoop\b|\bRustTsClose\b/.test(rust);
  const manual = /\.advance\(/.test(rust);
  const advance = (async: boolean) => !manual ? "" : `
    pub ${async ? "async " : ""}fn advance<V>(&mut self, input: Option<N>, yielded: fn(T) -> V, returned: fn(R) -> V) -> RustTsOutcome<V> {
        let next = self.send(input)${async ? ".await" : ""};
        let done = next.is_none();
        let value = next.map(yielded).or_else(|| self.completion.as_ref()?.lock().unwrap().take().map(returned));
        RustTsOutcome { value, done }
    }`;
  return (manual ? `
#[allow(dead_code)]
#[derive(Clone)]
pub struct RustTsOutcome<V> { pub value: Option<V>, pub done: bool }
` : "") + (/\bRustTsOutput\b/.test(rust) ? `
#[derive(Clone, Debug)]
pub enum RustTsOutput<T, R> { Yielded(T), Returned(R) }
impl<T: std::fmt::Display, R: std::fmt::Display> std::fmt::Display for RustTsOutput<T, R> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self { Self::Yielded(v) => v.fmt(f), Self::Returned(v) => v.fmt(f) }
    }
}
` : "") + (syncInput ? `
/** A generator that receives a value at each step: \`const x = yield v\` reads what next(x) gives. */
pub struct RustTsExchange<T, N, R = ()> {
    pub completion: Option<std::sync::Arc<std::sync::Mutex<Option<R>>>>,
    steps: Option<Box<dyn RustTsSteppable<T, N> + Send>>,
}

pub trait RustTsSteppable<T, N> {
    fn step(&mut self, value: Option<N>) -> Option<T>;
    fn end(&mut self) {}
}

#[allow(dead_code)]
impl<T, N, R> RustTsExchange<T, N, R> {
${advance(false)}
    pub fn machine<S: RustTsSteppable<T, N> + Send + 'static>(steps: S) -> Self {
        RustTsExchange { steps: Some(Box::new(steps)), completion: None }
    }

    /** \`it.next(value)\` */
    pub fn send(&mut self, value: Option<N>) -> Option<T> {
        if let Some(slot) = &self.completion { slot.lock().unwrap().take(); }
        self.steps.as_mut()?.step(value)
    }

    /** \`it.return()\`, or a loop that stops early. */
    pub fn finish(&mut self) {
        if let Some(mut steps) = self.steps.take() {
            steps.end();
        }
    }
    /** A delegated iterator may be closed from an async generator body. */
    pub async fn close(&mut self) { self.finish(); }
}

/** The value of one next(), in a state machine. */
pub struct RustTsGiven<N>(pub Option<N>);

#[allow(dead_code)]
impl<N> RustTsGiven<N> {
    pub fn received(&mut self) -> N {
        self.0.take().expect("${MISSING}")
    }

    pub fn optional(&mut self) -> Option<N> {
        self.0.take()
    }
}

impl<T, N, R> Iterator for RustTsExchange<T, N, R> {
    type Item = T;
    fn next(&mut self) -> Option<T> { self.send(None) }
}
` : "") + (syncInput && closes ? `
impl<T, N, R> crate::rust_ts::iteration::RustTsClose for RustTsExchange<T, N, R> {
    fn close(&mut self) { self.finish(); }
}
` : "") + (COROUTINE.test(rust) ? `
/** A coroutine, and the place where next() leaves the value. */
struct Conversation<T, N> {
    generator: RustTsGenerator<T>,
    sent: Arc<Mutex<Option<N>>>,
}

impl<T: 'static, N> RustTsSteppable<T, N> for Conversation<T, N> {
    fn step(&mut self, value: Option<N>) -> Option<T> {
        *self.sent.lock().unwrap() = value;
        self.generator.next()
    }${closes ? `
    fn end(&mut self) { crate::rust_ts::iteration::RustTsClose::close(&mut self.generator); }` : ""}
}

impl<T: 'static, N: Send + 'static, R> RustTsExchange<T, N, R> {
    pub fn new<F: FnOnce(RustTsSent<N>) -> RustTsGenerator<T>>(body: F) -> Self {
        let sent = Arc::new(Mutex::new(None));
        Self::machine(Conversation { generator: body(RustTsSent(sent.clone())), sent })
    }
}

` : "") + (asyncInput ? `
pub struct RustTsAsyncExchange<T, N, R = ()> {
    pub completion: Option<Arc<Mutex<Option<R>>>>,
    stream: RustTsStream<T>,
    sent: Arc<Mutex<Option<N>>>,
}

#[allow(dead_code)]
impl<T: Send + 'static, N: Send + 'static, R> RustTsAsyncExchange<T, N, R> {
${advance(true)}
    pub fn new<F: FnOnce(RustTsSent<N>) -> RustTsStream<T>>(body: F) -> Self {
        let sent = Arc::new(Mutex::new(None));
        Self { stream: body(RustTsSent(sent.clone())), sent, completion: None }
    }

    pub async fn send(&mut self, value: Option<N>) -> Option<T> {
        if let Some(slot) = &self.completion { slot.lock().unwrap().take(); }
        *self.sent.lock().unwrap() = value;
        let result = self.stream.next().await;
        // Discard ignored inputs, including the first call and calls after completion.
        self.sent.lock().unwrap().take();
        result
    }

    pub async fn next(&mut self) -> Option<T> {
        self.send(None).await
    }
${usesClosing(rust) ? "    pub async fn close(&mut self) { self.stream.close().await }" : ""}
}
` : "") + (asyncInput || COROUTINE.test(rust) ? `
/** What the last next() gave. */
pub struct RustTsSent<N>(Arc<Mutex<Option<N>>>);

#[allow(dead_code)]
impl<N> RustTsSent<N> {
    pub fn received(&self) -> N {
        self.optional().expect("${MISSING}")
    }

    pub fn optional(&self) -> Option<N> {
        self.0.lock().unwrap().take()
    }
}
` : "");
}
