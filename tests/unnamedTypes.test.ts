// Values whose class the module does not import (src/codegen/unnamedTypes.ts), compared with Node.js.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasRustc } from "./helpers.js";

const run = promisify(execFile);

const TEMP = `export interface Reading { value: double; tags: string[] }
export class Probe { hits: int = 0; touch(): void { this.hits++; } }
export class Temp {
  private c: double = 0.0;
  private names: string[] = [];
  probe: Probe = new Probe();
  get degrees(): double { return this.c; }
  set degrees(v: double) { this.c = v; }
  bump(): void { this.c += 1.0; }
  rename(n: string): void { this.names.push(n); }
  last(): string | undefined { return this.names.at(-1); }
  read(): Reading { return { value: this.c + 0.5, tags: this.names.slice() }; }
}
export function make(): Temp { return new Temp(); }
export function many(n: int): Temp[] { let out: Temp[] = []; for (let i = 0; i < n; i++) out.push(new Temp()); return out; }
export function find(n: int): Temp | undefined { return n > 0 ? new Temp() : undefined; }
`;
// Its methods give a Temp to a module that imports only Station.
const STATION = `import { make, many, find, Temp } from "./temp.js";
export class Station { count: int = 0; fresh(): Temp { return make(); } add(): int { this.count++; return this.count; } }
export function ready(n: int): boolean { return many(n).length > 0 && find(n) !== undefined; }
`;
const MAIN = `import { make, many, find } from "./temp.js";
import { Station, ready } from "./station.js";
import * as lib from "./temp.js";
let t = make(); t.bump(); t.degrees += 2.25;
const name = "n"; t.rename(name); t.rename(name + "!");
console.log(t.degrees, t.last() ?? "-", name);
t.probe.touch(); t.probe.hits += 2; console.log(t.probe.hits);
let r = t.read(); r.tags.push("z"); console.log(r.value, r.tags.join());
let list = many(2); list[0].bump(); for (let x of list) x.bump();
console.log(list.map(x => x.degrees + 0.5).join(), list.map(x => x.last() ?? "none").join());
let f = find(1); if (f) { f.rename("f"); console.log(f.last() ?? "-"); }
let s = new Station(); let u = s.fresh(); u.degrees = 7.5; console.log(u.degrees, s.add(), ready(1));
function use(): double { let w = lib.make(); w.bump(); return w.degrees + 0.5; }
console.log(use());
`;
// Another Probe: the two types are not confused.
const SAME = `import { make } from "./temp.js";
interface Probe { mine: string }
const p: Probe = { mine: "p" };
const t = make();
console.log(p.mine, t.probe.hits);
`;

describe.skipIf(!hasRustc())("values whose class is not imported", () => {
  let dir = "";
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "rust-ts-unnamed-"));
    mkdirSync(join(dir, "app"));
    for (const [name, source] of [["temp", TEMP], ["station", STATION], ["main", MAIN], ["same", SAME]] as const) writeFileSync(join(dir, "app", name + ".ts"), source);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  it.each(["main", "same"])("%s", async name => {
    const file = join(dir, "app", name + ".ts");
    const node = await run(process.execPath, ["--import", "tsx", "--import", "./prelude/node.mjs", file]);
    const native = await run(process.execPath, ["--import", "tsx", "src/index.ts", "run", file]);
    expect(native.stdout.replace(/\r/g, "")).toBe(node.stdout.replace(/\r/g, ""));
  }, 300_000);
});
