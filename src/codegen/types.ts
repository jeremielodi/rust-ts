// Types: internal representation, rust-ts → Rust translation, rendering as Rust text.

import type { TypeNode, TypeParam } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { checkTypeBounds } from "./boundArgs.js";
import { isKindTy, renderApply, resolveKind } from "./kinds.js";
import { resolveFixed, resolveSize } from "./constGenerics.js";
import { resolveReturnType } from "./projections.js";
import { functionsSends, storedFails, storedSends } from "./storedErrors.js";
import { closedName } from "./closedNames.js";
import { satisfies } from "./closedTraits.js";
import { lentType } from "./lending.js";
import { isSyncName, renderSyncType, resolveSyncType } from "./syncTypes.js";
import { isSharedName, renderSharedType, resolveSharedType } from "./sharedTypes.js";
import { exchangeType, isStreamName, resolveStreamType } from "./streamTypes.js";
import { INDEX_TYPE } from "../parser.js";
import { SQL_VALUE } from "../sqlUnion.js";
import { WORD_TYPE } from "../wordUnion.js";

/** Structured Rust type: `i32`, `String`, `Vec<i32>`, `Option<String>`, `Point`, `()`, `_` (unknown). */
export interface Ty {
  /** A generator body starts on iteration. Its call only constructs the iterator. */
  generatorName?: string;
  /** Generator<T, void, N | undefined>: next() may leave out the value (sentValues.ts). */
  sentOptional?: boolean;
  typedBytes?: boolean;
  /** `new ArrayBuffer(n)`: bytes that are read through a view. */
  buffer?: boolean;
  name: string;
  args: Ty[];
  trait?: boolean;
  /** The value of a cell of exceljs that is undefined when there is none, not null: a note, the result of a formula. */
  absent?: boolean;
  /** The enum that holds any class of the interface, `AnyStore`: it has no `dyn` version (closedTraits.ts). */
  closed?: string;
  /** An argument of a callback that a generic interface declares with its type parameter: `&i32`, `&String`. */
  lentArg?: boolean;
  /** A Vec of a fixed length, `[T; N]`: a number or a parameter (constGenerics.ts). */
  size?: Ty;
  /** The hidden type of a function result, `impl Shape` (implTrait.ts). */
  impl?: boolean;
  /** Positional TypeScript arguments that become named Rust associated types. */
  associated?: (string | undefined)[];
  /** The associated types that a bound leaves open, `Source<unknown>` (projections.ts). */
  open?: Set<number>;
  /** The associated types that borrow, aligned with args (lending.ts). */
  lent?: (TypeParam | undefined)[];
  /** A kind: its type, with this["T"] as argument (kinds.ts). */
  kindBody?: Ty;
  /** A kind parameter: its Rust path, `M::F`. */
  path?: string;
  /** A function kept in a field or a collection, `Box<dyn Fn(..)>` (storedFunctions.ts). */
  stored?: boolean;
  send?: boolean;
  asyncFn?: boolean;
  /** User enum: `Copy`, `Eq`, `Hash`, printable through a generated `Display`. */
  enum?: boolean;
  /** An optional value that is null in JavaScript when it is missing, not undefined (urls.ts). */
  nullable?: boolean;
}

export const ty = (name: string, ...args: Ty[]): Ty => ({ name, args });

