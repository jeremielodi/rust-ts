// P8-9o: errors that carry fields, as the errors of a Node.js backend do.
//
//   interface HttpError extends Error { status?: int; code?: string }
//   function fail(status: int, code: string, message: string): HttpError {
//     return Object.assign(new Error(message), { status, code });
//   }
//   try { throw fail(404, "NOT_FOUND", "no order"); } catch (e) { const err = e as HttpError; ... err.status ?? 500 }
//
// An interface that extends Error is no struct of its own: its fields are added to
// crate::RustTsError (rust_ts/error.rs), the type of every error. They are optional, since a
// catch receives any error. Two interfaces may declare the same field, with the same type.
//
// `code?: string` also gives the code of the errors of pg ("23505") and of readFile
// ("ENOENT"), and `detail` / `constraint` / `table` / `column` / `schema` what PostgreSQL says.
import type { CallExpr, Expr } from "../ast.js";
import { CompileError } from "../diagnostics.js";
import { fail, type Ctx, type FieldInfo, type TypeInfo } from "./context.js";
import { emitExpr, emitFieldValue } from "./expr.js";
import { isNonNull } from "./nonNull.js";
import { rustName } from "./context.js";
import { ERROR, STRING, renderType, resolveType } from "./types.js";

/** The types that rust_ts/error.rs can name: texts, numbers, booleans, and arrays of them. */
const FIELD_TYPE = /^(?:Vec<)*(?:String|bool|[iu](?:8|16|32|64|128|size)|f32|f64)>*$/;
const OWN = new Set(["message", "name"]);

/** The fields of errors that the module knows. */
export const errorFields = (ctx: Ctx): Map<string, FieldInfo> | undefined => ctx.types.get(ERROR.name)?.fields;

/** `const err = e as HttpError;`: the error itself, copied when `e` is read again. */
export const isErrorCast = (e: Expr, ctx: Ctx): boolean =>
  e.kind === "CastExpr" && !isNonNull(e) && resolveType(e.target, ctx.types).name === ERROR.name;

/** Adds the fields of an interface that extends Error, declared here or imported. */
export function addErrorFields(info: TypeInfo, pos: number, ctx: Ctx): void {
  const errors: TypeInfo = ctx.types.get(ERROR.name) ?? {
    name: ERROR.name, nativeType: ERROR, isClass: false, isTrait: false, traits: new Set(), privateMembers: new Set(),
    fields: new Map([...OWN].map(name => [name, { ty: STRING, optional: false }])), methods: new Map(), ctor: undefined };
  ctx.types.set(ERROR.name, errors);
  for (const [name, field] of info.fields) {
    if (OWN.has(name)) fail(`every error already has a ${name}`, pos, `remove ${name} from ${info.name}`);
    if (name === "stack" || name === "cause") fail(`the ${name} of an error is not supported yet`, pos);
    if (!field.optional) fail(`the field \`${name}\` of an error must be optional`, pos, `${name}?: ...: a catch receives errors without it too`);
    const value = renderType(field.ty.args[0]!);
    if (!FIELD_TYPE.test(value)) fail(`the field \`${name}\` of an error cannot be a \`${value}\` yet`, pos, "a string, a number, a boolean, or an array of them");
    const other = errors.fields.get(name);
    if (other && renderType(other.ty) !== renderType(field.ty))
      fail(`the field \`${name}\` of errors is declared with two types: ${renderType(other.ty.args[0]!)} and ${value}`, pos, "use one type for it in every interface that extends Error");
    errors.fields.set(name, field);
  }
}

/** The interface in the Rust code: a line that names its fields, read by errorFieldsOf. */
export const errorInterfaceLine = (info: TypeInfo): string =>
  `// ${info.name}: crate::RustTsError with ${[...info.fields].map(([name, f]) => `${rustName(name)}: ${renderType(f.ty)}`).join(", ")}`;

/** The Rust code without these lines: they are comments, and use nothing. */
export const withoutErrorLines = (rust: string): string => rust.replace(/^\s*\/\/ \w+: crate::RustTsError with .*$/gm, "");

