// node-postgres (`import pg from "pg"`) → SQLx. A pool, its clients for
// transactions, and parameterized queries whose rows are decoded by column
// name into local interfaces (checked at run time, like `as User[]` promises).

import type { CallExpr, Expr, MemberExpr, NewExpr, Program } from "../ast.js";
import { fail, forEachExpr, type Ctx, type FnSig, type VarInfo } from "./context.js";
import { DATE, I32, PG_CLIENT, PG_POOL, PG_RESULT, UNIT, isCopy, isFloat, isInt, isString, ty, type Ty } from "./types.js";
import { catches, propagate } from "./errors.js";
import { emitSqlValuesQuery, isSqlValues } from "./sqlValues.js";

export { PG_CLIENT, PG_POOL, PG_RESULT };

export const isPg = (t: Ty) => t.name === PG_POOL.name || t.name === PG_CLIENT.name;

/** What a statement returns, read from its SQL text. */
type Command = "rows" | "count" | "none";

/** pg's type registry is shared by every pool. Only unconditional startup
 * registration can be lowered to a program-wide decoding choice. */
export function lowerPgDateParser(program: Program, local: string, named: boolean): boolean {
  const registry = (e: Expr): boolean => named
    ? e.kind === "Identifier" && e.name === local
    : e.kind === "MemberExpr" && e.property === "types" && e.object.kind === "Identifier" && e.object.name === local;
  let enabled = false;
  program.body = program.body.filter(stmt => {
    if (stmt.kind !== "ExprStmt" || stmt.expr.kind !== "CallExpr") return true;
    const { callee, args } = stmt.expr;
    if (callee.kind !== "MemberExpr" || callee.property !== "setTypeParser" || !registry(callee.object)) return true;
    const [oid, fn] = args;
    const date = (oid?.kind === "Literal" && oid.value === 1082) ||
      (oid?.kind === "MemberExpr" && oid.property === "DATE" && oid.object.kind === "MemberExpr" &&
        oid.object.property === "builtins" && registry(oid.object.object));
    if (!date || args.length !== 2 || fn?.kind !== "ArrowExpr" || fn.async || fn.params.length !== 1 ||
        fn.body.kind !== "Identifier" || fn.body.name !== fn.params[0]!.name || fn.params[0]!.rest || fn.params[0]!.pattern)
      fail("only the identity parser for PostgreSQL DATE is supported", stmt.pos, "types.setTypeParser(types.builtins.DATE, value => value)");
    enabled = true;
    return false;
  });
  return enabled;
}

/**
 * Renames `pg.Pool`, `pg.PoolClient` and `pg.QueryResult` (types and `new`) for the
 * local name of the import, and refuses the rest of the package.
 */
export function lowerPg(program: Program, local: string, pos: number): void {
  const names = new Set(["Pool", "PoolClient", "QueryResult"]);
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const n = node as { kind?: string; name?: string; className?: string; pos?: number };
    if (n.kind === "TypeRef" && n.name?.startsWith(local + ".")) {
      const member = n.name.slice(local.length + 1);
      if (!names.has(member)) fail(`${n.name} is not supported yet`, n.pos ?? pos, "supported: pg.Pool, pg.PoolClient and pg.QueryResult");
      n.name = "pg:" + member;
    }
    if (n.kind === "NewExpr" && n.className?.startsWith(local + ".")) {
      if (n.className !== local + ".Pool") fail(`new ${n.className} is not supported yet`, n.pos ?? pos, `use new ${local}.Pool({ connectionString })`);
      n.className = "pg:Pool";
    }
    for (const [key, value] of Object.entries(node)) if (key !== "comments" && key !== "after") visit(value);
  };
  visit(program.body);
  // SQLx installs its health check when constructing the pool. Fold an
  // immediately following registration before any connection can be used.
  function listeners(body: Program["body"]): void {
    for (let i = 0; i < body.length; i++) {
      const decl = body[i]!;
      if (decl.kind === "FnDecl") listeners(decl.body.body);
      const next = body[i + 1];
      if (decl.kind !== "LetDecl" || decl.init?.kind !== "NewExpr" || !isPgNew(decl.init) ||
          next?.kind !== "ExprStmt" || next.expr.kind !== "CallExpr") continue;
      const { callee, args } = next.expr;
      if (callee.kind !== "MemberExpr" || callee.property !== "on" || callee.object.kind !== "Identifier" ||
          callee.object.name !== decl.name) continue;
      const [event, handler] = args;
      if (event?.kind !== "Literal" || event.value !== "error" || args.length !== 2 ||
          handler?.kind !== "ArrowExpr" || handler.async || handler.params.length > 1 ||
          handler.params.some(p => p.rest || p.pattern || p.defaultValue))
        fail('expected pool.on("error", err => { ... }) directly after creating the pool', next.pos);
      decl.init.pgIdleError = handler;
      body.splice(i + 1, 1);
    }
  }
  listeners(program.body);
  for (const s of program.body) {
    const body = s.kind === "FnDecl" ? s.body : s.kind === "ClassDecl" ? undefined : { kind: "Block" as const, body: [s], pos: s.pos };
    if (body) forEachExpr(body, e => {
      if (e.kind === "Identifier" && e.name === local) fail(`use ${local} only in new ${local}.Pool(...) and in types`, e.pos);
    });
  }
}

