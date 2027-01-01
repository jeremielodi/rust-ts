// try/catch. A JavaScript error travels as `Err(RustTsError)`: inside a try block it
// breaks out of the block (`break 'try_1 Err(error)`), and a function whose errors can
// reach a try returns `Result<T, RustTsError>` so that `?` gives them to its caller.
// Methods and constructors do the same (methodErrors.ts). Only those functions change: an error no try can catch ends the program as before
// (a panic for `throw`, a message and exit status 1 for JSON.parse, fetch, readFile, pg).

import type { Expr, ThrowStmt, TryStmt } from "../ast.js";
import { escapingCallbacks, givenTo, isCallback, linkedCallbacks, linkedReturns } from "./callbackParams.js";
import { followStored, isShape, isStoredArrow, writtenFails } from "./storedErrors.js";
import { fail, type Ctx, type ErrorFlow, type ErrorSite, type FnSig } from "./context.js";
import { checkFieldValue, emitExpr, emitOwned, emitPanic, inferType } from "./expr.js";
import { leavesFuture, noteFailure } from "./joinedCalls.js";
import { forEachNode } from "./lending.js";
import { ERROR, STRING, ty, type Ty } from "./types.js";
import { emitExit } from "./processExit.js";

/** The declared signature: a generic method is specialized for each receiver. */
export const declared = (sig: FnSig): FnSig => sig.origin ?? sig;

/** The function or the method returns its errors: `Result<T, RustTsError>`. */
export const fallible = (sig: FnSig, ctx: Ctx): boolean => ctx.errors.results.has(declared(sig));

/** Which functions throw and which return a Result, once the ownership pass recorded every site. */
export function analyzeErrors(ctx: Ctx): void {
  followErrors([ctx]);
  checkErrors(ctx);
}

function siteFails(s: ErrorSite, flow: ErrorFlow): boolean {
  switch (s.kind) {
    case "throw": case "rethrow": case "builtin": return true;
    case "call": case "method": case "implicit": case "arrow": case "given": case "kept": return flow.throwing.has(declared(s.callee!));
    case "finally": return flow.sites.some(x => x.target === "try" && x.tryNode === s.node && x.kind !== "value" && siteFails(x, flow));
    // A function used as a value does not throw where it is written.
    case "value": return false;
  }
}

/** The methods of an interface with those of its classes, which share one Rust signature. */
function sameSignature(ctxs: Ctx[]): { spec: FnSig; impl: FnSig }[] {
  const links: { spec: FnSig; impl: FnSig }[] = [];
  for (const ctx of ctxs) {
    for (const cls of ctx.types.values()) for (const trait of cls.isClass ? cls.traits : []) {
      for (const [name, spec] of ctx.types.get(trait)?.methods ?? []) {
        const impl = cls.methods.get(name);
        if (impl && declared(impl) !== declared(spec)) links.push({ spec: declared(spec), impl: declared(impl) });
      }
    }
    for (const rule of ctx.blankets) for (const fn of rule.functions) {
      const spec = ctx.types.get(rule.target)?.methods.get(fn.name), impl = ctx.fns.get(fn.name);
      if (spec && impl) links.push({ spec: declared(spec), impl });
    }
  }
  return links;
}

