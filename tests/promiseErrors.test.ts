// The errors of the calls of a Promise.all (src/codegen/promiseErrors.ts, src/codegen/joinedCalls.ts).
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc, rust } from "./helpers.js";

const run = promisify(execFile);

const LIB = `async function load(id: int): Promise<int> { if (id < 0) throw new Error("no " + id); return id; }
async function plain(id: int): Promise<int> { return id + 1; }
function check(n: int): int { if (n < 0) throw new Error("negative"); return n; }
`;
const main = (body: string): string => LIB + `export async function main(): Promise<void> { ${body} }`;
const caught = (body: string): string => main(`try { ${body} } catch (e) { console.log("caught"); }`);

describe("errors of Promise.all: the generated code", () => {
  it("does not change when no try can catch them", () => {
    const code = rust(main("const [a, b] = await Promise.all([load(1), plain(2)]); const l = await Promise.all([1].map(id => load(id))); console.log(a, b, l.length);"));
    expect(code).toContain("crate::rust_ts_join2(load(1), plain(2)).await");
    expect(code).toContain("crate::rust_ts_join_all(");
    expect(code).not.toContain("RustTsError");
  });

  it("does not change when no call can fail in the try", () => {
    const code = rust(caught("const [a, b] = await Promise.all([plain(1), plain(2)]); console.log(check(a), b);"));
    expect(code).toContain("crate::rust_ts_join2(plain(1), plain(2)).await");
    expect(code).not.toContain("rust_ts_try_join");
  });

  it("gives the first error to the try", () => {
    const code = rust(caught("const [a, b] = await Promise.all([load(1), plain(2)]); console.log(a, b);"));
    expect(code).toContain("match crate::rust_ts_try_join2(load(1), async { Ok(plain(2).await) }).await {");
    expect(code).toContain("break 'try_1");
  });

  it("gives it to the caller", () => {
    const code = rust(LIB + `async function both(a: int): Promise<int> { const [x, y] = await Promise.all([load(a), load(2)]); return x + y; }
export async function main(): Promise<void> { try { console.log(await both(1)); } catch { console.log(0); } }`);
    expect(code).toContain("crate::rust_ts_try_join2(load(a), load(2)).await?;");
  });

  it("makes the futures of a map return their errors", () => {
    const code = rust(caught("const l = await Promise.all([1, 2].map(async id => { const v = await load(id); return v + 1; })); console.log(l.length); await Promise.all([1].map(id => load(id)));"));
    expect(code).toContain("let v = load(id).await?;");
    expect(code).toContain("Ok(v + 1)");
    expect(code).toContain(".map(|&id| load(id)).collect::<Vec<_>>()");
    expect(code).toContain("match crate::rust_ts_try_join_all(");
  });

  it("evaluates an argument that can throw before the calls start", () => {
    const code = rust(LIB + `async function sum(n: int): Promise<int> { const [a, b, c] = await Promise.all([plain(check(n)), load(check(n)), plain(3)]); return a + b + c; }
export async function main(): Promise<void> { try { console.log(await sum(1)); } catch { console.log(0); } }`);
    expect(code).toContain("rust_ts_try_join3(crate::rust_ts_try_ok(plain(check(n)?)), load(check(n)?), async { Ok(plain(3).await) }).await?");
  });

  it("waits inside an arrow function that awaits twice", () => {
    expect(rust(main("const l = await Promise.all([1].map(async n => await plain(await plain(n)))); console.log(l.length);")))
      .toContain("async move { plain(plain(n).await).await }");
  });

  it("refuses an argument that throws where the call is written with more code", () => {
    expect(() => rust(`import { readFile } from "node:fs/promises";\n` + LIB + "function name(n: int): string { return `f${check(n)}`; }\n" +
      `export async function main(): Promise<void> { try { const [t] = await Promise.all([readFile(name(1), "utf8")]); console.log(t); } catch { console.log(0); } }`))
      .toThrow("this argument of a call in Promise.all cannot throw towards a try or the caller yet");
  });
});

/** The catch starts once every call is done: the user chose it (Node.js prints the message first). */
const WAITS = `async function slow(): Promise<string> { await new Promise(r => setTimeout(r, 60)); console.log("slow done"); return "slow"; }
async function first(): Promise<string> { await new Promise(r => setTimeout(r, 25)); throw new Error("first"); }
async function second(): Promise<string> { await new Promise(r => setTimeout(r, 1)); throw new Error("second"); }
export async function main(): Promise<void> {
  try { await Promise.all([slow(), first(), second()]); } catch (e) { console.log((e as Error).message); }
  try { await Promise.all([1, 2].map(async n => { if (n === 1) throw new Error("map"); await slow(); })); } catch (e) { console.log((e as Error).message); }
}
`;

