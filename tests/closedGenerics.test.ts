import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile, compileProject } from "../src/compiler.js";
import { compileAndRun, compileError, hasRustc, runRust, rust } from "./helpers.js";

const native = it.concurrent.skipIf(!hasRustc());

native("specializes the enum's borrowed T as String and i32", () => {
  const r = compileAndRun(`
    interface Source<T> { get(): T; echo<R>(x: R): R; }
    class Cell<U> implements Source<U> {
      item: U;
      constructor(item: U) { this.item = item; }
      get(): U { return this.item; }
      echo<R>(x: R): R { return x; }
    }
    const text: Source<string> = new Cell<string>("Ada");
    const count: Source<int> = new Cell<int>(42);
    console.log(text.get().toUpperCase(), count.get(), text.echo(3));
  `);
  expect(r.rust).toContain("fn get(&self) -> &String");
  expect(r.rust).toContain("fn get(&self) -> &i32");
  expect(r).toMatchObject({ code: 0, warnings: "", stdout: "ADA 42 3\n" });
});

const REPO = `interface Repo<T> { add(item: T): void; size(): int; each<R>(f: (item: T) => R): R[]; }
class List<T> implements Repo<T> { items: T[] = []; add(item: T): void { this.items.push(item); } size(): int { return this.items.length; } each<R>(f: (item: T) => R): R[] { return this.items.map(f); } }
class Sum implements Repo<int> { n: int = 0; add(item: int): void { this.n += item; } size(): int { return 1; } each<R>(f: (item: int) => R): R[] { return [f(this.n)]; } }
`;

const MODULES = {
  "repo.ts": `export interface Repo<K, T> { put(key: K, item: T): void; each<R>(f: (key: K, item: T) => R): R[]; }
    export class Pairs<K, T> implements Repo<K, T> { keys: K[] = []; items: T[] = []; put(key: K, item: T): void { this.keys.push(key); this.items.push(item); }
      each<R>(f: (key: K, item: T) => R): R[] { let out: R[] = []; for (let i = 0; i < this.keys.length; i++) out.push(f(this.keys[i], this.items[i])); return out; } }`,
  "users.ts": `import { Repo, Pairs } from "./repo";
    export interface User { name: string; }
    interface Secret { code: int; }
    class Loud implements Repo<int, User> { all: User[] = []; put(key: int, item: User): void { this.all.push({ name: item.name.toUpperCase() + key }); } each<R>(f: (key: int, item: User) => R): R[] { return this.all.map((u, i) => f(i, u)); } }
    export function users(loud: boolean): Repo<int, User> { return loud ? new Loud() : new Pairs<int, User>(); }
    export function secret(): int { let r: Repo<string, Secret> = new Pairs<string, Secret>(); r.put("a", { code: 7 }); return r.each((k, s) => s.code + k.length)[0]; }`,
  "main.ts": `import { Repo } from "./repo";
    import { User, users, secret } from "./users";
    enum Level { Low, High }
    class Levels implements Repo<string, Level> { text: string = ""; put(key: string, item: Level): void { if (item === Level.High) this.text += key; } each<R>(f: (key: string, item: Level) => R): R[] { return [f(this.text, Level.High), f("low", Level.Low)]; } }
    let all: Repo<int, User>[] = [users(true), users(false)];
    for (let r of all) { r.put(5, { name: "ann" }); console.log(r.each((k, u) => k + u.name).join(",")); }
    let levels: Repo<string, Level> = new Levels();
    levels.put("k", Level.High);
    console.log(levels.each((k, l) => k + (l === Level.High)).join(","), secret());`,
};

