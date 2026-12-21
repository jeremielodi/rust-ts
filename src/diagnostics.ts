// Compile errors: message, source position, and a suggested fix.

export class CompileError extends Error {
  location?: { file: string; source: string };
  readonly pos: number;
  readonly hint: string | undefined;

  constructor(message: string, pos: number, hint?: string) {
    super(message);
    this.name = "CompileError";
    this.pos = pos;
    this.hint = hint;
  }
}

export interface LineCol {
  line: number; // 1-based
  col: number; // 1-based
}

export function lineCol(src: string, pos: number): LineCol {
  let line = 1;
  let col = 1;
  for (let i = 0; i < pos && i < src.length; i++) {
    if (src[i] === "\n") {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, col };
}

/**
 * Formats an error the way rustc does (messages are in French, for the end user):
 *
 *   error: `null` is not allowed in rust-ts
 *    --> app.ts:3:9
 *     |
 *   3 | let x = null;
 *     |         ^
 *     = help: use `Option<T>` and `None`
 */
export function formatError(err: CompileError, src: string, file: string): string {
  const { line, col } = lineCol(src, err.pos);
  const text = src.split(/\r?\n/)[line - 1] ?? "";
  const pad = " ".repeat(String(line).length);
  const lines = [
    `error: ${err.message}`,
    `${pad}--> ${file}:${line}:${col}`,
    `${pad} |`,
    `${line} | ${text}`,
    `${pad} | ${" ".repeat(col - 1)}^`,
  ];
  if (err.hint) lines.push(`${pad} = help: ${err.hint}`);
  return lines.join("\n");
}
