// Word files, with the API of docx:
//
//   const doc = new Document({ sections: [{ children: [new Paragraph("Hello")] }] });
//     → crate::RustTsWord::new("Document", [("sections", ...)])
//   const file = await Packer.toBuffer(doc);
//     → crate::rust_ts_word_file(&doc)
//
// Every object of docx, and every group of options, is the same Rust type: a tree of values, that
// Packer.toBuffer reads once. The names of the options and the kinds of their values are checked here, with
// the tables of wordShapes.ts. The constants (AlignmentType.CENTER) are written as their values (wordEnums.ts).
// The runtime is in wordRuntime.ts, wordLayout.ts and wordParts.ts.
import type { ArrowExpr, CallExpr, Comment, Expr, ImportDecl, MemberExpr, ObjectExpr, ObjectSpreadExpr, Program } from "../ast.js";
import type { Features } from "../cargo.js";
import { WORD_TYPE } from "../wordUnion.js";
import { applyComments } from "./comments.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { catches, propagate } from "./errors.js";
import { ATOM, UNARY, emitExpr, emitOwned, inferType, rustStringLiteral, wrap } from "./expr.js";
import { forEachNode } from "./lending.js";
import { BYTES, F64, I32, STRING, WORD, isInt, isKnown, isNumeric, isString, renderType, type Ty } from "./types.js";
import { CONSTANTS } from "./wordEnums.js";
import { wordText } from "./wordRuntime.js";
import { CLASSES, SHAPES, TYPES } from "./wordShapes.js";

/** The mark of a program that imports docx, in `ctx.getters`: a module comes after those it imports. */
const MARK = "$docx";
const NEW = "docx:new", OBJECT = "docx:object", LIST = "docx:list", VALUE = "docx:one", FILE = "docx:file", BASE64 = "docx:base64", TWIPS = "docx:twips";
/** new Table({ borders: TableBorders.NONE }) */
const SIDES = ["top", "bottom", "left", "right", "insideHorizontal", "insideVertical"];
/** The twips of a unit. */
const MEASURES: Record<string, string> = { convertInchesToTwip: "inches", convertMillimetersToTwip: "millimeters" };
const PACK = "const file = await Packer.toBuffer(doc);";

type Node = Record<string, unknown> & { kind: string; pos: number };
/** What is in an object or in a list: `name` is undefined for a spread. */
interface Item { name?: string; comments?: Comment[] | undefined; after?: Comment[] | undefined }
interface WordCall extends CallExpr {
  /** new Paragraph(...) */
  made?: string;
  items?: Item[];
  endComments?: Comment[] | undefined;
  /** The kinds that a value can have, and its name in the messages. */
  kinds?: string[];
  what?: string;
}

function replace(e: object, by: object): void {
  const node = e as Record<string, unknown>;
  for (const key of Object.keys(node)) delete node[key];
  Object.assign(node, by);
}

const identifier = (name: string, pos: number): Expr => ({ kind: "Identifier", name, pos });
const isCall = (e: Expr, name: string): e is WordCall => e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name === name;
/** An object of docx, or a value that is already converted. */
const isMade = (e: Expr): boolean => [NEW, OBJECT, LIST, VALUE].some(name => isCall(e, name));
const isNone = (e: Expr): boolean => e.kind === "Identifier" && e.name === "None";

// ---------- the kinds of the options ----------

/** "text|[+Table|+Paragraph]" → ["text", "[+Table|+Paragraph]"] */
function split(kinds: string): string[] {
  return kinds.match(/\[[^\]]*\]|[^|]+/g) ?? [];
}

const SHAPE_FIELDS = new Map<string, Map<string, string[]>>();
function fieldsOf(shape: string): Map<string, string[]> {
  let fields = SHAPE_FIELDS.get(shape);
  if (!fields) SHAPE_FIELDS.set(shape, fields = new Map(SHAPES[shape]!.split(" ").map(f => [f.slice(0, f.indexOf(":")), split(f.slice(f.indexOf(":") + 1))])));
  return fields;
}

const shapesOf = (kinds: string[]): string[] => kinds.filter(k => Object.hasOwn(SHAPES, k));
const listOf = (kinds: string[]): string[] | undefined => kinds.filter(k => k.startsWith("[")).flatMap(k => split(k.slice(1, -1)));
const SHOWN: Record<string, string> = { bool: "a boolean", number: "a number", text: "a text", bytes: "a Buffer" };
function shown(kinds: string[]): string {
  const names = kinds.map(k => SHOWN[k] ?? (k.startsWith("+") ? "new " + k.slice(1) : k.startsWith("[") ? "a list" : "an object"));
  return [...new Set(names)].join(" or ");
}