function withModules<T>(use: (source: string, file: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-generics-"));
  try {
    for (const [name, source] of Object.entries(MODULES)) writeFileSync(join(dir, name), source);
    return use(MODULES["main.ts"], join(dir, "main.ts"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("values of a generic interface with a generic method", () => {
  it("have one enum per instance", () => {
    const code = rust(REPO + `let a: Repo<int>[] = [new List<int>(), new Sum()];
      let b: Repo<string> = new List<string>();
      console.log(a.length, b.size());`);
    expect(code).toContain("enum AnyRepoI32 {\n    ListI32(List<i32>),\n    Sum(Sum),\n}");
    expect(code).toContain("impl Repo<i32> for AnyRepoI32 {");
    expect(code).toContain("enum AnyRepoString {\n    ListString(List<String>),\n}");
    expect(code).not.toContain("dyn");
    expect(code).not.toContain("rust-ts:closed");
  });

  it("have no enum when they are only borrowed", () => {
    expect(rust(REPO + "function n(r: Repo<int>): int { return r.size(); }\nconsole.log(n(new Sum()));")).not.toContain("AnyRepo");
  });

  it("name the types of other modules, which become visible to the enum", () => {
    withModules((source, file) => {
      const code = compile(source, file);
      expect(code).toContain("PairsStringSecret(Pairs<String, crate::users::Secret>)");
      expect(code).toContain("pub(crate) struct Secret {");
      expect(code).toMatch(/pub\(crate\) enum Level /);
      const project = compileProject(source, file, { modulePath: path => path.replace(/^.*[\\/]|\.ts$/g, "") + ".rs" });
      expect(project.moduleFiles.find(m => m.name === "users")!.code).toContain("\npub(crate) struct Secret {");
    });
  });

  it.each([
    ["class Service<T> { repo: Repo<T>; constructor(repo: Repo<T>) { this.repo = repo; } }\nconst s = new Service<int>(new Sum());\nconsole.log(s.repo.size());",
      "Repo<T> is stored where T is unknown: Repo has a generic method"],
    ["function make<T>(): Repo<T> { return new List<T>(); }\nconsole.log(make<int>().size());",
      "a Repo<T> cannot be stored where its type parameter is unknown: Repo has a generic method"],
    ["const r: Repo<int> = new List<string>();", "List<String> does not implement Repo<i32>"],
    ["interface AnyRepoI32 { x: int; }\nconst a: AnyRepoI32 = { x: 1 };\nconst r: Repo<int> = new Sum();\nconsole.log(r.size(), a.x);",
      "AnyRepoI32 is the name of the generated type of Repo"],
  ])("%s", (source, message) => {
    expect(compileError(REPO + source).message).toBe(message);
  });
});

describe("values of a generic interface with a generic method: native", () => {
  native("of tuples, maps, other interfaces and themselves, and copied", async () => {
    const r = compileAndRun(REPO + `
      interface Shape { draw<R>(f: (n: int) => R): R; }
      class Dot implements Shape { draw<R>(f: (n: int) => R): R { return f(1); } }
      let inner: Repo<int> = new List<int>(); inner.add(4);
      let nested: Repo<Repo<int>> = new List<Repo<int>>(); nested.add(inner);
      console.log(nested.size(), nested.each(r => r.each(x => x + 1).join("-")).join(","));
      let shapes: Repo<Shape> = new List<Shape>(); shapes.add(new Dot());
      console.log(shapes.each(s => s.draw(n => n * 3)).join(","));
      let pairs: Repo<[int, string]> = new List<[int, string]>(); pairs.add([1, "a"]);
      console.log(pairs.each(t => t[1] + t[0]).join(","));
      let maps: Repo<Map<string, int>> = new List<Map<string, int>>(); maps.add(new Map([["k", 2]]));
      console.log(maps.each(t => t.get("k") ?? 0).join(","));
      let all: Repo<int>[] = [new Sum(), new List<int>()];
      let copy = all[0]; copy.add(8);
      console.log(copy.each(x => x).join(","), [...all].length);
    `);
    expect(r).toMatchObject({ code: 0, stdout: "1 5\n3\na1\n2\n8 2\n" });
  });

  native("a generic class in the enum of a plain interface", async () => {
    const r = compileAndRun(`
      interface Store { read<U>(key: string, parse: (text: string) => U): U; }
      class Plain implements Store { read<U>(key: string, parse: (text: string) => U): U { return parse(key); } }
      class Tagged<T> implements Store { tag: T; constructor(tag: T) { this.tag = tag; } read<U>(key: string, parse: (text: string) => U): U { return parse(key + "#"); } same(): T { return this.tag; } }
      const all: Store[] = [new Plain(), new Tagged<int>(1), new Tagged<string>("x")];
      console.log(all.map(s => s.read("ab", t => t.length)).join(","), new Tagged<int>(3).same());
    `);
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "2,3,3 3\n" });
  });

  native("between modules", async () => {
    const r = withModules((source, file) => runRust(compile(source, file)));
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "0ANN5\n5ann\nktrue,lowfalse 8\n" });
  });

  native("gives the output of Node.js", async () => {
    const file = "examples/anyRepo.ts";
    const r = compileAndRun(readFileSync(file, "utf8"));
    const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file], { encoding: "utf8" });
    expect(r).toMatchObject({ code: 0, warnings: "", stdout: "Ann\nAnn, Tom\n2 item(s) 8 76\n1 item(s) 84\n1 item(s) 1\n" });
    expect(node.stdout).toBe(r.stdout);
  });
});