export function isPgNew(e: NewExpr): boolean {
  return e.className === "pg:Pool";
}

export function pgListener(e: NewExpr, ctx: Ctx, emit: (arrow: NonNullable<NewExpr["pgIdleError"]>) => string): string | undefined {
  const listener = e.pgIdleError;
  if (!listener) return;
  forEachExpr([{ kind: "ExprStmt", expr: listener, pos: listener.pos }], value => {
    if (value.kind === "Identifier" && value.name !== listener.params[0]?.name && ctx.lookup(value.name))
      fail("a pool error listener cannot capture " + value.name, value.pos, "pass the error to a standalone function");
  });
  return emit(listener);
}

/** Evaluate options in source order before splitting connection and pool settings. */
export function emitPgNew(e: NewExpr, ctx: Ctx, infer: (e: Expr) => Ty, emitStr: (e: Expr) => string, emit: (e: Expr) => string, listener?: string): string {
  const [config] = e.args;
  if (e.args.length > 1 || (config && config.kind !== "ObjectExpr"))
    fail("expected new pg.Pool() or a pool options object", e.pos);
  ctx.features.add("postgres");
  const fields = config?.fields ?? [];
  const names = new Set<string>();
  const bindings: string[] = [];
  const args: string[] = [];
  let pool = "sqlx::postgres::PgPoolOptions::new()";
  let connection = "sqlx::postgres::PgConnectOptions::new()";
  let hasConnectionFields = false;
  for (const { name, value, pos } of fields) {
    if (names.has(name)) fail(`duplicate pg.Pool option: ${name}`, pos);
    names.add(name);
    const arg = "pg_" + name.replace(/[A-Z]/g, ch => "_" + ch.toLowerCase());
    bindings.push(arg);
    const t = infer(value);
    if (["port", "max", "idleTimeoutMillis", "connectionTimeoutMillis"].includes(name)) {
      if (!isInt(t) && !isFloat(t)) fail(`pg.Pool option ${name} must be a number`, value.pos);
      const min = name === "port" || name === "max" ? 1 : 0;
      const max = name === "port" ? 65535 : 2147483647;
      if (value.kind === "Literal" && typeof value.value === "number" &&
          (!Number.isInteger(value.value) || value.value < min || value.value > max))
        fail(`pg.Pool option ${name} must be an integer from ${min} to ${max}`, value.pos);
      args.push(`crate::rust_ts_pg_number("${name}", (${emit(value)}) as f64, ${min}, ${max})`);
      if (name === "port") {
        hasConnectionFields = true;
        connection += `.port(${arg} as u16)`;
      } else if (name === "max") pool += `.max_connections(${arg})`;
      else if (name === "idleTimeoutMillis")
        pool += `.idle_timeout((${arg} != 0).then(|| std::time::Duration::from_millis(${arg} as u64)))`;
      else pool += `.acquire_timeout(std::time::Duration::from_millis(if ${arg} == 0 { 2147483647 } else { ${arg} as u64 }))`;
    } else if (["host", "user", "password", "database", "application_name", "connectionString"].includes(name)) {
      if (!isString(t)) fail(`pg.Pool option ${name} must be a string`, value.pos);
      if (name === "connectionString" && fields.length === 1 && !listener) return `crate::rust_ts_pg_pool(${emitStr(value)})`;
      args.push(emitStr(value));
      if (name === "connectionString") connection = arg;
      else {
        hasConnectionFields = true;
        connection += `.${name === "user" ? "username" : name}(${arg})`;
      }
    } else fail(`unsupported pg.Pool option: ${name}`, pos);
  }
  if (names.has("connectionString") && hasConnectionFields)
    fail("use either connectionString or individual connection fields", e.pos);
  if (!names.has("max")) pool += ".max_connections(10)";
  if (!names.has("idleTimeoutMillis")) pool += ".idle_timeout(std::time::Duration::from_secs(10))";
  if (listener) pool = `crate::rust_ts_pg_monitor(${pool}, ${listener})`;
  const build = names.has("connectionString")
    ? `crate::rust_ts_pg_url_pool(${pool}, ${connection})` : `${pool}.connect_lazy_with(${connection})`;
  if (!args.length) return build;
  return `{
    let (${bindings.join(", ")},) = (
        ${args.join(",\n        ")},
    );
    ${build}
}`;
}

