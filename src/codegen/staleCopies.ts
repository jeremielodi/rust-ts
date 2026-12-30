// Two names for one value: `const x = xs[0]; xs[0].n = 9; console.log(x.n);` prints 9 in JavaScript.
// rust-ts copies the value, so x would keep the old one. The same goes for a value stored in a list
// and changed afterwards (`xs.push(a); a.n = 5;`). Such a program is refused: a change through one
// name must not be followed by a read through the other one.
//
// The ownership pass records what a function does in order (reads, changes, copies); `check` walks
// this record backwards once the passing modes are known.
import type { CallExpr, Expr } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import { fail, type Ctx, type FnSig } from "./context.js";
import { inferType } from "./expr.js";
import { chosenPlace, resultPlace, sharedValue } from "./mutableReturns.js";
import { isCopy, isString, renderType, type Ty } from "./types.js";

/** `xs[0].tags` → root `xs`, path `[0]`, `tags`. `[]` is any element, `*` any part. */
interface Place { key: object; name: string; path: string[] }
interface Read extends Place { kind: "read" }
interface Change extends Place { kind: "change"; effects: Effects; pos: number }
interface Copy { kind: "copy"; from: Place; to: Place; type: Ty }
type Node = Read | Change | Copy | { kind: "kill"; key: object; path: string[] } | { kind: "either"; paths: Node[][] }
  | { kind: "loop"; body: Node[] } | { kind: "return" | "break" | "continue" };

const THIS = "this";
/** Fields changed here (`Task.minutes`, `Vec<i32>.*`), or by a function with this signature. */
type Effects = string | { sig: FnSig; method?: string };
/** What a function changes in its arguments. */
const changes = new WeakMap<FnSig, Set<Effects>>();

const samePart = (a: string, b: string): boolean => a === b || a === "*" || b === "*" || (a === "[]" && b[0] === "[") || (b === "[]" && a[0] === "[");
function comparable(a: string[], b: string[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === "*" || b[i] === "*") return true;
    if (!samePart(a[i]!, b[i]!)) return false;
  }
  return true;
}

export class CopyFlow {
  private nodes: Node[] = [];
  private readonly renames = new Map<object, Place>();
  private readonly self = {};
  private copies = 0;

  constructor(private readonly ctx: Ctx, private readonly sig: FnSig | undefined, private readonly keyOf: (name: string) => { param?: unknown } | undefined) {
    if (sig) changes.set(sig, new Set());
  }

  place(e: Expr): Place | undefined {
    const inside = (p: Place | undefined, part: string): Place | undefined => p && { ...p, path: [...p.path, part] };
    const index = (i: Expr | undefined): string => i?.kind === "Literal" ? `[${String(i.value)}]` : "[]";
    switch (e.kind) {
      case "Identifier": {
        const key = this.ctx.lookup(e.name) && this.keyOf(e.name);
        return key ? this.renames.get(key) ?? { key, name: e.name, path: [] } : undefined;
      }
      case "ThisExpr": return { key: this.self, name: THIS, path: [] };
      case "MemberExpr": return inside(this.place(e.object), e.property);
      case "IndexExpr": return inside(this.place(e.object), index(e.index));
      case "CastExpr": return this.place(e.value);
      case "CallExpr": {
        if (chosenPlace(e, this.ctx) && e.callee.kind === "MemberExpr")
          return inside(this.place(e.callee.object), ["get", "at"].includes(e.callee.property) ? index(e.args[0]) : "[]");
        const from = resultPlace(e, this.ctx);
        return from && inside(this.place(from), "*");
      }
      default: return undefined;
    }
  }

  // ---------- what the ownership pass records ----------

  read(e: Expr, path: string[]): void {
    const p = this.place(e);
    if (p) this.nodes.push({ kind: "read", ...p, path: [...p.path, ...path] });
  }

  /** The object at `e` changes: one field, or everything that `effects` lists below it. */
  private change(e: Expr, effects: Effects, pos: number): void {
    const p = this.place(e);
    if (!p) return;
    this.nodes.push({ kind: "change", ...p, effects, pos });
    if (this.sig && (p.key === this.self || (p.key as { param?: unknown }).param)) changes.get(this.sig)!.add(effects);
  }

