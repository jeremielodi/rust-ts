import type { CallExpr } from "../ast.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { I32, STRING, UINT8_ARRAY, UNIT, isInt, isString, ty, type Ty } from "./types.js";

const listener = ty("std::net::TcpListener");
const stream = ty("std::net::TcpStream");
const udp = ty("std::net::UdpSocket");
const address = { name: "address", ty: STRING, mode: "ref" as const };
const bytes = { name: "bytes", ty: UINT8_ARRAY, mode: "ref" as const };
const count = { name: "count", ty: I32 };

export function socketFactory(name: string): FnSig | undefined {
  const ret = name === "tcpListen" ? listener : name === "tcpConnect" ? stream : name === "udpBind" ? udp : undefined;
  if (ret) return { params: [address], ret };
}

export function socketMethod(t: Ty, name: string, pos: number): FnSig | undefined {
  if (!t.name.startsWith("std::net::")) return;
  if (name === "localAddress") return { params: [], ret: STRING };
  if (t.name === listener.name && name === "accept") return { params: [], ret: stream };
  if (t.name !== listener.name && name === "setReadTimeout") return { params: [count], ret: UNIT };
  if (t.name === stream.name) {
    if (name === "writeAll") return { params: [bytes], ret: UNIT };
    if (name === "readExact") return { params: [count], ret: UINT8_ARRAY };
    if (name === "peerAddress") return { params: [], ret: STRING };
  }
  if (t.name === udp.name) {
    if (name === "sendTo") return { params: [bytes, address], ret: ty("usize") };
    if (name === "receive") return { params: [], ret: UINT8_ARRAY };
    if (name === "receiveFrom") return { params: [], ret: ty("Tuple", UINT8_ARRAY, STRING) };
  }
  fail("unsupported socket method " + name, pos);
}

export function emitSocketOp(e: CallExpr, name: string, sig: FnSig, ctx: Ctx): string {
  if (e.typeArgs || e.awaited || e.args.length !== sig.params.length) fail("invalid arguments to " + name, e.pos);
  const args = sig.params.map((p, i) => {
    const a = e.args[i]!;
    const t = inferType(a, ctx);
    if (p.ty === STRING ? !isString(t) : p.ty === UINT8_ARRAY ? !t.typedBytes : !isInt(t))
      fail("invalid " + p.name + " for " + name, a.pos);
    if (p.ty === I32 && a.kind === "UnaryExpr" && a.op === "-") fail("negative " + name + " argument", a.pos);
    if (name === "setReadTimeout" && a.kind === "Literal" && Number(a.value) === 0)
      fail("setReadTimeout requires a positive duration", a.pos);
    return emitExpr(a, ctx);
  });
  const obj = e.callee.kind === "MemberExpr" ? "(" + emitExpr(e.callee.object, ctx) + ")" : "";
  const [a, b] = args;
  const expect = '.expect("' + name + ' failed")';
  switch (name) {
    case "tcpListen": case "tcpConnect": case "udpBind":
      return sig.ret.name + (name === "tcpConnect" ? "::connect" : "::bind") + "(&(" + a + "))" + expect;
    case "localAddress": return obj + ".local_addr()" + expect + ".to_string()";
    case "peerAddress": return obj + ".peer_addr()" + expect + ".to_string()";
    case "accept": return obj + ".accept()" + expect + ".0";
    case "setReadTimeout":
      return `${obj}.set_read_timeout(Some(std::time::Duration::from_millis(<u64 as std::convert::TryFrom<_>>::try_from(${a}).expect("invalid timeout"))))${expect}`;
    case "writeAll": return `std::io::Write::write_all(&mut (&${obj} as &std::net::TcpStream), &(${a}))${expect}`;
    case "readExact":
      ctx.uses.add(readExact);
      return `rust_ts_read_exact(&${obj}, <usize as std::convert::TryFrom<_>>::try_from(${a}).expect("invalid byte count"))`;
    case "sendTo": return `${obj}.send_to(&(${a}), &(${b}))${expect}`;
    case "receive": case "receiveFrom":
      ctx.uses.add(receive);
      return `rust_ts_udp_receive(&${obj})` + (name === "receive" ? ".0" : "");
  }
  fail("unsupported socket operation", e.pos);
}

const readExact = `
fn rust_ts_read_exact(mut stream: &std::net::TcpStream, count: usize) -> Vec<u8> {
    let mut bytes = vec![0; count];
    std::io::Read::read_exact(&mut stream, &mut bytes).expect("readExact failed");
    bytes
}`;
const receive = `
fn rust_ts_udp_receive(socket: &std::net::UdpSocket) -> (Vec<u8>, String) {
    let mut bytes = vec![0; 65535];
    let (len, sender) = socket.recv_from(&mut bytes).expect("receive failed");
    bytes.truncate(len);
    (bytes, sender.to_string())
}`;

export function libcSig(e: CallExpr, ctx: Ctx): FnSig | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr" || c.object.kind !== "Identifier" || c.object.name !== "libc" || !ctx.unbound("libc")) return;
  if (c.property === "getpid") return { params: [], ret: I32 };
  if (c.property === "isatty") return { params: [count], ret: I32 };
  fail("unsupported libc function " + c.property, e.pos);
}

export function emitLibc(e: CallExpr, sig: FnSig, ctx: Ctx): string {
  if (!ctx.unsafeBlock) fail("libc calls require an explicit unsafe block", e.pos);
  if (e.typeArgs || e.awaited || e.args.length !== sig.params.length) fail("invalid libc arguments", e.pos);
  ctx.features.add("libc");
  const fd = e.args[0];
  if (!fd) return "libc::getpid()";
  if (fd.kind !== "Literal" || fd.litKind !== "number" || ![0, 1, 2].includes(Number(fd.value)))
    fail("isatty expects a standard descriptor (0, 1 or 2)", fd.pos);
  return "libc::isatty(" + Number(fd.value) + ")";
}
