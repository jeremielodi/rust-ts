import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { writeCargoProject } from "../src/cargo.js";
import { compileProject } from "../src/compiler.js";
import { compileAndRun, compileError, hasRustc } from "./helpers.js";

const native = it.skipIf(!hasRustc());
const sockets = readFileSync("examples/nativeSockets.ts", "utf8");
const os = readFileSync("examples/libc.ts", "utf8");

native("exchanges bytes over blocking TCP and UDP without a runtime", () => {
  expect(compileProject(sockets).features.size).toBe(0);
  expect(compileAndRun(sockets)).toMatchObject({ code: 0, warnings: "", stdout: "3 0 128 255\n3 0 128 255\n" });
});

native("supports borrowed streams and empty UDP datagrams", () => {
  const src = `
    function send(s: TcpStream): void { s.writeAll(new Uint8Array([42])); }
    using l = tcpListen("127.0.0.1:0");
    using a = tcpConnect(l.localAddress());
    using b = l.accept();
    b.setReadTimeout(2000);
    send(a);
    const data = b.readExact(1);
    console.log(data[0], b.peerAddress() === a.localAddress());
    using u = udpBind("127.0.0.1:0");
    u.setReadTimeout(2000);
    u.sendTo(new Uint8Array(0), u.localAddress());
    const empty = u.receive();
    console.log(empty.byteLength);
  `;
  expect(compileAndRun(src)).toMatchObject({ code: 0, warnings: "", stdout: "42 true\n0\n" });
});

native("replies to the source address of a UDP datagram", () => {
  const src = `
    using a = udpBind("127.0.0.1:0");
    using b = udpBind("127.0.0.1:0");
    a.setReadTimeout(2000);
    b.setReadTimeout(2000);
    a.sendTo(new Uint8Array([99]), b.localAddress());
    const [data, from] = b.receiveFrom();
    b.sendTo(data, from);
    const reply = a.receive();
    console.log(reply[0]);
  `;
  expect(compileAndRun(src)).toMatchObject({ code: 0, warnings: "", stdout: "99\n" });
});

native("reports a read timeout on an idle UDP socket", () => {
  const r = compileAndRun('using s = udpBind("127.0.0.1:0"); s.setReadTimeout(20); const packet = s.receive(); console.log(packet.byteLength);');
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("receive failed");
});

it.each([
  ['using s = udpBind(42);', /address/],
  ['using s = udpBind("127.0.0.1:0"); s.setReadTimeout(0);', /positive/],
  ['using s = tcpListen("127.0.0.1:0"); s.receive();', /socket method/],
  ['using s = udpBind("127.0.0.1:0"); s.sendTo("x", "x");', /bytes/],
  ['using s = udpBind("127.0.0.1:0"); drop(s); s.receive();', /after drop/],
  ['using s = tcpConnect("127.0.0.1:1"); s.readExact(-1);', /negative/],
  ["libc.getpid();", /unsafe/],
  [os.replace("isatty(1)", "isatty(4)"), /standard descriptor/],
  [os.replace("getpid()", "getpid(1)"), /arguments/],
] as const)("refuses %s", (code, message) => expect(compileError(code).message).toMatch(message));

native("checks the PID and redirected stdout through libc", () => {
  const cwd = mkdtempSync(join(tmpdir(), "rust-ts-libc-"));
  try {
    const p = compileProject(os);
    writeCargoProject(cwd, p.rust, p.features, p.runtime);
    const env = { ...process.env, CARGO_TARGET_DIR: join(cwd, "target"), RUSTFLAGS: "-Dwarnings" };
    execFileSync("cargo", ["build", "--quiet"], { cwd, env, timeout: 90000 });
    const exe = join(cwd, "target", "debug", process.platform === "win32" ? "rust_ts_app.exe" : "rust_ts_app");
    const r = spawnSync(exe, [], { cwd, encoding: "utf8" });
    expect(r.stdout.trim()).toBe(r.pid + " 0");
    if (process.env.RUST_TS_MIRI === "1")
      execFileSync("cargo", ["+nightly", "miri", "run", "--target", "x86_64-unknown-linux-gnu"], { cwd, timeout: 90000 });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 160000);