export const UNKNOWN = ty("_");
export const UNIT = ty("()");
export const I32 = ty("i32");
export const F64 = ty("f64");
export const BOOL = ty("bool");
export const STRING = ty("String");
export const BYTES = ty("Vec", ty("u8"));
export const UINT8_ARRAY: Ty = { ...BYTES, typedBytes: true };
export const ARRAY_BUFFER: Ty = { ...UINT8_ARRAY, buffer: true };
export const RESPONSE = ty("crate::RustTsFetchResponse");
/** URL and URLSearchParams (urls.ts). */
export const URL_TYPE = ty("crate::RustTsUrl");
export const SEARCH_PARAMS = ty("crate::RustTsSearchParams");
/** The handle of setTimeout / setInterval (timers.ts): a number, Copy. */
export const TIMER = ty("crate::RustTsTimer");
/** A Date: milliseconds in a double, Copy (dates.ts). */
export const DATE = ty("crate::RustTsDate");
export const DURATION = ty("std::time::Duration");
export const UUID = ty("::uuid::Uuid");
/** bigint: an integer without a limit (bigInts.ts). */
export const BIGINT = ty("BigInt");
export const isBigInt = (t: Ty): boolean => t.name === BIGINT.name;
/** A RegExp: a handle on a pattern of the regex crate, cheap to clone (regex.ts). */
export const REGEXP = ty("crate::RustTsRegExp");
/** new Intl.NumberFormat(...) (numberLocales.ts). */
export const NUMBER_FORMAT = ty("crate::RustTsNumberFormat");
/** A template of Handlebars, and a text that it writes as it is (handlebars.ts). */
export const TEMPLATE = ty("crate::RustTsTemplate");
export const SAFE_TEXT = ty("crate::RustTsSafeString");
/** The result of Papa.parse<T>, whose argument is T (csv.ts). */
export const CSV_RESULT = ty("crate::RustTsCsvResult"), CSV_ERROR = ty("crate::RustTsCsvError"), CSV_META = ty("crate::RustTsCsvMeta");
/** The handles on a workbook of exceljs, and the value of a cell (excel.ts). */
export const EXCEL_BOOK = ty("crate::RustTsWorkbook"), EXCEL_SHEET = ty("crate::RustTsWorksheet"), EXCEL_ROW = ty("crate::RustTsRow"),
  EXCEL_COLUMN = ty("crate::RustTsColumn"), EXCEL_CELL = ty("crate::RustTsCell"), CELL_VALUE = ty("crate::RustTsCellValue"), EXCEL_TABLE = ty("crate::RustTsTable");
/** The handles on a browser of puppeteer and on one of its pages (puppeteer.ts). */
export const BROWSER = ty("crate::RustTsBrowser"), BROWSER_PAGE = ty("crate::RustTsPage");
/** An object of docx, or its options (word.ts). */
export const WORD = ty("crate::RustTsWord");
const EXCEL_TYPES: Record<string, Ty> = { "xl:book": EXCEL_BOOK, "xl:sheet": EXCEL_SHEET, "xl:row": EXCEL_ROW, "xl:column": EXCEL_COLUMN, "xl:cell": EXCEL_CELL, "xl:value": CELL_VALUE, "xl:table": EXCEL_TABLE };
/** Record<string, T>: the name of the runtime type (records.ts). */
export const RECORD = "crate::RustTsRecord";
/** A caught error (`catch (e)`, `e as Error`): see errors.ts. */
export const ERROR = ty("crate::RustTsError");
export const ERROR_TYPES = new Set(["Error", "TypeError", "RangeError", "SyntaxError"]);
// node-postgres (see postgres.ts); "pg:Pool" names cannot be written in TypeScript.
export const PG_POOL = ty("sqlx::PgPool");
export const PG_CLIENT = ty("sqlx::pool::PoolConnection<sqlx::Postgres>");
export const PG_RESULT = ty("crate::RustTsPgResult");
/** One value of an array of SQL parameters of several types, as pg sends it (sqlValues.ts). */
export const PG_VALUE = ty("crate::RustTsPgValue");
const PG_TYPES: Record<string, Ty> = { "pg:Pool": PG_POOL, "pg:PoolClient": PG_CLIENT, "pg:QueryResult": PG_RESULT };
/** A WebSocket connection of the ws package (see ws.ts); "ws:WebSocket" cannot be written in TypeScript. */
export const WS_CLIENT = ty("WsClient");
export const isBytes = (t: Ty) => t.name === "Vec" && t.args[0]?.name === "u8";

