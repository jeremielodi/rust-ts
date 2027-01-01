// Generator context: symbol tables (functions, classes, interfaces), scopes, Rust naming.

import type { CallbackReturn } from "./callbackReturns.js";
import type { Block, CallExpr, Expr, IfStmt, LetDecl, Stmt, SwitchStmt, TryStmt, TypeParam } from "../ast.js";
import type { SpawnInfo } from "./threads.js";
import { CompileError } from "../diagnostics.js";
import type { Ty } from "./types.js";

export interface ParamInfo {
  genericRef?: boolean;
  /** At the call boundary, an omissible argument is passed as Option<input>. */
  input?: Ty;
  defaultValue?: Expr;
  mode?: "ref" | "mut" | "owned";
  name: string;
  ty: Ty;
  /** `f: (a: A) => B` as declared, once A is known: Rust still passes `&A` to the callback. */
  genericFn?: Ty;
  /** `...xs: int[]`: the call gives the remaining arguments in an array (arraySpread.ts). */
  rest?: boolean;
  /** The mode is fixed: the parameter of an async generator moves into its body (asyncStreams.ts). */
  fixed?: boolean;
  /** A callback takes a `&AnyStore`, and nothing else that implements Store (closedTraits.ts). */
  exact?: boolean;
  /** `f: (n: int) => int`: the callbacks it receives, as one function that owns their errors (callbackParams.ts). */
  calls?: FnSig;
}

export interface FnSig {
  foreignC?: boolean;
  /** A @const function: rustc can call it (constFunctions.ts). */
  constant?: boolean;
  /** The declared signature that this one specializes: both share their inferred bounds. */
  origin?: FnSig;
  async?: boolean;
  typeParams?: TypeParam[];
  params: ParamInfo[];
  ret: Ty;
  /** `(k: int): (n: int) => int`: the function returned, as the owner of its errors (returnedFunctions.ts). */
  returns?: FnSig;
}

export type Receiver = "none" | "ref" | "mut"; // associated function, &self, &mut self

export interface MethodInfo extends FnSig {
  /** The trait supplies an implementation unless the class overrides it. */
  hasDefault?: boolean;
  /** The method returns a borrow of its receiver (lending.ts). */
  lends?: import("./lending.js").Lending;
  receiver: Receiver;
  /** `get total()`: read without parentheses (getters.ts). */
  getter?: boolean;
  /** `set total(v)`: the property that it sets (setters.ts). */
  setter?: string;
}

export interface FieldInfo {
  generatorShared?: boolean;
  boxedLink?: boolean; // Rust storage only. The source type stays Option<T>.
  ty: Ty; // already wrapped in Option<...> when the field is optional
  optional: boolean;
}

/** Field interface (→ struct) or class (→ struct + impl). */
export interface TypeInfo {
  derive?: import("../ast.js").DeriveOptions;
  layout?: import("../ast.js").Layout;
  /** A kind: its type, with this["T"] as argument (kinds.ts). */
  kindBody?: Ty;
  /** The Rust path of a kind parameter in scope: `Self::F`, `M::F`. */
  kindPath?: string;
  abstractBase?: boolean;
  operators?: import("./operators.js").OperatorMethods;
  implementedTypes?: Map<string, Ty>;
  nativeType?: Ty;
  standard?: import("./standard.js").StandardTraits;
  typeParams?: TypeParam[];
  parameter?: TypeParam;
  bounds?: Set<string>;
  name: string;
  isClass: boolean;
  isTrait: boolean;
  /** Why the interface has no `dyn` version, and the enum used in its place (closedTraits.ts). */
  undynamic?: string;
  closed?: import("./closedTraits.js").ClosedTrait;
  traits: Set<string>;
  privateMembers: Set<string>;
  fields: Map<string, FieldInfo>;
  methods: Map<string, MethodInfo>;
  ctor: FnSig | undefined;
  /** Present for an `enum` (no fields, methods or constructor). */
  enumInfo?: EnumInfo;
  /** Present for a discriminated union (`type Shape = A | B`): a Rust enum with data. */
  unionInfo?: UnionInfo;
  /** Fields of an interface with a string literal type (`kind: "circle"`): constant, absent from the Rust struct. */
  tags?: Map<string, string>;
  /** A type of the runtime that serializes itself as JSON.stringify does (the files of multer). */
  serialized?: boolean;
}