/** The modules given are analyzed together. `open`: what other programs may call in a try. */
export function followErrors(ctxs: Ctx[], open?: Set<FnSig>): void {
  const throwing = new Set<FnSig>(), results = new Set<FnSig>();
  const caught = new Set<FnSig>();
  for (const ctx of ctxs) Object.assign(ctx.errors, { throwing, results, caught });
  const links = sameSignature(ctxs);
  // A callback given to the interface method reaches the method of the class: the other way round.
  const callbacks = links.flatMap(({ spec, impl }) => linkedCallbacks(spec, impl));
  const escaping = escapingCallbacks(ctxs.flatMap(ctx => ctx.errors.sites), callbacks);
  for (const ctx of ctxs) ctx.errors.escaping = escaping;
  links.push(...links.flatMap(({ spec, impl }) => linkedReturns(spec, impl)), ...callbacks.map(({ spec, impl }) => ({ spec: impl, impl: spec })));
  // Other programs may give a callback that throws to what they call.
  for (const f of open ?? []) if (isShape(f)) throwing.add(f);
  for (const f of open ?? []) for (const p of f.params) if (p.calls && !p.ty.stored && !escaping.has(p.calls)) throwing.add(p.calls);
  // The functions kept in fields and collections, by shape.
  const kept = followStored(ctxs);
  for (const ctx of ctxs) ctx.errors.genericShapes = kept.generic;
  links.push(...kept.links);
  const flows: ErrorFlow[] = [...ctxs.map(ctx => ctx.errors), { ...ctxs[0]!.errors, sites: kept.sites }];
  let changed = true;
  const add = (set: Set<FnSig>, f: FnSig) => {
    if (!set.has(f)) { set.add(f); changed = true; }
  };
  while (changed) {
    changed = false;
    for (const flow of flows) for (const s of flow.sites)
      if (s.owner && (s.target === "fn" || s.runsNow) && !throwing.has(s.owner) && siteFails(s, flow)) add(throwing, s.owner);
    // A call through the interface may reach any of its classes.
    for (const { spec, impl } of links) if (throwing.has(impl)) add(throwing, spec);
  }
  for (const f of open ?? []) if (isShape(f)) add(results, f);
  // Calls inside a try, then the calls their functions make outside any try.
  const calls = flows.flatMap(flow => flow.sites.filter(s => (s.kind === "call" || s.kind === "method" || s.kind === "given") && siteFails(s, flow)));
  for (const s of calls) if (s.target === "try" && !s.tryNode!.implicit) add(results, declared(s.callee!));
  for (const f of open ?? []) for (const own of [f, f.returns]) if (own && throwing.has(own)) add(results, own);
  const follow = (may: (f: FnSig) => boolean) => {
    changed = true;
    while (changed) {
      changed = false;
      for (const s of calls) if (s.target === "fn" && s.owner && results.has(s.owner) && may(declared(s.callee!))) add(results, declared(s.callee!));
      for (const { spec, impl } of links) if ((results.has(spec) || results.has(impl)) && may(spec) && may(impl)) {
        add(results, spec);
        add(results, impl);
      }
    }
  };
  follow(() => true);
  for (const f of results) caught.add(f);
  // Then the errors that only an Express error handler gets: a function also used as a value keeps its type.
  const entering = calls.filter(s => s.target === "try" && s.tryNode!.implicit);
  if (entering.length) {
    const values = new Set<FnSig>(escaping);
    for (const flow of flows) for (const s of flow.sites)
      if (s.callee && (s.kind === "value" || s.kind === "kept" || s.kind === "arrow")) values.add(declared(s.callee));
    for (const flow of flows) for (const s of flow.stored) if (!s.arrow) values.add(declared(s.sig));
    for (const { spec, impl } of links) for (const f of [spec, impl]) if (isShape(f)) values.add(f);
    for (let size = -1; size !== values.size;) {
      size = values.size;
      for (const { spec, impl } of links) if (values.has(spec) || values.has(impl)) values.add(spec).add(impl);
      // apply(check): the parameter and what it receives.
      for (const flow of flows) for (const s of flow.sites) if (s.passed && s.owner && values.has(declared(s.callee!))) values.add(s.owner);
    }
    const may = (f: FnSig) => results.has(f) || !(values.has(f) || isShape(f));
    for (const s of entering) if (may(declared(s.callee!))) add(results, declared(s.callee!));
    follow(may);
  }
  for (const { errors: flow } of ctxs) for (const s of flow.sites)
    if (s.target === "try" && s.kind !== "value" && siteFails(s, flow) && (!s.tryNode!.implicit || delivers(s, flow))) flow.fallibleTries.add(s.tryNode!);
}

/** The error of the site reaches its try: for an Express error handler, the others end the request. */
function delivers(s: ErrorSite, flow: ErrorFlow): boolean {
  if (s.kind === "call" || s.kind === "method") return flow.results.has(declared(s.callee!));
  return s.kind === "throw" || s.kind === "rethrow" || s.kind === "builtin" || s.kind === "finally";
}

/** The errors that a try cannot catch yet are refused. */
export function checkErrors(ctx: Ctx): void {
  const flow = ctx.errors;
  for (const s of flow.sites) {
    const reachesTry = s.lexicalTry || (!!s.owner && flow.caught.has(s.owner));
    const thrown = s.kind === "value" ? flow.throwing.has(declared(s.callee!)) : siteFails(s, flow);
    if (!thrown || !reachesTry) continue;
    if (s.kind === "kept")
      fail("the errors of a function kept in a variable, or given to a method that cannot stop, cannot be caught yet", s.pos, "call the function directly");
    if (s.target === "fn" && isCallback(s.owner) && flow.escaping.has(s.owner!))
      fail("an error thrown in a callback cannot be caught yet", s.pos, "the function keeps the callback, or calls it later: catch the error inside the callback");
    if (s.kind === "implicit")
      fail("errors thrown by the next() of an iterator, or by the toString() of a value put in a text, cannot be caught yet", s.pos, "catch the error inside that method");
    if (s.kind === "arrow")
      fail("an error thrown in an arrow function kept in a variable cannot be caught yet", s.pos, "declare it with const and without async, or as a function: function name(...) { ... }");
    if (s.target === "callback" || s.kind === "value")
      fail("an error thrown in a callback cannot be caught yet", s.pos, "catch it inside the callback, or use a for...of loop");
  }
}