  contents(e: Expr, pos: number, part = "*"): void {
    this.change(e, `${this.nameOf(present(inferType(e, this.ctx)))}.${part}`, pos);
  }

  /** `x = value;`, `o.f = value;`, `xs[i] = value;`. */
  assign(target: Expr, value: Expr, op: string, pos: number): void {
    if (target.kind === "MemberExpr") this.contents(target.object, pos, target.property);
    else if (target.kind === "IndexExpr") this.contents(target.object, pos);
    if (op !== "=") return;
    const p = this.place(target);
    if (!p) return;
    if (!p.path.some(x => x[0] === "[" || x === "*")) this.nodes.push({ kind: "kill", key: p.key, path: p.path });
    this.store(value, p);
  }

  declare(name: string, init: Expr | undefined): void {
    const key = this.keyOf(name);
    if (!key) return;
    this.nodes.push({ kind: "kill", key, path: [] });
    if (init) this.store(init, { key, name, path: [] });
  }

  /** x is another name of the place itself, not a copy: `let x = &mut xs[0]`, a loop variable. */
  rename(name: string, source: Expr | undefined, element = false): void {
    const key = this.keyOf(name), p = source && this.place(source);
    if (key && p) this.renames.set(key, element ? { ...p, path: [...p.path, "[]"] } : p);
  }

  call(e: CallExpr, fn: FnSig | undefined, writesReceiver: boolean, stores: boolean): void {
    const c = e.callee;
    const receiver = c.kind === "MemberExpr" ? c.object : undefined;
    const type = receiver && this.place(receiver) ? present(inferType(receiver, this.ctx)) : undefined;
    const own = c.kind === "MemberExpr" ? (receiver?.kind === "ThisExpr" ? this.ctx.currentClass : type && this.ctx.types.get(type.name))?.methods.get(c.property) : undefined;
    const sig = own ?? fn;
    const effects: Effects | undefined = sig && { sig, ...(own && c.kind === "MemberExpr" && { method: c.property }) };
    if (receiver && writesReceiver) {
      if (own && effects) this.change(receiver, effects, e.pos);
      else this.contents(receiver, e.pos);
    }
    e.args.forEach((a, i) => { if (effects && sig?.params[i]?.mode === "mut") this.change(a, effects, e.pos); });
    const holder = receiver && this.place(receiver);
    if (!holder) return;
    e.args.forEach((a, i) => {
      if (own ? own.receiver === "mut" && own.params[i]?.mode === "owned" : stores) this.store(a, { ...holder, path: [...holder.path, own ? "*" : "[]"] });
    });
  }