export interface UnionInfo {
  /** The discriminant field, shared by every member (`kind`). */
  tag: string;
  /** Tag value → variant. */
  variants: Map<string, VariantInfo>;
  /** Variants created somewhere (the others trigger rustc's dead_code lint). */
  constructed: Set<string>;
}

export interface VariantInfo {
  /** Rust variant name (`"circle"` → `Circle`). */
  variant: string;
  tagValue: string;
  /** Fields of an inline member (tag excluded). Empty for a named member. */
  fields: Map<string, FieldInfo>;
  /** Named member: the interface (and Rust struct) wrapped by the tuple variant. */
  struct?: string;
}

/**
 * Inside `case "circle":` (or `if (s.kind === "circle")`), the variable `s` is narrowed to one variant.
 * Inline variant: `s.r` reads the pattern binding. Named variant: `s` itself is the wrapped struct.
 */
export interface Narrowing {
  v: VarInfo;
  union: string;
  variant: VariantInfo;
  /** Named variant: `s` rebound to the struct (same Rust name, shadowed by the pattern). */
  whole?: VarInfo;
  /** Inline variant: field → pattern binding (only the fields the code reads). */
  fields: Map<string, VarInfo>;
}

export interface EnumInfo {
  /** Numeric enum (printed as its value, like TS) or string enum (printed as its text). */
  kind: "number" | "string";
  /** TS member name → Rust variant name and TS value. */
  members: Map<string, { variant: string; value: number | string }>;
  /** A value of the enum is formatted: a `Display` implementation is needed. */
  displayed: boolean;
  /** Variants created somewhere (the others trigger rustc's dead_code lint). */
  constructed: Set<string>;
}

/** `RED_LIGHT` → `RedLight`, `red` → `Red`: Rust variants are UpperCamelCase. */
export function variantName(name: string): string {
  if (/^[A-Z][a-z0-9]*([A-Z][a-z0-9]*)*$/.test(name) && /[a-z]/.test(name)) return name;
  const words = name.split(/[^A-Za-z0-9]+|_/).filter(Boolean)
    .flatMap(w => w.replace(/([a-z0-9])([A-Z])/g, "$1 $2").split(" "));
  const camel = words.map(w => w[0]!.toUpperCase() + w.slice(1).toLowerCase()).join("");
  return /^[0-9]/.test(camel) ? "V" + camel : camel || "Variant";
}

/** Labels of a `switch` cover every value: all members of an enum, or both booleans. */
export function switchCovers(s: SwitchStmt, ctx: Ctx): boolean {
  if (s.cases.some(c => c.isDefault)) return true;
  const tests = s.cases.flatMap(c => c.tests);
  const union = ctx.unionSwitches.get(s) ?? ctx.tagUnion?.(s.subject);
  if (union) {
    const labels = new Set(tests.map(t => (t.kind === "Literal" ? t.value : undefined)));
    return [...union.variants.keys()].every(tag => labels.has(tag));
  }
  const bools = new Set(tests.map(t => (t.kind === "Literal" && t.litKind === "boolean" ? t.value : undefined)));
  if (bools.has(true) && bools.has(false)) return true;
  const first = tests[0];
  if (first?.kind !== "MemberExpr" || first.object.kind !== "Identifier") return false;
  const owner = first.object.name;
  const info = !ctx.lookup(owner) ? ctx.types.get(owner)?.enumInfo : undefined;
  if (!info) return false;
  const covered = new Set(tests.map(t => t.kind === "MemberExpr" && t.object.kind === "Identifier" && t.object.name === owner ? t.property : ""));
  return [...info.members.keys()].every(m => covered.has(m));
}

/**
 * A place where an error can start (see errors.ts): a throw, a fallible operation
 * (JSON.parse, fetch, readFile, pg), a call, or a try/finally that passes an error on.
 */
