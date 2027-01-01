// URL and URLSearchParams (src/codegen/urls.ts, src/codegen/urlRuntime.ts), compared with Node.js.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileAndRun, hasRustc, rust } from "./helpers.js";

const root = join(import.meta.dirname, "..");
const body = (code: string): string => `function run(): void {\n${code}\n}\nrun();`;
/** The same file with rust-ts, and with Node.js. */
function both(source: string): { native: string; node: string; warnings: string } {
  const dir = mkdtempSync(join(tmpdir(), "rust-ts-urls-"));
  const tsx = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href;
  const shim = new URL("../prelude/node.mjs", import.meta.url).href;
  try {
    const file = join(dir, "main.ts");
    writeFileSync(file, source);
    const native = spawnSync(process.execPath, ["--import", tsx, join(root, "src/index.ts"), "run", file], { encoding: "utf8", cwd: root });
    const node = spawnSync(process.execPath, ["--import", tsx, "--import", shim, file], { encoding: "utf8", cwd: root });
    expect(native.status, native.stderr).toBe(0);
    return { native: native.stdout.replaceAll("\r\n", "\n"), node: node.stdout, warnings: native.stderr.split("\n").filter(l => l.startsWith("warning")).join("\n") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("URLSearchParams", () => {
  it("needs no crate, and reads the pairs in place", () => {
    const code = rust(body('const p = new URLSearchParams("a=1"); for (const [k, v] of p) console.log(k, v);'));
    expect(code).toContain('crate::RustTsSearchParams::parse("a=1")');
    expect(code).toContain("in p.pairs.iter()");
  });

  it.concurrent.skipIf(!hasRustc())("gives the results of Node.js", async () => {
    const r = await compileAndRun(body(`let p = new URLSearchParams("?q=caf%C3%A9+noir&tag=a&tag=b&empty&x=%zz&&=1");
console.log(p.get("q") ?? "none", p.getAll("tag").join(), p.has("empty"), p.has("no"), p.has("tag", "b"), p.size);
console.log(p.get("nope"), p.get("x"), \`\${p.get("nope")}\`);
p.append("tag", "c d"); p.set("q", "é'~*()!"); console.log(p.toString());
p.delete("tag", "a"); p.set("tag", "only"); p.sort(); console.log(String(p), "?" + p);
for (const k of p.keys()) console.log(k);
p.forEach((value, name) => { console.log(name + ":" + value); });
p.forEach(v => console.log(v));
const filters: Record<string, string> = { z: "1", b: "2" }; const m = new Map<string, string>([["k", "v"], ["a", "w"]]); const word = "a b";
console.log(new URLSearchParams(filters).toString(), new URLSearchParams(m).toString(), new URLSearchParams({ q: word, n: String(2) }).toString(), word);
let copy = new URLSearchParams(p); copy.delete("q"); console.log(copy.has("q"), p.has("q"), new URLSearchParams().size);
console.log(Object.fromEntries(p)["tag"], new Map(p).get("tag"), [...p.values()].length);
const y = p.get("y"); if (y == undefined) { console.log("missing"); } else { console.log(y.length); }`));
    expect(r.stderr).toBe("");
    expect(r.stdout).toBe("café noir a,b true false true 6\nnull %zz null\nq=%C3%A9%27%7E*%28%29%21&tag=a&tag=b&empty=&x=%25zz&=1&tag=c+d\n" +
      "=1&empty=&q=%C3%A9%27%7E*%28%29%21&tag=only&x=%25zz ?=1&empty=&q=%C3%A9%27%7E*%28%29%21&tag=only&x=%25zz\n\nempty\nq\ntag\nx\n" +
      ":1\nempty:\nq:é'~*()!\ntag:only\nx:%zz\n1\n\né'~*()!\nonly\n%zz\nz=1&b=2 k=v&a=w q=a+b&n=2 a b\nfalse true 0\nonly only 5\nmissing\n");
    expect(r.warnings).toBe("");
  });
});

describe("URL", () => {
  it("calls the methods of the runtime", () => {
    const code = rust(body('let u = new URL("http://a.b"); u.pathname = "/x"; u.search += "&c=3"; u.searchParams.set("p", "1"); console.log(u.hostname);'));
    for (const line of ['let mut u = crate::rust_ts_url("http://a.b", None);', 'u.set_pathname("/x");', 'u.set_search(&format!("{}&c=3", u.search()));', 'u.search_params.set("p", "1");', "u.hostname()"])
      expect(code).toContain(line);
  });

  it("leaves a class of the program and the fields of other objects alone", () => {
    const code = rust('class URL { text: string; constructor(text: string) { this.text = text; } }\nconst u = new URL("zz"); console.log(u.text);');
    expect(code).toContain("URL::new(");
    expect(rust('interface O { host: string; size: int }\nconst o: O = { host: "h", size: 3 }; const u = new URL("http://a.b"); console.log(o.host, o.size, u.host);')).toContain("o.host, o.size, u.host()");
  });

  it.each([
    ["a constant", 'const u = new URL("http://a.b"); u.pathname = "/x";', "this changes `u`, which is a constant"],
    ["a constant list", 'const p = new URLSearchParams("a=1"); p.set("a", "2");', "modifies `p`, which is a constant"],
    ["a copy of the parameters", 'let u = new URL("http://a.b"); const p = u.searchParams; u.searchParams.set("a", "2"); console.log(p.toString());', "`p` would keep the old one"],
    ["a copy of the parameters, and a new query", 'let u = new URL("http://a.b"); const p = u.searchParams; u.search = ""; console.log(p.toString());', "`p` would keep the old one"],
    ["a copy of the URL", 'let u = new URL("http://a.b"); const v = u; u.pathname = "/z"; console.log(v.href);', "`v` would keep the old one"],
    ["origin", 'let u = new URL("http://a.b"); u.origin = "x";', "`origin` of a URL is read-only"],
    ["a printed URL", 'const u = new URL("http://a.b"); console.log(u);', "Node.js prints all the parts of a URL"],
    ["printed parameters", 'const p = new URLSearchParams("a=1"); console.log(p);', "Node.js prints a URLSearchParams as an object"],
    ["=== undefined", 'const p = new URLSearchParams("a=1"); if (p.get("y") === undefined) console.log("x");', "gives null for a missing parameter"],
    ["return in forEach", 'const p = new URLSearchParams("a=1"); p.forEach(v => { if (v === "1") return; console.log(v); });', "return in forEach"],
    ["URL.parse", 'URL.parse("a");', "URL.parse is not supported"],
  ])("refuses %s", (_, code, message) => {
    expect(() => rust(body(code))).toThrow(message);
  });

  it.skipIf(!hasRustc())("gives the results of Node.js", () => {
    const r = both(`import { URL } from "node:url";
function show(text: string, base: string): void {
  try {
    const u = base === "" ? new URL(text) : new URL(text, base);
    console.log([u.href, u.origin, u.protocol, u.username, u.password, u.host, u.hostname, u.port, u.pathname, u.search, u.hash, u.searchParams.toString()].join(" , "));
  } catch (e) { console.log(text, String(e)); }
}
class Api {
  private base: URL = new URL("https://api.test/v1?x=1");
  move(path: string): string { this.base.pathname = path; this.base.searchParams.append("m", "1"); return this.base.toString(); }
}
function mark(params: URLSearchParams): void { params.set("mark", "é"); }
for (const t of ["HTTP://u:p%40@A.B:80/a/../b c?q=it's#x y", "http://a b/", "http://0x7f.1/", "http://a:99999/", "http://☃.net/☃?☃", "mailto:a@b.c", "file:///etc/../x", "foo://Bar/../x", "http://[1:2::3]/", "x"]) show(t, "");
for (const t of ["", "?x", "#y", "/z", "../q", "//h/i"]) show(t, "http://a.b/c/d/e?f#g");
function run(): void {
  for (const v of ["", "81", "8x", "99999"]) { let u = new URL("https://h:5/p"); u.port = v; u.hash = v; console.log(v, u.href); }
  for (const v of ["", "h2:7", "a b", "[::1]"]) { let u = new URL("https://h:5/p?k=1"); u.host = v; u.search = v; console.log(v, u.href, u.searchParams.size); }
  let u = new URL("https://h/p?a=1"); mark(u.searchParams); console.log(u.search, u.href); u.searchParams.set("h", u.host); u.username = "z";
  let q = u.searchParams; q.delete("mark"); console.log(u.href); u.searchParams.delete("a"); u.searchParams.delete("h"); console.log(\`\${u}\`);
  let api = new Api(); console.log(api.move("/v2"), api.move("/v3")); u.href = "http://d.net/?k=v";
  console.log(u.searchParams.get("k"), JSON.stringify({ u, k: u.searchParams.get("k"), z: u.searchParams.get("z") }), URL.canParse("a", u));
}
run();`);
    expect(r.native).toBe(r.node);
    expect(r.native.split("\n").length).toBeGreaterThan(28);
    expect(r.warnings).toBe("");
  }, 180_000);

  it.skipIf(!hasRustc())("runs the example as Node.js does", () => {
    const r = both(readFileSync(join(root, "examples/urls.ts"), "utf8"));
    expect(r.native).toBe(r.node);
    expect(r.native).toContain("https://shop.test/search?q=caf%C3%A9+%26+th%C3%A9&sort=price&page=2");
    expect(r.warnings).toBe("");
  }, 180_000);
});