const INTS = ["i8", "i16", "i32", "i64", "i128", "isize", "u8", "u16", "u32", "u64", "u128", "usize"];
const FLOATS = ["f32", "f64"];

/** rust-ts type names (TS, C-like aliases, Rust) → Rust type. */
const ALIASES: Record<string, string> = {
  number: "i32", int: "i32", long: "i64", short: "i16", byte: "u8",
  float: "f32", double: "f64",
  boolean: "bool", bool: "bool", char: "char",
  string: "String", String: "String",
  void: "()",
};

/** Known generic types: rust-ts name → [Rust name, number of type arguments]. */
const GENERICS: Record<string, [string, number]> = {
  Array: ["Vec", 1], Vec: ["Vec", 1],
  Map: ["HashMap", 2], HashMap: ["HashMap", 2],
  Set: ["HashSet", 1], HashSet: ["HashSet", 1],
  Option: ["Option", 1], Result: ["Result", 2],
  Mutex: ["Mutex", 1], JoinHandle: ["JoinHandle", 1],
};

export const isInt = (t: Ty) => INTS.includes(t.name);
export const isFloat = (t: Ty) => FLOATS.includes(t.name);
export const isNumeric = (t: Ty) => isInt(t) || isFloat(t);
export const isString = (t: Ty) => t.name === "String";
export const isKnown = (t: Ty) => t.name !== "_";

/** Types printable with `{}`; the others (struct, Vec, Option...) use `{:?}`. */
export function isDisplay(t: Ty): boolean {
  if (t.name === "RustTsOutput") return t.args.every(isDisplay);
  return isNumeric(t) || !!t.enum || ["bool", "char", "String", "str", "_", ERROR.name, BIGINT.name].includes(t.name);
}

/**
 * Translates a type written in the source.
 * `userTypes` holds the file's interfaces/classes, so unknown types can be reported.
 */
type UserTypes = ReadonlyMap<string, {
  derive?: import("../ast.js").DeriveOptions;
  nativeType?: Ty;
  isTrait: boolean;
  closed?: { name: string };
  enumInfo?: unknown;
  typeParams?: import("../ast.js").TypeParam[];
  traits?: ReadonlySet<string>;
  standard?: import("./standard.js").StandardTraits;
  implementedTypes?: ReadonlyMap<string, Ty>;
  parameter?: TypeParam;
  kindBody?: Ty;
  kindPath?: string;
}>;

export const holdsFunction = (t: Ty): boolean => t.name === "Fn" || t.args.some(holdsFunction);
/** The type of a place that keeps the value: its functions are boxed. */
export const asStored = (t: Ty): Ty => !holdsFunction(t) ? t : { ...t, args: t.args.map(asStored), ...(t.name === "Fn" && { stored: true }) };

/** The functions inside a collection are boxed; a parameter or a result of a function type is not. */
export function resolveType(node: TypeNode, userTypes: UserTypes): Ty {
  const t = resolveWritten(node, userTypes);
  if (!t.args.some(holdsFunction)) return t;
  return { ...t, args: t.args.map(a => t.name === "Option" && a.name === "Fn" ? { ...a, args: a.args.map(asStored) } : asStored(a)) };
}