  /** The values that `e` shares with an existing place, copied into `to`. */
  private store(e: Expr, to: Place): void {
    const under = (part: string): Place => ({ ...to, path: [...to.path, part] });
    const share = (from: Place | undefined, type: Ty, target: Place): void => {
      if (!from || from.key === target.key || !sharedValue(type, this.ctx) || this.ctx.types.get(type.name)?.parameter) return;
      this.copies++;
      this.nodes.push({ kind: "copy", from, to: target, type });
    };
    const elements = (list: Expr): void => {
      const from = this.place(list), item = present(inferType(list, this.ctx)).args.at(-1);
      if (from && item) share({ ...from, path: [...from.path, "[]"] }, item, under("[]"));
    };
    switch (e.kind) {
      case "ArrayExpr": e.items.forEach(item => item.value.kind === "SpreadExpr" ? elements(item.value.value) : this.store(item.value, under("[]"))); return;
      case "ObjectExpr": e.fields.forEach(f => this.store(f.value, under(f.name))); return;
      case "ObjectSpreadExpr":
        for (const part of e.parts) {
          if (!("spread" in part)) { this.store(part.value, under(part.name)); continue; }
          const from = this.place(part.spread), info = this.ctx.types.get(present(inferType(part.spread, this.ctx)).name);
          if (from) for (const [name, field] of info?.fields ?? []) share({ ...from, path: [...from.path, name] }, present(field.ty), under(name));
        }
        return;
      case "ConditionalExpr": this.store(e.then, to); this.store(e.else, to); return;
      case "BinaryExpr": if (e.op === "??" || e.op === "||") { this.store(e.left, to); this.store(e.right, to); } return;
      case "NewExpr":
        if (this.ctx.types.has(e.className)) e.args.forEach(a => this.store(a, under("*")));
        // new Set(list) shares the elements; new Uint8Array(bytes) copies the numbers.
        else if (e.className === "Set" || e.className === "Map") for (const a of e.args) a.kind === "ArrayExpr" ? this.store(a, to) : elements(a);
        return;
      case "CallExpr":
        if (e.callee.kind === "Identifier" && e.callee.name === "Some" && e.args[0]) return this.store(e.args[0], to);
        if (e.callee.kind === "MemberExpr" && ["slice", "filter", "concat", "toSorted", "toReversed"].includes(e.callee.property) &&
            inferType(e.callee.object, this.ctx).name === "Vec") return elements(e.callee.object);
    }
    if (e.kind === "Identifier" || e.kind === "MemberExpr" || e.kind === "IndexExpr" || e.kind === "CastExpr" || e.kind === "CallExpr")
      share(this.place(e), present(inferType(e, this.ctx)), to);
  }

  // ---------- control flow ----------

  /** Runs `path` and gives what it recorded. */
  private inside(path: () => void): Node[] {
    const outer = this.nodes;
    this.nodes = [];
    path();
    const found = this.nodes;
    this.nodes = outer;
    return found;
  }
  /** One path of a branch; `either` joins them. */
  record(path: () => void, into: unknown[]): void { into.push(this.inside(path)); }
  either(paths: unknown[], loop: boolean): void {
    this.nodes.push(loop ? { kind: "loop", body: paths[0] as Node[] } : { kind: "either", paths: paths as Node[][] });
  }
  leave(kind: "return" | "break" | "continue"): void { this.nodes.push({ kind }); }

  // ---------- the check ----------

  private effectsOf(from: Effects): Set<string> {
    const found = new Set<string>(), seen = new Set<FnSig>();
    const collect = (x: Effects): void => {
      if (typeof x === "string") { found.add(x); return; }
      if (seen.has(x.sig)) return;
      seen.add(x.sig);
      changes.get(x.sig)?.forEach(collect);
      // A method called through an interface: any class may run.
      if (x.method) for (const info of this.ctx.types.values()) {
        const other = info.traits.size || info.isTrait ? info.methods.get(x.method) : undefined;
        if (other) collect({ sig: other });
      }
    };
    collect(from);
    return found;
  }

  private nameOf(t: Ty): string {
    if (this.ctx.types.has(t.name)) return t.name;
    const generic = (x: Ty): boolean => !!this.ctx.types.get(x.name)?.parameter || x.args.some(generic);
    return generic(t) ? `${t.name}<?>` : renderType(t);
  }

  private changed(t: Ty, part: string, effects: Set<string>): boolean {
    const names = [this.nameOf(t), `${t.name}<?>`];
    if (part === "*") return [...effects].some(x => names.some(n => x.startsWith(n + ".")));
    return names.some(n => effects.has(`${n}.*`) || effects.has(`${n}.${part}`));
  }

  /** Does reading `path` of a value of type `t` show one of the changes? */
  private shows(t: Ty, path: string[], effects: Set<string>): boolean {
    t = present(t);
    for (const part of path) {
      if (part === "*") break;
      if (this.changed(t, part, effects)) return true;
      const next = part[0] === "[" ? t.args.at(-1) : this.ctx.types.get(t.name)?.fields.get(part)?.ty;
      if (!next) return false;
      t = present(next);
    }
    const seen = new Set<string>();
    const below = (x: Ty): boolean => {
      if (isCopy(x) || isString(x)) return false;
      const key = this.nameOf(x);
      if (seen.has(key)) return false;
      seen.add(key);
      if (this.changed(x, "*", effects)) return true;
      const info = this.ctx.types.get(x.name);
      const variants = [...info?.unionInfo?.variants.values() ?? []];
      return x.args.some(below) || [...info?.fields.values() ?? []].some(f => below(f.ty)) ||
        variants.some(v => (v.struct !== undefined && below({ name: v.struct, args: [] })) || [...v.fields.values()].some(f => below(f.ty))) ||
        (!!info?.isTrait && [...this.ctx.types.values()].some(other => other.traits.has(x.name) && below({ name: other.name, args: [] })));
    };
    return below(t);
  }

