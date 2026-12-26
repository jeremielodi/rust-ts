// The options of the Express middleware packages (helmet, express-rate-limit), read at
// compile time as the JavaScript values that the package receives: literals, arrays and
// objects written in place, the arithmetic of numbers (`15 * 60 * 1000`) and the
// concatenation of strings. Each value remembers where it is written, for the errors.

import type { Expr } from "../ast.js";
import { fail } from "./context.js";

export type Value = string | number | boolean | symbol | Value[] | Options;
export interface Options { [name: string]: Value }

export const LITERALS_HINT = "write true, false, strings, numbers, arrays and objects in place";

export const isOptions = (v: Value | undefined): v is Options => typeof v === "object" && !Array.isArray(v);

interface Place {
  pos: number;
  keys: Map<string, number>;
  values: Map<string, number>;
}

export class LiteralReader {
  private readonly places = new WeakMap<object, Place>();

  /**
   * `owner` names the package in the errors. `special` reads the values that the package
   * gives itself (helmet.contentSecurityPolicy.dangerouslyDisableDefaultSrc), `functions`
   * is the hint of the error for the functions.
   */
  constructor(private readonly owner: string, readonly pos: number,
    private readonly special?: (e: Expr) => Value | undefined, private readonly functions?: string) {}

  read(e: Expr): Value {
    switch (e.kind) {
      case "Literal":
        return e.value;
      case "CastExpr":
        return this.read(e.value);
      case "UnaryExpr": {
        if (e.op !== "-" && e.op !== "+") break;
        const value = this.read(e.operand);
        if (typeof value === "number") return e.op === "-" ? -value : value;
        break;
      }
      case "BinaryExpr": {
        // 15 * 60 * 1000, "Too many requests, " + "please try again later."
        if (!["+", "-", "*", "/", "%"].includes(e.op)) break;
        const left = this.read(e.left);
        const right = this.read(e.right);
        if (typeof left === "number" && typeof right === "number") return arithmetic(e.op, left, right);
        if (e.op === "+" && typeof left === "string" && typeof right === "string") return left + right;
        break;
      }
      case "TemplateExpr":
        if (!e.spans.length) return e.head;
        break;
      case "ArrayExpr": {
        const items = e.items.map(item => this.read(item.value));
        this.places.set(items, { pos: e.pos, keys: new Map(), values: new Map() });
        return items;
      }
      case "ObjectExpr": {
        // Without a prototype: every name is a field, as in the object the package reads.
        const options: Options = Object.create(null);
        const place: Place = { pos: e.pos, keys: new Map(), values: new Map() };
        for (const f of e.fields) {
          options[f.name] = this.read(f.value);
          place.keys.set(f.name, f.pos);
          place.values.set(f.name, f.value.pos);
        }
        this.places.set(options, place);
        return options;
      }
      case "ArrowExpr":
        return fail(`functions in the options of ${this.owner} are not supported yet`, e.pos, this.functions);
    }
    const special = this.special?.(e);
    if (special !== undefined) return special;
    return fail(`the options of ${this.owner} are literals yet`, e.pos, LITERALS_HINT);
  }

  /** Where a value is written, or the value of one of its fields. */
  at(value: Value | undefined, field?: string): number {
    const place = typeof value === "object" ? this.places.get(value) : undefined;
    return (field === undefined ? place?.pos : place?.values.get(field)) ?? this.pos;
  }

  /** Where the name of a field is written. */
  key(value: Options, field: string): number {
    return this.places.get(value)?.keys.get(field) ?? this.pos;
  }

  /** The packages ignore the other fields; TypeScript refuses them. */
  known(value: Options, names: string[], owner: string): void {
    for (const name in value)
      if (!names.includes(name)) fail(`${owner} has no option ${name}`, this.key(value, name), `supported: ${names.join(", ")}`);
  }
}

function arithmetic(op: string, left: number, right: number): number {
  switch (op) {
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/": return left / right;
    default: return left % right;
  }
}