// ---------- before the analyses ----------

/** `import { Document, Packer, Paragraph, type IRunOptions } from "docx"` */
export function lowerWord(program: Program, imp: ImportDecl, ctx: Ctx): void {
  ctx.getters.set(MARK, new Set());
  const named = new Map(imp.bindings.map(b => [b.local, b.name]));
  for (const { name, pos } of imp.bindings) {
    if (![CLASSES, TYPES, CONSTANTS, MEASURES].some(table => Object.hasOwn(table, name)) && name !== "Packer" && name !== "TableBorders")
      fail(`${name} of docx is not supported yet`, pos, "supported: " + ["Packer", ...Object.keys(CLASSES)].join(", ") + ", the constants and the types of the options");
  }
  const member = (e: Node): string | undefined => e.kind === "MemberExpr" && (e.object as Node).kind === "Identifier" ? named.get(String((e.object as Node).name)) : undefined;
  /** The variables that are options: what they are for. */
  const given = new Map<string, { kinds: string[] | undefined; what: string }>();
  const packs = (e: Node | undefined): boolean => e?.kind === "CallExpr" && member(e.callee as Node) === "Packer";

  function lowerNew(node: Node): void {
    const name = named.get(String(node.className))!, { pos } = node;
    if (!Object.hasOwn(CLASSES, name)) fail(`new ${name} is not supported`, pos);
    const takes = CLASSES[name]!, args = node.args as Expr[];
    if (args.length > takes.length || !args.length && takes.length && name !== "TableOfContents") fail(`wrong arguments for new ${name}`, pos, USAGE[name] ?? `new ${name}({ ... })`);
    args.forEach((arg, i) => value(arg, split(takes[i]!), name));
    const list = (items: Item[], kind: string): Expr => ({ kind: "CallExpr", callee: identifier(kind, pos), args, items, pos } as Expr);
    // The level of a style is only read by the table of contents.
    if (name === "StyleLevel") return replace(node, list([{ name: "styleName" }, { name: "level" }].slice(0, args.length), OBJECT));
    const given = name === "TableOfContents" ? [list(args.map(() => ({ name: "" })), LIST)] : args;
    replace(node, { kind: "CallExpr", callee: identifier(NEW, pos), args: given, made: name, pos });
  }

  /** An option becomes a call that makes its Rust value. */
  function value(e: Expr, kinds: string[] | undefined, what: string): void {
    const pos = e.pos;
    if (isMade(e)) return;
    if (e.kind === "Identifier" && !given.has(e.name)) given.set(e.name, { kinds, what });
    if (e.kind === "CastExpr" && e.target.kind === "TypeRef" && e.target.name === "const") replace(e, e.value);
    if (e.kind === "MemberExpr" && member(e as unknown as Node) === "TableBorders") {
      if (e.property !== "NONE") fail(`TableBorders.${e.property} does not exist`, pos, "TableBorders.NONE");
      const text = (value: string): Expr => ({ kind: "Literal", litKind: "string", value, raw: JSON.stringify(value), pos });
      const none = (): Expr => ({ kind: "ObjectExpr", pos, fields: [{ name: "style", value: text("none"), pos }, { name: "size", value: { kind: "Literal", litKind: "number", value: 0, raw: "0", pos }, pos }, { name: "color", value: text("auto"), pos }] });
      replace(e, { kind: "ObjectExpr", fields: SIDES.map(name => ({ name, value: none(), pos })), pos });
    }
    if (e.kind === "NewExpr" && named.has(e.className)) {
      const name = named.get(e.className)!;
      if (kinds && !kinds.includes("+" + name)) fail(`${what} takes ${shown(kinds)}, not new ${name}`, pos);
      return lowerNew(e as unknown as Node);
    }
    if (e.kind === "ObjectExpr" || e.kind === "ObjectSpreadExpr") return object(e, kinds, what);
    if (e.kind === "ArrayExpr") {
      const items = kinds && listOf(kinds);
      if (kinds && !items!.length) fail(`${what} takes ${shown(kinds)}, not a list`, pos);
      for (const item of e.items) {
        if (item.value.kind === "SpreadExpr") spread(item.value.value, kinds, what);
        else value(item.value, items, what);
      }
      const call: WordCall = { kind: "CallExpr", callee: identifier(LIST, pos), args: e.items.map(i => i.value.kind === "SpreadExpr" ? i.value.value : i.value), pos,
        items: e.items.map(i => ({ ...(i.value.kind !== "SpreadExpr" && { name: "" }), comments: i.comments, after: i.after })), endComments: e.endComments };
      return replace(e, call);
    }
    if (e.kind === "ConditionalExpr") {
      value(e.then, kinds, what);
      return value(e.else, kinds, what);
    }
    // levels: [0, 1].map(level => ({ level, text: "-" }))
    const made = e.kind === "CallExpr" && e.callee.kind === "MemberExpr" && ["map", "flatMap"].includes(e.callee.property) ? e.args[0] as ArrowExpr | undefined : undefined;
    if (made?.kind === "ArrowExpr" && made.body.kind !== "Block") literal(made.body, kinds && ((e as CallExpr).callee as MemberExpr).property === "map" ? listOf(kinds) : kinds, what);
    replace(e, { kind: "CallExpr", callee: identifier(VALUE, pos), args: [{ ...e }], kinds, what, pos } satisfies WordCall);
  }

  /** `...more`, `...(large && { size: 40 })` */
  function spread(e: Expr, kinds: string[] | undefined, what: string): void {
    if (e.kind === "BinaryExpr" && e.op === "&&") replace(e, { kind: "ConditionalExpr", test: e.left, then: e.right, else: identifier("None", e.pos), pos: e.pos });
    if (e.kind === "ConditionalExpr") {
      spread(e.then, kinds, what);
      return spread(e.else, kinds, what);
    }
    value(e, isNone(e) ? undefined : kinds, what);
  }

  function object(e: ObjectExpr | ObjectSpreadExpr, kinds: string[] | undefined, what: string): void {
    const parts = e.kind === "ObjectExpr" ? e.fields : e.parts, names = parts.flatMap(p => "spread" in p ? [] : [p]);
    let shapes = kinds && shapesOf(kinds);
    if (shapes && !shapes.length) return fail(`${what} takes ${shown(kinds!)}, not an object`, e.pos);
    if (shapes) {
      const all = shapes.filter(s => names.every(f => fieldsOf(s).has(f.name) || fieldsOf(s).has("*")));
      const wrong = all.length ? undefined : names.find(f => !fieldsOf(shapes![0]!).has(f.name))!;
      if (wrong) fail(`the option ${wrong.name} of ${what} is not supported`, wrong.pos, "supported: " + [...fieldsOf(shapes[0]!).keys()].join(", "));
      shapes = all;
    }
    for (const part of parts) {
      if ("spread" in part) spread(part.spread, kinds, what);
      else value(part.value, shapes && [...new Set(shapes.flatMap(s => fieldsOf(s).get(part.name) ?? fieldsOf(s).get("*")!))], /^\d+$/.test(part.name) ? what : `${what}.${part.name}`);
    }
    replace(e, { kind: "CallExpr", callee: identifier(OBJECT, e.pos), args: parts.map(p => "spread" in p ? p.spread : p.value), endComments: e.endComments, pos: e.pos,
      items: parts.map(p => ({ ...(!("spread" in p) && { name: p.name }), comments: p.comments, after: p.after })) } satisfies WordCall);
  }

  /** A literal whose type is written: the other values stay as they are. */
  function literal(e: Expr | undefined, kinds: string[] | undefined, what: string, list = false): void {
    if (!e) return;
    if (e.kind === "ConditionalExpr") { literal(e.then, kinds, what, list); literal(e.else, kinds, what, list); }
    else if (list) { if (e.kind === "ArrayExpr") for (const item of e.items) literal(item.value, kinds, what); }
    else if (e.kind === "ObjectExpr" || e.kind === "ObjectSpreadExpr") object(e, kinds, what);
  }

  /** Partial<ITableCellOptions>, Omit<ITableCellOptions, "children">: no option is needed by the Rust type. */
  function whole(t: Node | undefined): Node | undefined {
    const [of] = t?.kind === "TypeRef" && ["Partial", "Readonly", "Required", "Omit", "Pick"].includes(String(t.name)) ? t.args as Node[] : [];
    return of?.kind === "TypeRef" && named.has(String(of.name)) ? of : t;
  }

  /** const look: IRunOptions = { bold: true }; */
  function typed(type: unknown, e: Expr | undefined): void {
    let t = whole(type as Node | undefined), list = false;
    if (t?.kind === "ArrayType") { t = whole(t.elem as Node); list = true; }
    const name = t?.kind === "TypeRef" ? named.get(String(t.name)) : undefined;
    if (name && Object.hasOwn(TYPES, name)) literal(e, split(TYPES[name]!), name, list);
  }

  /** The values that a function returns. An async function waits for the file that it returns. */
  function returned(f: Node): void {
    const visit = (e: Expr | undefined): void => {
      typed(f.returnType, e);
      if (e && f.async && packs(e as unknown as Node)) (e as CallExpr).awaited = true;
    };
    const body = f.body as Node | undefined;
    if (f.kind === "ArrowExpr" && body!.kind !== "Block") return visit(body as unknown as Expr);
    forEachNode(body, n => {
      if (n.kind === "ArrowExpr" || n.kind === "FnDecl") return false;
      if (n.kind === "ReturnStmt") visit((n as unknown as { value?: Expr }).value);
    });
  }

  /** Packer.toBuffer(doc).then(buffer => { ... }); at the end of the program: what follows a wait. */
  function thens(body: Expr[] | undefined): void {
    const s = body?.at(-1) as unknown as Node | undefined, e = s?.kind === "ExprStmt" ? s.expr as CallExpr : undefined;
    const c = e?.kind === "CallExpr" && e.callee.kind === "MemberExpr" && e.callee.property === "then" ? e.callee : undefined;
    if (!c || !packs(c.object as unknown as Node)) return;
    const f = e!.args[0], name = f?.kind === "ArrowExpr" ? f.params[0]?.name : undefined;
    if (f?.kind !== "ArrowExpr" || e!.args.length > 1 || f.params.length !== 1 || !name) return fail("write the call with await", e!.pos, PACK);
    const pos = e!.pos, read: Expr = { ...c.object as CallExpr, awaited: true };
    const inside = f.body.kind === "Block" ? f.body.body : [{ kind: "ExprStmt", expr: f.body, pos: f.pos }];
    (body as unknown[]).splice(-1, 1, { kind: "LetDecl", name, type: undefined, init: read, mutable: false, pos, comments: s!.comments }, ...inside);
  }

  const visit = (n: { kind: string }): void => {
    const node = n as unknown as Node;
    if (whole(node) !== node) Object.assign(node, { name: whole(node)!.name, args: [] });
    if (node.kind === "TypeRef" && named.has(String(node.name))) {
      const name = named.get(String(node.name))!;
      if (!Object.hasOwn(CLASSES, name) && !Object.hasOwn(TYPES, name)) fail(`the type ${name} of docx is not supported`, node.pos, Object.hasOwn(CONSTANTS, name) ? "string" : undefined);
      node.name = WORD_TYPE;
    } else if (node.kind === "LetDecl") typed(node.type, node.init as Expr | undefined);
    else if (node.kind === "NewExpr" && named.has(String(node.className))) lowerNew(node);
    else if (node.kind === "MemberExpr" && member(node)) {
      const owner = member(node)!, name = String(node.property);
      if (!Object.hasOwn(CONSTANTS, owner)) return void fail(owner === "TableBorders" ? "TableBorders.NONE is an option of a table" : `${owner}.${name} is not supported`, node.pos, owner === "Packer" ? PACK : undefined);
      if (!Object.hasOwn(CONSTANTS[owner]!, name)) fail(`${owner}.${name} is not supported`, node.pos, "supported: " + Object.keys(CONSTANTS[owner]!).join(", "));
      const constant = CONSTANTS[owner]![name]!;
      replace(node, { kind: "Literal", litKind: typeof constant, value: constant, raw: JSON.stringify(constant), pos: node.pos });
    } else if (packs(node)) {
      const { property } = node.callee as unknown as MemberExpr, args = node.args as Expr[], pos = node.pos;
      if (property !== "toBuffer" && property !== "toBase64String") fail(`Packer.${property} is not supported`, pos, PACK);
      if (args.length !== 1) fail(`Packer.${property} takes the document`, pos, PACK);
      if (!node.awaited) fail(`Packer.${property} must be awaited`, pos, PACK);
      replace(node, { kind: "CallExpr", callee: identifier(property === "toBuffer" ? FILE : BASE64, pos), args, pos });
    } else if (node.kind === "CallExpr" && (node.callee as Node).kind === "Identifier" && Object.hasOwn(MEASURES, named.get(String((node.callee as Node).name)) ?? "")) {
      const name = named.get(String((node.callee as Node).name))!, [arg] = node.args as Expr[], { pos } = node;
      if ((node.args as Expr[]).length !== 1) fail(`${name} takes a number`, pos);
      if (arg!.kind === "Literal" && typeof arg!.value === "number") {
        const twips = Math.floor((MEASURES[name] === "inches" ? arg!.value * 72 * 20 : arg!.value / 25.4 * 72 * 20) + 1e-9);
        replace(node, { kind: "Literal", litKind: "number", value: twips, raw: String(twips), pos });
      } else replace(node, { kind: "CallExpr", callee: identifier(TWIPS, pos), args: [arg], what: MEASURES[name], pos });
    } else if (node.kind === "Identifier" && named.has(String(node.name))) fail(`${node.name} of docx is not a value`, node.pos, Object.hasOwn(CLASSES, named.get(String(node.name))!) ? `new ${node.name}(...)` : undefined);
    if (node.kind === "FnDecl" || node.kind === "ArrowExpr") returned(node);
    if (node.kind === "ClassDecl") {
      for (const method of node.methods as Node[]) returned(method);
      for (const field of node.fields as Node[]) typed(field.type, field.init as Expr | undefined);
    }
  };
  thens(program.body as unknown as Expr[]);
  for (const s of program.body) if (s.kind === "FnDecl" && s.name === "main") thens(s.body.body as unknown as Expr[]);
  forEachNode(program.body, visit);

  // const line = { style: BorderStyle.SINGLE, size: 4 }; the use of the variable gives its type.
  const untyped = new Map<string, Expr>(), read = new Set<string>();
  forEachNode(program.body, n => {
    const node = n as unknown as Node, init = node.init as Expr | undefined;
    if (node.kind === "LetDecl" && !node.type && init && (init.kind === "ObjectExpr" || init.kind === "ObjectSpreadExpr" || init.kind === "ArrayExpr" && init.items.some(i => i.value.kind === "ObjectExpr"))) untyped.set(String(node.name), init);
    if (["MemberExpr", "IndexExpr"].includes(node.kind) && (node.object as Node).kind === "Identifier") read.add(String((node.object as Node).name));
  });
  // A variable can be in the options of another one.
  for (const [name, { kinds, what }] of given) if (untyped.has(name) && !read.has(name)) value(untyped.get(name)!, kinds, what);
}

