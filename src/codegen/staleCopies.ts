// Two names for one value: `const x = xs[0]; xs[0].n = 9; console.log(x.n);` prints 9 in JavaScript.
// rust-ts copies the value, so x would keep the old one. The same goes for a value stored in a list
// and changed afterwards (`xs.push(a); a.n = 5;`). Such a program is refused: a change through one
// name must not be followed by a read through the other one. The two names can be parts of one object
// (`this.last = p; this.all.push(p);`), and a function can leave them behind (`sharesOf`).
//
// The ownership pass records what a function does in order (reads, changes, copies); `check` walks
// this record backwards once the passing modes are known.
import type { ArrowExpr, CallExpr, Expr } from "../ast.js";
import { isNonNull } from "../nonNull.js";
import { isConstant, type ConstantKey } from "./constantPlaces.js";
import { fail, type Ctx, type FnSig, type TypeInfo } from "./context.js";
import { inferType } from "./expr.js";
import { chosenPlace, resultPlace, sharedValue } from "./mutableReturns.js";
import { followTwins, refuseTwins, type Rules, type Twins } from "./slotCopies.js";
import { storedCallee } from "./storedFunctions.js";
import { captures } from "./timers.js";
import { holdsFunction, isCopy, isString, renderType, type Ty } from "./types.js";

/** `xs[0].tags` → root `xs`, path `[0]`, `tags`. `[]` is any element, `*` any part. */
export interface Place { key: object; name: string; path: string[]; /** The path as it is written: `[i + 1]`. */ names?: string[] }
interface Read extends Place { kind: "read" }
export interface Change extends Place { kind: "change"; effects: Effects; pos: number }
/** `when`: only if an arrow function of the program returns a part of what it captured, with this type. */
interface Copy { kind: "copy"; from: Place; to: Place; type: Ty; when?: string }
/** A call: its function may leave one value in two of these places. */
interface Call { kind: "call"; sig: FnSig; places: Map<string, Place> }
/** `moved`: an element leaves its list, and what the function stored of it elsewhere is no longer shared.
 * Otherwise a new value; `holder` is its class, when its methods may have left one value in two fields. */
interface Kill { kind: "kill"; key: object; path: string[]; holder?: TypeInfo; moved?: boolean; /** The program uses the element taken out. */ used?: boolean }
/** Any element is replaced (`put`), or several elements hold one value (`twins`): see slotCopies.ts. */
interface Put { kind: "put"; key: object; path: string[] }
export type Node = Put | { kind: "twins"; twins: Twins } | Read | Change | Copy | Call | Kill | { kind: "either"; paths: Node[][] }
  | { kind: "loop"; body: Node[] } | { kind: "return" } | { kind: "break" | "continue"; levels: number };

/** What an arrow function does when it is called, and where its results go. */
interface Body { params: (object | undefined)[]; nodes: Node[]; result: object }

const THIS = "this";
/** The value that a function returns, among its arguments. */
const RESULT = "return";
/** Fields changed here (`Task.minutes`, `Vec<i32>.*`), or by a function with this signature. */
type Effects = string | { sig: FnSig; method?: string };
/** What a function changes in its arguments. */
const changes = new WeakMap<FnSig, Set<Effects>>();
/** What a method of the runtime changes in its receiver (urls.ts). */
export const describeChanges = (sig: FnSig, effects: string[]): void => void changes.set(sig, new Set(effects));
/** Two places reached from the arguments of a function that hold one value when it ends. */
interface Share { a: End; b: End; type: Ty }
/** `constant`: in a module constant, the same place for every function (constantPlaces.ts). */
interface End { root: string; path: string[]; constant?: ConstantKey }
const flowOf = new WeakMap<FnSig, CopyFlow>();
const shareCache = new WeakMap<FnSig, Share[]>();
const twinCache = new WeakMap<FnSig, { root: string; twins: Twins }[]>();
/** Any part, or any change. */
const ANY = "*";
/** The path of a value that contains itself stops growing here. */
const DEEPEST = 5;
const cut = (path: string[]): string[] => path.length > DEEPEST ? [...path.slice(0, DEEPEST), ANY] : path;
/** `this.items[0].n` */
const spell = (p: Place): string => p.path.reduce((text, x) => x[0] === "[" ? text + x : x === ANY ? text : `${text}.${x}`, p.name);

const samePart = (a: string, b: string): boolean => a === b || a === "*" || b === "*" || (a === "[]" && b[0] === "[") || (b === "[]" && a[0] === "[");
function comparable(a: string[], b: string[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === "*" || b[i] === "*") return true;
    if (!samePart(a[i]!, b[i]!)) return false;
  }
  return true;
}

