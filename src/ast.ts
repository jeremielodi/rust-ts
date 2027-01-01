// rust-ts AST. Every node carries `pos`: its offset in the source, used for error reporting.

// ---------- Comments ----------

/** A source comment, preserved in the generated Rust. */
export interface Comment {
  /** Raw text, delimiters included (a `//` line comment or a block comment). */
  text: string;
  pos: number;
  /** Column of the comment start (to re-indent multi-line block comments). */
  col: number;
  /** On the same line as the code before it: `x = 1; // note`. */
  trailing: boolean;
  /** Followed by a blank line in the source. */
  blankAfter: boolean;
}

/** Comments written before a node (and trailing comments of the code before it). */
export interface Layout { repr?: string; align?: number; packed?: boolean }

export interface Commented {
  comments?: Comment[];
  /** Comments placed after the node, on its last line (`x: int; // note`). */
  after?: Comment[];
}

// ---------- Types ----------

export type TypeNode = TypeRef | ArrayType | LiteralType | TupleType
  | { kind: "FunctionType"; args: TypeNode[]; result: TypeNode; pos: number };

/** `[int, string]` → `(i32, String)` */
export interface TupleType {
  kind: "TupleType";
  elems: TypeNode[];
  pos: number;
}

/** `int`, `string`, `Point`, `Result<int, string>` */
export interface TypeRef {
  kind: "TypeRef";
  /** `ReturnType<S["read"]>`: the method, whose owner is the only argument (codegen/projections.ts). */
  method?: string;
  name: string;
  args: TypeNode[];
  pos: number;
}

/** `int[]` */
export interface ArrayType {
  kind: "ArrayType";
  elem: TypeNode;
  pos: number;
}

/** `"circle"`: a string literal type, only allowed as the tag field of a union member. */
export interface LiteralType {
  kind: "LiteralType";
  value: string;
  pos: number;
}

export interface Param {
  optional?: boolean;
  defaultValue?: Expr;
  /** `({ id, name }: Row)`: a destructured parameter, named and destructured by destructuring.ts. */
  pattern?: BindingPattern;
  /** `...xs: int[]`: the last parameter receives the remaining arguments in an array (arraySpread.ts). */
  rest?: boolean;
  name: string;
  type: TypeNode | undefined;
  pos: number;
}

// ---------- Expressions ----------

export type Expr =
  | ArrowExpr
  | ObjectExpr
  | ObjectSpreadExpr
  | SpreadExpr
  | OptionalExpr
  | TemplateExpr
  /** `tuple`: a [key, value] pair, or the type written in `[a, b] as [A, B]` (entryPairs.ts). */
  | { kind: "ArrayExpr"; items: (Commented & { value: Expr })[]; endComments?: Comment[]; tuple?: true | TypeNode; pos: number }
  | Literal
  | RegexExpr
  | Identifier
  | ThisExpr
  | BinaryExpr
  | { kind: "CastExpr"; value: Expr; target: TypeNode; pos: number }
  | { kind: "ConditionalExpr"; test: Expr; then: Expr; else: Expr; pos: number }
  | UnaryExpr
  | AssignExpr
  | CallExpr
  | NewExpr
  | MemberExpr
  | { kind: "IndexExpr"; object: Expr; index: Expr; pos: number; optional?: boolean }
  | MatchExpr;

export interface ObjectExpr {
  kind: "ObjectExpr";
  fields: (Commented & { name: string; value: Expr; pos: number })[];
  endComments?: Comment[];
  pos: number;
}

/**
 * `...xs` in an array literal (`[id, ...cols]`) or among the arguments of a call
 * (`list.push(...more)`, a rest parameter): only these places accept it (arraySpread.ts).
 */
/**
 * `u?.name`: `then` reads `binding`, the value of `value` when it is set; the whole is
 * undefined otherwise. `plain` is the same chain without this `?.` (`u.name`), for a
 * value that is never undefined. Made from the `?.` links by optionalChain.ts.
 */
export interface OptionalExpr {
  kind: "OptionalExpr";
  value: Expr;
  binding: string;
  then: Expr;
  plain: Expr;
  pos: number;
}