export interface ErrorSite {
  node: object;
  kind: "throw" | "rethrow" | "builtin" | "call" | "method" | "value" | "finally" | "implicit" | "arrow" | "given" | "kept";
  /** `given`: the name of a function given to a callback parameter; `kept`: a callback parameter used as a value. */
  /** The function called (`call`, `method`, `arrow`: an arrow function kept in a variable, `implicit`: next() of a loop, toString() of a text) or used as a value (`value`). */
  callee?: FnSig;
  /** The function containing the site; undefined at the top level. */
  owner?: FnSig;
  /** Where the error goes: the innermost try of the same function, the caller, or nowhere (in a callback). */
  target: "try" | "fn" | "callback";
  tryNode?: TryStmt;
  /** Inside a try block, possibly of an enclosing function body around a callback. */
  lexicalTry: boolean;
  /** `callback`: it runs during the call that takes it, so its error leaves the function too. */
  runsNow?: boolean;
  /** The function `callee` is given to the parameter `owner`. */
  passed?: boolean;
  pos: number;
}

export interface ErrorFlow {
  sites: ErrorSite[];
  byNode: WeakMap<object, ErrorSite>;
  /** Functions whose errors can leave them. */
  throwing: Set<FnSig>;
  /** Functions that return Result<T, RustTsError>: their errors can reach a try. */
  results: Set<FnSig>;
  /** Those whose errors can reach a try of the program, not only an Express error handler (expressThrown.ts). */
  caught: Set<FnSig>;
  /** Callback parameters that are kept, or run later (callbackParams.ts). */
  escaping: Set<FnSig>;
  /** The functions put in a field or a collection (storedErrors.ts): the type of the place when it is known, and their own. */
  stored: { sig: FnSig; wanted?: Ty; value?: Ty; params: number; arrow: boolean; async?: boolean; pos: number }[];
  /** A generic class keeps functions: `(x: T) => T` and `(x: int) => int` are one Rust type. */
  genericShapes?: boolean;
  /** Try blocks where an error can happen. */
  fallibleTries: WeakSet<TryStmt>;
}

export const newErrorFlow = (): ErrorFlow =>
  ({ sites: [], byNode: new WeakMap(), throwing: new Set(), results: new Set(), caught: new Set(), escaping: new Set(), stored: [], fallibleTries: new WeakSet() });

/** A shared variable of an async route handler, locked between awaits. */
export interface HandlerGuard {
  /** `USERS.lock().await` */
  lock: string;
  /** Rust names of the MutexGuard and of the reference to its value. */
  guard: string;
  alias: string;
  mutated: boolean;
  copy: boolean;
  ty: Ty;
}

export interface VarInfo {
  /** Option field holding an owned value between generator steps. */
  generatorSlot?: string;
  byteOffset?: string;
  /** The value that a loop condition found in this optional variable, which the body assigns (loopNarrowing.ts). */
  outer?: VarInfo;
  using?: boolean;
  sliceView?: boolean;
  /** A reference to a boxed interface, `&Box<dyn Shape>`: a module constant (moduleConstants.ts). */
  boxRef?: boolean;
  /** An optional field read as a variable (narrowing.ts): its code, a recursive link, a value to copy. */
  place?: { code: string; boxed: boolean; clone: boolean };
  mode?: ParamInfo["mode"];
  rustName: string;
  ty: Ty;
  /** Declared mutable (`let`); `const` → false. */
  mutable: boolean;
  /** The declaration (LetDecl or ParamInfo), whose writes the ownership pass records in `mutated`. */
  decl?: object;
}

const RUST_KEYWORDS = new Set([
  "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum", "extern", "false", "fn", "for",
  "if", "impl", "in", "let", "loop", "match", "mod", "move", "mut", "pub", "ref", "return", "static", "struct",
  "super", "trait", "true", "type", "unsafe", "use", "where", "while", "abstract", "become", "box", "do", "final",
  "macro", "override", "priv", "typeof", "unsized", "virtual", "yield", "try", "gen",
]);

/** `fullName` → `full_name`, `HTTPServer` → `http_server`. CONSTANTS are kept as is. */
export function snakeCase(name: string): string {
  if (/^[A-Z0-9_]+$/.test(name) && /[A-Z]/.test(name)) return name;
  return name
    .replace(/\$/g, "_")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toLowerCase();
}