const MODULE = `export async function load(id: int): Promise<int> {
  await new Promise(r => setTimeout(r, 5));
  if (id < 0) throw new Error("lib " + id);
  return id;
}
export async function loadAll(ids: int[]): Promise<int[]> {
  const r = await Promise.all(ids.map(async id => { const v = await load(id); return v + 1; }));
  return r;
}
export async function two(a: int, b: int): Promise<int> {
  const [x, y] = await Promise.all([load(a), load(b)]);
  return x * y;
}
`;

const PROGRAMS: Record<string, string> = {
  calls: `async function wait(ms: int): Promise<void> { await new Promise(r => setTimeout(r, ms)); }
async function load(id: int, ms: int): Promise<int> {
  await wait(ms);
  if (id < 0) throw new Error(\`no item \${id}\`);
  return id * 10;
}
async function label(text: string): Promise<string> { await wait(5); return text + "!"; }
async function both(a: int, b: int): Promise<int> {
  const [x, y] = await Promise.all([load(a, 30), load(b, 10)]);
  return x + y;
}
async function all(ids: int[]): Promise<int[]> {
  return await Promise.all(ids.map(id => load(id, 10)));
}
class Store {
  factor: int;
  constructor(factor: int) { this.factor = factor; }
  async get(id: int): Promise<int> { return await load(id, 5) * this.factor; }
}
export async function main(): Promise<void> {
  try {
    const [a, s] = await Promise.all([load(1, 10), label("ok")]);
    console.log(a, s);
    const [b] = await Promise.all([load(-1, 20), load(-2, 5), label("x")]);
    console.log(b);
  } catch (e) { console.log("1", (e as Error).message); }
  try { console.log(await both(1, 2)); console.log(await both(1, -2)); } catch (e) { console.log("2", (e as Error).message); }
  try {
    const r = await all([1, 2, 3]);
    console.log(r.join(","));
    const q = await all([1, -5, 3]);
    console.log(q.join(","));
  } catch (e) { console.log("3", (e as Error).message); }
  const prefix = "n:";
  const words = ["a", "bb", "", "ccc"];
  try {
    const sizes = await Promise.all(words.map(async (w, i) => {
      const n = await load(w.length === 0 ? -9 : w.length, 10 * i);
      if (n > 20) throw new TypeError("too long " + w);
      return \`\${prefix}\${n}\`;
    }));
    console.log(sizes.join(" "));
  } catch (e) { console.log("4", e instanceof TypeError, (e as Error).message, prefix); }
  const store = new Store(2);
  try {
    const [a, b] = await Promise.all([store.get(1), store.get(2)]);
    console.log(a + b);
    const xs = await Promise.all([3, -4].map(async (n) => await store.get(n)));
    console.log(xs.length);
  } catch (e) { console.log("5", (e as Error).message); } finally { console.log("end"); }
  // a try inside the arrow
  const safe = await Promise.all([1, -1].map(async (n) => {
    let out = "";
    try { const v = await load(n, 1); out = \`\${v}\`; } catch (e) { out = (e as Error).message; }
    return out;
  }));
  console.log(safe.join(";"));
  try {
    const safe2 = await Promise.all([1, -1].map(async (n) => {
      let out = "";
      try { const v = await load(n, 1); out = \`\${v}\`; } catch (e) { out = (e as Error).message; }
      return out;
    }));
    console.log(safe2.join(";"));
  } catch (e) { console.log("never"); }
  for (const n of [1, -1, 2]) {
    try { const r = await Promise.all([load(n, 1), load(2, 1)]); if (r[0] === 10) continue; console.log(r[0], r[1]); }
    catch (e) { console.log("6", (e as Error).message); break; }
  }
  const r = await Promise.all([load(7, 1), label("z")]);
  console.log(r[0], r[1]);
}
`,
  builtins: `import { readFile } from "node:fs/promises";
interface Row { id: int; name: string; }
async function find(rows: Row[], id: int): Promise<Row> {
  const row = rows.find(r => r.id === id);
  if (row === undefined) throw new Error("missing " + id);
  return row;
}
async function save(name: string): Promise<void> { if (name === "bad") throw new RangeError("refused " + name); console.log("saved", name); }
async function pairs(rows: Row[]): Promise<string[]> {
  return await Promise.all(rows.map(async (r) => { const o = await find(rows, r.id); return o.name; }));
}
export async function main(): Promise<void> {
  const rows: Row[] = [{ id: 1, name: "pen" }, { id: 2, name: "ink" }];
  try {
    const found = await Promise.all([1, 2, 3].map(async id => { const r = await find(rows, id); return r.name; }));
    console.log(found.length);
  } catch (e) { console.log((e as Error).message); }
  try {
    const [a, b] = await Promise.all([fetch("http://127.0.0.1:1/"), find(rows, 1)]);
    console.log(a.status, b.name);
  } catch (e) { console.log((e as Error).message); }
  try {
    const [t] = await Promise.all([readFile("nothing.txt", "utf8"), find(rows, 1)]);
    console.log(t);
  } catch (e) { console.log((e as Error).message.slice(0, 6)); }
  try { await Promise.all([save("a"), save("bad"), save("c")]); } catch (e) { console.log(String(e)); }
  try {
    const nested = await Promise.all([[1, 2], [1, 9]].map(async ids => {
      const names = await Promise.all(ids.map(async id => { const r = await find(rows, id); return r.name; }));
      return names.join("+");
    }));
    console.log(nested.join());
  } catch (e) { console.log("nested", (e as Error).message); }
  try { const p = await pairs(rows); console.log(p.join()); } catch (e) { console.log("no"); }
  try {
    try { await Promise.all([save("bad"), save("d")]); } finally { console.log("finally"); }
  } catch (e) { console.log((e as Error).name); }
}
`,
  nothing: `async function save(name: string): Promise<void> { if (name === "bad") throw new RangeError("refused " + name); console.log("saved", name); }
export async function main(): Promise<void> {
  const names = ["a", "bad"];
  try { await Promise.all(names.map(async n => { await save(n); })); } catch (e) { console.log(String(e)); }
  try { await Promise.all(names.map(n => save(n))); } catch (e) { console.log(String(e)); }
}
`,
  stored: `async function g(n: int): Promise<int> { if (n > 8) throw new Error("big " + n); return n + 1; }
function check(n: int): int { if (n < 0) throw new Error("neg"); return n; }
export async function main(): Promise<void> {
  try {
    const xs = await Promise.all([1, 2].map(async n => await g(await g(n))));
    const ys = await Promise.all([1, 2].map(async n => (await g(n)) + (await g(n))));
    console.log(xs.join(), ys.join());
    const zs = await Promise.all([1, -2].map(async n => { const k = check(n); return k; }));
    console.log(zs.length);
  } catch (e) { console.log((e as Error).message); }
  try {
    const all = await Promise.all([1, 2].map(n => g(check(n))));
    console.log(all.join());
    await Promise.all([1, 9].map(async (n) => { for (const k of [1, 2]) { const r = await g(n + k); console.log(r); } }));
  } catch (e) { console.log((e as Error).message); }
  const fs: ((n: int) => Promise<int>)[] = [g, async n => n * 2];
  try {
    const [a, b] = await Promise.all([fs[0](1), fs[1](4)]);
    console.log(a, b);
    const rs = await Promise.all(fs.map(f => f(9)));
    console.log(rs.join());
  } catch (e) { console.log((e as Error).message); }
}
`,
  streams: `interface Item { id: int; name: string; }
async function check(item: Item): Promise<string> {
  if (item.name === "") throw new Error("empty " + item.id);
  return item.name;
}
async function* ids(): AsyncGenerator<int> { try { yield 1; yield -1; yield 2; } finally { console.log("closed"); } }
async function load(n: int): Promise<int> { if (n < 0) throw new Error("bad " + n); return n; }
async function deep(n: int): Promise<int> {
  try { const [a] = await Promise.all([load(n)]); return a; } catch (e) { throw new RangeError("deep: " + (e as Error).message); }
}
export async function main(): Promise<void> {
  const items: Item[] = [{ id: 1, name: "a" }, { id: 2, name: "" }];
  let count = 0;
  try {
    const names = await Promise.all(items.map(i => check(i)));
    console.log(names.join());
  } catch (e) { console.log((e as Error).message); count += 1; }
  try { for await (const n of ids()) { const [v, w] = await Promise.all([load(n), load(5)]); console.log(v, w); } }
  catch (e) { console.log((e as Error).message); count += 1; }
  try { await deep(-3); } catch (e) { console.log(String(e)); }
  const total = items.length;
  try {
    const names = await Promise.all(items.map(async ({ id, name }) => { const v = await load(id - 2); return \`\${name}\${v}\${total}\`; }));
    console.log(names.join());
  } catch (e) { console.log((e as Error).message); }
  console.log(count, items.length);
}
`,
  args: `async function g(n: int): Promise<int> { if (n > 8) throw new Error("big"); return n; }
async function ok(n: int): Promise<int> { return n * 2; }
async function text(s: string): Promise<string> { return s + "."; }
function check(n: int): int { if (n < 0) throw new Error("neg " + n); return n; }
function name(n: int): string { return \`n\${check(n)}\`; }
async function sum(n: int): Promise<int> { const [a, b] = await Promise.all([ok(check(n)), ok(3)]); return a + b; }
async function* ids(): AsyncGenerator<int> { try { yield 1; yield -1; } finally { console.log("closed"); } }
export async function main(): Promise<void> {
  try { const r = await Promise.all([g(check(1)), g(2)]); console.log(r[0]); await Promise.all([g(check(-1)), g(2)]); } catch (e) { console.log((e as Error).message); }
  try { const [r, t] = await Promise.all([g(1), text(name(4))]); console.log(r, t); await Promise.all([text(name(-4)), g(2)]); } catch (e) { console.log((e as Error).message); }
  try { const [r] = await Promise.all([ok(check(1)), ok(2)]); console.log(r); await Promise.all([ok(check(-6)), ok(2)]); } catch (e) { console.log((e as Error).message); }
  try { console.log(await sum(1)); console.log(await sum(-1)); } catch (e) { console.log((e as Error).message); }
  try { const [v] = await Promise.all([g(await g(3))]); console.log(v); await Promise.all([g(await g(30))]); } catch (e) { console.log((e as Error).message); }
  try { for await (const n of ids()) { const [v] = await Promise.all([g(check(n))]); console.log(v); } } catch (e) { console.log((e as Error).message); }
}
`,
  modules: `import { load, loadAll, two } from "./plib.js";
export async function main(): Promise<void> {
  try { const r = await loadAll([1, 2]); console.log(r.join()); await loadAll([1, -2]); } catch (e) { console.log((e as Error).message); }
  try { console.log(await two(2, 3)); console.log(await two(-2, 3)); } catch (e) { console.log((e as Error).message); }
  try { const [a, b, c] = await Promise.all([load(1), two(3, 4), loadAll([5])]); console.log(a, b, c[0]); await Promise.all([two(1, -7)]); }
  catch (e) { console.log((e as Error).message); }
}
`,
};