export interface SpreadExpr {
  kind: "SpreadExpr";
  value: Expr;
  pos: number;
}

/** A spread in an object literal: `...user`, `...(admin && { role })`. */
export interface ObjectSpread extends Commented {
  spread: Expr;
  pos: number;
}

/**
 * `{ ...user, name, ...(admin && { role }) }`: an object literal with spreads, its parts in source
 * order. A separate kind, so that the readers of literal options refuse it (objectSpread.ts).
 */
export interface ObjectSpreadExpr {
  kind: "ObjectSpreadExpr";
  parts: (ObjectExpr["fields"][number] | ObjectSpread)[];
  /** `const { id, ...rest } = user`: the fields that the rest leaves out (codegen/restStructs.ts). */
  omit?: string[];
  endComments?: Comment[];
  pos: number;
}

/** Cooked literal fragments interleaved with interpolation expressions. */
export interface TemplateExpr {
  kind: "TemplateExpr";
  head: string;
  spans: (Commented & { expr: Expr; text: string })[];
  pos: number;
}

/** Inline callback or local closure. */
export interface ArrowExpr extends Commented {
  kind: "ArrowExpr";
  generatorExpression?: { name?: string; typeParams?: TypeParam[] };
  /** `async (req, res) => ...`: route handlers, and the top-level arrows. */
  async?: boolean;
  /** Given to a call: refused when its parameter takes no async function (codegen/asyncArguments.ts). */
  asyncArgument?: boolean;
  /** A top-level arrow that only a Rust function can hold: async, or with optional parameters. */
  lifted?: boolean;
  params: Param[];
  returnType?: TypeNode;
  body: Expr | Block;
  pos: number;
}

export interface Literal {
  kind: "Literal";
  /** bigint: `value` holds the decimal digits. */
  litKind: "number" | "string" | "boolean" | "bigint";
  value: number | string | boolean;
  /** Original source text (`1.50`, `0xff`): tells integers and decimals apart. */
  raw: string;
  pos: number;
}

/** `/^\d+$/g`: a regular expression literal, as written (regexSyntax.ts translates it). */
export interface RegexExpr {
  kind: "RegexExpr";
  pattern: string;
  flags: string;
  pos: number;
}

export interface Identifier {
  /** Source directory of a CommonJS __dirname reference, unless shadowed. */
  moduleDir?: string;
  kind: "Identifier";
  name: string;
  pos: number;
}

export interface ThisExpr {
  kind: "ThisExpr";
  pos: number;
}

export interface BinaryExpr {
  kind: "BinaryExpr";
  op: string; // , (expressionStatements.ts) + - * / % == != === !== < > <= >= && || ?? instanceof (`e instanceof Error`)
  left: Expr;
  right: Expr;
  pos: number;
  /** `const { page = 1 } = o` → `o.page ?? 1`: the default only applies when the value can be missing. */
  patternDefault?: boolean;
}

export interface UnaryExpr {
  kind: "UnaryExpr";
  op: string; // ! - +
  operand: Expr;
  pos: number;
}

export interface AssignExpr {
  kind: "AssignExpr";
  postfix?: boolean;
  /** `i++` gives the value before, `++i` the value after, where it is read (valueForms.ts). */
  gives?: "before" | "after";
  op: string; // = += -= *= /= %=
  target: Expr;
  value: Expr;
  pos: number;
}

export interface CallExpr {
  awaited?: boolean;
  /** `list.slice(n)` made for `const [first, ...rest] = list` (destructuring.ts). */
  restSlice?: boolean;
  /** `cb?.(x)`, until optionalChain.ts lowers the chain. */
  optional?: boolean;
  /** Populated for resolved function calls during compilation, after generic inference. */
  binding?: {
    kind: "function" | "import" | "namespace" | "local";
    name: string;
    source?: string;
    params: { type: string; mode: "ref" | "mut" | "owned" | "copy" }[];
    result: string;
  };
  typeArgs?: TypeNode[];
  kind: "CallExpr";
  callee: Expr;
  args: Expr[];
  pos: number;
}

