// Socket.IO 4 over Engine.IO. socketioxide owns framing, heartbeats and rooms.
// Lower each listener to a regular function so type and ownership checks apply.
import type { ArrowExpr, Block, CallExpr, Expr, FnDecl, Param, Stmt, TypeNode } from "../ast.js";
import { fail, forEachExpr, rustName, type Ctx, type FnSig } from "./context.js";
import { checkFieldValue, emitOwned, jsonLiteral, requireJsonType, rustStringLiteral } from "./expr.js";
import { PG_POOL, renderType, STRING, ty, UNIT } from "./types.js";

interface Handler {
  fn: FnDecl;
  socket: boolean;
  io: boolean;
  payload?: Param;
}
export interface SocketServer {
  adapterPool?: { name: string; pos: number };
  functions: FnDecl[];
  connect: Handler;
  events: Map<string, Handler>;
  middleware?: FnDecl;
}

function member(e: Expr, owner: string, method: string): boolean {
  return e.kind === "MemberExpr" && e.property === method && e.object.kind === "Identifier" && e.object.name === owner;
}

function asCall(s: Stmt | undefined): CallExpr | undefined {
  const e = s?.kind === "ExprStmt" ? s.expr : s?.kind === "ReturnStmt" ? s.value : undefined;
  return e?.kind === "CallExpr" ? e : undefined;
}

function block(a: ArrowExpr): Block {
  return a.body.kind === "Block" ? a.body :
    { kind: "Block", body: [{ kind: "ExprStmt", expr: a.body, pos: a.pos }], pos: a.pos };
}

function ref(name: string, pos: number): TypeNode {
  return { kind: "TypeRef", name, args: [], pos };
}

function listener(call: CallExpr, count: number): ArrowExpr {
  const cb = call.args[count - 1];
  if (call.args.length !== count || cb?.kind !== "ArrowExpr" || cb.params.some(p => p.pattern || p.rest || p.defaultValue || p.optional))
    fail("expected an inline Socket.IO listener with simple parameters", call.pos);
  return cb;
}

function builtin(e: Expr, op: string, args: Expr[]): void {
  const pos = e.pos;
  // Keep the object's identity for the compiler's source and ownership maps.
  for (const key of Object.keys(e)) if (!["pos", "comments", "after"].includes(key)) Reflect.deleteProperty(e, key);
  Object.assign(e, { kind: "CallExpr", callee: { kind: "Identifier", name: "sio:" + op, pos }, args });
}

function lowerActions(body: Block, socket: string, io: string): void {
  forEachExpr(body, e => {
    if (member(e, socket, "id") && e.kind === "MemberExpr") return builtin(e, "id", [e.object]);
    if (e.kind !== "CallExpr" || e.callee.kind !== "MemberExpr") return;
    const c = e.callee;
    const obj = c.object;
    if (obj.kind === "Identifier" && (obj.name === socket || obj.name === io)) {
      if (c.property === "emit") return builtin(e, obj.name === io ? "all" : "send", [obj, ...e.args]);
      if (obj.name === socket && (c.property === "join" || c.property === "leave"))
        return builtin(e, c.property, [obj, ...e.args]);
      fail("unsupported Socket.IO operation " + c.property, e.pos);
    }
    if (c.property === "emit" && obj.kind === "CallExpr" && obj.callee.kind === "MemberExpr" &&
        (member(obj.callee, socket, "to") || member(obj.callee, io, "to"))) {
      if (obj.args.length !== 1) fail("to() expects one room name", obj.pos);
      builtin(e, "room", [obj.callee.object, obj.args[0]!, ...e.args]);
    }
  });
}