/** `[0]`, or `[]` for an index that only the program knows. */
export const indexPart = (i: Expr | undefined): string => i?.kind === "Literal" ? `[${String(i.value)}]` : "[]";

export class CopyFlow {
  private nodes: Node[] = [];
  private readonly renames = new Map<object, Place>();
  private readonly self = {};
  private readonly returned = {};
  /** The functions of the program called so far, and the calls whose result is dropped. */
  private readonly callees = new Map<Expr, FnSig>();
  private readonly dropped = new Set<Expr>();
  /** The places of the arguments of a call, for what its result shares with them. */
  private readonly given = new Map<Expr, Map<string, Place>>();

  constructor(private readonly ctx: Ctx, private readonly sig: FnSig | undefined, private readonly keyOf: (name: string) => { param?: unknown; constant?: string } | undefined) {
    if (!sig) return;
    changes.set(sig, new Set());
    flowOf.set(sig, this);
    shareCache.delete(sig);
    twinCache.delete(sig);
  }

  /** `this` and the parameters. `outlives`: the caller sees the argument after the call. */
  private roots: { key: object; name: string; outlives: boolean; holder?: TypeInfo }[] = [];
  /** The body of a function kept in a variable, which runs at each call. */
  private readonly bodies = new Map<object, Body>();
  private lastBody?: Body;
  /** The arrow functions whose body is being recorded: where their results go. */
  private readonly frames: object[] = [];
  private readonly made = new Map<Expr, Body>();
  /** Where the results of the arrow functions that run in place go. */
  private readonly callbacks = new Map<Expr, object>();
  /** For a variable that holds functions: the arrows stored there, the arguments given to a function
   * that returned it, and the place of the results of its calls. */
  private readonly held = new Map<object, { arrows: Set<Body>; given: Place[]; unknown: boolean; result: object }>();

  enter(params: { name: string; ty: Ty; mode?: string }[], cls: TypeInfo | undefined): void {
    this.roots = [{ key: this.self, name: THIS, outlives: true, ...(cls && cls.ctor !== this.sig && { holder: cls }) }];
    if (this.sig) this.roots.push({ key: this.returned, name: RESULT, outlives: false });
    for (const p of params) {
      const key = this.keyOf(p.name);
      if (key) this.roots.push({ key, name: p.name, outlives: p.mode === "mut", holder: this.ctx.types.get(present(p.ty).name) });
    }
  }

  /** The body of an arrow function; `params` is asked while they are in scope. */
  arrow(body: () => void, params: string[], arrow: ArrowExpr): void {
    let keys: (object | undefined)[] = [];
    const result = {};
    this.frames.push(result);
    const nodes = this.inside(() => { body(); keys = params.map(p => this.keyOf(p)); });
    this.frames.pop();
    for (const key of keys) if (key) this.nodes.push({ kind: "kill", key, path: [] });
    this.nodes.push(...nodes);
    this.lastBody = { params: keys, nodes, result };
    this.made.set(arrow, this.lastBody);
    // Does it return a part of a variable of the program?
    const outside = new Set<object>(captures(arrow, this.ctx, undefined).flatMap(([name]) => this.keyOf(name) ?? []));
    const copies = flat(nodes).filter((n): n is Copy => n.kind === "copy");
    if (copies.some(n => outside.has(n.from.key))) for (const n of copies) if (n.to.key === result) this.ctx.sharingArrows.add(this.nameOf(n.type));
  }

  /** The body of an arrow function that runs in place, as in `xs.map(x => x)`. */
  callback(arrow: ArrowExpr, body: () => void): void {
    const result = {};
    this.callbacks.set(arrow, result);
    this.frames.push(result);
    body();
    this.frames.pop();
  }

  /** `return value;` in an arrow function, or its expression. */
  arrowResult(value: Expr): void {
    const key = this.frames.at(-1);
    if (key) this.store(value, { key, name: RESULT, path: [] });
  }

  /** The variable or the field whose function is called: `get()`, `handlers[0]()`, `this.byName.get(x)!()`. */
  private calledFunction(e: CallExpr): { place: Place; type: Ty } | undefined {
    const c = e.callee;
    if (c.kind === "Identifier" ? !this.ctx.lookup(c.name) : !storedCallee(e, this.ctx)) return undefined;
    const t = present(inferType(c, this.ctx)), place = this.place(c), type = t.name === "Fn" ? present(t.args.at(-1)!) : undefined;
    return place && type && sharedValue(type, this.ctx) ? { place, type } : undefined;
  }

