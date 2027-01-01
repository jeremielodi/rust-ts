// HTML forms: express.urlencoded (src/codegen/expressForm.ts) fills req.body from
// application/x-www-form-urlencoded bodies, compared with Express on examples/http/forms.ts
// (extended, qs) and on the same app with { extended: false } (querystring).
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { CompileError } from "../src/diagnostics.js";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);
const FORM = "application/x-www-form-urlencoded";
const contact = 'interface Contact {\n  name: string;\n  email?: string;\n}\n\n';
const compileApp = (body: string) => compileProject('import express from "express";\n\n' + contact + "const app = express();\n" + body + "\napp.listen(3000);\n");
const route = 'app.post("/", (req, res) => {\n  const c: Contact = req.body;\n  res.json({ name: c.name, email: c.email ?? "" });\n});';

function errorOf(body: string): CompileError {
  try {
    compileApp(body);
  } catch (error) {
    if (error instanceof CompileError) return error;
    throw error;
  }
  throw new Error("a compile error was expected");
}

describe("Express form bodies", () => {
  it("adds the layer of express.urlencoded in Express order, and decodes req.body from it", () => {
    const p = compileApp(`app.use(express.urlencoded({ extended: true }));\napp.use(express.json());\n${route}`);
    expect(p.rust).toContain(".layer(from_fn(express_json))\n        .layer(from_fn(express_urlencoded_extended));");
    expect(p.rust).toContain("match body.decode::<Contact>() {");
    const runtime = p.runtime.find(f => f.path === "rust_ts/express.rs")!.code;
    expect(runtime).toContain("pub async fn express_urlencoded_extended(");
    expect(compileApp(`app.use(express.urlencoded({ extended: false }));\n${route}`).rust).toContain(".layer(from_fn(express_urlencoded_simple));");
    // Without options, body-parser parses like extended: true.
    expect(compileApp(`app.use(express.urlencoded());\n${route}`).rust).toContain(".layer(from_fn(express_urlencoded_extended));");
  });

  it("refuses what it cannot translate", () => {
    expect(errorOf(`app.use(express.urlencoded({ parameterLimit: 10 }));\n${route}`).message).toMatch(/the options of express\.urlencoded are not supported yet, except extended/);
    expect(errorOf(`app.use(express.urlencoded({ extended: true }));\napp.use(express.urlencoded({ extended: false }));\n${route}`).message)
      .toMatch(/this middleware is already used/);
    expect(errorOf(`${route}\napp.use(express.urlencoded({ extended: true }));`).message).toMatch(/req\.body needs app\.use\(express\.json\(\)\) before the routes/);
  });
});

