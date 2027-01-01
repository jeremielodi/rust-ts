import Papa from "papaparse";

export interface Line { name: string; price: double; qty?: int; ok: boolean }

export function load(text: string): Papa.ParseResult<Line> {
  return Papa.parse<Line>(text, { header: true, skipEmptyLines: true, dynamicTyping: { price: true, qty: true, ok: true } });
}

export const first = (errors: Papa.ParseError[]): string => errors.map(e => `${e.type} ${e.code} ${e.message} ${e.row ?? -1}`).join(" / ");