describe.skipIf(!hasRustc())("errors of Promise.all: Node and native", () => {
  let dir = "";
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), "rust-ts-promise-errors-")); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  async function build(name: string, source: string | undefined): Promise<{ file: string; output: string }> {
    const own = join(dir, name), exe = join(own, "main.exe");
    mkdirSync(own);
    const file = source === undefined ? "examples/async/promiseErrors.ts" : join(own, "main.ts");
    if (source !== undefined) writeFileSync(file, source);
    if (name === "modules") writeFileSync(join(own, "plib.ts"), MODULE);
    const { stderr } = await run(process.execPath, ["--import", "tsx", "src/index.ts", "build", file, "--dev", "-o", exe]);
    expect(stderr).not.toContain("warning:");
    return { file, output: (await run(exe)).stdout.replace(/\r/g, "") };
  }

  // One at a time: the Cargo builds of the whole suite wait for one lock (src/buildCache.ts).
  it.each(["example", ...Object.keys(PROGRAMS)])("prints what Node.js prints: %s", async name => {
    const { file, output } = await build(name, PROGRAMS[name]);
    const node = await run(process.execPath, ["--import", "tsx", "examples/async/run.mjs", file]);
    expect(output).toBe(node.stdout.replace(/\r/g, ""));
    expect(output.length).toBeGreaterThan(5);
  }, 600_000);

  it("lets the other calls finish before the catch", async () => {
    const { output } = await build("waits", WAITS);
    expect(output).toBe("slow done\nsecond\nslow done\nmap\n");
  }, 600_000);
});