function resolveWritten(node: TypeNode, userTypes: UserTypes): Ty {
  // (string | int | undefined)[]: SQL parameters of several types (sqlUnion.ts).
  const sqlArray = node.kind === "ArrayType" ? node.elem : node.kind === "TypeRef" && node.name === "Array" && node.args.length === 1 ? node.args[0] : undefined;
  if (sqlArray?.kind === "TypeRef" && sqlArray.name === SQL_VALUE) return ty("Vec", PG_VALUE);
  if (node.kind === "TypeRef" && node.name === SQL_VALUE) return PG_VALUE;
  if (node.kind === "ArrayType") return ty("Vec", resolveType(node.elem, userTypes));
  if (node.kind === "FunctionType") {
    const args = node.args.map(a => resolveType(a, userTypes));
    const ret = node.result;
    if (ret.kind === "TypeRef" && ret.name === "Promise" && ret.args.length === 1)
      return { ...ty("Fn", ...args, resolveType(ret.args[0]!, userTypes)), asyncFn: true, stored: true };
    return ty("Fn", ...args, resolveType(ret, userTypes));
  }
  if (node.kind === "TupleType") return ty("Tuple", ...node.elems.map(e => resolveType(e, userTypes)));
  if (node.kind === "LiteralType")
    throw new CompileError("a string literal type is only allowed as the tag field of a union member", node.pos, 'e.g. type Shape = { kind: "circle"; r: double } | ...');
  const { name, args, pos } = node;
  const kind = resolveKind(node, userTypes);
  if (kind) return kind;
  const projected = resolveReturnType(node, userTypes);
  if (projected) return projected;
  const fixed = resolveFixed(node, userTypes);
  if (fixed) return fixed;
  if (ERROR_TYPES.has(name) && !userTypes.has(name) && !args.length) return ERROR;
  // NodeJS.Timeout: the value of setTimeout and setInterval (timers.ts).
  if ((name === "NodeJS.Timeout" || name === "NodeJS.Timer") && !userTypes.has(name)) return TIMER;
  if (name === "Date" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("Date takes no type arguments", pos);
    return DATE;
  }
  if ((name === "URL" || name === "URLSearchParams") && !args.length && !userTypes.has(name)) return name === "URL" ? URL_TYPE : SEARCH_PARAMS;
  if (name === "Intl.NumberFormat" && !args.length && !userTypes.has("Intl")) return NUMBER_FORMAT;
  if (name === "HandlebarsTemplateDelegate" && !userTypes.has(name)) return TEMPLATE;
  if (name === "hb:safe") return SAFE_TEXT;
  if (name === "csv:result") return { ...CSV_RESULT, args: args.length === 1 ? [resolveType(args[0]!, userTypes)] : [UNKNOWN] };
  if (name === "csv:error" || name === "csv:meta") return name === "csv:error" ? CSV_ERROR : CSV_META;
  if (name === WORD_TYPE) return WORD;
  if (name === "pup:browser" || name === "pup:page") return name === "pup:page" ? BROWSER_PAGE : BROWSER;
  if (Object.hasOwn(EXCEL_TYPES, name)) return EXCEL_TYPES[name]!;
  if (name === "bigint" && !args.length) return BIGINT;
  if (name === "RegExp" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("RegExp takes no type arguments", pos);
    return REGEXP;
  }
  if (name === "Response" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("Response takes no type arguments", pos);
    return RESPONSE;
  }
  if (name === "sio:socket") return ty("socketioxide::extract::SocketRef");
  if (name === "JsonValue" && !userTypes.has(name) && !args.length) return ty("serde_json::Value");
  if (name === "json:value" || name === "sio:auth") return ty("serde_json::Value");
  if (name === "sio:io") return ty("socketioxide::SocketIo");
  if (name === "ws:WebSocket") {
    if (args.length) throw new CompileError("WebSocket takes no type arguments", pos);
    return WS_CLIENT;
  }
  const pg = PG_TYPES[name];
  if (pg) {
    if (args.length) throw new CompileError("pg types take no type arguments here", pos);
    return pg;
  }
  // Response parameter of an Express route handler (see express.ts).
  if (name === "express.Response" && !userTypes.has(name)) return ty("crate::ExpressResponse");
  // The request read by handlers and middleware (req.query, req.path...: see expressRequest.ts).
  if (name === "express.Incoming" && !userTypes.has(name)) return ty("ExpressIncoming");
  // multer: the files (req.file), the body that the route reads, and req.body (see expressMulter.ts).
  if (name === "Express.Multer.File" && !userTypes.has(name)) return ty("ExpressFile");
  if (name === "express.Multipart" && !userTypes.has(name)) return ty("ExpressMultipart");
  if (name === "express.Body" && !userTypes.has(name)) return ty("ExpressBody");
  // { [fieldname: string]: T } outside the cast of req.files (expressMulter.ts reads it there).
  // The result of Object.groupBy: r[key] is already optional.
  const partial = args[0];
  if (name === "Partial" && !userTypes.has(name) && args.length === 1 && partial?.kind === "TypeRef" && partial.name === "Record") return resolveType(partial, userTypes);
  // Record<string, T> and { [key: string]: T }: a dictionary with the key order of JavaScript (records.ts).
  if ((name === "Record" && !userTypes.has(name)) || name === INDEX_TYPE) {
    if (args.length !== 2) throw new CompileError("Record expects a key type and a value type", pos, "Record<string, T>");
    const key = args[0]!;
    if (key.kind !== "TypeRef" || key.name !== "string") throw new CompileError("the keys of a Record are strings", key.pos, "Record<string, T>");
    return ty(RECORD, resolveType(args[1]!, userTypes));
  }
  // Request, Response and NextFunction imported from express (renamed by express.ts).
  if (name.startsWith("express:"))
    throw new CompileError(`the Express ${name.slice(8)} type can only annotate a route handler parameter`, pos,
      "(req: Request, res: Response) => { ... }");
  if ((name === "Arena" || name === "StaticRef") && !userTypes.has(name)) {
    if (args.length !== 1) throw new CompileError(name + " requires one type argument", pos);
    const item = resolveType(args[0]!, userTypes);
    if (!isCopy(item)) throw new CompileError(name + " requires Copy elements", pos);
    return ty(name === "Arena" ? "RustTsArena" : "$StaticRef", item);
  }
  if (name === "Volatile" && !userTypes.has(name)) {
    if (args.length !== 1) throw new CompileError("expected Volatile<T>", pos);
    const inner = resolveType(args[0]!, userTypes);
    if (!/^[iu](8|16|32|64)$/.test(inner.name)) throw new CompileError("Volatile requires a fixed-width integer up to 64 bits", pos);
    return ty("$Volatile", inner);
  }
  if (name === "f32x4" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("f32x4 takes no type arguments", pos);
    return ty("wide::f32x4");
  }
  if (["TcpListener", "TcpStream", "UdpSocket"].includes(name) && !userTypes.has(name)) {
    if (args.length) throw new CompileError(name + " takes no type arguments", pos);
    return ty("std::net::" + name);
  }
  if ((name === "ReadOnlyFile" || name === "MappedBytes") && !userTypes.has(name)) {
    if (args.length) throw new CompileError(name + " takes no type arguments", pos);
    return ty(name === "ReadOnlyFile" ? "std::fs::File" : "memmap2::Mmap");
  }
  if (name === "ProcessOutput" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("ProcessOutput takes no type arguments", pos);
    return ty("RustTsProcessOutput");
  }
  if (name === "CString" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("CString takes no type arguments", pos);
    return ty("std::ffi::CString");
  }
  if ((name === "Ptr" || name === "MutPtr") && !userTypes.has(name)) {
    if (args.length !== 1) throw new CompileError("expected " + name + "<T>", pos);
    return ty("$" + name, resolveType(args[0]!, userTypes));
  }
  if (name === "Uint8Array" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("Uint8Array takes no type arguments", pos);
    return UINT8_ARRAY;
  }
  if (name === "DataView" && !userTypes.has(name))
    throw new CompileError("DataView is a local borrow", pos, "keep it in a variable or a parameter: construct the view where it is used");
  if (name === "ArrayBuffer" && !userTypes.has(name) && !args.length) return ARRAY_BUFFER;
  if (name === "Buffer" && !userTypes.has(name)) {
    if (args.length) throw new CompileError("Buffer takes no type arguments", pos);
    return BYTES;
  }

  const alias = ALIASES[name];
  if (alias) {
    if (args.length) throw new CompileError(`type \`${name}\` takes no arguments`, pos);
    return ty(alias);
  }
  if (INTS.includes(name) || FLOATS.includes(name)) return ty(name);

  if (isSharedName(name)) return resolveSharedType(name, args.map(a => resolveType(a, userTypes)), message => {
    throw new CompileError(message, pos);
  });
  if (isSyncName(name)) return resolveSyncType(name, args.map(a => resolveType(a, userTypes)), message => {
    throw new CompileError(message, pos);
  })!;
  // IteratorResult<T>: what next() of a class iterator returns, Some(value) or None (classIterators.ts).
  if (name === "IteratorResult" && !userTypes.has(name)) {
    if (args.length !== 1) throw new CompileError("IteratorResult takes the type of the values", pos, "next(): IteratorResult<int>");
    return ty("Option", resolveType(args[0]!, userTypes));
  }
  if ((name === "Generator" || name === "IterableIterator") && !userTypes.has(name)) {
    // Generator<T, void, N>: next(value) gives an N to the generator (sentValues.ts).
    if (name === "Generator" && (args.length === 2 || args.length === 3)) {
      const [item, result, sent] = args.map(a => resolveType(a, userTypes));
      return exchangeType("RustTsExchange", item!, result!, sent);
    }
    if (args.length !== 1) throw new CompileError("a generator takes one item type", pos);
    return ty("RustTsGenerator", resolveType(args[0]!, userTypes));
  }
  // AsyncGenerator<T>: the stream of an async generator (asyncStreams.ts).
  if (isStreamName(name)) return resolveStreamType(name, args.map(a => resolveType(a, userTypes)), message => {
    throw new CompileError(message, pos);
  });
  const generic = GENERICS[name];
  if (generic) {
    const [rustName, arity] = generic;
    if (args.length !== arity) {
      const example = arity === 1 ? `${name}<int>` : `${name}<string, int>`;
      throw new CompileError(`\`${name}\` expects ${arity} type argument(s), ${args.length} given`, pos, `example: ${example}`);
    }
    const resolved = args.map((a) => resolveType(a, userTypes));
    if (rustName === "HashMap" || rustName === "HashSet") checkHashable(resolved[0]!, args[0]!.pos, name, userTypes);
    return ty(rustName, ...resolved);
  }

  const info = userTypes.get(name);
  if (info && !info.enumInfo && args.length !== (info.typeParams?.length ?? 0))
    throw new CompileError(`type ${name} expects ${info.typeParams?.length ?? 0} type argument(s), ${args.length} given`, pos);
  if (info?.nativeType) return info.nativeType;
  if (userTypes.get(name)?.enumInfo) {
    if (args.length) throw new CompileError(`enum \`${name}\` takes no type arguments`, pos);
    return enumTy(name);
  }
  if (info) {
    const resolved = args.map((a, i) => {
      if (info.typeParams?.[i]?.const) return resolveSize(a, userTypes);
      const actual = resolveType(a, userTypes);
      for (const bound of info.typeParams?.[i]?.bounds ?? []) {
        if (!satisfies(actual, bound, userTypes))
          throw new CompileError(`${renderType(actual)} does not implement ${bound} in ${name}`, a.pos);
      }
      return actual;
    });
    checkTypeBounds(info.typeParams, resolved, args.map(a => a.pos), userTypes);
    const result = ty(name, ...resolved);
    if (info.isTrait) {
      result.trait = true;
      if (info.closed) result.closed = info.closed.name;
      if (info.typeParams?.some(p => p.associated))
        result.associated = info.typeParams.map(p => p.associated ? p.name : undefined);
      if (info.typeParams?.some(p => p.lends)) result.lent = info.typeParams.map(p => p.lends ? p : undefined);
    }
    return result;
  }

  throw new CompileError(`unknown type \`${name}\``, pos, suggestType(name));
}