// Connection middleware accepts via next() and rejects via next(new Error(message)).
function lowerGate(cb: ArrowExpr, name: string): FnDecl {
  if (cb.params.length !== 2) fail("expected io.use((socket, next) => ...)", cb.pos);
  const [socket, next] = cb.params as [Param, Param];
  const body = block(cb);
  function decision(s: Stmt): Stmt {
    const call = asCall(s);
    if (call?.callee.kind === "Identifier" && call.callee.name === next.name) {
      const error = call.args[0];
      let value: Expr = { kind: "Identifier", name: "None", pos: s.pos };
      if (error) {
        if (call.args.length !== 1 || error.kind !== "NewExpr" || error.className !== "Error" || error.args.length !== 1)
          fail("reject the connection with next(new Error(message))", s.pos);
        value = { kind: "CallExpr", callee: { kind: "Identifier", name: "Some", pos: s.pos }, args: error.args, pos: s.pos };
      }
      return { kind: "ReturnStmt", value, pos: s.pos };
    }
    if (s.kind === "ReturnStmt") fail("connection middleware must finish with next() or next(new Error(message))", s.pos);
    if (s.kind === "Block") s.body = s.body.map(decision);
    if (s.kind === "IfStmt") {
      s.then = decision(s.then);
      if (s.else) s.else = decision(s.else);
    }
    return s;
  }
  body.body = body.body.map(decision);
  if (body.body.at(-1)?.kind !== "ReturnStmt") fail("end connection middleware with next()", cb.pos);
  forEachExpr(body, e => {
    if (e.kind === "MemberExpr" && e.object.kind === "MemberExpr" && e.object.property === "auth" &&
        member(e.object.object, socket.name, "handshake")) {
      builtin(e, "auth:" + e.property, [{ kind: "Identifier", name: socket.name, pos: e.pos }]);
    }
  });
  return { kind: "FnDecl", name, params: [{ ...socket, type: ref("sio:auth", cb.pos) }], body,
    returnType: { kind: "TypeRef", name: "Option", args: [ref("string", cb.pos)], pos: cb.pos },
    exported: false, async: true, pos: cb.pos };
}

