// Oxc owns TypeScript syntax. Lower only the subset with defined rust-ts semantics.
import { awaitedChain } from "./awaitedChains.js";
import { parseSync, rawTransferSupported, type Comment as OxcComment } from "oxc-parser";
import { dirname, resolve } from "node:path";
import type * as O from "oxc-parser";
import type {
  ArrowExpr, Binding, BindingPattern, Block, ClassDecl, Commented, Contract, EnumDecl, EnumMember, Expr, FieldDecl, InterfaceDecl, KindDecl, TypeParam, SwitchCase, SwitchStmt, UnionDecl, UnionMember,
  LetDecl, Literal, MatchArm, MatchExpr, MethodDecl, ObjectExpr, ObjectSpreadExpr, Param, Pattern, Program, Stmt, TypeNode,
} from "./ast.js";
import { CompileError } from "./diagnostics.js";
import { expandVariadics } from "./variadics.js";
import { readDerives } from "./derives.js";
import { readLayout } from "./layout.js";
import { SourceComments } from "./sourceComments.js";
import { syntaxError } from "./oxcDiagnostics.js";
import { lowerOptionalChain } from "./optionalChain.js";
import { expandPromises } from "./promiseExecutors.js";
import { lowerBoolean } from "./booleanCalls.js";
import { stringifyArguments } from "./jsonCalls.js";
import { computedObject, isExchange, keysOf, lowerExchange } from "./objectForms.js";
import { exitStatement, lowerDiscarded } from "./expressionStatements.js";
import { lowerGroups } from "./groups.js";
import { lowerArrayLength } from "./arrayLengths.js";
import { Labels } from "./labels.js";
import { plainConstructor } from "./parameterProperties.js";
import { setterMethod } from "./setterNames.js";
import { isAssignedDefault, isFresh, lowerAssignedDefault } from "./assignedDefaults.js";
import { doWhile } from "./doWhile.js";
import { lowerEntries, lowerTupleCast } from "./entryPairs.js";
import { SLEEP, lowerPromiseAll, promiseArrows, sleepDelay } from "./promises.js";
import { lowerDestructuring } from "./destructuring.js";
import { expandNamespaceImports, namespaceMember, referencedNames } from "./namespaceImports.js";
import { exportLocals, sourcedReexport } from "./reexports.js";
import { SQL_VALUE, sqlValueAliases, sqlValueUnion } from "./sqlUnion.js";
import { WORD_TYPE, wordNames, wordUnion, type WordNames } from "./wordUnion.js";
import { patternLinker } from "./patternConstants.js";
import { armName, isStructuredArm, listArms, structuredArms, type ArmLowering } from "./matchArms.js";
import { nonNullTarget } from "./nonNull.js";
import { ASYNC_DISPOSE, disposeAfter, splitDeclarations } from "./declarations.js";
import { renameRustNames } from "./rustNames.js";
import { RECEIVED, splitYield } from "./sentValues.js";
import { generatorReturnType, shortGenerator, yieldStatement } from "./asyncGenerators.js";

export function parse(source: string, file = "input.ts", deferPatterns = false): Program {
  const result = parseSync(file, source, {
    lang: "ts", sourceType: "module", preserveParens: false,
    showSemanticErrors: true, rawTransfer: rawTransferSupported(),
  });
  const error = result.errors[0];
  if (error) throw syntaxError(source, error);
  expandNamespaceImports(result.program);
  renameRustNames(result.program);
  if (source.includes("new Promise")) expandPromises(result.program);
  return lowerDestructuring(new Lowering(source, result.comments, dirname(resolve(file)), result.program, deferPatterns).program());
}

type Statement = O.Statement | O.Directive;

function isTest(s: Statement): s is O.ExpressionStatement & { expression: O.CallExpression } {
  return s.type === "ExpressionStatement" && s.expression.type === "CallExpression" &&
    s.expression.callee.type === "Identifier" && s.expression.callee.name === "test";
}

function bindsTest(body: O.Program["body"]): boolean {
  return body.some(s => {
    if (s.type === "ImportDeclaration") return s.specifiers.some(b => b.local.name === "test");
    const d = s.type === "ExportNamedDeclaration" ? s.declaration : s;
    if (d?.type === "VariableDeclaration") return d.declarations.some(v => v.id.type === "Identifier" && v.id.name === "test");
    return d?.type === "FunctionDeclaration" && d.id?.name === "test";
  });
}

/** Discovery only inspects top-level calls. Strings, comments and imported test frameworks do not count. */
export function hasTests(source: string, file: string): boolean {
  if (!source.includes("test")) return false;
  const { program, errors } = parseSync(file, source, { lang: "ts", sourceType: "module" });
  // A fatal syntax error can leave Oxc with an empty program. Let the full
  // parser diagnose the broken suite instead of silently skipping its file.
  if (errors.length && !program.body.length && /(?:^|[;}])\s*test\s*\(/m.test(source)) return true;
  return !bindsTest(program.body) && program.body.some(isTest);
}
/** `interface Kind`, or an import of that name. */
function declaresKind(body: O.Program["body"]): boolean {
  return body.some(s => {
    if (s.type === "ImportDeclaration") return s.specifiers.some(b => b.local.name === "Kind");
    const d = s.type === "ExportNamedDeclaration" ? s.declaration : s;
    return !!d && "id" in d && d.id?.type === "Identifier" && d.id.name === "Kind";
  });
}

type FunctionLike = O.Function | O.TSMethodSignature | O.ArrowFunctionExpression;
const binary = new Set(["+", "-", "*", "/", "%", "==", "!=", "===", "!==", "<", ">", "<=", ">=", "&&", "||", "??", "in",
  "&", "|", "^", "<<", ">>", ">>>"]);
const assignments = new Set(["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>=", ">>>="]);
/** Error classes a program can throw and test with instanceof. */
export const ERROR_CLASSES = new Set(["Error", "TypeError", "RangeError", "SyntaxError"]);

function fail(node: O.Span, message: string, hint?: string): never {
  throw new CompileError(message, node.start, hint);
}

function unsupported(node: O.Span & { type: string }): never {
  fail(node, "TypeScript syntax not supported by rust-ts: " + node.type);
}

function named(key: O.PropertyKey): string {
  if (key.type === "Identifier") return key.name;
  if (key.type === "Literal" && typeof key.value === "string") return key.value;
  return fail(key, "field name expected", "use an identifier or a string");
}

function returnType(t?: TypeNode): TypeNode | undefined {
  return t?.kind === "TypeRef" && t.name === "void" ? undefined : t;
}

/** The SQL value aliases of the file being lowered (sqlUnion.ts). */
let sqlAliases = new Set<string>();
/** The file declares its own Kind, which is not the one of the prelude (codegen/kinds.ts). */
let ownKind = false;
/** What the file imports from docx (wordUnion.ts). */
let word: WordNames = { imported: new Set(), aliases: new Set() };
/** The type of a kind is being read. */
let inKind = false;
/** A bound is being read: `unknown` leaves an associated type open (codegen/projections.ts). */
let inBound = false;
/** The file imports pg: its unions of primitive types are SQL values. */
let sqlEnabled = false;

function typeNode(n: O.TSType): TypeNode {
  const pos = n.start;
  switch (n.type) {
    case "TSFunctionType": {
      if (n.typeParameters) return unsupported(n);
      const args = n.params.map(p => {
        if (p.type !== "Identifier" || !p.typeAnnotation || p.optional) return unsupported(p);
        return typeNode(p.typeAnnotation.typeAnnotation);
      });
      return { kind: "FunctionType", args, result: typeNode(n.returnType.typeAnnotation), pos };
    }
    case "TSTypeReference": {
      // `pg.Pool`: a type of a default import, resolved by the package's adapter.
      const name = n.typeName.type === "Identifier" ? n.typeName.name
        : n.typeName.type === "TSQualifiedName" && n.typeName.left.type === "Identifier" ? n.typeName.left.name + "." + n.typeName.right.name
        // Express.Multer.File: the files of multer (expressMulter.ts).
        : n.typeName.type === "TSQualifiedName" && n.typeName.left.type === "TSQualifiedName" && n.typeName.left.left.type === "Identifier" &&
          n.typeName.left.left.name === "Express" ? "Express." + n.typeName.left.right.name + "." + n.typeName.right.name
        : undefined;
      if (!name) return unsupported(n.typeName);
      if (name === "ReadonlyArray" && n.typeArguments?.params.length === 1) return { kind: "ArrayType", elem: typeNode(n.typeArguments.params[0]!), pos };
      // ReturnType<S["read"]>: an associated type (codegen/projections.ts).
      const member = name === "ReturnType" && n.typeArguments?.params.length === 1 ? n.typeArguments.params[0] : undefined;
      if (member?.type === "TSIndexedAccessType" && member.indexType.type === "TSLiteralType" && member.indexType.literal.type === "Literal" &&
          typeof member.indexType.literal.value === "string")
        return { kind: "TypeRef", name, method: member.indexType.literal.value, args: [typeNode(member.objectType)], pos };
      // `SqlValue[]` with `type SqlValue = string | int` (sqlUnion.ts).
      if (word.aliases.has(name) && !n.typeArguments) return { kind: "TypeRef", name: WORD_TYPE, args: [], pos };
      if (sqlAliases.has(name) && !n.typeArguments) return { kind: "TypeRef", name: SQL_VALUE, args: [], pos };
      return { kind: "TypeRef", name, args: n.typeArguments?.params.map(typeNode) ?? [], pos };
    }
    // readonly T[]: TypeScript checks that nothing writes to it.
    case "TSTypeOperator":
      if (n.operator !== "readonly") return unsupported(n);
      return typeNode(n.typeAnnotation);
    case "TSArrayType": return { kind: "ArrayType", elem: typeNode(n.elementType), pos };
    case "TSTupleType":
      return { kind: "TupleType", pos, elems: n.elementTypes.map(t => {
        if (t.type === "TSOptionalType" || t.type === "TSRestType" || t.type === "TSNamedTupleMember")
          return fail(t, "optional, rest and named tuple elements are not supported", "write the element types: [int, string]");
        return typeNode(t);
      }) };
    case "TSBigIntKeyword": return { kind: "TypeRef", name: "bigint", args: [], pos: n.start };
    case "TSNumberKeyword": case "TSStringKeyword": case "TSBooleanKeyword": case "TSVoidKeyword":
      return { kind: "TypeRef", name: n.type.slice(2, -7).toLowerCase(), args: [], pos };
    case "TSUnknownKeyword":
      if (inBound) return { kind: "TypeRef", name: "unknown", args: [], pos };
      // falls through
    case "TSAnyKeyword": case "TSNullKeyword": case "TSUndefinedKeyword":
      return fail(n, "the type `" + n.type.slice(2, -7).toLowerCase() + "` is not allowed in rust-ts",
        "use a precise type or Option<T>");
    case "TSIntersectionType":
      return fail(n, "no `&` in rust-ts source", "write just the type: the compiler chooses the borrow");
    case "TSLiteralType":
      if (n.literal.type === "Literal" && typeof n.literal.value === "string") return { kind: "LiteralType", value: n.literal.value, pos };
      if (n.literal.type === "Literal" && typeof n.literal.value === "number" && Number.isInteger(n.literal.value))
        return { kind: "TypeRef", name: String(n.literal.value), args: [], pos };
      return fail(n, "only string literal types are supported, as the tag of a union member", 'e.g. kind: "circle"');
    case "TSUnionType":
      // `(string | int | undefined)[]`: the parameters of a computed SQL query (sqlUnion.ts).
      if (word.imported.size && wordUnion(n, word)) return { kind: "TypeRef", name: WORD_TYPE, args: [], pos };
      if (sqlEnabled && sqlValueUnion(n)) return { kind: "TypeRef", name: SQL_VALUE, args: [], pos };
      // `T | undefined` → Option<T>.
      if (n.types.length === 2 && n.types.some(t => t.type === "TSUndefinedKeyword")) {
        const value = n.types.find(t => t.type !== "TSUndefinedKeyword")!;
        if (value.type !== "TSNullKeyword")
          return { kind: "TypeRef", name: "Option", args: [typeNode(value)], pos };
      }
      if (n.types.some(t => t.type === "TSNullKeyword" || t.type === "TSUndefinedKeyword"))
        return fail(n, "`null` and `undefined` are not allowed in rust-ts", "for a missing value, use Option<T>");
      if (primitiveUnion(n)) return fail(n, "unions of primitive types are not supported yet", "declare it with a name: type Id = string | int;");
      return fail(n, "a union type must be declared with a name", 'type Shape = { kind: "circle"; r: double } | { kind: "rect"; w: double };');
    case "TSTypeLiteral": {
      // { [fieldname: string]: Express.Multer.File[] }: the files of upload.fields (expressMulter.ts).
      const [index] = n.members;
      const key = index?.type === "TSIndexSignature" && index.parameters.length === 1 ? index.parameters[0]!.typeAnnotation?.typeAnnotation : undefined;
      if (n.members.length === 1 && index?.type === "TSIndexSignature" && key?.type === "TSStringKeyword" && !index.readonly)
        return { kind: "TypeRef", name: INDEX_TYPE, args: [{ kind: "TypeRef", name: "string", args: [], pos }, typeNode(index.typeAnnotation.typeAnnotation)], pos };
      return fail(n, "an object type must be declared with a name", "declare an interface, or a union: type Shape = { ... } | { ... };");
    }
    case "TSIndexedAccessType":
      // this["T"]: the argument of a kind (codegen/kinds.ts).
      if (n.objectType.type === "TSThisType" && n.indexType.type === "TSLiteralType" && n.indexType.literal.type === "Literal" &&
          n.indexType.literal.value === "T") {
        if (!inKind) fail(n, 'this["T"] is the argument of a kind', 'interface ListOf extends Kind { readonly type: this["T"][]; }');
        return { kind: "TypeRef", name: KIND_ARGUMENT, args: [], pos };
      }
      return unsupported(n);
    default: return unsupported(n);
  }
}