  private holderOf(key: object) {
    const known = this.held.get(key) ?? { arrows: new Set<Body>(), given: [], unknown: false, result: {} };
    this.held.set(key, known);
    return known;
  }

  /** The object that a kept function returns is the one that it captured, not a copy. */
  private callKept(e: CallExpr): void {
    const called = this.calledFunction(e);
    if (!called) return;
    const { place, type } = called, holder = this.holderOf(place.key);
    const to: Place = { key: holder.result, name: place.name, path: [] };
    for (const body of holder.arrows) {
      body.params.forEach((key, i) => { if (key && e.args[i]) this.store(e.args[i]!, { key, name: (key as { name: string }).name, path: [] }); });
      this.nodes.push(...flat(body.nodes).filter(n => n.kind === "read" || n.kind === "copy"));
      this.nodes.push({ kind: "copy", from: { key: body.result, name: place.name, path: [] }, to, type });
    }
    if (holder.arrows.size && !holder.unknown) return;
    const when = this.nameOf(type);
    for (const from of [place, ...holder.given]) this.nodes.push({ kind: "copy", from: { ...from, path: [...from.path, ANY] }, to, type, when });
  }

  place(e: Expr): Place | undefined {
    const inside = (p: Place | undefined, part: string, name = part): Place | undefined => p && { ...p, path: [...p.path, part], names: [...p.names ?? [], name] };
    switch (e.kind) {
      case "Identifier": {
        const key = this.ctx.lookup(e.name) && this.keyOf(e.name);
        return key ? this.renames.get(key) ?? { key, name: e.name, path: [] } : undefined;
      }
      case "ThisExpr": return { key: this.self, name: THIS, path: [] };
      case "MemberExpr": return inside(this.place(e.object), e.property);
      case "IndexExpr": return inside(this.place(e.object), indexPart(e.index), written(e.index));
      case "CastExpr": return this.place(e.value);
      case "BinaryExpr": return e.op === "??=" ? this.place(e.left) : undefined; // (r[key] ??= []).push(x)
      case "CallExpr": {
        const kept = this.calledFunction(e);
        if (kept) return { key: this.holderOf(kept.place.key).result, name: kept.place.name, path: [] };
        if (chosenPlace(e, this.ctx) && e.callee.kind === "MemberExpr")
          return inside(this.place(e.callee.object), ["get", "at"].includes(e.callee.property) ? indexPart(e.args[0]) : "[]");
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
    if (!p.path.some(x => x === "[]" || x === ANY)) this.nodes.push({ kind: "kill", key: p.key, path: p.path });
    this.nodes.push({ kind: "put", key: p.key, path: p.path });
    this.store(value, p);
  }

  declare(name: string, init: Expr | undefined): void {
    const key = this.keyOf(name);
    if (!key) return;
    const own = init?.kind === "NewExpr" ? this.ctx.types.get(init.className) : undefined;
    const holder = own || !init ? undefined : this.ctx.types.get(present(inferType(init, this.ctx)).name);
    this.nodes.push({ kind: "kill", key, path: [], ...(holder && { holder }) });
    if (own?.ctor) this.nodes.push({ kind: "call", sig: own.ctor, places: new Map([[THIS, { key, name, path: [] }]]) });
    if (init?.kind === "ArrowExpr" && this.lastBody) {
      this.bodies.set(key, this.lastBody);
      this.holderOf(key).arrows.add(this.lastBody);
    }
    if (init && init.kind !== "ArrowExpr") this.store(init, { key, name, path: [] });
  }

  /** `return value;` */
  result(value: Expr): void { this.store(value, { key: this.returned, name: RESULT, path: [] }); }
  /** `xs.pop();` */
  unused(e: Expr): void { this.dropped.add(e); }

  /** x is another name of the place itself, not a copy: `let x = &mut xs[0]`, a loop variable. */
  rename(name: string, source: Expr | undefined, element = false): void {
    const key = this.keyOf(name), p = source && this.place(source);
    if (key && p) this.renames.set(key, element ? { ...p, path: [...p.path, "[]"], names: [...p.names ?? [], "[]"] } : p);
    // Another value at each turn of the loop.
    else if (key) this.nodes.push({ kind: "kill", key, path: [] });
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
    if (holder && !own && c.kind === "MemberExpr" && ["splice", "shift", "pop", "delete", "clear"].includes(c.property))
      this.nodes.push({ kind: "kill", key: holder.key, path: [...holder.path, "[]"], moved: true, used: !this.dropped.has(e) });
    if (sig) {
      this.callees.set(e, sig);
      const places = new Map<string, Place>(holder ? [[THIS, holder]] : []);
      e.args.forEach((a, i) => {
        const p = sig.params[i] && this.place(a);
        if (p) places.set(sig.params[i]!.name, p);
      });
      this.given.set(e, places);
      this.nodes.push({ kind: "call", sig, places });
    }
    if (c.kind === "Identifier" && this.ctx.lookup(c.name)) this.read(c, []);
    const body = c.kind === "Identifier" && this.ctx.lookup(c.name) ? this.bodies.get(this.keyOf(c.name)!) : undefined;
    if (body) {
      body.params.forEach((key, i) => {
        if (key && e.args[i]) this.store(e.args[i]!, { key, name: (key as { name: string }).name, path: [] });
      });
      this.nodes.push(...body.nodes);
    }
    this.callKept(e);
    if (!holder) return;
    if (!own && c.kind === "MemberExpr" && c.property === "fill") this.fill(e, holder);
    e.args.forEach((a, i) => {
      if (own ? own.receiver === "mut" && own.params[i]?.mode === "owned" : stores) this.store(a, { ...holder, path: [...holder.path, own ? "*" : "[]"] });
    });
  }

  /** The values that `e` shares with an existing place, copied into `to`. */
  private store(e: Expr, to: Place): void {
    const under = (part: string): Place => ({ ...to, path: [...to.path, part] });
    const share = (from: Place | undefined, type: Ty, target: Place): void => {
      if (!from || !sharedValue(type, this.ctx) || this.ctx.types.get(type.name)?.parameter) return;
      if (from.key === target.key && comparable(from.path, target.path)) {
        // `xs[i] = xs[j]`: one object in two elements.
        if (from.path.length === target.path.length && from.path.some((x, i) => x[0] === "[" && from.names?.[i] !== target.names?.[i]))
          this.nodes.push({ kind: "twins", twins: { place: { ...target, path: from.path.map((x, i) => x[0] === "[" ? "[]" : target.path[i]!) }, type } });
        return;
      }
      this.nodes.push({ kind: "copy", from, to: target, type });
    };
    const elements = (list: Expr): void => {
      // [...xs.filter(f)], Array.from(m.values()), Object.values(r)
      if (list.kind === "CallExpr" && !this.place(list)) {
        const source = valuesOf(list);
        return source ? elements(source) : this.store(list, to);
      }
      const from = this.place(list), item = present(inferType(list, this.ctx)).args.at(-1);
      if (from && item) share({ ...from, path: [...from.path, "[]"] }, item, under("[]"));
    };
    switch (e.kind) {
      case "ArrayExpr": e.items.forEach(item => item.value.kind === "SpreadExpr" ? elements(item.value.value) : this.store(item.value, under("[]"))); return;
      case "ObjectExpr": e.fields.forEach(f => this.store(f.value, under(f.name))); return;
      case "ObjectSpreadExpr":
        for (const [i, part] of e.parts.entries()) {
          if (!("spread" in part)) { this.store(part.value, under(part.name)); continue; }
          const from = this.place(part.spread), info = this.ctx.types.get(present(inferType(part.spread, this.ctx)).name);
          // { ...p, tags: [...p.tags] }: the new object has its own tags.
          const replaced = new Set(e.parts.slice(i + 1).flatMap(next => "spread" in next ? [] : [next.name]));
          if (from) for (const [name, field] of info?.fields ?? []) if (!replaced.has(name)) share({ ...from, path: [...from.path, name] }, present(field.ty), under(name));
        }
        return;
      // A stored function owns a copy of what it reads (storedFunctions.ts).
      case "ArrowExpr":
        if (this.made.has(e)) this.holderOf(to.key).arrows.add(this.made.get(e)!);
        for (const [name, v] of captures(e, this.ctx, undefined)) share(this.place({ kind: "Identifier", name, pos: e.pos }), present(v.ty), under(ANY));
        return;
      case "ConditionalExpr": this.store(e.then, to); this.store(e.else, to); return;
      case "BinaryExpr": if (e.op === "??" || e.op === "||") { this.store(e.left, to); this.store(e.right, to); } return;
      case "NewExpr":
        if (this.ctx.types.has(e.className)) e.args.forEach(a => this.store(a, under("*")));
        // new Set(list) shares the elements; new Uint8Array(bytes) copies the numbers.
        else if (e.className === "Set" || e.className === "Map") for (const a of e.args) a.kind === "ArrayExpr" ? this.store(a, to) : elements(a);
        return;
      case "CallExpr":
        if (e.callee.kind === "MemberExpr" && e.callee.property === "fill" && e.callee.object.kind === "NewExpr") this.fill(e, to);
        if (this.callees.get(e)?.ret.name === "Fn") {
          for (const a of e.args) {
            const from = this.place(a), type = present(inferType(a, this.ctx));
            share(from, type, under(ANY));
            if (from && sharedValue(type, this.ctx)) this.holderOf(to.key).given.push(from);
          }
          this.holderOf(to.key).unknown = true;
          return;
        }
        if (this.callees.has(e)) this.nodes.push({ kind: "call", sig: this.callees.get(e)!, places: new Map([...this.given.get(e) ?? [], [RESULT, to]]) });
        if (e.callee.kind === "Identifier" && e.callee.name === "Some" && e.args[0]) return this.store(e.args[0], to);
        const source = valuesOf(e);
        if (source) return elements(source);
        if (e.callee.kind === "MemberExpr" && SAME_ELEMENTS.has(e.callee.property) && inferType(e.callee.object, this.ctx).name === "Vec") {
          const added = e.callee.property === "concat" ? e.args : e.callee.property === "with" ? e.args.slice(1) : e.callee.property === "toSpliced" ? e.args.slice(2) : [];
          for (const a of added) a.kind === "SpreadExpr" ? elements(a.value) : present(inferType(a, this.ctx)).name === "Vec" && e.callee.property === "concat" ? elements(a) : this.store(a, under("[]"));
          return elements(e.callee.object);
        }
        // xs.map(x => x): what the arrow function returned.
        const mapped = e.callee.kind === "MemberExpr" && e.callee.property === "map" && e.args[0] && this.callbacks.get(e.args[0]);
        const item = mapped && present(inferType(e, this.ctx)).args.at(-1);
        if (mapped && item) return share({ key: mapped, name: RESULT, path: [] }, present(item), under("[]"));
    }
    if (holdsFunction(inferType(e, this.ctx))) this.holderOf(to.key).unknown = true;
    if (e.kind === "Identifier" || e.kind === "MemberExpr" || e.kind === "IndexExpr" || e.kind === "CastExpr" || e.kind === "CallExpr")
      share(this.place(e), present(inferType(e, this.ctx)), to);
  }

  /** `fill(row)` puts one value in every element. */
  private fill(e: CallExpr, list: Place): void {
    const type = e.args[0] && present(inferType(e.args[0], this.ctx));
    if (type && sharedValue(type, this.ctx) && !this.ctx.types.get(type.name)?.parameter)
      this.nodes.push({ kind: "twins", twins: { place: { ...list, path: [...list.path, "[]"] }, type, made: true } });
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
  leave(kind: "return" | "break" | "continue", levels = 0): void { this.nodes.push(kind === "return" ? { kind } : { kind, levels }); }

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
    if (effects.has(ANY)) return true;
    const names = [this.nameOf(t), `${t.name}<?>`];
    if (part === "*") return [...effects].some(x => names.some(n => x.startsWith(n + ".")));
    return names.some(n => effects.has(`${n}.*`) || effects.has(`${n}.${part}`));
  }

  private partType(t: Ty, part: string): Ty | undefined {
    const next = part[0] === "[" ? t.args.at(-1) : this.ctx.types.get(t.name)?.fields.get(part)?.ty;
    return next && present(next);
  }

  /** Does reading `path` of a value of type `t` show one of the changes? */
  private shows(t: Ty, path: string[], effects: Set<string>): boolean {
    t = present(t);
    for (const part of path) {
      if (part === "*") break;
      if (this.changed(t, part, effects)) return true;
      const next = this.partType(t, part);
      if (!next) return false;
      t = next;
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

  // ---------- one value in two places ----------

  /** The copies that a call, or the class of an object, brings here. */
  private copiesAt(n: Node): Copy[] {
    const at = (places: Map<string, Place>, { root, path, constant }: End): Place | undefined => {
      const p = constant ? { key: constant, name: constant.constant, path: [] } : places.get(root);
      return p && { ...p, path: cut([...p.path, ...path]) };
    };
    if (n.kind === "call") return sharesOf(n.sig).flatMap(s => {
      const from = at(n.places, s.a), to = at(n.places, s.b);
      return from && to && !(from.key === to.key && comparable(from.path, to.path)) ? [{ kind: "copy" as const, from, to, type: s.type }] : [];
    });
    if (n.kind !== "kill" || !n.holder) return [];
    const places = new Map<string, Place>([[THIS, { key: n.key, name: THIS, path: [] }]]);
    const here = (x: End): boolean => x.root === THIS || !!x.constant;
    return [...n.holder.ctor ? [n.holder.ctor] : [], ...n.holder.methods.values()].flatMap(sharesOf)
      .filter(s => here(s.a) && here(s.b))
      .map(s => ({ kind: "copy", from: at(places, s.a)!, to: at(places, s.b)!, type: s.type }));
  }

  /** The places of the arguments that hold one value when the function ends. */
  shares(): Share[] {
    const found = new Map<string, Share>();
    const roots = new Map(this.roots.map(r => [r.key, r.name]));
    this.run(this.nodes, true, (a, b, type) => {
      const end = ({ key, path }: Place): End => isConstant(key) ? { root: key.root, path, constant: key } : { root: roots.get(key)!, path };
      const x = end(a), y = end(b);
      found.set([x.root, ...x.path, "~", y.root, ...y.path].join("/"), { a: x, b: y, type });
    });
    return [...found.values()];
  }

  /** The lists of the arguments with one value in several elements when the function ends. */
  twins(found: (change: Change, twins: Twins) => void = () => {}): { root: string; twins: Twins }[] {
    const rules: Rules = {
      comparable,
      shows: (type, path, change) => this.shows(type, path, this.effectsOf(change.effects)),
      replaces: (type, change) => typeof change.effects !== "string" && this.changed({ name: "Vec", args: [type] }, "*", this.effectsOf(change.effects)),
      twinsOf,
    };
    const outer = new Map(this.roots.filter(r => r.outlives).map(r => [r.key, r.name]));
    if (this.sig && this.ctx.currentClass?.ctor === this.sig) outer.set(this.self, THIS);
    outer.set(this.returned, RESULT);
    return followTwins(this.nodes, new Set(outer.keys()), rules, found).map(twins => ({ root: outer.get(twins.place.key)!, twins }));
  }

  check(): void {
    const twins: { change: Change; twins: Twins }[] = [];
    this.twins((change, t) => twins.push({ change, twins: t }));
    refuseTwins(twins, spell);
    const start: Node[] = this.roots.flatMap(r => r.holder ? [{ kind: "kill" as const, key: r.key, path: [], holder: r.holder }] : []);
    const found: { change: Change; read: Place; own: boolean }[] = [];
    this.run([...start, ...this.nodes], false, (_a, b, _t, change) => found.push({ change: change!, read: b, own: change!.key === b.key }));
    const first = found.sort((a, b) => a.change.pos - b.change.pos)[0];
    if (!first) return;
    const { change, read, own } = first;
    const [changed, kept] = own ? [spell(change), spell(read)] : [change.name, read.name];
    fail(changed === kept ? `\`${kept}\` holds a copy of a value that changes here` : `this changes a value that \`${changed}\` and \`${kept}\` share, and \`${kept}\` would keep the old one`, change.pos,
      "read the value again after the change, change it before it is stored, or copy it on purpose: { ...value }, [...list]");
  }

  /** Walks `nodes` backwards. `report` gets each change that a copy read later would not show; with `probe`, each pair of places of the arguments that share a value. */
  private run(nodes: Node[], probe: boolean, report: (changed: Place, kept: Place, type: Ty, change?: Change) => void): void {
    const brought = new Map<Node, Copy[]>();
    const used = (n: Copy): boolean => !n.when || this.ctx.sharingArrows.has(n.when);
    let any = false;
    const prepare = (list: Node[]): void => list.forEach(n => {
      if (n.kind === "either") return n.paths.forEach(prepare);
      if (n.kind === "loop") return prepare(n.body);
      if (n.kind === "copy" && used(n)) any = true;
      const copies = this.copiesAt(n);
      if (copies.length) { any = true; brought.set(n, copies); }
    });
    prepare(nodes);
    if (!any) return;
    // Any function may read a module constant later.
    const roots = [...this.roots, ...constantsOf(nodes, brought)];

    /** A place without the parts replaced since. */
    interface Spot extends Place { dead?: string[][] }
    /** A change with a read that may follow it, or a read alone. `through` and `shown` are the places where they were seen first. */
    interface Seen { read: Spot; change?: Spot; origin?: Change; through?: Place; shown?: Place }
    type State = Map<string, Seen>;
    const resolved = new Map<Change, Set<string>>();
    const effectsOf = (c?: Change): Set<string> => {
      if (!c) return new Set([ANY]);
      if (!resolved.has(c)) resolved.set(c, this.effectsOf(c.effects));
      return resolved.get(c)!;
    };
    const ids = new Map<object, number>();
    const id = (x: object): number => ids.get(x) ?? (ids.set(x, ids.size), ids.size - 1);
    const text = (p?: Spot): string => p ? `${id(p.key)}/${p.path.join("/")}!${(p.dead ?? []).map(d => d.join("/")).sort().join("!")}` : "";
    const add = (state: State, s: Seen): void => {
      const key = [text(s.read), text(s.change), s.origin ? id(s.origin) : "", text(s.through), text(s.shown)].join(":");
      if (!state.has(key)) state.set(key, s);
    };
    const join = (a: State, b: State): State => new Map([...a, ...b]);
    const starts = (path: string[], head: string[]): boolean => path.length >= head.length && head.every((x, i) => path[i] === x || (x === "[]" && path[i]![0] === "["));
    const meets = (s: Spot, p: Place): boolean => s.key === p.key && comparable(s.path, p.path) && !s.dead?.some(d => starts(p.path, d));
    /** `p`, with the index that `s` gives: `xs[0]` for `xs[]`. */
    const narrow = (s: Place, p: Place): Place => ({ ...p, path: p.path.map((x, i) => x === "[]" ? s.path[i] ?? x : x) });
    /** The place `seen`, known now as `now`, down to the part that `at` names. */
    const down = (seen: Place, now: Place, at: Place): Place => ({ ...seen, path: cut([...seen.path, ...at.path.slice(now.path.length)]) });
    /** With `probe`: the two places at the same depth, and the type of the value that they share. */
    const meeting = (s: Seen, a: Place, b: Place, type: Ty): [Place, Place, Ty] => {
      const more = s.change!.path.slice(a.path.length), rest = s.read.path.slice(b.path.length);
      const all = more.length > rest.length ? more : rest;
      const x = down(s.through ?? s.change!, s.change!, a), y = down(s.shown ?? s.read, s.read, b);
      return [{ ...x, path: [...x.path, ...all.slice(more.length)] }, { ...y, path: [...y.path, ...all.slice(rest.length)] },
        all.reduce((t, part) => this.partType(t, part) ?? t, type)];
    };
    /** The value of `to` came from `from`: the same part of it there. */
    const before = (s: Spot, n: Copy): Spot => ({ ...n.from, path: cut([...n.from.path, ...n.to.path.includes(ANY) ? [] : s.path.slice(n.to.path.length)]) });
    const exact = (p: Place): boolean => !p.path.some(x => x === "[]" || x === ANY);

    const atEnd: State = new Map();
    for (const r of roots) {
      if (!probe) { if (r.outlives) add(atEnd, { read: { ...r, path: [] } }); }
      else for (const other of roots) if (!isConstant(r.key) || !isConstant(other.key)) add(atEnd, { read: { ...r, path: [] }, change: { ...other, path: [] } });
    }
    const passCopy = (state: State, n: Copy): void => {
      for (const s of [...state.values()]) {
        const { read, change } = s;
        if (!change) continue;
        const effects = effectsOf(s.origin);
        if (!this.shows(n.type, [], effects)) continue;
        for (const [a, b] of [[n.from, n.to], [n.to, n.from]] as const) {
          if (!meets(change, a) || !meets(read, b)) continue;
          if (!this.shows(n.type, b.path.includes(ANY) ? [] : read.path.slice(b.path.length), effects)) continue;
          const [changed, kept, type] = probe ? meeting(s, a, b, n.type) : [s.through ?? change, s.shown ?? narrow(read, b), n.type];
          if (changed.key === kept.key && comparable(changed.path, kept.path)) continue;
          if (sharedValue(type, this.ctx)) report(changed, kept, type, s.origin);
        }
        // The value was in `from` before: another copy of it may have been made there.
        if (!exact(n.from)) continue;
        if (meets(read, n.to)) add(state, { ...s, read: before(read, n), shown: probe ? down(s.shown ?? read, read, n.to) : s.shown ?? narrow(read, n.to) });
        if (meets(change, n.to)) add(state, { ...s, change: before(change, n), through: probe ? down(s.through ?? change, change, n.to) : s.through ?? change });
      }
    };
    const kill = (state: State, key: object, path: string[]): void => {
      const gone = (p?: Place): boolean => !!p && p.key === key && starts(p.path, path);
      const without = (p: Spot): Spot => p.key === key && starts(path, p.path) && (p.dead?.length ?? 0) < 4 && !p.dead?.some(d => starts(path, d)) ? { ...p, dead: [...p.dead ?? [], path] } : p;
      for (const [k, s] of [...state]) {
        if (gone(s.read) || gone(s.change)) { state.delete(k); continue; }
        const read = without(s.read), change = s.change && without(s.change);
        if (read === s.read && change === s.change) continue;
        state.delete(k);
        add(state, { ...s, read, change });
      }
    };
    const walk = (list: Node[], after: State, loops: { onBreak: State; onContinue: State }[]): State => {
      let state = new Map(after);
      for (const n of [...list].reverse()) {
        brought.get(n)?.forEach(c => passCopy(state, c));
        switch (n.kind) {
          case "read": if (!probe) add(state, { read: { key: n.key, name: n.name, path: n.path } }); break;
          case "change":
            if (!probe) for (const s of [...state.values()]) {
              if (s.change || (s.read.key === n.key && (!n.path.length || (comparable(s.read.path, n.path) && s.read.path.length >= n.path.length)))) continue;
              add(state, { read: s.read, change: { key: n.key, name: n.name, path: n.path }, origin: n });
            }
            break;
          case "kill": if (!n.moved || probe) kill(state, n.key, n.path); break;
          case "copy": if (used(n)) passCopy(state, n); break;
          case "either": state = n.paths.map(path => walk(path, state, loops)).reduce(join, new Map()); break;
          case "loop": {
            const out = new Map(state);
            for (let size = -1; size !== state.size;) {
              size = state.size;
              state = join(state, walk(n.body, state, [...loops, { onBreak: out, onContinue: state }]));
            }
            break;
          }
          case "return": state = new Map(atEnd); break;
          case "break": state = new Map(loops.at(-1 - n.levels)?.onBreak ?? atEnd); break;
          case "continue": state = new Map(loops.at(-1 - n.levels)?.onContinue ?? atEnd); break;
        }
      }
      return state;
    };
    walk(nodes, atEnd, []);
  }
}

/** What a function leaves shared between its arguments, once its body is known. */
function sharesOf(sig: FnSig): Share[] {
  const known = shareCache.get(sig);
  if (known) return known;
  shareCache.set(sig, []);
  const found = flowOf.get(sig)?.shares() ?? [];
  shareCache.set(sig, found);
  return found;
}

function twinsOf(sig: FnSig): { root: string; twins: Twins }[] {
  const known = twinCache.get(sig);
  if (known) return known;
  twinCache.set(sig, []);
  const found = flowOf.get(sig)?.twins() ?? [];
  twinCache.set(sig, found);
  return found;
}

/** The nodes of every path. */
const flat = (nodes: Node[]): Node[] => nodes.flatMap(n => n.kind === "either" ? flat(n.paths.flat()) : n.kind === "loop" ? flat(n.body) : [n]);

/** The list methods whose result holds the elements of the list. */
const SAME_ELEMENTS = new Set(["slice", "filter", "concat", "toSorted", "toReversed", "toSpliced", "with", "sort", "reverse"]);

/** The collection whose values a new list holds: `Array.from(xs)` (also written `[...xs]`), `m.values()`, `Object.values(r)`. */
function valuesOf(e: CallExpr): Expr | undefined {
  const c = e.callee;
  if (c.kind !== "MemberExpr") return undefined;
  const owner = c.object.kind === "Identifier" ? c.object.name : "";
  if ((owner === "Array" && c.property === "from") || (owner === "Object" && c.property === "values")) return e.args.length === 1 ? e.args[0] : undefined;
  return c.property === "values" && !e.args.length ? c.object : undefined;
}

/** The module constants whose values these nodes copy. */
function constantsOf(nodes: Node[], brought: Map<Node, Copy[]>): { key: object; name: string; outlives: boolean }[] {
  const found = new Map<object, { key: object; name: string; outlives: boolean }>();
  for (const n of flat(nodes)) for (const c of n.kind === "copy" ? [n] : brought.get(n) ?? [])
    for (const p of [c.from, c.to]) if (isConstant(p.key) && !found.has(p.key)) found.set(p.key, { key: p.key, name: p.name, outlives: true });
  return [...found.values()];
}

/** An index as text, whatever its place in the source. */
const written = (e: Expr): string => JSON.stringify(e, (k, v: unknown) => k === "pos" || k === "end" ? undefined : v);

const present = (t: Ty): Ty => t.name === "Option" && t.args[0] ? t.args[0] : t;