/** `new Point(1, 2)` → `Point::new(1, 2)` */
export interface NewExpr {
  kind: "NewExpr";
  pgIdleError?: ArrowExpr;
  className: string;
  /** `Array.from({ length: n }, f)`: a negative length gives an empty array (arrayLengths.ts). */
  anyLength?: boolean;
  /** `new Map<string, int>()` → [string, int] */
  typeArgs?: TypeNode[];
  args: Expr[];
  pos: number;
}

/**
 * `match(r, { Ok: (v) => ..., Err: (e) => { ... }, _: () => ... })` — valid TypeScript
 * (a call with an object of arrow functions), translated to `match r { ... }`.
 */
export interface MatchExpr {
  kind: "MatchExpr";
  subject: Expr;
  arms: MatchArm[];
  pos: number;
  /** Comments after the last arm, before the closing `}`. */
  endComments?: Comment[];
}

export interface MatchArm extends Commented {
  pattern: Pattern;
  /** `when(n => n > 10, n => ...)`: the arm applies only when this test holds (matchArms.ts). */
  guard?: Expr;
  /** Arrow function body: an expression, or a block whose final `return` gives the arm's value. */
  body: Expr | Block;
  pos: number;
}

/** `like(...)`: what a value must look like, with the names given to its parts (likeArms.ts). */
export type Shape = { pos: number; binding?: string } & (
  | { test: "any" }
  | { test: "literal"; literal: Literal }
  /** `Color.Red`, a member of an enum. */
  | { test: "member"; owner: string; member: string }
  /** `undefined`: an optional value that is missing. */
  | { test: "none" }
  /** `range(1, 9)` */
  | { test: "range"; first: Literal; last: Literal }
  /** `oneOf(["a", "b"])` */
  | { test: "choice"; options: Shape[] }
  | { test: "list"; items: Shape[]; rest?: { index: number; binding?: string };
      /** `([a, b]) =>` where the pattern has `_`: names the parts of a tuple, or of an array of a fixed size. */
      named?: boolean }
  | { test: "fields"; fields: { key: string; shape: Shape }[] });

export type Pattern =
  | { kind: "ShapePattern"; shape: Shape }
  | { kind: "ListPattern"; test: "range" | "oneOf" | "otherwise"; values: Literal[]; binding?: string }
  /** `Some: (x) =>`, `None: () =>`, `Ok: (v) =>`, `Err: (e) =>` */
  | { kind: "VariantPattern"; variant: "Some" | "None" | "Ok" | "Err"; binding: string | undefined;
      /** `Ok: { Some: (x) => ... }`: the pattern of the value inside, in place of a binding. */
      inner?: Pattern }
  /** `1: () =>`, `"abc": () =>`, `true: () =>` */
  | { kind: "LiteralPattern"; literal: Literal }
  /** `_: () =>` or `_: (x) =>` (binds the whole value) */
  | { kind: "WildcardPattern"; binding: string | undefined };

export interface MemberExpr {
  kind: "MemberExpr";
  object: Expr;
  property: string;
  pos: number;
  /** `req.user!.id`: the object is an optional value, asserted to be set. */
  nonNull?: boolean;
  /** `u?.name`, until optionalChain.ts lowers the chain. */
  optional?: boolean;
  /** Read by the class itself (codegen/iterables.ts): private members are allowed. */
  delegated?: boolean;
}

// ---------- Statements ----------

export type Stmt =
  | FnDecl
  | LetDecl
  | InterfaceDecl
  | KindDecl
  | ClassDecl
  | ReturnStmt
  | ThrowStmt
  | TryStmt
  | IfStmt
  | LoopStmt
  | ForOfStmt
  | (Commented & { kind: "LoopControl"; op: "break" | "continue"; pos: number;
      /** `break outer`: the label, and the loops left before the one it names (labels.ts). */
      label?: string; levels?: number })
  | Block
  | EnumDecl
  | UnionDecl
  | SwitchStmt
  | ExprStmt
  | YieldStmt;

/** `yield value;` in an `async function*` (asyncStreams.ts). */
export interface YieldStmt extends Commented {
  kind: "YieldStmt";
  value: Expr;
  /** The generator returns from this yield when its loop stops early (generatorClose.ts). */
  closes?: boolean;
  pos: number;
}

