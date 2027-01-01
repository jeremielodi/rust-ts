// express.static and res.sendFile (the runtime is in expressSend.ts):
//
//   app.use(express.static("public"))
//     → .layer(from_fn_with_state(ExpressStatic::new("public", "/", &["/api/users/:id"]), express_static))
//   app.use("/assets", express.static(resolve("public")))
//     → ExpressStatic::new(&resolve("public"), "/assets", &[])
//   res.sendFile(resolve("public", "index.html"))  → res.send_file(&incoming, &resolve(...), None).await
//   res.sendFile("index.html", { root: "public" }) → res.send_file(&incoming, "index.html", Some("public")).await
//
// The layer takes its place among the middleware, in Express order. The GET routes
// declared before it are listed: Express answers them before looking for a file.

import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { emitFileDone, takeCallback } from "./expressFileDone.js";
import { fail, forEachExpr, type Ctx } from "./context.js";
import { asStr, inferType, rustStringLiteral, UNARY, wrap } from "./expr.js";
import type { Middleware, Route } from "./express.js";
import { imported } from "./stmt.js";
import { isString } from "./types.js";

export interface StaticFiles {
  /** The directory, a string expression evaluated once, when the server starts. */
  root: Expr;
  mount: string;
  options: Expr | undefined;
  /** The paths of the GET routes declared before. */
  before: string[];
}

/** `app.use(express.static(root))`, `app.use("/assets", express.static(root))`: undefined for the other app.use calls. */
export function staticUse(call: CallExpr, express: string, allowed: Set<Expr>, routes: Route[],
  parsePath: (path: string, pos: number) => unknown): Middleware | undefined {
  const last = call.args.at(-1);
  if (last?.kind !== "CallExpr" || last.callee.kind !== "MemberExpr" || last.callee.property !== "static" ||
      last.callee.object.kind !== "Identifier" || last.callee.object.name !== express) return undefined;
  const [first] = call.args;
  const prefixed = call.args.length === 2 && first?.kind === "Literal" && typeof first.value === "string";
  if (call.args.length > (prefixed ? 2 : 1) || call.awaited)
    fail("expected app.use(express.static(directory)) or app.use(\"/path\", express.static(directory))", call.pos);
  const mount = prefixed ? String(first.value) : "/";
  if (prefixed) parsePath(mount, first.pos);
  if (last.awaited || last.typeArgs || !last.args.length || last.args.length > 2) {
    fail("expected express.static(directory)", last.pos);
  }
  allowed.add(last.callee.object);
  const before = [...new Set(routes.filter(r => r.method === "get").map(r => r.path))];
  return { kind: "static", files: { root: last.args[0]!, options: last.args[1], mount, before } };
}

/** The layer of `express.static`, for the router of main. */
export function emitStaticLayer(files: StaticFiles, ctx: Ctx): string {
  ctx.features.add("staticFiles");
  const { root } = files;
  if (!isString(inferType(root, ctx))) fail("express.static expects the path of a directory", root.pos, 'express.static("public")');
  const withState = imported("from_fn_with_state", "axum::middleware::from_fn_with_state", ctx);
  const before = `&[${files.before.map(rustStringLiteral).join(", ")}]`;
  const { config } = fileOptions(files.options, true, ctx);
  const suffix = config ? `.options(${config})` : "";
  return `${withState}(ExpressStatic::new(${text(root, ctx)}, ${rustStringLiteral(files.mount)}, ${before})${suffix}, express_static)`;
}

/** The calls `res.sendFile(...)` of route handlers, given the request they answer. */
const lowered = new WeakMap<CallExpr, string>();

/** `res.sendFile(path)` in a route handler: it reads the headers of the request (`incoming`). */
export function lowerSendFile(body: Parameters<typeof forEachExpr>[0], res: string | undefined, incoming: () => string): void {
  if (!res) return;
  forEachExpr(body, e => {
    if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr" || !["sendFile", "download"].includes(e.callee.property) || !onRes(e.callee, res)) return;
    lowered.set(e, incoming());
  });
}

export function onRes(c: MemberExpr, res: string): boolean {
  const o = c.object;
  return (o.kind === "Identifier" && o.name === res) || (o.kind === "CallExpr" && o.callee.kind === "MemberExpr" && onRes(o.callee, res));
}

/** The request that a file answers, undefined outside a route handler. */
export const requestOf = (e: CallExpr): string | undefined => lowered.get(e);

/** `res.sendFile(path)`, `res.sendFile(name, { root: "public" })` → `res.send_file(&incoming, ...).await`. */
export function emitSendFile(e: CallExpr, recv: string, ctx: Ctx): string {
  ctx.features.add("staticFiles");
  const incoming = lowered.get(e);
  if (!incoming) fail("res.sendFile is only supported in route handlers", e.pos, "send the file from the handler of the route");
  if (e.typeArgs || e.awaited) fail("res.sendFile is not awaited", e.pos);
  const args = [...e.args], callback = takeCallback(args, "res.sendFile"), [path, options] = args;
  if (!path || args.length > 2) fail("expected res.sendFile(path) or res.sendFile(name, { root: directory })", e.pos);
  if (!isString(inferType(path, ctx))) fail("res.sendFile expects the path of a file", path.pos);
  const { root, config } = fileOptions(options, false, ctx);
  if (callback) return `${recv}.send_file_then(&${incoming}, ${text(path, ctx)}, ${root}, ${config || "FileOptions::default()"}, ${emitFileDone(callback, e, ctx)}).await`;
  const method = config ? "send_file_options" : "send_file";
  return `${recv}.${method}(&${incoming}, ${text(path, ctx)}, ${root}${config ? ", " + config : ""}).await`;
}

export function fileOptions(options: Expr | undefined, layer: boolean, ctx: Ctx) {
  let root = "None";
  const fields: string[] = [];
  if (options && options.kind !== "ObjectExpr") fail("expected literal file options", options.pos);
  for (const { name, value } of options?.fields ?? []) {
    if (name === "root" && !layer) {
      if (!isString(inferType(value, ctx))) fail("the root of res.sendFile is a directory path", value.pos);
      root = `Some(${text(value, ctx)})`;
      continue;
    }
    const v = value.kind === "Literal" ? value.value : undefined;
    if (name === "maxAge") {
      const units: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000, y: 31557600000 };
      const match = typeof v === "string" && /^(\d*\.?\d+) *(ms|s|m|h|d|w|y)?$/i.exec(v);
      const ms = typeof v === "number" ? v : match ? Number(match[1]) * units[match[2]?.toLowerCase() ?? "ms"]! : NaN;
      if (!Number.isFinite(ms)) fail("expected maxAge in milliseconds or a duration like 1d", value.pos);
      fields.push("max_age: " + Math.min(31536000, Math.max(0, Math.floor(ms / 1000))));
    } else if (name === "dotfiles" && (v === "allow" || v === "deny" || v === "ignore")) {
      fields.push("dotfiles: " + rustStringLiteral(v));
    } else if ((name === "etag" || (layer && name === "fallthrough")) && typeof v === "boolean") {
      fields.push(name + ": " + v);
    } else fail("unsupported file option or invalid literal: " + name, value.pos);
  }
  const defaults = fields.length === 4 ? "" : ", ..Default::default()";
  return { root, config: fields.length ? "FileOptions { " + fields.join(", ") + defaults + " }" : "" };
}

/** A string argument: a literal as is, a value borrowed. */
export function text(e: Expr, ctx: Ctx): string {
  return e.kind === "Literal" && e.litKind === "string" ? rustStringLiteral(String(e.value)) : asStr(e, wrap(e, ctx, UNARY), ctx);
}
