// setTimeout and setInterval with callbacks, clearTimeout / clearInterval, unref.
// Each timer is a Tokio task that can be aborted; its handle is a number (Copy) that the
// runtime (rust_ts/timers.rs) finds again. As in Node.js, the program ends when no timer
// is left: `main` waits for the timers that are not unref'd, and setInterval runs until
// it is cleared. The callbacks of setInterval(async () => ...) overlap when a run lasts
// longer than the interval, as in Node.js.
//   setTimeout(() => console.log("late"), 50)
//     → crate::RustTsTimer::new().timeout(std::time::Duration::from_millis(50), move |_| { println!("late"); })
//   const timer = setInterval(() => { ... clearInterval(timer); }, 10)
//     → let timer = crate::RustTsTimer::new().interval(..., move |timer| { ... timer.clear(); });
// A callback receives copies of the variables it reads: constants and variables never
// modified, or a variable that only the callback uses from then on (a counter). Any other
// variable would be seen by Node.js with its later value: it is refused.
import type { ArrowExpr, CallExpr, Expr, LetDecl, Stmt } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx, type FnSig, type VarInfo } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { moduleConstants } from "./moduleConstants.js";
import { delayCode } from "./promises.js";
import { TIMER, UNIT, isCopy, isString } from "./types.js";

const SETTERS = new Set(["setTimeout", "setInterval"]);
const CLEARERS = new Set(["clearTimeout", "clearInterval"]);

/** setTimeout(...) / setInterval(...) / clearTimeout(...) / clearInterval(...), unless the program declares its own. */
function timerFunction(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  if (c.kind !== "Identifier" || (!SETTERS.has(c.name) && !CLEARERS.has(c.name))) return undefined;
  return ctx.lookup(c.name) || ctx.fns.has(c.name) ? undefined : c.name;
}

/** `timer.unref()` / `timer.ref()` on a timer handle. */
function handleMethod(e: CallExpr, ctx: Ctx): string | undefined {
  const c = e.callee;
  return c.kind === "MemberExpr" && (c.property === "unref" || c.property === "ref") && inferType(c.object, ctx).name === TIMER.name
    ? c.property : undefined;
}

/** The program schedules timers: `main` then waits for them in a Tokio runtime. */
export function usesTimers(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const n = node as { kind?: string; callee?: { kind?: string; name?: string } };
  if (n.kind === "CallExpr" && n.callee?.kind === "Identifier" && SETTERS.has(n.callee.name ?? "")) return true;
  return Object.values(node).some(usesTimers);
}

export function timerSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const name = timerFunction(e, ctx);
  if (name) return { params: [], ret: SETTERS.has(name) ? TIMER : UNIT };
  return handleMethod(e, ctx) ? { params: [], ret: TIMER } : undefined;
}

/** The variable that receives the timer (`const timer = setInterval(...)`): its callback may clear it. */
let receiving: string | undefined;

/** Emits the value of a declaration; a timer's callback can name the variable that holds it. */
export function withTimerName<T>(s: LetDecl, emit: () => T): T {
  const init = s.init;
  const named = init?.kind === "CallExpr" && init.callee.kind === "Identifier" && SETTERS.has(init.callee.name);
  const outer = receiving;
  receiving = named ? s.name : undefined;
  try {
    return emit();
  } finally {
    receiving = outer;
  }
}

export function emitTimerCall(e: CallExpr, ctx: Ctx): string | undefined {
  const method = handleMethod(e, ctx);
  if (method) {
    if (e.args.length) fail(`${method}() takes no arguments`, e.pos);
    return `${emitExpr((e.callee as Expr & { kind: "MemberExpr" }).object, ctx)}.${method === "ref" ? "keep" : "unref"}()`;
  }
  const name = timerFunction(e, ctx);
  if (!name) return undefined;
  if (CLEARERS.has(name)) {
    const [timer] = e.args;
    if (!timer || e.args.length !== 1) fail(`${name} expects one timer`, e.pos);
    const t = inferType(timer, ctx);
    if (t.name === "Option" && t.args[0]?.name === TIMER.name) return `crate::rust_ts_clear_timer(${emitExpr(timer, ctx)})`;
    if (t.name !== TIMER.name) fail(`${name} expects the value of setTimeout or setInterval`, timer.pos);
    return `${emitExpr(timer, ctx)}.clear()`;
  }
  const handle = receiving;
  receiving = undefined;
  return emitSetter(e, name, handle, ctx);
}

function readsName(arrow: ArrowExpr, name: string): boolean {
  let found = false;
  forEachExpr([{ kind: "ExprStmt", expr: arrow, pos: arrow.pos }], e => { if (e.kind === "Identifier" && e.name === name) found = true; });
  return found;
}

/**
 * `const poll = setInterval(() => { ... clearInterval(poll); }, ms)` where only the callback
 * reads `poll`: the variable of the program is `_poll` (the callback receives the timer).
 */