/** The name of an index signature type, { [key: string]: T }: its arguments are string and T. */
export const INDEX_TYPE = "{ [key: string]: T }";

/** The argument of a kind, as its declaration writes it (codegen/kinds.ts). */
export const KIND_ARGUMENT = 'this["T"]';

const PRIMITIVES = new Set(["number", "int", "long", "short", "byte", "float", "double", "boolean", "bool", "char", "string"]);

/** `string | int` of a named type: members told apart by typeof (no literal types). */
function primitiveMembers(n: O.TSUnionType): O.TSType[] | undefined {
  const ok = n.types.every(t => (t.type.endsWith("Keyword") && !["TSNullKeyword", "TSUndefinedKeyword", "TSVoidKeyword", "TSAnyKeyword", "TSUnknownKeyword", "TSNeverKeyword"].includes(t.type)) ||
    (t.type === "TSTypeReference" && t.typeName.type === "Identifier" && PRIMITIVES.has(t.typeName.name) && !t.typeArguments));
  return ok ? n.types : undefined;
}

/** `int | string`: no tag to tell the members apart. */
function primitiveUnion(n: O.TSUnionType): boolean {
  return n.types.every(t => t.type.endsWith("Keyword") || t.type === "TSLiteralType" ||
    (t.type === "TSTypeReference" && t.typeName.type === "Identifier" && PRIMITIVES.has(t.typeName.name)));
}

/** `[a, , b]` or `{ x, y: other, page = 1, row: { id } }`: no rest (destructuring.ts lowers the rest). */
function bindingPattern(p: O.BindingPattern, lower: (e: O.Expression) => Expr): BindingPattern {
  const name = (b: O.BindingPattern | null): Binding | undefined => {
    if (!b) return undefined;
    if (b.type === "AssignmentPattern") {
      const inner = name(b.left)!;
      if (inner.pattern) return fail(b, "a default value for a nested pattern is not supported yet", "destructure in two steps");
      return { ...inner, default: lower(b.right) };
    }
    if (b.type === "ObjectPattern" || b.type === "ArrayPattern") return { name: "", pos: b.start, pattern: bindingPattern(b, lower) };
    if (b.type !== "Identifier") return fail(b, "unsupported destructuring pattern");
    return { name: b.name, pos: b.start };
  };
  if (p.type === "ArrayPattern") {
    const last = p.elements.at(-1);
    // [first, ...rest]: destructuring.ts turns the rest into list.slice(1).
    const rest = last?.type === "RestElement" ? name(last.argument) : undefined;
    if (rest?.pattern || rest?.default) fail(p, "the rest of an array pattern is a plain name", "[first, ...rest]");
    return { kind: "ArrayPattern", pos: p.start, ...(rest && { rest }), elems: p.elements.slice(0, rest ? -1 : undefined).map(el => {
      if (el?.type === "RestElement") return fail(el, "rest elements in destructuring are not supported", "use slice() or index the elements");
      return name(el);
    }) };
  }
  if (p.type === "ObjectPattern") {
    // { id, ...rest }: destructuring.ts gives the other fields to rest (restProperties.ts).
    const last = p.properties.at(-1);
    const rest = last?.type === "RestElement" ? name(last.argument) : undefined;
    if (rest?.pattern || rest?.default) fail(p, "the rest of an object pattern is a plain name", "{ id, ...rest }");
    return { kind: "ObjectPattern", pos: p.start, ...(rest && { rest }), props: p.properties.slice(0, rest ? -1 : undefined).map(prop => {
      if (prop.type === "RestElement") return fail(prop, "rest properties in destructuring are not supported", "list the fields");
      if (prop.computed) return unsupported(prop);
      return { key: named(prop.key), ...name(prop.value)! };
    }) };
  }
  return fail(p, "unsupported destructuring pattern");
}

function annotation(a?: O.TSTypeAnnotation | null): TypeNode | undefined {
  return a ? typeNode(a.typeAnnotation) : undefined;
}

function generics(list: O.TSTypeParameterDeclaration | null | undefined) {
  if (!list) return {};
  const names = new Set<string>();
  const typeParams = list.params.map((p): TypeParam => {
    const name = p.name.name;
    if (names.has(name)) fail(p, "duplicate type parameter " + name);
    names.add(name);
    if (p.default || p.const || p.in || p.out) return unsupported(p);
    // N extends number: a size (codegen/constGenerics.ts).
    if (p.constraint?.type === "TSNumberKeyword") return { name, pos: p.start, const: true };
    const bounds = new Set<string>();
    const boundTypes: (TypeNode | undefined)[] = [];
    function addBound(bound: O.TSType): void {
      if (bound.type === "TSIntersectionType") return bound.types.forEach(addBound);
      if (bound.type !== "TSTypeReference" || bound.typeName.type !== "Identifier")
        fail(bound, "a type parameter bound must name a method interface");
      if (bounds.has(bound.typeName.name)) fail(bound, "duplicate bound " + bound.typeName.name);
      bounds.add(bound.typeName.name);
      inBound = true;
      try {
        boundTypes.push(bound.typeArguments ? typeNode(bound) : undefined);
      } finally {
        inBound = false;
      }
    }
    // A extends Display[]: any number of types (variadics.ts). What they need is inferred from the body.
    const list = p.constraint?.type === "TSArrayType" ? p.constraint.elementType : undefined;
    const any = list?.type === "TSUnknownKeyword" || (list?.type === "TSTypeReference" && list.typeName.type === "Identifier" && list.typeName.name === "Display");
    if (list && !any) addBound(list);
    else if (p.constraint && !list) addBound(p.constraint);
    if (bounds.has("Kind") && !ownKind) {
      if (bounds.size > 1) fail(p, "a kind parameter has no other bound", name + " extends Kind");
      return { name, pos: p.start, kind: true };
    }
    return { name, pos: p.start, ...(list && { variadic: true }), ...(bounds.size && { bounds: [...bounds] }),
      ...(boundTypes.some(Boolean) && { boundTypes }) };
  });
  return { typeParams };
}

/** `[Symbol.iterator](): Iterator<T>`: the values are known, the iterator comes from the body. */
function iteratorType(t: O.TSTypeAnnotation): boolean {
  const a = t.typeAnnotation;
  return a.type === "TSTypeReference" && a.typeName.type === "Identifier" && ["Iterator", "IterableIterator", "Generator"].includes(a.typeName.name);
}

const LOOPS = new Set(["ForStatement", "ForOfStatement", "ForInStatement", "WhileStatement", "DoWhileStatement"]);

function signature(n: FunctionLike, lower?: (e: O.Expression) => Expr, allowAsync = false,
  patterns?: (e: O.Expression) => Expr): { params: Param[]; returnType: TypeNode | undefined } {
  if (n.typeParameters && n.type === "ArrowFunctionExpression")
    fail(n, "declare type parameters on a function, class or method");
  // An async generator produces a stream immediately, just like its declaration.
  if ("async" in n && !n.generator && n.async && n.type !== "FunctionDeclaration" && !allowAsync)
    fail(n, "async methods, async callbacks and generators are not supported yet");
  const seen = new Set<string>();
  let optional = false;
  const params = n.params.map(param => {
    const p = param.type === "AssignmentPattern" ? param.left : param;
    // ({ id, name }: Row) => ...: destructuring.ts names the parameter.
    // ...xs: int[]: the remaining arguments, in an array.
    if (p.type === "RestElement") {
      if (!lower) fail(p, "a rest parameter requires a function or method declaration", "list the parameters");
      if (p.argument.type !== "Identifier") fail(p, "a rest parameter is a plain name", "...items: int[]");
      return { name: p.argument.name, type: annotation(p.typeAnnotation ?? p.argument.typeAnnotation), pos: p.start, rest: true };
    }
    if ((p.type === "ObjectPattern" || p.type === "ArrayPattern") && (lower ?? patterns)) {
      if (param.type === "AssignmentPattern" && !lower) fail(p, "optional and default parameters require a function or method declaration");
      return { name: "", pattern: bindingPattern(p, (lower ?? patterns)!), type: annotation(p.typeAnnotation), pos: p.start,
        ...(param.type === "AssignmentPattern" && { defaultValue: lower!(param.right) }) };
    }
    if (p.type !== "Identifier" || p.decorators?.length)
      return fail(p, "unsupported parameter", "use a plain parameter: name: type");
    if (!lower && (p.optional || param.type === "AssignmentPattern"))
      fail(p, "optional and default parameters require a function or method declaration");
    if (optional && !p.optional && param.type !== "AssignmentPattern")
      fail(p, "a required parameter cannot follow an optional parameter");
    optional ||= !!p.optional;
    if (seen.has(p.name)) fail(p, "parameters must have distinct names");
    seen.add(p.name);
    return { name: p.name, type: annotation(p.typeAnnotation), pos: p.start,
      ...(p.optional ? { optional: true } : {}),
      ...(param.type === "AssignmentPattern" && { defaultValue: lower!(param.right) }) };
  });
  return { params, returnType: returnType(annotation(shortGenerator(n.returnType))) };
}

