import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { validate, version } from "uuid";
import { expect, it } from "vitest";
import { compileProject } from "../src/compiler.js";
import { writeCargoProject } from "../src/cargo.js";
import { hasRustc } from "./helpers.js";

const source = readFileSync("examples/auth.ts", "utf8");

it("distinguishes global crypto from a local parameter with an imported name", () => {
  expect(compileProject("console.log(crypto.randomUUID());").rust).toContain("Uuid::new_v4()");
  const p = compileProject('import { v4 as id } from "uuid"; function show(id: string): void { console.log(id); } show(id());');
  expect(p.rust.match(/Uuid::new_v4/g)).toHaveLength(1);
});

it("selects only the crates needed and refreshes generated Cargo profiles", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-auth-manifest-"));
  try {
    const p = compileProject(source);
    const manifest = writeCargoProject(dir, p.rust, p.features, p.runtime);
    const toml = readFileSync(manifest, "utf8");
    for (const dep of ["uuid", "jsonwebtoken", "bcrypt", "tokio"]) expect(toml).toContain(dep + " = ");
    const q = compileProject('import { randomUUID as make } from "crypto"; console.log(make());');
    expect([...q.features]).toEqual(["uuid"]);
    expect(q.rust).toContain("::uuid::Uuid::new_v4().to_string()");
    writeCargoProject(dir, q.rust, q.features, q.runtime);
    expect(readFileSync(manifest, "utf8")).not.toMatch(/bcrypt|tokio|jsonwebtoken/);
    const sync = compileProject('import { hashSync, compareSync } from "bcrypt"; const hash = hashSync("test", 10); console.log(compareSync("test", hash));');
    expect(sync.runtime.find(f => f.name === "auth")?.code).not.toContain("tokio");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  ['import { v4 } from "uuid"; console.log(v4(1));', /no arguments/],
  ['import crypto from "node:crypto"; console.log(crypto.randomBytes(4));', /unsupported/],
  ['import jwt from "jsonwebtoken"; console.log(jwt.sign({ id: 1 }, "s", { algorithm: "HS512" }));', /HS256/],
  ['import jwt from "jsonwebtoken"; console.log(jwt.sign({ id: 1 }, "s", { expiresIn: "soon" }));', /expiresIn/],
  ['import bcrypt from "bcrypt"; console.log(bcrypt.hash("s", 10));', /await bcrypt/],
  ['import bcrypt from "bcrypt"; console.log(bcrypt.hashSync("s", 0));', /cost/],
])("diagnoses %s", (code, error) => expect(() => compileProject(code)).toThrow(error));

it.skipIf(!hasRustc())("exchanges signed claims and bcrypt results with Node and generates UUID v4", () => {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-auth-"));
  try {
    const file = join(dir, "auth.ts");
    const exe = join(dir, process.platform === "win32" ? "auth.exe" : "auth");
    const extra = `
  const input = jwt.verify(process.argv[2], secret) as Claims;
  const valid = await bcrypt.compare("example only", process.argv[3]);
  console.log(input.sub, valid, bcrypt.compareSync("different", hash));
  console.log(id);
  console.log(token);
  console.log(hash);
  try {
    const bad = jwt.verify(token, "different test key") as Claims;
    console.log(bad.sub);
  } catch (err) {
    console.log((err as Error).message);
  }
`;
    writeFileSync(file, source.slice(0, source.lastIndexOf("}")) + extra + "}");
    const build = execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe], { encoding: "utf8", timeout: 600000 });
    expect(build).not.toContain("warning:");
    const secret = randomBytes(32).toString("hex");
    const signed = jwt.sign({ sub: "from-node" }, secret, { expiresIn: "1h" });
    const lines = execFileSync(exe, [signed, bcrypt.hashSync("example only", 10)], {
      encoding: "utf8", env: { ...process.env, JWT_SECRET: secret }, timeout: 60000,
    }).trim().split(/\r?\n/);
    expect(lines[0]).toBe("true 900");
    expect(lines[1]).toMatch(/^true /);
    for (const id of [lines[1]!.slice(5), lines[4]!]) {
      expect(validate(id)).toBe(true);
      expect(version(id)).toBe(4);
    }
    expect(lines[2]).toBe("jwt expired");
    expect(lines[3]).toBe("from-node true false");
    expect(jwt.verify(lines[5]!, secret, { algorithms: ["HS256"] })).toMatchObject({ sub: lines[4] });
    expect(bcrypt.compareSync("example only", lines[6]!)).toBe(true);
    expect(lines[7]).toBe("invalid signature");
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}, 700000);
