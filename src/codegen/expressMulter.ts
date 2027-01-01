// multer 2 with memoryStorage: `import multer from "multer"`. An instance declared with
// `const upload = multer({ ... })` becomes a static, and its middleware upload.single(name),
// upload.array(name, maxCount) and upload.fields([...]) a step of the routes that take
// them. The step reads the multipart/form-data body as it arrives, as multer and busboy
// read it (expressMulterRuntime.ts), and fills a local of the handler:
//
//   const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024 } });
//     → static UPLOAD: ExpressMulter = ExpressMulter::new().file_size(1048576);
//   app.post("/avatar", upload.single("avatar"), (req, res) => { const file = req.file; ... });
//     → let mut req_file: Option<ExpressFile> = None;
//       if !UPLOAD.single("avatar").run(multipart, &mut req_file, &mut res).await {
//           return res;
//       }
//
// req.file is an Option<ExpressFile>. req.files is read with a cast that keeps undefined,
// the value of a request that is not multipart/form-data: `req.files as
// Express.Multer.File[] | undefined` (upload.array), `req.files as { [fieldname: string]:
// Express.Multer.File[] } | undefined` (upload.fields, whose fields are read with
// files["avatar"] or files.avatar). The text fields fill req.body. fileFilter, diskStorage,
// upload.none() and upload.any(), the instances of imported modules and the error callback
// (upload.single("file")(req, res, (err) => ...)) are not supported yet.

import type { Block, CallExpr, Comment, Expr, FnDecl, Stmt, TypeNode } from "../ast.js";
import type { ParamInfo } from "./context.js";
import { fail, forEachExpr, rustName, type Ctx } from "./context.js";
import { rustStringLiteral } from "./expr.js";
import { EXPRESS_RES, forEachStmt, type ExpressApp, type Route } from "./express.js";
import type { ExpressScope } from "./expressModules.js";
import { LITERALS_HINT, LiteralReader, isOptions, type Options, type Value } from "./literalOptions.js";
import { INDEX_TYPE } from "../parser.js";
import { type Out } from "./stmt.js";
import { BOOL, BYTES, I32, STRING, ty, type Ty } from "./types.js";

/** `const upload = multer({ ... })`, or `multer({ ... })` written in a route. */
interface Instance {
  /** The static that holds it: UPLOAD. */
  staticName: string;
  /** The calls of its builder, after ExpressMulter::new(). */
  calls: string[];
  /** Its name in the source, for the messages. */
  name: string;
  comments?: Comment[];
  after?: Comment[];
}

type Strategy = "single" | "array" | "fields";

/** upload.single("avatar") among the middleware of a route. */
interface Upload {
  instance: Instance;
  strategy: Strategy;
  /** The fields that take files, and how many each: undefined for no limit. */
  fields: { name: string; maxCount?: number }[];
  /** The names of the handler's locals, given while its handler is lowered. */
  out?: string;
  multipart?: string;
  body?: string;
}

interface Registry {
  ctx: Ctx;
  /** The local name of multer. */
  local: string;
  declared: Map<string, Instance>;
  /** `multer({ ... })` written in a route, by its call. */
  inline: Map<Expr, Instance>;
  all: Instance[];
  /** The middleware of the routes, by their call: upload.single("avatar"). */
  steps: Map<Expr, Upload>;
  emitted?: boolean;
}

const registries = new WeakMap<ExpressApp, Registry>();
/** The upload of the route being lowered: found by uploadOf, named by lowerUploadReads, finished by finishUpload. */
let current: Upload | undefined;
const routeUploads = new WeakMap<Route, Upload>();

const FILE = ty("ExpressFile");
const MULTIPART = ty("ExpressMultipart");
const BODY = ty("ExpressBody");
const MIDDLEWARE = "supported: upload.single(name), upload.array(name, maxCount) and upload.fields([{ name, maxCount }])";

/** The type of req.files for each strategy, as the handler's local holds it. */
function outType(strategy: Strategy, pos: number): TypeNode {
  const file: TypeNode = { kind: "TypeRef", name: "Express.Multer.File", args: [], pos };
  const files: TypeNode = { kind: "ArrayType", elem: file, pos };
  const value: TypeNode = strategy === "single" ? file : strategy === "array" ? files
    : { kind: "TypeRef", name: "Map", args: [{ kind: "TypeRef", name: "string", args: [], pos }, files], pos };
  return { kind: "TypeRef", name: "Option", args: [value], pos };
}