describe.skipIf(!hasRustc())("Express form bodies: Node and native", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-forms-"));
  const servers: ChildProcess[] = [];
  const ports: Record<"native" | "node" | "simpleNative" | "simpleNode", number> = { native: 0, node: 0, simpleNative: 0, simpleNode: 0 };

  const freePort = () => new Promise<number>(resolve => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

  function start(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<ChildProcess> {
    const child = spawn(command, args, { env: { ...process.env, ...env } });
    servers.push(child);
    let out = "";
    return new Promise((resolve, reject) => {
      child.stdout!.on("data", chunk => {
        out += chunk;
        if (out.includes("Server on")) resolve(child);
      });
      child.on("exit", code => reject(new Error(`server exited with ${code}: ${out}`)));
    });
  }

  function post(port: number, body: string, type = FORM) {
    return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, method: "POST", path: "/contact", headers: { "Content-Type": type } }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(chunk));
        res.on("end", () => {
          // Express also gives res.json replies an ETag of their body: not supported yet.
          const kept = Object.entries(res.headers).filter(([k]) => !["date", "connection", "keep-alive", "etag"].includes(k));
          resolve({ status: res.statusCode!, headers: Object.fromEntries(kept.sort(([a], [b]) => (a < b ? -1 : 1))), body: Buffer.concat(chunks).toString() });
        });
      });
      req.on("error", reject);
      req.end(body);
    });
  }

  async function serve(source: string, name: string, native: keyof typeof ports, node: keyof typeof ports) {
    ports[native] = await freePort();
    ports[node] = await freePort();
    writeFileSync(join(dir, `${name}-native.ts`), source.replace("app.listen(3000", `app.listen(${ports[native]}`));
    writeFileSync(join(dir, `${name}-node.ts`), source.replace("app.listen(3000", `app.listen(${ports[node]}`));
    const exe = join(dir, process.platform === "win32" ? `${name}.exe` : name);
    const build = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, `${name}-native.ts`), "--dev", "-o", exe]);
    expect(build.stderr).not.toMatch(/warning/);
    await Promise.all([
      start(exe, [], {}),
      start(process.execPath, ["--import", "tsx", join(dir, `${name}-node.ts`)], { NODE_ENV: "production", NODE_PATH: join(process.cwd(), "node_modules") }),
    ]);
  }

  beforeAll(async () => {
    const source = readFileSync("examples/http/forms.ts", "utf8");
    await serve(source, "forms", "native", "node");
    await serve(source.replace("extended: true", "extended: false"), "simple", "simpleNative", "simpleNode");
  }, 600000);

  afterAll(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => {
      if (server.exitCode !== null) return resolve(null);
      server.once("exit", resolve);
      server.kill();
    })));
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const cases: [string, string?][] = [
    ["name=Ada+Lovelace&email=ada%40example.com&newsletter=on"], ["name=Ada&email=a%40b.c"],
    ["name=%C3%89lise&email=e%40x.fr", `${FORM}; charset=UTF-8`], ["name=100%25&email=x"], ["name=bad%zz&email=x"],
    ["name=bad%C3&email=x"], ["[name]=a&email=x"], ["&&name=a&&email=b&"], ["name&email=b"], ["name=a=b&email=c"],
    ["name=a&email=b", `${FORM}; charset=latin1`], ["name=a&email=b", "APPLICATION/X-WWW-FORM-URLENCODED"],
    ['{"name":"Ada","email":"a@b.c","newsletter":"on"}', "application/json"],
    ["name=%E2%82%AC&email=%F0%9F%98%80"], ["name=a+b%2Bc&email=x&extra=1"],
    [Array.from({ length: 1000 }, (_, i) => `k${i}=v`).join("&").replace("k0=v", "name=a").replace("k1=v", "email=b")],
    [Array.from({ length: 1001 }, (_, i) => `k${i}=v`).join("&")], ["name=" + "x".repeat(102_400)],
  ];

  it("parses forms like body-parser with qs (extended)", async () => {
    for (const [body, type] of cases) {
      const [a, b] = await Promise.all([post(ports.native, body, type), post(ports.node, body, type)]);
      expect(a, `${type ?? FORM}: ${body.slice(0, 60)}`).toEqual(b);
    }
  });

  it("parses forms like body-parser with querystring (extended: false)", async () => {
    // [name]=a is the key "[name]" for querystring: see the missing fields below.
    for (const [body, type] of cases.filter(([body]) => !body.startsWith("[name]"))) {
      const [a, b] = await Promise.all([post(ports.simpleNative, body, type), post(ports.simpleNode, body, type)]);
      expect(a, `${type ?? FORM}: ${body.slice(0, 60)}`).toEqual(b);
    }
  });

  it("refuses the arrays and objects of a form in string fields, and the missing fields", async () => {
    // Node.js gives the handler ["a", "b"], { first: "a" } and undefined, which the interface does not allow.
    for (const body of ["name=a&name=b&email=x", "name[first]=a&email=x", "email=x"]) {
      expect((await post(ports.native, body)).status, body).toBe(400);
      expect((await post(ports.node, body)).status, body).toBe(201);
    }
    // querystring keeps the brackets in the key: name is missing.
    for (const body of ["[name]=a&email=x", "name[first]=a&email=x"]) {
      expect((await post(ports.simpleNative, body)).status, body).toBe(400);
      expect((await post(ports.simpleNode, body)).status, body).toBe(201);
    }
  });
});