/**
 * `throw new Error(message)` (or TypeError, RangeError, SyntaxError), and `throw e` of a
 * caught error (`rethrow`: then `message` is the identifier `e`).
 */
export interface ThrowStmt extends Commented {
  kind: "ThrowStmt";
  message: Expr;
  /** Class of the new error: "Error", "TypeError"... */
  name: string;
  rethrow?: boolean;
  /** `process.exit(message);`, or with the code of process.exitCode (processExit.ts). */
  exit?: "code" | "current";
  pos: number;
}

/**
 * `try { } catch (e) { }` or `try { } finally { }`: exactly one of `handler` and `finalizer`.
 * The parser turns try/catch/finally into `try { try { } catch (e) { } } finally { }`.
 */
export interface TryStmt extends Commented {
  kind: "TryStmt";
  block: Block;
  /** The error variable of `catch (e)`; absent for `catch { }`. */
  param?: string;
  handler?: Block;
  finalizer?: Block;
  /** Around the body of an Express handler: its errors go to app.use((err, req, res, next) => ...) (expressThrown.ts). */
  implicit?: boolean;
  pos: number;
}

export interface LoopStmt extends Commented {
  kind: "LoopStmt";
  init?: LetDecl | ExprStmt;
  test?: Expr;
  update?: Expr;
  body: Stmt;
  /** `outer:` (labels.ts). */
  label?: string;
  pos: number;
}

export interface ForOfStmt extends Commented {
  kind: "ForOfStmt";
  /** Empty when `pattern` is set. */
  name: string;
  /** `for (const [k, v] of m)` */
  pattern?: BindingPattern;
  mutable: boolean;
  iterable: Expr;
  body: Stmt;
  /** `for await (const x of stream)` (asyncStreams.ts). */
  await?: boolean;
  /** `yield* source`: the loop that yields the values of another generator, asynchronous or not. */
  delegate?: boolean;
  /** `for (using r of open())`: each value is disposed at the end of its iteration. */
  using?: boolean;
  label?: string;
  pos: number;
}

/** The names a module exports from another one; without names, all of them (`export *`). */
export interface Reexport {
  source: string;
  names?: { name: string; exported: string; pos: number }[];
  /** `export type { T } from "./a"`: the module is not evaluated. */
  typeOnly?: boolean;
  pos: number;
}

export interface ImportDecl extends Commented {
  kind: "ImportDecl";
  source: string;
  bindings: { name: string; local: string; typeOnly: boolean; pos: number; via?: string }[];
  pos: number;
}

export interface Program {
  hasGeneratorExpressions?: boolean;
  /** Where async arrow functions are given to calls (codegen/asyncArguments.ts). */
  asyncArguments?: number[];
  noStd?: boolean;
  namespaces?: { name: string; exported: boolean; pos: number; program: Program }[];
  imports?: ImportDecl[];
  /** `export { f } from "./a"`, `export * from "./a"` (reexports.ts). */
  reexports?: Reexport[];
  kind: "Program";
  body: Stmt[];
  /** Comments after the last statement. */
  endComments?: Comment[];
}

export interface TypeParam {
  name: string;
  /** `N extends number`: the size of an array (codegen/constGenerics.ts). */
  const?: boolean;
  /** `A extends Display[]`: the types of a rest parameter (variadics.ts). */
  variadic?: boolean;
  /** Printed with `Display`, as JavaScript shows a text, and not with `Debug`. */
  printed?: boolean;
  /** `F extends Kind`: stands for a type constructor (codegen/kinds.ts). */
  kind?: boolean;
  associated?: boolean;
  /** `@lends Item`: the implementations return a borrow of themselves (codegen/lending.ts). */
  lends?: boolean;
  /** An implementation lends a subarray: arrays are lent as slices. */
  slices?: boolean;
  /** A generic class holds a lending value: rustc needs `'static` on the bounds (codegen/lending.ts). */
  held?: boolean;
  bounds?: string[];
  /** The full reference of each bound that has type arguments (`Source<int>`), aligned with bounds. */
  boundTypes?: (TypeNode | undefined)[];
  pos: number;
}