export function timerVariable(s: LetDecl, ctx: Ctx): string | undefined {
  const init = s.init;
  if (init?.kind !== "CallExpr" || init.callee.kind !== "Identifier" || !SETTERS.has(init.callee.name) || ctx.lookup(init.callee.name)) return undefined;
  let used = false;
  forEachExpr(ctx.following.get(s) ?? [], e => { if (e.kind === "Identifier" && e.name === s.name) used = true; });
  return used ? undefined : "_" + rustName(s.name);
}

/** The local variables a callback reads from outside, with their information. */
export function captures(arrow: ArrowExpr, ctx: Ctx, handle: string | undefined, functions = false): [string, VarInfo][] {
  const inner = new Set<string>(arrow.params.map(p => p.name));
  const body: Stmt[] = arrow.body.kind === "Block" ? arrow.body.body : [{ kind: "ExprStmt", expr: arrow.body, pos: arrow.body.pos }];
  forEachStmt(body, s => { if (s.kind === "LetDecl") inner.add(s.name); });
  forEachExpr(body, e => { if (e.kind === "ArrowExpr") e.params.forEach(p => inner.add(p.name)); });
  const names = new Set<string>();
  forEachExpr(body, e => { if (e.kind === "Identifier" && !inner.has(e.name) && e.name !== handle) names.add(e.name); });
  return [...names].flatMap((name): [string, VarInfo][] => {
    const v = ctx.lookup(name);
    return v && (functions || v.ty.name !== "Fn") ? [[name, v]] : [];
  });
}

function forEachStmt(stmts: Stmt[], visit: (s: Stmt) => void): void {
  for (const s of stmts) {
    visit(s);
    for (const value of Object.values(s)) {
      if (value && typeof value === "object" && (value as { kind?: string }).kind === "Block") forEachStmt((value as { body: Stmt[] }).body, visit);
    }
  }
}

/**
 * A variable modified by the program and read by a callback: allowed when only the
 * callback uses it from then on (it moves into the callback), refused otherwise.
 */
function checkModified(name: string, v: VarInfo, arrow: ArrowExpr, ctx: Ctx): void {
  const refuse = (): never => fail(`\`${name}\` is modified, and the callback of the timer would only see a copy of it`, arrow.pos,
    "read it into a const before the timer, or keep the state inside the callback");
  const decl = v.decl as LetDecl | undefined;
  const after = decl && decl.kind === "LetDecl" ? ctx.following.get(decl) : undefined;
  if (!after) return refuse();
  const own = new Set<Expr>();
  forEachExpr([{ kind: "ExprStmt", expr: arrow, pos: arrow.pos }], e => own.add(e));
  const elsewhere = new Set<Expr>();
  forEachExpr(after, e => { if (e.kind === "ArrowExpr" && e !== arrow) forEachExpr([{ kind: "ExprStmt", expr: e, pos: e.pos }], x => elsewhere.add(x)); });
  forEachExpr(after, e => {
    if (e.kind !== "Identifier" || e.name !== name || own.has(e)) return;
    if (e.pos > arrow.pos || elsewhere.has(e)) refuse();
  });
  // In a loop, each turn would schedule a callback with its own copy.
  for (const s of after) forEachStmt([s], loop => {
    if (loop.kind !== "LoopStmt" && loop.kind !== "ForOfStmt") return;
    let inside = false;
    forEachExpr([loop], e => { if (e === arrow) inside = true; });
    if (inside) refuse();
  });
}

/** The callback: an arrow (sync or async) or a function without parameters. */
function callback(arg: Expr, ctx: Ctx): { arrow?: ArrowExpr; call?: string; async: boolean } {
  if (arg.kind === "ArrowExpr") {
    if (arg.params.length) fail("the callback of a timer takes no parameters", arg.pos);
    return { arrow: arg, async: !!arg.async };
  }
  if (arg.kind === "Identifier" && ctx.fns.has(arg.name) && !ctx.lookup(arg.name)) {
    const sig = ctx.fns.get(arg.name)!;
    if (sig.params.length) fail(`\`${arg.name}\` takes parameters: call it from an arrow`, arg.pos, `setTimeout(() => ${arg.name}(...), ms)`);
    return { call: `${ctx.functionPath(arg.name)}()`, async: !!sig.async };
  }
  return fail("the callback of a timer is an arrow function or the name of a function", arg.pos, "setTimeout(() => { ... }, ms)");
}