/** Where the error of a site goes: to the try block around it, to the caller through `?`, or nowhere. */
function destination(node: object, ctx: Ctx): "try" | "return" | undefined {
  const site = ctx.errors.byNode.get(node);
  if (!site || site.target === "callback" || site.kind === "value" || site.kind === "implicit" || site.kind === "arrow" || site.kind === "given" || site.kind === "kept") return undefined;
  if (leavesFuture(node)) return "return"; // a call of Promise.all, in its own future (promiseErrors.ts)
  if (site.target === "try") return ctx.errors.fallibleTries.has(site.tryNode!) ? "try" : undefined;
  // Inside a callback given to a function: `?` belongs to the closure.
  const stored = site.owner && writtenFails(site.owner);
  if (stored !== undefined) return stored ? "return" : undefined;
  if (isStoredArrow(site.owner)) return undefined;
  if (isCallback(site.owner)) return ctx.errors.results.has(site.owner!) ? "return" : undefined;
  return ctx.resultMode ? "return" : undefined;
}

function tryLabel(node: object, ctx: Ctx) {
  const site = ctx.errors.byNode.get(node)!;
  const label = ctx.tryLabels.find(t => t.node === site.tryNode);
  if (!label) throw new Error("internal error: try block not emitted");
  return label;
}

/** Whether a fallible operation gives its error to a try or a caller here (its Result form is needed). */
export function catches(node: object, ctx: Ctx): boolean {
  return destination(node, ctx) !== undefined;
}

/** Part of the expression gives its error to a try or to the caller: it cannot be written in a Rust closure. */
export function leaves(e: Expr, ctx: Ctx): boolean {
  let found = false;
  forEachNode(e, n => {
    // The errors of a callback go to the function that calls it.
    if (n !== e && givenTo(n)) return false;
    if (catches(n, ctx)) found = true;
    return !found;
  });
  return found;
}

/** A `Result<T, RustTsError>` expression as the value T: the error goes to the try block or the caller. */
export function propagate(result: string, node: object, ctx: Ctx): string {
  const returning = destination(node, ctx) === "return";
  if (leavesFuture(node)) noteFailure(node);
  const target = returning ? -1 : ctx.tryLabels.indexOf(tryLabel(node, ctx));
  const closes = leavesFuture(node) ? [] : ctx.loops.filter(loop => loop.stream && loop.tries > target)
    .reverse().map(loop => `${loop.stream}.close().await;`);
  if (closes.length) {
    const error = ctx.freshName("__error");
    return `match ${result} {
    Ok(value) => value,
    Err(${error}) => { ${closes.join(" ")} ${raise(error, node, ctx)} }
}`;
  }
  if (returning) return result + "?";
  const t = tryLabel(node, ctx);
  return `match ${result} {
    Ok(value) => value,
    Err(error) => break '${t.label} ${t.plain ? "error" : "Err(error)"},
}`;
}

/** The statement that hands an error over: to the try block, to the caller, or to nobody. */
function raise(error: string, node: object, ctx: Ctx): string {
  const to = destination(node, ctx);
  if (to === "return") return `return Err(${error});`;
  if (to === "try") {
    const t = tryLabel(node, ctx);
    // A block after `break 'label` is easy to misread (a lint of rustc).
    return `break '${t.label} ${!t.plain ? `Err(${error})` : error.startsWith("{") ? `(${error})` : error};`;
  }
  return `${error.startsWith("{") ? `(${error})` : error}.uncaught();`;
}

/** A call to a function that returns a Result: its error goes on, or ends the program when nothing catches it. */
export function callResult(code: string, e: Expr, sig: FnSig, ctx: Ctx): string {
  if (sig.ret.generatorName || !fallible(sig, ctx)) return code;
  return catches(e, ctx) ? propagate(code, e, ctx) : `${code}.unwrap_or_else(|error| error.uncaught())`;
}

