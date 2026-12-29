// `x!`: the parser writes it as a cast to a type of its own; codegen/nonNull.ts gives it its value.
import type { Expr, TypeNode } from "./ast.js";

const NAME = "$NonNull";
type Cast = Expr & { kind: "CastExpr" };
export const nonNullTarget = (pos: number): TypeNode => ({ kind: "TypeRef", name: NAME, args: [], pos });
// The brand keeps the other casts in the else branch of a test.
export const isNonNull = (e: Expr): e is Cast & { nonNull: true } =>
  e.kind === "CastExpr" && e.target.kind === "TypeRef" && e.target.name === NAME;
