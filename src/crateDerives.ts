// Derive macros of any crate, with their attributes (P8-6):
//
//   import { Builder } from "rust:derive_builder@0.20";
//   /** @derive(Builder) @builder(setter(into)) */
//   interface Job {
//     /** @builder(default = "3") */
//     retries: int;
//   }
//
// The version is in the import, so the program and its dependency stay together. An attribute is a
// JSDoc tag followed by parentheses: `@source()` gives `#[source]`.
import type { Comment } from "./ast.js";
import { CompileError } from "./diagnostics.js";

export interface CrateImport { crate: string; version: string }

/** `rust:derive_builder@0.20`. Nothing else reaches Cargo.toml. */
export function crateImport(source: string): CrateImport | undefined {
  const m = /^rust:([A-Za-z][A-Za-z0-9_-]*)@(\d+(?:\.\d+){0,2})$/.exec(source);
  return m ? { crate: m[1]!, version: m[2]! } : undefined;
}

/** Tags that rust-ts or JSDoc reads itself. */
const RESERVED = new Set(["derive", "error", "serde", "command", "repr", "packed", "align", "const", "extern", "link", "blanket",
  "associatedType", "lends", "shared", "noStd", "entry", "panicHandler", "interrupt", "param", "returns", "return", "type", "see", "example", "deprecated", "throws"]);

/** `@name(tokens)` → `#[name(tokens)]`. Brackets and strings must be balanced: the tokens cannot leave the attribute. */
export function helperAttributes(doc: string, pos: number, field = false): string[] {
  const found: string[] = [];
  const text = doc.replace(/^\/\*\*|\*\/$/g, "").replace(/\n[ \t]*\*/g, "\n");
  for (const m of text.matchAll(/(?:^|\s)@([A-Za-z_]\w*)\(/g)) {
    const name = m[1]!;
    if (RESERVED.has(name) && !(field && (name === "serde" || name === "error"))) continue;
    const start = m.index + m[0].length;
    const end = closing(text, start);
    if (end < 0) throw new CompileError(`the attribute @${name}(...) is not closed`, pos);
    const tokens = text.slice(start, end).replace(/\s*\n\s*/g, " ").trim();
    found.push(tokens ? `#[${name}(${tokens})]` : `#[${name}]`);
  }
  return found;
}

function closing(text: string, from: number): number {
  const pairs: Record<string, string> = { "(": ")", "[": "]", "{": "}" };
  const open = [")"];
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
    } else if (c === "/" && (text[i + 1] === "/" || text[i + 1] === "*")) return -1;
    else if (pairs[c]) open.push(pairs[c]);
    else if (")]}".includes(c)) {
      if (open.pop() !== c) return -1;
      if (!open.length) return i;
    }
  }
  return -1;
}

export const docOf = (comments: Comment[] | undefined): string => {
  const last = comments?.at(-1);
  return last?.text.startsWith("/**") && !last.blankAfter ? last.text : "";
};