export function fallibleGenerator(t: Ty, ctx: Ctx): boolean {
  const sig = t.generatorName && ctx.fns.get(t.generatorName);
  return !!sig && ctx.errors.results.has(sig);
}

/** Preserve the declared item type for source checks, adding Result only in Rust. */
export function generatorOutput(t: Ty, ctx: Ctx): Ty {
  return fallibleGenerator(t, ctx) ? { ...t, args: [ty("Result", t.args[0]!, ERROR), ...t.args.slice(1)] } : t;
}

/** Move an error out of the optional item, so exhaustion stays None. */
export function generatorStep(code: string, node: object, t: Ty, ctx: Ctx): string {
  if (!fallibleGenerator(t, ctx)) return code;
  const result = code + ".transpose()";
  return catches(node, ctx) ? propagate(result, node, ctx) : result + ".unwrap_or_else(|error| error.uncaught())";
}

/** `throw new Error(message)` and `throw e`. */
export function emitThrow(s: ThrowStmt, ctx: Ctx): string {
  if (s.exit) return emitExit(s, ctx);
  if (s.rethrow) {
    if (inferType(s.message, ctx).name !== ERROR.name) fail("throw a caught error or new Error(message)", s.pos);
    return raise(s.message.kind === "Identifier" ? emitOwned(s.message, ctx, ERROR) : emitExpr(s.message, ctx), s, ctx);
  }
  if (!catches(s, ctx)) return emitPanic(s.message, ctx) + ";";
  checkFieldValue(s.message, STRING, "Error message", ctx);
  return raise(`crate::RustTsError::new(${JSON.stringify(s.name)}, ${emitOwned(s.message, ctx, STRING)})`, s, ctx);
}

/** After the finally block of a try/finally: the error of the try block goes on. */
export function passOn(error: string, s: TryStmt, ctx: Ctx): string {
  return raise(error, s, ctx);
}

/** `e.message`, `e.name`. */
export function errorMemberType(property: string, pos: number): Ty {
  if (property === "message" || property === "name") return STRING;
  return fail(`a caught error has no property ${property} here`, pos, "use e.message or e.name");
}

/** `e instanceof TypeError`: every caught error is an Error; the others compare its name. */
export function emitInstanceof(e: Expr & { kind: "BinaryExpr" }, ctx: Ctx): string {
  if (inferType(e.left, ctx).name !== ERROR.name) fail("instanceof tests only a caught error", e.pos, "catch (e) { if (e instanceof Error) ... }");
  const name = e.right.kind === "Identifier" ? e.right.name : "Error";
  return name === "Error" ? "true" : `${emitExpr(e.left, ctx)}.name == ${JSON.stringify(name)}`;
}

/** The runtime module rust_ts/error.rs, needed when the program or another module names RustTsError. */
export function errorRuntime(json: boolean, fs: boolean): string {
  return errorCore + (json ? jsonErrors : "") + (fs ? fsErrors : "");
}

export function usesErrors(rust: string): boolean {
  return /\bRustTsError\b|\brust_ts_(?:json_parse|read_file|fs_\w+|try_\w+)\b/.test(rust);
}

const errorCore = `
/// A JavaScript error on its way to a catch block: its class, its message, and what
/// the program does when no try catches it (what the same error does outside a try).
#[derive(Debug, Clone)]
#[allow(dead_code)]
pub struct RustTsError {
    pub name: String,
    pub message: String,
    /// Printed before exiting with status 1. None: a panic, like \`throw\` outside a try.
    report: Option<String>,
}

#[allow(dead_code)]
impl RustTsError {
    /// \`new Error(message)\`
    pub fn new(name: &str, message: String) -> Self {
        Self { name: name.to_string(), message, report: None }
    }

    /// An error of the runtime (JSON.parse, fetch, readFile, pg).
    pub fn exit(name: &str, message: String, report: String) -> Self {
        Self { name: name.to_string(), message, report: Some(report) }
    }

    /// No try catches the error: the program ends as it does outside a try.
    #[track_caller]
    pub fn uncaught(self) -> ! {
        match self.report {
            Some(report) => {
                eprintln!("{report}");
                std::process::exit(1)
            }
            None => panic!("{}", self.message),
        }
    }
}

/// \`String(e)\`: "Error: message", as in JavaScript.
impl std::fmt::Display for RustTsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.message.is_empty() {
            write!(f, "{}", self.name)
        } else {
            write!(f, "{}: {}", self.name, self.message)
        }
    }
}
`;