export function pgCallSig(recvTy: Ty, property: string, pos: number): FnSig | undefined {
  if (!isPg(recvTy)) return;
  const client = recvTy.name === PG_CLIENT.name;
  if (property === "query") return { async: true, params: [], ret: PG_RESULT, ...(client && { receiver: "mut" as const }) };
  if (property === "connect" && !client) return { async: true, params: [], ret: PG_CLIENT };
  if (property === "end" && !client) return { async: true, params: [], ret: UNIT };
  if (property === "release" && client) return { params: [], ret: UNIT };
  return fail(`${client ? "client" : "pool"}.${property} is not supported yet`, pos,
    client ? "supported: await client.query(sql, params) and client.release()" : "supported: await pool.query(sql, params), await pool.connect() and await pool.end()");
}

/** First keyword of the SQL text, comments and parentheses skipped. */
function command(sql: string): { kind: Command; multiple: boolean } {
  const text = sql.replace(/--[^\n]*|\/\*[^]*?\*\//g, " ").trim();
  const multiple = /;\s*\S/.test(text);
  const keyword = /^[(\s]*([A-Za-z]+)/.exec(text)?.[1]?.toUpperCase() ?? "";
  if (["SELECT", "WITH", "VALUES", "TABLE", "SHOW"].includes(keyword)) return { kind: "rows", multiple };
  if (["INSERT", "UPDATE", "DELETE", "MERGE"].includes(keyword))
    return { kind: /\bRETURNING\b/i.test(text) ? "rows" : "count", multiple };
  return { kind: "none", multiple };
}

/** Commands of the results stored in variables: `rowCount` is null for CREATE, BEGIN... */
const commands = new WeakMap<object, Command>();

export function recordResult(v: VarInfo | undefined, init: Expr | undefined): void {
  const call = init?.kind === "CallExpr" ? init : undefined;
  const sql = call?.args[0];
  if (v && call && sql?.kind === "Literal" && typeof sql.value === "string") commands.set(v, command(sql.value).kind);
}

export interface PgEmitters {
  emitExpr: (e: Expr, expected?: Ty) => string;
  inferType: (e: Expr) => Ty;
  receiver: (e: Expr) => string;
}

/** `await pool.query(sql, [a, b])`, `await pool.connect()`, `client.release()`, `await pool.end()`. */
export function emitPgCall(e: CallExpr, c: MemberExpr, recvTy: Ty, ctx: Ctx, x: PgEmitters): string {
  const client = recvTy.name === PG_CLIENT.name;
  if (c.property !== "release" && !e.awaited) fail(`${c.property}() returns a Promise: await it`, e.pos);
  if (c.property === "release") {
    if (e.args.length) fail("release() takes no arguments", e.pos);
    return `drop(${x.emitExpr(c.object)})`;
  }
  if (c.property === "connect" || c.property === "end") {
    if (e.args.length) fail(`${c.property}() takes no arguments`, e.pos);
    if (c.property === "end") return `${x.emitExpr(c.object)}.close().await`;
    if (catches(e, ctx)) return propagate(`crate::rust_ts_pg_try_connect(${x.receiver(c.object)}).await`, e, ctx);
    return `crate::rust_ts_pg_connect(${x.receiver(c.object)}).await`;
  }
  const [sql, params] = e.args;
  if (!sql || e.args.length > 2 || !isString(x.inferType(sql)))
    fail("expected query(sql, params?) with a string SQL text", sql?.pos ?? e.pos);
  const literal = sql.kind === "Literal" && typeof sql.value === "string" ? sql.value : undefined;
  const array = params && params.kind !== "ArrayExpr" ? params : undefined;
  const { kind, multiple } = literal === undefined ? { kind: "dynamic", multiple: false } : command(literal);
  const values = params?.kind === "ArrayExpr" ? params.items.map(item => item.value) : [];
  if (multiple && values.length) fail("a query with parameters runs a single statement", sql.pos, "split it into several queries");
  if (literal !== undefined && !array) {
    const count = (literal.match(/\$\d+/g) ?? []).reduce((max, p) => Math.max(max, Number(p.slice(1))), 0);
    if (count !== values.length) fail(`this query uses ${count} parameter(s), ${values.length} given`, (params ?? sql).pos);
  }
  ctx.features.add("postgres");
  const executor = client ? `${x.emitExpr(c.object)}.as_mut()` : x.receiver(c.object);
  const text = literal === undefined ? `&*(${x.emitExpr(sql)})` : JSON.stringify(literal).replace(/\\u([0-9a-f]{4})/g, "\\u{$1}");
  // In a try block, the error of the query goes to the catch block.
  const caught = catches(e, ctx);
  const result = (method: "rows" | "count" | "dynamic", run: string) => caught
    ? propagate(`crate::RustTsPgResult::try_${method}(${run})`, e, ctx) : `crate::RustTsPgResult::${method}(${run})`;
  // Without parameters, pg uses the simple protocol: several statements are allowed.
  if (!array && !values.length && literal !== undefined && kind !== "rows") return result("count", `sqlx::raw_sql(${text}).execute(${executor}).await`);
  const binds = values.map(v => `.bind(${bindValue(v, ctx, x)})`).join("");
  let query = `sqlx::query(${text})${binds}`;
  // (string | int | undefined)[]: the values written into the SQL as pg sends them (sqlValues.ts).
  if (array && isSqlValues(x.inferType(array))) return result("dynamic", emitSqlValuesQuery(text, x.emitExpr(array), executor));
  if (array) {
    const t = x.inferType(array);
    const elem = t.name === "Vec" && t.args[0];
    const base = elem && elem.name === "Option" ? elem.args[0] : elem;
    if (!base || !(isString(base) || isInt(base) || isFloat(base) || base.name === "bool" || base.name === DATE.name))
      fail("expected an array of SQL parameters", array.pos);
    // Evaluate SQL before the array, borrowing the values until the await.
    query = `match (${query}, &(${x.emitExpr(array)})) { (query, values) => values.iter().fold(query, |q, value| q.bind(value)) }`;
  }
  if (literal === undefined)
    return result("dynamic", `crate::RustTsPgResult::collect(${query}, ${executor}).await`);
  return kind === "rows" ? result("rows", `${query}.fetch_all(${executor}).await`)
    : result("count", `${query}.execute(${executor}).await`);
}

function bindValue(v: Expr, ctx: Ctx, x: PgEmitters): string {
  const t = x.inferType(v);
  if (v.kind === "Literal" && typeof v.value === "string") return JSON.stringify(v.value).replace(/\\u([0-9a-f]{4})/g, "\\u{$1}");
  if (isString(t)) return "&*" + x.emitExpr(v);
  if (isInt(t) || isFloat(t) || t.name === "bool") return x.emitExpr(v, t);
  // A Date: the instant, a timestamptz (dates.ts).
  if (t.name === DATE.name) return x.emitExpr(v);
  if (t.name === "Option" && t.args[0] && isCopy(t.args[0])) return x.emitExpr(v);
  if (t.name === "Option" && t.args[0] && isString(t.args[0])) return x.emitExpr(v) + ".as_deref()";
  return fail("query parameters are numbers, strings, booleans or their Option", v.pos, "a Date is a parameter too");
}

/** `result.rowCount`: refused for commands whose count Node reports as null. */
export function emitRowCount(e: MemberExpr, v: VarInfo | undefined, object: string): string {
  if (v && commands.get(v) === "none")
    fail("rowCount is null for this command in Node.js", e.pos, "read rowCount after SELECT, INSERT, UPDATE or DELETE");
  return object + ".row_count";
}

/** Column types SQLx can decode into a field. */
export function requireRowType(t: Ty, ctx: Ctx, pos: number): void {
  const info = ctx.types.get(t.name);
  if (!info || info.isClass || info.isTrait || !info.fields.size || ctx.importedTypes.has(t.name) || info.tags?.size)
    fail("rows decode into a local data interface", pos, "interface User { id: int; name: string }");
  for (const [name, field] of info.fields) {
    const column = field.ty.name === "Option" ? field.ty.args[0]! : field.ty;
    // A Date reads a timestamptz, timestamp or date column (dates.ts).
    const scalar = ["i16", "i32", "i64", "f32", "f64", "bool", DATE.name].includes(column.name) || isString(column);
    const array = column.name === "Vec" && (isString(column.args[0]!) || ["i32", "i64", "f64", "bool"].includes(column.args[0]!.name));
    if (!scalar && !array) fail(`the column \`${name}\` has a type SQLx cannot decode yet`, pos,
      "use int, long, double, boolean, string, Date, their arrays, or an optional field for a nullable column");
  }
  ctx.rowTypes.add(t.name);
}

export function isRowsAccess(e: Expr, inferType: (e: Expr) => Ty): e is MemberExpr {
  return e.kind === "MemberExpr" && e.property === "rows" && inferType(e.object).name === PG_RESULT.name;
}

export function pgResultMember(property: string, pos: number): Ty {
  if (property === "rowCount") return I32;
  if (property === "rows") return ty("Vec", ty("serde_json::Value"));
  return fail(`result.${property} is not supported yet`, pos, "supported: result.rows as User[] and result.rowCount");
}

// Errors end the program like an unhandled rejection in Node.js.
export const pgRuntime = `
#[allow(dead_code)]
pub fn rust_ts_pg_monitor(pool: sqlx::postgres::PgPoolOptions, report: fn(&super::error::RustTsError)) -> sqlx::postgres::PgPoolOptions {
    // Replace SQLx's silent checkout ping with one that reports the failure.
    pool.test_before_acquire(false).before_acquire(move |connection, _| Box::pin(async move {
        use sqlx::Connection;
        match connection.ping().await {
            Ok(()) => Ok(true),
            Err(error) => {
                report(&pg_error(error));
                Ok(false)
            }
        }
    }))
}

#[allow(dead_code)]
pub fn rust_ts_pg_pool(url: &str) -> sqlx::PgPool {
    rust_ts_pg_url_pool(sqlx::postgres::PgPoolOptions::new().max_connections(10).idle_timeout(std::time::Duration::from_secs(10)), url)
}

#[allow(dead_code)]
pub fn rust_ts_pg_number(name: &str, value: f64, min: u32, max: u32) -> u32 {
    if value.fract() != 0.0 || value < min as f64 || value > max as f64 {
        eprintln!("error: pg.Pool option {name} must be an integer from {min} to {max}");
        std::process::exit(1)
    }
    value as u32
}

#[allow(dead_code)]
pub fn rust_ts_pg_url_pool(pool: sqlx::postgres::PgPoolOptions, url: &str) -> sqlx::PgPool {
    pool.connect_lazy(url).unwrap_or_else(|error| {
        eprintln!("error: {error}");
        std::process::exit(1)
    })
}

#[allow(dead_code)]
pub async fn rust_ts_pg_connect(pool: &sqlx::PgPool) -> sqlx::pool::PoolConnection<sqlx::Postgres> {
    rust_ts_pg_try_connect(pool).await.unwrap_or_else(|error| error.uncaught())
}

#[allow(dead_code)]
pub async fn rust_ts_pg_try_connect(pool: &sqlx::PgPool) -> Result<sqlx::pool::PoolConnection<sqlx::Postgres>, super::error::RustTsError> {
    pool.acquire().await.map_err(pg_error)
}

/// The error of pg: a DatabaseError has the name "error" and the message of PostgreSQL.
fn pg_error(error: sqlx::Error) -> super::error::RustTsError {
    let report = format!("error: {error}");
    match &error {
        sqlx::Error::Database(database) => super::error::RustTsError::exit("error", database.message().to_string(), report),
        _ => super::error::RustTsError::exit("Error", error.to_string(), report),
    }
}

/// A query result: the rows to decode and the count of rows read or written.
#[allow(dead_code)]
pub struct RustTsPgResult {
    pub rows: Vec<sqlx::postgres::PgRow>,
    pub row_count: i32,
}

#[allow(dead_code)]
impl RustTsPgResult {
    // A computed statement can return rows, an affected count, or both.
    pub async fn collect<'q, 'c>(
        query: sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>,
        executor: impl sqlx::Executor<'c, Database = sqlx::Postgres>,
    ) -> Result<Self, sqlx::Error> {
        let mut stream = executor.fetch_many(query);
        let mut result = Self { rows: Vec::new(), row_count: 0 };
        while let Some(event) = std::future::poll_fn(|cx| stream.as_mut().poll_next(cx)).await {
            match event? {
                sqlx::Either::Left(done) => result.row_count = done.rows_affected() as i32,
                sqlx::Either::Right(row) => result.rows.push(row),
            }
        }
        Ok(result)
    }

    pub fn try_dynamic(result: Result<Self, sqlx::Error>) -> Result<Self, super::error::RustTsError> {
        result.map_err(pg_error)
    }

    pub fn dynamic(result: Result<Self, sqlx::Error>) -> Self {
        result.unwrap_or_else(|error| {
            eprintln!("error: {error}");
            std::process::exit(1)
        })
    }

    pub fn rows(result: Result<Vec<sqlx::postgres::PgRow>, sqlx::Error>) -> Self {
        let rows = result.unwrap_or_else(|error| {
            eprintln!("error: {error}");
            std::process::exit(1)
        });
        Self { row_count: rows.len() as i32, rows }
    }

    pub fn count(result: Result<sqlx::postgres::PgQueryResult, sqlx::Error>) -> Self {
        let done = result.unwrap_or_else(|error| {
            eprintln!("error: {error}");
            std::process::exit(1)
        });
        Self { rows: Vec::new(), row_count: done.rows_affected() as i32 }
    }

    /// In a try block: the error goes to the catch block.
    pub fn try_rows(result: Result<Vec<sqlx::postgres::PgRow>, sqlx::Error>) -> Result<Self, super::error::RustTsError> {
        let rows = result.map_err(pg_error)?;
        Ok(Self { row_count: rows.len() as i32, rows })
    }

    pub fn try_count(result: Result<sqlx::postgres::PgQueryResult, sqlx::Error>) -> Result<Self, super::error::RustTsError> {
        let done = result.map_err(pg_error)?;
        Ok(Self { rows: Vec::new(), row_count: done.rows_affected() as i32 })
    }

    /// \`result.rows as User[]\`: each row decoded by column name.
    pub fn decode<T: for<'r> sqlx::FromRow<'r, sqlx::postgres::PgRow>>(&self) -> Vec<T> {
        self.rows.iter().map(|row| T::from_row(row)).collect::<Result<Vec<T>, sqlx::Error>>().unwrap_or_else(|error| {
            eprintln!("error: {error}");
            std::process::exit(1)
        })
    }
}
`;
