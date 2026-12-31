// P8-9f: the errors of array callbacks reach a try/catch.
//
//   const ids = lines.map(line => parse(line));   (in a try, or in a function that returns its errors)
//     →  let mut mapped: Vec<i32> = Vec::with_capacity(lines.len());
//        for line in lines.iter() { mapped.push(parse(line)?); }
//
// An error cannot leave a Rust closure: `?` and `break 'try_1` belong to the closure. Where the
// callback can throw towards a try, the method is written as a loop, which stops at the first
// error as JavaScript does. Everywhere else it stays an iterator chain.
import type { ArrowExpr, CallExpr, Expr } from "../ast.js";
import { blockCalls } from "./argumentOrder.js";
import type { Ctx } from "./context.js";
import { leaves } from "./errors.js";
import { isCopy, renderType, type Ty } from "./types.js";

const LOOPS = new Set(["map", "filter", "forEach", "some", "every", "find", "findIndex", "findLast", "findLastIndex", "reduce", "reduceRight"]);
/** These types run a callback before the call ends: its error leaves the calling function. */
const RUNS_NOW = new Set(["Vec", "HashMap", "HashSet", "String", "Iterator"]);

/** The callback of an array method that can be written as a loop. */
export const loopCallback = (method: string, receiver: Ty, callback: Expr): boolean =>
  (receiver.name === "Vec" ? LOOPS.has(method) : method === "forEach" && (receiver.name === "HashMap" || receiver.name === "HashSet")) && !(callback.kind === "ArrowExpr" && callback.async);

export const runsNow = (receiver: Ty): boolean => RUNS_NOW.has(receiver.name);

/** An error of this callback goes to a try block or to the caller. */
export const throwsOut = (arrow: ArrowExpr, ctx: Ctx): boolean => leaves(arrow, ctx);

export interface CallbackLoop {
  method: string;
  /** The array, and how its elements are read: `.iter().enumerate()`. */
  recv: string;
  steps: string;
  item: Ty;
  /** The names that the body gives to the element and to its index ("_" and undefined when unused). */
  name: string;
  index?: string;
  /** The body: its last line is its value, except for forEach. */
  lines: string[];
  /** The callback is an expression, without a block. */
  simple: boolean;
  /** The elements are moved out of the array (filter). */
  moved?: boolean;
  /** The kept elements stay borrowed (filter), or the found one. */
  lent?: boolean;
  /** The element type of the result of map. */
  output?: Ty;
  /** reduce: its accumulator, and its first value. */
  acc?: { name: string; start: string; setup?: string };
}

/** `match f(x) { ... } > 2` at the start of a line: Rust would end the statement at the brace. */
export const tailValue = (code: string): string => /^match [\s\S]*\n\}[^\n]/.test(code) ? `(${code})` : code;

const pad = (text: string): string => text.split("\n").map(l => l && "    " + l).join("\n");

/** The loop of a callback that throws towards a try. */
export function emitCallbackLoop(e: CallExpr, loop: CallbackLoop, ctx: Ctx): string {
  const { method, item, name, index, moved } = loop;
  const copy = isCopy(item);
  const value = copy && name !== "_" ? "&" + name : name;
  const pair = index ? `(${index}, ${value})` : value;
  const over = loop.recv + loop.steps;
  // A single expression needs no block of its own.
  const alone = loop.simple && loop.lines.length === 1 ? loop.lines[0] : undefined;
  const body = [...loop.lines.slice(0, -1), loop.simple ? tailValue(loop.lines.at(-1)!) : loop.lines.at(-1)!].join("\n");
  if (method === "forEach") return `for ${pair} in ${over} {\n${pad(body)}\n}`;
  blockCalls.add(e);
  const test = alone ?? `{\n${pad(body)}\n}`;
  const wrap = (setup: string[], header: string, inside: string[], result: string, suffix = "", source = over): string =>
    `{\n${pad([...setup, `for ${header} in ${source} {`, ...inside.map(pad), "}", result].join("\n"))}\n}${suffix}`;
  switch (method) {
    case "map": {
      const out = ctx.freshName("mapped");
      const size = /^[\w.]+$/.test(loop.recv) ? `Vec::with_capacity(${loop.recv}.len())` : "Vec::new()";
      return wrap([`let mut ${out}: Vec<${renderType(loop.output!, ctx.uses)}> = ${size};`], pair, [`${out}.push(${test});`], out);
    }
    case "some": case "every": {
      const out = ctx.freshName(method === "some" ? "found" : "all"), some = method === "some";
      return wrap([`let mut ${out} = ${!some};`], pair, [`if ${some ? "" : "!"}${some || !/[ {]/.test(test) ? test : `(${test})`} {`, `    ${out} = ${some};`, "    break;", "}"], out);
    }
    case "reduce": {
      const { name: total, start, setup } = loop.acc!;
      const out = ctx.freshName("total");
      const step = total === "_" ? test : `{\n${pad(`let ${total} = ${out};\n${body}`)}\n}`;
      return wrap([...(setup ? [setup] : []), `let mut ${out} = ${start};`], pair, [`${out} = ${step};`], out);
    }
    default: {
      // filter, find and findIndex keep the element beside its parts.
      const entry = ctx.freshName("entry"), whole = index || method === "findIndex" ? entry + ".1" : entry;
      const bind: string[] = [];
      if (name !== "_") bind.push(`let ${name} = ${copy ? "*" : moved ? "&" : ""}${whole};`);
      if (index) bind.push(`let ${index} = ${entry}.0;`);
      if (method === "filter") {
        const out = ctx.freshName("kept");
        const kept = moved || loop.lent ? whole : copy ? "*" + whole : whole + ".clone()";
        return wrap([`let mut ${out} = Vec::new();`], entry, [...bind, `if ${test} {`, `    ${out}.push(${kept});`, "}"], out);
      }
      const out = ctx.freshName("found");
      const position = method === "findIndex";
      // [1, 2].find(...): the found element is borrowed after the loop, so the array needs a name.
      const values = position || loop.lent || /^[\w.[\]]+$/.test(loop.recv) ? undefined : ctx.freshName("values");
      return wrap([...(values ? [`let ${values} = &${loop.recv};`] : []), `let mut ${out} = ${position ? "-1" : "None"};`], entry,
        [...bind, `if ${test} {`, `    ${out} = ${position ? entry + ".0 as i32" : `Some(${whole})`};`, "    break;", "}"], values ? out + (copy ? ".copied()" : ".cloned()") : out,
        values ? "" : position || loop.lent ? "" : copy ? ".copied()" : ".cloned()", values && values + loop.steps);
    }
  }
}