export function attachSocketIO(stmts: Stmt[], app: string, ctor: string, reserved: Set<string>, ctx: Ctx, adapter?: string): SocketServer {
  const at = stmts.findIndex(s => s.kind === "LetDecl" && s.init?.kind === "CallExpr" && member(s.init.callee, app, "listen"));
  const listen = stmts[at], decl = stmts[at + 1];
  if (listen?.kind !== "LetDecl" || listen.mutable || decl?.kind !== "LetDecl" || decl.mutable ||
      decl.init?.kind !== "NewExpr" || decl.init.className !== ctor || decl.init.args[0]?.kind !== "Identifier" ||
      decl.init.args[0].name !== listen.name || decl.init.args.length !== 1)
    fail("expected const server = app.listen(port); const io = new " + ctor + "(server);", decl?.pos ?? 0);
  const io = decl.name;
  const fresh = (base: string) => {
    while (reserved.has(base)) base += "_";
    reserved.add(base);
    return base;
  };
  const functions: FnDecl[] = [];
  const events = new Map<string, Handler>();
  let middleware: FnDecl | undefined;
  let connect: Handler | undefined;
  let adapterPool: SocketServer["adapterPool"];
  for (const stmt of stmts.slice(at + 2)) {
    const call = asCall(stmt);
    if (call && member(call.callee, io, "adapter")) {
      const factory = call.args[0];
      if (connect || adapterPool || call.args.length !== 1 || factory?.kind !== "CallExpr" ||
          factory.callee.kind !== "Identifier" || factory.callee.name !== adapter ||
          factory.args.length !== 1 || factory.args[0]?.kind !== "Identifier")
        fail("expected io.adapter(createAdapter(pool)) once before the connection listener", stmt.pos);
      adapterPool = factory.args[0];
      ctx.features.add("socketPg");
      ctx.features.add("uuid");
      ctx.features.add("time");
      continue;
    }
    if (call && member(call.callee, io, "use") && !middleware && !connect) {
      middleware = lowerGate(listener(call, 1), fresh("sio_authorize"));
      functions.push(middleware);
      continue;
    }
    if (!call || !member(call.callee, io, "on") || call.args[0]?.kind !== "Literal" ||
        call.args[0].value !== "connection" || connect)
      fail('expected io.use(...) followed by io.on("connection", socket => { ... })', stmt.pos);
    const cb = listener(call, 2);
    if (cb.params.length !== 1 || cb.params[0]!.name === io) fail("a connection listener takes one socket", cb.pos);
    const socket = cb.params[0]!.name;
    function handler(body: Block, base: string, payload?: Param): Handler {
      if (payload && (payload.name === socket || payload.name === io)) fail("an event parameter shadows the socket or server", payload.pos);
      lowerActions(body, socket, io);
      const names = new Set<string>();
      forEachExpr(body, e => { if (e.kind === "Identifier") names.add(e.name); });
      const params: Param[] = [];
      if (names.has(socket)) params.push({ name: socket, type: ref("sio:socket", body.pos), pos: body.pos });
      if (names.has(io)) params.push({ name: io, type: ref("sio:io", body.pos), pos: body.pos });
      if (payload) params.push({ ...payload, type: payload.type ?? ref("string", payload.pos) });
      const fn: FnDecl = { kind: "FnDecl", name: fresh(base), params, returnType: undefined, body, async: true, exported: false, pos: body.pos };
      functions.push(fn);
      return { fn, socket: names.has(socket), io: names.has(io), payload };
    }
    const initial = block(cb);
    initial.body = initial.body.filter(s => {
      const on = asCall(s);
      if (!on || !member(on.callee, socket, "on")) return true;
      const event = on.args[0];
      if (event?.kind !== "Literal" || typeof event.value !== "string" || !event.value)
        fail("a Socket.IO event name must be a nonempty string literal", on.pos);
      if (events.has(event.value)) fail("only one listener per Socket.IO event is supported", on.pos);
      const action = listener(on, 2);
      if (action.params.length > (event.value === "disconnect" ? 0 : 1))
        fail("expected one event payload or a disconnect listener without arguments", action.pos);
      events.set(event.value, handler(block(action), "sio_event_" + events.size, action.params[0]));
      return false;
    });
    connect = handler(initial, "sio_connection");
  }
  if (!connect) fail('register io.on("connection", socket => { ... })', decl.pos);
  stmts.splice(at, stmts.length - at, { kind: "ExprStmt", expr: listen.init!, pos: listen.pos, comments: listen.comments });
  ctx.features.add("socketio");
  return { functions, connect, events, middleware, adapterPool };
}

function op(e: CallExpr): string | undefined {
  return e.callee.kind === "Identifier" && e.callee.name.startsWith("sio:") ? e.callee.name.slice(4) : undefined;
}

export function socketSig(e: CallExpr): FnSig | undefined {
  const name = op(e);
  if (!name) return;
  return { params: [], ret: name === "id" ? STRING : name.startsWith("auth:") ? ty("Option", STRING) : UNIT };
}

