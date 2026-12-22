import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeCargoProject } from "../src/cargo.js";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const head = 'import express from "express";\nimport { WebSocketServer, WebSocket } from "ws";\n\nconst app = express();\n';
/** An application whose connection handler is `handler`. */
const wsApp = (handler: string, options = "{ server }", before = "") => compileProject(head + before +
  `const server = app.listen(3000);\nconst wss = new WebSocketServer(${options});\nwss.on("connection", (ws) => {\n${handler}\n});\n`);

// Shared connections, for...of over wss.clients, a return in a loop, a typed helper,
// Buffer sends, ws.close() without code and no error listener.
const rooms = `import express from "express";
import { WebSocketServer, WebSocket } from "ws";

const app = express();
const names: string[] = [];
const sockets: WebSocket[] = [];

app.get("/online", (req, res) => {
  res.json({ online: wss.clients.size, names: names });
});

function greet(client: WebSocket, text: string): void {
  if (client.readyState === WebSocket.OPEN) {
    client.send(text);
  }
}

const server = app.listen(3000, () => {
  console.log("listening");
});
const wss = new WebSocketServer({ server });

wss.on("connection", (ws: WebSocket) => {
  const name = \`guest\${names.length + 1}\`;
  names.push(name);
  sockets.push(ws);
  greet(ws, \`hello \${name}\`);
  ws.on("message", (data: WebSocket.RawData, isBinary: boolean) => {
    const words = data.toString().split(" ");
    for (const word of words) {
      if (word === "quit") {
        ws.close();
        return;
      }
      if (word === "raw") {
        ws.send(data, { binary: !isBinary });
        return;
      }
    }
    for (const client of wss.clients) {
      greet(client, \`\${name}: \${words.length} words\`);
    }
    for (const other of sockets) {
      if (other !== ws) {
        other.send(Buffer.from(name));
      }
    }
  });
  ws.on("close", () => {
    const others = sockets.filter(s => s !== ws);
    console.log(\`\${name} left, \${others.length} others, \${wss.clients.size} online\`);
  });
});
`;

// Node.js ends the process on an error event without listener.
const unhandled = `import express from "express";
import { WebSocketServer } from "ws";

const app = express();
const server = app.listen(3000, () => {
  console.log("listening");
});
const wss = new WebSocketServer({ server });
wss.on("connection", (ws) => {
  ws.on("message", (data) => {
    ws.send(data.toString());
  });
});
`;