/** Rust hashing needs `Eq + Hash`: integers, bool, char and String (not floats nor structs). */
export function isHashable(t: Ty): boolean {
  return isInt(t) || !!t.enum || ["bool", "char", "String", BIGINT.name, UUID.name, DURATION.name].includes(t.name);
}

export const enumTy = (name: string): Ty => ({ name, args: [], enum: true });

export function checkHashable(t: Ty, pos: number, collection: string, userTypes: UserTypes): void {
  if (isHashable(t)) return;
  const names = userTypes.get(t.name)?.derive?.names;
  if (names?.includes("Hash") && (names.includes("Eq") || names.includes("Ord"))) return;
  const standard = userTypes.get(t.name)?.standard;
  if (standard?.equality) {
    standard.keyPos ??= pos;
    return;
  }
  const role = collection === "Map" || collection === "HashMap" ? "a Map key" : "a Set element";
  const hint = "use int, long, string, bool, char, an enum or a class with equals or compareTo";
  if (isFloat(t)) throw new CompileError(`a floating-point number cannot be used as ${role}`, pos, hint + " (e.g. cents as an int)");
  throw new CompileError(`type \`${renderType(t)}\` cannot be used as ${role}`, pos, hint);
}

function suggestType(name: string): string {
  const lower = name.toLowerCase();
  if (lower === "integer") return "use `int` (or `number`)";
  if (lower === "str") return "use `string`";
  if (lower === "list" || lower === "vector") return "use `T[]` or `Array<T>`";
  if (lower === "dict" || lower === "record") return "use `Map<K, V>`";
  return "available types: int, long, double, float, bool, char, string, T[], Map<K, V>, Option<T>, Result<T, E>, or an interface/class of the file";
}

