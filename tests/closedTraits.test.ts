import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileAndRun, compileError, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

native("forwards a generic method borrow through a closed trait", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    interface Store { pick<K>(keys: K[]): Row; }
    class Rows implements Store {
      rows: Row[] = [{ name: "one" }, { name: "two" }];
      pick<K>(keys: K[]): Row { return this.rows[keys.length - 1]; }
    }
    const store: Store = new Rows();
    console.log(store.pick([1, 2]).name);
    const saved = store.pick(["key"]);
    console.log(saved.name);
  `);
  expect(r.rust.match(/fn pick<K.*\(&self, .*\) -> &Row/g)).toHaveLength(3);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "two\none\n" });
});

native("keeps the enum result owned when one variant builds a value", () => {
  const r = compileAndRun(`
    interface Store { title(): string; echo<T>(x: T): T; }
    class Named implements Store {
      name: string = "Ada";
      title(): string { return this.name; }
      echo<T>(x: T): T { return x; }
    }
    class Fresh implements Store {
      title(): string { return "new".toUpperCase(); }
      echo<T>(x: T): T { return x; }
    }
    const a: Store = new Named();
    const b: Store = new Fresh();
    console.log(a.title().toUpperCase(), b.title(), a.echo(3));
  `);
  expect(r.rust.match(/fn title\(&self\) -> String/g)).toHaveLength(4);
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ADA NEW 3\n" });
});

native("forwards borrowed results through both enum variants", () => {
  const r = compileAndRun(`
    interface Row { name: string; }
    interface Store { top(): Row; title(): string; echo<T>(x: T): T; }
    class A implements Store {
      row: Row = { name: "one" };
      top(): Row { return this.row; }
      title(): string { return this.row.name; }
      echo<T>(x: T): T { return x; }
    }
    class B implements Store {
      rows: Row[] = [{ name: "two" }];
      top(): Row { return this.rows[0]; }
      title(): string { return this.rows[0].name; }
      echo<T>(x: T): T { return x; }
    }
    function show(s: Store): void { console.log(s.top().name, s.title(), s.echo(3)); }
    const a: Store = new A();
    const b: Store = new B();
    show(a);
    show(b);
    const saved = a.top();
    console.log(saved.name);
  `);
  expect(r.rust.match(/fn top\(&self\) -> &Row/g)).toHaveLength(4);
  expect(r.rust.match(/fn title\(&self\) -> &str/g)).toHaveLength(4);
  expect(r.rust).toContain("a.top().clone()");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "one one 3\ntwo two 3\none\n" });
});

const STORE = `
  interface Store { name(): string; read<T>(key: string, parse: (text: string) => T): T; }
  class A implements Store { name(): string { return "a"; } read<T>(key: string, parse: (text: string) => T): T { return parse(key); } }
  class B implements Store { name(): string { return "b"; } read<T>(key: string, parse: (text: string) => T): T { return parse(key + "!"); } }
`;

/** Compiles main.ts beside other modules. */
function withModules<T>(files: Record<string, string>, use: (source: string, file: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-closed-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    return use(files["main.ts"]!, join(dir, "main.ts"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const MODULES = {
  "store.ts": `export interface Store { name(): string; read<T>(key: string, parse: (text: string) => T): T; }
    export class A implements Store { name(): string { return "a"; } read<T>(key: string, parse: (text: string) => T): T { return parse(key); } }`,
  "more.ts": `import { Store, A } from "./store";
    class Hidden implements Store { name(): string { return "hidden"; } read<T>(key: string, parse: (text: string) => T): T { return parse(key + key); } }
    export function open(b: boolean): Store { return b ? new Hidden() : new A(); }
    export function add(list: Store[], s: Store): void { list.push(s); }`,
  "main.ts": `import { Store } from "./store";
    import { add, open } from "./more";
    class Entry implements Store { name(): string { return "entry"; } read<T>(key: string, parse: (text: string) => T): T { return parse("e"); } }
    let all: Store[] = [open(true), open(false)];
    add(all, new Entry());
    for (const s of all) console.log(s.name(), s.read("ab", t => t.length));`,
};

describe("values of an interface with a generic method", () => {
  it("become an enum of the classes that are converted", () => {
    const code = rust(STORE + `
      class C implements Store { name(): string { return "c"; } read<T>(key: string, parse: (text: string) => T): T { return parse(key); } }
      const all: Store[] = [new A(), new B()];
      for (const s of all) console.log(s.name(), s.read("k", t => t.length), new C().name());
    `);
    expect(code).toContain("enum AnyStore {\n    A(A),\n    B(B),\n}");
    expect(code).toContain("let all: Vec<AnyStore> = vec![AnyStore::A(A::new()), AnyStore::B(B::new())];");
    expect(code).toContain("            AnyStore::A(x) => x.read(key, parse),");
    expect(code).not.toContain("dyn");
  });

  it("are borrowed as &impl Store, without an enum", () => {
    const code = rust(STORE + "function show(s: Store): string { return s.name(); }\nconsole.log(show(new A()));");
    expect(code).toContain("fn show(s: &impl Store) -> String {");
    expect(code).not.toContain("AnyStore");
    expect(code).not.toContain("rust-ts:closed");
  });

  it("leave the other interfaces as they were", () => {
    expect(rust("interface Shape { area(): int; }\nclass S implements Shape { area(): int { return 1; } }\nconst all: Shape[] = [new S()];\nfor (const s of all) console.log(s.area());"))
      .toContain("Vec<Box<dyn Shape>>");
  });

  it("avoid the names of the program", () => {
    expect(rust(STORE + "interface AnyStore { x: int; }\nconst n: AnyStore = { x: 1 };\nconst s: Store = new A();\nconsole.log(n.x, s.name());"))
      .toContain("let s: AnyStore2 = AnyStore2::A(A::new());");
  });

  it("put the enum in the module of the interface", () => {
    withModules(MODULES, (source, file) => {
      const code = compile(source, file);
      expect(code).toContain("Hidden(crate::more::Hidden),\n        A(A),\n        Entry(crate::Entry),");
      expect(code).toContain("pub(crate) struct Hidden;");
      const project = compileProject(source, file, { modulePath: path => path.replace(/^.*[\\/]|\.ts$/g, "") + ".rs" });
      expect(project.moduleFiles.find(m => m.name === "store")!.code).toContain("\npub enum AnyStore {");
      expect(project.rust + project.moduleFiles.map(m => m.code)).not.toContain("rust-ts:closed");
    });
  });

  it.each([
    ["function keep<S extends Store>(list: Store[], s: S): void { list.push(s); }",
      "a value of type S cannot be stored as Store: Store has a generic method, and its classes must be known"],
    ["class C { x: int = 1; }\nconst s: Store = new C();", "C does not implement Store"],
    ["function same(s: Store): Store { return s; }\nconst m: Store = same(new Memory());\nfunction lent(s: Store): Store[] { console.log(s.name()); return [s, s]; }", "cannot copy a trait object"],
  ])("%s", (source, message) => {
    expect(compileError(STORE + source).message).toBe(message);
  });
});

describe("values of an interface with a generic method: native", () => {
  native("in fields, results, maps, optional values and changed variables", async () => {
    const r = compileAndRun(`
      interface Store { name(): string; read<T>(key: string, parse: (text: string) => T): T; write(value: string): void; }
      class A implements Store { v: string = ""; name(): string { return "a"; } read<T>(key: string, parse: (text: string) => T): T { return parse(key + this.v); } write(value: string): void { this.v = value; } }
      class B implements Store { n: int = 0; name(): string { return "b"; } read<T>(key: string, parse: (text: string) => T): T { return parse(key + this.n); } write(value: string): void { this.n += value.length; } }
      class Service { store: Store; constructor(store: Store) { this.store = store; } save(v: string): int { this.store.write(v); return this.store.read("k", t => t.length); } }
      function open(n: int): Store { switch (n) { case 1: return new A(); default: return new B(); } }
      function fill(s: Store): void { s.write("four"); }
      function size<S extends Store>(s: S): int { return s.read("", t => t.length); }
      function viaBound(s: Store): int { return size(s); }
      function maybe(b: boolean): Store | undefined { return b ? new A() : undefined; }
      let all: Store[] = [open(1), open(2)];
      for (let s of all) fill(s);
      for (const s of all) console.log(s.name(), size(s), viaBound(s));
      console.log(all.map(s => s.read("k", t => t)).join(","), all.some(s => s.name() === "b"));
      console.log(new Service(new A()).save("xyz"), new Service(open(2)).save("xyz"));
      let b = new B();
      fill(b);
      console.log(viaBound(b), size(b), b.n);
      const m = maybe(true);
      if (m !== undefined) console.log(m.name());
      console.log(maybe(false) === undefined);
      let byName = new Map<string, Store>();
      byName.set("x", new A());
      byName.set("y", new B());
      for (const [k, s] of byName) console.log(k, s.name());
      let current: Store = new A();
      console.log(current.name());
      current = new B();
      console.log(current.name());
    `);
    expect(r).toMatchObject({ code: 0, stdout: "a 4 4\nb 1 1\nkfour,k4 true\n4 2\n1 1 4\na\ntrue\nx a\ny b\na\nb\n" });
  });

  native("given to callbacks", async () => {
    const r = compileAndRun(STORE + `
      function apply(s: Store, f: (s: Store) => string): string { return f(s) + f(s); }
      function call(f: (s: Store) => string): string { return f(new B()); }
      function label(s: Store): string { return s.read(s.name(), t => t + "?"); }
      const s: Store = new B();
      console.log(apply(new A(), label), apply(s, x => x.name()), call(label), call(x => x.name()));
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "a?a? bb b!? b\n" });
  });

  native("of interfaces with callbacks, default methods, no class, and interfaces that take them", async () => {
    const r = compileAndRun(`
      interface Source { each(f: (x: int) => void): void; size(): int; }
      class Two implements Source { each(f: (x: int) => void): void { f(1); f(2); } size(): int { return 2; } }
      class One implements Source { each(f: (x: int) => void): void { f(5); } size(): int { return 1; } }
      interface Runner { run(s: Source): int; }
      class R1 implements Runner { run(s: Source): int { return s.size(); } }
      class R2 implements Runner { run(s: Source): int { return s.size() * 10; } }
      abstract class Codec { abstract name(): string; label(f: (t: string) => string): string { return f(this.name()); } }
      class Json extends Codec { constructor() { super(); } name(): string { return "json"; } }
      class Xml extends Codec { constructor() { super(); } name(): string { return "xml"; } label(f: (t: string) => string): string { return "<" + f(this.name()) + ">"; } }
      interface Hidden { kinds<T>(): int; }
      class H implements Hidden { kinds<T>(): int { return 3; } }
      const rs: Runner[] = [new R1(), new R2()];
      const ss: Source[] = [new One(), new Two()];
      for (const r of rs) for (const s of ss) { console.log(r.run(s)); s.each(x => console.log(x)); }
      const cs: Codec[] = [new Json(), new Xml()];
      console.log(cs.map(c => c.label(t => t.toUpperCase())).join(" "));
      const h: Hidden = new H();
      const none: Hidden[] = [];
      console.log(h.kinds<string>(), none.length);
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "1\n5\n2\n1\n2\n10\n5\n20\n1\n2\nJSON <XML>\n3 0\n" });
  });

  native("of an interface that no class is converted to", async () => {
    const r = compileAndRun("interface N { f<T>(x: T): T; }\nclass C implements N { f<T>(x: T): T { return x; } }\nconst none: N[] = [];\nfor (const n of none) console.log(n.f(1));\nconsole.log(none.length, new C().f(2));");
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "0 2\n" });
  });

  native("between modules", async () => {
    const r = withModules(MODULES, (source, file) => runRust(compile(source, file)));
    expect(r).toMatchObject({ code: 0, stdout: "hidden 4\na 2\nentry 1\n" });
    expect(r.warnings).not.toMatch(/private|more private|AnyStore/);
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/anyStore.ts";
    const source = readFileSync(file, "utf8");
    const r = compileAndRun(source);
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", "examples/async/run.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "memory: 5 [ONE]\nlatest: 5 []\nmemory: 0 []\nmemory 2\nlatest 1\n" });
    expect(node.stdout).toBe(r.stdout);
  });
});