/** `Object.assign(new Error(message), { status, code })`: a new error with its fields. */
export function emitErrorAssign(e: CallExpr, ctx: Ctx): string {
  const [target, ...sources] = e.args;
  const fields = errorFields(ctx);
  const error = ctx.freshName("error");
  const lines = [`let mut ${error} = ${emitExpr(target!, ctx, ERROR)};`];
  for (const source of sources) {
    if (source.kind !== "ObjectExpr") return fail("the fields of an error are given by an object literal", source.pos, "Object.assign(new Error(message), { status, code })");
    for (const f of source.fields) {
      const field = fields?.get(f.name);
      if (!field) return fail(`no interface declares the field \`${f.name}\` of errors`, f.pos, `interface HttpError extends Error { ${f.name}?: ... }`);
      lines.push(`${error}.${rustName(f.name)} = ${emitFieldValue(f.value, field, `Error.${f.name}`, ctx)};`);
    }
  }
  return `{\n${[...lines, error].flatMap(l => l.split("\n")).map(l => l && "    " + l).join("\n")}\n}`;
}

// ---------- rust_ts/error.rs ----------

/** The fields that the program and its modules declare: the lines written by emitErrorInterface. */
export function errorFieldsOf(rust: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const m of rust.matchAll(/^\s*\/\/ \w+: crate::RustTsError with (.*)$/gm)) {
    for (const part of m[1]!.split(", ")) {
      const [name, type] = part.split(": ") as [string, string];
      if (fields.has(name) && fields.get(name) !== type)
        throw new CompileError(`the field \`${name}\` of errors has two types in the program: ${fields.get(name)} and ${type}`, 0, "use one type for it in every interface that extends Error");
      fields.set(name, type);
    }
  }
  return fields;
}

/** The support code of errors with these fields. */
export function withErrorFields(code: string, fields: Map<string, string>): string {
  if (!fields.size) return code;
  const declared = [...fields].map(([name, type]) => `    pub ${name}: ${type},\n`).join("");
  const none = [...fields.keys()].map(name => `${name}: None`).join(", ");
  let out = code.replace("    /// Printed before exiting", declared + "    /// Printed before exiting")
    .replace("message, report: None }", `message, ${none}, report: None }`)
    .replace("message, report: Some(report) }", `message, ${none}, report: Some(report) }`);
  if (fields.get("code") === "Option<String>")
    out = out.replace(`        RustTsError::exit("Error", message, "error: cannot read file".to_string())\n`, `        let mut caught = RustTsError::exit("Error", message, "error: cannot read file".to_string());
        caught.code = match error.kind() {
            std::io::ErrorKind::NotFound => Some("ENOENT".to_string()),
            std::io::ErrorKind::PermissionDenied => Some("EACCES".to_string()),
            std::io::ErrorKind::IsADirectory => Some("EISDIR".to_string()),
            _ => None,
        };
        caught\n`);
  return out;
}

const PG_FIELDS: Record<string, string> = {
  code: "database.code().map(|code| code.to_string())",
  constraint: "database.constraint().map(str::to_string)",
  table: "database.table().map(str::to_string)",
  detail: "postgres.and_then(|p| p.detail()).map(str::to_string)",
  hint: "postgres.and_then(|p| p.hint()).map(str::to_string)",
  schema: "postgres.and_then(|p| p.schema()).map(str::to_string)",
  column: "postgres.and_then(|p| p.column()).map(str::to_string)",
};

/** The errors of pg, with what PostgreSQL says in the declared fields. */
export function withPgErrorFields(code: string, fields: Map<string, string>): string {
  const known = Object.keys(PG_FIELDS).filter(name => fields.get(name) === "Option<String>");
  if (!known.length) return code;
  const line = `sqlx::Error::Database(database) => super::error::RustTsError::exit("error", database.message().to_string(), report),`;
  const postgres = known.some(name => PG_FIELDS[name]!.startsWith("postgres"))
    ? ["let postgres = database.try_downcast_ref::<sqlx::postgres::PgDatabaseError>();"] : [];
  return code.replace(line, `sqlx::Error::Database(database) => {
            ${[...postgres, `let mut caught = super::error::RustTsError::exit("error", database.message().to_string(), report);`,
    ...known.map(name => `caught.${name} = ${PG_FIELDS[name]};`), "caught"].join("\n            ")}
        }`);
}
