// One object in two elements of one list: `xs[i] = xs[j]; xs[i].n = 9; console.log(xs[j].n);` prints 9 in
// JavaScript, and so does a change after `new Array(3).fill(row)`. rust-ts copies the object, so the other
// element would keep the old value. Such a change is refused when the list is read afterwards.
//
// An element that is replaced ends the sharing. The indices are only known at run time, so any element
// counts: a swap, an insertion sort and `xs[i] = xs[last]; xs.pop();` leave each object in one element.
import { fail, type FnSig } from "./context.js";
import type { Change, Node, Place } from "./staleCopies.js";
import type { Ty } from "./types.js";

/** Elements of a list, or the same field of them, that hold one value. */
export interface Twins { place: Place; type: Ty; made?: boolean }
interface Live extends Twins { changed?: { by: Change; names?: string[] } }
type State = Map<string, Live>;

export interface Rules {
  /** Would a value of this type, or the part at `path`, show the change? */
  shows(type: Ty, path: string[], change: Change): boolean;
  /** Does a function called here put other values in the lists of such values? */
  replaces(type: Ty, change: Change): boolean;
  comparable(a: string[], b: string[]): boolean;
  /** What a function leaves behind in its arguments. */
  twinsOf(sig: FnSig): { root: string; twins: Twins }[];
}

/** Walks `nodes` forwards. `found` gets each change that another element would not show; gives what is left at the end. */
export function followTwins(nodes: Node[], outlives: Set<object>, rules: Rules, found: (change: Change, twins: Twins) => void): Twins[] {
  const ids = new Map<object, number>();
  const id = (x: object): number => ids.get(x) ?? (ids.set(x, ids.size), ids.size - 1);
  const add = (state: State, t: Live): void => {
    state.set([id(t.place.key), ...t.place.path, "~", t.changed ? id(t.changed.by) : "", ...t.changed?.names ?? []].join("/"), t);
  };
  const join = (...states: State[]): State => new Map(states.flatMap(s => [...s]));
  const touches = (t: Live, p: Place): boolean => t.place.key === p.key && rules.comparable(t.place.path, p.path);
  const clear = (state: State, p: Place): void => {
    for (const [k, t] of [...state]) if (touches(t, p) && p.path.length <= t.place.path.length) state.delete(k);
  };
  /** The element, as the program writes it: `xs[i]` read after a change of `xs[i]` shows it. */
  const namesOf = (t: Live, p: Place): string[] | undefined => {
    const names = p.names?.slice(0, t.place.path.length);
    return names?.length === t.place.path.length && !names.includes("[]") ? names : undefined;
  };
  const atEnd: State[] = [];

  const walk = (list: Node[], before: State, breaks: State[], continues: State[]): State => {
    let state = new Map(before);
    for (const [i, n] of list.entries()) {
      switch (n.kind) {
        case "twins": add(state, n.twins); break;
        case "copy":
          // `const g = new Array(2).fill(row); return g;`
          for (const t of [...state.values()]) {
            const { path } = t.place, { from, to } = n;
            if (t.place.key === from.key && from.path.length < path.length && from.path.every((x, k) => x === path[k]))
              add(state, { ...t, changed: undefined, place: { ...to, path: [...to.path, ...path.slice(from.path.length)], names: undefined } });
          }
          break;
        case "put": case "kill": clear(state, { key: n.key, name: "", path: n.path }); break;
        case "call":
          for (const { root, twins } of rules.twinsOf(n.sig)) {
            const at = n.places.get(root);
            if (at) add(state, { ...twins, place: { ...at, path: [...at.path, ...twins.place.path], names: undefined } });
          }
          break;
        case "change":
          for (const [k, t] of [...state]) {
            if (!touches(t, n)) continue;
            if (n.path.length < t.place.path.length && rules.replaces(t.type, n)) { state.delete(k); continue; }
            if (rules.shows(t.type, n.path.slice(t.place.path.length), n)) add(state, { ...t, changed: { by: n, names: namesOf(t, n) } });
          }
          break;
        case "read":
          if (takesOut(list, i, n)) break;
          for (const t of state.values()) {
            if (!t.changed || !touches(t, n) || !rules.shows(t.type, n.path.slice(t.place.path.length), t.changed.by)) continue;
            const names = namesOf(t, n);
            if (!names || names.join("/") !== t.changed.names?.join("/")) found(t.changed.by, t);
          }
          break;
        case "either": state = join(...n.paths.map(path => walk(path, state, breaks, continues))); break;
        case "loop": {
          const out: State[] = [];
          for (let size = -1; size !== state.size;) {
            size = state.size;
            const again: State[] = [];
            again.push(walk(n.body, state, out, again));
            // The index may be another one at the next turn.
            for (const t of join(...again).values()) add(state, t.changed ? { ...t, changed: { by: t.changed.by } } : t);
          }
          state = join(state, ...out);
          // `while (xs.length > n) xs.pop();` drops the elements that are left over.
          for (const x of n.body) if (x.kind === "kill" && x.moved) clear(state, { key: x.key, name: "", path: x.path });
          break;
        }
        case "return": atEnd.push(state); state = new Map(); break;
        case "break": breaks.push(state); state = new Map(); break;
        case "continue": continues.push(state); state = new Map(); break;
      }
    }
    return state;
  };
  atEnd.push(walk(nodes, new Map(), atEnd, atEnd));

  const left = [...join(...atEnd).values()].filter(t => outlives.has(t.place.key));
  for (const t of left) if (t.changed) found(t.changed.by, t);
  return left.map(({ place, type, made }) => ({ place, type, made }));
}

/** The read that `xs.pop();` does itself: the element leaves the list, and nothing reads it. */
function takesOut(list: Node[], at: number, read: Place): boolean {
  let next = at + 1;
  while (["change", "read"].includes(list[next]?.kind ?? "")) next++;
  const end = list[next];
  return end?.kind === "kill" && !!end.moved && !end.used && end.key === read.key && read.path.length < end.path.length && list.slice(at, next).every(n => n.kind !== "read" || n.key === read.key && n.path.length < end.path.length);
}

/** Refuses the first change that another element would not show. */
export function refuseTwins(found: { change: Change; twins: Twins }[], spell: (p: Place) => string): void {
  const first = found.sort((a, b) => a.change.pos - b.change.pos)[0];
  if (!first) return;
  const { place, made } = first.twins;
  fail(`this changes a value that several elements share (\`${spell(place)}\`), and the others would keep the old one`, first.change.pos,
    made ? "make one value for each element, in a loop: for (let i = 0; i < n; i++) list.push([...])"
      : "replace the other element first, or copy the value on purpose: new Task(...) for a class, { ...value } for an interface, [...list]");
}