/** A valid Rust value name (snake_case, reserved words escaped as `r#`). */
export function rustName(name: string): string {
  const s = snakeCase(name);
  if (s === "self" || s === "super" || s === "crate") return `${s}_`;
  return RUST_KEYWORDS.has(s) ? `r#${s}` : s;
}

export class Ctx {
  countingAllocator = false;
  unsafeBlock = false;
  /** Inside a `const fn`: no `for` over a range. */
  inConst = false;
  readonly borrowedFields = new Map<string, ReadonlyMap<string, string>>();
  /** The functions of this module that no other module calls (lentSlices.ts). */
  readonly privateFns = new Set<string>();
  readonly borrowedReturns = new Map<string, import("./borrows.js").BorrowedReturn>();
  borrowedCalls = new WeakMap<CallExpr, import("./borrows.js").BorrowedReturn>();
  /** The method being written returns a reference (lentReturns.ts). */
  currentLent?: import("./borrows.js").BorrowedReturn;
  borrowedFind?: import("../ast.js").CallExpr;
  lastCallInputs = new WeakSet<Expr>();
  /** Texts stored in one kind of record, and not changed, moved or captured elsewhere (borrowedRecords.ts). */
  recordInputs = new WeakMap<Expr, string>();
  /** Variables that receive another value after their declaration. */
  readonly reassigned = new WeakSet<object>();
  /** Printed numbers read through a borrow that ends before the next argument: `{ x.n }` (mutableAliases.ts). */
  readonly copiedFirst = new WeakSet<object>();
  /** Calls whose result is read or changed where it stands: `b.add(1).n` (mutableReturns.ts). */
  readonly readInPlace = new WeakSet<Expr>();
  /** The Rust module of an imported file or a namespace. */
  moduleName?: string;
  readonly shadowedFunctions = new WeakSet<Expr>();
  readonly features = new Set<import("../cargo.js").CargoFeature>();
  readonly blankets: import("./blankets.js").Blanket[] = [];
  blanketSites?: { calls: Map<string, import("../ast.js").CallExpr[]>; indirect: Set<string> };
  readonly jsonTypes = new Set<string>();
  /** Interfaces serialized by res.json (derive Serialize). */
  readonly serializeTypes = new Set<string>();
  /** Interfaces decoded from database rows (derive sqlx::FromRow). */
  readonly rowTypes = new Set<string>();
  pgDateText = false;
  readonly asyncStores = new Map<string, { key: string; type: import("../ast.js").TypeNode; exported?: boolean; imported?: boolean }>();
  readonly requestStoreKeys = new Set<string>();
  /** The futures of the stored async functions move between threads (modules.ts). */
  sendsFutures = false;
  /** The module constant that holds functions: every thread can read a static (moduleConstants.ts). */
  constantFunctions?: { name: string; pos: number };
  /** A stored function reads a value that stays on its thread (sentFunctions.ts). */
  keepsLocal = false;
  captureTimerStores = false;
  /** The Express application of main, when the file imports express. */
  express?: import("./express.js").ExpressApp;
  /** Inside a route handler: `return;` gives back this response. */
  handlerResponse?: string;
  /** Async route handler: shared variables locked between awaits, as in Node (see lockShared). */
  handlerGuards?: Map<string, HandlerGuard>;
  /** For each statement: the shared variables used until the next await of its block. */
  guardSegments?: WeakMap<Stmt, string[]>;
  /**
   * Inside a listener of a WebSocket connection (an arm of its event loop): `return;` goes
   * to the next event. Loops, match arms and try blocks open when the arm started.
   */
  eventLoop?: { loops: number; armDepth: number; tries: number; labeled: boolean };
  initializer?: string;
  startup?: string;
  readonly deriveImports = new Map<string, string>();
  readonly derives = new Map<string, Set<string>>();
  readonly finishStructs: (() => void)[] = [];
  readonly namespaces = new Map<string, { module: string; name: string; source?: string; functions: Map<string, FnSig> }>();
  readonly importedFns = new Map<string, { name: string; source: string; rust: string; module?: boolean }>();