export function emitSocketCall(e: CallExpr, ctx: Ctx): string | undefined {
  const name = op(e);
  if (!name) return;
  const [receiver, ...args] = e.args;
  if (receiver?.kind !== "Identifier") fail("expected a Socket.IO receiver", e.pos);
  const recv = rustName(receiver.name);
  if (name === "id") return recv + ".id.to_string()";
  if (name.startsWith("auth:")) return recv + ".get(" + rustStringLiteral(name.slice(5)) + ").and_then(|v| v.as_str()).map(str::to_owned)";
  const room = () => {
    const arg = args.shift();
    if (!arg) fail("expected one room name", e.pos);
    checkFieldValue(arg, STRING, "room", ctx);
    return emitOwned(arg, ctx, STRING);
  };
  if (name === "join" || name === "leave") {
    if (args.length !== 1) fail(name + " expects a room name", e.pos);
    return recv + "." + name + "(" + room() + ")";
  }
  const roomName = name === "room" ? room() : undefined;
  const target = roomName ? recv + ".to(" + roomName + ")" : recv;
  const [event, data] = args;
  if (event?.kind !== "Literal" || typeof event.value !== "string" || args.length > 2)
    fail("expected emit(eventName, payload?) with a literal event name", e.pos);
  const value = data ? "serde_json::json!(" + jsonLiteral(data, ctx) + ")" : "()";
  if (ctx.features.has("socketPg") && name !== "send") {
    const except = ctx.lookup(receiver.name)?.ty.name === "socketioxide::extract::SocketRef" ? "Some(" + recv + ".id.to_string())" : "None";
    const label = rustStringLiteral(event.value);
    const r = ctx.freshName("sio_room"), v = ctx.freshName("sio_value");
    const local = roomName ? recv + ".to(" + r + ".clone())" : recv;
    const init = roomName ? `let (${r}, ${v}) = (${roomName}, ${value});` : `let ${v} = ${value};`;
    const remoteRoom = roomName ? `Some(&${r})` : "None";
    const payload = data ? `Some(&${v})` : "None";
    return `{ ${init} let _ = ${local}.emit(${label}, &${v}).await; ` +
      `crate::rust_ts_sio_publish(${remoteRoom}, ${except}, ${label}, ${payload}).await; }`;
  }
  return "let _ = " + target + ".emit(" + rustStringLiteral(event.value) + ", &" + value + ")" + (name === "send" ? "" : ".await");
}

export function emitSocketServer(server: SocketServer, app: string, ctx: Ctx): string[] {
  const lines = ["let (sio_layer, sio_server) = socketioxide::SocketIo::new_layer();"];
  const socket = "socketioxide::extract::SocketRef";
  const args = (h: Handler) => [h.socket && "socket", h.io && "io", h.payload && "data"].filter(Boolean).join(", ");
  const connect = server.connect;
  lines.push("let sio_connect = |socket: " + socket + (connect.io ? ", io: socketioxide::SocketIo" : "") + "| {");
  lines.push("    socket.join(socket.id.to_string());");
  for (const [event, h] of server.events) {
    const params = [h.socket && "socket: " + socket, h.io && "io: socketioxide::SocketIo"].filter(Boolean);
    if (h.payload) {
      const type = ctx.fns.get(h.fn.name)!.params.at(-1)!.ty;
      requireJsonType(type, ctx, h.payload.pos, "Socket.IO payload");
      params.push("socketioxide::extract::Data(data): socketioxide::extract::Data<" + renderType(type, ctx.uses) + ">");
    }
    const method = event === "disconnect" ? "on_disconnect(" : "on(" + rustStringLiteral(event) + ", ";
    lines.push("    socket." + method + "|" + params.join(", ") + "| " + h.fn.name + "(" + args(h) + "));");
  }
  lines.push("    " + connect.fn.name + "(" + args(connect) + ")", "};");
  if (server.middleware) {
    lines.push("use socketioxide::handler::ConnectHandler;",
      "let sio_gate = |socketioxide::extract::TryData(auth): socketioxide::extract::TryData<serde_json::Value>| async move {",
      "    match " + server.middleware.name + "(auth.unwrap_or_default()).await { Some(message) => Err(message), None => Ok(()) }",
      "};");
  }
  lines.push('sio_server.ns("/", sio_connect' + (server.middleware ? ".with(sio_gate)" : "") + ");",
    "let " + app + " = " + app + ".layer(sio_layer);");
  if (server.adapterPool) {
    const pool = ctx.lookup(server.adapterPool.name);
    if (pool?.ty.name !== PG_POOL.name) fail("createAdapter requires a pg.Pool", server.adapterPool.pos);
    lines.splice(-1, 0, "crate::rust_ts_sio_start(sio_server.clone(), &" + pool.rustName + ").await;");
  }
  return lines;
}
