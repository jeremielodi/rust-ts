import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { io, type Socket } from "socket.io-client";
import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { hasRustc } from "./helpers.js";

const source = readFileSync("examples/http/socket.ts", "utf8");
const cluster = readFileSync("examples/http/socketCluster.ts", "utf8");
const run = promisify(execFile);

it("attaches the Socket.IO layer to Express and decodes event payloads", () => {
  const p = compileProject(source);
  expect(p.features.has("socketio")).toBe(true);
  expect(p.features.has("socketPg")).toBe(false);
  expect(p.features.has("ws")).toBe(false);
  expect(p.rust).toContain("sio_connect.with(sio_gate)");
  expect(p.rust).toContain("socketioxide::extract::Data<Post>");
  expect(p.rust).toContain("#[derive(serde::Deserialize)]");
  expect(p.rust).toContain("let app = app.layer(sio_layer)");
});

it("accepts an aliased adapter factory and checks its pool and options", () => {
  const aliased = cluster.replace("{ createAdapter }", "{ createAdapter as adapter }").replace("createAdapter(pool)", "adapter(pool)");
  expect(compileProject(aliased).features.has("socketPg")).toBe(true);
  expect(() => compileProject(cluster.replace("createAdapter(pool)", "createAdapter(pool, {})"))).toThrow(/io.adapter/);
  expect(() => compileProject(cluster.replace("createAdapter(pool)", "createAdapter(missing)"))).toThrow(/pg.Pool/);
});

it.each([
  ["new Server(server)", "new Server(server, {})", /new Server/],
  ['socket.on("join"', "socket.on(event", /event name/],
  ['socket.on("leave"', 'socket.on("join"', /one listener/],
  ["next(new Error", "next(new Other", /reject the connection/],
  ["socket.join(room)", "socket.join()", /room name/],
  ["socket.emit(\"reply\", text)", "socket.emit(\"reply\", text, text)", /emit/],
])("diagnoses %s", (from, to, message) => {
  expect(() => compileProject(source.replace(from, to))).toThrow(message);
});

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  server.close();
  await once(server, "close");
  return port;
}

function event(socket: Socket, name: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out waiting for " + name)), 6000);
    socket.once(name, value => { clearTimeout(timer); resolve(value); });
  });
}

async function exercise(command: string, args: string[], port: number) {
  const token = randomUUID();
  const child = spawn(command, args, { env: { ...process.env, CHAT_TOKEN: token, NODE_PATH: join(process.cwd(), "node_modules") } });
  const url = "http://127.0.0.1:" + port;
  const clients: Socket[] = [];
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const client = (key?: string) => {
    const s = io(url, { auth: key ? { token: key } : {}, transports: ["websocket"], autoConnect: false, reconnection: false, forceNew: true });
    clients.push(s);
    return s;
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("server startup timeout: " + errors)), 10000);
      child.stdout.on("data", chunk => {
        if (String(chunk).includes("listening")) { clearTimeout(timer); resolve(); }
      });
      child.once("exit", () => { clearTimeout(timer); reject(new Error(errors)); });
    });
    const health = await (await fetch(url + "/health")).text();
    for (const key of [undefined, "wrong"]) {
      const s = client(key);
      const rejected = event(s, "connect_error");
      s.connect();
      expect(await rejected).toMatchObject({ message: "unauthorized" });
      expect(s.connected).toBe(false);
    }
    const a = client(token), b = client(token), c = client(token);
    await Promise.all([a,b,c].map(async socket => {
      const welcome = event(socket, "welcome");
      socket.connect();
      expect(await welcome).toBe(socket.id);
      expect(socket.io.engine.transport.name).toBe("websocket");
    }));
    const received = [a,b,c].map(s => {
      const texts: string[] = [];
      s.on("message", msg => texts.push(msg.from === a.id ? msg.text : "wrong sender"));
      return texts;
    });
    async function send(s: Socket, kind: string, value: string, reply: string) {
      const result = event(s, reply);
      s.emit(kind, value);
      expect(await result).toBe(value);
    }
    await Promise.all([send(a,"join","red","joined"), send(b,"join","red","joined"), send(c,"join","blue","joined")]);
    const notices = Promise.all([a,b,c].map(s => event(s, "notice")));
    a.emit("notice", "everyone");
    expect(await notices).toEqual(["everyone", "everyone", "everyone"]);
    const typing: unknown[] = [];
    for (const s of [a,b,c]) s.on("typing", value => typing.push([s.id, value]));
    const peer = event(b, "typing");
    a.emit("typing", "red");
    expect(await peer).toBe(a.id);
    const first = Promise.all([event(a,"message"), event(b,"message")]);
    a.emit("post", { room: "red", text: "hello" });
    await first;
    await send(b,"leave","red","left");
    const second = event(a,"message");
    a.emit("post", { room: "red", text: "again" });
    await second;
    await Promise.all([a,b,c].map(s => send(s,"echo","ok","reply")));
    expect(typing).toEqual([[b.id, a.id]]);
    return { health, received };
  } finally {
    for (const socket of clients) socket.disconnect();
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
  }
}

it.skipIf(!hasRustc())("matches Socket.IO 4 over WebSocket for auth, private events and rooms", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-socketio-"));
  try {
    const port = await freePort();
    const file = join(dir, "chat.ts");
    const binary = join(dir, process.platform === "win32" ? "chat.exe" : "chat");
    writeFileSync(file, source.replace("app.listen(3000", "app.listen(" + port));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", binary], { maxBuffer: 1 << 24 });
    expect(build.stderr).not.toMatch(/warning/);
    const node = await exercise(process.execPath, ["--import", "tsx", file], port);
    expect(node).toEqual({ health: "ready", received: [["hello","again"],["hello"],[]] });
    expect(await exercise(binary, [], port)).toEqual(node);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}, 900000);