const USAGE: Record<string, string> = { Document: "new Document({ sections: [{ children: [...] }] })", Paragraph: 'new Paragraph("text"), or new Paragraph({ children: [...] })', TextRun: 'new TextRun("text"), or new TextRun({ text, bold: true })',
  StyleLevel: 'new StyleLevel("Heading1", 1)' };

// ---------- the calls ----------

/** The name of an internal call. */
function wordCall(e: Expr, ctx: Ctx): string | undefined {
  return ctx.getters.has(MARK) && e.kind === "CallExpr" && e.callee.kind === "Identifier" && e.callee.name.startsWith("docx:") ? e.callee.name : undefined;
}

export function wordSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const name = wordCall(e, ctx);
  if (!name && ctx.getters.has(MARK) && e.callee.kind === "MemberExpr" && inferType(e.callee.object, ctx).name === WORD.name)
    fail(`\`${e.callee.property}\` of an object of docx is not supported`, e.pos, "give everything to the object when it is made: new Paragraph({ children })");
  if (!name) return undefined;
  if (name === FILE || name === BASE64) return { params: [{ name: "document", ty: WORD, mode: "ref" }], ret: name === FILE ? BYTES : STRING };
  if (name === TWIPS) return { params: [{ name: "length", ty: inferType(e.args[0]!, ctx) }], ret: I32 };
  return { params: e.args.map(a => ({ name: "value", ty: inferType(a, ctx), mode: "owned" })), ret: WORD };
}