export interface FnDecl extends Commented {
  /** `@const`: a Rust `const fn` (constFunctions.ts). */
  constant?: boolean;
  cAbi?: "import" | "export";
  link?: string;
  /** Target trait of a generic @blanket function. */
  blanket?: string;
  async?: boolean;
  /** `async function* name(): AsyncGenerator<T>`: gives a stream of T (asyncStreams.ts). */
  generator?: boolean;
  /** A top-level test is a zero-argument function run by the Rust test harness. */
  testName?: string;
  typeParams?: TypeParam[];
  kind: "FnDecl";
  name: string;
  params: Param[];
  returnType: TypeNode | undefined;
  body: Block;
  exported: boolean;
  pos: number;
}

/** A name bound by a destructuring pattern. */
export interface Binding {
  name: string;
  pos: number;
  /** `{ page = 1 }`: until destructuring.ts turns it into `o.page ?? 1`. */
  default?: Expr;
  /** `{ row: { id } }`: a nested pattern (`name` is empty), until destructuring.ts names its value. */
  pattern?: BindingPattern;
}

/** `[a, , b]` (tuple or array) or `{ x, y: other }` (struct fields). */
export type BindingPattern =
  /** `rest`: `[first, ...rest]`, until destructuring.ts turns it into `list.slice(1)`. */
  | { kind: "ArrayPattern"; elems: (Binding | undefined)[]; rest?: Binding; pos: number }
  | { kind: "ObjectPattern"; props: (Binding & { key: string })[]; pos: number;
      /** `{ id, ...rest }`: the other fields, in a struct of their own (restProperties.ts). */
      rest?: Binding };

export interface LetDecl extends Commented {
  /** `@const` above a local variable: rustc computes it (constTexts.ts). */
  constant?: boolean;
  patternConstant?: boolean;
  /** A static field of a class (codegen/staticFields.ts). */
  staticField?: { read: boolean };
  /** Temporary for an object rest on a possible Express request body. */
  restBody?: boolean;
  using?: boolean;
  /** `let x: T | undefined;`: the value undefined is not written. */
  unset?: boolean;
  kind: "LetDecl";
  /** Empty when `pattern` is set. */
  name: string;
  /** `const [a, b] = pair;` / `const { x, y } = point;` */
  pattern?: BindingPattern;
  type: TypeNode | undefined;
  init: Expr | undefined;
  /** `let` → true (mutable); `const` → false. */
  mutable: boolean;
  /**
   * `export const router = ...`; `export default value;` is an exported LetDecl named
   * `default`. Only Express routers and controllers can be exported values yet.
   */
  exported?: boolean;
  pos: number;
}

export interface FieldDecl extends Commented {
  name: string;
  type: TypeNode | undefined;
  optional: boolean;
  init: Expr | undefined;
  isPrivate: boolean;
  readonly?: boolean;
  pos: number;
}

export interface MethodDecl extends Commented {
  typeParams?: TypeParam[];
  name: string;
  params: Param[];
  returnType: TypeNode | undefined;
  /** Absent for a method signature inside an interface. */
  body: Block | undefined;
  isStatic: boolean;
  isPrivate: boolean;
  /** `async findAll(): Promise<T> { ... }`, or a route handler of a controller class (asyncMethods.ts). */
  async?: boolean;
  /** `*walk(): Generator<T> { ... }`, until codegen/iterables.ts makes a generator function of it. */
  generator?: boolean;
  /** `get total(): int { ... }` (codegen/getters.ts). */
  getter?: boolean;
  /** `set total(value: int) { ... }`: the property that it sets (codegen/setters.ts). */
  setter?: string;
  pos: number;
}

/** `interface ListOf extends Kind { readonly type: this["T"][]; }` → `type ListOf<T> = Vec<T>;` (codegen/kinds.ts). */
export interface KindDecl extends Commented {
  kind: "KindDecl";
  name: string;
  typeParams?: TypeParam[];
  /** The type, where `this["T"]` is a TypeRef of that name. */
  type: TypeNode;
  exported: boolean;
  pos: number;
}

/** Fields only → struct; methods only → trait (decided during codegen). */
export interface DeriveOptions {
  names: string[];
  /** The attributes of a derive macro, as Rust writes them (crateDerives.ts). */
  attributes?: string[];
  error?: string;
  rename?: string;
  command?: string;
}

