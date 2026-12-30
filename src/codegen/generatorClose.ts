// P8-4 follow-ups: the finally blocks of a generator that is left early.
//
//   function* rows(): Generator<int> { try { yield 1; yield 2; } finally { close(); } }
//   for (const r of rows()) break;            JavaScript resumes the generator, which returns from its yield
//
// → RustTsGenerator::closable(move |rust_ts_yield| async move { ... if rust_ts_yield.send(1).await { return; } ... })
//   for r in crate::RustTsLoop::new(&mut rows()) { break; }
//
// send() gives true when the loop closes the generator. Without such a block, nothing would run:
// the generator is dropped, and the code stays as it was.
import type { FnDecl, Program, Stmt, YieldStmt } from "../ast.js";
import { forEachExpr, type Ctx } from "./context.js";
import { RECEIVED } from "../sentValues.js";

export function hasInlineYield(body: Stmt[]): boolean {
  let found = false;
  forEachExpr(body, e => {
    if (e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === RECEIVED && e.args.length) found = true;
  });
  return found;
}

/** One per compilation, shared by its modules. */
export interface GeneratorClosing { used: boolean }

const children = (s: Stmt): Stmt[] => {
  switch (s.kind) {
    case "Block": return s.body;
    case "IfStmt": return s.else ? [s.then, s.else] : [s.then];
    case "LoopStmt": case "ForOfStmt": return [s.body];
    case "SwitchStmt": return s.cases.flatMap(c => c.body);
    case "TryStmt": return [s.block, s.handler, s.finalizer].flatMap(b => b ? [b] : []);
    default: return [];
  }
};

/** The yields of the statements; those of a finally block are never closed. */
function yields(s: Stmt): YieldStmt[] {
  if (s.kind === "YieldStmt") return [s];
  return (s.kind === "TryStmt" ? [s.block, s.handler].flatMap(b => b ? [b] : []) : children(s)).flatMap(yields);
}

const guarded = (s: Stmt): boolean => (s.kind === "TryStmt" && !!s.finalizer && (yields(s).length > 0 || hasInlineYield([s]))) || children(s).some(guarded);
/** `yield* other()`, or a loop that yields: closing it closes the other generator. */
const delegates = (s: Stmt): boolean => (s.kind === "ForOfStmt" && (yields(s).length > 0 || hasInlineYield([s]))) || children(s).some(delegates);

const generatorsOf = (program: Program): FnDecl[] => program.body.flatMap(s => s.kind === "FnDecl" && s.generator ? [s] : []);

/** While the declarations are collected. */
export function findClosable(program: Program, ctx: Ctx): void {
  if (generatorsOf(program).some(fn => guarded(fn.body))) ctx.closing.used = true;
}

/** The yields of this generator end it when the loop closes it. */
export function isClosable(fn: FnDecl, ctx: Ctx): boolean {
  if (!ctx.closing.used || !(guarded(fn.body) || delegates(fn.body))) return false;
  for (const s of yields(fn.body)) s.closes = true;
  return true;
}

/** Before a statement that leaves the loops over async generators: closes them, the innermost first. */
export function closeStreams(ctx: Ctx, beyondTry: boolean): string[] {
  return ctx.loops.filter(l => l.stream && (beyondTry || ctx.tryLabels.length <= l.tries)).map(l => `${l.stream}.close().await;`).reverse();
}