function outTy(strategy: Strategy): Ty {
  const files = ty("Vec", FILE);
  return ty("Option", strategy === "single" ? FILE : strategy === "array" ? files : ty("HashMap", STRING, files));
}

/**
 * The fields of a file, for `file.originalname`: an ExpressFile of the runtime, which the
 * program does not declare. The fields of diskStorage (path, destination, filename) and
 * the stream of the storage engines are missing, as in the files of memoryStorage.
 */
function declareFileType(ctx: Ctx, pos: number): void {
  if (ctx.types.has(FILE.name)) fail(`\`${FILE.name}\` is the name of the files of multer: rename this declaration`, pos);
  const field = (t: Ty) => ({ ty: t, optional: false });
  // Its buffer as JSON.stringify gives it: { type: "Buffer", data: [...] } (expressMulterRuntime.ts).
  ctx.types.set(FILE.name, {
    name: FILE.name, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(), methods: new Map(), ctor: undefined, serialized: true,
    fields: new Map([["fieldname", field(STRING)], ["originalname", field(STRING)], ["encoding", field(STRING)],
      ["mimetype", field(STRING)], ["buffer", field(BYTES)], ["size", field(I32)]]),
  });
}

function isMulter(e: Expr | undefined, local: string): e is CallExpr {
  return e?.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === local;
}

/**
 * `const upload = multer({ ... })` in the entry file: the declaration goes, its instance
 * becomes a static.
 */