/** The methods of lists and texts whose callback is never async. */
const CALLBACK_METHODS = new Set(["map", "filter", "forEach", "reduce", "reduceRight", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
  "flatMap", "sort", "toSorted", "replace", "replaceAll", "then", "catch", "finally"]);

class Lowering {
  private hasGeneratorExpressions = false;
  private readonly asyncArguments: number[] = [];
  private comments: SourceComments;
  private initializers = new Map<number, LetDecl>();
  private constant?: ReturnType<typeof patternLinker>;
  private bases = new Set<string>();
  /** The file imports exceljs: an empty cell is `null`, and load() takes `file as any`. */
  private excel = false;

  constructor(private source: string, comments: OxcComment[], private moduleDir: string, private tree: O.Program, private deferPatterns: boolean) {
    this.comments = new SourceComments(source, comments);
  }

  program(): Program {
    const n = this.tree;
    for (const entry of n.body) {
      const decl = entry.type === "ExportNamedDeclaration" ? entry.declaration : entry;
      if (decl?.type === "ClassDeclaration" && decl.abstract && decl.id) this.bases.add(decl.id.name);
      // Imported bases are checked against their resolved type during code generation.
      if (decl?.type === "ImportDeclaration") for (const spec of decl.specifiers) this.bases.add(spec.local.name);
    }
    this.excel = n.body.some(s => s.type === "ImportDeclaration" && s.source.value === "exceljs");
    this.socketIO = n.body.some(s => s.type === "ImportDeclaration" && s.source.value === "socket.io");
    const body: Stmt[] = [];
    const builtinTest = !bindsTest(n.body);
    const tests = new Set<string>();
    const ids = new Set<string>();
    const imports: NonNullable<Program["imports"]> = [];
    const namespaces: NonNullable<Program["namespaces"]> = [];
    const reexports: NonNullable<Program["reexports"]> = [];
    const localExports: O.ExportSpecifier[] = [];
    sqlEnabled = n.body.some(s => s.type === "ImportDeclaration" && s.source.value === "pg");
    this.handlebars = n.body.flatMap(s => s.type === "ImportDeclaration" && s.source.value === "handlebars" ? s.specifiers : [])[0]?.local.name;
    ownKind = declaresKind(n.body);
    word = wordNames(n.body);
    sqlAliases = sqlEnabled ? sqlValueAliases(n.body) : new Set();
    const isReexport = (s: Statement) => (s.type === "ExportNamedDeclaration" && !s.declaration) || s.type === "ExportAllDeclaration";
    for (const s of splitDeclarations(n.body)) {
      // export { f } from "./a", export * from "./a", export { f }; (reexports.ts).
      if (s.type === "ExportAllDeclaration" || (s.type === "ExportNamedDeclaration" && !s.declaration)) {
        if (s.source) reexports.push(sourcedReexport(s));
        else if (s.type === "ExportNamedDeclaration") localExports.push(...s.specifiers);
        continue;
      }
      const decl = s.type === "ExportNamedDeclaration" ? s.declaration : s;
      if (decl?.type === "VariableDeclaration" && decl.kind === "const") for (const d of decl.declarations) {
        const arrow = d.init;
        const flexible = (p: O.ParamPattern) => p.type === "AssignmentPattern" || p.type === "RestElement" || (p.type === "Identifier" && !!p.optional);
        if (arrow?.type !== "ArrowFunctionExpression" || !(arrow.async || arrow.params.some(flexible)) || d.id.type !== "Identifier" || d.id.typeAnnotation) continue;
        const params = this.source.slice(arrow.start, arrow.body.start);
        // The handlers of Express keep their own path.
        if (!/\b(?:Request|Response|NextFunction)\b/.test(params) && arrow.params.every(p => p.type === "AssignmentPattern" || ("typeAnnotation" in p && p.typeAnnotation)))
          this.topArrows.add(arrow);
      }
      // `type SqlValue = string | int;`: no Rust declaration, the arrays name the runtime type (sqlUnion.ts).
      if (decl?.type === "TSTypeAliasDeclaration" && (sqlAliases.has(decl.id.name) || word.aliases.has(decl.id.name))) {
        this.comments.take(s.end);
        continue;
      }
      if (decl?.type === "TSModuleDeclaration" && decl.kind === "global") {
        body.push(this.expressAugmentation(decl));
        continue;
      }
      if (decl?.type === "TSModuleDeclaration") {
        if (decl.declare || decl.kind !== "namespace" || decl.id.type !== "Identifier" ||
            decl.body?.type !== "TSModuleBlock") return unsupported(decl);
        const body: Stmt[] = [];
        for (const member of decl.body.body) {
          if (member.type === "EmptyStatement") continue;
          const stmt = this.statement(member);
          if (stmt.kind !== "FnDecl" || stmt.name === "main")
            fail(member, "namespaces support function declarations other than main");
          body.push(stmt);
        }
        namespaces.push({ name: decl.id.name, exported: s.type === "ExportNamedDeclaration",
          pos: decl.start, program: { kind: "Program", body, endComments: this.comments.take(decl.end), ...this.takeAsyncArguments(decl.start) } });
        continue;
      }
      if (s.type === "ImportDeclaration") {
        if (s.attributes?.length || (!s.specifiers.length && s.importKind === "type"))
          fail(s, "only named imports are supported", 'import { add } from "./math"');
        const bindings = s.specifiers.map(b => {
          // import express from "express", import routes from "./routes": a default export.
          if (b.type === "ImportDefaultSpecifier" && (s.importKind !== "type" || s.source.value === "exceljs") &&
              (["express", "cors", "morgan", "helmet", "cookie-parser", "express-rate-limit", "multer", "pg", "dotenv", "crypto", "node:crypto", "os", "node:os", "fs", "node:fs", "bcrypt", "jsonwebtoken", "handlebars", "papaparse", "exceljs", "puppeteer", "puppeteer-core"].includes(s.source.value) || /^\.\.?\//.test(s.source.value)))
            return { name: "default", local: b.local.name, pos: b.start, typeOnly: false };
          if (b.type !== "ImportSpecifier" || b.imported.type !== "Identifier")
            return fail(b, "only named imports are supported", 'import { add } from "./math"');
          const via = namespaceMember(b);
          return { name: b.imported.name, local: b.local.name, pos: b.start,
            typeOnly: s.importKind === "type" || b.importKind === "type", ...(via && { via }) };
        });
        imports.push({ kind: "ImportDecl", source: s.source.value, bindings, pos: s.start,
          comments: this.comments.take(s.start) });
      } else if (builtinTest && isTest(s)) {
        const call = s.expression;
        const [label, fn] = call.arguments;
        if (call.optional || call.typeArguments || call.arguments.length !== 2 ||
            label?.type !== "Literal" || typeof label.value !== "string" || !label.value.trim() ||
            fn?.type !== "ArrowFunctionExpression" || fn.params.length || fn.async || fn.typeParameters)
          return fail(call, 'expected test("name", () => { ... })');
        if (tests.has(label.value)) fail(label, "duplicate test name: " + label.value);
        tests.add(label.value);
        const slug = label.value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
          .replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
        const base = "rust_ts_test_" + (slug || tests.size);
        let name = base;
        for (let i = 2; ids.has(name); i++) name = base + "_" + i;
        ids.add(name);
        const comments = this.comments.take(s.start);
        const block: Block = fn.body.type === "BlockStatement" ? this.block(fn.body) : {
          kind: "Block", pos: fn.body.start,
          body: [{ kind: "ExprStmt", expr: this.expr(fn.body), pos: fn.body.start }],
        };
        body.push({ kind: "FnDecl", name, testName: label.value, params: [], returnType: undefined,
          body: block, exported: false, pos: s.start, comments });
      } else if (s.type !== "EmptyStatement") body.push(this.statement(s));
    }
    const program: Program = { kind: "Program", body, ...this.takeAsyncArguments(0), ...(imports.length && { imports }),
      ...(this.hasGeneratorExpressions && { hasGeneratorExpressions: true }),
      ...(namespaces.length && { namespaces }), ...(reexports.length && { reexports }),
      endComments: this.comments.take(this.source.length) };
    if (localExports.length)
      exportLocals(localExports, program, referencedNames(n.body.filter(s => s.type !== "ImportDeclaration" && !isReexport(s))));
    this.constant?.finish(program);
    expandVariadics(program);
    return program;
  }

  /** How many blocks hold the statement being read: a @const variable inside one is computed by rustc. */
  private inBody = 0;
  private block(n: O.FunctionBody, functionBody = false): Block {
    this.inBody++;
    try { return this.blockBody(n, functionBody); } finally { this.inBody--; }
  }

  private blockBody(n: O.FunctionBody, functionBody: boolean): Block {
    const body: Stmt[] = [];
    const contracts: Contract[] = [];
    const list = splitDeclarations(n.body);
    for (const [i, s] of list.entries()) {
      if (s.type === "EmptyStatement") continue;
      // await using x = ...: the rest of the block, then the disposal (declarations.ts).
      if (s.type === "VariableDeclaration" && s.kind === "await using") {
        const decl = this.statement({ ...s, kind: "const" }, body.at(-1)) as LetDecl;
        if (!decl.init || decl.pattern) fail(s, "await using requires an initialized local name");
        body.push(decl, disposeAfter(decl, this.block({ ...n, body: list.slice(i + 1) } as O.FunctionBody)));
        break;
      }
      const call = s.type === "ExpressionStatement" && s.expression.type === "CallExpression" ? s.expression : undefined;
      const name = call?.callee.type === "Identifier" ? call.callee.name : undefined;
      if (call && (name === "requires" || name === "ensures")) {
        if (!functionBody || body.length) fail(s, "a contract must be at the start of the function body");
        const comments = this.comments.take(s.start, contracts.at(-1));
        const arg = call.arguments[0];
        if (!arg || call.arguments.length !== 1 || arg.type === "SpreadElement" || call.typeArguments)
          fail(call, "a contract takes a single condition");
        let condition: O.Expression = arg;
        let result: Param | undefined;
        if (name === "ensures") {
          if (arg.type !== "ArrowFunctionExpression" || arg.params.length !== 1 || arg.body.type === "BlockStatement")
            fail(arg, "ensures takes a single result parameter", "ensures((result) => condition)");
          result = signature(arg).params[0];
          condition = arg.body;
        }
        contracts.push({ kind: name, result, condition: this.expr(condition), comments, pos: s.start,
          source: this.source.slice(condition.start, condition.end) });
      } else {
        body.push(this.statement(s, !body.length ? contracts.at(-1) : undefined));
      }
    }
    const endComments = this.comments.take(n.end - 1, body.length ? undefined : contracts.at(-1));
    return { kind: "Block", body, pos: n.start, contracts: contracts.length ? contracts : undefined, endComments };
  }

  private statement(s: Statement, prev?: Commented): Stmt {
    const comments = this.comments.take(s.start, prev);
    const stmt = this.lowerStatement(s);
    if (comments) stmt.comments = comments;
    const doc = comments?.at(-1);
    if (doc?.text.startsWith("/**") && !doc.blankAfter) {
      readLayout(doc.text, stmt);
      readDerives(doc.text, stmt);
      if (/(?:^|\s)@(extern|link)\b/.test(doc.text)) {
        const abi = [...doc.text.matchAll(/\s@extern\b/g)];
        const links = [...doc.text.matchAll(/\s@link\b/g)];
        if (stmt.kind !== "FnDecl" || abi.length !== 1 || !/\s@extern\(\s*(["'])C\1\s*\)/.test(doc.text))
          fail(s, 'C functions require @extern("C")');
        if (!stmt.cAbi) {
          if (!stmt.exported) fail(s, "@extern requires declare function or export function");
          stmt.cAbi = "export";
        }
        if (links.length) {
          const lib = /\s@link\(\s*(["'])([A-Za-z0-9_][A-Za-z0-9_.-]*)\1\s*\)/.exec(doc.text);
          if (!lib || links.length !== 1 || stmt.cAbi !== "import") fail(s, "expected one @link with a library name on a C declaration");
          stmt.link = lib[2]!;
        }
      }
      // The @const of JSDoc on a variable says nothing new.
      if (/(?:^|\n)\s*(?:\/\*\*|\*)?\s*@const\b/.test(doc.text) && (stmt.kind !== "LetDecl" || this.inBody)) {
        if (stmt.kind === "LetDecl") {
          if (stmt.mutable || stmt.pattern || !stmt.init || stmt.using) fail(s, "@const requires a const with a plain name and a value");
          stmt.constant = true;
          return stmt;
        }
        if (stmt.kind !== "FnDecl") fail(s, "@const requires a function");
        stmt.constant = true;
      }
      for (const tag of doc.text.matchAll(/(?:^|\n)\s*(?:\/\*\*|\*)?\s*@blanket\b(?:[ \t]+([\w$]+))?/g)) {
        if (stmt.kind !== "FnDecl" || !tag[1]) fail(s, "@blanket requires a target trait and a generic function");
        if (stmt.blanket) fail(s, "duplicate @blanket annotation");
        stmt.blanket = tag[1];
      }
      for (const tag of doc.text.matchAll(/(?:^|\n)\s*(?:\/\*\*|\*)?\s*@associatedType\b(?:[ \t]+([\w$]+))?/g)) {
        if (stmt.kind !== "InterfaceDecl" || !stmt.methods.length)
          fail(s, "@associatedType requires an interface of methods");
        const param = stmt.typeParams?.find(p => p.name === tag[1]);
        if (!param) fail(s, "@associatedType must name an interface type parameter");
        if (param.associated) fail(s, "duplicate @associatedType " + param.name);
        param.associated = true;
      }
      for (const tag of doc.text.matchAll(/(?:^|\n)\s*(?:\/\*\*|\*)?\s*@lends\b(?:[ \t]+([\w$]+))?/g)) {
        const param = stmt.kind === "InterfaceDecl" ? stmt.typeParams?.find(p => p.name === tag[1]) : undefined;
        if (!param?.associated) fail(s, "@lends must name an @associatedType of the interface", "/** @associatedType Item\n *  @lends Item */");
        if (param.lends) fail(s, "duplicate @lends " + param.name);
        param.lends = true;
      }
    }
    if (stmt.kind === "FnDecl" && stmt.cAbi === "import" &&
        (!doc?.text.startsWith("/**") || doc.blankAfter || !/\s@extern\b/.test(doc.text)))
      fail(s, 'declare function requires @extern("C")');
    return stmt;
  }

  private variable(s: O.VariableDeclaration, loop = false): LetDecl {
    if (s.kind === "await using") fail(s, "await using is only supported in the block of a function");
    const resource = s.kind === "using";
    if (!resource && s.kind !== "const" && s.kind !== "let" && s.kind !== "var" || s.declare) return unsupported(s);
    const v = s.declarations[0];
    if (!v || s.declarations.length !== 1) fail(s, "one variable per declaration");
    if (v.definite) return unsupported(v);
    if (resource && (!v.init && !loop || v.id.type !== "Identifier")) fail(s, "using requires an initialized local name");
    const pattern = v.id.type === "Identifier" ? undefined : bindingPattern(v.id, e => this.expr(e));
    const decl: LetDecl = { kind: "LetDecl", name: v.id.type === "Identifier" ? v.id.name : "", pattern, type: annotation(v.id.typeAnnotation),
      mutable: !resource && s.kind !== "const", ...(resource && { using: true }),
      init: v.init ? this.expr(v.init) : undefined, pos: s.start };
    // let browser: Browser | undefined; starts at undefined. A first value that nothing reads is dropped (codegen/unreadFirstValues.ts).
    const written = v.id.typeAnnotation?.typeAnnotation;
    if (!v.init && !loop && !pattern && decl.mutable && written?.type === "TSUnionType" && written.types.some(t => t.type === "TSUndefinedKeyword"))
      Object.assign(decl, { init: { kind: "Identifier", name: "None", pos: s.start }, unset: true });
    if (v.init && s.kind === "const") this.initializers.set(v.init.start, decl);
    return decl;
  }

  private readonly labels = new Labels();

  private lowerStatement(s: Statement): Stmt {
    const loop = LOOPS.has(s.type) && !(s.type === "ForStatement" && s.init?.type === "VariableDeclaration" && s.init.declarations.length > 1);
    return loop || s.type === "SwitchStatement" ? this.labels.inside(loop, () => this.lowerOne(s)) : this.lowerOne(s);
  }

  private lowerOne(s: Statement): Stmt {
    const pos = s.start;
    switch (s.type) {
      // outer: for (...) (labels.ts)
      case "LabeledStatement":
        if (!LOOPS.has(s.body.type)) return fail(s, "a label names a loop", "outer: for (const x of xs) { ... }");
        this.labels.name(s.label.name);
        return this.lowerStatement(s.body as Statement);
      case "ExportNamedDeclaration": {
        if (!s.declaration) return unsupported(s);
        const decl = this.lowerStatement(s.declaration);
        if (decl.kind !== "FnDecl" && decl.kind !== "ClassDecl" && decl.kind !== "InterfaceDecl" && decl.kind !== "EnumDecl" && decl.kind !== "UnionDecl" && decl.kind !== "KindDecl" &&
            decl.kind !== "LetDecl")
          fail(s, "export can only precede function, interface, class, enum, type or const");
        if (decl.kind === "LetDecl" && (decl.mutable || decl.pattern)) fail(s, "export a value with export const name = ...");
        decl.exported = true;
        return decl;
      }
      case "ExportDefaultDeclaration": {
        // export default router; export default new UsersController();
        const value = s.declaration;
        if (value.type === "FunctionDeclaration" || value.type === "ClassDeclaration" || value.type === "TSInterfaceDeclaration" ||
            value.type === "TSDeclareFunction")
          fail(s, "export default is supported for values yet", "declare it, then export it by name: export class UsersController { ... }");
        return { kind: "LetDecl", name: "default", type: undefined, init: this.expr(value as O.Expression), mutable: false, exported: true, pos };
      }
      case "TSDeclareFunction": {
        if (!s.declare || !s.id || !s.returnType || s.typeParameters) fail(s, "expected declare function with explicit return type");
        return { kind: "FnDecl", name: s.id.name, ...signature(s), cAbi: "import",
          body: { kind: "Block", body: [], pos }, exported: false, pos };
      }
      case "FunctionDeclaration": {
        if (!s.id || !s.body || s.declare) return unsupported(s);
        const sig = signature(s, e => this.expr(e));
        if (s.generator) {
          sig.returnType = generatorReturnType(s, sig.returnType);
          return { kind: "FnDecl", name: s.id.name, ...generics(s.typeParameters), ...sig,
            generator: true, body: this.block(s.body, true), exported: false, pos };
        }
        if (s.async) {
          const t = sig.returnType;
          if (t?.kind !== "TypeRef" || t.name !== "Promise" || t.args.length !== 1)
            fail(s, "an async function requires an explicit Promise<T> return type");
          sig.returnType = returnType(t.args[0]);
        }
        return { kind: "FnDecl", name: s.id.name, ...generics(s.typeParameters), ...sig,
          ...(s.async && { async: true }), body: this.block(s.body, true), exported: false, pos };
      }
      case "ClassDeclaration": case "TSInterfaceDeclaration": return this.structure(s);
      case "BlockStatement": return this.block(s);
      case "VariableDeclaration": return this.variable(s);
      case "ReturnStatement": {
        // function requireRole(role: string) { return async (req, res, next) => { ... }; }
        if (s.argument?.type === "ArrowFunctionExpression") this.routeHandlers = new Set([s.argument]);
        return { kind: "ReturnStmt", value: s.argument ? this.expr(s.argument) : undefined, pos };
      }
      case "ThrowStatement": {
        const error = s.argument;
        // throw e: the error of a catch, given to the next try.
        // throw fail(404, message), throw await failure(): the error that the call returns.
        if (["Identifier", "CallExpression", "AwaitExpression"].includes(error.type) || (error.type === "TSAsExpression" && error.expression.type === "Identifier")) return { kind: "ThrowStmt", pos, name: "", rethrow: true, message: this.expr(error) };
        if (error.type !== "NewExpression" || error.callee.type !== "Identifier" || !ERROR_CLASSES.has(error.callee.name) ||
            error.typeArguments || error.arguments.length > 1) return fail(s, "use throw new Error(message)");
        const arg = error.arguments[0];
        if (arg?.type === "SpreadElement") return unsupported(arg);
        return { kind: "ThrowStmt", pos, name: error.callee.name, message: arg ? this.expr(arg) :
          { kind: "Literal", litKind: "string", value: "", raw: '""', pos } };
      }
      case "ExpressionStatement":
        // [a, b] = [b, a]; (objectForms.ts)
        if (isExchange(s.expression)) return lowerExchange(s.expression, this.source, e => this.expr(e), t => this.target(t));
        // x ??= value; (assignedDefaults.ts)
        if (s.expression.type === "AssignmentExpression" && isAssignedDefault(s.expression.operator)) {
          const n = s.expression;
          return lowerAssignedDefault(n, () => this.target(n.left), this.expr(n.right));
        }
        // `yield value;` in an async generator (asyncStreams.ts).
        if (s.expression.type === "YieldExpression") return yieldStatement(s.expression, e => this.expr(e));
        // if (test) x = yield v: two statements (sentValues.ts).
        if (splitYield(s).length > 1) return this.block({ type: "BlockStatement", body: [s], start: s.start, end: s.end } as unknown as O.FunctionBody);
        // await browser?.close(); (awaitedChains.ts).
        const chained = awaitedChain(s.expression, e => this.expr(e));
        if (chained) return chained;
        const exit = exitStatement(s.expression, e => this.expr(e));
        if (exit) return exit;
        return { kind: "ExprStmt", expr: lowerDiscarded(s.expression, e => this.expr(e)), pos };
      case "IfStatement": return { kind: "IfStmt", test: this.expr(s.test), then: this.statement(s.consequent),
        else: s.alternate ? this.statement(s.alternate) : undefined, pos };
      case "DoWhileStatement": return doWhile(this.statement(s.body), this.expr(s.test), pos);
      case "WhileStatement": return { kind: "LoopStmt", test: this.expr(s.test), body: this.statement(s.body), pos };
      case "ForStatement": {
        // for (let i = 0, n = xs.length; ...): the other variables are declared before the loop.
        if (s.init?.type === "VariableDeclaration" && s.init.declarations.length > 1) {
          const [first, ...others] = s.init.declarations;
          const reads = (this.source.slice(others[0]!.start, others.at(-1)!.end).match(/[\w$]+/g) ?? []);
          if (first!.id.type !== "Identifier" || reads.some(word => word === (first!.id as O.BindingIdentifier).name)) fail(s.init, "one variable per declaration", "declare the other variables before the loop");
          const outer = others.map(d => this.variable({ ...s.init as O.VariableDeclaration, declarations: [d], start: d.start }));
          const loop = this.lowerStatement({ ...s, init: { ...s.init, declarations: [first!] } });
          return { kind: "Block", body: [...outer, loop], pos };
        }
        const init = !s.init ? undefined : s.init.type === "VariableDeclaration" ? this.variable(s.init)
          : { kind: "ExprStmt" as const, expr: lowerDiscarded(s.init, e => this.expr(e)), pos: s.init.start };
        return { kind: "LoopStmt", init, test: s.test ? this.expr(s.test) : undefined,
          update: s.update ? lowerDiscarded(s.update, e => this.expr(e)) : undefined, body: this.statement(s.body), pos };
      }
      // for (const key in record) (objectForms.ts)
      case "ForInStatement": {
        if (s.left.type !== "VariableDeclaration" || s.left.declarations[0]!.id.type !== "Identifier") return fail(s, "use for (const key in record)");
        const v = this.variable(s.left, true);
        return { kind: "ForOfStmt", name: v.name, pattern: v.pattern, mutable: v.mutable, iterable: keysOf(this.expr(s.right)), body: this.statement(s.body), pos };
      }
      case "ForOfStatement": {
        if (s.left.type !== "VariableDeclaration") return fail(s, s.await ? "use for await (const x of stream)" : "use for (const x of xs)");
        const v = this.variable(s.left, true);
        return { kind: "ForOfStmt", ...(v.using && { using: true }), name: v.name, pattern: v.pattern, mutable: v.mutable, iterable: this.expr(s.right), body: this.statement(s.body),
          ...(s.await && { await: true }), pos };
      }
      case "BreakStatement": case "ContinueStatement":
        return this.labels.jump(s.type === "BreakStatement" ? "break" : "continue", s.label?.name, pos);
      case "TSEnumDeclaration": return this.enumeration(s);
      case "TSTypeAliasDeclaration": return this.union(s);
      case "SwitchStatement": return this.switchStatement(s);
      case "TryStatement": {
        const block = this.block(s.block);
        const catcher = s.handler;
        let param: string | undefined;
        if (catcher?.param) {
          const p = catcher.param;
          if (p.type !== "Identifier") return fail(p, "destructuring a caught error is not supported", "catch (e) { const message = (e as Error).message; }");
          const t = p.typeAnnotation?.typeAnnotation.type;
          if (t && t !== "TSUnknownKeyword" && t !== "TSAnyKeyword") return fail(p, "a caught error has type unknown", "catch (e) or catch (e: unknown)");
          param = p.name;
        }
        const handler = catcher ? this.block(catcher.body) : undefined;
        const finalizer = s.finalizer ? this.block(s.finalizer) : undefined;
        if (!handler || !finalizer) return { kind: "TryStmt", block, ...(param && { param }), handler, finalizer, pos };
        // try/catch/finally → try { try/catch } finally: the catch block's errors also go through finally.
        const inner: Stmt = { kind: "TryStmt", block, ...(param && { param }), handler, pos };
        return { kind: "TryStmt", block: { kind: "Block", body: [inner], pos }, finalizer, pos };
      }
      default: return unsupported(s);
    }
  }

  private enumeration(s: O.TSEnumDeclaration): EnumDecl {
    if (s.declare) return unsupported(s);
    // `const enum` (inlined by TypeScript) is a plain Rust enum, as `enum` is.
    const members: EnumMember[] = [];
    const seen = new Set<string>();
    for (const m of s.body.members) {
      const comments = this.comments.take(m.start, members.at(-1));
      if (m.computed || m.id.type === "TemplateLiteral") return unsupported(m);
      const name = m.id.type === "Identifier" ? m.id.name : String(m.id.value);
      if (seen.has(name)) fail(m, "enum member declared twice: " + name);
      seen.add(name);
      let value: number | string | undefined;
      const init = m.initializer;
      if (init) {
        const negative = init.type === "UnaryExpression" && init.operator === "-" && init.argument.type === "Literal";
        const lit = negative ? (init as O.UnaryExpression).argument : init;
        if (lit.type !== "Literal" || (typeof lit.value !== "number" && typeof lit.value !== "string") ||
            (typeof lit.value === "string" && negative))
          fail(init, "an enum member value must be a number or string literal", "e.g. Red = 1 or Red = \"red\"");
        if (typeof lit.value === "number" && !Number.isInteger(lit.value))
          fail(init, "an enum member value must be an integer");
        value = typeof lit.value === "number" && negative ? -lit.value : lit.value as number | string;
      }
      members.push({ name, value, pos: m.start, comments });
    }
    const kinds = new Set(members.filter(m => m.value !== undefined).map(m => typeof m.value));
    if (kinds.size > 1) fail(s, "an enum cannot mix numbers and strings", "use only numeric values or only string values");
    if (!members.length) fail(s, "an enum needs at least one member");
    return { kind: "EnumDecl", name: s.id.name, members, exported: false, pos: s.start,
      endComments: this.comments.take(s.body.end - 1, members.at(-1)) };
  }

  private switchStatement(s: O.SwitchStatement): SwitchStmt {
    const subject = this.expr(s.discriminant);
    const cases: SwitchCase[] = [];
    let pending: { tests: O.Expression[]; isDefault: boolean; start: number; comments: SwitchCase["comments"] } | undefined;
    let seenDefault = false;
    for (const c of s.cases) {
      if (!c.test) {
        if (seenDefault) fail(c, "a switch can only have one default");
        seenDefault = true;
      }
      if (!pending) pending = { tests: [], isDefault: false, start: c.start, comments: this.comments.take(c.start, cases.at(-1)) };
      if (c.test) pending.tests.push(c.test);
      else pending.isDefault = true;
      // `case A: case B: body`: labels without statements share the next body.
      if (!c.consequent.length && c !== s.cases.at(-1)) continue;
      const body: SwitchCase["body"] = [];
      for (const st of splitDeclarations(c.consequent)) {
        if (st.type !== "EmptyStatement") body.push(this.statement(st, body.at(-1)));
      }
      cases.push({ tests: pending.tests.map(t => this.expr(t)), isDefault: pending.isDefault, body, pos: pending.start, comments: pending.comments });
      pending = undefined;
    }
    return { kind: "SwitchStmt", subject, cases, pos: s.start,
      endComments: this.comments.take(s.end - 1, cases.at(-1)) };
  }

  /**
   * `declare global { namespace Express { interface Request { user?: User } } }`: the
   * fields that middleware sets on the request, as an interface ExpressRequest.
   */
  private expressAugmentation(n: O.TSGlobalDeclaration): InterfaceDecl {
    const shape = "declare global { namespace Express { interface Request { user?: User } } }";
    const inner = n.body?.type === "TSModuleBlock" && n.body.body.length === 1 ? n.body.body[0] : undefined;
    const ns = inner?.type === "TSModuleDeclaration" && inner.kind === "namespace" && inner.id.type === "Identifier" &&
      inner.id.name === "Express" && inner.body?.type === "TSModuleBlock" ? inner.body : undefined;
    const request = ns?.body.length === 1 && ns.body[0]!.type === "TSInterfaceDeclaration" ? ns.body[0] : undefined;
    if (!request || request.id.name !== "Request" || request.typeParameters || request.extends.length)
      return fail(n, "declare global only supports the fields of Express's Request", shape);
    const comments = this.comments.take(n.start);
    const decl = this.structure(request) as InterfaceDecl;
    if (decl.methods.length) fail(request, "the Request augmentation declares fields only", shape);
    for (const f of decl.fields) if (!f.optional) throw new CompileError(`make \`${f.name}\` optional: middleware sets it`, f.pos, `${f.name}?: ...`);
    return { ...decl, name: "ExpressRequest", expressRequest: true, comments: [...comments ?? [], ...decl.comments ?? []], pos: n.start };
  }

  /** `interface ListOf extends Kind { readonly type: this["T"][]; }` (codegen/kinds.ts). */
  private kindDecl(s: O.TSInterfaceDeclaration): KindDecl {
    const [m] = s.body.body;
    if (s.body.body.length !== 1 || m?.type !== "TSPropertySignature" || m.computed || m.optional || !m.typeAnnotation || named(m.key) !== "type")
      fail(s, "a kind declares its type only", 'interface ListOf extends Kind { readonly type: this["T"][]; }');
    const params = generics(s.typeParameters);
    for (const p of params.typeParams ?? []) if (p.kind || p.bounds) fail(s, "the type parameters of a kind have no bound");
    inKind = true;
    try {
      return { kind: "KindDecl", name: s.id.name, ...params, type: typeNode(m.typeAnnotation.typeAnnotation), exported: false, pos: s.start };
    } finally {
      inKind = false;
    }
  }

  private structure(s: O.Class | O.TSInterfaceDeclaration): ClassDecl | InterfaceDecl | KindDecl {
    if (s.declare) return unsupported(s);
    const abstract = s.type !== "TSInterfaceDeclaration" && s.abstract;
    let base: string | undefined;
    if (s.type === "TSInterfaceDeclaration") {
      const [parent] = s.extends;
      if (parent?.expression.type === "Identifier" && parent.expression.name === "Kind" && !ownKind && s.extends.length === 1) return this.kindDecl(s);
      const error = s.extends.length === 1 && parent?.expression.type === "Identifier" && parent.expression.name === "Error" && !parent.typeArguments;
      if (s.extends.length && !error) fail(s, "extends is not supported on an interface");
      if (error && (s.typeParameters || !s.body.body.length || s.body.body.some(m => m.type !== "TSPropertySignature")))
        fail(s, "an interface that extends Error declares optional fields only", "interface HttpError extends Error { status?: int; code?: string; }");
    } else {
      if (s.superClass) {
        if (abstract || s.superClass.type !== "Identifier" || !this.bases.has(s.superClass.name))
          fail(s, "extends requires a method-only abstract class", "use an interface and implements");
        base = s.superClass.name;
      }
      if (abstract && s.implements?.length) fail(s, "an abstract trait cannot implement another interface");
      if (s.decorators.length) return unsupported(s);
    }
    const fields: FieldDecl[] = [], statics: FieldDecl[] = [];
    const methods: MethodDecl[] = [];
    let ctor: MethodDecl | undefined;
    let prev: Commented | undefined;
    for (const m of s.body.body) {
      const pos = m.start;
      const comments = this.comments.take(pos, prev);
      if (m.type !== "TSMethodSignature" && m.type !== "TSPropertySignature" &&
          m.type !== "PropertyDefinition" && m.type !== "MethodDefinition" && m.type !== "TSAbstractMethodDefinition") return unsupported(m);
      if (m.type === "TSAbstractMethodDefinition" && !abstract) fail(m, "abstract methods require an abstract class");
      if (abstract && (m.type === "PropertyDefinition" || ("kind" in m && m.kind === "constructor")))
        fail(m, "an abstract trait cannot have fields or a constructor");
      const symbol = m.type === "MethodDefinition" && m.computed && m.key.type === "MemberExpression" &&
        !m.key.computed && m.key.object.type === "Identifier" && m.key.object.name === "Symbol" &&
        m.key.property.type === "Identifier" ? m.key.property.name : undefined;
      const dispose = symbol === "dispose";
      // [Symbol.iterator]() { return this; } of a class iterator (classIterators.ts).
      const iterator = symbol === "iterator";
      const asyncDispose = symbol === "asyncDispose";
      if (m.computed && !dispose && !iterator && !asyncDispose || ("decorators" in m && m.decorators.length)) return unsupported(m);
      const name = dispose ? "[Symbol.dispose]" : iterator ? "[Symbol.iterator]" : asyncDispose ? ASYNC_DISPOSE : named(m.key);
      if (!dispose && name === "[Symbol.dispose]") fail(m, "use the computed method [Symbol.dispose]()");
      const isPrivate = m.accessibility === "private" || m.accessibility === "protected";
      if (m.type === "TSPropertySignature" || m.type === "PropertyDefinition") {
        const isStatic = m.type === "PropertyDefinition" && m.static;
        if ("declare" in m && m.declare) return unsupported(m);
        const field: FieldDecl = { name, isPrivate, type: this.fieldType(m.typeAnnotation, s.type === "TSInterfaceDeclaration"), optional: !!m.optional,
          init: m.type === "PropertyDefinition" && m.value ? this.expr(m.value) : undefined, ...(isStatic && m.readonly && { readonly: true }), comments, pos };
        // static next = 1 (codegen/staticFields.ts)
        (isStatic ? statics : fields).push(field);
        prev = field;
      } else {
        // set total(value: int) { ... }: the method setTotal (codegen/setters.ts).
        const setter = "kind" in m && m.kind === "set";
        if (setter && m.static) fail(m, "a static setter is not supported", "write a static method");
        const getter = "kind" in m && m.kind === "get";
        if (getter && m.static) fail(m, "a static getter is not supported", "write a static method");
        if (!("kind" in m) || m.optional) return unsupported(m);
        // constructor(private n: int): fields and assignments (parameterProperties.ts).
        const plain = m.kind === "constructor" && m.type === "MethodDefinition" ? plainConstructor(m.value) : undefined;
        for (const p of plain?.properties ?? []) {
          if (fields.some(f => f.name === p.name)) throw new CompileError(`the field \`${p.name}\` is declared twice`, p.pos, "keep the parameter, and remove the field");
          fields.push({ name: p.name, isPrivate: p.isPrivate, type: this.fieldType(p.type, false), optional: p.optional, init: undefined, comments: [], pos: p.pos });
        }
        const fn = plain ? plain.fn : "params" in m ? m : m.value;
        const isAsync = "async" in fn && fn.async;
        if (abstract && (isAsync || isPrivate || m.static))
          fail(m, "an abstract trait requires public synchronous instance methods");
        if (isAsync && m.kind === "constructor") fail(m, "a constructor cannot be async");
        // The return type of [Symbol.iterator]() (`this`, or the iterator) is the class itself.
        // `*walk(): Generator<T>`: a generator method (codegen/iterables.ts).
        const generator = "generator" in fn && fn.generator;
        if (generator && (abstract || !("body" in fn) || !fn.body)) fail(m, "a generator method requires a body");
        const own = iterator && (!fn.returnType || fn.returnType.typeAnnotation.type === "TSThisType" || !generator && !iteratorType(fn.returnType));
        const sig = signature({ ...fn, ...(own && { returnType: null }), ...(generator && { generator: false }) } as typeof fn, e => this.expr(e), isAsync);
        if (generator) sig.returnType = generatorReturnType(fn as O.Function, sig.returnType);
        if (iterator && (m.static || isAsync || fn.typeParameters || sig.params.length || isPrivate))
          fail(m, "[Symbol.iterator]() must be a public synchronous instance method without parameters: [Symbol.iterator]() { return this; }");
        if (dispose && (m.static || isAsync || fn.typeParameters || sig.params.length || sig.returnType || isPrivate))
          fail(m, "[Symbol.dispose]() must be a public synchronous instance method without parameters returning void");
        // async list(req, res): Promise<void> → returns void; the code generator checks its use.
        if (isAsync && !generator && sig.returnType) {
          const t = sig.returnType;
          if (t.kind !== "TypeRef" || t.name !== "Promise" || t.args.length !== 1) fail(m, "an async method returns a Promise<T>");
          sig.returnType = returnType(t.args[0]);
        }
        if (fn.typeParameters && m.kind === "constructor") fail(m, "declare constructor type parameters on the class");
        let body = "body" in fn ? fn.body : undefined;
        if (base && m.kind === "constructor" && body) {
          const first = body.body[0];
          if (first?.type !== "ExpressionStatement" || first.expression.type !== "CallExpression" ||
              first.expression.callee.type !== "Super" || first.expression.arguments.length)
            fail(m, "a derived constructor must start with super() without arguments");
          body = { ...body, body: body.body.slice(1) };
        }
        if (plain?.assignments.length && body) body = { ...body, body: [...plain.assignments, ...body.body] };
        // Calling an async generator creates a stream immediately. Only advancing it awaits.
        if (getter && !sig.returnType) fail(m, `the getter \`${name}\` needs a type`, `get ${name}(): int { ... }`);
        if (setter && (sig.params.length !== 1 || !sig.params[0]!.type)) fail(m, `the parameter of the setter \`${name}\` needs a type`, `set ${name}(value: int) { ... }`);
        const method: MethodDecl = { name: setter ? setterMethod(name) : name, ...(getter && { getter: true }), ...(setter && { setter: name }), ...generics(fn.typeParameters), ...sig, isPrivate, isStatic: m.static, ...(isAsync && !generator && { async: true }), ...(generator && { generator: true }),
          body: body ? this.block(body, true) : undefined, comments, pos };
        if (m.type === "MethodDefinition" && !method.body) fail(m, "method body expected");
        if (m.kind === "constructor") {
          if (ctor) fail(m, "only one constructor per class");
          ctor = method;
        } else methods.push(method);
        prev = method;
      }
    }
    const endComments = this.comments.take(s.body.end - 1, prev);
    if (!s.id) return unsupported(s);
    const common = { name: s.id.name, fields, methods, exported: false, pos: s.start, endComments };
    if (abstract) {
      if (!methods.length) fail(s, "an abstract trait needs at least one method");
      return { kind: "InterfaceDecl", abstractBase: true, ...common, ...generics(s.typeParameters) };
    }
    if (s.type === "TSInterfaceDeclaration") {
      const params = generics(s.typeParameters);
      // Rust has no parameter for a kind: it is an associated type of the trait.
      for (const p of params.typeParams ?? []) if (p.kind) {
        if (!methods.length) fail(s, "a kind parameter requires an interface of methods");
        p.associated = true;
      }
      return { kind: "InterfaceDecl", ...common, ...params, ...(s.extends.length && { error: true }) };
    }
    const traits = (s.implements ?? []).map(t => {
      if (t.expression.type !== "Identifier") return unsupported(t);
      return { kind: "TypeRef" as const, name: t.expression.name, args: t.typeArguments?.params.map(typeNode) ?? [], pos: t.start };
    });
    if (base) traits.unshift({ kind: "TypeRef", name: base, args: s.superTypeArguments?.params.map(typeNode) ?? [], pos: s.start });
    const own = generics(s.typeParameters);
    // `class Box<F extends Kind, C extends Family<F>>`: C tells what F is.
    const kinds = ownKind ? [] : own.typeParams?.filter(p => p.kind) ?? [];
    if (kinds.some(k => !own.typeParams!.some(p => p.boundTypes?.some(b => b?.kind === "TypeRef" && b.args.some(a => a.kind === "TypeRef" && a.name === k.name)))))
      fail(s, "a kind parameter belongs to an interface, a function or a method", "class Lists implements Family<ListOf> { ... }, or class Box<F extends Kind, M extends Family<F>>");
    return { kind: "ClassDecl", ...common, ...own, ...(statics.length && { statics }), ctor, implements: traits, ...(base && { base }) };
  }

  /** A field type. A string literal type (`kind: "circle"`) is a tag: only interface and union members may declare one. */
  private fieldType(a: O.TSTypeAnnotation | null | undefined, tagAllowed: boolean): FieldDecl["type"] {
    const t = annotation(a);
    if (t?.kind === "LiteralType" && !tagAllowed) fail(a!, "a class field cannot have a string literal type", "use string, or an enum");
    return t;
  }

  /** `type Shape = { kind: "circle"; r: double } | Rect;` */
  private union(s: O.TSTypeAliasDeclaration): UnionDecl {
    if (s.declare) return unsupported(s);
    if (s.typeParameters) fail(s, "generic type aliases are not supported yet");
    const t = s.typeAnnotation;
    if (t.type !== "TSUnionType")
      fail(t, "a type alias must be a union of object types", 'type Shape = { kind: "circle"; r: double } | { kind: "rect"; w: double };');
    // `type Id = string | int;` → enum Id { String(String), Number(i32) } (primitiveUnions.ts).
    const primitives = primitiveMembers(t);
    if (primitives) return { kind: "UnionDecl", name: s.id.name, pos: s.start, exported: false,
      members: primitives.map(m => ({ primitive: typeNode(m), comments: this.comments.take(m.start), pos: m.start })) };
    if (primitiveUnion(t)) fail(t, "unions of primitive types are not supported yet", "use an enum, or a union of object types with a tag field");
    const members: UnionMember[] = [];
    for (const m of t.types) {
      const comments = this.comments.take(m.start, members.at(-1));
      if (m.type === "TSTypeReference") {
        if (m.typeName.type !== "Identifier" || m.typeArguments) return unsupported(m);
        members.push({ ref: m.typeName.name, comments, pos: m.start });
      } else if (m.type === "TSTypeLiteral") {
        const fields: FieldDecl[] = [];
        for (const p of m.members) {
          const fieldComments = this.comments.take(p.start, fields.at(-1));
          if (p.type !== "TSPropertySignature" || p.computed) fail(p, "a union member can only declare fields", "move methods to a class");
          fields.push({ name: named(p.key), type: annotation(p.typeAnnotation), optional: p.optional, init: undefined,
            isPrivate: false, comments: fieldComments, pos: p.start });
        }
        members.push({ fields, comments, pos: m.start, endComments: this.comments.take(m.end - 1, fields.at(-1)) });
      } else {
        fail(m, "a union member must be an object type or an interface name", 'e.g. { kind: "circle"; r: double }');
      }
    }
    return { kind: "UnionDecl", name: s.id.name, members, exported: false, pos: s.start };
  }

  private literal(n: Extract<O.Expression, { type: "Literal" }>): Literal {
    const pos = n.start;
    const raw = this.source.slice(pos, n.end);
    const value = n.value;
    if (value === null && raw === "null")
      fail(n, "`null` is not allowed in rust-ts", "use `Option<T>`: `None` for no value, `Some(x)` for a value");
    if (typeof value === "string") return { kind: "Literal", litKind: "string", value, raw, pos };
    if (typeof value === "boolean") return { kind: "Literal", litKind: "boolean", value, raw, pos };
    if (typeof value === "number") return { kind: "Literal", litKind: "number", value, raw, pos };
    if (/^(0[xob])?[\da-f_]+n$/i.test(raw)) return { kind: "Literal", litKind: "bigint", value: String(BigInt(raw.slice(0, -1).replaceAll("_", ""))), raw, pos };
    return unsupported(n);
  }

  private object(n: O.ObjectExpression): Expr {
    // { [key]: value } (objectForms.ts)
    if (n.properties.some(f => f.type === "Property" && f.computed)) return computedObject(n.properties.map(f => {
      const comments = this.comments.take(f.start);
      if (f.type === "SpreadElement") return { spread: this.expr(f.argument), pos: f.start, comments };
      if (f.method || f.kind !== "init") return unsupported(f);
      if (f.computed) return { key: this.expr(f.key as O.Expression), value: this.storedValue(f.value), pos: f.start };
      return { name: named(f.key), value: this.storedValue(f.value), pos: f.start, comments };
    }), n.start);
    const fields: ObjectSpreadExpr["parts"] = [];
    const seen = new Set<string>();
    for (const f of n.properties) {
      // ...helmet.contentSecurityPolicy.getDefaultDirectives(): helmet adds them itself.
      if (f.type === "SpreadElement" && f.argument.type === "CallExpression" && f.argument.callee.type === "MemberExpression" &&
          !f.argument.callee.computed && f.argument.callee.property.type === "Identifier" &&
          f.argument.callee.property.name === "getDefaultDirectives")
        fail(f, "the spread of getDefaultDirectives() is not supported yet", "helmet adds its default directives itself (useDefaults: true): remove this line");
      if (f.type === "SpreadElement") {
        const comments = this.comments.take(f.start, fields.at(-1));
        fields.push({ spread: this.expr(f.argument), pos: f.start, comments });
        continue;
      }
      if (f.method || f.computed || f.kind !== "init") return unsupported(f);
      // footnotes: { 1: { children: [...] } }, in the options of docx
      const name = word.imported.size && f.key.type === "Literal" && typeof f.key.value === "number" ? String(f.key.value) : named(f.key);
      if (seen.has(name)) fail(f, "field given twice: " + name);
      seen.add(name);
      const comments = this.comments.take(f.start, fields.at(-1));
      fields.push({ name, value: this.storedValue(f.value), pos: f.start, comments });
    }
    const endComments = this.comments.take(n.end - 1, fields.at(-1));
    if (fields.some(f => "spread" in f)) return { kind: "ObjectSpreadExpr", parts: fields, endComments, pos: n.start };
    return { kind: "ObjectExpr", fields: fields as ObjectExpr["fields"], endComments, pos: n.start };
  }

  private storedValue(n: O.Expression): Expr {
    return n.type === "ArrowFunctionExpression" && n.async ? this.arrow(n, true) : this.expr(n);
  }

  private arrow(n: O.ArrowFunctionExpression, stored = false): ArrowExpr {
    if (n.async && !stored && !this.routeHandlers?.has(n) && !this.topArrows.has(n))
      fail(n, "async callbacks are not supported yet", "only route handlers can be async: app.get(path, async (req, res) => { ... })");
    this.routeHandlers = undefined;
    const comments = this.comments.take(n.start);
    const lifted = this.topArrows.has(n);
    const sig = signature(n, lifted ? e => this.expr(e) : undefined, true, e => this.expr(e));
    if ((lifted || stored) && n.async && sig.returnType) {
      const t = sig.returnType;
      if (t.kind !== "TypeRef" || t.name !== "Promise" || t.args.length !== 1) fail(n, "an async function returns a Promise<T>");
      sig.returnType = t.args[0];
    }
    const body = n.body.type === "BlockStatement" ? this.block(n.body) : this.expr(n.body);
    return { kind: "ArrowExpr", ...(n.async && { async: true }), ...(lifted && { lifted }), ...sig, body, comments, pos: n.start };
  }

  private match(n: O.CallExpression): MatchExpr {
    const [arg, object] = n.arguments;
    const hint = "match(value, { Ok: (v) => ..., Err: (e) => ... })";
    if (n.arguments.length !== 2 || !arg || arg.type === "SpreadElement" ||
        (object?.type !== "ArrayExpression" && (object?.type !== "ObjectExpression" || !object.properties.length)))
      fail(n, "match takes a value and an object of arms", hint);
    const subject = this.expr(arg);
    const seen = new Set<string>();
    const arms: MatchArm[] = [];
    // Lists of guarded arms and nested arms (matchArms.ts).
    const lower: ArmLowering = {
      constant: (name, pos) => (this.constant ??= patternLinker(this.tree, this.initializers, this.deferPatterns)).read(name, pos),
      expr: e => this.expr(e), block: b => this.block(b), literal: l => this.literal(l),
      params: f => signature(f).params.map(p => p.name), comments: until => this.comments.take(until),
    };
    if (object.type === "ArrayExpression") {
      return { kind: "MatchExpr", subject, arms: listArms(object, lower), pos: n.start, endComments: this.comments.take(object.end - 1) };
    }
    for (const prop of object.properties) {
      if (isStructuredArm(prop) && prop.type === "Property") {
        const name = armName(prop.key, lower);
        if (seen.has(name)) fail(prop.key, "the arm " + name + " appears twice");
        seen.add(name);
        arms.push(...structuredArms(prop as O.ObjectProperty, lower));
        continue;
      }
      if (prop.type !== "Property" || prop.computed || prop.method || prop.value.type !== "ArrowFunctionExpression")
        fail(prop, "each arm must be an arrow function", hint);
      const { key, value } = prop;
      const comments = this.comments.take(prop.start);
      const params = signature(value).params;
      if (params.length > 1) fail(value, "a match arm takes at most one parameter");
      const param = params[0];
      const binding = param?.name === "_" ? undefined : param?.name;
      let pattern: Pattern;
      let name: string;
      if (key.type === "Identifier") {
        name = key.name;
        switch (name) {
          case "Some": case "None": case "Ok": case "Err":
            if (name === "None" && param) fail(value, "None holds no value", "write None: () => ...");
            pattern = { kind: "VariantPattern", variant: name, binding };
            break;
          case "_": pattern = { kind: "WildcardPattern", binding }; break;
          case "true": case "false":
            pattern = { kind: "LiteralPattern", literal: { kind: "Literal", litKind: "boolean", value: name === "true", raw: name, pos: key.start } };
            break;
          default: return fail(key, "unknown match arm `" + name + "`", "possible arms: Some, None, Ok, Err, a literal or _");
        }
      } else if (key.type === "Literal") {
        const literal = this.literal(key);
        name = JSON.stringify(literal.value);
        pattern = { kind: "LiteralPattern", literal };
      } else return unsupported(key);
      if (pattern.kind === "LiteralPattern" && param) fail(value, "a literal arm receives no value");
      if (seen.has(name)) fail(key, "the arm " + name + " appears twice");
      seen.add(name);
      const body = value.body.type === "BlockStatement" ? this.block(value.body) : this.expr(value.body);
      arms.push({ pattern, body, pos: key.start, comments });
    }
    return { kind: "MatchExpr", subject, arms, pos: n.start, endComments: this.comments.take(object.end - 1) };
  }

  /**
   * The arguments that may be async arrows: route handlers and middleware, and the
   * middleware returned by a factory (`return async (req, res, next) => { ... }`).
   */
  private routeHandlers?: Set<O.Node>;
  /** `const load = async (id: int): Promise<User> => ...;` at the top level: a function (topLevelArrows.ts). */
  private readonly topArrows = new Set<O.Node>();
  /** The name of `import Handlebars from "handlebars"`. */
  private handlebars?: string;
  private socketIO = false;

  /** Those written from this position on. */
  private takeAsyncArguments(from: number): Pick<Program, "asyncArguments"> {
    const taken = this.asyncArguments.filter(pos => pos >= from);
    this.asyncArguments.splice(0, Infinity, ...this.asyncArguments.filter(pos => pos < from));
    return taken.length ? { asyncArguments: taken } : {};
  }

  /** `bus.on(async s => ...)`: the type of the parameter decides (codegen/asyncArguments.ts). */
  private asyncArgument(a: O.Expression, method?: string): Expr | undefined {
    if (a.type !== "ArrowFunctionExpression" || !a.async || this.routeHandlers?.has(a) || (method && CALLBACK_METHODS.has(method))) return undefined;
    this.asyncArguments.push(a.start);
    return { ...this.arrow(a, true), asyncArgument: true };
  }

  private arguments(args: O.Argument[], storing = false, method?: string): Expr[] {
    return args.map(a => a.type === "SpreadElement" ? { kind: "SpreadExpr", value: this.expr(a.argument), pos: a.start }
      : a.type === "Identifier" && a.name === "undefined" ? { kind: "Identifier", name: a.name, pos: a.start }
      : storing ? this.storedValue(a) : this.asyncArgument(a, method) ?? this.expr(a));
  }

  private target(n: O.AssignmentTarget): Expr {
    if (n.type !== "Identifier" && n.type !== "MemberExpression")
      return fail(n, "only a variable, a field or an index can be assigned");
    return this.expr(n);
  }

  private expr(n: O.Expression): Expr {
    const pos = n.start;
    switch (n.type) {
      case "YieldExpression": {
        if (n.delegate || !n.argument) fail(n, "a yield expression requires a value and cannot delegate");
        return { kind: "CallExpr", callee: { kind: "Identifier", name: RECEIVED, pos }, args: [this.expr(n.argument)], pos };
      }
      case "AwaitExpression": {
        // await new Promise(r => setTimeout(r, ms)): a wait (promises.ts).
        const delay = n.argument.type === "NewExpression" ? sleepDelay(n.argument) : undefined;
        if (delay) return { kind: "CallExpr", callee: { kind: "Identifier", name: SLEEP, pos }, args: [this.expr(delay)], awaited: true, pos };
        if (n.argument.type !== "CallExpression") fail(n, "await requires a direct async function call");
        const call = this.expr(n.argument);
        if (call.kind !== "CallExpr") fail(n, "await requires a direct async function call");
        return { ...call, awaited: true, pos };
      }
      case "Identifier":
        // `undefined`: the missing value of an Option<T> (`T | undefined`).
        if (n.name === "undefined") return { kind: "Identifier", name: "None", pos };
        if (n.name === "__dirname") return { kind: "Identifier", name: n.name, moduleDir: this.moduleDir, pos };
        return { kind: "Identifier", name: n.name, pos };
      case "ThisExpression": return { kind: "ThisExpr", pos };
      case "TSNonNullExpression":
        return { kind: "CastExpr", value: this.expr(n.expression), target: nonNullTarget(pos), pos };
      case "TSAsExpression": {
        if (this.excel && (n.typeAnnotation.type === "TSAnyKeyword" || n.typeAnnotation.type === "TSUnknownKeyword"))
          return { kind: "CastExpr", value: this.expr(n.expression), target: { kind: "TypeRef", name: "xl:any", args: [], pos }, pos };
        if (n.typeAnnotation.type === "TSAnyKeyword") return unsupported(n);
        const value = this.expr(n.expression), target = typeNode(n.typeAnnotation);
        return lowerTupleCast(value, target) ?? { kind: "CastExpr", value, target, pos };
      }
      case "Literal":
        // /\s+/g: kept as written, translated by codegen/regexSyntax.ts.
        if ("regex" in n && n.regex) return { kind: "RegexExpr", pattern: n.regex.pattern, flags: n.regex.flags, pos };
        if (this.excel && n.value === null && n.raw === "null") return { kind: "Identifier", name: "xl:null", pos };
        return this.literal(n);
      case "TemplateLiteral": {
        const head = n.quasis[0]!.value.cooked;
        if (head == null) fail(n, "invalid escape in string");
        if (!n.expressions.length)
          return { kind: "Literal", litKind: "string", value: head, raw: this.source.slice(pos, n.end), pos };
        const spans = n.expressions.map((part, i) => {
          const comments = this.comments.take(part.start);
          const expr = this.expr(part);
          const tail = n.quasis[i + 1]!;
          const text = tail.value.cooked;
          if (text == null) fail(tail, "invalid escape in string");
          return { expr, text, comments, after: this.comments.take(tail.start) };
        });
        return { kind: "TemplateExpr", head, spans, pos };
      }
      case "ObjectExpression": return this.object(n);
      case "ArrayExpression": {
        // `[...x]`: a copy of an iterable, like Array.from(x).
        const only = n.elements[0];
        if (n.elements.length === 1 && only?.type === "SpreadElement") {
          const array: Expr = { kind: "Identifier", name: "Array", pos };
          return { kind: "CallExpr", callee: { kind: "MemberExpr", object: array, property: "from", pos }, args: [this.expr(only.argument)], pos };
        }
        const items: (Commented & { value: Expr })[] = [];
        for (const el of n.elements) {
          if (!el) fail(n, "each array element must have an explicit value");
          const comments = this.comments.take(el.start, items.at(-1));
          // [id, ...cols]: the elements of cols, in place (arraySpread.ts).
          items.push({ comments, value: el.type === "SpreadElement" ? { kind: "SpreadExpr", value: this.expr(el.argument), pos: el.start } : this.storedValue(el) });
        }
        return { kind: "ArrayExpr", items, pos, endComments: this.comments.take(n.end - 1, items.at(-1)) };
      }
      case "MemberExpression": {
        if (n.object.type === "MetaProperty" && n.object.meta.name === "import" && !n.computed &&
            n.property.type === "Identifier" && n.property.name === "dirname")
          return { kind: "Literal", litKind: "string", value: this.moduleDir, raw: JSON.stringify(this.moduleDir), pos };
        if (n.property.type === "PrivateIdentifier") return unsupported(n);
        // req.user!.id: the optional value is asserted to be set.
        const nonNull = n.object.type === "TSNonNullExpression" && !n.computed;
        const object = this.expr(n.object.type === "TSNonNullExpression" && !n.computed ? n.object.expression : n.object);
        // u?.name: a link of an optional chain (optionalChain.ts).
        const optional = n.optional ? { optional: true } : {};
        // xs[Symbol.iterator] (codegen/iterables.ts).
        if (n.computed && n.property.type === "MemberExpression" && !n.property.computed && n.property.object.type === "Identifier" &&
            n.property.object.name === "Symbol" && n.property.property.type === "Identifier" && n.property.property.name === "iterator")
          return { kind: "MemberExpr", object, property: "[Symbol.iterator]", pos };
        if (n.computed) return { kind: "IndexExpr", object, index: this.expr(n.property), pos, ...optional };
        return { kind: "MemberExpr", object, property: n.property.name, pos: n.property.start, ...(nonNull && { nonNull }), ...optional };
      }
      case "CallExpression": {
        if (n.typeArguments && n.callee.type !== "Identifier" && n.callee.type !== "MemberExpression")
          return fail(n.typeArguments, "type arguments on a method call are not supported yet", "annotate the result instead: const users = result.rows as User[];");
        if (n.callee.type === "Identifier" && !n.optional) {
          if (n.callee.name === "match") return this.match(n);
          if (n.callee.name === "requires" || n.callee.name === "ensures")
            fail(n, "a contract must be at the start of the function body");
        }
        const callee = this.expr(n.callee);
        // m.get(k)!.push(4): the method belongs to the value, not to the optional one.
        if (callee.kind === "MemberExpr" && callee.nonNull) {
          callee.object = { kind: "CastExpr", value: callee.object, target: nonNullTarget(callee.object.pos), pos: callee.object.pos };
          callee.nonNull = undefined;
        }
        // app.get("/path", authenticate, async (req, res) => ...), app.use(async (req, res, next) => ...):
        // async arrows of a route (handler and middleware) and of app.use.
        const [path, ...handlers] = n.arguments;
        const property = n.callee.type === "MemberExpression" && !n.callee.computed && n.callee.property.type === "Identifier"
          ? n.callee.property.name : undefined;
        const route = property !== undefined && ["get", "post", "put", "patch", "delete"].includes(property) && n.arguments.length >= 2 &&
          path?.type === "Literal" && typeof path.value === "string";
        const outer = this.routeHandlers;
        // Handlebars.registerHelper("money", (value: double, unit?: string) => ...): a function (handlebars.ts).
        if (property === "registerHelper" && n.callee.type === "MemberExpression" && n.callee.object.type === "Identifier" && n.callee.object.name === this.handlebars)
          for (const a of n.arguments.flatMap((a): O.Node[] => a.type === "ObjectExpression" ? a.properties.flatMap(p => p.type === "Property" ? [p.value] : []) : [a]))
            if (a.type === "ArrowFunctionExpression") this.topArrows.add(a);
        // Promise.all(items.map(async (item) => ...)): promises.ts.
        this.routeHandlers = route || property === "run" || (this.socketIO && property === "on")
          ? new Set(handlers) : property === "use" ? new Set(n.arguments) : promiseArrows(n, outer);
        const args = this.arguments(property === "stringify" ? stringifyArguments(n) : n.arguments, property === "push" || property === "set", property);
        this.routeHandlers = outer;
        // xs.map(String) → xs.map(x => String(x)).
        const only = args[0];
        if (property === "map" && args.length === 1 && only?.kind === "Identifier" && only.name === "String")
          args[0] = { kind: "ArrowExpr", params: [{ name: "x", type: undefined, pos: only.pos }], pos: only.pos,
            body: { kind: "CallExpr", callee: only, args: [{ kind: "Identifier", name: "x", pos: only.pos }], pos: only.pos } };
        const last = args.at(-1);
        if (last?.kind === "ArrowExpr") last.after = this.comments.take(n.end - 1);
        // Promise.all([f(), g()]): the calls are awaited together (promises.ts).
        const call = lowerPromiseAll({ kind: "CallExpr", callee, args, pos,
          ...(n.typeArguments && { typeArgs: n.typeArguments.params.map(typeNode) }), ...(n.optional && { optional: true }) });
        return call.kind === "CallExpr" ? lowerBoolean(lowerEntries(property === "from" || property === "keys" ? lowerArrayLength(call, this.source) : lowerGroups(call)), property, this.source) : call;
      }
      // u?.address?.city: the value of each `?.` is tested once (optionalChain.ts).
      case "ChainExpression": return lowerOptionalChain(this.expr(n.expression));
      case "NewExpression": {
        const callee = n.callee;
        const className = callee.type === "Identifier" ? callee.name
          : callee.type === "MemberExpression" && !callee.computed && callee.object.type === "Identifier" &&
            callee.property.type === "Identifier" ? callee.object.name + "." + callee.property.name : undefined;
        if (!className) return unsupported(n);
        // new Promise(r => setTimeout(r, ms)) without await (promises.ts).
        if (className === "Promise" && sleepDelay(n))
          fail(n, "a wait must be awaited", "await new Promise(resolve => setTimeout(resolve, ms)); in an async function");
        return lowerEntries({ kind: "NewExpr", className, args: this.arguments(n.arguments), pos,
          ...(n.typeArguments && { typeArgs: n.typeArguments.params.map(typeNode) }) });
      }
      case "FunctionExpression": {
        if (!n.generator || !n.body) return unsupported(n);
        this.hasGeneratorExpressions = true;
        const sig = signature(n, e => this.expr(e));
        return { kind: "ArrowExpr", generatorExpression: { name: n.id?.name, ...generics(n.typeParameters) },
          params: sig.params, returnType: generatorReturnType(n, sig.returnType), body: this.block(n.body, true), pos };
      }
      case "ArrowFunctionExpression": return this.arrow(n);
      case "ConditionalExpression":
        return { kind: "ConditionalExpr", test: this.expr(n.test), then: this.expr(n.consequent), else: this.expr(n.alternate), pos };
      case "LogicalExpression": case "BinaryExpression":
        if (n.operator === "instanceof") {
          if (n.right.type !== "Identifier" || !ERROR_CLASSES.has(n.right.name) && !(this.excel && n.right.name === "Date"))
            return fail(n, "instanceof tests only a caught error", "e instanceof Error");
          return { kind: "BinaryExpr", op: "instanceof", left: this.expr(n.left), right: { kind: "Identifier", name: n.right.name, pos: n.right.start }, pos };
        }
        // Only a bigint has `**` (bigInts.ts).
        if ((!binary.has(n.operator) && n.operator !== "**") || n.left.type === "PrivateIdentifier") return unsupported(n);
        return { kind: "BinaryExpr", op: n.operator, left: this.expr(n.left), right: this.expr(n.right), pos };
      case "UnaryExpression":
        if (!["!", "~", "+", "-", "delete", "typeof"].includes(n.operator)) return unsupported(n);
        return { kind: "UnaryExpr", op: n.operator, operand: this.expr(n.argument), pos };
      case "AssignmentExpression":
        // (groups[key] ??= []).push(x) (codegen/recordValues.ts)
        if (n.operator === "??=" && isFresh(n.right)) return { kind: "BinaryExpr", op: "??=", left: this.target(n.left), right: this.expr(n.right), pos };
        if (isAssignedDefault(n.operator)) return fail(n, `\`${n.operator}\` is a statement in rust-ts`, "write it on its own line, then read the variable");
        if (!assignments.has(n.operator)) return unsupported(n);
        return { kind: "AssignExpr", op: n.operator, target: this.target(n.left), value: this.expr(n.right), pos };
      case "UpdateExpression":
        return { kind: "AssignExpr", op: n.operator === "++" ? "+=" : "-=", target: this.target(n.argument),
          postfix: true, gives: n.prefix ? "after" : "before", value: { kind: "Literal", litKind: "number", raw: "1", value: 1, pos }, pos };
      default: return unsupported(n);
    }
  }
}