// The messages of V8 (Node.js) for invalid JSON. The text is checked again only
// after Serde refused it, so valid documents cost nothing more.
const jsonErrors = `
/// \`JSON.parse(text)\` where a try catches its error.
#[allow(dead_code)]
pub fn rust_ts_json_parse<T: serde::de::DeserializeOwned>(text: &str) -> Result<T, RustTsError> {
    serde_json::from_str::<T>(text).map_err(|error| match JsonChecker::check(text) {
        Some(message) => RustTsError::exit("SyntaxError", message, "error: invalid JSON".to_string()),
        // Valid JSON of another shape: rust-ts checks the type that Node.js does not.
        None => RustTsError::exit("TypeError", error.to_string(), "error: invalid JSON".to_string()),
    })
}

/// Reads JSON text as V8 does, in UTF-16 code units, to report the same message.
struct JsonChecker<'a> {
    text: &'a [u16],
    at: usize,
}

impl JsonChecker<'_> {
    fn check(text: &str) -> Option<String> {
        let units: Vec<u16> = text.encode_utf16().collect();
        let mut checker = JsonChecker { text: &units, at: 0 };
        checker.document().err()
    }

    fn peek(&self) -> Option<u16> {
        self.text.get(self.at).copied()
    }

    fn digit(&self) -> bool {
        matches!(self.peek(), Some(0x30..=0x39))
    }

    fn skip_whitespace(&mut self) {
        while matches!(self.peek(), Some(0x20 | 0x09 | 0x0a | 0x0d)) {
            self.at += 1;
        }
    }

    /// "... in JSON at position 4 (line 1 column 5)"
    fn located(&self, message: &str) -> String {
        format!("{message} in JSON {}", self.place())
    }

    /// "at position 4 (line 1 column 5)"
    fn place(&self) -> String {
        let (mut line, mut start, mut i) = (1, 0, 0);
        while i < self.at {
            if self.text[i] == 0x0d && i + 1 < self.at && self.text[i + 1] == 0x0a {
                i += 1;
            }
            if self.text[i] == 0x0d || self.text[i] == 0x0a {
                line += 1;
                start = i + 1;
            }
            i += 1;
        }
        format!("at position {} (line {line} column {})", self.at, self.at - start + 1)
    }

    fn unexpected(&self) -> String {
        let n = self.text.len();
        let part = |from: usize, to: usize| String::from_utf16_lossy(&self.text[from..to.min(n)]);
        match self.peek() {
            None => "Unexpected end of JSON input".to_string(),
            Some(0x2d | 0x30..=0x39) => self.located("Unexpected number"),
            Some(0x22) => self.located("Unexpected string"),
            Some(c) => {
                let token = String::from_utf16_lossy(&[c]);
                let at = self.at;
                if n < 21 {
                    format!("Unexpected token '{token}', \\"{}\\" is not valid JSON", part(0, n))
                } else if at < 10 {
                    format!("Unexpected token '{token}', \\"{}\\"... is not valid JSON", part(0, at + 10))
                } else if at < n - 10 {
                    format!("Unexpected token '{token}', ...\\"{}\\"... is not valid JSON", part(at - 10, at + 10))
                } else {
                    format!("Unexpected token '{token}', ...\\"{}\\" is not valid JSON", part(at - 10, n))
                }
            }
        }
    }

    fn document(&mut self) -> Result<(), String> {
        self.value()?;
        self.skip_whitespace();
        if self.peek().is_some() {
            return Err(format!("Unexpected non-whitespace character after JSON {}", self.place()));
        }
        Ok(())
    }

    fn value(&mut self) -> Result<(), String> {
        self.skip_whitespace();
        match self.peek() {
            Some(0x22) => self.string(),
            Some(0x2d | 0x30..=0x39) => self.number(),
            Some(0x7b) => self.object(),
            Some(0x5b) => self.array(),
            Some(0x74) => self.literal("true"),
            Some(0x66) => self.literal("false"),
            Some(0x6e) => self.literal("null"),
            _ => Err(self.unexpected()),
        }
    }

    fn literal(&mut self, word: &str) -> Result<(), String> {
        for expected in word.encode_utf16() {
            match self.peek() {
                Some(c) if c == expected => self.at += 1,
                _ => return Err(self.unexpected()),
            }
        }
        Ok(())
    }

    fn object(&mut self) -> Result<(), String> {
        self.at += 1;
        self.skip_whitespace();
        if self.peek() == Some(0x7d) {
            self.at += 1;
            return Ok(());
        }
        if self.peek() != Some(0x22) {
            return Err(self.located("Expected property name or '}'"));
        }
        loop {
            self.string()?;
            self.skip_whitespace();
            if self.peek() != Some(0x3a) {
                return Err(self.located("Expected ':' after property name"));
            }
            self.at += 1;
            self.value()?;
            self.skip_whitespace();
            match self.peek() {
                Some(0x2c) => {
                    self.at += 1;
                    self.skip_whitespace();
                    if self.peek() != Some(0x22) {
                        return Err(self.located("Expected double-quoted property name"));
                    }
                }
                Some(0x7d) => {
                    self.at += 1;
                    return Ok(());
                }
                _ => return Err(self.located("Expected ',' or '}' after property value")),
            }
        }
    }

    fn array(&mut self) -> Result<(), String> {
        self.at += 1;
        self.skip_whitespace();
        if self.peek() == Some(0x5d) {
            self.at += 1;
            return Ok(());
        }
        loop {
            self.value()?;
            self.skip_whitespace();
            match self.peek() {
                Some(0x2c) => self.at += 1,
                Some(0x5d) => {
                    self.at += 1;
                    return Ok(());
                }
                _ => return Err(self.located("Expected ',' or ']' after array element")),
            }
        }
    }

    fn string(&mut self) -> Result<(), String> {
        self.at += 1;
        loop {
            match self.peek() {
                None => return Err(self.located("Unterminated string")),
                Some(0x22) => {
                    self.at += 1;
                    return Ok(());
                }
                Some(0x5c) => {
                    self.at += 1;
                    match self.peek() {
                        Some(0x22 | 0x5c | 0x2f | 0x62 | 0x66 | 0x6e | 0x72 | 0x74) => self.at += 1,
                        Some(0x75) => {
                            for _ in 0..4 {
                                self.at += 1;
                                if !matches!(self.peek(), Some(0x30..=0x39 | 0x41..=0x46 | 0x61..=0x66)) {
                                    return Err(self.located("Bad Unicode escape"));
                                }
                            }
                            self.at += 1;
                        }
                        None => return Err("Unexpected end of JSON input".to_string()),
                        Some(_) => return Err(self.located("Bad escaped character")),
                    }
                }
                Some(0x00..=0x1f) => return Err(self.located("Bad control character in string literal")),
                Some(_) => self.at += 1,
            }
        }
    }

    fn number(&mut self) -> Result<(), String> {
        if self.peek() == Some(0x2d) {
            self.at += 1;
            if !self.digit() {
                return Err(self.located("No number after minus sign"));
            }
        }
        if self.peek() == Some(0x30) {
            self.at += 1;
            if self.digit() {
                return Err(self.located("Unexpected number"));
            }
        } else {
            while self.digit() {
                self.at += 1;
            }
        }
        if self.peek() == Some(0x2e) {
            self.at += 1;
            if !self.digit() {
                return Err(self.located("Unterminated fractional number"));
            }
            while self.digit() {
                self.at += 1;
            }
        }
        if matches!(self.peek(), Some(0x45 | 0x65)) {
            self.at += 1;
            if matches!(self.peek(), Some(0x2b | 0x2d)) {
                self.at += 1;
            }
            if !self.digit() {
                return Err(self.located("Exponent part is missing a number"));
            }
            while self.digit() {
                self.at += 1;
            }
        }
        Ok(())
    }
}
`;

const fsErrors = `
/// \`await readFile(path)\` where a try catches its error: the message of Node.js.
#[allow(dead_code)]
pub async fn rust_ts_read_file(path: impl AsRef<str>) -> Result<Vec<u8>, RustTsError> {
    let path = path.as_ref();
    tokio::fs::read(path).await.map_err(|error| {
        // Node.js names the file by its absolute path on Windows.
        let shown = if cfg!(windows) {
            std::path::absolute(path).map(|p| p.display().to_string()).unwrap_or_else(|_| path.to_string())
        } else {
            path.to_string()
        };
        let message = match error.kind() {
            std::io::ErrorKind::NotFound => format!("ENOENT: no such file or directory, open '{shown}'"),
            std::io::ErrorKind::PermissionDenied => format!("EACCES: permission denied, open '{shown}'"),
            std::io::ErrorKind::IsADirectory => "EISDIR: illegal operation on a directory, read".to_string(),
            _ => error.to_string(),
        };
        RustTsError::exit("Error", message, "error: cannot read file".to_string())
    })
}
`;
