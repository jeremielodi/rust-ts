// `rust-ts verify` output: one line per obligation, with the TypeScript source location.

import { lineCol } from "../diagnostics.js";
import type { ObligationResult, VerifyResult } from "./verifier.js";

const LABELS = { proved: "proved        ", refuted: "counterexample", unproved: "unproved      " } as const;

export interface Summary {
  proved: number;
  refuted: number;
  unproved: number;
  /** Every obligation is proved, and there was at least one to prove. */
  success: boolean;
}

export function summarize(result: VerifyResult): Summary {
  type Status = ObligationResult["status"];
  // An unsupported function counts as one unproved obligation.
  const all = result.functions.flatMap((f): Status[] => (f.unsupported ? ["unproved"] : f.obligations.map(o => o.status)));
  const count = (s: Status) => all.filter(o => o === s).length;
  const summary = { proved: count("proved"), refuted: count("refuted"), unproved: count("unproved") };
  return { ...summary, success: all.length > 0 && summary.refuted === 0 && summary.unproved === 0 };
}

export function formatReport(result: VerifyResult, source: string, file: string): string {
  const at = (pos: number) => {
    const { line, col } = lineCol(source, pos);
    return `${file}:${line}:${col}`;
  };
  const out: string[] = [`verifying ${file}`];
  for (const fn of result.functions) {
    out.push("", `${fn.name}  (${at(fn.pos)})`);
    if (fn.unsupported) {
      out.push(`  ${LABELS.unproved}  ${at(fn.unsupported.pos)}  function cannot be verified: ${fn.unsupported.reason}`);
      continue;
    }
    if (!fn.obligations.length) out.push("  (no obligation: nothing to prove)");
    for (const o of fn.obligations) {
      let line = `  ${LABELS[o.status]}  ${at(o.pos)}  ${o.kind}: ${o.label}`;
      if (o.counterexample?.length) line += `\n      with ${o.counterexample.map(([n, v]) => `${n} = ${v}`).join(", ")}`;
      if (o.status === "refuted" && o.modular) line += "\n      (according to the contracts of the called functions: they may be too weak)";
      if (o.reason) line += `\n      ${o.reason}`;
      out.push(line);
    }
  }
  if (result.ignored.length) out.push("", `ignored (no contract, outside the int/bool subset): ${result.ignored.join(", ")}`);
  const s = summarize(result);
  const verdict = s.success ? "everything is proved" : s.proved + s.refuted + s.unproved === 0 ? "nothing to prove" : "verification failed";
  out.push("", `summary: ${s.proved} proved, ${s.refuted} refuted, ${s.unproved} unproved — ${verdict}`);
  return out.join("\n");
}