export const usesClosing = (rust: string): boolean => /::closable\(/.test(rust);

/** The stream runtime of a program with such generators. */
export function closingRuntime(code: string): string {
  const change = (from: string, to: string): void => {
    if (!code.includes(from)) throw new Error("the runtime of generators changed: " + from);
    code = code.replace(from, () => to);
  };
  change("use std::sync::{Arc, Mutex};", "use std::sync::atomic::{AtomicBool, Ordering};\nuse std::sync::{Arc, Mutex};");
  change("    body: Option<Pin<Box<dyn Future<Output = ()> + Send>>>,\n", "    body: Option<Pin<Box<dyn Future<Output = ()> + Send>>>,\n    started: bool,\n    closing: Arc<AtomicBool>,\n    closable: bool,\n");
  change("    slot: Arc<Mutex<Option<T>>>,\n}\n\n#[allow(dead_code)]", "    slot: Arc<Mutex<Option<T>>>,\n    closing: Arc<AtomicBool>,\n}\n\n#[allow(dead_code)]");
  change(`        let body = body(RustTsYield { slot: slot.clone() });
        RustTsStream { slot, body: Some(Box::pin(body)) }
    }`, `        let closing = Arc::new(AtomicBool::new(false));
        let body = body(RustTsYield { slot: slot.clone(), closing: closing.clone() });
        RustTsStream { slot, body: Some(Box::pin(body)), started: false, closing, closable: false }
    }

    /** A generator whose finally blocks run when the loop leaves it early. */
    pub fn closable<F, B>(body: F) -> Self
    where
        F: FnOnce(RustTsYield<T>) -> B,
        B: Future<Output = ()> + Send + 'static,
    {
        let mut stream = Self::new(body);
        stream.closable = true;
        stream
    }

    /** Ends the generator: its current yield returns, through its finally blocks. */
    pub async fn close(&mut self) {
        if self.request_close() {
            self.next().await;
        }
        self.body = None;
    }

    /** False when there is nothing to run. */
    fn request_close(&mut self) -> bool {
        let runs = self.closable && self.started && self.body.is_some();
        self.closing.store(runs, Ordering::Relaxed);
        runs
    }`);
  change("        let done = body.as_mut().poll(cx).is_ready();", "        self.started = true;\n        let done = body.as_mut().poll(cx).is_ready();");
  change("pub fn send(&self, value: T) -> impl Future<Output = ()> {", "pub fn send(&self, value: T) -> impl Future<Output = bool> {");
  change("Handover { given: false }", "Handover { given: false, closing: self.closing.clone() }");
  change("    given: bool,\n", "    given: bool,\n    closing: Arc<AtomicBool>,\n");
  change("    type Output = ();\n    fn poll(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<()> {", "    /** The loop closes the generator. */\n    type Output = bool;\n    fn poll(mut self: Pin<&mut Self>, _: &mut Context<'_>) -> Poll<bool> {");
  change("            Poll::Ready(())\n", "            Poll::Ready(self.closing.swap(false, Ordering::Relaxed))\n");
  return code;
}

/** RustTsGenerator over a stream that can be closed; the other generators are plain iterators. */
export const closingGenerator = (closes: boolean): string => `
pub struct RustTsGenerator<T>(pub Box<dyn RustTsSteps<T> + Send>);

/** The steps of a generator. Only a generator with finally blocks has something to do at the end. */
#[allow(dead_code)]
pub trait RustTsSteps<T> {
    fn step(&mut self) -> Option<T>;
    fn finish(&mut self) {}
}

impl<T, I: Iterator<Item = T>> RustTsSteps<T> for I {
    fn step(&mut self) -> Option<T> { self.next() }
}

impl<T: Send + 'static> RustTsSteps<T> for RustTsStream<T> {
    fn step(&mut self) -> Option<T> {
        // Only yield can suspend a synchronous generator.
        match self.poll_next(&mut Context::from_waker(std::task::Waker::noop())) {
            Poll::Ready(value) => value,
            Poll::Pending => unreachable!("unexpected asynchronous suspension"),
        }
    }
    fn finish(&mut self) {
        if self.request_close() {
            self.step();
        }
    }
}

impl<T> Iterator for RustTsGenerator<T> {
    type Item = T;
    fn next(&mut self) -> Option<T> { self.0.step() }
}
${closes ? `
impl<T: 'static> crate::rust_ts::iteration::RustTsClose for RustTsGenerator<T> {
    /** Left early, a generator runs its finally blocks, then gives no other value. */
    fn close(&mut self) {
        self.0.finish();
        self.0 = Box::new(std::iter::empty());
    }
}
` : ""}
#[allow(dead_code)]
impl<T: Send + 'static> RustTsGenerator<T> {
    pub fn coroutine<F, B>(body: F) -> Self
    where F: FnOnce(RustTsYield<T>) -> B, B: Future<Output = ()> + Send + 'static {
        Self(Box::new(RustTsStream::new(body)))
    }

    pub fn closable<F, B>(body: F) -> Self
    where F: FnOnce(RustTsYield<T>) -> B, B: Future<Output = ()> + Send + 'static {
        Self(Box::new(RustTsStream::closable(body)))
    }
}
`;