  /** A function of Node.js or of a crate, not of a module of the program. */
  isForeign(name: string): boolean {
    const imported = this.importedFns.get(name);
    return !!imported && !imported.module;
  }
  unbound(name: string): boolean {
    return !this.lookup(name) && !this.fns.has(name) && !this.namespaces.has(name) && !this.types.has(name);
  }
  readonly inferredBounds = new Map<FnSig, Map<string, Set<string>>>();
  readonly boundLinks: { source: Set<string>; target: Set<string> }[] = [];
  readonly genericHeaders: (() => void)[] = [];
  readonly types = new Map<string, TypeInfo>();
  /** The enums of closedTraits.ts, shared by the modules; undefined where rust-ts writes no code. */
  closedTraits?: Map<string, TypeInfo> = new Map();
  /** The getters of each class, shared by the modules: a value can have a type that its module does not import. */
  getters: Map<string, Set<string>> = new Map();
  /** The static fields of each class, shared too (staticFields.ts). */
  statics: import("./staticFields.js").Statics = new Map();
  /** Imported class → imports the constant of one of its static fields under this local name (modules.ts). */
  readonly staticImports = new Map<string, (name: string, local: string) => void>();
  /** The setters of each class, shared too (setters.ts). */
  setters: Map<string, Set<string>> = new Map();
  /** What the module imports, for the types that it does not name (unnamedTypes.ts). */
  received?: import("./unnamedTypes.js").Received;
  readonly typeOnly = new Set<string>();
  readonly importedTypes = new Set<string>();
  readonly localFunctions = new Map<string, import("../ast.js").FnDecl>();
  readonly fns = new Map<string, FnSig>();
  readonly uses = new Set<string>();
  /** `use` lines added only if the generated code names their item (the types of the Express request). */
  readonly lazyUses = new Map<string, string>();
  /** The enums of the generic interfaces of other modules, with their module (closedTraits.ts). */
  readonly closedImports = new Map<string, string>();
  private scopes: Map<string, VarInfo>[] = [];

