// ws (`import { WebSocketServer, WebSocket } from "ws"`) → Axum WebSockets. A
// WebSocketServer attached to the Express server (`new WebSocketServer({ server })`)
// receives the upgrades before Express. Each connection runs one async function: the
// statements of the connection handler, then a loop over its events, where each
// listener (`ws.on("message" | "close" | "error", ...)`) is an arm of a match.
// express.ts checks the shape of the program (see lowerWebSockets).

import type { CallExpr, Expr, MemberExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { BOOL, BYTES, ERROR, I32, UNIT, WS_CLIENT, isBytes, isInt, isString, ty, type Ty } from "./types.js";

export { WS_CLIENT };
export const isWs = (t: Ty) => t.name === WS_CLIENT.name;

export type WsEventKind = "message" | "close" | "error";
/** Listener parameters: `(data, isBinary)`, `(code, reason)`, `(err)`, with their type names in TypeScript. */
export const WS_EVENTS: Record<WsEventKind, { variant: string; params: { ty: Ty; types: string[]; name: string }[] }> = {
  message: { variant: "Message", params: [
    { ty: BYTES, types: ["Buffer"], name: "Buffer" }, { ty: BOOL, types: ["boolean", "bool"], name: "boolean" }] },
  close: { variant: "Close", params: [
    { ty: I32, types: ["number", "int"], name: "number" }, { ty: BYTES, types: ["Buffer"], name: "Buffer" }] },
  error: { variant: "Error", params: [{ ty: ERROR, types: ["Error"], name: "Error" }] },
};

/** `wss.clients` and `wss.clients.size` become calls of these runtime functions. */
export const WS_CLIENTS_FN = "rust_ts_ws_clients";
export const WS_SIZE_FN = "rust_ts_ws_clients_size";

export function declareWsFunctions(ctx: Ctx): void {
  ctx.fns.set(WS_CLIENTS_FN, { params: [], ret: ty("Vec", WS_CLIENT) });
  ctx.importedFns.set(WS_CLIENTS_FN, { source: "ws", name: "clients", rust: "ws_clients" });
  ctx.fns.set(WS_SIZE_FN, { params: [], ret: I32 });
  ctx.importedFns.set(WS_SIZE_FN, { source: "ws", name: "clients.size", rust: "ws_clients_size" });
}

const SUPPORTED = "supported: ws.send(data), ws.send(data, { binary }), ws.close(code, reason) and ws.readyState";

export function wsCallSig(property: string, pos: number): FnSig {
  // `ws.on(...)` of the connection handler are its event loop (see stmt.ts): never emitted as calls.
  if (property === "send" || property === "close" || property === "on") return { params: [], ret: UNIT };
  return fail(`ws.${property} is not supported yet`, pos, SUPPORTED);
}

export function wsMemberType(property: string, pos: number): Ty {
  if (property !== "readyState") fail(`ws.${property} is not supported yet`, pos, SUPPORTED);
  return I32;
}

/** `WebSocket.OPEN` → `WsClient::OPEN`. */
export function wsState(e: MemberExpr, ctx: Ctx): string | undefined {
  const socketClass = ctx.express?.ws?.socketClass;
  if (!socketClass || e.object.kind !== "Identifier" || e.object.name !== socketClass || !ctx.unbound(socketClass)) return;
  if (!["CONNECTING", "OPEN", "CLOSING", "CLOSED"].includes(e.property))
    fail(`${socketClass}.${e.property} is not supported yet`, e.pos, `supported: ${socketClass}.CONNECTING, OPEN, CLOSING and CLOSED`);
  return "WsClient::" + e.property;
}

export interface WsEmitters {
  emitExpr: (e: Expr, expected?: Ty) => string;
  inferType: (e: Expr) => Ty;
  /** The receiver, as an operand of `.`. */
  receiver: (e: Expr) => string;
  /** A string argument, as `&str`. */
  text: (e: Expr) => string;
  /** An operand of `&`. */
  unary: (e: Expr) => string;
}

/** `ws.send(text)`, `ws.send(buffer, { binary })`, `ws.close()`, `ws.close(code, reason)`. */
export function emitWsCall(e: CallExpr, c: MemberExpr, x: WsEmitters): string {
  if (c.property === "on") fail("register the listeners at the top of the connection handler", e.pos,
    'wss.on("connection", (ws) => { ws.on("message", (data) => { ... }); })');
  if (e.awaited) fail(`ws.${c.property}() returns nothing to await`, e.pos);
  const recv = x.receiver(c.object);
  if (c.property === "send") {
    const [data, options] = e.args;
    if (!data || e.args.length > 2) fail("expected ws.send(data) or ws.send(data, { binary })", e.pos, "send callbacks are not supported yet");
    let binary: string | undefined;
    if (options) {
      const field = options.kind === "ObjectExpr" && options.fields.length === 1 && options.fields[0]!.name === "binary" ? options.fields[0]! : undefined;
      if (!field) fail("the only supported send option is binary", options.pos, "ws.send(data, { binary: true })");
      if (x.inferType(field.value).name !== "bool") fail("binary is a boolean", field.value.pos);
      binary = x.emitExpr(field.value, BOOL);
    }
    const t = x.inferType(data);
    // A string is a text frame; a Buffer, a binary frame (as ws decides without options).
    if (isString(t)) return binary === undefined ? `${recv}.send_text(${x.text(data)})` : `${recv}.send_bytes(${x.receiver(data)}.as_bytes(), ${binary})`;
    if (isBytes(t)) return `${recv}.send_bytes(&${x.unary(data)}, ${binary ?? "true"})`;
    return fail("ws.send expects a string or a Buffer", data.pos);
  }
  const [code, reason] = e.args;
  if (e.args.length > 2) fail("expected ws.close(), ws.close(code) or ws.close(code, reason)", e.pos);
  if (!code) return `${recv}.close()`;
  if (!isInt(x.inferType(code))) fail("a close code is an int", code.pos);
  if (reason && !isString(x.inferType(reason))) fail("a close reason is a string", reason.pos);
  return `${recv}.close_with(${x.emitExpr(code, I32)}, ${reason ? x.text(reason) : '""'})`;
}

// ---------- runtime ----------

// ws 8 behavior: the upgrade bypasses Express, the handshake is checked as ws checks
// it, clients are listed in connection order, and frames ws refuses end the connection
// with the same close code and error message.
export const wsRuntime = `
use std::sync::atomic::{AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Mutex};

use axum::extract::ws::{CloseFrame, Message, Utf8Bytes, WebSocket, WebSocketUpgrade};
use futures_util::stream::SplitStream;

/// ws's default maxPayload: 100 MiB.
const WS_MAX_PAYLOAD: usize = 100 * 1024 * 1024;

static WS_NEXT_ID: AtomicU64 = AtomicU64::new(0);
/// wss.clients: the open connections, in connection order.
static WS_CLIENTS: Mutex<Vec<WsClient>> = Mutex::new(Vec::new());

/// A WebSocket connection (\`ws\` in \`wss.on("connection", (ws) => ...)\`).
#[derive(Clone)]
pub struct WsClient {
    id: u64,
    state: Arc<AtomicU8>,
    /// Frames for the writing task; None closes the connection.
    sender: tokio::sync::mpsc::UnboundedSender<Option<Message>>,
}

impl PartialEq for WsClient {
    fn eq(&self, other: &Self) -> bool {
        self.id == other.id
    }
}

#[allow(dead_code)]
impl WsClient {
    pub const CONNECTING: i32 = 0;
    pub const OPEN: i32 = 1;
    pub const CLOSING: i32 = 2;
    pub const CLOSED: i32 = 3;

    /// Identity, for \`client !== ws\`.
    pub fn id(&self) -> u64 {
        self.id
    }

    /// \`ws.readyState\`
    pub fn ready_state(&self) -> i32 {
        i32::from(self.state.load(Ordering::SeqCst))
    }

    /// \`ws.send(text)\`: a text frame. Nothing is sent once the connection closes.
    pub fn send_text(&self, text: &str) {
        if self.ready_state() == Self::OPEN {
            let _ = self.sender.send(Some(Message::Text(Utf8Bytes::from(text))));
        }
    }

    /// \`ws.send(buffer)\` (binary) or \`ws.send(buffer, { binary: false })\` (text).
    pub fn send_bytes(&self, data: &[u8], binary: bool) {
        if self.ready_state() != Self::OPEN {
            return;
        }
        let message = if binary {
            Message::Binary(axum::body::Bytes::copy_from_slice(data))
        } else {
            Message::Text(Utf8Bytes::from(String::from_utf8_lossy(data).as_ref()))
        };
        let _ = self.sender.send(Some(message));
    }

    /// \`ws.close()\`: a close frame without status code.
    pub fn close(&self) {
        self.close_frame(None);
    }

    /// \`ws.close(code, reason)\`
    pub fn close_with(&self, code: i32, reason: &str) {
        let valid = matches!(code, 1000..=1003 | 1007..=1014 | 3000..=4999) && code != 1004 && code != 1005 && code != 1006;
        if !valid {
            panic!("First argument must be a valid error code number");
        }
        if reason.len() > 123 {
            panic!("The message must not be greater than 123 bytes");
        }
        self.close_frame(Some(CloseFrame { code: code as u16, reason: Utf8Bytes::from(reason) }));
    }

    fn close_frame(&self, frame: Option<CloseFrame>) {
        let open = self.state.compare_exchange(Self::OPEN as u8, Self::CLOSING as u8, Ordering::SeqCst, Ordering::SeqCst);
        if open.is_ok() {
            let _ = self.sender.send(Some(Message::Close(frame)));
        }
    }
}

/// \`wss.clients\`, as a list in connection order.
#[allow(dead_code)]
pub fn ws_clients() -> Vec<WsClient> {
    WS_CLIENTS.lock().unwrap().clone()
}

/// \`wss.clients.size\`
#[allow(dead_code)]
pub fn ws_clients_size() -> i32 {
    WS_CLIENTS.lock().unwrap().len() as i32
}

/// An 'error' event without listener: Node.js ends the process.
#[allow(dead_code)]
pub fn ws_unhandled_error(error: super::error::RustTsError) -> ! {
    eprintln!("{error}");
    eprintln!("Emitted 'error' event on WebSocket instance");
    std::process::exit(1)
}

/// What happens to a connection, in order: the listeners of \`ws.on(...)\`.
#[allow(dead_code)]
pub enum WsEvent {
    /// \`message\`: the data and whether it came in a binary frame.
    Message(Vec<u8>, bool),
    /// \`close\`: the code and reason of the peer's close frame (1005 without code, 1006 without frame).
    Close(i32, Vec<u8>),
    /// \`error\`: a frame ws refuses; the connection then closes with code 1006.
    Error(super::error::RustTsError),
}

pub struct WsEvents {
    stream: SplitStream<WebSocket>,
    client: WsClient,
    close: Option<(i32, Vec<u8>)>,
    failed: bool,
    finished: bool,
}

impl WsEvents {
    /// The next event; None once the connection has closed.
    pub async fn next(&mut self) -> Option<WsEvent> {
        use futures_util::StreamExt;
        if self.finished {
            return None;
        }
        while let Some(item) = self.stream.next().await {
            match item {
                Ok(Message::Text(text)) => return Some(WsEvent::Message(text.as_bytes().to_vec(), false)),
                Ok(Message::Binary(data)) => return Some(WsEvent::Message(data.to_vec(), true)),
                Ok(Message::Close(frame)) => {
                    let _ = self.client.state.compare_exchange(WsClient::OPEN as u8, WsClient::CLOSING as u8, Ordering::SeqCst, Ordering::SeqCst);
                    self.close = Some(match frame {
                        Some(frame) => (i32::from(frame.code), frame.reason.as_bytes().to_vec()),
                        None => (1005, Vec::new()),
                    });
                }
                Ok(_) => {}
                Err(error) => {
                    if let Some((code, error)) = ws_frame_error(&error.to_string()) {
                        // Like ws: a close frame with the code, then the error event.
                        self.failed = true;
                        self.client.state.store(WsClient::CLOSING as u8, Ordering::SeqCst);
                        let _ = self.client.sender.send(Some(Message::Close(Some(CloseFrame { code, reason: Utf8Bytes::from_static("") }))));
                        return Some(WsEvent::Error(error));
                    }
                }
            }
        }
        self.finished = true;
        // Like ws, the socket closes now, even if the program keeps the connection (in an array...).
        let _ = self.client.sender.send(None);
        self.client.state.store(WsClient::CLOSED as u8, Ordering::SeqCst);
        // ws removes the client before the close listeners run.
        WS_CLIENTS.lock().unwrap().retain(|client| client.id != self.client.id);
        let (code, reason) = if self.failed { (1006, Vec::new()) } else { self.close.take().unwrap_or((1006, Vec::new())) };
        Some(WsEvent::Close(code, reason))
    }
}

/// The error ws reports for a frame Tungstenite refuses, and its close code.
/// A connection reset is no error: the connection closes with 1006.
fn ws_frame_error(message: &str) -> Option<(u16, super::error::RustTsError)> {
    use super::error::RustTsError;
    let frame = |name: &str, text: &str| RustTsError::new(name, format!("Invalid WebSocket frame: {text}"));
    let detail = message.strip_prefix("WebSocket protocol error: ").unwrap_or(message);
    Some(match detail {
        _ if message.starts_with("UTF-8 encoding error") => (1007, frame("Error", "invalid UTF-8 sequence")),
        _ if message.starts_with("Space limit exceeded") => (1009, RustTsError::new("RangeError", "Max payload size exceeded".to_owned())),
        _ if message.starts_with("IO error") || detail == "Connection reset without closing handshake" => return None,
        "Received an unmasked frame from client" => (1002, frame("RangeError", "MASK must be set")),
        "Reserved bits are non-zero" => (1002, frame("RangeError", "RSV1 must be clear")),
        "Fragmented control frame" => (1002, frame("RangeError", "FIN must be set")),
        "Continue frame but nothing to continue" => (1002, frame("RangeError", "invalid opcode 0")),
        _ if detail.starts_with("Unknown control frame type: ") || detail.starts_with("Unknown data frame type: ") => {
            let opcode = detail.rsplit(' ').next().unwrap_or("");
            (1002, frame("RangeError", &format!("invalid opcode {opcode}")))
        }
        _ => (1002, frame("RangeError", detail)),
    })
}

/// \`new WebSocketServer({ server, path })\`: WebSocket upgrades reach the connection
/// handler before Express (its middleware and routes never see them).
#[allow(dead_code)]
pub fn ws_server<F, Fut>(app: axum::Router, path: Option<&'static str>, on_connection: F) -> axum::Router
where
    F: Fn(WsClient, WsEvents) -> Fut + Clone + Send + Sync + 'static,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    app.layer(axum::middleware::from_fn(move |request: axum::extract::Request, next: axum::middleware::Next| {
        let on_connection = on_connection.clone();
        async move { ws_upgrade(request, next, path, on_connection).await }
    }))
}

/// ws's handshake response for a request it refuses.
fn ws_abort(status: u16, message: &str, extra: Option<(&'static str, &'static str)>) -> axum::response::Response {
    use axum::response::IntoResponse;
    let status = axum::http::StatusCode::from_u16(status).unwrap();
    let message = if message.is_empty() { status.canonical_reason().unwrap_or("") } else { message };
    let mut response = (status, [("connection", "close"), ("content-type", "text/html")], message.to_owned()).into_response();
    if let Some((name, value)) = extra {
        response.headers_mut().insert(name, axum::http::HeaderValue::from_static(value));
    }
    response
}

async fn ws_upgrade<F, Fut>(request: axum::extract::Request, next: axum::middleware::Next, path: Option<&'static str>, on_connection: F) -> axum::response::Response
where
    F: Fn(WsClient, WsEvents) -> Fut + Clone + Send + Sync + 'static,
    Fut: std::future::Future<Output = ()> + Send + 'static,
{
    use axum::extract::FromRequestParts;
    use axum::http::header;
    use axum::response::IntoResponse;
    let headers = request.headers();
    let text = |name: header::HeaderName| headers.get(name).and_then(|value| value.to_str().ok());
    // Node emits 'upgrade' (not 'request') for Connection: upgrade with an Upgrade header.
    let connection = headers.get_all(header::CONNECTION).iter()
        .filter_map(|value| value.to_str().ok())
        .any(|value| value.split(',').any(|token| token.trim().eq_ignore_ascii_case("upgrade")));
    if !connection || !headers.contains_key(header::UPGRADE) {
        return next.run(request).await;
    }
    if request.method() != axum::http::Method::GET {
        return ws_abort(405, "Invalid HTTP method", Some(("allow", "GET")));
    }
    if !text(header::UPGRADE).is_some_and(|value| value.eq_ignore_ascii_case("websocket")) {
        return ws_abort(400, "Invalid Upgrade header", None);
    }
    let key = text(header::SEC_WEBSOCKET_KEY).unwrap_or("");
    let valid_key = key.len() == 24 && key.ends_with("==") && key[..22].bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/');
    if !valid_key {
        return ws_abort(400, "Missing or invalid Sec-WebSocket-Key header", None);
    }
    let version = text(header::SEC_WEBSOCKET_VERSION);
    if version != Some("13") && version != Some("8") {
        return ws_abort(400, "Missing or invalid Sec-WebSocket-Version header", Some(("sec-websocket-version", "13, 8")));
    }
    if path.is_some_and(|path| request.uri().path() != path) {
        return ws_abort(400, "", None);
    }
    // The first protocol the client asks for, as ws chooses without handleProtocols.
    let mut protocol = None;
    if let Some(value) = headers.get(header::SEC_WEBSOCKET_PROTOCOL) {
        let mut seen: Vec<String> = Vec::new();
        let tokens = value.to_str().ok().map(|value| value.split(',').map(|token| token.trim_matches([' ', '\\t']).to_owned()).collect::<Vec<_>>());
        let token_char = |c: char| c.is_ascii_alphanumeric() || "!#$%&'*+-.^_\`|~".contains(c);
        for token in tokens.unwrap_or_else(|| vec![String::new()]) {
            if token.is_empty() || !token.chars().all(token_char) || seen.contains(&token) {
                return ws_abort(400, "Invalid Sec-WebSocket-Protocol header", None);
            }
            seen.push(token);
        }
        protocol = seen.into_iter().next();
    }
    let (mut parts, _) = request.into_parts();
    // Version 8 frames are those of version 13.
    parts.headers.insert(header::SEC_WEBSOCKET_VERSION, axum::http::HeaderValue::from_static("13"));
    let upgrade = match WebSocketUpgrade::from_request_parts(&mut parts, &()).await {
        Ok(upgrade) => upgrade,
        Err(rejection) => return rejection.into_response(),
    };
    let mut upgrade = upgrade.max_message_size(WS_MAX_PAYLOAD).max_frame_size(WS_MAX_PAYLOAD);
    if let Some(protocol) = protocol {
        upgrade = upgrade.protocols([protocol]);
    }
    upgrade.on_upgrade(move |socket| ws_run(socket, on_connection))
}

async fn ws_run<F, Fut>(socket: WebSocket, on_connection: F)
where
    F: Fn(WsClient, WsEvents) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    use futures_util::{SinkExt, StreamExt};
    let (mut sink, stream) = socket.split();
    let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel::<Option<Message>>();
    // Sends never wait: a task writes the frames in order.
    tokio::spawn(async move {
        while let Some(Some(message)) = receiver.recv().await {
            if sink.send(message).await.is_err() {
                break;
            }
        }
    });
    let client = WsClient { id: WS_NEXT_ID.fetch_add(1, Ordering::SeqCst), state: Arc::new(AtomicU8::new(WsClient::OPEN as u8)), sender };
    WS_CLIENTS.lock().unwrap().push(client.clone());
    let events = WsEvents { stream, client: client.clone(), close: None, failed: false, finished: false };
    on_connection(client, events).await;
}
`;