  /** `outlives`: the arguments that the caller sees after the call. */
  check(outlives: (object | undefined)[]): void {
    if (!this.copies) return;
    // A change with the reads that may follow it, or a read alone.
    interface Seen { read: Read; change?: Change }
    type State = Map<string, Seen>;
    const resolved = new Map<Change, Set<string>>();
    const effectsOf = (c: Change): Set<string> => resolved.get(c) ?? (resolved.set(c, this.effectsOf(c.effects)), resolved.get(c)!);
    const ids = new Map<object, number>();
    const id = (x: object): number => ids.get(x) ?? (ids.set(x, ids.size), ids.size - 1);
    const add = (state: State, seen: Seen): void => { state.set(`${id(seen.read)}:${seen.change ? id(seen.change) : ""}`, seen); };
    const join = (a: State, b: State): State => new Map([...a, ...b]);
    const atEnd: State = new Map();
    add(atEnd, { read: { kind: "read", key: this.self, name: THIS, path: [] } });
    for (const key of outlives) if (key) add(atEnd, { read: { kind: "read", key, name: (key as { name: string }).name, path: [] } });
    const found: { change: Change; copy: Copy; read: Read }[] = [];
    const walk = (nodes: Node[], after: State, onBreak: State, onContinue: State): State => {
      let state = new Map(after);
      for (const n of [...nodes].reverse()) switch (n.kind) {
        case "read": add(state, { read: n }); break;
        case "change": for (const s of [...state.values()]) if (!s.change && s.read.key !== n.key) add(state, { read: s.read, change: n }); break;
        case "kill": {
          const gone = (p: Place): boolean => p.key === n.key && p.path.length >= n.path.length && n.path.every((x, i) => p.path[i] === x);
          for (const [key, s] of state) if (gone(s.read) || (s.change && gone(s.change))) state.delete(key);
          break;
        }
        case "copy":
          for (const { read, change } of state.values()) if (change)
            for (const [a, b] of [[n.from, n.to], [n.to, n.from]] as const) {
              if (change.key !== a.key || read.key !== b.key || !comparable(change.path, a.path) || !comparable(read.path, b.path)) continue;
              const effects = effectsOf(change), rest = b.path.includes("*") ? [] : read.path.slice(b.path.length);
              if (this.shows(n.type, [], effects) && this.shows(n.type, rest, effects)) found.push({ change, copy: n, read });
            }
          break;
        case "either": state = n.paths.map(path => walk(path, state, onBreak, onContinue)).reduce(join, new Map()); break;
        case "loop": {
          const out = new Map(state);
          for (let size = -1; size !== state.size;) {
            size = state.size;
            state = join(state, walk(n.body, state, out, state));
          }
          break;
        }
        case "return": state = new Map(atEnd); break;
        case "break": state = new Map(onBreak); break;
        case "continue": state = new Map(onContinue); break;
      }
      return state;
    };
    walk(this.nodes, atEnd, atEnd, atEnd);
    const first = found.sort((a, b) => a.change.pos - b.change.pos)[0];
    if (!first) return;
    const { change, read } = first;
    fail(change.name === read.name ? `\`${read.name}\` holds a copy of a value that changes here` : `this changes a value that \`${change.name}\` and \`${read.name}\` share, and \`${read.name}\` would keep the old one`, change.pos,
      "read the value again after the change, change it before it is stored, or copy it on purpose: { ...value }, [...list]");
  }
}

const present = (t: Ty): Ty => t.name === "Option" && t.args[0] ? t.args[0] : t;