/**
 * Collections iterated somewhere in the program use the generated insertion-ordered types
 * (JavaScript iteration order); the others stay std `HashMap` / `HashSet`. Set by generate().
 */
let ordered: ReadonlySet<string> = new Set();
export function setOrderedCollections(names: ReadonlySet<string>): void {
  ordered = names;
}

/** Rust name of a collection type: `HashMap`, or `OrderedMap` when maps are iterated. */
export function collectionName(name: "HashMap" | "HashSet"): string {
  return ordered.has(name) ? (name === "HashMap" ? "OrderedMap" : "OrderedSet") : name;
}

/** Rust puts all positional arguments before associated type bindings. */
export function traitPath(t: Ty, uses?: Set<string>, implementation = false): string {
  const args = t.args.filter((_, i) => !t.associated?.[i]).map(a => renderType(a, uses));
  if (!implementation) t.associated?.forEach((name, i) => {
    const lent = t.lent?.[i];
    // A kind parameter is the associated type of the bound itself (kinds.ts).
    if (isKindTy(t.args[i]!) || t.open?.has(i)) return;
    if (name) args.push(lent ? `${name}<'a> = ${lentType(t.args[i]!, lent, uses)}` : name + " = " + renderType(t.args[i]!, uses));
  });
  // A borrowed item is known for any lifetime: `for<'a> Lending<Item<'a> = &'a T>`.
  // In a generic class, rustc requires a value that borrows nothing itself, as every rust-ts class.
  if (!implementation && t.lent) return `for<'a> ${t.name}<${args.join(", ")}>${t.lent.some(p => p?.held) ? " + 'static" : ""}`;
  return args.length ? t.name + "<" + args.join(", ") + ">" : t.name;
}

