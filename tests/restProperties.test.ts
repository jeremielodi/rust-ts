import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compile } from "../src/compiler.js";
import { parse } from "../src/parser.js";
import { compileAndRun, compileError, hasRustc, rust } from "./helpers.js";

const native = it.skipIf(!hasRustc());

const USER = `
  interface User { id: int; name: string; password: string; email: string; }
  const user: User = { id: 7, name: "Ada", password: "secret", email: "ada@example.com" };
`;

describe("dynamic JSON rest", () => {
  it("reads the source once and excludes keys before renaming", () => {
    const code = compile('const { password: secret, ...safe } = JSON.parse("{}"); console.log(secret, safe);');
    expect(code.match(/serde_json::from_str/g)).toHaveLength(1);
    expect(code).toContain('let secret = json_source["password"].clone()');
    expect(code).toContain('let omitted: &[&str] = &["password"]');
  });

  it("keeps the original available and accepts an explicit JsonValue", () => {
    const code = compile('const data: JsonValue = JSON.parse("{}"); const { ...copy } = data; console.log(data, copy);');
    expect(code).toContain("let source = &(data)");
    expect(code).toContain("let omitted: &[&str] = &[]");
  });
});

describe("rest properties: lowering", () => {
  it("keep the rest of an object pattern", () => {
    const program = parse(`
      interface User { id: int; name: string; }
      function f(u: User): void { const { id, ...rest } = u; }
    `);
    const fn = program.body[1] as { body: { body: unknown[] } };
    // The pattern first, then the rest, which reads the value last.
    expect(fn.body.body).toMatchObject([
      { kind: "LetDecl", pattern: { kind: "ObjectPattern", props: [{ key: "id", name: "id" }] } },
      { kind: "LetDecl", name: "rest", init: { kind: "ObjectSpreadExpr", omit: ["id"], parts: [{ spread: { kind: "Identifier", name: "u" } }] } },
    ]);
  });

  it("put the rest of a let first: the pattern owns names that may change", () => {
    const program = parse(`
      interface User { id: int; name: string; }
      function f(u: User): void { let { name, ...rest } = u; name = "x"; }
    `);
    const fn = program.body[1] as { body: { body: { kind: string; name?: string }[] } };
    expect(fn.body.body[0]).toMatchObject({ kind: "LetDecl", name: "rest", mutable: true });
  });

  it("refuse a nested pattern or a default as the rest", () => {
    expect(() => parse("const { a, ...{ b } } = x;")).toThrow();
  });
});

describe("rest properties: types", () => {
  it("make a struct named after the fields left out", () => {
    const code = rust(USER + `
      const { password, email, ...safe } = user;
      console.log(password, email, safe.name);
    `);
    expect(code).toContain("struct UserWithoutPasswordAndEmail {");
    expect(code).toContain("let safe = UserWithoutPasswordAndEmail { id: user.id, name: user.name };");
  });

  it("use an interface of the program with the same fields", () => {
    const code = rust(USER + `
      interface Contact { id: int; email: string; }
      const { name, password, ...contact } = user;
      const c: Contact = contact;
      console.log(name, password, c.email);
    `);
    expect(code).not.toContain("UserWithout");
    expect(code).toContain("let contact = Contact { id: user.id, email: user.email };");
  });

  it("number a struct whose name is taken", () => {
    const code = rust(USER + `
      interface UserWithoutPassword { other: int; }
      const o: UserWithoutPassword = { other: 1 };
      const { password, ...safe } = user;
      console.log(o.other, password, safe.name);
    `);
    expect(code).toContain("struct UserWithoutPassword2 {");
  });

  it("derive Serialize for a rest sent by res.json", () => {
    const code = rust(`
      import express, { type Request, type Response } from "express";
      interface User { id: int; name: string; password: string; }
      const users: User[] = [{ id: 1, name: "Ada", password: "secret" }];
      const app = express();
      app.get("/users", (req: Request, res: Response) => {
        const user = users[0];
        const { password, ...safe } = user;
        res.json(safe);
      });
      app.listen(3000);
    `);
    expect(code).toMatch(/#\[derive\(serde::Serialize\)\]\nstruct UserWithoutPassword \{\n {4}id: i32,\n {4}name: String,\n\}/);
  });

  it("refuse the rest of a class, a generic interface and a value that is not an interface", () => {
    expect(compileError(`
      class Point { x: int = 0; y: int = 0; }
      const p = new Point();
      const { x, ...rest } = p;
      console.log(x, rest);
    `).message).toBe("rest properties of a class instance are not supported yet");
    expect(compileError(`
      interface Box<T> { value: T; label: string; }
      const b: Box<int> = { value: 1, label: "one" };
      const { value, ...rest } = b;
      console.log(value, rest.label);
    `).message).toBe("rest properties of a generic interface are not supported yet");
    expect(compileError(`
      const list: int[] = [1, 2];
      const { ...rest } = list;
      console.log(rest);
    `).message).toMatch(/cannot take the rest of a value of type `Vec<i32>`/);
  });
});

describe("rest properties: Node and native", () => {
  native("move the fields of a value used for the last time", () => {
    const r = compileAndRun(`
      interface Order { id: int; item: string; notes: string[]; }
      function make(id: int): Order { return { id, item: "book", notes: ["gift"] }; }
      const { notes, ...line } = make(3);
      console.log(notes.join(","), line.id, line.item);
    `);
    expect(r.rust).toContain("let line = OrderWithoutNotes { id: record.id, item: record.item };");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "gift 3 book\n" });
  });

  native("copy the fields of a value still in use", () => {
    const r = compileAndRun(USER + `
      const { password, ...safe } = user;
      console.log(password.length, safe.name, user.name);
    `);
    expect(r.rust).toContain("name: user.name.clone()");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "6 Ada Ada\n" });
  });

  native("destructure parameters, loops and let", () => {
    const r = compileAndRun(`
      interface Order { id: int; item: string; quantity: int; }
      function label({ id, ...rest }: Order): string { return id + ":" + rest.item; }
      const orders: Order[] = [{ id: 1, item: "pen", quantity: 2 }, { id: 2, item: "ink", quantity: 5 }];
      for (const { quantity, ...rest } of orders) console.log(quantity, rest.item, label(orders[0]));
      let { item, ...changed } = orders[1];
      item = item.toUpperCase();
      changed.quantity += 1;
      console.log(item, changed.quantity, changed.id);
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "2 pen 1:pen\n5 ink 1:pen\nINK 6 2\n" });
  });

  native("runs the example as Node.js does", () => {
    const file = "examples/restProperties.ts";
    const r = compileAndRun(readFileSync(file, "utf8"), "release", file);
    const node = execFileSync(process.execPath, ["--import", "tsx", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "" });
    expect(r.stdout).toBe(node);
    expect(compile(readFileSync(file, "utf8"), file)).toContain("let contact = Contact { id: user.id, email: user.email };");
  });
});