/** The errors of the options come when the file is made. */
export function wordFails(e: Expr, ctx: Ctx): boolean {
  const name = wordCall(e, ctx);
  return name === FILE || name === BASE64;
}

const KINDS = (t: Ty): string | undefined => isString(t) ? "text" : t.name === "bool" ? "bool" : isNumeric(t) ? "number" : undefined;
const bytesOf = (t: Ty): boolean => t.name === BYTES.name && t.args[0]?.name === BYTES.args[0]!.name;

/**
 * How a Rust value becomes an option: "given" where the function takes `impl Into<RustTsWord>`, "into" in an
 * object or a list, whose type is known, and "from" everywhere else.
 */
type Form = "given" | "into" | "from";
const convert = (code: string, form: Form): string => form === "given" ? code : form === "into" ? code + ".into()" : `crate::RustTsWord::from(${code})`;

/** A value of the program becomes an option. */
function one(call: WordCall, ctx: Ctx, form: Form): string {
  const e = call.args[0]!, t = inferType(e, ctx), { kinds, what = "this option" } = call;
  if (isNone(e)) return "crate::RustTsWord::Null";
  let inner = t.name === "Option" ? t.args[0]! : t;
  if (inner.name === WORD.name) return t.name === "Option" && form !== "given" ? `crate::RustTsWord::from(${emitOwned(e, ctx)})` : emitOwned(e, ctx);
  const refuse = (): never => fail(`${what} takes ${shown(kinds ?? ["text", "number", "bool"])}, not \`${t.name === "crate::RustTsDate" ? "Date" : renderType(t)}\``, e.pos, t.name === "crate::RustTsDate" ? "date.toLocaleDateString(...)" : undefined);
  // The picture of an ImageRun
  if (kinds?.includes("bytes")) {
    if (bytesOf(t)) return `crate::RustTsWord::bytes(${emitOwned(e, ctx)})`;
    if (isString(t)) return `crate::RustTsWord::bytes(crate::rust_ts_from_base64(crate::rust_ts_base64_part(${e.kind === "Literal" ? rustStringLiteral(String(e.value)) : "&" + wrap(e, ctx, UNARY)})))`;
    return refuse();
  }
  if (inner.name === "Vec") {
    if (kinds && !listOf(kinds)!.length) refuse();
    inner = inner.args[0]!;
    if (inner.name === "Option") inner = inner.args[0]!;
    const kind = KINDS(inner);
    if (isKnown(inner) && inner.name !== WORD.name && (!kind || kinds && !listOf(kinds)!.includes(kind))) refuse();
  } else if (isKnown(inner)) {
    const kind = KINDS(inner);
    if (!kind || kinds && !kinds.includes(kind)) refuse();
  }
  if (e.kind === "Literal" && e.litKind === "string") return convert(rustStringLiteral(String(e.value)), form);
  if (e.kind === "Literal" && e.litKind !== "string") return convert(emitExpr(e, ctx), form);
  const code = emitOwned(e, ctx);
  return form === "given" ? code : `crate::RustTsWord::from(${code})`;
}