/** Renders a type as Rust. Records the required imports in `uses`. */
export function renderType(t: Ty, uses?: Set<string>): string {
  if (t.name === "$StaticRef") return "&'static " + renderType(t.args[0]!, uses);
  if (t.name === "$Volatile") return "*mut " + t.args[0]!.name;
  if (t.name === "$Ptr" || t.name === "$MutPtr")
    return (t.name === "$Ptr" ? "*const " : "*mut ") + renderType(t.args[0]!, uses);
  if (t.name === "Fn") {
    if (t.asyncFn) {
      const params = t.args.slice(0, -1).map(a => renderType(a, uses)).join(", ");
      const output = renderType(t.args.at(-1)!, uses);
      const future = `std::pin::Pin<Box<dyn std::future::Future<Output = ${t.stored && storedFails(t) ? `Result<${output}, crate::RustTsError>` : output}>${t.stored && storedSends() ? " + Send" : ""}>>`;
      const signature = `Fn(${params}) -> ${future}`;
      return t.stored ? `Box<dyn ${signature}${storedSends() ? " + Send + Sync" : t.send ? " + Send" : ""}>` : "impl " + signature;
    }
    const args = t.args.slice(0, -1).map(a => a.lentArg ? "&" + renderType(a, uses) : isCopy(a) ? renderType(a, uses) : isString(a) ? "&str" : lentValue(a, uses));
    const ret = t.args.at(-1)!;
    if (t.stored) return `Box<dyn Fn(${args.join(", ")})${storedFails(t) ? ` -> Result<${renderType(ret, uses)}, crate::RustTsError>` : ret.name === "()" ? "" : " -> " + renderType(ret, uses)}${functionsSends() ? " + Send + Sync" : t.send ? " + Send" : ""}>`;
    return "impl Fn(" + args.join(", ") + ") -> " + renderType(ret, uses);
  }
  const applied = renderApply(t, uses);
  if (applied) return applied;
  if (t.size) return `[${renderType(t.args[0]!, uses)}; ${t.size.name}]`;
  if (t.impl) return "impl " + traitPath(t, uses);
  if (t.closed) return closedName(t);
  if (t.trait) return "Box<dyn " + traitPath(t, uses) + ">";
  if (t.name === "Tuple") return `(${t.args.map(a => renderType(a, uses)).join(", ")}${t.args.length === 1 ? "," : ""})`;
  const sync = renderSyncType(t, uses) ?? renderSharedType(t, uses);
  if (sync) return sync;
  // A Mutex is shared between threads: Arc<Mutex<T>>.
  if (t.name === "Mutex") {
    uses?.add("use std::sync::Arc;");
    uses?.add("use std::sync::Mutex;");
    return `Arc<Mutex<${renderType(t.args[0] ?? ty("_"), uses)}>>`;
  }
  if (t.name === "JoinHandle") {
    uses?.add("use std::thread;");
    return `thread::JoinHandle<${renderType(t.args[0] ?? ty("_"), uses)}>`;
  }
  let name = t.name;
  if (name === "HashMap" || name === "HashSet") {
    name = collectionName(name);
    if (name === t.name) uses?.add(`use std::collections::${name};`);
  }
  // `Box<ListOf, Lists>`: Lists already tells the kind.
  const args = t.args.filter(a => !a.kindBody && !a.path);
  if (args.length === 0) return name;
  return `${name}<${args.map((a) => renderType(a, uses)).join(", ")}>`;
}

export function isCopy(t: Ty): boolean {
  if (t.name === "$StaticRef") return true;
  if (t.name === "$Volatile") return true;
  if (t.name === "wide::f32x4") return true;
  if (t.name === "$Ptr" || t.name === "$MutPtr") return true;
  return !!t.enum || isNumeric(t) || ["bool", "()", "_", TIMER.name, DATE.name, DURATION.name, UUID.name].includes(t.name) ||
    (["Option", "Result", "Tuple"].includes(t.name) && t.args.every(isCopy));
}

/** The argument of a callback: `&User`, and `&dyn Shape` for a value of an interface. */
export const lentValue = (t: Ty, uses?: Set<string>): string => "&" + (t.trait && !t.closed ? "dyn " + traitPath(t, uses) : renderType(t, uses));

/** A `Box<dyn Trait>`, lent with as_ref(): the enum of closedTraits.ts is lent as any value. */
export const isBoxed = (t: Ty): boolean => !!t.trait && !t.closed;

export function containsTrait(t: Ty): boolean {
  // The enum of a closed interface can be copied when its classes can (closedTraits.ts).
  return (!!t.trait && !t.closed) || !!t.impl || !!t.stored || t.args.some(containsTrait);
}
