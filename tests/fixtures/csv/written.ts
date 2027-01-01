// The values and the options of Papa.unparse.
import Papa from "papaparse";
interface Line { name: string; price: double; qty: int; ok: boolean }
interface Note { name: string; note?: string; tags: string[] }
const lines: Line[] = [{ name: "Tea", price: 2.5, qty: 3, ok: true }, { name: "a;b \"q\"", price: 1e21, qty: -1, ok: false }, { name: " x", price: 0.1, qty: 0, ok: true }, { name: "=SUM(A1)", price: -0.0, qty: 0, ok: true }, { name: "l1\nl2", price: 1, qty: 1, ok: true }, { name: "", price: 1, qty: 1, ok: true }];
console.log(Papa.unparse(lines));
console.log(Papa.unparse(lines, { delimiter: ";", newline: "\n", escapeFormulae: true, header: false }));
console.log(Papa.unparse(lines, { quotes: true, quoteChar: "'", columns: ["qty", "name", "none"] }));
console.log(Papa.unparse(lines, { quotes: [true, false], quoteChar: "'", escapeChar: "\\", escapeFormulae: true }));
const notes: Note[] = [{ name: "n", tags: ["a", "b"] }, { name: "m", note: "é, \ufeff", tags: [] }];
console.log(Papa.unparse(notes, { columns: ["name", "note", "tags"] }));
console.log(Papa.unparse([["a", "b"], ["c"], [""], [" ", ""]], { skipEmptyLines: true }));
console.log(Papa.unparse([["a", "b"], ["c"], [""], [" ", ""]], { skipEmptyLines: "greedy" }));
console.log(Papa.unparse({ fields: ["Nom", "Prix"], data: lines.map(l => [l.name, l.price.toFixed(2)]) }));
console.log(Papa.unparse(lines.map(l => ({ Nom: l.name, Total: l.price * (l.qty as double) })), { delimiter: "\t" }));
const r: Record<string, double>[] = [{ b: 1, "10": 2.5 }, { b: 3 }];
console.log(Papa.unparse(r));
console.log(Papa.unparse([{ a: 1, b: "x" }, { a: 2, b: "y" }]));
console.log((Papa.BYTE_ORDER_MARK + Papa.unparse([{ d: new Date(0) }])).length, Papa.unparse([{ d: new Date(0), n: 1 }]));
const none: Line[] = [];
console.log("[" + Papa.unparse(none) + "]", Papa.unparse(none, { columns: ["a", "b"] }));
