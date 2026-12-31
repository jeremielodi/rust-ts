// outer: for (...) { for (...) { continue outer; } }
//
// The parser keeps a label only where it is needed: on a jump that leaves another loop, or on a
// `break` inside a switch. `levels` counts the loops that the jump leaves before the one it names.
import type { Stmt } from "./ast.js";
import { CompileError } from "./diagnostics.js";

type Jump = Extract<Stmt, { kind: "LoopControl" }>;
interface Open { loop: boolean; label?: string }

export class Labels {
  private readonly open: Open[] = [];
  private pending: string | undefined;

  /** `outer:` before a loop. */
  name(label: string): void { this.pending = label; }

  /** Reads a loop or a switch, inside which jumps are possible. */
  inside(loop: boolean, read: () => Stmt): Stmt {
    const own: Open = { loop, ...(loop && this.pending && { label: this.pending }) };
    if (loop) this.pending = undefined;
    this.open.push(own);
    try {
      const s = read();
      if (own.label && (s.kind === "LoopStmt" || s.kind === "ForOfStmt")) s.label = own.label;
      return s;
    } finally {
      this.open.pop();
    }
  }

  jump(op: Jump["op"], label: string | undefined, pos: number): Jump {
    const plain: Jump = { kind: "LoopControl", op, pos };
    if (!label) return plain;
    const at = this.open.map(o => o.label).lastIndexOf(label);
    if (at < 0) throw new CompileError(`no loop has the label \`${label}\``, pos, `${label}: for (...) { ... }`);
    const crossed = this.open.slice(at + 1), levels = crossed.filter(o => o.loop).length;
    return levels || (op === "break" && crossed.length) ? { ...plain, label, levels } : plain;
  }
}

/** The jump leaves a loop, `depth` loops inside which it stands (0: directly in the loop's body). */
export const jumpsOut = (s: Jump, depth: number): boolean => (s.levels ?? 0) >= depth;