  /** Class whose method is being generated (for `this`). */
  currentClass: TypeInfo | undefined;
  /** Inside a constructor: fields already assigned, turned into local variables. */
  ctorLocals: Set<string> | undefined;
  /** The object is built: the rest of the constructor reads it in the variable `this` (constructorCalls.ts). */
  builtThis = false;
  /** Variables mutated in the current function (so `mut` is only emitted when needed). */
  mutated = new WeakSet<object>();
  consumed = new WeakSet<object>();
  /** @noStd: doubles are printed as Rust prints them, without a support module. */
  plainDoubles = false;
  readonly iteratedAccess = new WeakMap<Expr, string>();
  reused = new WeakSet<Expr>();
  writes = new WeakSet<Expr>();
  /** `hasBreak`: the loop is labeled `'outer_N` (a break from a labeled block, or a try in its body). */
  readonly loops: { armDepth: number; update?: string; needsLabel: boolean; hasBreak: boolean; tries: number; stream?: string; label?: string }[] = [];
  /** Errors: where they start and which functions return a Result (see errors.ts). */
  errors: ErrorFlow = newErrorFlow();
  /** Try blocks being emitted, innermost last: `plain` blocks break with the error itself, not Err(error). */
  readonly tryLabels: { node: TryStmt; label: string; plain: boolean; returns?: "value" | "option" }[] = [];
  /** The current function returns Result<T, RustTsError>: `?` passes errors to its caller. */
  resultMode = false;
  /** Return type of the current function (to check `.try()`). */
  currentRet: Ty | undefined;
  /** Name of the current function (for error messages). */
  currentFn = "";
  inAsync = false;
  /** Inside an async generator: the type of the values it yields (asyncStreams.ts). */
  yieldTy: Ty | undefined;
  forwardsInput = false;
  closingYield = false;
  generatorResult?: { type: Ty; slot: string };
  /** Generators with finally blocks (generatorClose.ts), shared by the modules. */
  closing: import("./generatorClose.js").GeneratorClosing = { used: false };
  /** The async generator being emitted yields a value. */
  yielded = false;
  /** The program schedules timers: `main` runs in Tokio and waits for them (timers.ts). */
  timers = false;
  /** Call used as a statement: its value is discarded (`m.delete(k);`). */
  discarded: Expr | undefined;
  /** For each enclosing `switch`: number of loops open when it started (a `break` there ends the case). */
  readonly switches: number[] = [];
  /** Variables narrowed to a union variant (innermost last). */
  readonly narrowings: Narrowing[] = [];
  /** The union whose tag `e` reads (`s.kind`); provided by unions.ts, used by switchCovers. */
  tagUnion: ((e: Expr) => UnionInfo | undefined) | undefined;
  /** Union of each `switch (s.kind)`, recorded by the ownership pass (where every local is in scope). */
  readonly unionSwitches = new WeakMap<SwitchStmt, UnionInfo>();
  /** Nesting depth of `match` arms: inside an arm, `return` is only allowed as the last statement. */
  armDepth = 0;
  /** Collections the program iterates (`HashMap` / `HashSet`): rendered as insertion-ordered ones. */
  readonly iterated = new Set<string>();
  /** Statements after a destructuring `let` in its block (where its bindings live). */
  readonly following = new WeakMap<Stmt, Stmt[]>();
  /** Statements already emitted with the declaration before them (let-else guards). */
  readonly absorbed = new WeakSet<Stmt>();
  /** The variables read again after an arrow function that is stored (storedFunctions.ts). */
  readonly keptArrows = new WeakMap<object, Set<string>>();
  writtenCaptures = new WeakMap<object, Set<object>>();
  /** `rules.filter(f)` whose elements are only read: a list of borrows. */
  readonly lentFilters = new WeakSet<object>();
  /** Variables whose arrow function moves into an object. */
  readonly keptFunctions = new WeakSet<object>();
  readonly threadInputs = new WeakSet<object>();
  /** Indices computed before the change of their list, with their variable (indexOrder.ts). */
  readonly firstIndices = new Map<Expr, string>();
  /** The result types of the arrow functions that return a part of what they captured (staleCopies.ts). */
  readonly sharingArrows = new Set<string>();
  /** Inside a stored function that modifies an object or a list of its own (storedFunctions.ts). */
  callbackState = false;
  /** Its `const r = rows[i]`: the copy is only read, until `r` is stored or returned. */
  readonly stateLets = new WeakSet<Expr>();
  readonly storedCallbackUses = new WeakMap<Expr, ParamInfo>();
  /** Liveness of the variables captured by each `spawn` (from the ownership pass). */
  readonly spawns = new WeakMap<CallExpr, SpawnInfo>();
  /**
   * Emits a match arm block (provided by stmt.ts, to avoid a circular
   * dependency expr.ts ↔ stmt.ts). Returns unindented lines.
   */
  /** `callback`: the body of a callback, whose returns can come before the end; `label`: they leave a block of their own. */
  emitArmBlock: ((block: Block, resultTy: Ty | undefined, fails?: boolean, callback?: { label: boolean }) => string[]) | undefined;
  callbackReturn?: CallbackReturn;


  pushScope(): void {
    this.scopes.push(new Map());
  }
  popScope(): void {
    this.scopes.pop();
  }
  declare(name: string, info: VarInfo): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (!scope) throw new Error("no open scope");
    scope.set(name, info);
  }
  lookup(name: string): VarInfo | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const v = this.scopes[i]?.get(name);
      if (v) return v;
    }
    return undefined;
  }
  functionPath(name: string): string {
    const rust = this.importedFns.get(name)?.rust ?? rustName(name);
    // A different TS spelling can shadow the same snake_case Rust identifier.
    for (const scope of this.scopes) for (const v of scope.values())
      if (v.rustName === rust) return "self::" + rust;
    return rust;
  }
  freshName(base: string, avoid: Iterable<string> = []): string {
    const taken = new Set([...this.fns.keys()].map(name => this.importedFns.get(name)?.rust ?? rustName(name)));
    for (const name of avoid) taken.add(name);
    for (const scope of this.scopes) for (const v of scope.values()) taken.add(v.rustName);
    while (taken.has(base)) base += "_";
    return base;
  }

  /** Method `name` of the given class. */
  findMethod(typeName: string | undefined, name: string): MethodInfo | undefined {
    if (typeName) return this.types.get(typeName)?.methods.get(name);
    return undefined;
  }

}

