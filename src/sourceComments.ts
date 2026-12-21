import type { Comment as OxcComment } from "oxc-parser";
import type { Comment, Commented } from "./ast.js";

export function splitTrailing(comments: Comment[] | undefined): [Comment[], Comment[]] {
  const all = comments ?? [];
  let i = 0;
  while (all[i]?.trailing) i++;
  return [all.slice(0, i), all.slice(i)];
}

/** Consume Oxc's ordered UTF-16 spans once, in source order. */
export class SourceComments {
  private cursor = 0;
  constructor(private source: string, private comments: OxcComment[]) {}

  take(until: number, previous?: Commented): Comment[] | undefined {
    const result: Comment[] = [];
    while (this.cursor < this.comments.length) {
      const { start, end } = this.comments[this.cursor]!;
      if (end > until) break;
      const prior = this.comments[this.cursor - 1];
      const next = this.comments[++this.cursor];
      const line = this.source.lastIndexOf("\n", start - 1) + 1;
      const gap = this.source.slice(end, Math.min(until, next?.start ?? until)).match(/^\s*/)?.[0] ?? "";
      result.push({
        text: this.source.slice(start, end), pos: start, col: start - line,
        trailing: /\S/.test(this.source.slice(Math.max(line, prior?.end ?? 0), start)) ||
          (!!prior && prior.end > line && !!result.at(-1)?.trailing),
        blankAfter: /\n[^\S\n]*\n/.test(gap),
      });
    }
    if (!result.length) return;
    if (!previous) return result;
    const [trailing, rest] = splitTrailing(result);
    if (trailing.length) previous.after = [...previous.after ?? [], ...trailing];
    return rest.length ? rest : undefined;
  }
}
