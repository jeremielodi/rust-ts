// Short forms that give a value:
//
//   user["name"]            →  user.name            a field read by its name in a text
//   const id = this.next++  →  { let before = self.next; self.next += 1; before }
//   xs[++i]                 →  xs[{ i += 1; i } as usize]
//   const city = user && user.city   (user: User | undefined)
//                           →  the value of user ? user.city : undefined
import type { AssignExpr, BinaryExpr, Expr, Program } from "../ast.js";
import { fail, type Ctx } from "./context.js";
import { emitExpr, inferType } from "./expr.js";
import { isBigInt, isCopy, isKnown, isNumeric, type Ty } from "./types.js";
import { forEachNode } from "./lending.js";
import { narrowedType } from "./truthiness.js";

/** The node takes the shape of `next`, in its place in the tree. */
function become(e: Expr, next: object): void {
  const node = e as unknown as Record<string, unknown>;
  for (const key of Object.keys(node)) if (key !== "pos") delete node[key];
  Object.assign(node, next);
}

/** `user["name"]` becomes `user.name` when the type has this field; true when it did. */
export function namedField(e: Expr, ctx: Ctx): boolean {
  if (e.kind !== "IndexExpr" || e.index.kind !== "Literal" || e.index.litKind !== "string") return false;
  const name = String(e.index.value), t = inferType(e.object, ctx);
  if (!ctx.types.get(t.name)?.fields.has(name)) return false;
  become(e, { kind: "MemberExpr", object: e.object, property: name });
  return true;
}

const place = (e: Expr): boolean => e.kind === "Identifier" || e.kind === "ThisExpr" || (e.kind === "MemberExpr" && place(e.object));

/** `i++` or `--i`, whose value is read. */
export const isStep = (e: Expr): boolean => e.kind === "AssignExpr" && !!e.gives;

export function stepType(e: AssignExpr, ctx: Ctx): Ty {
  return inferType(e.target, ctx);
}

/** `assign`: the code of `i += 1`. */
export function emitStep(e: AssignExpr, assign: string, ctx: Ctx): string {
  if (!place(e.target)) fail("++ and -- give a value on a variable or a field only", e.pos, "write it on its own line, then read the value");
  const t = inferType(e.target, ctx);
  if (isBigInt(t) || !isNumeric(t) || !isCopy(t)) fail("++ and -- give a value on an int, a long or a double", e.pos, "write it on its own line, then read the value");
  const read = emitExpr(e.target, ctx);
  if (e.gives === "after") return `{ ${assign}; ${read} }`;
  const before = ctx.freshName("before");
  return `{ let ${before} = ${read}; ${assign}; ${before} }`;
}

const written = (e: Expr): string => JSON.stringify(e, (k, v: unknown) => k === "pos" || k === "end" ? undefined : v);

/** `console.log(i, i++)`, `a[i++] = i`: Rust would read `i` in another order, or borrow it. */
function checkSteps(program: Program): void {
  const steps = (root: unknown): AssignExpr[] => {
    const found: AssignExpr[] = [];
    forEachNode(root, n => { if (isStep(n as Expr)) found.push(n as unknown as AssignExpr); });
    return found;
  };
  const reads = (root: unknown, target: string): boolean => {
    let found = false;
    forEachNode(root, n => { if (!found && written(n as Expr) === target) found = true; });
    return found;
  };
  const calls = (root: unknown): boolean => {
    let found = false;
    forEachNode(root, n => { if (n.kind === "CallExpr") found = true; });
    return found;
  };
  const refuse = (s: AssignExpr): never => fail("the value that ++ or -- changes is read beside it", s.pos, "write it on its own line, before or after");
  forEachNode(program.body, n => {
    const e = n as Expr;
    if (e.kind === "AssignExpr" && e.target.kind !== "Identifier") {
      // Rust computes the value first, then the index.
      for (const s of steps(e.target)) if (reads(e.value, written(s.target)) || (s.target.kind === "MemberExpr" && calls(e.value))) refuse(s);
      for (const s of steps(e.value)) if (reads(e.target, written(s.target)) || (s.target.kind === "MemberExpr" && calls(e.target))) refuse(s);
    }
    if (e.kind === "CallExpr") e.args.forEach((a, i) => {
      for (const s of steps(a)) if (e.args.some((b, j) => j !== i && reads(b, written(s.target)))) refuse(s);
    });
  });
}

/** `a && b` whose value is kept: not a condition. */
const values = new WeakSet<object>();

/** Before the analyses: where `a && b` gives a value. */
export function markValues(program: Program): void {
  const mark = (e: Expr | undefined): void => {
    if (!e) return;
    if (e.kind === "BinaryExpr" && e.op === "&&") values.add(e);
    if (e.kind === "BinaryExpr" && e.op === "??") mark(e.left);
    if (e.kind === "ConditionalExpr") { mark(e.then); mark(e.else); }
  };
  forEachNode(program.body, n => {
    const x = n as Expr & { init?: Expr; value?: Expr; fields?: { value?: Expr }[] };
    if (n.kind === "LetDecl") mark(x.init);
    if (n.kind === "BinaryExpr" && (x as BinaryExpr).op === "??") mark((x as BinaryExpr).left);
    if (n.kind === "ObjectExpr") x.fields!.forEach(f => mark(f.value));
    if (n.kind === "AssignExpr") mark(x.value);
    if (n.kind === "FnDecl" || n.kind === "MethodDecl") {
      // The returns of the function, not those of its arrow functions: a predicate gives a condition.
      forEachNode((n as unknown as { body: unknown }).body, r => {
        if (r.kind === "ArrowExpr") return false;
        if (r.kind === "ReturnStmt") mark((r as unknown as { value?: Expr }).value);
        return undefined;
      });
    }
  });
  checkSteps(program);
}

/** `user && user.city` becomes `user ? user.city : undefined`; true when it did. An object is never false. */
export function presentAnd(e: Expr, ctx: Ctx): boolean {
  if (e.kind !== "BinaryExpr" || e.op !== "&&" || !values.has(e)) return false;
  // a && b && c: a ? (b && c) : undefined
  const parts = (x: Expr): Expr[] => x.kind === "BinaryExpr" && x.op === "&&" ? [...parts(x.left), x.right] : [x];
  const [test, ...others] = parts(e) as [Expr, ...Expr[]];
  const t = inferType(test, ctx), inner = t.name === "Option" ? t.args[0] : undefined;
  if (!inner || !isKnown(inner) || isCopy(inner) || inner.name === "String" || isBigInt(inner)) return false;
  const then = others.reduce((left, right): Expr => ({ kind: "BinaryExpr", op: "&&", left, right, pos: e.pos }));
  if (others.length > 1) values.add(then);
  const right = narrowedType(test, then, ctx, () => inferType(then, ctx));
  if (!isKnown(right)) return false;
  become(e, { kind: "ConditionalExpr", test, then, else: { kind: "Identifier", name: "None", pos: e.pos } });
  return true;
}