/** Visits every expression in a block (including nested statements). */
export function forEachExpr(node: Block | Stmt[], visit: (e: Expr) => void): void {
  const visitExpr = (e: Expr): void => {
    visit(e);
    switch (e.kind) {
      case "ArrowExpr":
        if (e.body.kind === "Block") visitStmt(e.body);
        else visitExpr(e.body);
        break;
      case "ArrayExpr": e.items.forEach(item => visitExpr(item.value)); break;
      case "ObjectExpr": e.fields.forEach(field => visitExpr(field.value)); break;
      case "ObjectSpreadExpr": e.parts.forEach(part => visitExpr("spread" in part ? part.spread : part.value)); break;
      case "SpreadExpr": visitExpr(e.value); break;
      case "OptionalExpr": visitExpr(e.value); visitExpr(e.then); visitExpr(e.plain); break;
      case "TemplateExpr": e.spans.forEach(span => visitExpr(span.expr)); break;
      case "BinaryExpr": visitExpr(e.left); visitExpr(e.right); break;
      case "ConditionalExpr": visitExpr(e.test); visitExpr(e.then); visitExpr(e.else); break;
      case "UnaryExpr": visitExpr(e.operand); break;
      case "CastExpr": visitExpr(e.value); break;
      case "AssignExpr": visitExpr(e.target); visitExpr(e.value); break;
      case "CallExpr": visitExpr(e.callee); e.args.forEach(visitExpr); break;
      case "NewExpr": e.args.forEach(visitExpr); break;
      case "MemberExpr": visitExpr(e.object); break;
      case "IndexExpr": visitExpr(e.object); visitExpr(e.index); break;
      case "MatchExpr":
        visitExpr(e.subject);
        for (const arm of e.arms) {
          if (arm.guard) visitExpr(arm.guard);
          if (arm.body.kind === "Block") arm.body.body.forEach(visitStmt);
          else visitExpr(arm.body);
        }
        break;
      default: break;
    }
  };
  const visitStmt = (s: Stmt): void => {
    switch (s.kind) {
      case "LetDecl": if (s.init) visitExpr(s.init); break;
      case "ReturnStmt": if (s.value) visitExpr(s.value); break;
      case "ThrowStmt": visitExpr(s.message); break;
      case "IfStmt": visitExpr(s.test); visitStmt(s.then); if (s.else) visitStmt(s.else); break;
      case "LoopStmt":
        if (s.init) visitStmt(s.init);
        if (s.test) visitExpr(s.test);
        visitStmt(s.body);
        if (s.update) visitExpr(s.update);
        break;
      case "ForOfStmt": visitExpr(s.iterable); visitStmt(s.body); break;
      case "SwitchStmt":
        visitExpr(s.subject);
        for (const c of s.cases) {
          c.tests.forEach(visitExpr);
          c.body.forEach(visitStmt);
        }
        break;
      case "Block": s.body.forEach(visitStmt); break;
      case "TryStmt":
        visitStmt(s.block);
        if (s.handler) visitStmt(s.handler);
        if (s.finalizer) visitStmt(s.finalizer);
        break;
      case "ExprStmt": visitExpr(s.expr); break;
      case "YieldStmt": visitExpr(s.value); break;
      default: break; // nested declarations: ignored here
    }
  };
  (Array.isArray(node) ? node : node.body).forEach(visitStmt);
}

/** The mark of a file that imports exceljs, in `ctx.getters`. */
export const EXCEL_FILE = "$excel";

export function fail(message: string, pos: number, hint?: string): never {
  throw new CompileError(message, pos, hint);
}

export const mutators = new Set(["push", "pop", "set", "clear", "add", "delete", "shift", "unshift", "splice", "sort", "reverse", "fill", "copyWithin"]);
export const consumingMethods = new Set(["try", "unwrap", "unwrapOr", "expect"]);
