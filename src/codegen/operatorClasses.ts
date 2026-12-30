// P8-3 follow-ups: operator bounds on the type parameters of a class or an interface.
//
//   class Sum<T extends Add<T, T>> { total: T; push(x: T): void { this.total = this.total.add(x); } }
//     →  struct Sum<T> { total: T }
//        impl<T> Sum<T> where for<'a> &'a T: std::ops::Add<&'a T, Output = T> { ... self.total = &self.total + x; ... }
//
// Every impl block repeats the clause. The struct needs it for Drop only, and a trait only
// when it has bodies: an abstract class.
import type { ClassDecl, InterfaceDecl } from "../ast.js";
import type { TypeInfo } from "./context.js";
import { operatorClauses } from "./operatorBounds.js";

/** Adds the clauses to the impl blocks of a class, once their headers are complete. */
export function writeClassClauses(s: ClassDecl, lines: string[]): void {
  const clauses = operatorClauses(s.typeParams);
  if (!clauses.length) return;
  const drops = lines.some(l => /^impl<.*> (?:std::ops::)?Drop for /.test(l));
  lines.forEach((line, i) => {
    const impl = line.startsWith("impl<");
    if (impl || (drops && /^(?:pub(?:\([a-z]+\))? )?struct /.test(line))) lines[i] = withClauses(line, clauses);
  });
}

/** `trait Shape<T> where ... {`: the default bodies of an abstract class use the operators. */
export function writeTraitClauses(s: InterfaceDecl, lines: string[]): void {
  const clauses = operatorClauses(s.typeParams);
  if (!clauses.length || !s.methods.some(m => m.body)) return;
  const header = lines.findIndex(l => /^(?:pub )?trait /.test(l));
  lines[header] = withClauses(lines[header]!, clauses);
}

/** `Mat::<T>` in the impl of an operator: without T, rustc looks for the operator on every type. */
export const ownPath = (info: TypeInfo): string =>
  info.name + (operatorClauses(info.typeParams).length ? "::<" + info.typeParams!.filter(p => !p.kind).map(p => p.name).join(", ") + ">" : "");

function withClauses(line: string, clauses: string[]): string {
  const [, head, end] = /^(.*?)( \{.*|;)$/.exec(line)!;
  return `${head}${/ where /.test(head!) ? ", " : " where "}${clauses.join(", ")}${end}`;
}