function emitSetter(e: CallExpr, name: string, handle: string | undefined, ctx: Ctx): string {
  const [arg, delay, ...extra] = e.args;
  if (!arg) fail(`${name} expects a callback`, e.pos);
  if (extra.length) fail(`the arguments after the delay of ${name} are not supported yet`, extra[0]!.pos, "pass them from an arrow: setTimeout(() => f(a, b), ms)");
  ctx.features.add("rt");
  ctx.features.add("time");
  ctx.features.add("timers");
  const duration = delay ? delayCode(delay, ctx, 1) : "std::time::Duration::from_millis(1)";
  const cb = callback(arg, ctx);
  const interval = name === "setInterval";
  const method = (interval ? "interval" : "timeout") + (cb.async ? "_async" : "");
  const reads = handle !== undefined && arg.kind === "ArrowExpr" && readsName(arg, handle);
  const param = reads ? rustName(handle) : "_";
  // As a statement, the block that copies the variables ends with the call.
  const end = ctx.discarded === e ? ";" : "";
  if (cb.call) {
    const body = cb.async ? `${cb.call}` : `{ ${cb.call}; }`;
    return `crate::RustTsTimer::new().${method}(${duration}, move |${param}| ${body})`;
  }
  const arrow = cb.arrow!;
  // The variables read from outside: a copy each, or the variable itself when only the callback uses it.
  const lets: string[] = [];
  const perRun: string[] = [];
  ctx.pushScope();
  try {
    for (const [captured, v] of captures(arrow, ctx, handle)) {
      const modified = !!v.decl && ctx.mutated.has(v.decl);
      if (modified) checkModified(captured, v, arrow, ctx);
      // The runs of an async setInterval overlap: each one would modify its own copy.
      if (modified && interval && cb.async)
        fail(`\`${captured}\` is modified by an async callback of setInterval, whose runs overlap`, arrow.pos,
          "modify it in a sync callback, or stop the timer from another one: setTimeout(() => clearInterval(timer), ms)");
      const owned = isString(v.ty) && (v.mode === "ref" || v.mode === "mut") ? `${v.rustName}.to_string()` : `${v.rustName}.clone()`;
      // A module constant is read through a 'static reference: the callback copies the reference.
      const constant = !v.decl && !!moduleConstants(ctx).get(captured) && !moduleConstants(ctx).get(captured)!.shared;
      if (!modified && !isCopy(v.ty) && !constant) {
        lets.push(`let ${v.rustName} = ${owned};`);
        // An async run of setInterval gets its own copy: the runs may overlap.
        if (interval && cb.async) perRun.push(`let ${v.rustName} = ${v.rustName}.clone();`);
      }
      ctx.declare(captured, { rustName: v.rustName, ty: v.ty, mutable: modified, ...(v.decl && { decl: v.decl }) });
    }
    if (handle) ctx.declare(handle, { rustName: rustName(handle), ty: TIMER, mutable: false });
    const outer = ctx.inAsync;
    ctx.inAsync = cb.async;
    let body: string;
    try {
      const block = arrow.body.kind === "Block" ? arrow.body : { kind: "Block" as const, body: [{ kind: "ExprStmt" as const, expr: arrow.body, pos: arrow.body.pos }], pos: arrow.body.pos };
      body = ctx.emitArmBlock!(block, UNIT, false, { label: false }).join("\n");
    } finally {
      ctx.inAsync = outer;
    }
    const indented = body.split("\n").map(l => l && "    " + l).join("\n");
    const code = !cb.async ? `{\n${indented}\n}`
      : perRun.length ? `{\n${[...perRun, `async move {\n${indented}\n}`].join("\n").split("\n").map(l => l && "    " + l).join("\n")}\n}`
      : `async move {\n${indented}\n}`;
    const call = `crate::RustTsTimer::new().${method}(${duration}, move |${param}| ${code})`;
    return lets.length ? `{\n${[...lets, call + end].join("\n").split("\n").map(l => l && "    " + l).join("\n")}\n}` : call;
  } finally {
    ctx.popScope();
  }
}