/** The argument of a Rust function that takes `impl Into<RustTsWord>`. */
const converted = (e: Expr, ctx: Ctx, form: Form = "given"): string => isCall(e, VALUE) ? one(e, ctx, form) : isCall(e, OBJECT) ? group(e, ctx, form) : emitOwned(e, ctx);

const WIDTH = 100;

/** The items of an object or of a list: on one line when they are short. */
function group(call: WordCall, ctx: Ctx, form: Form): string {
  const object = isCall(call, OBJECT), path = `crate::RustTsWord::${object ? "object" : "list"}(`;
  // An object without a spread is an array of pairs, that Rust converts: [("size", 24.into())]
  const plain = object && call.items!.length > 0 && call.items!.every(i => i.name !== undefined), open = plain ? "[" : "vec![";
  const items = call.items!, long = (code: string): boolean => code.includes("\n");
  const codes = call.args.map((arg, i) => {
    const name = items[i]!.name;
    if (name === undefined) return converted(arg, ctx);
    const code = converted(arg, ctx, "into");
    return object ? `(${JSON.stringify(name)}, ${code})` : code;
  });
  let out = "", at = 0;
  do {
    const start = at;
    while (at < items.length && items[at]!.name !== undefined) at++;
    const own = codes.slice(start, at), comments = items.slice(start, at).some(i => i.comments || i.after) || at === items.length && call.endComments;
    if (!start || own.length || comments) {
      let list = `${open}${own.join(", ")}]`;
      if (comments || own.some(long) || list.length > WIDTH) {
        const lines = [open];
        own.forEach((code, i) => {
          applyComments(lines, items[start + i]!.comments, { pad: "    " });
          lines.push(indented(code) + ",");
          applyComments(lines, items[start + i]!.after, { pad: "    " });
        });
        if (at === items.length) applyComments(lines, call.endComments, { pad: "    " });
        list = [...lines, "]"].join("\n");
      }
      if (plain) return convert(list, form);
      out += start ? `.spread(${path}${list}))` : `${path}${list})`;
    }
    for (; at < items.length && items[at]!.name === undefined; at++) out += `.spread(${codes[at]})`;
  } while (at < items.length);
  return out;
}