const SHARED = {
  "lib/store.ts": `export interface Anything { text: string; }
export interface Store { read<T>(key: string, parse: (text: string) => T): T; note(n: Anything): Map<string, Anything>; }
export interface Repo<T> { add(item: T): void; each<R>(f: (item: T) => R): R[]; }
class Base implements Store { read<T>(key: string, parse: (text: string) => T): T { return parse(key); } note(n: Anything): Map<string, Anything> { return new Map([["b", n]]); } }
export class List<T> implements Repo<T> { items: T[] = []; add(item: T): void { this.items.push(item); } each<R>(f: (item: T) => R): R[] { return this.items.map(f); } }
export function open(): Store { return new Base(); }
export function lengths(all: Store[]): string { return all.map(s => s.read("ab", t => t.length)).join(","); }
export function fill(all: Repo<int>[]): int { let n = 0; for (let r of all) { r.add(3); n += r.each(x => x)[0]; } return n; }
`,
  "one.ts": `import { fill, lengths, List, Anything, open, Repo, Store } from "./lib/store";
class Twice implements Store { read<T>(key: string, parse: (text: string) => T): T { return parse(key + key); } note(n: Anything): Map<string, Anything> { console.log(n.text); return new Map<string, Anything>(); } }
class Neg implements Repo<int> { n: int = 0; add(item: int): void { this.n -= item; } each<R>(f: (item: int) => R): R[] { return [f(this.n)]; } }
const all: Store[] = [open(), new Twice()];
console.log(lengths(all), all[0].note({ text: "x" }).size, fill([new List<int>(), new Neg()]));
let nested: Repo<Store> = new List<Store>();
nested.add(new Twice());
console.log(nested.each(s => s.read("abc", t => t.length)).join(","));
`,
  "two.ts": `import { fill, lengths, List, open, Repo } from "./lib/store";
let words: Repo<string> = new List<string>();
words.add("w");
console.log(lengths([open()]), fill([new List<int>()]), words.each(w => w + "!").join(""));
`,
};

describe("an interface shared by two programs of a folder", () => {
  native("has an enum in each program", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rust-ts-shared-"));
    try {
      mkdirSync(join(dir, "app", "lib"), { recursive: true });
      for (const [name, source] of Object.entries(SHARED)) writeFileSync(join(dir, "app", name), source);
      execFileSync(process.execPath, ["--import", "tsx", "src/index.ts", "build", join(dir, "app"), "-o", join(dir, "out")], { encoding: "utf8", stdio: "pipe" });
      const rust = (name: string) => readFileSync(join(dir, "out", name), "utf8");
      expect(rust("one.rs")).toContain("mod any_store {");
      expect(rust("one.rs")).toContain("Twice(crate::Twice),");
      expect(rust("two.rs")).not.toContain("Twice");
      expect(rust("lib/store.rs")).toContain("use crate::any_store::AnyStore;");
      expect(rust("lib/store.rs")).not.toContain("enum Any");
      const exe = process.platform === "win32" ? ".exe" : "";
      for (const [name, expected] of [["one", "2,4 1 0\n6\n"], ["two", "2 3 w!\n"]] as const) {
        const node = spawnSync(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", join(dir, "app", name + ".ts")], { encoding: "utf8" });
        expect(node.stdout).toBe(expected);
        expect(execFileSync(join(dir, "out", name + exe), { encoding: "utf8" }).replace(/\r/g, "")).toBe(expected);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});