/** Rust support code: the timers of the program, and the wait for them at the end of `main`. */
export function timersRuntime(rust: string): string | undefined {
  if (!/\bRustTsTimer\b/.test(rust)) return undefined;
  const capture = (indent: string) => rust.includes("fn rust_ts_capture_stores<")
    ? "\n" + indent + "let work = crate::rust_ts_capture_stores(work);" : "";
  return `/** A timer of setTimeout or setInterval, found again by clearTimeout, clearInterval and unref. */
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RustTsTimer(u64);

struct RustTsTimers {
    next: u64,
    /** The task of each timer, and whether it keeps the program alive (not unref'd). */
    tasks: std::collections::BTreeMap<u64, (tokio::task::AbortHandle, bool)>,
    /** The timers and the async callbacks that keep the program alive. */
    held: usize,
}

static RUST_TS_TIMERS: std::sync::Mutex<RustTsTimers> =
    std::sync::Mutex::new(RustTsTimers { next: 1, tasks: std::collections::BTreeMap::new(), held: 0 });
static RUST_TS_SETTLED: std::sync::LazyLock<tokio::sync::Notify> = std::sync::LazyLock::new(tokio::sync::Notify::new);

fn rust_ts_timers() -> std::sync::MutexGuard<'static, RustTsTimers> {
    RUST_TS_TIMERS.lock().unwrap_or_else(|error| error.into_inner())
}

impl RustTsTimers {
    fn release(&mut self) {
        self.held -= 1;
        if self.held == 0 {
            RUST_TS_SETTLED.notify_one();
        }
    }
}

/** Runs an async callback to its end; the program waits for it, as Node.js waits for its work. */
fn rust_ts_hold(work: impl std::future::Future<Output = ()> + Send + 'static) {${capture("    ")}
    rust_ts_timers().held += 1;
    tokio::spawn(async move {
        work.await;
        rust_ts_timers().release();
    });
}

#[allow(dead_code)]
impl RustTsTimer {
    /** A new timer: its callback receives it, to clear it (clearInterval(timer) in its own callback). */
    pub fn new() -> RustTsTimer {
        let mut timers = rust_ts_timers();
        timers.next += 1;
        RustTsTimer(timers.next - 1)
    }

    fn start(self, work: impl std::future::Future<Output = ()> + Send + 'static) -> RustTsTimer {${capture("        ")}
        let id = self.0;
        let mut timers = rust_ts_timers();
        let task = tokio::spawn(async move {
            work.await;
            let mut timers = rust_ts_timers();
            if let Some((_, true)) = timers.tasks.remove(&id) {
                timers.release();
            }
        });
        timers.tasks.insert(id, (task.abort_handle(), true));
        timers.held += 1;
        self
    }

    /** setTimeout(callback, ms). */
    pub fn timeout(self, delay: std::time::Duration, callback: impl FnOnce(RustTsTimer) + Send + 'static) -> RustTsTimer {
        self.start(async move {
            tokio::time::sleep(delay).await;
            callback(self);
        })
    }

    /** setTimeout(async () => ...): once started, the callback runs to its end. */
    pub fn timeout_async<F: std::future::Future<Output = ()> + Send + 'static>(
        self, delay: std::time::Duration, callback: impl FnOnce(RustTsTimer) -> F + Send + 'static,
    ) -> RustTsTimer {
        self.start(async move {
            tokio::time::sleep(delay).await;
            rust_ts_hold(callback(self));
        })
    }

    /** setInterval(callback, ms): every delay, until clearInterval. */
    pub fn interval(self, delay: std::time::Duration, mut callback: impl FnMut(RustTsTimer) + Send + 'static) -> RustTsTimer {
        self.start(async move {
            let mut ticks = tokio::time::interval_at(tokio::time::Instant::now() + delay, delay);
            ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                ticks.tick().await;
                callback(self);
            }
        })
    }

    /** setInterval(async () => ...): a run starts every delay, even if the previous one still waits. */
    pub fn interval_async<F: std::future::Future<Output = ()> + Send + 'static>(
        self, delay: std::time::Duration, mut callback: impl FnMut(RustTsTimer) -> F + Send + 'static,
    ) -> RustTsTimer {
        self.start(async move {
            let mut ticks = tokio::time::interval_at(tokio::time::Instant::now() + delay, delay);
            ticks.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                ticks.tick().await;
                rust_ts_hold(callback(self));
            }
        })
    }

    /** clearTimeout(timer) / clearInterval(timer): the callback does not run again. */
    pub fn clear(self) {
        let mut timers = rust_ts_timers();
        if let Some((task, held)) = timers.tasks.remove(&self.0) {
            task.abort();
            if held {
                timers.release();
            }
        }
    }

    /** timer.unref(): the program may end before the timer. */
    pub fn unref(self) -> RustTsTimer {
        let mut timers = rust_ts_timers();
        let held = timers.tasks.get_mut(&self.0).map(|entry| std::mem::replace(&mut entry.1, false)).unwrap_or(false);
        if held {
            timers.release();
        }
        self
    }

    /** timer.ref(): the program waits for the timer again. */
    pub fn keep(self) -> RustTsTimer {
        let mut timers = rust_ts_timers();
        let held = timers.tasks.get_mut(&self.0).map(|entry| !std::mem::replace(&mut entry.1, true)).unwrap_or(false);
        if held {
            timers.held += 1;
        }
        self
    }
}

/** clearTimeout(timer) with a timer that may be undefined. */
#[allow(dead_code)]
pub fn rust_ts_clear_timer(timer: Option<RustTsTimer>) {
    if let Some(timer) = timer {
        timer.clear();
    }
}

/** The end of main: wait for the timers that keep the program alive, as Node.js does. */
pub async fn rust_ts_timers_settle() {
    loop {
        if rust_ts_timers().held == 0 {
            return;
        }
        RUST_TS_SETTLED.notified().await;
    }
}`;
}