const indented = (code: string): string => code.split("\n").map(line => line && "    " + line).join("\n");

export function emitWord(e: CallExpr, ctx: Ctx): string | undefined {
  const name = wordCall(e, ctx), call: WordCall = e;
  if (!name) return undefined;
  ctx.features.add("zip");
  const [arg] = e.args;
  switch (name) {
    case NEW: return `crate::RustTsWord::new(${JSON.stringify(call.made)}, ${arg ? converted(arg, ctx) : "crate::RustTsWord::Null"})`;
    case VALUE: return one(call, ctx, "from");
    case TWIPS: {
      const t = inferType(arg!, ctx);
      if (isKnown(t) && !isNumeric(t)) fail(`a number of ${call.what} is needed, not \`${renderType(t)}\``, arg!.pos);
      return `crate::rust_ts_word_twips(${isInt(t) ? wrap(arg!, ctx, UNARY) + " as f64" : emitExpr(arg!, ctx, F64)}${call.what === "inches" ? "" : " / 25.4"})`;
    }
    case FILE: case BASE64: {
      const t = inferType(arg!, ctx);
      if (isKnown(t) && t.name !== WORD.name) fail(`Packer takes a Document, not \`${renderType(t)}\``, arg!.pos, PACK);
      const code = `crate::rust_ts_word_file(&${wrap(arg!, ctx, UNARY)})`, file = catches(e, ctx) ? propagate(code, e, ctx) : code + ".unwrap_or_else(|error| error.uncaught())";
      return name === FILE ? file : `crate::rust_ts_base64(&${file})`;
    }
    default: return group(call, ctx, "from");
  }
}

