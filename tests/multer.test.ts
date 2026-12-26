// multer 2 with memoryStorage (src/codegen/expressMulter.ts): the options read by the
// compiler, compared with what multer itself accepts and refuses, the uses it refuses, the
// generated code, then examples/http/uploads.ts and routes of tight limits compared with
// Express and multer under Node.js: the files, the text fields, the limits, the charsets
// and the errors of malformed forms.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import multer from "multer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const header = 'import express from "express";\nimport multer from "multer";\n\nconst app = express();\n';
const compileApp = (body: string) => compileProject(header + body + "\napp.listen(3000);\n");
const route = (middleware: string, handler = "res.json({});") => `app.post("/", ${middleware}, (req, res) => {\n  ${handler}\n});`;

function errorOf(compile: () => unknown): CompileError {
  try {
    compile();
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

/** Writes the files in a temporary folder, then compiles its main.ts. */
function compileFiles(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "rust-ts multer "));
  try {
    for (const [name, source] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, source);
    }
    const entry = join(root, "main.ts");
    return compileProject(readFileSync(entry, "utf8"), entry);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The builder of `multer(options)`: `ExpressMulter::new().file_size(10)`. */
function builder(options: string): string {
  const rust = compileApp(`const upload = multer(${options});\n${route('upload.single("file")')}`).rust;
  const start = rust.indexOf("static UPLOAD: ExpressMulter = ");
  return rust.slice(start + "static UPLOAD: ExpressMulter = ".length, rust.indexOf(";\n", start)).replace(/\n\s*/g, "");
}

describe("multer: the options", () => {
  it("validates the limits as multer does", () => {
    for (const value of ["0", "10", "1024 * 1024", "Infinity", "-1", "1.5", "1152921504606846976"]) {
      const limits = { fileSize: Function(`return ${value}`)() as number };
      let thrown: string | undefined;
      try {
        multer({ limits });
      } catch (error) {
        thrown = (error as Error).message;
      }
      const compile = () => builder(`{ limits: { fileSize: ${value} } }`);
      if (thrown === undefined) expect(compile, value).not.toThrow();
      else expect(errorOf(compile).message, value).toBe(thrown);
    }
  });

  it("gives the runtime each limit, with no call for Infinity", () => {
    expect(builder("")).toBe("ExpressMulter::new()");
    expect(builder("{ storage: multer.memoryStorage() }")).toBe("ExpressMulter::new()");
    expect(builder("{ limits: { fieldNameSize: 1, fieldSize: 2, fields: 3, fileSize: 4, files: 5, parts: 6, headerPairs: 7, fieldNestingDepth: 8, fieldArrayIndexLimit: 9 } }"))
      .toBe("ExpressMulter::new().field_name_size(1).field_size(2).max_fields(3).file_size(4).max_files(5).max_parts(6).field_nesting_depth(8).field_array_index_limit(9)");
    expect(builder("{ limits: { fileSize: Infinity, files: Infinity } }")).toBe("ExpressMulter::new()");
    // busboy limits the field values to 1 MB unless told otherwise.
    expect(builder("{ limits: { fieldSize: Infinity } }")).toBe("ExpressMulter::new().field_size(u64::MAX)");
    expect(builder("{ limits: { fileSize: 1152921504606846976 } }")).toBe("ExpressMulter::new().file_size(1152921504606846976)");
    expect(builder("{ limits: { fileSize: 1180591620717411303424 } }")).toBe("ExpressMulter::new().file_size(u64::MAX)");
  });

  it("reads preservePath and defParamCharset", () => {
    expect(builder("{ preservePath: true }")).toBe("ExpressMulter::new().preserve_path()");
    expect(builder("{ preservePath: false }")).toBe("ExpressMulter::new()");
    expect(builder('{ defParamCharset: "UTF-8" }')).toBe("ExpressMulter::new().def_param_charset(ExpressCharset::Utf8)");
    expect(builder('{ defParamCharset: "ucs2" }')).toBe("ExpressMulter::new().def_param_charset(ExpressCharset::Utf16le)");
    // multer reads "" as latin1, its default.
    expect(builder('{ defParamCharset: "latin1" }')).toBe("ExpressMulter::new()");
    expect(builder('{ defParamCharset: "" }')).toBe("ExpressMulter::new()");
    expect(errorOf(() => builder('{ defParamCharset: "koi8-r" }')).message).toBe("the charset koi8-r is not supported yet");
  });

  it("refuses the storages and the options it does not support yet", () => {
    expect(errorOf(() => builder('{ dest: "uploads/" }')).message).toBe("the option dest of multer is not supported yet");
    expect(errorOf(() => builder("{ fileFilter: acceptAll }")).message).toBe("the option fileFilter of multer is not supported yet");
    expect(errorOf(() => builder('{ storage: multer.diskStorage({ destination: "uploads/" }) }')).message).toBe("diskStorage is not supported yet");
    expect(errorOf(() => builder("{ limit: { fileSize: 10 } }")).message).toBe("multer has no option limit");
    expect(errorOf(() => builder("{ limits: { size: 10 } }")).message).toBe("multer has no limit size");
    expect(errorOf(() => builder('{ limits: { fileSize: "10" } }')).message).toBe("Expected limits.fileSize to be a non-negative integer or Infinity");
  });
});

describe("multer: the refused uses", () => {
  const upload = "const upload = multer({ storage: multer.memoryStorage() });\n";
  const message = (body: string) => errorOf(() => compileApp(upload + body)).message;

  it("gives the middleware to the routes", () => {
    expect(message(route("upload"))).toBe("`upload` is a multer instance: give the route one of its middleware");
    expect(message(route("multer()"))).toBe("multer() makes an instance: give the route one of its middleware");
    expect(message('app.use(upload.single("file"));\n' + route('upload.single("file")'))).toBe("give the multer middleware to the routes that receive the files");
    expect(message(route('upload.none()'))).toBe("upload.none() is not supported yet");
    expect(message(route('upload.any()'))).toBe("upload.any() is not supported yet");
    expect(message(route('upload.single("a"), upload.single("b")'))).toBe("a route reads its body once: give it one multer middleware");
    expect(message(route("upload.single(name)").replace("app.post", 'const name = "file";\napp.post'))).toBe("upload.single expects the name of a field");
    expect(message(route('upload.array("photos", -1)'))).toBe("upload.array expects a non-negative integer for maxCount");
    expect(message(route("upload.fields(fields)").replace("app.post", 'const fields = [{ name: "a" }];\napp.post'))).toBe("upload.fields expects an array of fields");
    expect(message(route('upload.fields([{ name: "a", size: 1 }])'))).toBe("a field of upload.fields has no property size");
  });

  it("declares the instance with const, and uses it only in the routes", () => {
    expect(errorOf(() => compileApp("let upload = multer();\n" + route('upload.single("file")'))).message).toBe("declare the multer instance with const");
    expect(message("console.log(upload);\n" + route('upload.single("file")'))).toBe("`upload` is a multer instance: it can only give the middleware of the routes");
  });

  it("reads req.file and req.files as the middleware sets them", () => {
    expect(message(route("(req, res, next) => next()", "res.json({ name: req.file });"))).toBe("req.file needs a multer middleware among those of the route");
    expect(message(route('upload.single("avatar")', "res.json({ count: req.files });"))).toBe("upload.single(...) sets req.file: req.files stays undefined");
    expect(message(route('upload.array("photos")', "res.json({ name: req.file });"))).toBe("upload.array(...) sets req.files: req.file stays undefined");
    expect(message(route('upload.array("photos")', "res.json({ count: req.files });"))).toBe("cast req.files to read it");
    expect(message(route('upload.array("photos")', "const files = req.files as Express.Multer.File[];\n  res.json({ count: files.length });")))
      .toBe("req.files may be missing: cast it with | undefined");
    expect(message(route('upload.fields([{ name: "a" }])', "const files = req.files as Express.Multer.File[] | undefined;\n  res.json({});")))
      .toBe("upload.fields(...) gives its files as { [fieldname: string]: Express.Multer.File[] } | undefined");
    expect(message(route('upload.fields([{ name: "a" }])', 'const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;\n  if (files === undefined) {\n    res.json({});\n    return;\n  }\n  res.json({ files: files });')))
      .toBe("read the files of a field of `files`");
    expect(message(route('upload.single("avatar")', 'req.file = undefined;\n  res.json({});'))).toBe("req.file is set by multer: read it");
  });

  it("keeps multer in the entry file, with an Express application", () => {
    expect(errorOf(() => compileProject('import multer from "multer";\n\nconst upload = multer();\n')).message)
      .toBe('multer needs an Express application: import express from "express";');
    const routes = 'import { Router } from "express";\nimport multer from "multer";\n\nconst router = Router();\nexport default router;\n';
    expect(errorOf(() => compileFiles({ "main.ts": 'import express from "express";\nimport routes from "./routes";\n\nconst app = express();\napp.use("/api", routes);\napp.listen(3000);\n', "routes.ts": routes })).message)
      .toBe("multer is not supported yet in a module: declare it in the entry file, with its routes");
    const controller = 'import { type Request, type Response } from "express";\n\nexport function saveAvatar(req: Request, res: Response) {\n  res.send("saved");\n}\n';
    expect(errorOf(() => compileFiles({ "main.ts": header + 'import { saveAvatar } from "./controller";\n\nconst upload = multer();\napp.post("/avatar", upload.single("avatar"), saveAvatar);\napp.listen(3000);\n',
      "controller.ts": controller })).message).toBe("multer is not supported yet in a route whose handler is in another module");
  });
});

describe("multer: the generated code", () => {
  const p = compileProject(readFileSync("examples/http/uploads.ts", "utf8"));

  it("makes a static of the instance, and a step of each middleware", () => {
    expect(p.rust).toContain("// Files up to 1 MB, kept in memory.\nstatic UPLOAD: ExpressMulter = ExpressMulter::new().file_size(1048576);\n");
    expect(p.rust).toContain("async fn post_avatar(incoming: ExpressIncoming, multipart: ExpressMultipart) -> ExpressResponse {\n" +
      "    let mut res = ExpressResponse::new();\n    let mut req_file: Option<ExpressFile> = None;\n    if !require_key(&incoming, &mut res) {\n        return res;\n    }\n" +
      '    if !UPLOAD.single("avatar").run(multipart, &mut req_file, &mut res).await {\n        return res;\n    }\n');
    expect(p.rust).toContain('    let mut req_files: Option<Vec<ExpressFile>> = None;\n    if !UPLOAD.array("photos", Some(5)).run(multipart, &mut req_files, &mut res).await {\n');
    expect(p.rust).toContain('    if !UPLOAD.fields(&[("resume", Some(1)), ("letters", Some(3))]).run(multipart, &mut req_files, &mut res).await {\n');
    expect(p.rust).toContain('    let letters = match files.get("letters").cloned() { Some(value) => value, None => vec![] };\n');
  });

  it("gives req.body the text fields", () => {
    expect(p.rust).toContain("async fn post_notes(mut body: ExpressBody, multipart: ExpressMultipart) -> ExpressResponse {\n");
    expect(p.rust).toContain('    if !UPLOAD.single("note").run_with_body(multipart, &mut req_file, &mut body, &mut res).await {\n');
    const express = p.runtime.find(f => f.name === "express")!.code;
    expect(express).toContain("pub struct ExpressMulter {");
    expect(express).toContain("impl serde::Serialize for ExpressFile {");
  });

  it("lowers the handlers declared as functions and the routes of routers", () => {
    const handler = 'import express, { type Request, type Response } from "express";\nimport multer from "multer";\n\nconst app = express();\nconst upload = multer();\n\n' +
      'function saveAvatar(req: Request, res: Response) {\n  const file = req.file;\n  if (file === undefined) {\n    res.status(400).send("none");\n    return;\n  }\n  res.send(file.originalname);\n}\n\n' +
      'app.post("/avatar", upload.single("avatar"), saveAvatar);\napp.listen(3000);\n';
    expect(compileProject(handler).rust).toContain("async fn save_avatar(multipart: ExpressMultipart) -> ExpressResponse {\n    let mut res = ExpressResponse::new();\n" +
      '    let mut req_file: Option<ExpressFile> = None;\n    if !UPLOAD.single("avatar").run(multipart, &mut req_file, &mut res).await {\n');
    const router = 'import express, { Router } from "express";\nimport multer from "multer";\n\nconst app = express();\nconst upload = multer();\nconst router = Router();\n\n' +
      'router.post("/photos", upload.array("photos"), (req, res) => {\n  const photos = req.files as Express.Multer.File[] | undefined;\n  res.json({ count: (photos ?? []).length });\n});\n\n' +
      'app.use("/api", router);\napp.listen(3000);\n';
    expect(compileProject(router).rust).toContain('    if !UPLOAD.array("photos", None).run(multipart, &mut req_files, &mut res).await {\n');
  });

  it("leaves the runtime of multer out of the other applications", () => {
    const plain = compileProject('import express from "express";\n\nconst app = express();\napp.get("/", (req, res) => {\n  res.json({});\n});\napp.listen(3000);\n');
    expect(plain.runtime.find(f => f.name === "express")!.code).not.toContain("ExpressMulter");
  });
});

// ---------- Node and native ----------

/** A part of a form: its headers as sent, then its data. */
interface Part {
  headers: string[];
  data?: string | Buffer;
}

const BOUNDARY = "----rust-ts-form";
const FORM = { "Content-Type": `multipart/form-data; boundary=${BOUNDARY}` };

/** A multipart/form-data body, its headers written in UTF-8 as browsers write them. */
function multipart(parts: Part[], options: { end?: boolean; preamble?: string; epilogue?: string } = {}): Buffer {
  const chunks: Buffer[] = [Buffer.from(options.preamble ?? "")];
  for (const part of parts)
    chunks.push(Buffer.from(`--${BOUNDARY}\r\n${part.headers.map(h => h + "\r\n").join("")}\r\n`), Buffer.from(part.data ?? ""), Buffer.from("\r\n"));
  if (options.end !== false) chunks.push(Buffer.from(`--${BOUNDARY}--\r\n${options.epilogue ?? ""}`));
  return Buffer.concat(chunks);
}

const field = (name: string, value: string | Buffer, ...headers: string[]): Part =>
  ({ headers: [`Content-Disposition: form-data; name="${name}"`, ...headers], data: value });
const file = (name: string, filename: string, data: string | Buffer, type = "application/octet-stream"): Part =>
  ({ headers: [`Content-Disposition: form-data; name="${name}"; filename="${filename}"`, `Content-Type: ${type}`], data });

/** The routes of tight limits added to the example: append-field's paths, the limits and the files as JSON. */
const TIGHT = `
interface Address {
  street: string;
  city: string;
}

interface Order {
  item: string;
  tags: string[];
  addr: Address;
  lines: string[];
}

// Tight limits, the paths of the file names kept and their names read as UTF-8.
const tight = multer({
  limits: { fieldNameSize: 12, fieldSize: 16, fields: 8, fileSize: 8, files: 2, parts: 11, fieldNestingDepth: 1, fieldArrayIndexLimit: 3 },
  preservePath: true,
  defParamCharset: "utf8",
});

app.post("/orders", tight.array("files"), (req, res) => {
  const order: Order = req.body;
  const files = req.files as Express.Multer.File[] | undefined;
  let names: string[] = [];
  for (const file of files ?? []) names.push(file.fieldname + "|" + file.originalname + "|" + file.encoding + "|" + file.mimetype + "|" + file.buffer.toString("hex"));
  res.json({ item: order.item, tags: order.tags, street: order.addr.street, city: order.addr.city, lines: order.lines, names });
});

app.post("/echo", multer().fields([{ name: "a" }, { name: "b", maxCount: 2 }]), (req, res) => {
  const files = req.files as { [fieldname: string]: Express.Multer.File[] } | undefined;
  if (files === undefined) {
    res.json({ multipart: false });
    return;
  }
  res.json({ a: files["a"] ?? [], b: files.b ?? [] });
});

`;

describe.skipIf(!hasRustc())("multer: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-uploads-"));
  const exe = join(dir, process.platform === "win32" ? "uploads.exe" : "uploads");
  const servers: ChildProcess[] = [];
  const logs = { node: "", native: "" };
  const ports = { node: 0, native: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  function start(name: "node" | "native", command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let out = "";
    child.stderr!.on("data", chunk => { logs[name] += chunk; });
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        out += chunk;
        if (out.includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${out}`)));
    });
  }

  type Reply = { status: number; headers: Record<string, string>; body: string; error?: string };

  /** A request, its body sent whole or in pieces, and its reply without the per-connection headers. */
  function request(name: "node" | "native", path: string, headers: Record<string, string>, body?: Buffer, piece?: number) {
    const port = ports[name];
    return new Promise<Reply>((resolve, reject) => {
      const sent = { ...headers, ...(body && !piece && { "Content-Length": String(body.length) }) };
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path, headers: sent, agent: false }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => {
          // Express also gives res.json and res.send replies an ETag of their body: not supported yet.
          const etag = /^W\/"[0-9a-f]+-[A-Za-z0-9+/]{27}"$/;
          const kept = Object.entries(res.headers).filter(([k, v]) => !["date", "connection", "keep-alive"].includes(k) && !(k === "etag" && etag.test(String(v))));
          resolve({ status: res.statusCode!, headers: Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1))) as Record<string, string>,
            body: Buffer.concat(chunks).toString("latin1") });
        });
      });
      req.on("error", reject);
      if (body && piece) {
        // Pieces a few bytes long, in separate writes: the boundaries fall anywhere.
        void (async () => {
          for (let i = 0; i < body.length; i += piece) {
            req.write(body.subarray(i, i + piece));
            if (i % (piece * 64) === 0) await sleep(1);
          }
          req.end();
        })();
      } else {
        req.end(body);
      }
    });
  }

  /** The reply of each server, and the first line of what it printed for an error. */
  async function both(path: string, headers: Record<string, string>, body?: Buffer, piece?: number) {
    const before = { node: logs.node.length, native: logs.native.length };
    const [native, node] = await Promise.all([request("native", path, headers, body, piece), request("node", path, headers, body, piece)]);
    if (native.status === 500 || node.status === 500) {
      // Express prints the error after its page, on the next turn of its event loop.
      for (let i = 0; i < 100 && (logs.node.length === before.node || logs.native.length === before.native); i++) await sleep(20);
      native.error = logs.native.slice(before.native).split("\n")[0]!.trim();
      node.error = logs.node.slice(before.node).split("\n")[0]!.trim();
    }
    return { native, node };
  }

  async function compare(cases: [string, string, Record<string, string>, Buffer?, number?][]) {
    for (const [what, path, headers, body, piece] of cases) {
      const { native, node } = await both(path, headers, body, piece);
      expect(native, `${what}: POST ${path}`).toEqual(node);
    }
  }

  beforeAll(async () => {
    const source = readFileSync("examples/http/uploads.ts", "utf8").replace('app.listen(3000, () => console.log("Server on :3000"));',
      TIGHT + 'app.listen(3000, () => console.log("Server on :3000"));');
    expect(source).toContain('app.post("/orders"');
    ports.native = await freePort();
    ports.node = await freePort();
    writeFileSync(join(dir, "uploads-native.ts"), source.replace("app.listen(3000", `app.listen(${ports.native}`));
    writeFileSync(join(dir, "uploads-node.ts"), source.replace("app.listen(3000", `app.listen(${ports.node}`));
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "uploads-native.ts"), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start("native", exe, [], {}),
      start("node", process.execPath, ["--import", "tsx", join(dir, "uploads-node.ts")],
        { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }, 600000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const key = { "X-Upload-Key": "secret" };
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

  it("keeps the file of upload.single, after the middleware before it", async () => {
    await compare([
      ["a file", "/avatar", { ...key, ...FORM }, multipart([field("title", "Me"), file("avatar", "me.png", png, "image/png")])],
      ["no key", "/avatar", FORM, multipart([file("avatar", "me.png", png, "image/png")])],
      ["no file", "/avatar", { ...key, ...FORM }, multipart([field("title", "Me")])],
      ["no file chosen", "/avatar", { ...key, ...FORM },
        multipart([{ headers: ['Content-Disposition: form-data; name="avatar"; filename=""', "Content-Type: application/octet-stream"] }])],
      ["JSON", "/avatar", { ...key, "Content-Type": "application/json" }, Buffer.from('{"avatar":"me.png"}')],
      ["no body", "/avatar", key],
      ["a media type multer does not read", "/avatar", { ...key, "Content-Type": "multipart/form-data; boundary" }, multipart([file("avatar", "me.png", png)])],
      ["1 MB", "/avatar", { ...key, ...FORM }, multipart([file("avatar", "big.bin", Buffer.alloc(1024 * 1024, 7))])],
      ["a part without disposition, a preamble and an epilogue", "/avatar", { ...key, ...FORM },
        multipart([{ headers: ["Content-Type: text/plain"], data: "skipped" }, file("avatar", "me.png", png, "image/png")],
          { preamble: "This is the preamble.\r\n", epilogue: "This is the epilogue." })],
      ["a folded header", "/avatar", { ...key, ...FORM },
        multipart([{ headers: ["Content-Disposition: form-data;", ' name="avatar"; filename="folded.png"', "content-type: IMAGE/PNG; q=1"], data: png }])],
      ["the body in pieces", "/avatar", { ...key, ...FORM }, multipart([field("title", "Me"), file("avatar", "pieces.png", Buffer.alloc(3000, 1), "image/png")]), 7],
    ]);
  });

  it("names the files as multer does", async () => {
    const named = (disposition: string) => multipart([{ headers: [`Content-Disposition: form-data; name="avatar"; ${disposition}`], data: png }]);
    await compare([
      ["a Windows path", "/avatar", { ...key, ...FORM }, named('filename="C:\\fakepath\\me.png"')],
      ["a Unix path", "/avatar", { ...key, ...FORM }, named('filename="../../etc/passwd"')],
      ["a name of dots", "/avatar", { ...key, ...FORM }, named('filename=".."')],
      ["UTF-8 bytes, read as Latin-1", "/avatar", { ...key, ...FORM }, named('filename="été.png"')],
      ["filename*", "/avatar", { ...key, ...FORM }, named("filename=\"ete.png\"; filename*=UTF-8''%C3%A9t%C3%A9.png")],
      ["filename* in Latin-1", "/avatar", { ...key, ...FORM }, named("filename*=iso-8859-1'fr'%E9t%E9.png")],
      ["filename* in an unknown charset", "/avatar", { ...key, ...FORM }, named("filename*=koi8-r''%C1.png")],
      ["escapes in a quoted name", "/avatar", { ...key, ...FORM }, named('filename="a\\"b\\\\c\\d.png"')],
      ["a token name", "/avatar", { ...key, ...FORM }, named("filename=token.png")],
      ["the escapes of HTML forms", "/avatar", { ...key, ...FORM }, named('filename="line%0Abreak%22quote%0d.png"')],
      ["a percent", "/avatar", { ...key, ...FORM }, named('filename="50%.png"')],
      ["uppercase parameters", "/avatar", { ...key, ...FORM }, multipart([{ headers: ['CONTENT-DISPOSITION: Form-Data; NAME="avatar"; FILENAME="up.png"'], data: png }])],
    ]);
  });

  it("refuses the files that multer refuses", async () => {
    await compare([
      ["another field", "/avatar", { ...key, ...FORM }, multipart([file("photo", "me.png", png)])],
      ["two files", "/avatar", { ...key, ...FORM }, multipart([file("avatar", "a.png", png), file("avatar", "b.png", png)])],
      ["past 1 MB", "/avatar", { ...key, ...FORM }, multipart([file("avatar", "big.bin", Buffer.alloc(1024 * 1024 + 1, 7))])],
      ["a file without name", "/avatar", { ...key, ...FORM }, multipart([{ headers: ['Content-Disposition: form-data; filename="a.png"'], data: png }])],
      ["a field without name", "/avatar", { ...key, ...FORM }, multipart([{ headers: ["Content-Disposition: form-data"], data: "value" }])],
      ["six photos", "/photos", FORM, multipart([1, 2, 3, 4, 5, 6].map(n => file("photos", `${n}.jpg`, png, "image/jpeg")))],
      ["four letters", "/application", FORM, multipart([1, 2, 3, 4].map(n => file("letters", `${n}.pdf`, "%PDF", "application/pdf")))],
      ["an unknown field", "/application", FORM, multipart([file("photo", "me.png", png)])],
    ]);
  });

  it("answers malformed forms with the errors of busboy", async () => {
    const one = [file("avatar", "me.png", png)];
    await compare([
      ["no boundary", "/avatar", { ...key, "Content-Type": "multipart/form-data" }, multipart(one)],
      ["an empty boundary", "/avatar", { ...key, "Content-Type": 'multipart/form-data; boundary=""' }, multipart(one)],
      ["multipart/mixed", "/avatar", { ...key, "Content-Type": `multipart/mixed; boundary=${BOUNDARY}` }, multipart(one)],
      ["a quoted boundary", "/avatar", { ...key, "Content-Type": `multipart/form-data; boundary="${BOUNDARY}"; charset=utf-8` }, multipart(one)],
      ["no end", "/avatar", { ...key, ...FORM }, multipart(one, { end: false })],
      ["an empty body", "/avatar", { ...key, ...FORM }, Buffer.alloc(0)],
      ["a malformed header", "/avatar", { ...key, ...FORM }, multipart([{ headers: ["Content Disposition: form-data"], data: "x" }])],
      ["a header without value end", "/avatar", { ...key, ...FORM }, Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="a"\r\rx`)],
      ["a malformed disposition", "/avatar", { ...key, ...FORM },
        multipart([{ headers: ['Content-Disposition: form-data; name="avatar"; filename="a.png'], data: png }, file("avatar", "b.png", png)])],
      ["a disposition other than form-data", "/avatar", { ...key, ...FORM }, multipart([{ headers: ['Content-Disposition: attachment; name="avatar"; filename="a.png"'], data: png }])],
      ["a dash after the boundary", "/avatar", { ...key, ...FORM }, Buffer.from(`--${BOUNDARY}-x\r\n--${BOUNDARY}--`)],
    ]);
  });

  it("keeps the files of upload.array and upload.fields", async () => {
    await compare([
      ["three photos", "/photos", FORM, multipart([1, 2, 3].map(n => file("photos", `${n}.jpg`, Buffer.alloc(n * 10, n), "image/jpeg")))],
      ["no photos", "/photos", FORM, multipart([field("album", "Summer")])],
      ["not multipart", "/photos", { "Content-Type": "text/plain" }, Buffer.from("photos")],
      ["a resume and letters", "/application", FORM,
        multipart([file("letters", "1.pdf", "%PDF-1"), file("resume", "cv.pdf", "%PDF-cv"), file("letters", "2.pdf", "%PDF-2")])],
      ["letters only", "/application", FORM, multipart([file("letters", "1.pdf", "%PDF-1")])],
      ["no form", "/application", {}],
      ["the files as JSON", "/echo", FORM,
        multipart([file("b", "b1.txt", "B1", "text/plain"), file("a", "a.bin", Buffer.from([0, 255, 128])), file("b", "b2.txt", "B2", "Text/Plain; charset=utf-8")])],
      ["no files as JSON", "/echo", { "Content-Type": "application/json" }, Buffer.from("{}")],
    ]);
  });

  it("gives req.body the text fields, decoded by their charset", async () => {
    await compare([
      ["a note", "/notes", FORM, multipart([field("author", "Zoé"), field("city", "Lyon"), file("note", "note.txt", "Bonjour à tous", "text/plain")])],
      ["no note", "/notes", FORM, multipart([field("author", "Zoé")])],
      ["a field in UTF-16", "/notes", FORM, multipart([field("author", Buffer.from("Zoé", "utf16le"), "Content-Type: text/plain; charset=UTF-16LE")])],
      ["a field in Latin-1", "/notes", FORM, multipart([field("author", Buffer.from([0x5a, 0x6f, 0xe9]), "Content-Type: text/plain; charset=iso-8859-1")])],
      ["a field in base64", "/notes", FORM, multipart([field("author", "Zo", "Content-Type: text/plain; charset=base64")])],
      ["a field in an unknown charset", "/notes", FORM, multipart([field("author", "Zoé"), field("city", "Lyon", "Content-Type: text/plain; charset=koi8-r")])],
      ["an empty field", "/notes", FORM, multipart([field("author", "Zoé"), field("city", "", "Content-Type: text/plain; charset=koi8-r")])],
      ["invalid UTF-8", "/notes", FORM, multipart([field("author", Buffer.from([0x5a, 0xff, 0xc3, 0x28, 0xe2, 0x82]))])],
      ["a field past 1 MB", "/notes", FORM, multipart([field("author", "x".repeat(1024 * 1024 + 1))])],
      ["a field of 1 MB", "/notes", FORM, multipart([field("author", "x".repeat(1024 * 1024))])],
    ]);
  });

  it("follows the paths of append-field", async () => {
    const order = (...fields: [string, string][]) => multipart(fields.map(([name, value]) => field(name, value)));
    const base: [string, string][] = [["item", "book"], ["tags[]", "new"], ["tags[]", "sale"], ["addr[street]", "Main"], ["addr[city]", "Paris"], ["lines[0]", "a"], ["lines[1]", "b"]];
    await compare([
      ["an order", "/orders", FORM, order(...base)],
      ["repeated names", "/orders", FORM, order(["item", "book"], ["tags", "new"], ["tags", "sale"], ["addr[street]", "Main"], ["addr[city]", "Paris"], ["lines[1]", "b"], ["lines[0]", "a"])],
      ["the body in pieces", "/orders", FORM, order(...base), 3],
      ["an order with files", "/orders", FORM, multipart([...base.slice(0, 5).map(([name, value]) => field(name, value)),
        file("files", "docs/été.txt", "12345678", "text/plain"),
        { headers: ['Content-Disposition: form-data; name="files"; filename="b.bin"', "Content-Transfer-Encoding: BINARY"], data: Buffer.from([1, 2]) },
        field("lines[0]", "a"), field("lines[1]", "b")])],
      ["a name that is not a path", "/orders", FORM, order(...base, ["a[5]x", "x"])],
    ]);
  });

  it("stops at the limits of multer, in the order of the form", async () => {
    const order = (...parts: Part[]) => multipart(parts);
    await compare([
      ["a long name", "/orders", FORM, order(field("item", "book"), field("abcdefghijklm", "x"))],
      ["a long value", "/orders", FORM, order(field("item", "x".repeat(17)))],
      ["a long name and value", "/orders", FORM, order(field("abcdefghijklm", "x".repeat(17)))],
      ["a value at the limit", "/orders", FORM, order(field("unknown", "x".repeat(16)), field("abcdefghijklm", "x"))],
      ["too many fields", "/orders", FORM, order(...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => field(`f${n}`, "x")))],
      ["too many files", "/orders", FORM, order(file("files", "1", "1"), file("files", "2", "2"), file("files", "3", "3"))],
      ["a large file", "/orders", FORM, order(file("files", "big", "123456789"))],
      ["too many parts", "/orders", FORM, order({ headers: ["X-Part: skipped"] }, ...[1, 2, 3, 4, 5, 6, 7, 8].map(n => field(`f${n}`, "x")), { headers: ["X-Part: skipped"] },
        file("files", "1", "1"), file("files", "2", "2"))],
      ["a deep name", "/orders", FORM, order(field("a[b][c]", "x"))],
      ["a large index", "/orders", FORM, order(field("lines[4]", "x"))],
      ["the depth, checked before the index", "/orders", FORM, order(field("a[x[5]", "x"))],
      ["the first error", "/orders", FORM, order(file("files", "big", "123456789"), file("files", "2", "2"), file("files", "3", "3"))],
    ]);
  });
});