export function declareUploads(scope: ExpressScope, ctx: Ctx): void {
  const local = scope.imports.multer;
  if (!local) return;
  const registry: Registry = { ctx, local, declared: new Map(), inline: new Map(), all: [], steps: new Map() };
  registries.set(scope.app, registry);
  declareFileType(ctx, scope.imports.pos);
  for (const s of scope.stmts) {
    if (s.kind !== "LetDecl" || !isMulter(s.init, local)) continue;
    if (s.mutable || s.pattern || s.type)
      fail("declare the multer instance with const", s.pos, `const upload = ${local}({ storage: ${local}.memoryStorage() });`);
    const instance = create(registry, s.init, s.name, rustName(s.name).replace(/^r#/, "").toUpperCase());
    instance.comments = s.comments;
    instance.after = s.after;
    registry.declared.set(s.name, instance);
    scope.removed.add(s);
    scope.top.delete(s.name);
    scope.allowed.add(s.init.callee);
  }
}

function create(registry: Registry, call: CallExpr, name: string, base: string): Instance {
  const calls = readOptions(call, registry.local);
  const taken = new Set(registry.all.map(i => i.staticName));
  let staticName = base;
  for (let n = 2; taken.has(staticName); n++) staticName = `${base}_${n}`;
  const instance: Instance = { staticName, calls, name };
  registry.all.push(instance);
  return instance;
}

// ---------- the options, read as multer 2.5 reads them ----------

const OPTIONS = ["storage", "dest", "limits", "preservePath", "defParamCharset", "fileFilter"];
/** busboy's limits, with the builder call of each (headerPairs changes nothing in busboy's multipart parser). */
const LIMITS: Record<string, string | undefined> = {
  fieldNameSize: "field_name_size", fieldSize: "field_size", fields: "max_fields", fileSize: "file_size", files: "max_files",
  parts: "max_parts", headerPairs: undefined, fieldNestingDepth: "field_nesting_depth", fieldArrayIndexLimit: "field_array_index_limit",
};
/** busboy's charsets: the others decode nothing in busboy 1.6. */
const CHARSETS: Record<string, string> = {
  "utf-8": "Utf8", utf8: "Utf8",
  latin1: "Latin1", ascii: "Latin1", "us-ascii": "Latin1", "iso-8859-1": "Latin1", "iso8859-1": "Latin1", iso88591: "Latin1",
  "iso_8859-1": "Latin1", "windows-1252": "Latin1", "iso_8859-1:1987": "Latin1", cp1252: "Latin1", "x-cp1252": "Latin1",
  utf16le: "Utf16le", "utf-16le": "Utf16le", ucs2: "Utf16le", "ucs-2": "Utf16le", base64: "Base64",
};
const MEMORY = Symbol("memoryStorage");
const INFINITY = Symbol("Infinity");

/** The builder calls of `multer({ ... })`, its options checked. */
function readOptions(call: CallExpr, local: string): string[] {
  const [arg] = call.args;
  if (call.awaited || call.typeArgs || call.args.length > 1 || (arg && arg.kind !== "ObjectExpr"))
    fail(`expected ${local}() or ${local}({ ... })`, call.pos, LITERALS_HINT);
  for (const f of arg?.kind === "ObjectExpr" ? arg.fields : []) {
    if (!OPTIONS.includes(f.name)) fail(`multer has no option ${f.name}`, f.pos, `supported: ${OPTIONS.filter(o => o !== "dest" && o !== "fileFilter").join(", ")}`);
    if (f.name === "dest") fail("the option dest of multer is not supported yet", f.pos, `the files stay in memory: storage: ${local}.memoryStorage()`);
    if (f.name === "fileFilter") fail("the option fileFilter of multer is not supported yet", f.pos, "every file of the fields of the middleware is accepted");
  }
  // multer.memoryStorage(): the only storage yet; Infinity: no limit.
  const special = (e: Expr): Value | undefined => {
    if (e.kind === "Identifier" && e.name === "Infinity") return INFINITY;
    if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || e.callee.object.kind !== "Identifier" || e.callee.object.name !== local) return undefined;
    if (e.callee.property === "diskStorage") fail("diskStorage is not supported yet", e.pos, `the files stay in memory: storage: ${local}.memoryStorage()`);
    if (e.callee.property !== "memoryStorage" || e.args.length || e.awaited) fail(`expected ${local}.memoryStorage()`, e.pos);
    return MEMORY;
  };
  const reader = new LiteralReader("multer", call.pos, special);
  const options = (arg ? reader.read(arg) : Object.create(null)) as Options;
  const calls: string[] = [];
  if ("storage" in options && options.storage !== MEMORY)
    fail(`expected storage: ${local}.memoryStorage()`, reader.at(options, "storage"), "the files stay in memory");
  if ("limits" in options) {
    const limits = options.limits;
    if (!isOptions(limits)) fail("multer expects an object for limits", reader.at(options, "limits"), "limits: { fileSize: 1024 * 1024 }");
    for (const [key, value] of Object.entries(limits)) {
      if (!(key in LIMITS)) fail(`multer has no limit ${key}`, reader.key(limits, key), `limits: ${Object.keys(LIMITS).join(", ")}`);
      // validateLimits: a non-negative integer or Infinity (no limit). The field values
      // have a limit by default, 1 MB.
      const builder = LIMITS[key];
      if (value === INFINITY) {
        if (key === "fieldSize") calls.push("field_size(u64::MAX)");
        continue;
      }
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
        fail(`Expected limits.${key} to be a non-negative integer or Infinity`, reader.at(limits, key));
      if (builder) calls.push(`${builder}(${value >= 2 ** 64 ? "u64::MAX" : BigInt(value).toString()})`);
    }
  }
  if ("preservePath" in options) {
    if (typeof options.preservePath !== "boolean") fail("multer expects true or false for preservePath", reader.at(options, "preservePath"));
    if (options.preservePath) calls.push("preserve_path()");
  }
  if ("defParamCharset" in options) {
    const charset = options.defParamCharset;
    // `options.defParamCharset || 'latin1'`: "" is latin1.
    const variant = typeof charset === "string" ? charset === "" ? "Latin1" : CHARSETS[charset.toLowerCase()] : undefined;
    if (typeof charset !== "string") fail("multer expects the name of a charset for defParamCharset", reader.at(options, "defParamCharset"));
    if (!variant) fail(`the charset ${charset} is not supported yet`, reader.at(options, "defParamCharset"), "utf8, latin1, utf16le or base64");
    if (variant !== "Latin1") calls.push(`def_param_charset(ExpressCharset::${variant})`);
  }
  return calls;
}

// ---------- the middleware of the routes ----------

/** upload.single("avatar"), multer().single("avatar"): the middleware, checked. */
function stepOf(m: Expr, registry: Registry): Upload | undefined {
  const known = registry.steps.get(m);
  if (known) return known;
  const { local } = registry;
  if (m.kind === "Identifier" && registry.declared.has(m.name))
    fail(`\`${m.name}\` is a multer instance: give the route one of its middleware`, m.pos, `${m.name}.single("file")`);
  if (m.kind === "Identifier" && m.name === local || m.kind === "CallExpr" && m.callee.kind === "Identifier" && m.callee.name === local)
    fail(`${local}() makes an instance: give the route one of its middleware`, m.pos, `${local}().single("file")`);
  if (m.kind !== "CallExpr" || m.callee.kind !== "MemberExpr") return undefined;
  const holder = m.callee.object;
  let instance = holder.kind === "Identifier" ? registry.declared.get(holder.name) : undefined;
  if (isMulter(holder, local)) {
    instance = registry.inline.get(holder);
    if (!instance) registry.inline.set(holder, instance = create(registry, holder, local, "MULTER"));
  }
  if (!instance) return undefined;
  const method = m.callee.property;
  const what = `${holder.kind === "Identifier" ? holder.name : local + "()"}.${method}`;
  if (method === "none" || method === "any") fail(`${what}() is not supported yet`, m.pos, MIDDLEWARE);
  if (method !== "single" && method !== "array" && method !== "fields") fail(`multer has no middleware ${method}`, m.pos, MIDDLEWARE);
  if (m.awaited || m.typeArgs) fail(`expected ${what}(...)`, m.pos, MIDDLEWARE);
  const name = (e: Expr | undefined) => e?.kind === "Literal" && typeof e.value === "string" ? e.value : undefined;
  const count = (e: Expr | undefined, owner: string): number | undefined => {
    if (!e) return undefined;
    if (e.kind === "Identifier" && e.name === "Infinity") return undefined;
    const value = e.kind === "Literal" ? e.value : undefined;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
      fail(`${owner} expects a non-negative integer for maxCount`, e.pos, "maxCount: 1");
    return value as number;
  };
  let fields: Upload["fields"];
  if (method === "single") {
    const field = name(m.args[0]);
    if (m.args.length !== 1 || field === undefined) fail(`${what} expects the name of a field`, m.pos, `${what}("avatar")`);
    fields = [{ name: field, maxCount: 1 }];
  } else if (method === "array") {
    const field = name(m.args[0]);
    if (!m.args.length || m.args.length > 2 || field === undefined) fail(`${what} expects the name of a field and a maxCount`, m.pos, `${what}("photos", 5)`);
    fields = [{ name: field, maxCount: count(m.args[1], what) }];
  } else {
    const [list] = m.args;
    if (m.args.length !== 1 || list?.kind !== "ArrayExpr") fail(`${what} expects an array of fields`, m.pos, `${what}([{ name: "avatar", maxCount: 1 }])`);
    fields = list.items.map(({ value: item }) => {
      if (item.kind !== "ObjectExpr") fail("a field of upload.fields is written in place", item.pos, '{ name: "avatar", maxCount: 1 }');
      let field: string | undefined;
      let maxCount: number | undefined;
      for (const f of item.fields) {
        if (f.name === "name") field = name(f.value) ?? fail("the name of a field is a string", f.value.pos);
        else if (f.name === "maxCount") maxCount = count(f.value, what);
        else fail(`a field of upload.fields has no property ${f.name}`, f.pos, "name and maxCount");
      }
      if (field === undefined) fail("a field of upload.fields needs a name", item.pos, '{ name: "avatar", maxCount: 1 }');
      return { name: field, ...(maxCount !== undefined && { maxCount }) };
    });
  }
  const upload: Upload = { instance, strategy: method, fields };
  registry.steps.set(m, upload);
  return upload;
}

/**
 * The multer middleware among those of a route, before its handler is lowered: its
 * handler gets its file locals (lowerUploadReads), its chain the step (uploadStep).
 */
export function uploadOf(chain: Expr[], owner: ExpressScope, holder: ExpressScope, app: ExpressApp): void {
  current = undefined;
  const registry = registries.get(app);
  if (!registry || !owner.entry) return;
  for (const m of chain) {
    const upload = stepOf(m, registry);
    if (!upload) continue;
    if (current) fail("a route reads its body once: give it one multer middleware", m.pos, 'upload.fields([{ name: "avatar" }, { name: "photos" }])');
    if (!holder.entry) fail("multer is not supported yet in a route whose handler is in another module", m.pos, "write the handler in the entry file");
    current = upload;
  }
}

/** `req.file`, `req.files`: the reads of the request in the handler, with their cast. */
function fileReads(body: Block, req: string): { e: Expr & { kind: "MemberExpr" }; cast?: Expr & { kind: "CastExpr" } }[] {
  const casts = new Map<Expr, Expr & { kind: "CastExpr" }>();
  const writes = new Set<Expr>();
  forEachExpr(body, e => {
    if (e.kind === "CastExpr") casts.set(e.value, e);
    if (e.kind === "AssignExpr") writes.add(e.target);
  });
  const out: ReturnType<typeof fileReads> = [];
  forEachExpr(body, e => {
    if (e.kind !== "MemberExpr" || e.object.kind !== "Identifier" || e.object.name !== req || (e.property !== "file" && e.property !== "files")) return;
    if (writes.has(e)) fail(`req.${e.property} is set by multer: read it`, e.pos);
    out.push({ e, cast: casts.get(e) });
  });
  return out;
}

function isFileType(t: TypeNode): boolean {
  return t.kind === "TypeRef" && t.name === "Express.Multer.File" && !t.args.length;
}

function isFilesType(t: TypeNode): boolean {
  return t.kind === "ArrayType" ? isFileType(t.elem) : t.kind === "TypeRef" && t.name === "Array" && t.args.length === 1 && isFileType(t.args[0]!);
}

/** `{ [fieldname: string]: Express.Multer.File[] }` or `Record<string, Express.Multer.File[]>`. */
function isFieldsType(t: TypeNode): boolean {
  if (t.kind !== "TypeRef" || (t.name !== INDEX_TYPE && t.name !== "Record") || t.args.length !== 2) return false;
  const [key, value] = t.args;
  return key!.kind === "TypeRef" && key!.name === "string" && isFilesType(value!);
}

function optional(t: TypeNode): TypeNode | undefined {
  return t.kind === "TypeRef" && t.name === "Option" && t.args.length === 1 ? t.args[0] : undefined;
}

function replace(node: Expr, by: Expr): void {
  for (const key of Object.keys(node)) delete (node as Record<string, unknown>)[key];
  Object.assign(node, by);
}

/**
 * The reads of `req.file` and `req.files` in the handler of a route: the local that its
 * multer middleware fills. `fresh` names the locals. Returns whether the route has one.
 */
export function lowerUploadReads(body: Block, req: string | undefined, fresh: (base: string) => string, readsBody: boolean): boolean {
  const upload = current;
  const reads = req ? fileReads(body, req) : [];
  if (!upload) {
    const [read] = reads;
    if (read) fail(`req.${read.e.property} needs a multer middleware among those of the route`, read.e.pos,
      'app.post("/avatar", upload.single("avatar"), (req, res) => { ... })');
    return false;
  }
  const { strategy } = upload;
  upload.out = fresh(req ? req + (strategy === "single" ? "File" : "Files") : strategy === "single" ? "file" : "files");
  upload.multipart = fresh("multipart");
  if (readsBody) upload.body = fresh("body");
  const id = (pos: number): Expr => ({ kind: "Identifier", name: upload.out!, pos });
  const castHint = strategy === "array" ? "req.files as Express.Multer.File[] | undefined"
    : "req.files as { [fieldname: string]: Express.Multer.File[] } | undefined";
  const maps: string[] = [];
  // if (!req.file) { ...; return; } res.json({ size: req.file.size });
  // The middleware fills its variable: the handler reads a constant, which the test narrows.
  const several = strategy === "single" && reads.length > 1 ? fresh("file") : undefined;
  for (const { e, cast } of reads) {
    if (e.property === "file") {
      if (strategy !== "single") fail(`upload.${strategy}(...) sets req.files: req.file stays undefined`, e.pos, castHint);
      replace(e, several ? { kind: "Identifier", name: several, pos: e.pos } : id(e.pos));
      continue;
    }
    if (strategy === "single") fail("upload.single(...) sets req.file: req.files stays undefined", e.pos, "const file = req.file;");
    if (!cast) fail("cast req.files to read it", e.pos, castHint);
    const inner = optional(cast.target);
    const fits = strategy === "array" ? isFilesType : isFieldsType;
    if (!inner && fits(cast.target))
      fail("req.files may be missing: cast it with | undefined", cast.pos, `${castHint}: it is undefined when the request is not multipart/form-data`);
    if (!inner || !fits(inner)) fail(`upload.${strategy}(...) gives its files as ${castHint.replace("req.files as ", "")}`, cast.pos, castHint);
    if (strategy === "fields") maps.push(fieldsVariable(body, cast));
    replace(cast, id(cast.pos));
  }
  for (const name of maps) lowerFieldReads(body, name);
  if (several) body.body.unshift({ kind: "LetDecl", name: several, type: undefined, mutable: false, pos: body.pos, init: id(body.pos) });
  return true;
}

/** `const files = req.files as { ... } | undefined;`: the variable that holds the files of upload.fields. */
function fieldsVariable(body: Block, cast: Expr): string {
  let name: string | undefined;
  forEachStmt(body.body, s => {
    if (s.kind === "LetDecl" && s.init === cast && !s.pattern) {
      if (s.type) fail("the cast gives the type of the files", s.type.pos, "const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;");
      name = s.name;
    }
  });
  return name ?? fail("declare the files of upload.fields(...) with their cast", cast.pos,
    "const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;");
}

/**
 * `files["avatar"]`, `files.avatar`: the files of a field of upload.fields, an
 * Option<Vec<ExpressFile>> read from the map (`files.get("avatar")`).
 */
function lowerFieldReads(body: Block, name: string): void {
  const reads: (Expr & { kind: "MemberExpr" | "IndexExpr" })[] = [];
  const allowed = new Set<Expr>();
  forEachExpr(body, e => {
    if ((e.kind === "MemberExpr" || e.kind === "IndexExpr") && e.object.kind === "Identifier" && e.object.name === name) {
      reads.push(e);
      allowed.add(e.object);
    }
    // files === undefined: the narrowing of the variable.
    if (e.kind === "BinaryExpr" && ["===", "!==", "==", "!="].includes(e.op))
      for (const side of [e.left, e.right]) if (side.kind === "Identifier" && side.name === name) allowed.add(side);
  });
  forEachExpr(body, e => {
    if (e.kind === "Identifier" && e.name === name && !allowed.has(e))
      fail(`read the files of a field of \`${name}\``, e.pos, `${name}["avatar"] ?? [], or ${name}.avatar`);
  });
  for (const e of reads) {
    if (e.kind === "MemberExpr" && e.nonNull) fail(`the files of a field may be missing: read ${name}.${e.property} ?? []`, e.pos);
    const key: Expr = e.kind === "MemberExpr" ? { kind: "Literal", litKind: "string", value: e.property, raw: JSON.stringify(e.property), pos: e.pos } : e.index;
    const object = e.object;
    replace(e, { kind: "CallExpr", callee: { kind: "MemberExpr", object, property: "get", pos: e.pos }, args: [key], pos: e.pos });
  }
}

/**
 * The step of a route's multer middleware, for lowerSteps: a call of its static, which
 * fills the local of the handler. Undefined for the other middleware.
 */
export function uploadStep(m: Expr, app: ExpressApp): { fn: FnDecl; callee: string; args: Expr[] } | undefined {
  const registry = registries.get(app);
  if (!registry) return undefined;
  const upload = registry.steps.get(m);
  if (!upload?.out) {
    refuseUploadLayer([m], app);
    return undefined;
  }
  const { ctx } = registry;
  const { instance, strategy, fields } = upload;
  const count = (n: number | undefined) => n === undefined ? "None" : `Some(${n})`;
  const made = strategy === "single" ? `single(${rustStringLiteral(fields[0]!.name)})`
    : strategy === "array" ? `array(${rustStringLiteral(fields[0]!.name)}, ${count(fields[0]!.maxCount)})`
    : `fields(&[${fields.map(f => `(${rustStringLiteral(f.name)}, ${count(f.maxCount)})`).join(", ")}])`;
  const callee = `rust_ts_multer_${[...registry.steps.values()].indexOf(upload) + 1}`;
  const params: ParamInfo[] = [
    { name: "multipart", ty: MULTIPART, mode: "owned" },
    { name: "files", ty: outTy(strategy), mode: "mut" },
    ...(upload.body ? [{ name: "body", ty: BODY, mode: "mut" as const }] : []),
    { name: "res", ty: EXPRESS_RES, mode: "mut" },
  ];
  ctx.fns.set(callee, { async: true, params, ret: BOOL });
  ctx.importedFns.set(callee, { source: "multer", name: "default", rust: `${instance.staticName}.${made}.${upload.body ? "run_with_body" : "run"}` });
  const pos = m.pos;
  const fn: FnDecl = { kind: "FnDecl", name: instance.name, async: true, params: [], returnType: undefined,
    body: { kind: "Block", body: [], pos }, exported: false, pos };
  const ident = (name: string): Expr => ({ kind: "Identifier", name, pos });
  return { fn, callee, args: [ident(upload.multipart!), ident(upload.out), ...(upload.body ? [ident(upload.body)] : [])] };
}

/** `app.use(upload.single("avatar"))`: each route that receives files takes its multer middleware. */
export function refuseUploadLayer(chain: Expr[], app: ExpressApp): void {
  const registry = registries.get(app);
  if (!registry) return;
  for (const m of chain) {
    const holder = m.kind === "CallExpr" && m.callee.kind === "MemberExpr" ? m.callee.object : m;
    if (registry.steps.has(m) || holder.kind === "Identifier" && registry.declared.has(holder.name) || isMulter(holder, registry.local))
      fail("give the multer middleware to the routes that receive the files", m.pos, 'app.post("/avatar", upload.single("avatar"), (req, res) => { ... })');
  }
}

/**
 * Once the route's middleware are lowered: the local of the files, first in the handler,
 * and the parameters of the request body that the step reads.
 */
export function finishUpload(route: Route): void {
  const upload = current;
  current = undefined;
  if (!upload?.out) return;
  routeUploads.set(route, upload);
  const pos = route.fn.pos;
  route.fn.params.push({ name: upload.multipart!, type: { kind: "TypeRef", name: "express.Multipart", args: [], pos }, pos });
  if (upload.body) route.fn.params.push({ name: upload.body, type: { kind: "TypeRef", name: "express.Body", args: [], pos }, pos });
  const decl: Stmt = { kind: "LetDecl", name: upload.out, type: outType(upload.strategy, pos), mutable: true, pos,
    init: { kind: "Identifier", name: "undefined", pos } };
  route.fn.body.body.unshift(decl);
}

/** `console.log(upload)`: an instance only gives the middleware of the routes. */
export function refuseUploadUses(bodies: FnDecl[], app: ExpressApp): void {
  const registry = registries.get(app);
  if (!registry) return;
  for (const fn of bodies) forEachExpr(fn.body, e => {
    if (e.kind !== "Identifier") return;
    if (registry.declared.has(e.name))
      fail(`\`${e.name}\` is a multer instance: it can only give the middleware of the routes`, e.pos, `app.post("/avatar", ${e.name}.single("avatar"), handler);`);
    if (e.name === registry.local)
      fail(`${e.name}() can only create an instance: const upload = ${e.name}({ ... });`, e.pos);
  });
}

// ---------- emitted code ----------

/** The parameters of a route handler whose route takes files: the body, last, and req.body. */
export function uploadParams(route: Route, args: string[], ctx: Ctx, bodyVar: string | undefined): void {
  const upload = routeUploads.get(route);
  if (!upload) return;
  if (upload.body && bodyVar) {
    const i = args.indexOf(`${bodyVar}: ExpressBody`);
    if (i >= 0) args[i] = "mut " + args[i];
    ctx.declare(upload.body, { rustName: bodyVar, ty: BODY, mutable: true });
  }
  const multipart = rustName(upload.multipart!);
  ctx.declare(upload.multipart!, { rustName: multipart, ty: MULTIPART, mutable: false });
  args.push(`${multipart}: ExpressMultipart`);
}

/** `static UPLOAD: ExpressMulter = ExpressMulter::new().file_size(1048576);`, once, before the first handler. */
export function emitUploadStatics(app: ExpressApp, out: Out): void {
  const registry = registries.get(app);
  if (!registry?.all.length || registry.emitted) return;
  registry.emitted = true;
  for (const instance of registry.all) {
    out.comments(instance.comments);
    const head = `static ${instance.staticName}: ExpressMulter = ExpressMulter::new()`;
    const line = head + instance.calls.map(c => "." + c).join("") + ";";
    if (line.length <= 120) out.line(line);
    else {
      out.line(head);
      instance.calls.forEach((c, i) => out.line(`    .${c}${i === instance.calls.length - 1 ? ";" : ""}`));
    }
    out.comments(instance.after);
  }
  out.line("");
}