/** A literal where an object of docx is expected: an argument, a field. */
export function emitWordLiteral(e: Expr, ctx: Ctx): string {
  const lower = (e: Expr): void => {
    if (e.kind === "ObjectExpr" || e.kind === "ObjectSpreadExpr") {
      const parts = e.kind === "ObjectExpr" ? e.fields : e.parts;
      const args = parts.map(p => "spread" in p ? p.spread : p.value);
      args.forEach(lower);
      replace(e, { kind: "CallExpr", callee: identifier(OBJECT, e.pos), args, endComments: e.endComments, pos: e.pos, items: parts.map(p => ({ ...(!("spread" in p) && { name: p.name }), comments: p.comments, after: p.after })) } satisfies WordCall);
    } else if (e.kind === "ArrayExpr" && !e.items.some(i => i.value.kind === "SpreadExpr")) {
      const args = e.items.map(i => i.value);
      args.forEach(lower);
      replace(e, { kind: "CallExpr", callee: identifier(LIST, e.pos), args, endComments: e.endComments, pos: e.pos, items: e.items.map(i => ({ name: "", comments: i.comments, after: i.after })) } satisfies WordCall);
    } else if (e.kind === "ConditionalExpr") {
      lower(e.then);
      lower(e.else);
    } else if (!isMade(e)) replace(e, { kind: "CallExpr", callee: identifier(VALUE, e.pos), args: [{ ...e }], pos: e.pos } satisfies WordCall);
  };
  lower(e);
  return emitExpr(e, ctx);
}

/** `console.log(paragraph)` and `paragraph.text`: an object of docx is only given to another one. */
export function refuseWordRead(t: Ty, pos: number, property?: string): void {
  if ((t.name === "Option" ? t.args[0]! : t).name !== WORD.name) return;
  fail(property === undefined ? "an object of docx cannot be printed" : `\`${property}\` of an object of docx cannot be read`, pos, "keep the value in a variable, and give it to the object");
}

/** rust_ts/word.rs */
export const wordRuntime = (rust: string): string | undefined => /\bRustTsWord\b|\brust_ts_word_\w+/.test(rust) ? wordText : undefined;