describe("WebSockets: generated code", () => {
  it("compiles the chat example to a connection function and an event loop", () => {
    const p = compileProject(readFileSync("examples/http/chat.ts", "utf8"), "chat.ts");
    expect(p.features.has("ws")).toBe(true);
    expect(p.runtime.map(f => f.path)).toEqual(["rust_ts/error.rs", "rust_ts/express.rs", "rust_ts/ws.rs"]);
    expect(p.rust).toContain("use rust_ts::ws::{WsClient, WsEvent, WsEvents, ws_clients, ws_clients_size, ws_server};");
    // The counter is shared with a route: a Tokio Mutex, unlocked before the events.
    expect(p.rust).toContain("static JOINED: LazyLock<tokio::sync::Mutex<i32>>");
    expect(p.rust).toContain("async fn ws_connection(ws: WsClient, mut events: WsEvents) {\n    let mut joined_guard = JOINED.lock().await;");
    expect(p.rust).toContain("    drop(joined_guard);\n    while let Some(event) = events.next().await {\n        match event {\n            WsEvent::Message(data, is_binary) => {\n                received += 1;");
    expect(p.rust).toContain("ws.send_bytes(&data, true);\n                    continue;");
    expect(p.rust).toContain('ws.close_with(4000, "see you");');
    expect(p.rust).toContain("if client.id() != ws.id() && client.ready_state() == WsClient::OPEN {");
    expect(p.rust).toContain("WsEvent::Close(code, reason) => {");
    expect(p.rust).toContain('let app = ws_server(app, Some("/chat"), ws_connection);\n    express_listen(app, 3000, || {');
    expect(p.rust).not.toContain("ws_unhandled_error");
  });

  it("labels the event loop for a return inside a loop, and ends the process without error listener", () => {
    const p = compileProject(rooms);
    expect(p.rust).toContain("'events: while let Some(event) = events.next().await {");
    expect(p.rust).toContain("continue 'events;");
    expect(p.rust).toContain("WsEvent::Close(_, _) => {");
    expect(p.rust).toContain("WsEvent::Error(error) => ws_unhandled_error(error),");
    expect(p.rust).toContain("let app = ws_server(app, None, ws_connection);");
    expect(p.rust).toContain("fn greet(client: &WsClient, text: &str) {");
    expect(p.rust).toContain("static SOCKETS: LazyLock<tokio::sync::Mutex<Vec<WsClient>>>");
    expect(p.rust).toContain("sockets.push(ws.clone());");
    expect(p.rust).toContain("for client in ws_clients().iter() {");
    expect(p.rust).toContain('res.json(&serde_json::json!({ "online": (ws_clients_size()), "names": names }));');
  });

  it("emits the missing arms, ws.close() and text sends of buffers", () => {
    const p = wsApp('  ws.send("hi");\n  ws.on("error", (err) => {\n    console.log(err.message);\n  });\n  ws.on("message", (data) => {\n    ws.send(data, { binary: false });\n    ws.close();\n  });');
    expect(p.rust).toContain('async fn ws_connection(ws: WsClient, mut events: WsEvents) {\n    ws.send_text("hi");');
    expect(p.rust).toContain("WsEvent::Error(err) => {");
    expect(p.rust).toContain("WsEvent::Message(data, _) => {\n                ws.send_bytes(&data, false);\n                ws.close();");
    expect(p.rust).toContain("_ => {}");
    expect(p.rust).not.toContain("ws_unhandled_error");
  });

  it("keeps the comments of the server and of the listeners", () => {
    const p = compileProject(head + "const server = app.listen(3000);\n// Upgrades go to the chat.\nconst wss = new WebSocketServer({ server });\n// Each connection.\nwss.on(\"connection\", (ws) => {\n  // Echo.\n  ws.on(\"message\", (data) => {\n    ws.send(data);\n  });\n});\n");
    expect(p.rust).toContain("// Each connection.\nasync fn ws_connection(");
    expect(p.rust).toContain("            // Echo.\n            WsEvent::Message(data, _) => {");
    expect(p.rust).toContain("    // Upgrades go to the chat.\n    let app = ws_server(app, None, ws_connection);");
  });

  it("does not use the name of a source variable for the loop", () => {
    const p = wsApp("  const events = 1;\n  const event = 2;\n  ws.on(\"message\", () => {\n    console.log(events + event);\n  });");
    expect(p.rust).toContain("async fn ws_connection(ws: WsClient, mut events_: WsEvents) {");
    expect(p.rust).toContain("while let Some(event_) = events_.next().await {");
  });

  it("declares the ws feature of axum and futures-util", () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-ws-cargo-"));
    try {
      const p = compileProject(readFileSync("examples/http/chat.ts", "utf8"), "chat.ts");
      const toml = readFileSync(writeCargoProject(dir, p.rust, p.features, p.runtime), "utf8");
      expect(toml).toContain('axum = { version = "0.8", default-features = false, features = ["tokio", "http1", "ws"] }');
      expect(toml).toContain('futures-util = { version = "0.3", default-features = false, features = ["sink"] }');
      expect(readFileSync(join(dir, "src", "rust_ts", "ws.rs"), "utf8")).toContain("pub fn ws_server<F, Fut>(");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("WebSockets: diagnostics", () => {
  it.each([
    ['  ws.once("message", () => {});', /ws.once is not supported yet/],
    ['  if (ws.readyState === 1) {\n    ws.on("message", () => {});\n  }', /register the listeners at the top level of the connection handler/],
    ['  ws.on("ping", () => {});', /the ping event is not supported yet/],
    ['  ws.on("message", () => {});\n  ws.on("message", () => {});', /a message listener is already registered/],
    ['  ws.on("message", async () => {});', /async callbacks are not supported yet/],
    ['  ws.on("message", (data: string) => {});', /expected data: Buffer/],
    ['  ws.on("close", (code, reason, extra) => {});', /a close listener takes \(number, Buffer\)/],
    ['  ws.on("message", () => {\n    return 1;\n  });', /a WebSocket listener returns no value/],
    ['  if (ws.readyState === 1) {\n    return;\n  }\n  ws.on("message", () => {});', /`return` in a connection handler is not supported yet/],
    ['  ws.ping();', /ws.ping is not supported yet/],
    ['  console.log(ws.protocol);', /ws.protocol is not supported yet/],
    ['  ws.send(1);', /ws.send expects a string or a Buffer/],
    ['  ws.send("x", { compress: true });', /the only supported send option is binary/],
    ['  ws.close("x");', /a close code is an int/],
    ['  console.log(wss);', /wss can only list its clients/],
    ['  wss.close();', /wss.close is not supported yet/],
    ['  ws.on("message", () => {\n    wss.clients.forEach((client) => {\n      client.on("close", () => {});\n    });\n  });', /register the listeners at the top of the connection handler/],
    ['  if (ws === 1) {\n    console.log(1);\n  }', /compares two WebSocket connections/],
    ['  ws.on("message", () => {\n    try {\n      return;\n    } finally {\n      console.log(1);\n    }\n  });', /try\/finally of a WebSocket listener/],
    ['  console.log(WebSocket.OPENED);', /WebSocket.OPENED is not supported yet/],
  ])("connection handler %#", (handler, message) => {
    expect(() => wsApp(handler)).toThrow(message);
  });

  it.each([
    ['{ server, port: 1 }', /WebSocketServer option `port` is not supported yet/],
    ['{ path: "/chat" }', /attach it to the Express server/],
    ['{ server, path: "chat" }', /a WebSocket path starts with \//],
  ])("server options %s", (options, message) => {
    expect(() => wsApp("", options)).toThrow(message);
  });

  it.each([
    [head + 'app.listen(3000);\nconst wss = new WebSocketServer({ noServer: true });\n', /attach the WebSocketServer to the server that app.listen returns/],
    [head + 'const server = app.listen(3000);\nconsole.log(1);\n', /after app.listen, create the WebSocket server/],
    [head + 'const server = app.listen(3000);\nconst wss = new WebSocketServer({ server });\n', /handle the connections: wss.on\("connection"/],
    [head + 'const server = app.listen(3000);\nconst wss = new WebSocketServer({ server });\nwss.on("connection", async (ws) => {});\n', /async callbacks are not supported yet/],
    [head + 'const server = app.listen(3000);\nconst wss = new WebSocketServer({ server });\nwss.on("connection", (ws, req) => {});\n', /the upgrade request of a connection is not supported yet/],
    [head + 'const server = app.listen(3000);\nconst wss = new WebSocketServer({ server });\nwss.on("connection", (ws) => {});\nconsole.log(1);\n', /wss.on\("connection", \.\.\.\) must be the last statement/],
    ['import { WebSocketServer } from "ws";\nconsole.log(1);\n', /a WebSocketServer is attached to an Express server/],
    ['import express from "express";\nimport { createWebSocketStream } from "ws";\nconst app = express();\napp.listen(3000);\n', /createWebSocketStream is not supported yet/],
  ])("program %#", (source, message) => {
    expect(() => compileProject(source)).toThrow(message);
  });
});

// ---------- Node.js and native ----------

interface Client {
  ws: WebSocket;
  got: string[];
  opened: Promise<void>;
  closed: Promise<void>;
  /** Resolves once `n` events (messages or the close) were received. */
  count(n: number): Promise<void>;
}

function client(port: number, path = "/chat"): Client {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  ws.binaryType = "arraybuffer";
  const got: string[] = [];
  const waiters: (() => void)[] = [];
  const notify = () => waiters.splice(0).forEach(w => w());
  ws.onmessage = e => {
    got.push(typeof e.data === "string" ? e.data : "bin " + [...new Uint8Array(e.data as ArrayBuffer)].join(","));
    notify();
  };
  const closed = new Promise<void>(resolve => {
    ws.onclose = e => {
      got.push(`closed ${e.code} [${e.reason}]`);
      notify();
      resolve();
    };
  });
  const opened = new Promise<void>((resolve, reject) => {
    ws.onopen = () => resolve();
    ws.onerror = () => reject(new Error("WebSocket error"));
  });
  const count = (n: number) => new Promise<void>(resolve => {
    const check = () => { if (got.length >= n) resolve(); else waiters.push(check); };
    check();
  });
  return { ws, got, opened, closed, count };
}

const key = "dGhlIHNhbXBsZSBub25jZQ==";
const upgrade = (path: string, extra = "") =>
  `GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n${extra}\r\n`;

/** Writes a request, then `after` once the reply ends with `until`; resolves when the server closes or `done` says so. */
function raw(port: number, request: string, options: { after?: Buffer; done?: (data: Buffer) => boolean } = {}): Promise<Buffer> {
  return new Promise(resolve => {
    const socket = connect(port, "127.0.0.1");
    let data = Buffer.alloc(0);
    let sent = false;
    const finish = () => { socket.destroy(); resolve(data); };
    socket.on("data", chunk => {
      data = Buffer.concat([data, chunk]);
      const end = data.indexOf("\r\n\r\n");
      if (options.after && !sent && end >= 0) {
        sent = true;
        socket.write(options.after);
      }
      if (options.done?.(data)) finish();
    });
    socket.on("close", () => resolve(data));
    socket.on("error", () => {});
    socket.write(request);
  });
}

/** A masked client frame. */
function frame(opcode: number, payload: number[], mask = true): Buffer {
  const key = [1, 2, 3, 4];
  const body = mask ? payload.map((b, i) => b ^ key[i % 4]!) : payload;
  return Buffer.from([0x80 | opcode, (mask ? 0x80 : 0) | payload.length, ...(mask ? key : []), ...body]);
}

/** Handshake bytes then frames: the parts compared across servers (Date, ETag and header case aside). */
function show(reply: Buffer): string {
  const text = reply.toString("latin1");
  const end = text.indexOf("\r\n\r\n");
  if (end < 0) return [...reply].join(",");
  const [status, ...lines] = text.slice(0, end).split("\r\n");
  const headers = lines.map(line => {
    const at = line.indexOf(":");
    const name = line.slice(0, at).toLowerCase();
    const value = line.slice(at + 1).trim();
    return `${name}: ${name === "connection" || name === "upgrade" ? value.toLowerCase() : value}`;
  }).filter(h => !/^(date|etag|keep-alive):/.test(h)).sort();
  return [status, ...headers, "", JSON.stringify(text.slice(end + 4))].join("\n");
}

describe.skipIf(!hasRustc())("WebSockets: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-ws-"));
  const exe = (name: string) => join(dir, process.platform === "win32" ? name + ".exe" : name);
  const servers: ChildProcess[] = [];
  const logs = new Map<ChildProcess, { out: string; err: string }>();
  const ports: Record<string, { node: number; native: number }> = {};
  const children: Record<string, { node: ChildProcess; native: ChildProcess }> = {};

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  /** Resolves once the server printed `text`. */
  function printed(child: ChildProcess, text: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const check = () => {
        if (logs.get(child)!.out.includes(text)) {
          child.stdout!.off("data", check);
          resolve();
        }
      };
      child.stdout!.on("data", check);
      child.once("exit", code => reject(new Error(`server exited with ${code} before printing ${text}`)));
      check();
    });
  }

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    logs.set(child, { out: "", err: "" });
    child.stdout!.on("data", chunk => { logs.get(child)!.out += chunk; });
    child.stderr!.on("data", chunk => { logs.get(child)!.err += chunk; });
    return printed(child, "listening").then(() => child);
  }

  async function launch(name: string, source: string): Promise<void> {
    const native = await freePort();
    const node = await freePort();
    ports[name] = { node, native };
    writeFileSync(join(dir, `${name}-native.ts`), source.replace("app.listen(3000", `app.listen(${native}`));
    writeFileSync(join(dir, `${name}-node.ts`), source.replace("app.listen(3000", `app.listen(${node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, `${name}-native.ts`), "--dev", "-o", exe(name)]);
    expect(build.stderr).not.toMatch(/warning/);
    const [nativeChild, nodeChild] = await Promise.all([
      start(exe(name), [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, "run.mjs"), pathToFileURL(join(dir, `${name}-node.ts`)).href],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
    children[name] = { node: nodeChild!, native: nativeChild! };
  }

  beforeAll(async () => {
    writeFileSync(join(dir, "run.mjs"), "await import(process.argv[2]);\n");
    await Promise.all([launch("chat", readFileSync("examples/http/chat.ts", "utf8")), launch("rooms", rooms), launch("unhandled", unhandled)]);
  }, 600000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  /** The chat scenario: what the clients receive, the handshake replies and the server's output. */
  async function chat(port: number, server: ChildProcess): Promise<string[]> {
    const log: string[] = [];
    const a = client(port);
    await a.opened;
    await a.count(1);
    const b = client(port);
    await b.opened;
    await b.count(1);
    a.ws.send("hi");
    await Promise.all([a.count(2), b.count(2)]);
    b.ws.send("hello");
    await Promise.all([a.count(3), b.count(3)]);
    a.ws.send(new Uint8Array([1, 2, 255]));
    await a.count(4);
    a.ws.send("bye");
    await a.closed;
    await printed(server, "close 1 ");
    b.ws.close(4001, "done");
    await b.closed;
    await printed(server, "close 2 ");
    const c = client(port);
    await c.opened;
    await c.count(1);
    c.ws.close();
    await c.closed;
    await printed(server, "close 3 ");
    log.push("a: " + a.got.join(" / "), "b: " + b.got.join(" / "), "c: " + c.got.join(" / "));
    // A connection that ends without close frame (1006).
    await raw(port, upgrade("/chat"), { done: data => data.includes("welcome") });
    await printed(server, "close 4 ");
    // Frames ws refuses: a close frame with 1007 or 1002, an error, then close 1006.
    const closeFrame = (data: Buffer) => data.includes(Buffer.from([0x88, 0x02]));
    log.push("invalid UTF-8: " + show(await raw(port, upgrade("/chat"), { after: frame(1, [0x68, 0xff, 0x69]), done: closeFrame })));
    await printed(server, "close 5 ");
    log.push("unmasked: " + show(await raw(port, upgrade("/chat"), { after: frame(1, [0x68, 0x69], false), done: closeFrame })));
    await printed(server, "close 6 ");
    log.push("protocol: " + show(await raw(port, upgrade("/chat", "Sec-WebSocket-Protocol: chat, superchat\r\n"), { done: data => data.includes("welcome") })));
    await printed(server, "close 7 ");
    for (const request of [
      upgrade("/other"),
      upgrade("/chat?room=1").replace("Sec-WebSocket-Version: 13", "Sec-WebSocket-Version: 12"),
      upgrade("/chat").replace(key, "short"),
      upgrade("/chat").replace("Upgrade: websocket", "Upgrade: h2c"),
      upgrade("/chat").replace("GET", "POST"),
      upgrade("/chat", "Sec-WebSocket-Protocol: chat, chat\r\n"),
      "GET /chat HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
      "GET /stats HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n",
    ]) log.push(show(await raw(port, request)));
    log.push(logs.get(server)!.out);
    return log;
  }

  it("chat server: the same messages, close codes, errors and handshakes as Node.js", async () => {
    const { node, native } = ports.chat!;
    const [expected, actual] = await Promise.all([chat(node, children.chat!.node), chat(native, children.chat!.native)]);
    expect(actual).toEqual(expected);
    // Checks the scenario itself.
    expect(expected[0]).toBe("a: welcome 1, 1 online / sent 1 / 2: hello / bin 1,2,255 / closed 4000 [see you]");
    expect(expected[2]).toBe("c: welcome 3, 1 online / closed 1005 []");
    expect(expected.at(-1)).toContain("close 1 4000 [] after 3, 1 online\nclose 2 4001 [done] after 1, 0 online\n");
    expect(expected.at(-1)).toContain("error 5: Invalid WebSocket frame: invalid UTF-8 sequence\nclose 5 1006 [] after 0, 0 online\n");
    expect(expected.at(-1)).toContain("error 6: Invalid WebSocket frame: MASK must be set\n");
  }, 60000);

  async function roomsScenario(port: number, server: ChildProcess): Promise<string[]> {
    const a = client(port, "/any/path");
    await a.opened;
    await a.count(1);
    const b = client(port, "/");
    await b.opened;
    await b.count(1);
    a.ws.send("one two");
    await Promise.all([a.count(2), b.count(3)]);
    a.ws.send("raw");
    await a.count(3);
    b.ws.send(new Uint8Array([0x78, 0x20, 0x71, 0x75, 0x69, 0x74]));
    await b.closed;
    await printed(server, "guest2 left");
    const online = await (await fetch(`http://127.0.0.1:${port}/online`)).text();
    a.ws.close(1000);
    await a.closed;
    await printed(server, "guest1 left");
    return ["a: " + a.got.join(" / "), "b: " + b.got.join(" / "), online, logs.get(server)!.out];
  }

  it("rooms server: shared connections, any path, Buffer sends and ws.close()", async () => {
    const { node, native } = ports.rooms!;
    const [expected, actual] = await Promise.all([roomsScenario(node, children.rooms!.node), roomsScenario(native, children.rooms!.native)]);
    expect(actual).toEqual(expected);
    expect(expected).toEqual([
      "a: hello guest1 / guest1: 2 words / bin 114,97,119 / closed 1000 []",
      "b: hello guest2 / guest1: 2 words / bin 103,117,101,115,116,49 / closed 1005 []",
      '{"online":1,"names":["guest1","guest2"]}',
      "listening\nguest2 left, 1 others, 1 online\nguest1 left, 1 others, 0 online\n",
    ]);
  }, 60000);

  it("ends the process on an error without listener, as Node.js", async () => {
    const { node, native } = ports.unhandled!;
    const exit = (child: ChildProcess) => new Promise<number | null>(resolve => {
      if (child.exitCode !== null) resolve(child.exitCode);
      else child.once("exit", resolve);
    });
    const bad = upgrade("/");
    await Promise.all([
      raw(node, bad, { after: frame(1, [0xff]) }),
      raw(native, bad, { after: frame(1, [0xff]) }),
    ]);
    const codes = await Promise.all([exit(children.unhandled!.node), exit(children.unhandled!.native)]);
    expect(codes).toEqual([1, 1]);
    for (const child of [children.unhandled!.node, children.unhandled!.native])
      expect(logs.get(child)!.err).toMatch(/^Error: Invalid WebSocket frame: invalid UTF-8 sequence\r?$/m);
  }, 60000);
});
