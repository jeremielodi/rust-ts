// Source comments → Rust comments. Rust accepts `//` and `/* */` as is; `///` and `/** */`
// are doc comments there, only allowed right before an item (fn, struct, field, method).

import type { Comment } from "../ast.js";

export interface CommentOptions {
  /** The comments precede an item: doc comments (`///` and `/**` blocks) stay doc comments. */
  doc?: boolean;
  /** Prefix of each line (indentation). */
  pad?: string;
  /** Reproduce the blank line that follows a comment in the source. */
  blankLines?: boolean;
}

/**
 * Appends `comments` to `lines`. A trailing comment (`x = 1; // note`) goes at the end of
 * the last line; the others take their own lines.
 */
export function applyComments(lines: string[], comments: Comment[] | undefined, opts: CommentOptions = {}): void {
  const pad = opts.pad ?? "";
  for (const c of comments ?? []) {
    const text = renderComment(c, opts.doc ?? false);
    const last = lines.length - 1;
    const prev = lines[last]?.trim() ?? "";
    // (never after a line that is itself a comment: its code was dropped, e.g. `this.x = x;`)
    if (c.trailing && !text.includes("\n") && prev && !prev.startsWith("//") && !prev.startsWith("/*")) {
      lines[last] += " " + text;
      continue;
    }
    for (const l of text.split("\n")) lines.push(l ? pad + l : "");
    if (c.blankAfter && opts.blankLines !== false) lines.push("");
  }
}

/** Rust text of a comment, without indentation (multi-line block comments are re-indented). */
export function renderComment(c: Comment, doc: boolean): string {
  const t = c.text;
  if (t.startsWith("//")) {
    // `//!` would be an inner doc comment in Rust; `///` outside an item would be an unused doc comment.
    if (t.startsWith("//!") || (!doc && t.startsWith("///") && !t.startsWith("////"))) return ("//" + t.slice(3)).trimEnd();
    return t.trimEnd();
  }

  const lines = t.split(/\r?\n/).map((l, i) => (i === 0 ? l : dedent(l, c.col)).trimEnd());
  // Rust block comments nest: a `/*` inside would leave the comment unterminated.
  if (t.slice(2, -2).includes("/*")) {
    return lines
      .map((l, i) => {
        let s = i === 0 ? l.replace(/^\/\*+!?/, "") : l;
        if (i === lines.length - 1) s = s.replace(/\*+\/$/, "");
        return s.trim() ? "// " + s.trim().replace(/^\* ?/, "") : null;
      })
      .filter((l): l is string => l !== null)
      .join("\n");
  }
  const first = lines[0] ?? "";
  const isDocOpener = first.startsWith("/**") && !first.startsWith("/***") && t !== "/**/";
  if (first.startsWith("/*!") || (!doc && isDocOpener)) lines[0] = "/*" + first.slice(3);
  return lines.join("\n");
}

/** Removes up to `col` leading spaces: keeps alignment relative to the comment start. */
function dedent(line: string, col: number): string {
  let i = 0;
  while (i < col && (line[i] === " " || line[i] === "\t")) i++;
  return line.slice(i);
}