export interface InterfaceDecl extends Commented {
  derive?: DeriveOptions;
  layout?: Layout;
  abstractBase?: boolean;
  typeParams?: TypeParam[];
  kind: "InterfaceDecl";
  name: string;
  fields: FieldDecl[];
  methods: MethodDecl[];
  exported: boolean;
  pos: number;
  /** Comments before the closing `}`. */
  endComments?: Comment[];
  /**
   * `declare global { namespace Express { interface Request { user?: User } } }`:
   * the fields that middleware sets on the request (expressMiddleware.ts).
   */
  expressRequest?: boolean;
  /** The layers of app.use create it empty: it derives Default (expressLayers.ts). */
  requestDefault?: boolean;
  /** `interface HttpError extends Error { ... }`: fields of errors (codegen/errorFields.ts). */
  error?: boolean;
}

export interface ClassDecl extends Commented {
  derive?: DeriveOptions;
  layout?: Layout;
  base?: string;
  typeParams?: TypeParam[];
  kind: "ClassDecl";
  name: string;
  implements: TypeRef[];
  fields: FieldDecl[];
  /** `static next = 1`, until codegen/staticFields.ts makes constants and atomics of them. */
  statics?: FieldDecl[];
  ctor: MethodDecl | undefined;
  methods: MethodDecl[];
  exported: boolean;
  pos: number;
  /** Comments before the closing `}`. */
  endComments?: Comment[];
}

export interface ReturnStmt extends Commented {
  kind: "ReturnStmt";
  value: Expr | undefined;
  pos: number;
}

export interface IfStmt extends Commented {
  kind: "IfStmt";
  test: Expr;
  then: Stmt;
  else: Stmt | undefined;
  pos: number;
}

export interface Contract extends Commented {
  kind: "requires" | "ensures";
  result?: Param;
  condition: Expr;
  source: string;
  pos: number;
}

export interface Block extends Commented {
  kind: "Block";
  contracts?: Contract[];
  body: Stmt[];
  pos: number;
  /** Comments before the closing `}`. */
  endComments?: Comment[];
}

export interface ExprStmt extends Commented {
  kind: "ExprStmt";
  expr: Expr;
  pos: number;
}

/** `enum Color { Red, Green = 5 }` or `enum Mode { Fast = "fast" }` → Rust `enum`. */
export interface EnumDecl extends Commented {
  derive?: DeriveOptions;
  layout?: Layout;
  kind: "EnumDecl";
  name: string;
  members: EnumMember[];
  exported: boolean;
  /** Comments before the closing `}`. */
  endComments?: Comment[];
  pos: number;
}

export interface EnumMember extends Commented {
  name: string;
  /** Explicit initializer: a number (possibly negative) or a string. */
  value?: number | string;
  pos: number;
}

/**
 * `type Shape = { kind: "circle"; r: double } | Rect;` (a discriminated union) → Rust `enum` with data.
 * Inline members become struct variants, named interfaces become tuple variants wrapping the struct.
 */
export interface UnionDecl extends Commented {
  derive?: DeriveOptions;
  layout?: Layout;
  kind: "UnionDecl";
  name: string;
  members: UnionMember[];
  exported: boolean;
  pos: number;
}

/** A named interface (`ref`) or an inline object type (`fields`, tag field included). */
export interface UnionMember extends Commented {
  ref?: string;
  /** `string` of `type Id = string | int;` (primitiveUnions.ts). */
  primitive?: TypeNode;
  fields?: FieldDecl[];
  /** Comments before the closing `}` of an inline member. */
  endComments?: Comment[];
  pos: number;
}

/** `switch (x) { case A: ...; break; default: ... }` → `match x { A => ..., _ => ... }`. */
export interface SwitchStmt extends Commented {
  kind: "SwitchStmt";
  subject: Expr;
  cases: SwitchCase[];
  endComments?: Comment[];
  pos: number;
}

/** Consecutive labels sharing one body: `case A: case B: body` → `A | B => body`. */
export interface SwitchCase extends Commented {
  /** Values of the `case` labels (empty for a lone `default:`). */
  tests: Expr[];
  isDefault: boolean;
  body: Stmt[];
  pos: number;
}
